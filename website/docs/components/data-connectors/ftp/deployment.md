---
title: 'FTP/SFTP Data Connector Deployment Guide'
sidebar_label: 'Deployment Guide'
description: 'Operating guide for the FTP/SFTP data connector in production: authentication, server connection limits, timeouts, recovery, sizing, observability, and known limitations.'
sidebar_position: 10
pagination_prev: null
pagination_next: null
tags:
  - data-connectors
  - observability
---

Production operating guide for the [FTP/SFTP data connector](./index.md) covering authentication, server connection limits, timeouts, recovery, sizing, observability, and known limitations. For the full parameter list, see [`params`](./index.md#params).

Accelerate FTP and SFTP datasets in production. A query on an accelerated dataset does not contact the server, so it keeps answering while the server is slow, full or down:

```yaml
datasets:
  - from: sftp://files.example.com/data/sales/
    name: sales
    params:
      file_format: parquet
      sftp_user: ${secrets:sftp_user}
      sftp_pass: ${secrets:sftp_pass}
    acceleration:
      enabled: true
      engine: cayenne
      refresh_check_interval: 1h
```

## Authentication & Secrets

- Use SFTP on any network you do not control. FTP sends the password and the data in plain text.
- Create a user for Spice that can only read, and only below the path in `from`. Spice never writes to the server.
- Keep the user name and password in a [secret store](../../secret-stores/index.md).
- For SFTP, install the server's host key in `known_hosts` before the first start. See [SFTP Host Key Verification](./index.md#sftp-host-key-verification).

## Server Connection Limits

Spice opens a new connection, with a new login, for each listing and each read, and has no setting that limits them. For FTP, it also keeps up to four connections to look up file sizes and times. When all four are in use, other reads wait for one. One query that reads two CSV files in two directories opens:

| Protocol | Connections | Used for |
| -------- | ----------- | -------- |
| SFTP | 5 | 1 to list the directories, 4 to read the files |
| FTP | 5 or more | 1 to list the directories, 4 to read the files, and any that look up file details |

Queries that run at the same time add up. In a test, 40 such queries at once had 32 to 42 SFTP connections open together.

OpenSSH refuses new connections at random once 10 are waiting to log in, which is its default `MaxStartups 10:30:100`. In a test against OpenSSH with that default, 60 queries at once got about 20 refusals. A refused query fails with `Failed getting banner`. For datasets that are not accelerated, raise the limit in the server's `sshd_config`:

```text
MaxStartups 100:30:200
```

A higher limit also lets more strangers try to log in at once, so on a server that the internet can reach, first restrict its SSH port to known addresses.

Check the server's other limits too, such as sessions per user, connections per IP address, and tools that block an address after many logins.

## Timeouts

`client_timeout` defaults to `20s`. It limits a connection attempt from start to end, including the login. What happens when the server stops answering after the login depends on the protocol:

- **SFTP.** `client_timeout` also limits each later wait for the server, such as opening a file. Such a wait can happen more than once in a query, so a query can take longer than `client_timeout` to fail.
- **FTP.** A wait for a reply to a command, for a transfer to open, or for the next bytes of a download ends after 60 seconds, or after `client_timeout` when it is longer. The query, or the refresh attempt, then fails with `the server did not answer within <limit>`. A failed refresh is retried as [refresh retries](../../../features/data-acceleration/data-refresh.md#refresh-retries) set. The limit restarts each time bytes arrive, so it does not cut off a slow download while data keeps arriving. A listing that stops answering fails as a whole. The wait for the server to confirm a finished download is bounded by `client_timeout` alone, and fails with `the server did not confirm the download within <client_timeout>`. In v2.5.0-rc.1 and earlier, nothing in the connector limits the wait, so a query can wait for as long as the connection stays open, and a refresh does not end.

Set [`runtime.query.timeout`](../../../reference/spicepod/runtime.md#runtimequerytimeout) to bound a whole query. It applies to every client query, so choose a value above your longest one. It does not apply to refreshes, so watch the age of an accelerated dataset's last refresh:

```yaml
runtime:
  query:
    timeout: 5m
```

Queries on other datasets are answered while a server does not respond.

## Failures & Recovery

- **No retries.** A query fails at once when the server refuses a connection. The next query opens a new connection, so queries work again as soon as the server does. The one exception is an FTP directory that cannot be listed: Spice tries it once more on a new connection.
- **Short downloads.** A query or refresh fails when an FTP server sends less of a file than the size it gave, even when the server reports success.
- **Startup.** Spice keeps trying to load a dataset whose server is down or refuses the login. The dataset loads once the cause is fixed, without a restart.
- **Acceleration.** When a refresh fails, the accelerated table keeps its rows, and the next refresh tries again.

## Capacity & Sizing

- **Listing.** Every query on a dataset that is not accelerated lists every directory under `from` again. Point `from` at the narrowest directory that holds the data.
- **Partitioning.** Set `hive_partitioning_enabled: true` for a `key=value/` directory layout, so that a filter on a partition column reads only the matching files.
- **File format.** Parquet lets a query read only the columns and row groups it needs. CSV and JSON files are read whole.
- **Memory.** Each read is held in memory until it is complete. Prefer several files of moderate size to one large CSV or JSON file.

## Metrics

The connector registers no metrics of its own. Monitor:

- The server: open connections, failed logins, and refused connections. OpenSSH logs refusals at `MaxStartups` in its own log.
- Spice's query metrics, and refresh metrics for accelerated datasets. See [Component Metrics](../../../features/observability/component_metrics.md).
- Dataset status, with `GET /v1/datasets?status=true`.

## Known Limitations

- **SFTP leaves out symbolic links without a warning.** Compare the row count with the server's files when you first load a dataset.
- **A directory that cannot be listed has a different effect for each protocol.** An SFTP dataset does not load. An FTP dataset loads without that directory's files, and Spice logs `Failed to list directory`. The same warning names an FTP link that leads nowhere, and the files beside the link still load.
- **Files that change during a query.** A query can open the same file more than once, and Spice does not check that it is still the same file. Do not replace a file that a query or refresh can read, even with a rename. Give each new file a name that was not used before, write it outside the dataset's path, and then move it into place. Delete an old file only when no query or refresh is reading it.

The connector's page lists its other [limitations](./index.md#limitations).

## Troubleshooting

| Symptom | Likely cause | Resolution |
| ------- | ------------ | ---------- |
| `Failed getting banner` | The server closed the connection before the login, usually because too many were open. | Raise `MaxStartups`, or accelerate the dataset. |
| `Timed out waiting on socket` | The server did not answer within `client_timeout`. | Check the server's load, then raise `client_timeout`. |
| `the server did not answer within <limit>` | An FTP server stopped answering after the login. | Check the server. If it is only slow, raise `client_timeout` above 60 seconds. |
| `Authentication failed (username/password)` | The user name or password is wrong, or the server does not accept password logins. | Check the secret, and `PasswordAuthentication` on the server. |
| `[SFTP(3)] permission denied` | The user cannot list a directory or read a file under `from`. | Give the user read access to all of it, or narrow `from`. |
| `connecting to <host>:<port> failed: Connection refused` | The server is down, or the port is wrong. | Check the server, and `sftp_port`. |
| `got <n> of <size> bytes` | An FTP server ended a download before the end of the file. | Query again. If the error returns, check that the file is not being replaced, and look for the cause in the server's log. |
| Fewer rows than expected | SFTP: the directory holds symbolic links. FTP: a directory could not be listed. | See [Known Limitations](#known-limitations). |
