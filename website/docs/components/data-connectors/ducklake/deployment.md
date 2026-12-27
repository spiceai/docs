---
title: 'DuckLake Deployment Guide'
sidebar_label: 'Deployment Guide'
description: 'Operating guide for the DuckLake data and catalog connectors in production: metadata database, writers, credentials, extensions, sizing, and observability.'
sidebar_position: 10
pagination_prev: null
pagination_next: null
tags:
  - data-connectors
  - ducklake
  - observability
---

Production operating guide for the [DuckLake data connector](./index.md) and the [DuckLake catalog connector](../../catalogs/ducklake.md). Both read a lake through the DuckDB library installed on the host.

## Choose a Metadata Database

A lake keeps its table metadata in a database, and its rows in Parquet files. The metadata database decides who can use the lake at the same time.

| Metadata database | Use it for                                                                                                                                                                                                       |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PostgreSQL        | Production. Several Spice instances and other DuckDB clients read and write the lake at the same time, and each query reads the latest committed data.                                                            |
| Local DuckDB file | One Spice instance on one host. While Spice runs, it holds a lock on the file: another process, including a second Spice instance, cannot open the lake, even to read it, and fails with `Could not set lock on file`. |

To load data into a lake whose metadata is a local file, write to it through Spice, or stop Spice first.

Back up the metadata database together with the data files. The Parquet files alone do not record which rows were deleted or which files belong to a table.

### Share a Local Metadata File

All datasets and catalogs of one Spice instance that name the same local DuckDB file, also through a symlink, share one DuckDB database. Each can write to the lake, and each reads what the others wrote. Because they share the database:

- Set `ducklake_aws_endpoint` and `ducklake_aws_allow_http` the same on each. One that differs from the first to open the lake does not load.
- Give each the same S3 credentials. The credentials loaded last apply to all of them.
- A catalog that sets both `ducklake_open` and `access: read` opens the shared database read-only. A dataset, whatever its `access`, or a catalog without both settings then does not load. Remove `ducklake_open` from the first catalog, or give it write access, and restart Spice.
- Spice keeps the file open, and locked against other processes, until it exits, also after the last dataset that uses it is removed.

Lakes with PostgreSQL metadata have none of these limits.

## Install DuckDB and Its Extensions

Spice's Docker images include the DuckDB library. For any other installation, see [Requirements](./index.md#requirements).

DuckDB downloads the `icu`, `ducklake`, and `httpfs` extensions from `extensions.duckdb.org` when Spice first opens a lake, the `postgres` extension when the metadata is in PostgreSQL, and the `aws` extension when `ducklake_aws_region` or `ducklake_aws_endpoint` is set without an access key. It stores them in `~/.duckdb/extensions/<DuckDB version>/<platform>/`. On a host without internet access, or to keep a restart from depending on the download, put the extensions for the installed DuckDB version in that directory beforehand, for example in the container image. Spice then loads them without a network connection.

## Credentials

- Put the metadata database's password, and any S3 keys, in a [secret store](../../secret-stores/index.md).
- With no `ducklake_aws_*` parameter, DuckDB reads S3 credentials only from the `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, and `AWS_SESSION_TOKEN` environment variables. To use a shared credentials file or an IAM role, set `ducklake_aws_region`. See [AWS S3](./index.md#aws-s3).
- Give the credentials read-only access to the metadata database and the data files unless Spice writes to the lake.

## Capacity and Sizing

- **Memory**: Each dataset opens its own DuckDB database; a catalog opens one for all its tables. Datasets and catalogs that share a local metadata file share one database. By default, each database may use up to 80% of the host's memory, outside `runtime.query.memory_limit`. The connector has no setting to lower it, so leave headroom on the host, and use a catalog rather than many datasets on one lake.
- **Connections**: Each dataset or catalog runs up to 10 DuckDB queries at a time. More wait for a free connection, for up to 30 seconds.
- **Streaming**: Rows are streamed from DuckDB as the query runs, not collected first.
- **Pushdown**: Filters, projections, aggregations, and joins between tables of one lake are sent to DuckDB. Run [`EXPLAIN`](../../../reference/sql/explain.md) to see the SQL that DuckDB receives.
- **Acceleration**: For low-latency or highly concurrent queries, or to keep serving while the lake is unavailable, [accelerate](../../../features/data-acceleration/index.md) the dataset with Spice Cayenne.

## Resilience

The connector has no settings to limit requests to object storage or to change how failed requests are retried. DuckDB makes those requests with its own defaults.

A dataset or catalog whose lake cannot be opened at startup is retried until it loads. The rest of the Spicepod loads normally.

## Metrics

The DuckLake connectors have no metrics of their own. Monitor them through the [runtime metrics](../../../features/observability/index.md): `dataset_load_state` and `dataset_load_errors` for whether each dataset loaded, `catalog_load_state` and `catalog_load_errors` for each catalog, and `query_duration_ms`, `query_returned_rows`, and `query_executions` for queries.

## Task History

DuckLake queries appear in [task history](../../../reference/task_history.md) as part of the SQL query that ran them.

## Upgrades

A newer DuckDB can require a newer version of the lake's metadata. Upgrade every client of the lake together: `ducklake_automatic_migration: true` upgrades the metadata when Spice opens the lake, cannot be undone, and can stop older clients from opening it. Back up the metadata database first.

## Troubleshooting

| Symptom | Likely cause | Resolution |
| ------- | ------------ | ---------- |
| `Failed to load the installed DuckDB library. Install libduckdb on the system library path …` | `libduckdb` is not installed where Spice looks for it. | Install DuckDB as described in [Requirements](./index.md#requirements). |
| `To set the "TimeZone" setting, the icu extension needs to be loaded. But it could not be autoloaded.` | DuckDB cannot download its extensions. | Allow access to `extensions.duckdb.org`, or [install the extensions beforehand](#install-duckdb-and-its-extensions). |
| `Could not set lock on file … Conflicting lock is held in …` | Another process has the local metadata file open. | Stop the other process, or move the metadata to PostgreSQL. |
| `Table with name … does not exist!` | The table is not in the lake, or it is in a schema other than `main`. | Correct `from`. For another schema, use `ducklake:<schema>.<table>`. |
| `Failed to attach DuckLake MetaData … No such file or directory` | The directory in `ducklake_connection_string` does not exist on the host. | Correct the path, or mount the directory in the container. |
