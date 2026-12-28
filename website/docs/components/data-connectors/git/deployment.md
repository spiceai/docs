---
title: 'Git Data Connector Deployment Guide'
sidebar_label: 'Deployment Guide'
description: 'Operating guide for the Git data connector in production: the clone cache, container images and Git LFS, authentication and secrets, resilience controls, sizing, observability, and troubleshooting.'
sidebar_position: 10
pagination_prev: null
pagination_next: null
tags:
  - data-connectors
  - observability
---

This guide covers running the [Git data connector](./index.md) in production: where the clone cache lives, what a container image needs, authentication, the resilience controls, sizing, observability, and troubleshooting. For the full parameter list, see [`params`](./index.md#params).

## Topology

Each dataset reads from a local clone of its repository. The first time a dataset loads, Spice clones the full repository history into the cache path. Every scan after that fetches new branches and tags from the remote, then walks the tree of the resolved commit. Datasets that use the same repository URL and cache path share one clone, and their scans run one at a time.

Run Git datasets with [acceleration](../../../features/data-acceleration/index.md) enabled. Then queries read the accelerated copy, and the repository is fetched only when the acceleration refreshes. Without acceleration, every query fetches from the remote and walks the tree again. Set `refresh_check_interval` to how stale the data can be. Each refresh fetches from the remote and reads the commit's files again.

```yaml
datasets:
  - from: git:https://github.com/my-org/config-repo.git@refs/remotes/origin/main
    name: config_files
    params:
      include: '**/*.yaml'
      fetch_content: true
      git_token: ${secrets:GIT_TOKEN}
      cache_path: /data/git/config-repo
    acceleration:
      enabled: true
      engine: cayenne
      refresh_check_interval: 15m
```

## The Clone Cache

By default, the clone is kept under the system temporary directory, in `spice_git_cache/`. The name of its directory is the repository URL without credentials, with `/` and `:` replaced by `_`, followed by a digest of the URL, so each repository URL has its own clone. In the Spice container images, that is `/tmp`, which is in the container's writable layer. The clone is lost when the container is replaced, and the next start clones the whole repository again.

For a large repository, or one where a fresh clone is slow or limited by the Git host, set `cache_path` to a directory on a persistent volume. The directory must be writable by the user Spice runs as (UID `65534` in the Spice images). Give each repository its own `cache_path`.

Datasets that read the same repository URL can share a `cache_path`. The connector compares URLs without HTTP credentials and trailing slashes, and treats `repo` and `repo.git` as different repositories. When the directory holds a clone of another repository, the dataset fails to load, and the clone is left as it is. See [Troubleshooting](#troubleshooting).

The cache holds the repository's full history, not a shallow copy. Size the volume for the repository as `git clone` would download it, plus the checked-out working tree.

If `spiced` stops partway through the first clone, the next start fetches into the partial clone and completes it. If the first clone fails before it writes anything, for example because the host does not resolve or authentication fails, the next attempt clones again. The `cache_path` directory can exist before the first start if it is empty.

When Spice is upgraded from 2.4 or earlier, a dataset without a `cache_path` clones its repository again, because those releases name the default directory without the digest. The earlier directory is not removed. A clone in a `cache_path` is kept when it is of the dataset's repository.

## Container Images and Git LFS

The connector uses libgit2, which is built into `spiced` with HTTPS and SSH support. Cloning and fetching do not need the `git` command.

`enable_lfs: true` is different: it runs the `git lfs` command, and it needs both `git` and `git-lfs` on the `PATH` of the `spiced` process. The published Spice images are built `FROM scratch` and contain neither. To use Git LFS in a container, build an image that adds `git` and `git-lfs`. Without them, the dataset fails to load with `git-lfs CLI is not available on PATH`.

With LFS enabled, the connector checks out the resolved commit into the cache directory and reads file content from that working tree. Size the cache for the LFS objects of that commit as well as the history.

## Authentication and Secrets

| Remote                | Parameters                                                                       |
| --------------------- | -------------------------------------------------------------------------------- |
| Public, HTTPS         | None.                                                                            |
| Private, HTTPS        | `git_token`, or `git_username` and `git_password`. `git_token` takes precedence. |
| SSH                   | `git_ssh_key` and optional `git_ssh_passphrase`, or a running `ssh-agent`.       |
| Local (`file://`)     | None. The path must be readable by the `spiced` process.                         |

- **Load tokens, passwords, and passphrases from a [secret store](../../secret-stores/index.md)** with `${secrets:<name>}`, never as literals in the Spicepod.
- **Use a token with read-only access to the one repository.** On GitHub, that is a fine-grained personal access token or a GitHub App installation token with read access to the repository's contents. When `git_username` is unset, the token is sent with the user name `x-access-token`.
- **Credentials stay on the remote's host.** While the dataset has an HTTP(S) password or token, the connector follows no redirect to another host, so credentials are not sent to a different server. A redirect within the same host, such as a renamed repository, is still followed. For Git LFS, the credential helper the connector gives `git lfs` answers only for the remote's protocol and host. An LFS endpoint that a repository's `.lfsconfig` points elsewhere receives no credentials.
- **For SSH in a container, mount the key file** and set `git_ssh_key` to its absolute path. There is usually no `ssh-agent` in a container. Set `git_ssh_use_agent: false` so the dataset fails clearly when the key is missing, rather than trying the agent.

The connector verifies the TLS certificate of an HTTPS remote. The Spice images ship a CA certificate bundle and set `SSL_CERT_FILE` and `SSL_CERT_DIR` to it. For a Git server whose certificate is signed by a private CA, add that CA to the bundle in your image.

## Resilience Controls

| Parameter                    | Default       | Behavior                                                                                                                                                                                         |
| ---------------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `max_concurrent_requests`    | `4`           | The most clone or fetch operations in flight against one repository URL. Datasets with the same URL share this limit. The first value configured wins, and Spice logs a warning when another dataset sets a different value. |
| `git_max_retries`            | `3`           | Retries of a clone or fetch that fails with a transient error, such as a network failure.                                                                                                       |
| `backoff_method`             | `exponential` | `exponential` or `fibonacci`. Delays start at 500 ms and never exceed 30 seconds.                                                                                                                |
| `disable_on_permanent_error` | `true`        | After an authentication failure, a certificate failure, or an HTTP `403`, the connector stops contacting that repository URL until Spice restarts. Every dataset on that URL then fails with `Git connector has been disabled after a permanent error`. |

The connector clones and fetches over Git's own protocols, not an HTTP API, so it has no per-second request budget. Use `max_concurrent_requests` and the acceleration's `refresh_check_interval` to control how often it contacts the Git host.

With `disable_on_permanent_error: true`, rotating a token or fixing a key takes effect only after a restart. Set it to `false` if the credential may be fixed while Spice runs. Each failed attempt then contacts the remote again, and the error is returned without retries.

A `git_token` or `git_password` that an HTTP(S) server rejects with a `401` is sent once per clone or fetch. The dataset fails with `Authentication failed for Git repository <url>: the server rejected the credentials`, and `disable_on_permanent_error` applies to it as to any other authentication failure. In v2.5.0-rc.1, a rejected credential is treated as a transient error and sent many times; see the [v2.5.x guide](https://spiceai.org/docs/2.5.x/components/data-connectors/git/deployment#resilience-controls).

## Capacity and Sizing

- **Disk**: the full repository history in the cache path, plus the working tree. With `enable_lfs: true`, add the LFS objects of the resolved commit.
- **Memory**: a scan streams its rows in batches. With `fetch_content: true`, a batch ends once it holds 8 MiB of file text, so reading a large repository does not hold all of it in memory. These cases hold more:
  - With `enable_lfs: true`, a scan holds every row it returns, file text included, before the query reads it.
  - A query step that gathers rows, such as a sort or a filter that Spice applies after the scan, holds the text of the rows it gathers. Select `content` only where the query needs it.
  - An in-memory acceleration that includes `content` holds the text of every file.

  In these cases, narrow `include` to the files you query, and keep `max_files` and `max_file_bytes` near what the repository needs. With the defaults, one dataset returns at most 5,000 files of up to 512 KiB each, about 2.5 GiB of text.
- **CPU and scan time**: a query that reads `created_at` or `updated_at` walks the reference's commit history once for each file it reads. A filter on `path`, `name`, or another [file property](./index.md#performance) lowers that number, except with `enable_lfs: true`. Such a scan of many files in a repository with a long history takes much longer than the fetch. Acceleration keeps that cost off the query path.
- **Row limit**: `max_files` stops the tree walk silently. If a dataset should return every matching file, check that its row count is below `max_files`.

## Observability

The connector exports one [component metric](../../../features/observability/component_metrics.md), `inflight_operations`: the number of clone or fetch operations holding a concurrency permit. It is registered automatically, and the metrics endpoint exports it as `dataset_git_inflight_operations` with the dataset's `name` as a label. A value that stays at `max_concurrent_requests` means operations are waiting on the limit.

These log lines report the connector's state:

| Level   | Message                                                                                 | Meaning                                                                                                |
| ------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `INFO`  | `Cloning repository <url> to <path>`                                                     | A first clone started.                                                                                  |
| `WARN`  | `Transient error fetching Git repository, retrying. …`                                   | A clone or fetch failed and will be retried. The line carries `attempt`, `max_retries`, and `delay_ms`. |
| `ERROR` | `Permanent error from Git remote; disabling connector. …`                                | `disable_on_permanent_error` stopped the connector for that URL until Spice restarts.                   |
| `WARN`  | `Multiple datasets target the same Git repository with different max_concurrent_requests values. …` | Two datasets set different limits for one URL. The first value is used.                                 |

Dataset refreshes and queries are recorded in [task history](../../../reference/task_history.md).

## Troubleshooting

| Symptom                                                                                     | Likely cause                                                                                                                         | Resolution                                                                                                                         |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| `The cache_path directory '<cache_path>' holds a clone of <url>, not of <url>` | `cache_path` was used for another repository: two datasets share it, or the dataset's `from` changed. | Set `cache_path` to a directory of its own for this repository, or delete the directory to clone again. |
| `could not find repository at '<cache_path>'` | `cache_path` points at a directory that holds files but is not a clone. | Set `cache_path` to an empty or new directory. |
| `Authentication failed for Git repository … HTTP authentication required but no credentials were provided` on a public URL | The repository does not exist, or it is private. GitHub answers both with an authentication challenge.                              | Check the URL. For a private repository, set `git_token`.                                                                          |
| `Authentication failed for Git repository <url>: the server rejected the credentials` | The server rejected `git_token` or `git_password` with a `401`. | Replace the credential, or check that its account can read the repository. With `disable_on_permanent_error: true`, restart Spice after the fix. |
| `Git connector has been disabled after a permanent error`                                   | An earlier attempt hit an authentication, certificate, or `403` error, and `disable_on_permanent_error` is `true`.                      | Find the first `ERROR` line for the URL, fix the credential or access, and restart Spice.                                          |
| `git-lfs CLI is not available on PATH`                                                      | `enable_lfs: true` in an image without `git` and `git-lfs`.                                                                          | Build an image that adds both, or set `enable_lfs: false`.                                                                         |
| `Could not resolve reference '<ref>' to a commit`                                           | The branch, tag, or SHA in `from` does not exist in the clone.                                                                       | Use a full commit SHA, a tag, or `refs/remotes/origin/<branch>`. See [`from`](./index.md#from).                                    |
| New commits on the default branch do not appear                                             | The reference is `HEAD` or the default branch's short name, which stay at the first clone's commit.                                   | Set the reference to `refs/remotes/origin/<branch>`.                                                                               |
| Fewer rows than files in the repository                                                     | `max_files` stopped the tree walk, or a file is larger than `max_file_bytes`.                                                        | Raise `max_files` or `max_file_bytes`, or narrow `include`.                                                                        |
| Queries are slow and each one contacts the Git host                                          | The dataset is not accelerated.                                                                                                      | Enable acceleration.                                                                                                               |
