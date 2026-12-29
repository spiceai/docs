---
title: 'SMB Data Connector'
sidebar_label: 'SMB Data Connector'
description: 'SMB Data Connector Documentation'
---

SMB (Server Message Block) is a network file sharing protocol that provides shared access to files, printers, and serial ports. It is commonly used in Windows environments for network shares but is also supported on Linux (via Samba) and macOS.

The SMB Data Connector enables federated SQL query across [supported file formats](../index.md#file-formats) stored on SMB/CIFS network shares. It requires the SMB 3.1.1 dialect — the only protocol version the connector negotiates — and is compatible with Windows Server 2016+ and Samba 4.x file shares, and NAS devices (Synology, QNAP, etc.) configured for SMB 3.1.1. It does not support SMB encryption, so it cannot read a share that requires it. See [Limitations](#limitations).

## Quickstart

Connect to an SMB share and query Parquet files:

```yaml
datasets:
  - from: smb://fileserver/data/sales/
    name: sales
    params:
      file_format: parquet
      smb_user: ${secrets:smb_user}
      smb_pass: ${secrets:smb_pass}
```

Query the data using SQL:

```sql
SELECT * FROM sales LIMIT 10;
```

## Configuration

### `from`

Specifies the SMB server, share, and path to connect to.

**Format:** `smb://<host>[:<port>]/<share>/<path>`

- `<host>`: The server hostname or IP address
- `<port>`: The server port (optional). Defaults to `445`. The port can also be set with the `smb_port` parameter.
- `<share>`: The share name on the server
- `<path>`: Path to a file or directory within the share (optional)

When pointing to a directory, Spice loads all files within that directory recursively.

**Examples:**

```yaml
# Connect to a specific file
from: smb://fileserver/data/reports/quarterly.parquet

# Connect to a directory (loads all files)
from: smb://fileserver/data/sales/

# Connect to share root
from: smb://fileserver/data/

# Using IP address
from: smb://192.168.1.100/share/data.parquet

# Using a non-standard port
from: smb://fileserver:4450/data/sales/
```

### `name`

The dataset name used as the table name in SQL queries. Cannot be a [reserved keyword](../../../reference/spicepod/keywords.md).

### `params`

| Parameter Name              | Description                                                                                     |
| --------------------------- | ----------------------------------------------------------------------------------------------- |
| `file_format`               | Required when connecting to a directory. See [File Formats](../index.md#file-formats).                   |
| `smb_user`                  | Username for SMB authentication. Use [secrets](../../secret-stores/index.md) syntax: `${secrets:smb_user}`. |
| `smb_pass`                  | Password for SMB authentication. Use [secrets](../../secret-stores/index.md) syntax: `${secrets:smb_pass}`. |
| `smb_port`                  | SMB server port. Default: the port in `from`, or `445`. A value that conflicts with the port in `from` is rejected. |
| `client_timeout`            | Maximum time to wait for each response from the SMB server, including the responses during connection setup and login. E.g. `30s`, `1m`. Default: `30s`. The initial TCP connect is not bounded by this value. |
| `hive_partitioning_enabled` | Enable [Hive-style partitioning](#hive-partitioning) from folder structure. Default: `false`.   |

## Examples

### Basic Connection

Connect to a Windows file share:

```yaml
datasets:
  - from: smb://fileserver.corp.local/shared/analytics/
    name: analytics
    params:
      file_format: parquet
      smb_user: ${secrets:smb_user}
      smb_pass: ${secrets:smb_pass}
```

### Domain Accounts

The connector cannot send a domain with the user name. It sends the whole value of `smb_user` as the name, so a server refuses `DOMAIN\user` with `authentication failed: status=0xC000006D`. Use an account that the server accepts by its name alone, such as a local account on the file server:

```yaml
datasets:
  - from: smb://fileserver/data/reports/
    name: reports
    params:
      file_format: csv
      csv_has_header: true
      smb_user: ${secrets:smb_user}
      smb_pass: ${secrets:smb_pass}
```

### Reading a Single File

When pointing to a specific file, the format is inferred from the file extension:

```yaml
datasets:
  - from: smb://nas.local/backups/database_export.parquet
    name: database_export
    params:
      smb_user: ${secrets:smb_user}
      smb_pass: ${secrets:smb_pass}
```

### Connection with Timeout

Configure a timeout for slow or unreliable network connections:

```yaml
datasets:
  - from: smb://remote-server.example.com/data/
    name: remote_data
    params:
      file_format: parquet
      smb_user: ${secrets:smb_user}
      smb_pass: ${secrets:smb_pass}
      client_timeout: 60s
```

### Custom Port Configuration

Connect to SMB servers running on non-standard ports by setting the port in `from` or with `smb_port`:

```yaml
datasets:
  - from: smb://custom-server.local/share/
    name: custom_data
    params:
      file_format: parquet
      smb_port: 4450
      smb_user: ${secrets:smb_user}
      smb_pass: ${secrets:smb_pass}
```

The port can be set in one place or both. When both are set, they must match; otherwise the dataset fails to load with an error such as:

```text
The port in the URL (4450) conflicts with smb_port (445). Set the port in one place.
```

### Hive Partitioning

Enable Hive-style partitioning to automatically extract partition columns from the folder structure:

```yaml
datasets:
  - from: smb://datalake.corp.local/warehouse/events/
    name: events
    params:
      file_format: parquet
      smb_user: ${secrets:smb_user}
      smb_pass: ${secrets:smb_pass}
      hive_partitioning_enabled: true
```

Given a folder structure like:

```text
/events/
  region=us/
    year=2024/
      data.parquet
  region=eu/
    year=2024/
      data.parquet
```

Queries can filter on partition columns:

```sql
SELECT * FROM events WHERE region = 'us' AND year = '2024';
```

### Multiple Shares from One Server

Load different datasets from multiple shares on the same server:

```yaml
datasets:
  - from: smb://fileserver/sales/
    name: sales
    params:
      file_format: parquet
      smb_user: ${secrets:smb_user}
      smb_pass: ${secrets:smb_pass}

  - from: smb://fileserver/inventory/
    name: inventory
    params:
      file_format: csv
      smb_user: ${secrets:smb_user}
      smb_pass: ${secrets:smb_pass}
```

### Accelerated Dataset

Enable local acceleration for faster repeated queries:

```yaml
datasets:
  - from: smb://archive.corp.local/historical/
    name: historical_data
    params:
      file_format: parquet
      smb_user: ${secrets:smb_user}
      smb_pass: ${secrets:smb_pass}
    acceleration:
      enabled: true
      engine: cayenne
      refresh_check_interval: 1h
```

Accelerate SMB datasets in production. A dataset that is not accelerated depends on its connections to the server for every query, and does not recover when the server closes them. See the [Deployment Guide](./deployment.md).

### TPC-H Benchmark Example

For benchmark configurations with multiple related tables, use YAML anchors to avoid repeating parameters:

```yaml
datasets:
  - from: smb://192.168.1.100/data/benchmarks/tpch/customer.parquet
    name: customer
    params: &smb_params
      file_format: parquet
      smb_user: ${secrets:smb_user}
      smb_pass: ${secrets:smb_pass}

  - from: smb://192.168.1.100/data/benchmarks/tpch/lineitem.parquet
    name: lineitem
    params: *smb_params

  - from: smb://192.168.1.100/data/benchmarks/tpch/orders.parquet
    name: orders
    params: *smb_params
```

## Secrets

Spice integrates with multiple secret stores for secure credential management. Store SMB credentials in a secret store and reference them using the `${secrets:key}` syntax.

```yaml
datasets:
  - from: smb://fileserver/data/
    name: secure_data
    params:
      file_format: parquet
      smb_user: ${secrets:smb_username}
      smb_pass: ${secrets:smb_password}
```

For detailed information, refer to the [secret stores documentation](../../secret-stores/index.md).

## Limitations

The SMB connector is read-only. Write operations such as `put`, `delete`, and `copy` are not supported.

Only username/password authentication is supported. Kerberos is not available, and a user name with a domain is refused.

SMB encryption is not supported. A dataset does not load when the server or the share requires encryption, and fails with `invalid SMB2 header`. [Azure Files requires encryption](https://learn.microsoft.com/en-us/azure/storage/files/storage-files-planning#encryption-in-transit) for storage accounts created in the Azure portal, unless the setting was changed. Without encryption, anyone who can read the network traffic can read the data, so connect over a private network or a VPN.

A dataset that is not [accelerated](../../../features/data-acceleration/index.md) stops answering when the server closes its connections, for example when it restarts, and keeps failing until Spice restarts. Accelerate SMB datasets in production.

Direct network access to the SMB server is required; proxy connections are not supported. The firewall must permit SMB traffic (port 445 by default).

## Troubleshooting

### Connection Timeouts

Spice waits up to `client_timeout` (default `30s`) for each response from the SMB server. When a response does not arrive in time, the operation fails with an error that includes `SMB server read timed out; connection poisoned`. If the server is slow to respond, for example under heavy load, increase the `client_timeout` value:

```yaml
params:
  client_timeout: 120s
```

Verify network connectivity to the server and check that firewall rules permit port 445.

### Authentication Failures

Common causes of authentication failures:

- **Domain in the username**: The connector cannot send a domain. Use an account that the server accepts by its name alone
- **Incorrect credentials**: Verify username and password are correctly stored in your secret store
- **Permission denied**: Ensure the user has read access to the share and files
- **Account locked**: Check if the SMB account is not locked on the server

### Share Access Errors

If you receive "share not found" errors:

- Verify the share name is correct (share names are case-insensitive on Windows)
- Ensure the share exists and is accessible from the network where Spice is running
- Check firewall rules: SMB uses TCP port 445
- Confirm the user has permission to access the share

### File Format Errors

When connecting to a directory, ensure `file_format` is specified and matches the actual file types in the directory. Spice expects all files in a directory to have the same format.

### Debug Logging

Enable debug logging to diagnose SMB connection issues. The runtime reads its log filter from the `SPICED_LOG` environment variable, not `RUST_LOG` (see [Tracing](../../../cli/tracing.md)):

```bash
SPICED_LOG="spiced=INFO,runtime=INFO,smb=DEBUG,runtime_object_store::store::smb=DEBUG" spiced
```

## Cookbook

- A cookbook recipe to configure SMB as a data connector in Spice. [SMB Data Connector](https://github.com/spiceai/cookbook/tree/trunk/smb#readme)
