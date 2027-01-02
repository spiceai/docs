---
title: 'SMB Data Connector Deployment Guide'
sidebar_label: 'Deployment Guide'
description: 'Operating guide for the SMB data connector in production: authentication, encryption, connections, recovery, sizing, observability, and known limitations.'
sidebar_position: 10
pagination_prev: null
pagination_next: null
tags:
  - data-connectors
  - observability
---

Production operating guide for the [SMB data connector](./index.md) covering authentication, encryption, connections, recovery, sizing, observability, and known limitations. For the full parameter list, see [`params`](./index.md#params).

:::warning[Accelerate SMB datasets in production]
A dataset that is not accelerated stops answering when the file server closes its connections, and keeps failing until Spice restarts. File servers do this when they restart, and many do it to idle connections. An accelerated dataset recovers by itself. See [Failures & Recovery](#failures--recovery).
:::

```yaml
datasets:
  - from: smb://fileserver/data/sales/
    name: sales
    params:
      file_format: parquet
      smb_user: ${secrets:smb_user}
      smb_pass: ${secrets:smb_pass}
    acceleration:
      enabled: true
      engine: cayenne
      refresh_check_interval: 1h
```

## Authentication & Secrets

- The connector logs in with NTLMv2, a user name and a password. A server that accepts only Kerberos refuses it.
- Use an account that the server accepts by its name alone. A `DOMAIN\user` name is refused. See [Domain Accounts](./index.md#domain-accounts).
- Create a user for Spice that can only read, and only the folders in `from`. Give that user read access to every file and folder below them.
- Keep the user name and password in a [secret store](../../secret-stores/index.md).

## Encryption & Network

The connector signs its messages, so a changed message is refused. It does not encrypt them: anyone who can read the network traffic can read the data, and can try to guess the password from a login they recorded.

- Connect to the server over a private network or a VPN.
- Use a long, random password that is used nowhere else.
- A server or share that requires SMB encryption does not work. In Samba, `smb encrypt = desired` is refused as well as `required`. Do not lower a server's encryption setting for Spice. Use another connector, or a separate share with data that may cross your network unencrypted.
- [Azure Files](https://learn.microsoft.com/en-us/azure/storage/files/storage-files-planning#encryption-in-transit) requires encryption by default, so it is not supported with its default settings.
- The server must accept SMB 3.1.1. The connector offers no older version.
- Open TCP port 445, or the port set in `from` or `smb_port`, from Spice's address only. Never expose it to the internet.

## Connections

For queries on datasets that are not accelerated, Spice opens four connections to the server for each share, with a login on each, and keeps them open. Datasets with the same server, port, user and password share the connections of a share. More queries do not open more connections: in a test, 40 queries at once on one of two shares kept the total at eight.

Each refresh of an accelerated dataset opens four connections of its own. To size the server's session limit, count four for each share that is queried directly, and four for each refresh that can run at the same time.

Each connection carries one request at a time, so a slow server makes queries on the same share wait for each other.

## Timeouts

`client_timeout` defaults to `30s`. It limits each wait for an answer from the server, not a whole query, so a query that needs several answers can take longer to fail. It does not limit opening the connection.

After such a timeout, Spice opens a new connection for the next query, so queries work again when the server answers again. Set [`runtime.query.timeout`](../../../reference/spicepod/runtime.md#runtimequerytimeout) to limit a whole query.

## Failures & Recovery

What happens to a dataset depends on the failure and on acceleration:

| Failure | Not accelerated | Accelerated |
| ------- | --------------- | ----------- |
| The server is down when Spice starts | Loads once the server is up | Loads once the server is up |
| The server stops answering | Queries fail after `client_timeout`, then work again when it answers | Answers with the rows of the last refresh |
| The server restarts or closes the connections | **Every query fails until Spice restarts** | Answers with the rows of the last refresh, and the next refreshes work again |
| A query stops early, for example with a `LIMIT`, or meets a file it may not read | **Queries on every dataset of that share can fail until Spice restarts** | Not affected, because queries do not contact the server |
In tests against Samba 4.23, a dataset that was not accelerated still failed every query a minute after the server closed its connections. Meanwhile `GET /v1/ready` answered `200`, so a readiness probe does not catch it. Restarting Spice fixed it. The accelerated dataset next to it kept answering, and its next refresh loaded a file added in between.

- **Accelerate every dataset of a share.** One dataset that is not accelerated can break the connections that other such datasets use.
- **Keep `on_zero_results` at its default, `return_empty`.** With [`use_source`](../../../features/data-acceleration/data-refresh.md#behavior-on-zero-results), a query that finds no rows in the acceleration reads from the server, and fails as a dataset that is not accelerated does.
- **Avoid filtering `refresh_sql` on `_location = '<file>'`.** When the server refuses a new connection to the share, Spice reads the file as not found, so a `full` refresh can succeed and remove the rows it had loaded.
- **Check freshness.** While refreshes fail, an accelerated dataset answers with old rows. Alert on refresh failures.
- **Changing files.** Write a new file outside the dataset's path, and then move it into place, so that a refresh does not read half of it.

## Capacity & Sizing

- **Listing.** Every query on a dataset that is not accelerated lists every directory under `from` again. Point `from` at the narrowest directory that holds the data.
- **Partitioning.** Set `hive_partitioning_enabled: true` for a `key=value/` directory layout, so that a filter on a partition column reads only the matching files.
- **File format.** Parquet lets a query read only the columns and row groups it needs. CSV and JSON files are read whole.
- **Memory.** Each read is held in memory until it is complete, and a single read of more than 2 GiB fails. Prefer several files of moderate size to one large CSV or JSON file.

## Metrics

The connector registers no metrics of its own. Monitor:

- The server: open sessions and failed logins. In Samba, `smbstatus` lists the sessions.
- Spice's query metrics, and refresh metrics for accelerated datasets. See [Component Metrics](../../../features/observability/component_metrics.md).
- Query failures, not only the dataset's status. A dataset that is not accelerated stays `Ready` while every query on it fails.

## Known Limitations

- **File names.** A dataset fails when the name of a file or folder under `from` holds `#`, `%`, `[`, `{`, `~` or a letter outside ASCII, such as `é`. Rename such files, or keep them out of `from`.
- **Unreadable folders and files.** A dataset does not load when the user cannot list one of its folders, and its queries fail when the user cannot read one of its files.
- **Hidden files.** Files and folders whose names start with a dot are read like any other. Files with another extension than `file_format` are left out.
- **Links.** Spice reads what the server shows for a symbolic link. Samba follows a link inside the share. It leaves out one that points outside the share, unless it is configured otherwise, and Spice gives no warning.

The connector's page lists its other [limitations](./index.md#limitations).

## Troubleshooting

| Symptom | Likely cause | Resolution |
| ------- | ------------ | ---------- |
| `early eof`, `Broken pipe` or `Connection reset by peer` on every query | The server closed the connections. | Restart Spice, and accelerate the dataset. |
| `invalid SMB2 message length`, `SMB2 response signature verification failed` or `invalid create response` | An earlier query on the same share stopped early or failed, and left the connection unusable. | Restart Spice, and accelerate the datasets of the share. |
| `invalid SMB2 header` | The server or the share requires encryption. | Not supported. See [Encryption & Network](#encryption--network). |
| `authentication failed: status=0xC000006D` | The user name or password is wrong, or the name has the form `DOMAIN\user`. | Check the secret, and use the name without a domain. |
| `negotiate failed: status=0xC00000BB` | The server does not accept SMB 3.1.1. | Enable SMB 3.1.1 on the server. |
| `access denied` | The user cannot list a folder or read a file under `from`. | Give the user read access to all of it, or narrow `from`. |
| `SMB server read timed out; connection poisoned` | The server did not answer within `client_timeout`. | Check the server's load, then raise `client_timeout`. |
| `Connection refused` | The server is down, or the port is wrong. | Check the server, and `smb_port`. |
