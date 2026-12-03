---
title: 'Data Connectors'
sidebar_label: 'Data Connectors'
description: 'Learn how to use Data Connector to query external data.'
image: /img/og/data-connectors.png
sidebar_position: 1
pagination_prev: null
pagination_next: null
tags:
  - data-connectors
  - overview
  - federation
---

Data Connectors provide connections to databases, data warehouses, and data lakes for federated SQL queries and data replication.

Each connector is configured using the `from` field in a dataset definition. For example:

```yaml
datasets:
  - from: postgres:public.orders    # Database connector
    name: orders
    params:
      pg_host: localhost
      pg_db: mydb
      pg_user: reader
      pg_pass: ${secrets:PG_PASS}

  - from: s3://my-bucket/events/    # Object storage connector
    name: events
    params:
      file_format: parquet
      s3_auth: iam_role
```

Supported Data Connectors include:

| Name                               | Description                           | Status            | Protocol/Format              |
| ---------------------------------- | ------------------------------------- | ----------------- | ---------------------------- |
| `adbc`                             | ADBC                                  | Stable            | Arrow                        |
| `databricks (mode: delta_lake)`    | [Databricks][databricks]              | Stable            | S3/Delta Lake                |
| `databricks (mode: spark_connect)` | [Databricks][databricks]              | Stable            | [Spark Connect][spark]       |
| `databricks (mode: sql_warehouse)` | [Databricks][databricks]              | Stable            | SQL Statement Execution API  |
| `delta_lake`                       | Delta Lake                            | Stable            | Delta Lake                   |
| `dremio`                           | [Dremio][dremio]                      | Stable            | Arrow Flight                 |
| `duckdb`                           | DuckDB                                | Stable            | Embedded                     |
| `file`                             | File                                  | Stable            | Parquet, CSV, ORC            |
| `github`                           | GitHub                                | Stable            | GitHub API                   |
| `http`, `https`                    | HTTP(s) (dynamic headers, pagination) | Stable            | Parquet, CSV, JSON           |
| `localpod`                         | [Local dataset replication][localpod] | Stable            |                              |
| `postgres`                         | PostgreSQL (with native WAL CDC)      | Stable            |                              |
| `s3`                               | [S3][s3]                              | Stable            | Parquet, CSV, ORC            |
| `mysql`                            | MySQL (with native binlog CDC)        | Stable            |                              |
| `spice.ai`                         | [Spice.ai][spiceai]                   | Stable            | Arrow Flight                 |
| `dynamodb`                         | Amazon DynamoDB (with Streams)        | Stable            |                              |
| `iceberg`                          | [Apache Iceberg][iceberg] (read+write) | Stable            | Parquet                      |
| `flightsql`                        | FlightSQL                             | Stable            | Arrow Flight SQL             |
| `glue`                             | [AWS Glue][glue]                      | Stable            | Iceberg, Parquet, ORC, CSV   |
| `mongodb`                          | MongoDB (with native Change Streams CDC) | Stable         |                              |
| `graphql`                          | GraphQL                               | Release Candidate | JSON                         |
| `cosmosdb`                         | Azure Cosmos DB (NoSQL)               | Release Candidate |                              |
| `git`                              | [Git repositories][gitrepo]           | Release Candidate |                              |
| `snowflake`                        | Snowflake                             | Release Candidate | Arrow                        |
| `oracle`                           | Oracle                                | Release Candidate | [Oracle ODPI-C][ODPIC]       |
| `ducklake`                         | [DuckLake][ducklake]                  | Beta              | Parquet                      |
| `mssql`                            | Microsoft SQL Server                  | Beta              | Tabular Data Stream (TDS)    |
| `odbc`                             | ODBC (Spice.ai Enterprise)            | Beta              | ODBC                         |
| `spark`                            | Spark                                 | Beta              | [Spark Connect][spark]       |
| `sharepoint`                       | Microsoft SharePoint                  | Beta              | Object-store listing         |
| `kafka`                            | Kafka                                 | Beta              | Kafka + JSON                 |
| `abfs`                             | Azure BlobFS                          | Alpha             | Parquet, CSV, ORC            |
| `clickhouse`                       | ClickHouse                            | Alpha             |                              |
| `debezium`                         | [Debezium CDC][debezium] (Kafka consumer) | Alpha         | Kafka + JSON                 |
| `cdc`                              | [Debezium push ingest][cdc] (no Kafka) | Alpha            | JSON + Avro HTTP             |
| `elasticsearch`                    | Elasticsearch (BM25 + kNN + RRF) (Spice.ai Enterprise) | Alpha   |                              |
| `gcs`, `gs`                        | [Google Cloud Storage][gcs]           | Alpha             | Parquet, CSV, JSON, ORC      |
| `hf`                               | [Hugging Face][huggingface] datasets  | Alpha             | Parquet, CSV, TSV, JSON, JSONL, ORC |
| `ftp`, `sftp`                      | FTP/SFTP                              | Alpha             | Parquet, CSV, ORC            |
| `imap`                             | IMAP                                  | Alpha             | IMAP Emails                  |
| `scylladb`                         | ScyllaDB (Spice.ai Enterprise)        | Alpha             |                              |
| `smb`                              | SMB 3.1.1                             | Alpha             | SMB                          |
| `nfs`                              | NFS (Spice.ai Enterprise)             | Alpha             | Parquet, CSV, JSON, ORC      |

