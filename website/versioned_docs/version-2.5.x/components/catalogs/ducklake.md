---
title: 'DuckLake Catalog Connector'
sidebar_label: 'DuckLake'
description: 'Connect to a DuckLake catalog for federated SQL query.'
sidebar_position: 6
pagination_prev: null
pagination_next: null
tags:
  - catalogs
  - ducklake
  - data-connectors
  - write
---

Connect to a [DuckLake](https://ducklake.select/) catalog for federated SQL query. DuckLake is an open lakehouse format that stores metadata in a SQLite-compatible database (or PostgreSQL) and data in Parquet files, providing lakehouse-style operations without a separate metadata service.

For connecting to individual DuckLake tables, see the [DuckLake Data Connector documentation](../data-connectors/ducklake/index.md). To run either connector in production, see the [Deployment Guide](../data-connectors/ducklake/deployment.md).

## Requirements

The DuckLake catalog connector reads and writes DuckLake tables through the DuckDB library installed on the host (`libduckdb`), which Spice loads over [ADBC](https://arrow.apache.org/adbc/). DuckDB 1.5.2 or later is required. DuckDB 1.4 cannot stage DuckLake writes; for its support status, see the [DuckDB release calendar](https://duckdb.org/release_calendar). DuckDB 1.5.0 and 1.5.1 return wrong results for some DuckLake reads. Neither is supported. Spice's Docker images include `libduckdb` 2.0.0, so this requirement applies only to a `spiced` binary installed outside them.

To install it, download the DuckDB C/C++ shared library from the [DuckDB installation page](https://duckdb.org/install/) and place `libduckdb.so` (Linux) or `libduckdb.dylib` (macOS) on the system library path, or register a `duckdb` [ADBC driver manifest](https://arrow.apache.org/adbc/current/format/driver_manifests.html). Spice checks the library's version each time it opens a catalog. When the library is missing or older than 1.5.2, that catalog fails to load, and the rest of the Spicepod loads normally:

```text
Failed to load the installed DuckDB library: version v1.5.1 is older than the minimum supported version 1.5.2. Install DuckDB 1.5.2 or later. For details, visit: https://spiceai.org/docs/components/data-connectors/ducklake
```

## Configuration

```yaml
catalogs:
  - from: ducklake:s3://my-bucket/path/metadata.ducklake
    name: my_lakehouse
    # access: read_write  # Optional. Enable write operations.
    params:
      ducklake_name: ducklake # Optional. Name to attach the catalog as in DuckDB. Defaults to 'ducklake'.
      ducklake_open: /path/to/local.duckdb # Optional. Path to a DuckDB file for persistent storage.
```

## `from`

The `from` field specifies the DuckLake catalog connection. Use `ducklake:<connection_string>`, where `connection_string` is the location of the DuckLake metadata.

Supported connection string formats:

| Backend    | Example                                                                      |
| ---------- | ---------------------------------------------------------------------------- |
| Local file | `ducklake:/path/to/metadata.ducklake`                                        |
| AWS S3     | `ducklake:s3://bucket/path/metadata.ducklake`                                |
| PostgreSQL | `ducklake:postgres:dbname=mydb host=localhost user=postgres`                 |

The connection string can also be provided via the `ducklake_connection_string` parameter. Put no password in `from`: `GET /v1/catalogs`, `SHOW CREATE CATALOG`, and task history show `from` as written. Set a connection string that holds a password in `ducklake_connection_string`, with the password as a secret in single quotes, as in [PostgreSQL metadata backend](#postgresql-metadata-backend). In a key-value string, a space ends an unquoted value and a `\` escapes the next character, so in the stored secret put a `\` before each `\` and `'`. In a URI, percent-encode the password instead. Spice gives DuckDB the password of a PostgreSQL or MySQL metadata database, in key-value form or, for PostgreSQL, as a URI, also one with no `postgres:` prefix, in a DuckDB secret rather than in the connection string it attaches, so the errors DuckDB raises when it cannot connect, which a query's caller and task history read, leave it out; they can name the metadata database's host, port, user, and database. Spice reads the prefix in any case, as DuckDB does, and refuses a PostgreSQL or MySQL connection string it cannot read, such as a URI with a `%` not followed by two hex digits or with a `%00`, saying why.

## `name`

The `name` field specifies the name of the catalog in Spice. Tables from the DuckLake catalog will be available using this name in Spice. The schema hierarchy of the DuckLake catalog is preserved.

## `include`

Use the `include` field to specify which tables to include from the catalog. The `include` field supports glob patterns to match multiple tables.

```yaml
catalogs:
  - from: ducklake:s3://my-bucket/metadata.ducklake
    name: my_lakehouse
    include:
      - 'main.*' # Include all tables in the "main" schema
```

## `exclude`

Optional. Use the `exclude` field to omit tables that would otherwise be included. It is matched against the same table name as `include`, using the same glob syntax, and multiple `exclude` patterns are OR'ed together. `exclude` takes precedence over `include`: a table is registered only when it matches `include` (or no `include` is set) **and** matches no `exclude` pattern.

## `access`

The `access` field controls what operations are allowed on the catalog:

| Access Mode         | Description                                                                          |
| ------------------- | ------------------------------------------------------------------------------------ |
| `read` (default)    | Query tables only. DuckDB opens in read-only mode.                                   |
| `read_write`        | Query and write data (INSERT). DuckDB opens in read-write mode.                      |
| `read_write_create` | Query and write data (INSERT), as with `read_write`. Spice does not run `CREATE` or `DROP` statements on this catalog. See [Create and drop tables](#create-and-drop-tables). |

## `params`

| Parameter Name                     | Description                                                                                                                                           |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ducklake_connection_string`       | The DuckLake metadata location (e.g., `s3://bucket/path/metadata.ducklake`). If omitted, the value from `from: ducklake:<connection_string>` is used. |
| `ducklake_name`                    | The name to attach the DuckLake catalog as in DuckDB. Default: `ducklake`.                                                                            |
| `ducklake_open`                    | Path to an existing DuckDB file for persistent storage. If not provided, an in-memory DuckDB instance is used.                                        |
| `ducklake_aws_region`              | Optional. The AWS region for S3 storage. Default: `us-east-1` when explicit credentials are provided.                                                 |
| `ducklake_aws_access_key_id`       | Optional. The AWS access key ID for S3 storage. Must be set together with `ducklake_aws_secret_access_key`.                                           |
| `ducklake_aws_secret_access_key`   | Optional. The AWS secret access key for S3 storage. Must be set together with `ducklake_aws_access_key_id`.                                           |
| `ducklake_aws_session_token`       | Optional. The AWS session token for S3 storage. Required with temporary (STS) credentials. Ignored, with a warning, unless `ducklake_aws_access_key_id` is also set. |
| `ducklake_aws_endpoint`            | Optional. Custom S3-compatible endpoint URL (e.g., for MinIO).                                                                                        |
| `ducklake_aws_allow_http`          | Optional. Set to `true` to allow HTTP (non-TLS) connections to S3. Default: `false`.                                                                  |
| `ducklake_automatic_migration`     | Optional. Set to `true` to automatically migrate an older DuckLake catalog schema to the version required by the DuckLake extension on attach. Default: `false`. Migration rewrites catalog metadata and **cannot be undone**.                        |

:::info[Timestamps are read in UTC]
Spice pins the DuckDB session backing this catalog to `SET TimeZone = 'UTC'`, so a `TIMESTAMPTZ` column always reaches Spice as `Timestamp(us, "UTC")` rather than carrying the host's timezone into the dataset schema. See the [DuckDB connector](../data-connectors/duckdb/index.md) for why.
:::

## Authentication

### AWS S3

With no `ducklake_aws_*` parameter set, DuckDB reads S3 credentials only from the environment variables `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, and `AWS_SESSION_TOKEN`, and the region from `AWS_REGION`.

To use a shared credentials file (`~/.aws/credentials`) or an IAM role, set `ducklake_aws_region`, and no access key. DuckDB then looks for credentials in the environment variables, the shared credentials file, and the IAM role of the host, in turn.

To provide explicit S3 credentials, use the `ducklake_aws_*` parameters:

```yaml
catalogs:
  - from: ducklake:s3://my-bucket/metadata.ducklake
    name: my_lakehouse
    params:
      ducklake_aws_region: us-west-2
      ducklake_aws_access_key_id: ${secrets:AWS_ACCESS_KEY_ID}
      ducklake_aws_secret_access_key: ${secrets:AWS_SECRET_ACCESS_KEY}
```

For S3-compatible storage (e.g., MinIO), use `ducklake_aws_endpoint`:

```yaml
catalogs:
  - from: ducklake:s3://my-bucket/metadata.ducklake
    name: my_lakehouse
    params:
      ducklake_aws_endpoint: http://minio:9000
      ducklake_aws_access_key_id: ${secrets:MINIO_ACCESS_KEY}
      ducklake_aws_secret_access_key: ${secrets:MINIO_SECRET_KEY}
      ducklake_aws_allow_http: true
```

## Examples

### Local DuckLake catalog

```yaml
catalogs:
  - from: ducklake:/path/to/metadata.ducklake
    name: my_lakehouse
```

### S3-backed DuckLake catalog

```yaml
catalogs:
  - from: ducklake:s3://my-bucket/lakehouse/metadata.ducklake
    name: cloud_lakehouse
```

### PostgreSQL metadata backend

Use PostgreSQL as the metadata storage for multi-user access (note: `from` field does not support secrets replacement):

```yaml
catalogs:
  - from: ducklake
    name: my_lakehouse
    params:
      ducklake_connection_string: "postgres:dbname=ducklake_catalog host=localhost user=postgres password='${secrets:PASSWORD}'"
```

## Write Support

This catalog supports writing data to DuckLake tables using SQL [`INSERT INTO`](../../reference/sql/dml#insert) statements when `access` is set to `read_write` or `read_write_create`.

```yaml
catalogs:
  - from: ducklake:s3://my-bucket/metadata.ducklake
    name: my_lakehouse
    access: read_write
```

```sql
INSERT INTO my_lakehouse.main.customers (id, name, email)
VALUES (1, 'Acme Corp', 'info@acme.com');
```

:::warning[Wait for a refresh after a table is recreated]
If another client drops a table and creates it again with its columns in another order, an `INSERT` through Spice stores values in the wrong columns, without an error, until the catalog's next refresh. The refresh runs every minute. Stop writes to the table before recreating it, and resume them after the refresh.
:::

:::danger[Give a local metadata file one writer]
When the metadata is a local file, write to the lake through this catalog only. A second catalog or a [dataset](../data-connectors/ducklake/index.md) that also writes to the file corrupts it. See the [Deployment Guide](../data-connectors/ducklake/deployment.md#choose-a-metadata-database).
:::

### Create and drop tables

Spice does not run `CREATE SCHEMA`, `CREATE TABLE`, `DROP TABLE`, or `DROP SCHEMA` on a DuckLake catalog. With `access: read_write_create`, such a statement changes nothing and fails:

```text
This feature is not implemented: Unsupported logical plan: CreateMemoryTable
```

Create and drop schemas and tables with DuckDB instead. The catalog lists the change at its next refresh, which runs every minute, without a restart:

```sql
INSTALL ducklake;
INSTALL postgres;
ATTACH 'ducklake:postgres:dbname=ducklake_catalog host=localhost user=postgres' AS lake;

CREATE SCHEMA lake.analytics;
CREATE TABLE lake.analytics.events (id BIGINT, event_type VARCHAR, created_at TIMESTAMP);
```

When the metadata is a local file, another process cannot open it while Spice runs: stop Spice first.

## Secrets

Spice integrates with multiple secret stores to help manage sensitive data securely. For detailed information on supported secret stores, refer to the [secret stores documentation](../secret-stores). Additionally, learn how to use referenced secrets in component parameters by visiting the [using referenced secrets guide](../secret-stores#using-secrets).

:::warning[Limitations]

- Spice supports the catalog schema required by the `ducklake` extension of the installed DuckDB library (1.5.2 or later; see [Requirements](#requirements)). A catalog written by a newer DuckDB release may not be readable by an older installed library. For older catalogs, `ducklake_automatic_migration: true` performs an irreversible [metadata migration](https://ducklake.select/docs/stable/duckdb/guides/troubleshooting#connecting-to-an-older-ducklake) on attach.
- The DuckLake DuckDB extension is downloaded at runtime on first use, requiring network connectivity.
- The `information_schema` and `pg_catalog` system schemas are automatically filtered out during discovery.
- Catalog refresh is non-incremental — a full re-query of `information_schema` is performed on each refresh cycle.
- If a table fails to load during catalog refresh, it is skipped with a warning and does not fail the entire catalog.
- This catalog uses the DuckDB SQL dialect, so the `regexp_match` and `regexp_instr` functions are evaluated in Spice rather than pushed down, and `regexp_count` pushes down only for the call shapes both engines count alike. See [Regular Expression Functions and Federation](../data-connectors/duckdb#regular-expression-functions-and-federation). `AVG` over a decimal column, and a `/` with a decimal operand, are also evaluated in Spice. See [Decimal Averages](../data-connectors/duckdb#decimal-averages) and [Decimal Division](../data-connectors/duckdb#decimal-division).

:::

## Cookbook

- A cookbook recipe to configure DuckLake as a catalog connector in Spice. [DuckLake Catalog Connector](https://github.com/spiceai/cookbook/tree/trunk/catalogs/ducklake#readme)
