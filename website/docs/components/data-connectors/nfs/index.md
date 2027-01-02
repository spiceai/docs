---
title: 'NFS Data Connector'
sidebar_label: 'NFS Data Connector'
description: 'NFS Data Connector Documentation'
---

NFS (Network File System) is a distributed file system protocol that provides transparent remote access to shared files across networks. Originally developed by Sun Microsystems, it is widely used in Unix/Linux environments for sharing files between systems.

The NFS Data Connector enables federated SQL query across [supported file formats](../index.md#file-formats) stored on NFS exports.

:::note[Enterprise edition]
The NFS Data Connector is available in the Spice [Enterprise edition](https://docs.spice.ai/docs/enterprise/getting-started/distributions). It is feature-gated and not included in the default open source build; open source users can build it from source with the `nfs` feature (requires the system `libnfs` library).
:::

:::note[Platform Support]
The NFS Data Connector is available on Linux and macOS. It is not supported on Windows.
:::

## Quickstart

Connect to an NFS export and query Parquet files:

```yaml
datasets:
  - from: nfs://nfs-server.local/exports/data/
    name: data
    params:
      file_format: parquet
```

Query the data using SQL:

```sql
SELECT * FROM data LIMIT 10;
```

## How It Works

Unlike SMB and FTP/SFTP connectors, NFS uses host-based authentication rather than username/password credentials. The NFS server grants access based on the client machine's IP address or hostname, as configured in the server's export rules (typically in `/etc/exports`).

Ensure the host running Spice is authorized to mount the NFS export before configuring the connector. For production, see the [Deployment Guide](./deployment.md).

## Configuration

### `from`

Specifies the NFS server and export path to connect to.

**Format:** `nfs://<host>/<export-path>`

- `<host>`: The server hostname or IP address
- `<export-path>`: The exported directory path on the server

When pointing to a directory, Spice loads all files within that directory recursively.

**Examples:**

```yaml
# Connect to an export root
from: nfs://nfs-server.local/exports/data/

# Connect to a subdirectory within an export
from: nfs://nfs-server.local/exports/data/sales/2024/

# Connect to a specific file
from: nfs://192.168.1.100/data/reports/quarterly.parquet
```

### `name`

The dataset name used as the table name in SQL queries. Cannot be a [reserved keyword](../../../reference/spicepod/keywords).

### `params`

| Parameter Name              | Description                                                                                                                           |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `file_format`               | Required when connecting to a directory. See [File Formats](../index.md#file-formats).                                                         |
| `client_timeout`            | Accepted for consistency with other file connectors, but has no effect on NFS. The value must still be a valid duration (e.g. `30s`). |
| `hive_partitioning_enabled` | Enable [Hive-style partitioning](#hive-partitioning) from folder structure. Default: `false`.                                         |

## Examples

### Basic Connection

Connect to an NFS export:

```yaml
datasets:
  - from: nfs://storage.local/exports/analytics/
    name: analytics
    params:
      file_format: parquet
```

### Reading a Single File

When pointing to a specific file, the format is inferred from the file extension:

```yaml
datasets:
  - from: nfs://nfs-server.local/data/reports/summary.parquet
    name: summary
```

### Reading CSV Files

Connect to an NFS export containing CSV files:

```yaml
datasets:
  - from: nfs://storage.local/exports/csv-data/
    name: csv_data
    params:
      file_format: csv
      csv_has_header: true
```

### Hive Partitioning

Enable Hive-style partitioning to automatically extract partition columns from the folder structure:

```yaml
datasets:
  - from: nfs://datalake.local/warehouse/events/
    name: events
    params:
      file_format: parquet
      hive_partitioning_enabled: true
```

Given a folder structure like:

```text
/events/
  date=2024-01-01/
    data.parquet
  date=2024-01-02/
    data.parquet
  date=2024-01-03/
    data.parquet
```

Queries can filter on partition columns:

```sql
SELECT * FROM events WHERE date = '2024-01-01';
```

### Multiple Exports from One Server

Load different datasets from multiple exports on the same NFS server:

```yaml
datasets:
  - from: nfs://storage.local/exports/sales/
    name: sales
    params:
      file_format: parquet

  - from: nfs://storage.local/exports/inventory/
    name: inventory
    params:
      file_format: csv
```

### Accelerated Dataset

Enable local acceleration for faster repeated queries:

```yaml
datasets:
  - from: nfs://archive.local/historical/
    name: historical_data
    params:
      file_format: parquet
    acceleration:
      enabled: true
      refresh_check_interval: 1h
```

### Combined with Other Data Sources

Join NFS data with other data sources:

```yaml
datasets:
  - from: nfs://datalake.local/exports/transactions/
    name: transactions
    params:
      file_format: parquet

  - from: postgres://db.local/customers
    name: customers

  - from: s3://analytics-bucket/products/
    name: products
    params:
      file_format: parquet
```

```sql
SELECT
  c.name,
  p.product_name,
  t.amount
FROM transactions t
JOIN customers c ON t.customer_id = c.id
JOIN products p ON t.product_id = p.id;
```

## Limitations

- **Read-only.** Spice reads files from the NFS export. It never writes, overwrites, or deletes files on the server.
- **No `refresh_mode: changes`.** NFS datasets have no change feed. An accelerated dataset picks up new or changed files only when it refreshes, by listing the export path again.
- **Files changed during a read.** Spice does not pin a read to one version of a file, because NFS gives it no version or ETag to check. When a file is overwritten while a query or a refresh is reading it, the result can mix data from the old and the new file. Write changed data to a new file name instead of overwriting a file in place.
- **Unchanged single files are read again.** An accelerated dataset whose `from` is a single file reads the whole file on every refresh, even when it has not changed. The S3 connector's `refresh_skip` has no NFS equivalent.
- **Reads are not streamed.** Spice reads each requested byte range of a file into memory in one piece before it processes any of it. A request that covers a whole large CSV or JSON file holds that file in memory at once.
- **One mount per request.** Spice mounts the export again for every directory listing and every file read, and does not reuse the connection. Datasets with many small files spend much of their load time on mounts.
- **Symbolic links and some file names.** Links are left out, and names that hold `#`, `%` or a letter outside ASCII keep a dataset from loading. See [Known Limitations](./deployment.md#known-limitations).
- **No timeout setting.** `client_timeout` has no effect, as described under [Timeout Errors](#timeout-errors).

## Authentication and Access Control

NFS relies on the server's export configuration for access control. The NFS server administrator must configure the export rules to grant read access to the host running Spice.

**Example NFS server export configuration** (`/etc/exports`):

```text
/exports/data    192.168.1.0/24(ro,sync,no_subtree_check)
/exports/data    spice-host.local(ro,sync,no_subtree_check)
```

This grants read-only access to all hosts on the `192.168.1.0/24` subnet and to `spice-host.local`. Linux servers refuse connections from ports above 1023 by default, and Spice uses such a port unless it runs as root. See [Exports & Identity](./deployment.md#exports--identity) for the two ways to handle this.

## Troubleshooting

### Connection Errors

If you receive `cannot connect to the server` or `did not allow Spice to mount` errors:

- Verify the NFS server is running and accessible from the Spice host
- Check that the export path exists on the server
- Ensure the Spice host is authorized in the server's export configuration
- When Spice does not run as root, check the [port that it connects from](./deployment.md#exports--identity)
- Verify that the firewall accepts NFS traffic on the ports in [Network](./deployment.md#network)

### Permission Denied

If you can connect but receive permission errors:

- Verify the export grants read access to the Spice host
- Check file permissions on the exported directory
- Ensure the export uses appropriate UID/GID mapping options

### Timeout Errors

Setting `client_timeout` does not change NFS timeouts. The libnfs bindings Spice uses do not expose a timeout setting, so the value is parsed and then ignored. Set [`runtime.query.timeout`](../../../reference/spicepod/runtime.md#runtimequerytimeout) to end a query that waits for the server. For timeouts on slow or unreliable networks, check latency and packet loss between the Spice host and the NFS server.

### File Format Errors

When connecting to a directory, ensure `file_format` is specified and matches the actual file types in the directory. Spice expects all files in a directory to have the same format.

## Platform Requirements

The NFS connector requires the `libnfs` library to be installed on the system:

**Ubuntu/Debian:**

```bash
sudo apt-get install libnfs-dev
```

**macOS:**

```bash
brew install libnfs
```