[databricks]: https://github.com/spiceai/cookbook/tree/trunk/databricks#readme
[spark]: https://spark.apache.org/docs/latest/spark-connect-overview.html
[s3]: https://github.com/spiceai/cookbook/tree/trunk/s3#readme
[spiceai]: https://github.com/spiceai/cookbook/tree/trunk/spiceai#readme
[dremio]: https://github.com/spiceai/cookbook/tree/trunk/dremio#readme
[localpod]: https://github.com/spiceai/cookbook/blob/trunk/localpod/README.md
[iceberg]: https://github.com/spiceai/cookbook/tree/trunk/catalogs/iceberg#readme
[glue]: https://github.com/spiceai/cookbook/tree/trunk/glue#readme
[adbc]: https://arrow.apache.org/adbc/
[ODPIC]: https://oracle.github.io/odpi/
[elasticsearch]: ./elasticsearch/index.md
[cosmosdb]: ./cosmosdb/index.md
[huggingface]: ./huggingface.md
[gitrepo]: ./git.md
[debezium]: ./debezium.md
[cdc]: ../../features/cdc/debezium-ingest.md

## File Formats

Data connectors that read files from object stores (S3, Azure Blob, GCS) or network-attached storage (FTP, SFTP, SMB, NFS) support a variety of file formats. These connectors work with both structured data formats (Parquet, CSV) and document formats (Markdown, PDF).

### Specifying File Format

When connecting to a **directory**, specify the file format using `params.file_format`:

```yaml
datasets:
  - from: s3://bucket/data/sales/
    name: sales
    params:
      file_format: parquet
```

When connecting to a **specific file**, the format is inferred from the file extension:

```yaml
datasets:
  - from: sftp://files.example.com/reports/quarterly.parquet
    name: quarterly_report
```

### Supported Formats

