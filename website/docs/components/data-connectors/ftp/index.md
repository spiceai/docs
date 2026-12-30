---
title: 'FTP/SFTP Data Connector'
sidebar_label: 'FTP/SFTP Data Connector'
description: 'FTP/SFTP Data Connector Documentation'
---

FTP (File Transfer Protocol) and SFTP (SSH File Transfer Protocol) are network protocols for transferring files between a client and server. FTP transmits data in plain text, while SFTP provides encrypted file transfer over SSH, making it the preferred choice for secure environments.

The FTP/SFTP Data Connector enables federated SQL query across [supported file formats](../index.md#file-formats) stored on FTP/SFTP servers.

## Quickstart

Connect to an SFTP server and query CSV files:

```yaml
datasets:
  - from: sftp://files.example.com/data/sales/
    name: sales
    params:
      file_format: csv
      sftp_user: ${secrets:sftp_user}
      sftp_pass: ${secrets:sftp_pass}
```

Query the data using SQL:

```sql
SELECT * FROM sales LIMIT 10;
```

## FTP vs SFTP

| Feature         | FTP                       | SFTP                           |
| --------------- | ------------------------- | ------------------------------ |
| Default Port    | 21                        | 22                             |
| Encryption      | None (plain text)         | SSH encryption                 |
| Authentication  | Username/password         | Username/password              |
| Server identity | Not verified              | Host key in `known_hosts`      |
| Recommended Use | Internal/trusted networks | Production and public networks |

:::tip[Security Recommendation]
Use SFTP instead of FTP whenever possible. FTP transmits credentials and data in plain text, making it vulnerable to interception.
:::

## Configuration

### `from`

Specifies the FTP or SFTP server and path to connect to.

**Format:** `ftp://<host>/<path>` or `sftp://<host>/<path>`

- `<host>`: The server hostname or IP address
- `<path>`: Path to a file or directory on the server

When pointing to a directory, Spice loads all files within that directory recursively.

**Examples:**

```yaml
# Connect to a specific file
from: sftp://files.example.com/data/customers.parquet

# Connect to a directory (loads all files)
from: sftp://files.example.com/data/sales/

# FTP connection
from: ftp://ftp.example.com/exports/reports/
```

### `name`

The dataset name used as the table name in SQL queries. Cannot be a [reserved keyword](../../../reference/spicepod/keywords.md).

### `params`

#### FTP Parameters

| Parameter Name              | Description                                                                                                  |
| --------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `file_format`               | Required when connecting to a directory. See [File Formats](../index.md#file-formats).                                |
| `ftp_user`                  | Required. Username for FTP authentication.                                                                   |
| `ftp_pass`                  | Required. Password for FTP authentication. Use [secrets](../../secret-stores/index.md) syntax: `${secrets:my_ftp_pass}`. |
| `ftp_port`                  | FTP server port. Default: `21`.                                                                              |
| `client_timeout`            | Wall-clock bound for one connection attempt — TCP connect, server greeting and login together. E.g. `30s`, `1m`. Default: `20s`. |
| `hive_partitioning_enabled` | Enable [Hive-style partitioning](#hive-partitioning) from folder structure. Default: `false`.                |

#### SFTP Parameters

| Parameter Name              | Description                                                                                                    |
| --------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `file_format`               | Required when connecting to a directory. See [File Formats](../index.md#file-formats).                                  |
| `sftp_user`                 | Required. Username for SFTP authentication.                                                                    |
| `sftp_pass`                 | Required. Password for SFTP authentication. Use [secrets](../../secret-stores/index.md) syntax: `${secrets:my_sftp_pass}`. |
| `sftp_port`                 | SFTP server port. Default: `22`.                                                                               |
| `client_timeout`            | Wall-clock bound for one connection attempt — name resolution, TCP connect, SSH handshake and password authentication together. E.g. `30s`, `1m`. Default: `20s`. |
| `hive_partitioning_enabled` | Enable [Hive-style partitioning](#hive-partitioning) from folder structure. Default: `false`.                  |

### SFTP Host Key Verification

Spice verifies the SFTP server before it sends the password, as `ssh` and `sftp` do. It reads `~/.ssh/known_hosts` of the user that runs `spiced`. Spice connects only when this file has an entry for the server and the host key that the server presents matches that entry. Spice never adds or changes entries in the file.

#### Add a server

Run these commands as the user that runs `spiced`:

```bash
mkdir -p ~/.ssh
ssh-keyscan -p 22 files.example.com >> ~/.ssh/known_hosts
ssh-keygen -lf ~/.ssh/known_hosts
```

```text
3072 SHA256:yJ4VCOIOOWvxDlYmmCuu5w/Cx6xrOdTOLTS6tjAws0g files.example.com (RSA)
256 SHA256:TTwqJr9zBNKiSdnBNNsNAP4XxPAg8xyxKU2toj1Vhdk files.example.com (ECDSA)
256 SHA256:+d5F7o6yAKJ9uQ+8Vz3YTnl9xsi9BHBBL2nqptG1pVc files.example.com (ED25519)
```

`ssh-keyscan` does not authenticate the server. Compare the fingerprints with the fingerprints that the server's operator gives you before you use the file. If you already connected to the server with `ssh` or `sftp` as the same user and checked its key, the file already has the entry.

- On port 22, the entry names the host, for example `files.example.com`. On other ports, it names `[host]:port`, for example `[files.example.com]:2222`. `ssh-keyscan -p <port>` writes the correct form.
- The entry must name the host as the dataset's `from` URL does. An entry for an IP address does not match a dataset that uses a host name.
- Hashed entries (`HashKnownHosts yes`) work.
- Spice accepts Ed25519, ECDSA and RSA host keys. One entry for the server is sufficient: Spice asks the server only for the key types that the file has for it.
- Host patterns such as `*.example.com`, and lines that start with `@cert-authority` or `@revoked`, are not supported.

#### Containers and Kubernetes

In a container, the file must exist in the home directory of the user that runs `spiced`. Create the file in the current directory, and compare its fingerprints with the fingerprints that the server's operator gives you:

```bash
ssh-keyscan -p 22 files.example.com > known_hosts
ssh-keygen -lf known_hosts
```

The `spiceai/spiceai` image runs `spiced` as user `65534` with `HOME=/app`, so mount the file at `/app/.ssh/known_hosts`:

```bash
docker run -v "$PWD/known_hosts:/app/.ssh/known_hosts:ro" spiceai/spiceai
```

In Kubernetes, put the file in a ConfigMap. The file holds only public keys, so it does not need a Secret:

```bash
kubectl create configmap sftp-known-hosts --from-file=known_hosts=./known_hosts
```

Then mount it into the `spiced` container. With the [Spice Helm chart](../../../deployment/kubernetes/helm/index.md), add this to `values.yaml`. In your own pod spec, add the same entries to the pod's `volumes` and the `spiced` container's `volumeMounts`:

```yaml
volumes:
  - name: sftp-known-hosts
    configMap:
      name: sftp-known-hosts

volumeMounts:
  - name: sftp-known-hosts
    mountPath: /app/.ssh/known_hosts
    subPath: known_hosts
    readOnly: true
```

A `subPath` mount does not receive ConfigMap updates. Restart the pod after you change the ConfigMap.

#### Errors

A dataset that Spice cannot verify fails to load with one of these errors:

| Error | Cause | Fix |
| ----- | ----- | --- |
| `Cannot verify the SFTP server <host>:<port> because <path> cannot be read` | The file does not exist, `spiced` cannot read it, or the home directory of the user that runs `spiced` is not set. | Add the server as shown above. In a container, mount the file into the home directory of the user that runs `spiced`. |
| `<path> has no Ed25519, ECDSA or RSA host key for the SFTP server <host>:<port>` | The file has no entry for the server, or the entry is for a different port or host name. | Run `ssh-keyscan -p <port> <host> >> <path>`, then check the fingerprints with the server's operator. |
| `The SFTP server <host>:<port> presented the <type> host key SHA256:<fingerprint>, which does not match its entry in <path>` | The server's host key changed, or a different host answered. Spice did not send the password. | Ask the server's operator to confirm the new fingerprint. Then remove the old entry with `ssh-keygen -R <host> -f <path>` (`ssh-keygen -R '[<host>]:<port>' -f <path>` on ports other than 22) and add the server again. |
| `The SSH handshake with the SFTP server <host>:<port> failed: ... Only host keys of the types <path> lists for the server are accepted` | The handshake failed. One cause is that the server has no host key of the types that the file has for it. | Check that the server is reachable, then add its current host keys as shown above. |

## Examples

### Basic SFTP Connection

Connect to an SFTP server with username and password authentication:

```yaml
datasets:
  - from: sftp://sftp.example.com/data/transactions/
    name: transactions
    params:
      file_format: parquet
      sftp_user: datauser
      sftp_pass: ${secrets:sftp_password}
```

### Basic FTP Connection

Connect to an FTP server for internal file access:

```yaml
datasets:
  - from: ftp://ftp.internal.local/exports/daily/
    name: daily_exports
    params:
      file_format: csv
      ftp_user: ftpuser
      ftp_pass: ${secrets:ftp_password}
```

### Reading a Single File

When pointing to a specific file, the format is inferred from the file extension:

```yaml
datasets:
  - from: sftp://files.example.com/reports/quarterly_summary.parquet
    name: quarterly_summary
    params:
      sftp_user: ${secrets:sftp_user}
      sftp_pass: ${secrets:sftp_pass}
```

### Connection with Timeout

Configure a timeout for slow or unreliable connections:

```yaml
datasets:
  - from: sftp://remote-server.example.com/large-datasets/
    name: large_dataset
    params:
      file_format: parquet
      sftp_user: ${secrets:sftp_user}
      sftp_pass: ${secrets:sftp_pass}
      client_timeout: 120s
```

`client_timeout` bounds a connection attempt as a whole, not each stage of it, so a server that accepts the TCP connection and then stops responding — during the FTP greeting or login, or the SSH handshake or authentication — is abandoned once the bound expires rather than waiting indefinitely. When `client_timeout` is not set, a `20s` bound applies.

For SFTP, the same bound also limits each later wait for the server, such as opening a file. A server that is slow to open files needs a longer `client_timeout`.

### Custom Port Configuration

Connect to servers running on non-standard ports:

```yaml
datasets:
  - from: sftp://secure.example.com/data/
    name: secure_data
    params:
      file_format: parquet
      sftp_port: 2222
      sftp_user: ${secrets:sftp_user}
      sftp_pass: ${secrets:sftp_pass}
```

### Hive Partitioning

Enable Hive-style partitioning to automatically extract partition columns from the folder structure:

```yaml
datasets:
  - from: sftp://datalake.example.com/events/
    name: events
    params:
      file_format: parquet
      sftp_user: ${secrets:sftp_user}
      sftp_pass: ${secrets:sftp_pass}
      hive_partitioning_enabled: true
```

Given a folder structure like:

```text
/events/
  year=2024/
    month=01/
      data.parquet
    month=02/
      data.parquet
  year=2025/
    month=01/
      data.parquet
```

Queries can filter on partition columns:

```sql
SELECT * FROM events WHERE year = '2024' AND month = '01';
```

### Multiple Datasets from One Server

Load different datasets from the same SFTP server:

```yaml
datasets:
  - from: sftp://data.example.com/sales/
    name: sales
    params:
      file_format: parquet
      sftp_user: ${secrets:sftp_user}
      sftp_pass: ${secrets:sftp_pass}

  - from: sftp://data.example.com/inventory/
    name: inventory
    params:
      file_format: csv
      sftp_user: ${secrets:sftp_user}
      sftp_pass: ${secrets:sftp_pass}
```

### Accelerated Dataset

Enable local acceleration for faster repeated queries:

```yaml
datasets:
  - from: sftp://archive.example.com/historical/
    name: historical_data
    params:
      file_format: parquet
      sftp_user: ${secrets:sftp_user}
      sftp_pass: ${secrets:sftp_pass}
    acceleration:
      enabled: true
      refresh_check_interval: 1h
```

## Deployment

For server connection limits, timeouts, recovery and sizing in production, see the [Deployment Guide](./deployment.md).

## Limitations

- **Two datasets on one FTP or SFTP server can return each other's rows.** This happens to two `ftp://` datasets, or two `sftp://` datasets, that have the same host in `from` but a different port (`ftp_port`, `sftp_port`) or user (`ftp_user`, `sftp_user`), when a query joins them or two queries run at the same time. No error is returned. Give each dataset a host name of its own, such as two DNS names for one server. See [spiceai/spiceai#18441](https://github.com/spiceai/spiceai/issues/18441).
- **FTP has no encryption.** `ftp://` datasets connect in plain text. FTPS (FTP over TLS) is not supported. Use SFTP when credentials or data cross an untrusted network.
- **FTP uses passive mode only.** Spice opens each data connection to the server in passive mode (`PASV`). Active mode is not supported, so the server and any firewall between it and Spice must accept passive data connections from Spice.
- **FTP servers must support `SIZE` and `MDTM`.** Spice reads each file's size and modification time with these commands, after it switches the session to binary mode. A file whose size the server refuses with reply `550` is left out of a directory. When the server refuses `SIZE` with another reply, or refuses `MDTM`, the whole directory is left out.
- **FTP skips a directory it cannot list.** Spice tries a directory that fails once more on a new connection. When it fails again, Spice logs the warning `Failed to list directory <path>: <error>` and loads the dataset without that directory's files. A link that leads nowhere gives the same warning, and the files beside it still load. When a dataset has fewer rows than expected, look for this warning. See [spiceai/spiceai#18427](https://github.com/spiceai/spiceai/issues/18427).
- **FTP lists large directory trees slowly.** Spice lists one directory at a time and sends at least two commands for each file. A directory with many files or subdirectories can take a long time to load and refresh.
- **SFTP leaves out symbolic links.** A symbolic link in a directory on an SFTP server, to a file or to a directory, is not read, and no warning is logged. The dataset has fewer rows than the server's files. Point `from` at the directory that holds the files, or replace the links with files. FTP datasets do read links.
- **SFTP needs access to every directory.** When the user cannot list one directory under `from`, the whole dataset fails to load with `permission denied`.
- **SFTP accepts password authentication only.** `sftp_user` and `sftp_pass` are the only credentials. Public-key and keyboard-interactive authentication are not supported.
- **Read-only.** Spice reads files from the server. It never writes, moves, or deletes files there.
- **Each read is held in memory.** Spice downloads the part of a file that a query reads into memory before it processes it. A query over a large file needs memory for that file.

## Secrets

Spice integrates with multiple secret stores for secure credential management. Store FTP/SFTP credentials in a secret store and reference them using the `${secrets:key}` syntax.

```yaml
datasets:
  - from: sftp://files.example.com/data/
    name: secure_data
    params:
      file_format: parquet
      sftp_user: ${secrets:sftp_username}
      sftp_pass: ${secrets:sftp_password}
```

For detailed information, refer to the [secret stores documentation](../../secret-stores/index.md).

## Troubleshooting

### Connection Timeouts

Connection attempts are bounded at `20s` by default. If a server is reachable but slow to complete the greeting, login, or SSH handshake, raise `client_timeout`:

```yaml
params:
  client_timeout: 120s
```

### Authentication Failures

Verify credentials are correctly stored in your secret store and that the user has read access to the specified path on the server.

### File Format Errors

When connecting to a directory, ensure `file_format` is specified and matches the actual file types in the directory. Spice expects all files in a directory to have the same format.

## Cookbook

Refer to the [FTP cookbook recipe](https://github.com/spiceai/cookbook/tree/trunk/ftp) for a complete working example.