| Name                                          | Parameter              | Status  | Description                                                                                                    |
| --------------------------------------------- | ---------------------- | ------- | -------------------------------------------------------------------------------------------------------------- |
| [Apache Parquet](https://parquet.apache.org/) | `file_format: parquet` | Stable  | Columnar format optimized for analytics                                                                        |
| [Apache ORC](../reference/file_format#orc)    | `file_format: orc`     | Stable  | Columnar format. Read-only; a directory of ORC objects infers its schema by merging every object's footer.      |
| [CSV](../reference/file_format#csv)           | `file_format: csv`     | Stable  | Comma-separated values                                                                                         |
| JSON                                          | `file_format: json`    | Stable  | JavaScript Object Notation                                                                                     |
| [Delta Lake](https://delta.io/)               | `file_format: delta`   | Stable  | Open table format with ACID transactions. Object stores only.                                                  |
| [Apache Iceberg](https://iceberg.apache.org/) | `file_format: iceberg` | Stable  | Open table format for large analytic datasets. Object stores only. Requires a [catalog](../catalogs/index.md). |
| Microsoft Excel                               | `file_format: xlsx`    | Alpha   | Excel spreadsheet format (document format)                                                                     |
| Markdown                                      | `file_format: md`      | Stable  | Plain text with formatting (document format)                                                                   |
| Text                                          | `file_format: txt`     | Stable  | Plain text files (document format)                                                                             |
| PDF                                           | `file_format: pdf`     | Beta    | Portable Document Format (document format)                                                                     |
| Microsoft Word                                | `file_format: docx`    | Alpha   | Word document format (document format)                                                                         |
| Microsoft PowerPoint                          | `file_format: pptx`    | Alpha   | PowerPoint presentation format (document format)                                                               |

### Format-Specific Parameters

File formats support additional parameters for fine-grained control. Common examples include:

| Parameter        | Applies To | Description                                      |
| ---------------- | ---------- | ------------------------------------------------ |
| `csv_has_header` | CSV        | Whether the first row contains column headers    |
| `csv_delimiter`  | CSV        | Field delimiter character (default: `,`)         |
| `csv_quote`      | CSV        | Quote character for fields containing delimiters |

For complete format options, see [File Formats Reference](../reference/file_format).

### Applicable Connectors {#object-store-file-formats}

The following data connectors support file format configuration:

| Connector Type               | Connectors                             |
| ---------------------------- | -------------------------------------- |
| **Object Stores**            | S3, Azure Blob (ABFS), GCS, HTTP/HTTPS |
| **Network-Attached Storage** | FTP, SFTP, SMB, NFS                    |
| **Local Storage**            | File                                   |

### File Changes in Federated Datasets

A federated file dataset, one read from these connectors without [acceleration](../../features/data-acceleration/index.md), lists its files again each time a query scans it. Each scan reads the files as they are when it runs: a file added after an earlier query is read, and a file replaced in place is read at its new size and version. Per-file metadata that Spice caches, such as Parquet footers and file statistics, stays in use for files that did not change.

A query answered from the [SQL results cache](../../features/caching/index.md) does not scan the dataset, so it returns the rows from when the result was cached for up to `item_ttl` (1 second by default), plus `stale_while_revalidate_ttl` when that is set, even if the background revalidation fails (see [Stale-While-Revalidate](../../features/caching/index.md#stale-while-revalidate)). Send the `cache-control: no-cache` header with a query that must read the current files.

Listing again adds a directory listing to each scan. On an object store, a listing is one `LIST` request per page of results, and S3 returns at most 1,000 keys per page, so a dataset with many files adds several requests to each scan. An accelerated dataset avoids that cost on the query path: it serves queries from the acceleration and reads the source files when it refreshes.

In v2.4.1 and earlier, a federated file dataset with a `file_format`, such as Parquet or CSV, answers from the file list its first query read, for as long as the runtime runs. A file added later is not read, so counts and aggregates miss its rows, and a file replaced in place can fail to read with errors such as `Requested range was invalid`, or return the old rows. Restart the runtime to read the current files. A dataset read as [documents](#document-formats) lists its files on every scan in those versions as well.

### Hive Partitioning

File-based connectors support Hive-style partitioning, which extracts partition columns from folder names. Enable with `hive_partitioning_enabled: true`.

Given a folder structure:

```text
/data/
  year=2024/
    month=01/
      data.parquet
    month=02/
      data.parquet
```

Configure the dataset:

```yaml
datasets:
  - from: s3://bucket/data/
    name: partitioned_data
    params:
      file_format: parquet
      hive_partitioning_enabled: true
```

Query with partition filters:

```sql
SELECT * FROM partitioned_data WHERE year = '2024' AND month = '01';
```

Spice infers the partition columns from the folders of up to 10 data files under `from`. When the dataset also sets `schema_source_path`, that file supplies only the file schema, and the partition columns still come from the data files under `from`. The schema file's own path is used for partition inference only when every folder between `from` and the file has the `key=value` form, as when `schema_source_path` points at one of the dataset's data files. A schema file kept outside `from`, or in a folder such as `_schema/` under it, therefore adds no partition column. In v2.4.x and earlier, partitions were inferred from the `schema_source_path` file only, so such a dataset got no partition columns, or a wrong column named after the schema file's folder.

Partition pruning improves query performance by reading only the relevant files.

#### `NULL` Partition Values

Hive writes a `NULL` partition value to a directory named `__HIVE_DEFAULT_PARTITION__`, such as `year=__HIVE_DEFAULT_PARTITION__/`. Spice reads that partition column as `NULL` for the rows in such a directory, and reports partition columns as nullable. `WHERE year IS NULL` matches these rows, and `WHERE year = '__HIVE_DEFAULT_PARTITION__'` does not.

In v2.4.2 and earlier, the column held the literal string `__HIVE_DEFAULT_PARTITION__` and was reported as `NOT NULL`. After an upgrade from those releases, an existing `mode: file` acceleration of a dataset with such a directory fails a refresh that reads a row from such a directory, with `Invalid batch column … has null but schema specifies non-nullable`, and keeps serving its existing data. An acceleration with `engine: duckdb` or `engine: turso` fails to load instead, because those engines are removed in v2.5; see [Migrating to Spice Cayenne](../data-accelerators/cayenne/migration.md). A Cayenne acceleration without `partition_by`, with `refresh_mode: full`, and with the partition column in none of `primary_key`, `indexes`, and `on_conflict` recovers in place with [`on_schema_change: sync_all_columns`](../reference/spicepod/datasets#on_schema_change), which makes the partition column nullable. Every other acceleration keeps its `NOT NULL` column under `sync_all_columns`, `drop_and_recreate`, and `mode: file_update`, because a nullability change alone does not trigger recreation, and must be rebuilt from the source. Before you rebuild one:

- Change a `primary_key` that includes the partition column, or the source's `NULL` partition values: Cayenne rejects a `NULL` in a primary key column.
- Keep a copy of the rows a rebuild does not load again: rows the source no longer holds, rows outside the dataset's `refresh_sql` or `refresh_data_window`, such as older rows an append acceleration kept, and writes kept only in the acceleration with `write_mode: acceleration`.
- Check what else shares the acceleration's storage. Datasets share one acceleration file unless each sets its own file path, and Cayenne datasets share one metastore by default, so deleting a shared file or directory, or starting with `mode: file_create` on an engine that recreates the whole file, also discards the other datasets' accelerations.
- If the dataset restores snapshots (`snapshots: enabled` or `bootstrap_only`), a snapshot taken before the upgrade has the old `NOT NULL` column, so a removed acceleration comes back with it. Recover the instances that publish snapshots first, then the instances that only read them:
  - On each publisher (`snapshots: enabled`), set `snapshots: create_only` while you rebuild, so it loads from the source and publishes a corrected snapshot. Rebuild every publisher of the same snapshot location before you set any of them back to `enabled`, because a publisher that still has the old column can publish an old snapshot again.
  - Do not set `create_only` on a reader. A `bootstrap_only` reader would then upload snapshots, which read-only snapshot-store credentials refuse, and Spice rejects `create_only` for a [`refresh_mode: snapshot`](../features/data-acceleration/snapshots) reader. Rebuild a reader only after a rebuilt publisher has published a corrected snapshot.
  - While snapshots from before the upgrade remain in the snapshot location, set [`snapshots_bootstrap_on_failure_behavior`](../features/data-acceleration/snapshots#failure-behavior) to `retry`, not `fallback`. With `fallback`, a failed download of the corrected snapshot loads an older snapshot, which has the old column.

Other file accelerations of Hive-partitioned datasets keep refreshing, and report partition columns as `NOT NULL` until the acceleration is rebuilt.

### Metadata Columns

File-based connectors can expose per-file object store metadata as virtual columns in the dataset schema. These columns are not stored in the data files — they are derived from object store file metadata at query time.

#### Available Columns

| Column           | Type                   | Description                     |
| ---------------- | ---------------------- | ------------------------------- |
| `_location`      | `Utf8`                 | Full URI of the source file     |
| `_last_modified` | `Timestamp(µs, "UTC")` | When the file was last modified |
| `_size`          | `UInt64`               | File size in bytes              |

#### Enabling Metadata Columns

Metadata columns are enabled by adding a `metadata` section to the dataset definition with each desired column set to `enabled`:

```yaml
datasets:
  - from: s3://bucket/data/
    name: my_data
    params:
      file_format: parquet
    metadata:
      _location: enabled
      _last_modified: enabled
      _size: enabled
```

Each column can be individually enabled or omitted:

```yaml
metadata:
  _location: enabled     # Only add the _location column
```

:::note
If the data files already contain a column with the same name as a metadata column (e.g., a Parquet file with a `_size` column), the metadata column is not added to avoid conflicts.
:::

#### Querying Metadata Columns

Once enabled, metadata columns appear alongside the regular data columns:

```sql
SELECT * FROM my_data LIMIT 3;
```

```shell
+----+---------+------+-------+-----+----------------------+--------------------------------------------------------------+-------+
| id | value   | year | month | day | _last_modified       | _location                                                    | _size |
+----+---------+------+-------+-----+----------------------+--------------------------------------------------------------+-------+
| 0  | value_0 | 2022 | 1     | 1   | 2024-10-10T05:36:59Z | s3://bucket/data/year=2022/month=1/day=1/data_0.parquet      | 2317  |
| 1  | value_1 | 2022 | 1     | 1   | 2024-10-10T05:36:59Z | s3://bucket/data/year=2022/month=1/day=1/data_0.parquet      | 2317  |
| 2  | value_2 | 2022 | 1     | 1   | 2024-10-10T05:36:59Z | s3://bucket/data/year=2022/month=1/day=1/data_0.parquet      | 2317  |
+----+---------+------+-------+-----+----------------------+--------------------------------------------------------------+-------+
```

Metadata columns can be used in filters, projections, aggregations, and joins like any other column:

```sql
-- Filter by file location
SELECT id, value FROM my_data
WHERE _location = 's3://bucket/data/year=2022/month=1/day=1/data_0.parquet';

-- Find recently modified files
SELECT DISTINCT _location, _last_modified FROM my_data
WHERE _last_modified > '2024-01-01T00:00:00Z';

-- Aggregate by file
SELECT _location, COUNT(*) AS row_count, _size
FROM my_data
GROUP BY _location, _size
ORDER BY _location;
```

#### File Listing Pruning with Metadata Columns

When a query filters on enabled metadata columns, Spice evaluates the filter against each object's listing metadata and skips the files it excludes before opening them. A skipped file is never opened, so its footer is not read and a compressed file such as `jsonl.gz` is not decompressed. Query results are unchanged.

This helps an `append` refresh that uses `_last_modified` as its `time_column`, which enables the column automatically. Each refresh filters on `_last_modified > <last refresh watermark>`, so a refresh with no new files reads no data files.

A condition prunes the listing when it references only metadata columns (`_location`, `_last_modified`, `_size`). It is evaluated the same way as a row-level `WHERE`, so it can use comparisons, `BETWEEN`, `IN`, `LIKE`, casts, `OR`, `NOT`, and expressions that evaluate to a constant, such as `now() - INTERVAL '1 day'`. Both of these queries read only the files that match:

```sql
SELECT * FROM my_data WHERE _last_modified > now() - INTERVAL '1 day';

SELECT * FROM my_data WHERE _size > 1048576 OR _location LIKE '%/year=2024/%';
```

Conditions joined by `AND` are considered separately, so `_last_modified > '2024-01-01T00:00:00Z' AND id = 0` still prunes by `_last_modified`. A single condition that mixes a metadata column with a data column, such as `_last_modified > '2024-01-01T00:00:00Z' OR id = 0`, does not prune the listing: Spice reads every file and applies the condition to each row.

A `_location = '<uri>'` or `_location IN (...)` condition reads only the named objects. Every other condition in the query, including a filter on a Hive partition column, still applies to the rows of those objects.

#### Queries That Read Only Partition or Metadata Columns

Hive partition columns and metadata columns have the same value in every row of a file. When a query reads only these columns and answers them with `GROUP BY`, `DISTINCT`, `MAX`, or `MIN`, Spice needs one row per file instead of every row. Two common queries have this shape:

```sql
-- Find the newest partition
SELECT year FROM partitioned_data GROUP BY year ORDER BY year DESC LIMIT 1;

-- Find the most recent file change
SELECT MAX(_last_modified) FROM my_data;
```

Spice answers these queries in one of two ways:

- When every file reports an exact row count, such as Parquet, and the query reads only partition columns, Spice builds the result from the file listing and opens no data files.
- Otherwise, including JSON, CSV, and compressed files, and any query that reads a metadata column, Spice reads at most the first record of each file. `EXPLAIN` shows `first_record_probe=true` on the scan.

Files with no rows are skipped in both cases, so an empty partition does not appear in the result. A filter on partition or metadata columns keeps the optimization. A filter on a data column, or an aggregate that depends on row counts, such as `COUNT`, `SUM`, or `AVG`, reads the files in full.

#### Applicable Connectors

Metadata columns are supported by file-listing connectors:

| Connector Type               | Connectors                        |
| ---------------------------- | --------------------------------- |
| **Object Stores**            | S3, Azure Blob (ABFS), Google Cloud Storage, HTTP/HTTPS, Hugging Face |
| **Network-Attached Storage** | FTP, SFTP, SMB, NFS               |
| **Local Storage**            | File                              |

These columns come from the file listing. The [Delta Lake](./data-connectors/delta-lake) connector reads a table through its transaction log and does not add them. A `delta_lake` dataset has no `_location`, `_last_modified`, or `_size` column from this mechanism, and `metadata._location: enabled` does not create one.

## Schema Inference

Spice infers the schema for each dataset from its data source at startup. The inferred schema defines the column names, data types, and nullability used by the dataset for the lifetime of that runtime process.

Schema inference happens once, when the dataset is first registered. Some connectors support tuning the inference behavior with connector-specific parameters:

| Connector                             | Parameter                          | Default | Description                                         |
| ------------------------------------- | ---------------------------------- | ------- | --------------------------------------------------- |
| [Kafka](data-connectors/kafka)        | `schema_infer_max_records`         | 1       | Number of messages sampled to infer the JSON schema |
| [DynamoDB](data-connectors/dynamodb)  | `schema_infer_max_records`         | 10      | Number of items sampled to infer the schema         |
| [MongoDB](data-connectors/mongodb)    | `mongodb_schema_infer_max_records` | 400     | Number of documents sampled to infer the schema     |
| [CSV files](../reference/file_format) | `csv_schema_infer_max_records`     | 1000    | Number of rows sampled to infer the CSV schema      |

For connectors that read self-describing formats (Parquet, Arrow, Avro), the schema is read directly from file metadata and does not require sampling.

### Runtime Schema Changes

Accelerated datasets keep the schema registered at startup. The default [`on_schema_change: block`](../reference/spicepod/datasets#on_schema_change) does not adopt a later source change. The dataset stays healthy and continues to serve queries on the registered schema. A refresh that cannot write the new source rows into that schema fails, for example:

```
Failed to load data for dataset <name>: Cannot cast struct field ...
```

That failure is intentional. Incompatible source changes stay blocked until an explicit policy accepts them. Plan the rollout, then set one of:

| Policy               | What it accepts                                                                                                      |
| -------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `block` (default)    | Nothing. The registered schema stays in force.                                                                       |
| `fail`               | Nothing. The dataset reports an error status with an actionable message while the source schema diverges, and recovers if the source reverts. |
| `append_new_columns` | New nullable columns. Type and nullability changes stay on `block`.                                                 |
| `sync_all_columns`   | Lossless widening changes: new nullable columns, widened types, relaxed nullability. Removals and narrowing stay blocked. |
| `drop_and_recreate`  | Widening changes in place, and a destructive rebuild for incompatible changes. The rebuild runs only with `refresh_mode: full`. |

Restarting the runtime re-infers the schema from the source. [`acceleration.mode: file_update`](../reference/spicepod/datasets#accelerationmode) drops and recreates the accelerated table when an incompatible change is found, leaving the acceleration file in place; a streaming dataset (`refresh_mode: changes`, or `refresh_mode: append` from a stream) only when it has a schema checkpoint, which it writes when it creates or loads an acceleration [snapshot](../features/data-acceleration/snapshots). Federated queries against a dataset that is not accelerated always see the live source schema; `on_schema_change` does not apply to them. Parquet, ORC, CSV, TSV, and JSON file datasets also report a registered column that disappears from the source files: they keep the schema registered at startup, as described in [File datasets: missing columns](#file-missing-columns).

#### File datasets: missing columns {#file-missing-columns}

Parquet, ORC, CSV, TSV, and JSON file datasets (on `file:`, `s3:`, `abfs:`, `gs:`, and the other object-store connectors) fill a registered column with `NULL` when a file does not carry it. That is what lets older files coexist with newer files that add a column. When a registered column that a scan reads is missing from **every** file the scan reads, the source schema has changed, for example the column was renamed or dropped upstream, and Spice reports it instead of silently returning `NULL`:

- **Acceleration refresh:** the refresh fails with an error naming the dataset and the missing columns, and the accelerated table keeps serving the last loaded data. The error appears in the runtime log and in `runtime.task_history`. Restore the column in the source files, or restart the runtime so the dataset registers the new schema. A refresh that reads only some files, for example a `refresh_sql` that filters on a partition column, logs a `WARN` instead of failing, because the files it selects may predate the column.
- **Federated queries** (non-accelerated datasets and federated views): the query still returns `NULL` for the missing columns, and the runtime logs a `WARN` naming the dataset and columns once per change.

A scan checks only the registered columns it reads: a query such as `SELECT SUM(id) FROM orders` reports nothing about a missing `amount_cents` column, and neither does a refresh whose `refresh_sql` selects other columns. A column some scanned file still carries is not reported, and new columns in the source files are ignored until the runtime restarts. Datasets that set `schema_source_path` are not checked, because their schema can name columns the data files do not carry yet. An ORC dataset that reads a folder is the exception: it ignores `schema_source_path` and infers its schema from the files it scans, so it is checked. A CSV or TSV file's header lists all of its columns, so a header that no longer names a registered column is reported as above. Headerless CSV and TSV files (`csv_has_header: false` or `tsv_has_header: false`) are not checked, because their columns are matched by position.

JSON and NDJSON datasets are checked by reading the object keys of every record in the scanned files. A record can omit a nullable key, so a registered key that no current record carries fails an acceleration refresh only when the records also carry a key the dataset did not register, which is how a renamed key appears. Without such a key, the refresh logs a `WARN` and loads `NULL` for that column. A JSON source with no records is not treated as a change, so a full refresh of an empty file clears the accelerated table.

v2.4.1 and earlier do not check for missing columns on any file dataset. The check is new in v2.5.0.

:::tip[Recommendation]
Pin a known-good schema version in the data source or use the [`columns`](../reference/spicepod/datasets#columns) configuration to explicitly define the expected columns. This makes schema expectations explicit and produces clear errors if the source drifts.
:::
| Name                                          | Parameter              | Supported | Is Document Format |
| --------------------------------------------- | ---------------------- | --------- | ------------------ |
| [Apache Parquet](https://parquet.apache.org/) | `file_format: parquet` | ✅         | ❌                  |
| [Apache ORC](../reference/file_format#orc)    | `file_format: orc`     | ✅         | ❌                  |
| [CSV](../reference/file_format#csv)           | `file_format: csv`     | ✅         | ❌                  |
| [Delta Lake](https://delta.io/)               | `file_format: delta`   | ✅         | ❌                  |
| [Apache Iceberg](https://iceberg.apache.org/) | `file_format: iceberg` | ✅         | ❌                  |
| JSON                                          | `file_format: json`    | ✅         | ❌                  |
| Microsoft Excel                               | `file_format: xlsx`    | Alpha     | ✅                  |
| Markdown                                      | `file_format: md`      | ✅         | ✅                  |
| Text                                          | `file_format: txt`     | ✅         | ✅                  |
| PDF                                           | `file_format: pdf`     | Beta      | ✅                  |
| Microsoft Word                                | `file_format: docx`    | Alpha     | ✅                  |
| Microsoft PowerPoint                          | `file_format: pptx`    | Alpha     | ✅                  |

### Document Formats {#document-formats}

<!-- Backwards compatibility anchor for older versioned docs -->
<a id="document-support"></a>

Document formats (Markdown, Text, PDF, Word, Excel, PowerPoint) are handled differently from structured data formats. Each file becomes a row in the resulting table, with the file contents stored in a `content` column.

:::warning[Note]
Document formats in Alpha (DOCX, XLSX, PPTX) may not parse all structure or text from the underlying documents correctly.
:::

#### Document Size Limits

PDF and Office files are compressed, so a small file can expand to many gigabytes when it is read. To bound memory use, Spice measures the decompressed size of each PDF, DOCX, XLSX, and PPTX file before the parser reads it, and rejects a file that exceeds a limit. The limits are fixed and cannot be configured.

| Format             | Limit                                                                               |
| ------------------ | ----------------------------------------------------------------------------------- |
| DOCX, XLSX         | 64 MiB per decompressed archive entry, and 256 MiB for all entries of one file      |
| PPTX               | 64 MiB per decompressed slide (`ppt/slides/slideN.xml`), and 256 MiB for all slides of one file. Other entries, such as embedded media, are not read |
| DOCX, XLSX, PPTX   | 64 MiB of extracted text per file                                                   |
| PDF                | 256 MiB for all compressed streams of one file, after decompression                 |

When a PDF stream's filter chain ends in an image codec (`DCTDecode`, `JPXDecode`, `CCITTFaxDecode`, or `JBIG2Decode`), the decoded image is not counted toward the PDF limit, because its size is bounded by the image's dimensions. The output of any filter before the codec, such as `ASCII85Decode` or `FlateDecode`, still counts, and a chain with an image codec anywhere but last is rejected. A PDF whose stream filter cannot be measured is rejected even when it is small: this includes `LZWDecode`, encrypted streams, an unrecognized filter, and a `/Filter` given as an indirect reference. A stream whose `/DecodeParms` declares a predictor (`/Predictor`) is measured when the predictor applies to the final stage of a filter chain that ends in `FlateDecode`, as in cross-reference streams and PNG-predicted images, because the predictor does not add bytes to the Flate output. Any other predictor is rejected: a predictor on a stage that feeds another stage, a predictor after `LZWDecode`, a single `/DecodeParms` dictionary for a chain of more than one filter, and a `/DecodeParms` given as an indirect reference, with a predictor nested inside another value, or with more than one predicting entry. Password-protected Office files and the legacy binary formats (`.doc`, `.xls`) are not supported. An XLSX worksheet that lists its cells out of row and column order fails with an error that contains, for example, `worksheet 'Sheet1' lists cell (row 2, column 1) out of order`.

Reading a rejected file fails with an error that names the format and the limit it exceeded. For example, a DOCX file whose `word/document.xml` entry decompresses to 1 GiB fails with:

```text
Failed to parse DOCX document: archive entry 'word/document.xml' decompresses to more than 64 MiB, the per-entry limit. Documents this large are not supported, and the file may be maliciously crafted (for example, a decompression bomb). See: https://spiceai.org/docs/features/document-processing
```

#### Archive Consistency Checks

Spice checks that each DOCX, XLSX, and PPTX file is a consistent ZIP archive before it reads any entry. A file is rejected when a local file header disagrees with its central directory entry, when two entries share a name, or when entries overlap, because different ZIP readers can see different content in such a file ([GHSA-m665-v7pm-7grj](https://github.com/zip-rs/zip2/security/advisories/GHSA-m665-v7pm-7grj)). Reading a rejected file fails with an error that starts with `Internal parsing DOCX document. Error:` (`XLSX` or `PPTX` for those formats).

XLSX files are read with [calamine](https://github.com/tafia/calamine) 0.37. An XLSX file must contain the `_rels/.rels` part, which files saved by Microsoft Excel include; a file without it fails to parse. Leading and trailing spaces, tabs, and line breaks are removed from each text element of a cell unless that element sets `xml:space="preserve"`. A rich-text cell stores each formatted run in its own text element, so a space at the edge of a run is lost: runs `Hello ` and `world` read as `Helloworld`.

#### Document Table Schema

| Column     | Type   | Description                       |
| ---------- | ------ | --------------------------------- |
| `location` | String | Path to the source file           |
| `content`  | String | Full text content of the document |

#### Example

Consider a local filesystem:

```shell
>>> ls -la
total 232
drwxr-sr-x@ 22 jeadie  staff    704 30 Jul 13:12 .
drwxr-sr-x@ 18 jeadie  staff    576 30 Jul 13:12 ..
-rw-r--r--@  1 jeadie  staff   1329 15 Jan  2024 DR-000-Template.md
-rw-r--r--@  1 jeadie  staff   4966 11 Aug  2023 DR-001-Dremio-Architecture.md
-rw-r--r--@  1 jeadie  staff   2307 28 Jul  2023 DR-002-Data-Completeness.md
```

And the spicepod

```yaml
datasets:
  - name: my_documents
    from: file:docs/decisions/
    params:
      file_format: md
```

A Document table will be created.

```shell
>>> SELECT * FROM my_documents LIMIT 3
+----------------------------------------------------+--------------------------------------------------+
| location                                           | content                                          |
+----------------------------------------------------+--------------------------------------------------+
| Users/docs/decisions/DR-000-Template.md            | # DR-000: DR Template                            |
|                                                    | **Date:** <>                                     |
|                                                    | **Decision Makers:**                             |
|                                                    | - @<>                                            |
|                                                    | - @<>                                            |
|                                                    | ...                                              |
| Users/docs/decisions/DR-001-Dremio-Architecture.md | # DR-001: Add "Cached" Dremio Dataset            |
|                                                    |                                                  |
|                                                    | ## Context                                       |
|                                                    |                                                  |
|                                                    | We use [Dremio](https://www.dremio.com/) to p... |
| Users/docs/decisions/DR-002-Data-Completeness.md   | # DR-002: Append-Only Data Completeness          |
|                                                    |                                                  |
|                                                    | ## Context                                       |
|                                                    |                                                  |
|                                                    | Our Ethereum append-only dataset is incomple...  |
+----------------------------------------------------+--------------------------------------------------+
```

## Identifier Case Sensitivity and Quoting

Spice follows [PostgreSQL conventions](../../reference/sql/select.md) for identifier handling: **unquoted identifiers are normalized to lowercase**. This applies to both the `from` field in dataset definitions and the `name` field used for SQL queries.

### Quoting in the `from` field

To reference a table or schema with mixed-case or uppercase characters in the `from` field, wrap each case-sensitive part in double quotes:

```yaml
datasets:
  # Without quoting — "ActionExecutions" is lowercased to "actionexecutions"
  - from: postgres:my_schema.ActionExecutions
    name: action_executions

  # With quoting — case is preserved for the table name
  - from: postgres:my_schema."ActionExecutions"
    name: action_executions

  # Quote each part individually as needed
  - from: postgres:"MySchema"."ActionExecutions"
    name: action_executions
```

Each dotted part of the identifier is treated independently — quote only the parts that require case preservation. For example, `postgres:my_schema."ActionExecutions"` preserves the case of `ActionExecutions` while `my_schema` is normalized to lowercase.

This applies to all federated database connectors where the `from` field references a table identifier (e.g. `postgres`, `mysql`, `snowflake`, `databricks`, `clickhouse`, `mssql`, `duckdb`, `dremio`, `flightsql`, `spark`, `mongodb`, `oracle`, `adbc`). Connectors that interpret `from` as a file path (e.g. `s3`, `delta_lake`, `ftp`, `abfs`) do not apply identifier normalization.

### Quoting in the `name` field

The `name` field controls the table name used in Spice SQL queries and follows the same lowercase normalization. To preserve case in the dataset name, wrap the value in double quotes. In YAML, use single quotes around the double-quoted value:

```yaml
datasets:
  - from: postgres:my_schema."ActionExecutions"
    name: '"ActionExecutions"'
```

```sql
-- Query using the preserved-case name
SELECT * FROM "ActionExecutions";
```

If you don't need to preserve case in queries, a lowercase `name` works without quoting:

```yaml
datasets:
  - from: postgres:my_schema."ActionExecutions"
    name: action_executions
```

```sql
SELECT * FROM action_executions;
```

Dataset `name` quoting works regardless of connector type. See the [datasets `name` reference](../../reference/spicepod/datasets.md#name) for more details.

## Data Connector Docs

import DocCardList from '@theme/DocCardList';

<DocCardList />
