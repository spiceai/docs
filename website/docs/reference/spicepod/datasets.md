---
title: 'Datasets'
sidebar_label: 'Datasets'
description: 'Datasets YAML reference'
tags:
  - reference
  - datasets
  - spicepod
---

A Spicepod can contain one or more `datasets` referenced by relative path or defined inline.

Inline example:

`spicepod.yaml`

```yaml
datasets:
  - from: spice.ai/spiceai/quickstart/datasets/taxi_trips
    name: taxi_trips
    acceleration:
      enabled: true
      mode: memory # / file
      engine: cayenne
      refresh_check_interval: 1h
      refresh_mode: full / append # / changes / caching / snapshot
```

`spicepod.yaml`

```yaml
datasets:
  - from: databricks:spiceai.datasets.specific_table
    name: uniswap_eth_usd
    params:
      environment: prod
    acceleration:
      enabled: true
      mode: memory # / file
      engine: cayenne
      refresh_check_interval: 1h
      refresh_mode: full / append # / changes / caching / snapshot
```

Relative path example:

`spicepod.yaml`

```yaml
datasets:
  - ref: datasets/taxi_trips
```

`datasets/taxi_trips/dataset.yaml`

```yaml
from: spice.ai/spiceai/quickstart/datasets/taxi_trips
name: taxi_trips
acceleration:
  enabled: true
  refresh_check_interval: 1h
```

## `from`

The `from` field is a string that represents the Uniform Resource Identifier (URI) for the dataset. This URI is composed of two parts: a prefix indicating the Data Connector to use to connect to the dataset, a delimiter, and the path to the dataset within the source.

The syntax for the `from` field is as follows:

```yaml
from: <data_connector>:<path>
# OR
from: <data_connector>/<path>
# OR
from: <data_connector>://<path>
```

Where:

- `<data_connector>`: The Data Connector to use to connect to the dataset

  Currently supported data connectors:
  - [`spiceai`](../../components/data-connectors/spiceai)
  - [`dremio`](../../components/data-connectors/dremio)
  - [`spark`](../../components/data-connectors/spark/index.md)
  - [`databricks`](../../components/data-connectors/databricks)
  - [`s3`](../../components/data-connectors/s3)
  - [`postgres`](../../components/data-connectors/postgres)
  - [`mysql`](../../components/data-connectors/mysql)
  - [`flightsql`](../../components/data-connectors/flightsql)
  - [`snowflake`](../../components/data-connectors/snowflake)
  - [`ftp`, `sftp`](../../components/data-connectors/ftp)
  - [`http`, `https`](../../components/data-connectors/https)
  - [`clickhouse`](../../components/data-connectors/clickhouse)
  - [`graphql`](../../components/data-connectors/graphql)
  - [`cosmosdb`](../../components/data-connectors/cosmosdb)

  If the Data Connector is not explicitly specified, it defaults to `spiceai`.

- `<delimiter>`: The delimiter between the Data Connector and the path. Currently supported delimiters are `:`, `/`, and `://`. Some connectors place additional restrictions on the allowed delimiters to better conform to the expected syntax of the underlying data source, i.e. `s3://` is the only supported delimiter for the `s3` connector.

- `<path>`: The path to the dataset within the source.

[`GET /v1/datasets`](../../api/HTTP/get-datasets) and [`GET /v1/catalogs`](../../api/HTTP/get-catalogs) remove the credentials of a URL from `from`, in JSON and in CSV. When the URL at the start of `from`, or right after its connector prefix, carries user info, such as `https://user:password@host/file.csv` or `iceberg:https://user:password@host/v1/...`, the response omits the `user:password@` part. The values of query parameters whose names identify a credential, such as `token`, `api_key`, `sig`, `password`, or `X-Amz-Signature`, are replaced with `***`. The `error_message` that `GET /v1/datasets?status=true` returns gets the same redaction for every URL it contains, because connectors often build the error from the source URL. A `from` without credentials, such as `postgres:public.orders` or `s3://bucket/key`, is returned unchanged, and so is the part before `@` in `abfs`, `abfss`, `wasb`, `wasbs`, and `file` URLs, which names a container or a file. In v2.4.1 and earlier, both endpoints return `from` as configured and `GET /v1/datasets` returns `error_message` as the connector wrote it, including any credentials.

Credentials outside a URL are returned as written: the password in a keyword-form PostgreSQL connection string, such as `ducklake:postgres:dbname=mydb password=...`, appears in `GET /v1/catalogs` unchanged (see [DuckLake `from`](../../components/catalogs/ducklake.md#from)). The same redaction applies to the `Dataset <name> registered (<from>)` line in the runtime log, and to the `base_url` that `EXPLAIN` prints for an HTTP(S) dataset. In v2.4.3 and earlier, both print the URL as configured. Other connectors' errors and logs are not covered. Pass credentials as connector parameters that reference a [secret store](../../components/secret-stores/index.md) rather than in the `from` URL.

:::info[Identifier Case Sensitivity]
Unquoted identifiers in the `<path>` are normalized to lowercase. To reference a table or schema with mixed-case or uppercase characters, wrap each case-sensitive part in double quotes:

```yaml
datasets:
  # Case is preserved for "ActionExecutions"
  - from: postgres:my_schema."ActionExecutions"
    name: action_executions

  # Quote each part individually as needed
  - from: databricks:my_catalog."MySchema"."MyTable"
    name: my_table
```

This applies to all federated database connectors where `<path>` references a table identifier. Connectors that interpret `<path>` as a file path (e.g. `s3`, `delta_lake`, `ftp`) do not apply identifier normalization. See [Identifier Case Sensitivity and Quoting](../../components/data-connectors/index.md#identifier-case-sensitivity-and-quoting) for details.
:::

## `ref`

An alternative to adding the dataset definition inline in the `spicepod.yaml` file. `ref` can be use to point to a directory with a dataset defined in a `dataset.yaml` file. For example, a dataset configured in a dataset.yaml in the "datasets/sample" directory can be referenced with the following:

**dataset.yaml**

```yaml
from: spice.ai/spiceai/quickstart/datasets/taxi_trips
name: taxi_trips
acceleration:
  enabled: true
  refresh_check_interval: 1h
```

**ref used in spicepod.yaml**

```yaml
version: v1
kind: Spicepod
name: duckdb
datasets:
  - ref: datasets/sample
```

## `name`

The name of the dataset. Used to reference the dataset in the pod manifest, as well as in external data sources. The name cannot be a [reserved keyword](./keywords).

Spice follows PostgreSQL SQL syntax conventions, which normalize unquoted identifiers to lowercase. A dataset named `LINEITEM` is accessible in queries as `lineitem`.

To preserve uppercase or mixed-case names, wrap the name in double quotes. In YAML, this requires an extra layer of quoting:

```yaml
datasets:
  - from: snowflake:SNOWFLAKE_SAMPLE_DATA.TPCH_SF100.LINEITEM
    name: '"LINEITEM"'
    params:
      snowflake_account: JYFGIWYEFBW
      snowflake_warehouse: snowflake_wh
      snowflake_password: ${secrets:SNOWFLAKE_PASSWORD}
      snowflake_username: ${secrets:SNOWFLAKE_USERNAME}
```

```sql
-- Query using the preserved uppercase name
SELECT * FROM "LINEITEM";
```

Without the double quotes, the same dataset would be queryable only as `lineitem`.

See [Identifier Case Sensitivity and Quoting](../../components/data-connectors/index.md#identifier-case-sensitivity-and-quoting) for full details on quoting in both the `from` and `name` fields.

## `description`

The description of the dataset. Used as part of the [Semantic Data Model](../../features/semantic-model).

## `access`

Optional. Specifies the access level for the dataset. Supported values are:

- `read` (default): Read-only access.
- `read_write`: Enables both read and write operations. Only supported for [write-capable connectors](../../tags/write), unless the dataset is accelerated with [`acceleration.write_mode: acceleration`](#accelerationwrite_mode), which keeps writes in the acceleration.
- `read_write_create`: Accepted, and behaves as `read_write` for a dataset. DDL statements such as `CREATE TABLE` and `DROP TABLE` are allowed by a catalog's [`access`](./catalogs.md#access), not a dataset's.

To enable write operations, configure your dataset with `read_write` access:

```yaml
datasets:
  - from: glue:my_catalog.my_schema.my_table
    name: my_table
    access: read_write
    params:
      # ... connector-specific parameters
```

## `has_metadata_table`

Optional. Defaults to `false`. When `true`, Spice registers a second table, `metadata.<dataset name>`, that lists the files the dataset reads, one row per file. It applies to datasets from the object store and file connectors that list files: [S3](../../components/data-connectors/s3/index.md), [Azure BlobFS](../../components/data-connectors/abfs/index.md), [Google Cloud Storage](../../components/data-connectors/gcs/index.md), [File](../../components/data-connectors/file/index.md), [FTP and SFTP](../../components/data-connectors/ftp/index.md), [SMB](../../components/data-connectors/smb/index.md), [NFS](../../components/data-connectors/nfs/index.md) (Spice.ai Enterprise), and [SharePoint](../../components/data-connectors/sharepoint/index.md). The [Hugging Face](../../components/data-connectors/huggingface/index.md) connector refuses it with an error. Other connectors, including [HTTP(S)](../../components/data-connectors/https/index.md), register no metadata table.

```yaml
datasets:
  - from: file:./data/
    name: files
    has_metadata_table: true
    params:
      file_format: csv
```

For every connector above except a SharePoint metadata-listing dataset (`sharepoint:` with a single colon), the metadata table has these columns:

| Column          | Type        | Description                                                  |
| --------------- | ----------- | ------------------------------------------------------------ |
| `location`      | `Utf8`      | The file's path in the object store. The table's primary key. |
| `last_modified` | `Timestamp` | When the file was last modified.                             |
| `size`          | `UInt64`    | The file's size in bytes.                                    |
| `e_tag`         | `Utf8`      | The file's entity tag, when the store reports one.           |
| `version`       | `Utf8`      | The file's version, when the store reports one.              |

```sql
SELECT * FROM metadata.files;
```

A SharePoint metadata-listing dataset's metadata table lists its drive items as the [SharePoint connector](../../components/data-connectors/sharepoint/index.md#metadata-listing--sharepoint-single-colon) does, without the file content.

## `time_column`

Optional. The name of the column that represents the temporal (time) ordering of the dataset.

Required to enable a retention policy on the dataset.

## `time_format`

Optional. The format of the `time_column`. The following values are supported:

- `timestamp` - Default. Timestamp without a timezone. E.g. `2016-06-22 19:10:25` with data type `timestamp`.
- `timestamptz` - Timestamp with a timezone. E.g. `2016-06-22 19:10:25-07` with data type `timestamptz`.
- `unix_seconds` - Unix timestamp in seconds. E.g. `1718756687`.
- `unix_millis` - Unix timestamp in milliseconds. E.g. `1718756687000`.
- `unix_nanos` - Unix timestamp in nanoseconds. E.g. `1718756687000000000`. Use this for OpenTelemetry's `time_unix_nano` columns — see [OpenTelemetry Data Ingestion](../../features/data-ingestion/index.md#opentelemetry-data-ingestion).
- `ISO8601` - [ISO 8601](https://en.wikipedia.org/wiki/ISO_8601) format.
- `date` - Date in YYYY-MM-DD format. E.g. `2024-01-01`.

For an accelerated dataset, Spice checks `time_format` against the data type of the `time_column` when the dataset loads. Each `time_format` value matches these Arrow data types:

| `time_format`                               | Matching `time_column` data types                   |
| ------------------------------------------- | --------------------------------------------------- |
| `timestamp` (default)                       | `Timestamp` without a timezone                      |
| `timestamptz`                               | `Timestamp` with a timezone                         |
| `unix_seconds`, `unix_millis`, `unix_nanos` | Integer and floating-point types                    |
| `iso8601`                                   | String types (`Utf8`, `LargeUtf8`, `Utf8View`)      |
| `date`                                      | `Date32`, `Date64`                                  |

Because `timestamp` is the default, a string, integer, floating-point, date, or timezone-aware `time_column` needs an explicit `time_format`. The exception is the object-store `_last_modified` metadata column, or a legacy `last_modified` that Spice resolves to it: when its format is unset, Spice uses `timestamptz` and logs a warning. This applies to `time_partition_column` and `time_partition_format` too. In v2.4.2 and earlier, `_last_modified` also needs `time_format: timestamptz`. A pair that does not match fails the dataset with an error that names the column's data type and the value to set. For example, `time_format: unix_seconds` on a `Timestamp(s)` column named `ts` in a dataset named `events` fails with:

```text
`time_column` 'ts' in dataset 'events' has data type 'Timestamp(s)', but `time_format` is configured as 'unix_seconds'. Set `time_format` to `timestamp`, or remove `time_format` if the column is already a timestamp. See: https://spiceai.org/docs/reference/spicepod/datasets#time_format
```

`iso8601` on a column that is already a native timestamp (any unit, with or without a timezone) or date is the one exception. Spice ignores `time_format`, logs a warning when the dataset loads, and builds refresh and retention filters from the column's native type. This happens, for example, when the [File](../../components/data-connectors/file/index.md) connector infers ISO 8601 strings in a CSV file as timestamps. The warning names the setting to change:

```text
Dataset 'events' ignores `time_format: iso8601` on `time_column` 'ts' because the column is already a timestamp (Timestamp(s)). Remove `time_format` from the dataset configuration. See: https://spiceai.org/docs/reference/spicepod/datasets#time_format
```

To clear the warning, remove `time_format` for a timestamp without a timezone, or set it to `timestamptz` for a timestamp with a timezone or `date` for a date column. Spice v2.3.x and earlier reject `iso8601` on these columns with the mismatch error instead. The checks are implemented in [`validate_time_format_for_column`](https://github.com/spiceai/spiceai/blob/bccd19955b60d2271b1cf7b3816f451aaece7629/crates/runtime-table/src/accelerated/refresh.rs#L628-L669).

On a string column, `iso8601` values are compared as instants, not as text, in the filters Spice builds for `refresh_data_window`, `append` refreshes, and `retention_period`. Each value is cast to a timestamp, which accepts a `T` or a space between the date and the time and an optional UTC offset such as `Z` or `+09:00`. For example, `2026-01-01T09:00:00+09:00` and `2026-01-01 00:00:00Z` are the same instant. In vNext, the ISO 8601 basic spelling is read as the extended spelling it names: `20260101` as `2026-01-01`, and `20260101T090000+0900` as `2026-01-01T09:00:00+09:00`. In v2.5.0-rc.1 and earlier, a `YYYYMMDD` value can fail the refresh or retention query with `timestamp must contain at least 10 characters`. An [`append`](../../features/data-acceleration/refresh-modes/append#iso-8601-string-time-columns) refresh also reads its high-water mark back from the stored values, and it cannot read an offset-free value with a space separator. Because the comparison casts values, a value that is not an ISO 8601 timestamp can fail the refresh or retention query. A value that the date-text filter described below excludes first, such as an empty string, does not reach the cast. A source receives a filter on the date text, widened by one day for UTC offsets, that an index on the column can serve. Spice runs the exact instant comparison itself unless the source evaluates the timestamp cast the same way; DuckDB, PostgreSQL, MySQL, Snowflake, and Athena sources do not, so for them it always runs in Spice. In v2.4.1 and earlier, these filters compared the column as text, so values with a UTC offset or a space separator were kept, loaded, or deleted by string order.

:::warning[Limitations]

- String columns are parsed as ISO 8601. An accelerated dataset with a string `time_column` requires `time_format: iso8601`, because the default `timestamp` format does not match a string column.

:::

## `time_partition_column`

(Optional) Specify the column that represents the physical partitioning of the dataset when using append-based acceleration. When the defined `time_column` is a fine-grained timestamp and the dataset is physically partitioned by a coarser granularity (for example, by date), setting `time_partition_column` to the partition column (e.g. date_col) improves partition pruning, excludes irrelevant partitions during refreshes, and optimizes scan efficiency.

## `time_partition_format`

(Optional) Define the format of the `time_partition_column`. For instance, if the physical partitions follow a date format (YYYY-MM-DD), set this value to `date`. The same format options and data type checks as [`time_format`](#time_format) apply to `time_partition_column`, including the `iso8601` exception. Spice checks `time_partition_column` only when `time_column` is also set.

## Schema Inference and Evolution

Spice infers the dataset schema from the data source at startup. The inferred schema defines the column names, data types, and nullability used for the lifetime of that runtime process. By default ([`on_schema_change: block`](#on_schema_change)), a later source change is not applied: the dataset keeps serving the registered schema, and a refresh that cannot write into that schema fails. Restarting re-infers the schema. An explicit `on_schema_change` policy is how a change is accepted.

Accelerated datasets can opt into automatic, in-place schema evolution with the [`on_schema_change`](#on_schema_change) policy, which adopts lossless, widening-compatible source changes without a restart — and can additionally drop and recreate the accelerated table on incompatible changes (`drop_and_recreate`) when `refresh_mode: full` is set.

For connector-specific inference parameters, runtime schema change behavior, and recommendations, see [Schema Inference](../../components/data-connectors#schema-inference). JSON and NDJSON datasets sample the first 1,000 records by default; see [JSON schema inference](../../reference/file_format#json-schema-inference).

## `on_schema_change`

Optional. Controls how the runtime reacts when the source schema changes after the dataset is registered. Applies to **accelerated datasets only** — federated (non-accelerated) queries always reflect the live source schema, so the policy is inert for them (a non-default value logs a warning and otherwise has no effect).

The following values are supported:

- `block` - Default. Schema changes are not applied automatically. The dataset stays healthy and continues serving queries using the registered schema; this preserves the historical behavior.
- `fail` - Set the dataset to an error status with an actionable message when the projected source schema diverges from the registered schema. Self-heals if the source reverts.
- `append_new_columns` - Adopt new nullable source columns in place; type changes and relaxed/tightened nullability are treated as `block` (the dataset keeps serving on the old schema) and a warning is logged.
- `sync_all_columns` - Adopt the full set of lossless, widening changes in place: new nullable columns, widened column types (for example `Int32`→`Int64`, an increase in decimal precision, or `Utf8`→`LargeUtf8`), and relaxed nullability. Non-widening changes (column removals, narrowing type changes) remain `block`-equivalent and are warned.
- `drop_and_recreate` - Everything `sync_all_columns` does (adopt lossless widening changes in place), and additionally **recreate** the accelerated table for changes that cannot be applied in place — column removals, narrowing or otherwise incompatible type changes, and new non-nullable columns. Recreation is **destructive**: the accelerated data is dropped and rebuilt from the source, so it is only performed with `refresh_mode: full` (a full refresh re-fetches every row). With `refresh_mode: append` or `changes`, an incompatible change is rejected and the existing table is preserved (recreating would drop rows that cannot be re-fetched). Supported on the `cayenne` engine. With `refresh_mode: full`, a column that keeps its kind of type but changes its fixed-size list length (such as an embedding's vector size), decimal precision or scale, or timestamp unit or time zone also counts as a schema change, and the table is recreated when the change is not applied in place. In v2.5.0-rc.1 and earlier, those changes were not detected, and the table kept its old column types and values.

```yaml
datasets:
  - from: postgres:public.events
    name: events
    on_schema_change: drop_and_recreate
    acceleration:
      engine: cayenne
      mode: file
      refresh_mode: full
```

With `refresh_mode: full`, a full refresh reads the source schema again before it loads, and widens the accelerated table in place when the policy (`append_new_columns`, `sync_all_columns`, or `drop_and_recreate`) evolves the change, so a new or widened source column loads without a restart. An example is a JSON field that held only nulls when the dataset loaded and now holds strings. This applies to a Cayenne table in a file mode outside cluster mode. A dataset in a cluster, a writable dataset, a dataset with `on_zero_results: use_source`, embeddings, or a search index, a partitioned table, and a dataset whose refresh also writes `localpod:` children read the source through the schema they registered with, and take the change at a restart. A change the table cannot take logs a warning, refreshes keep loading the existing columns, and each later full refresh tries the change again. In v2.4.x and earlier, a full refresh takes a source schema change only at a restart.

:::note

In-place evolution is supported by non-partitioned Spice Cayenne
(`cayenne`). On a `refresh_mode: changes` dataset, only non-partitioned Cayenne adopts a widening
while the stream runs, and under a policy other than `block` a non-widening type change stops a PostgreSQL CDC stream with an error;
see [Source column type changes](../../features/cdc/postgres-replication#source-column-type-changes).
Partitioned Cayenne tables log a warning and use the recreate fallback where the refresh can rebuild the table; on a `refresh_mode: changes` stream, a widened change is refused before it is written. Constraint and primary-key columns
cannot be widened in place.

For column removals or narrowing, `on_schema_change: drop_and_recreate` with `refresh_mode: full`
recreates the table from the source. [`mode: file_update`](#accelerationmode) drops and recreates
the accelerated table on an incompatible schema change; a streaming dataset only when it has a schema checkpoint,
which it writes when it creates or loads an acceleration [snapshot](../../features/data-acceleration/snapshots). With `refresh_mode: full`,
both also treat a changed list length, decimal precision or scale, or timestamp unit or time zone as a schema change.

:::

## `unsupported_type_action`

Optional. Specifies the action to take when a data type that is not supported by the data connector is encountered.

The following values are supported:

- `error` - Default. Return an error when an unsupported data type is encountered.
- `warn` - Log a warning and ignore the column containing the unsupported data type.
- `ignore` - Log nothing and ignore the column containing the unsupported data type.
- `string` - Attempt to convert the unsupported data type to a string. Currently only supports converting the PostgreSQL JSONB type.

:::warning[Limitations]

Not all connectors support specifying an `unsupported_type_action`. When specified on a connector that does not support the option, the connector will fail to register. The following connectors support `unsupported_type_action`:

- [DuckDB](../../components/data-connectors/duckdb)
- [PostgreSQL](../../components/data-connectors/postgres)

:::

## `schema_inference`

:::warning[Removed]

The `schema_inference` dataset field was removed. Schema inference is now **always on** — Spice attempts the deepest inference each source permits and no longer requires an opt-in. A Spicepod that still specifies `schema_inference` fails to load with an unknown-field error; remove the field.

For connectors that expose catalog metadata — [PostgreSQL](../../components/data-connectors/postgres), [MySQL](../../components/data-connectors/mysql), and [MongoDB](../../components/data-connectors/mongodb) — inference additionally detects the source's primary key (and, where the source exposes them, secondary indexes and sort/clustering columns) and applies them to any acceleration settings left unset. It degrades gracefully — with info-level logs — when the connection role lacks catalog read access. Other connectors infer the base column schema (names, types, nullability) only.

For the previous opt-in `standard` / `extended` behavior, see the [v2.1.x documentation](https://spiceai.org/docs/v2.1/reference/spicepod/datasets#schema_inference).

:::

## `ready_state`

Supports one of three values (defaults to `on_load`):

- `on_registration`: Mark the dataset as ready immediately. Until the initial acceleration is complete, queries are served from an existing acceleration if there is one, and otherwise fall back to the underlying source directly. When combined with fully declared [`columns[].type`](#columnstype) entries, enables [deferred dataset initialization](#deferred-dataset-initialization) — the source connector is not created until the first query.
- `on_load`: (default) Mark the dataset as ready only after the initial acceleration, or immediately when an existing acceleration from a previous run can serve it. Queries against the dataset will return an error before the load has been completed.
- `on_schema_resolved`: Mark the dataset as ready once the federated source's schema has been resolved (which also verifies access to the source), without waiting for the initial data refresh. Until the initial load completes, queries are served from an existing acceleration if there is one, and otherwise fall back to the federated source. An existing acceleration does not make the dataset ready while the source is unavailable. Subsequent refresh failures are still reported via dataset status and metrics.

See [Serving an Existing Acceleration While the Source Is Unavailable](../../features/data-acceleration/data-refresh#serving-an-existing-acceleration-while-the-source-is-unavailable) for which datasets are served from an existing acceleration and how readiness and status behave while the source is unavailable.

```yaml
datasets:
  - from: s3://my_bucket/my_dataset/
    name: my_dataset
    ready_state: on_registration # or on_load
    params: ...
    acceleration:
      enabled: true
```

:::warning[`acceleration.ready_state` is deprecated]
`ready_state` also parses inside the `acceleration` block. When it is set there it **takes precedence** over the dataset's own top-level `ready_state`, and it applies whether or not `acceleration.enabled` is `true` — which is why it is never listed among the settings the [`enabled: false` warning](#accelerationenabled) reports as discarded.

It is deprecated and will be removed. The runtime warns at load, naming the dataset:

```
Dataset 'api_data' sets `acceleration.ready_state`, which is deprecated and will be removed. Move the setting to the dataset's own `ready_state` to keep it working. See: https://spiceai.org/docs/reference/spicepod/datasets
```

Move the setting to the top-level `ready_state` shown above.
:::

## `check_availability`

Spice can monitor whether the source backing a non-accelerated dataset is still reachable, marking the dataset `Error` while it is not. Availability monitoring is **opt-in**: it runs only for datasets that set [`check_availability_interval`](#check_availability_interval). Note that probing may trigger the startup of compute resources (for example, Databricks or Snowflake), potentially incurring additional costs.

- `auto`: Monitor the dataset when it is not accelerated and `check_availability_interval` is set. This is the default value. Accelerated datasets are never monitored.
- `disabled`: Never monitor the dataset, even with `check_availability_interval` set.

```yaml
datasets:
  - from: databricks:catalog.schema.table
    name: my_dataset
    check_availability: disabled
    params: ...
```

## `check_availability_interval`

Optional. How often the runtime probes the source backing this dataset to confirm it is still reachable. Accepts a duration string (for example `60s`, `5m`). There is no default — leave it unset and the dataset is not monitored at all.

```yaml
datasets:
  - from: postgres:public.orders
    name: orders
    check_availability_interval: 60s
    params: ...
```

Only non-accelerated datasets with `check_availability: auto` are monitored. Setting the interval on an accelerated dataset logs a warning and has no effect, because an accelerated dataset keeps serving from its accelerator even when the source is unavailable. An unparseable duration fails dataset load rather than silently disabling the check.

A recent successful query counts as proof that the source is reachable: when a dataset was queried successfully more recently than its own interval, that query stands in for the probe, so actively-queried datasets are not probed redundantly. This uses [task history](../task_history), and looks back at most one hour regardless of the configured interval; datasets with a longer interval are probed directly.

Availability monitoring is not supported for Iceberg datasets and is skipped for them (see [spiceai/spiceai#6994](https://github.com/spiceai/spiceai/issues/6994)).

The monitoring works by executing a query that selects one row and all columns from the dataset. i.e.:

```sql
SELECT
  "p_partkey",
  "p_name",
  "p_mfgr",
  "p_brand",
  "p_type",
  "p_size",
  "p_container",
  "p_retailprice",
  "p_comment"
FROM
  spiceai_sandbox.tpch.part
LIMIT 1;
```

If the monitoring query fails, a warning is emitted in the logs, an error is propagated to the `task_history` table, the `dataset_unavailable_time_ms` metric is recorded for the failing dataset, and the dataset's status becomes `Error` — visible via `GET /v1/datasets?status=true`. A later successful probe restores the dataset to `Ready`.

The status transition applies only to a dataset that is otherwise `Ready` (or already in `Error` from a previous failed probe); transient lifecycle states such as `Initializing` and `Refreshing` are left to the load and refresh paths that own them, and a recovery only restores `Ready` for a dataset the availability monitor itself put into `Error`.

## Deferred dataset initialization

Datasets can defer connector creation and schema inference until the first query by combining `ready_state: on_registration` with fully declared `columns[].type` entries. When every column has an explicit type, the runtime registers a placeholder table with the declared Arrow schema at startup — SQL planning and federation analysis work against this schema **without contacting the source**. On first query, the placeholder is swapped for the real provider.

A dataset is eligible for deferred initialization when:
- It is read-only.
- `ready_state: on_registration` is set.
- It has no embedding or full-text-search columns.
- Every column has an explicit [`columns[].type`](#columnstype).

```yaml
datasets:
  - from: https://api.example.com/data.json
    name: my_data
    ready_state: on_registration
    columns:
      - name: id
        type: bigint
      - name: name
        type: text
      - name: created_at
        type: timestamptz
```

When deferred initialization is active, the runtime:
- Registers the dataset immediately with the declared schema — queries can reference the table in planning before the source is contacted.
- On the first query that references the dataset, initializes the connector and loads the real data transparently.
- Coordinates concurrent triggers so they share one initialization attempt, and keeps the result once initialization succeeds.
- Supports acceleration — after deferred initialization, the acceleration table, refresh loop, and health monitor are set up normally.

When initialization fails because the source is unavailable, a later query initializes the dataset again. Spice waits 1 second after the first failure before it tries again, and doubles the wait after each further failure, up to 30 seconds. A query that arrives during the wait returns the last error without contacting the source. Only queries start an attempt, so a dataset that no query references stays uninitialized. A configuration error, such as a missing or invalid parameter or a connector the build does not include, is kept for the life of the process, because no retry clears it. In v2.4.3 and earlier, any failed initialization was kept until Spice restarted.

Until a query initializes the dataset, an [on-demand refresh](../../features/data-acceleration/data-refresh#refresh-on-demand) returns `409 Conflict` with a message that starts:

```text
Dataset my_data is not initialized yet: it is initialized by a query that references it, and no query has initialized it. Query the dataset to initialize it, or to see the error that prevents it, then refresh.
```

In v2.4.3 and earlier, the refresh returned `500 Internal Server Error` with `Table my_data is not accelerated`.

:::warning[Breaking change]
`load: on_demand` has been removed. Replace it with `ready_state: on_registration` combined with explicit `columns[].type` declarations.
:::

## `acceleration`

Optional. Accelerate queries to the dataset by caching data locally.

## `acceleration.enabled`

Enable or disable acceleration, defaults to `true`.

:::warning `enabled: false` discards the rest of the acceleration block

`enabled: false` turns the whole block off rather than parking it. Every other setting in it — `engine`, `mode`, `refresh_mode`, `primary_key`, `indexes`, `on_conflict`, everything under `params`, and the rest — is read, accepted, and then never applied. The dataset loads, reports healthy, and federates every query straight to the source, which is hard to tell from a working accelerator. It is most misleading under `refresh_mode: caching`, where a block that appears to cache with a one-second freshness window is sending every query to the origin.

The runtime warns at load naming the dataset and the settings it discarded:

```
Dataset 'my_dataset' sets `acceleration.enabled: false`, so these settings in its acceleration block are read and then ignored: `engine`, `mode`, `params`, `primary_key`, `refresh_mode`. Remove `enabled: false` to apply them, or remove them to keep the dataset unaccelerated. See: https://spiceai.org/docs/reference/spicepod/datasets#acceleration
```

`enabled: false` on its own — with nothing else in the block — is a complete configuration and is not warned about. The deprecated `acceleration.ready_state` is also never reported, because a dataset applies it whether or not acceleration is enabled.

:::

## `acceleration.engine`

Optional. The acceleration engine to use. Defaults to `cayenne`. Spice v2.3 and earlier default to `arrow`. See [Default Engine](../../components/data-accelerators/index.md#default-engine). The following engine is supported:

- [`cayenne`](../../components/data-accelerators/cayenne) - Accelerated by Spice Cayenne (Vortex) engine (Stable, v1.9.0-rc.1+).

The `arrow`, `duckdb`, `turso`, `postgres`, and `sqlite` engines are removed: a dataset that sets any of them (or the alias `postgresql`) fails to load. See [Migrating to Spice Cayenne](../../components/data-accelerators/cayenne/migration.md).

## `acceleration.mode`

Optional. The mode of acceleration. The following values are supported:

- `memory` - Store acceleration data in-memory. Supported for Spice Cayenne (`cayenne`), where the acceleration is ephemeral and reloads from its source on restart.
- `file` - Store acceleration data in a file. Reuses any existing file on startup. Supported for Spice Cayenne (`cayenne`).
- `file_create` - Always create a new acceleration file on startup, removing any existing file. When [snapshots](../../features/data-acceleration/snapshots) are enabled, the existing file is snapshotted before deletion. Supported for Spice Cayenne (`cayenne`).
- `file_update` - Open an existing acceleration file if it exists, then check schema compatibility on refresh. If the source schema change is additive (new columns only), the existing file is kept. If the schema change is incompatible (columns removed, renamed, or type changed), the existing acceleration is snapshotted whole (if [snapshots](../../features/data-acceleration/snapshots) are enabled), then the dataset's table is dropped and recreated with the new schema. The acceleration file itself is not deleted, so any other table in it — such as a connector's own bookkeeping sidecar — survives. The check compares the source schema with the schema a dataset checkpoint records. A streaming dataset — `refresh_mode: changes`, or `refresh_mode: append` from a stream such as Kafka — writes that checkpoint only when it creates or loads an acceleration [snapshot](../../features/data-acceleration/snapshots); without a checkpoint the dataset keeps its existing table and schema. Supported for Spice Cayenne (`cayenne`).

## `acceleration.storage_profile`

Optional. The storage profile for file-backed acceleration. The runtime uses this hint to tune connection-pool sizing, checkpoint thresholds, and file-size defaults for the underlying medium. Only applies to file-mode Spice Cayenne accelerations; memory-mode accelerators ignore this setting.

Supported values:

- `auto` (default) – Detect the storage profile from the resolved acceleration file path. On Linux, detection reads `/proc/self/mountinfo` and inspects block-device metadata to recognize Amazon EBS, Azure Managed Disks, Amazon EC2 NVMe instance storage, `tmpfs`/`ramfs`, and generic NVMe/SSD. NFS and SMB/CIFS mounts (`nfs`, `nfs4`, `cifs`, `smbfs`, `smb3`) are classified as `ebs`, the network-attached tier. Network block devices that are not EBS or Azure disks — GCP Persistent Disk and Hyperdisk, SAN and Ceph volumes — are not recognized by name: when they present as NVMe or non-rotational devices they resolve to `local_ssd`, otherwise to unknown, so set `ebs` explicitly for them. On other platforms, detection returns unknown and the engine defaults apply. In a production Spicepod, set `local_ssd` or `ebs` to the medium the files are on rather than leaving `auto`, including when detection already reports that class. An explicit value keeps the same tuning if the mount metadata the detector reads changes.
- `local_ssd` (aliases: `ssd`, `nvme`) – Treat the acceleration file location as local SSD/NVMe (for example, EC2 instance store or Azure temporary/NVMe local storage). Uses the engine defaults for connection pool size and checkpoint thresholds.
- `ebs` (aliases: `azure_disk`, `managed_disk`, `network_disk`) – Treat the acceleration file location as network-attached block storage (for example, Amazon EBS or Azure Managed Disks). Spice Cayenne uses smaller per-file targets to reduce write amplification.
- `tmpfs` (aliases: `ram`, `ramdisk`, `ramfs`, `memory`) – Treat the acceleration file location as RAM-backed storage. Spice Cayenne uses larger per-file targets to improve scan throughput.

Example:

```yaml
datasets:
  - from: s3://bucket/data/
    name: analytics
    acceleration:
      engine: cayenne
      mode: file
      storage_profile: ebs
      params:
        cayenne_file_path: /mnt/ebs/spice/data/
```

For the per-engine adjustments each profile applies, and for guidance on choosing local NVMe over network block storage and network file systems, see [Storage](../performance-tuning#storage) in the Performance Tuning guide.

## `acceleration.snapshots`

:::warning[Deprecated]
Acceleration snapshots are disabled in v2.5. A v2.5 runtime ignores `acceleration.snapshots` and every other `acceleration.snapshots_*` field on an enabled acceleration, and logs a warning that names the dataset. A dataset whose enabled acceleration sets `refresh_mode: snapshot` fails to load. See [Removal](../../features/data-acceleration/snapshots.md#removal). The `acceleration.snapshots*` sections below describe v2.4 behavior.
:::

Optional. Controls how this dataset participates in managed acceleration snapshots. Requires a snapshot location, from [`runtime.state.location`](./runtime.md#runtimestate), [`acceleration.snapshots_location`](#accelerationsnapshots_location), or the deprecated top-level [`snapshots.location`](./index.md#snapshotslocation), the acceleration engine to be `cayenne`, and `mode: file`.

Supported values:

- `enabled` – Download the newest snapshot on startup when the acceleration file is missing and write a fresh snapshot after each refresh.
- `bootstrap_only` – Download snapshots on startup but never write new ones.
- `create_only` – Write snapshots after refreshes but never download them on startup.
- `disabled` (default) – Do not use snapshots for this dataset.

Snapshots are written beneath the configured snapshot location using Hive-style partitioning (`month=YYYY-MM/day=YYYY-MM-DD/dataset=<dataset>`). For more background, see [Acceleration snapshots](../../features/data-acceleration/snapshots).

## `acceleration.snapshots_trigger`

Optional. Controls when Spice creates new snapshots. The available triggers depend on the dataset's refresh mode.

**For batch-based datasets** (`refresh_mode: full`, or `refresh_mode: append` with `time_column`):

- `refresh_complete` (default) – Create a snapshot after each data refresh completes.
- `time_interval` – Create snapshots at a fixed time interval specified by `snapshots_trigger_threshold`.

**For caching datasets** (`refresh_mode: caching`):

- `time_interval` (default) – The only supported trigger. Create snapshots at a fixed time interval, defaulting to `10m` if `snapshots_trigger_threshold` is not specified. `refresh_complete` and `stream_batches` are not supported in caching mode and cause a configuration error.

**For stream-based datasets** (`refresh_mode: changes`, or `refresh_mode: append` without `time_column`):

- `time_interval` (default) – Create snapshots at a fixed time interval. Defaults to `10m` if `snapshots_trigger_threshold` is not specified.
- `stream_batches` – Create a snapshot after a specified number of batches are processed.

See [Acceleration snapshots](../../features/data-acceleration/snapshots) for more details.

## `acceleration.snapshots_trigger_threshold`

Optional. The threshold value for snapshot creation, interpreted based on the configured `snapshots_trigger`:

- When `snapshots_trigger: time_interval` – A duration specifying how often to create snapshots (e.g., `10m`, `1h`). Defaults to `10m` for stream-based datasets.
- When `snapshots_trigger: stream_batches` – An integer specifying the number of batch updates after which to create a snapshot.

Not applicable when `snapshots_trigger: refresh_complete`.

## `acceleration.snapshots_compaction`

Optional. Has no effect: snapshot compaction applied only to the `duckdb` acceleration engine, which v2.5 removes, and no remaining engine supports it. A dataset that sets `enabled` logs `Snapshot compaction enabled but engine does not support it`. Defaults to `disabled`. See [Snapshot compaction and expiry reset](../../features/data-acceleration/snapshots.md#snapshot-compaction-and-expiry-reset).

Supported values:

- `enabled` – Accepted, but compacts nothing; Spice logs the warning above.
- `disabled` (default) – Upload snapshots without compaction.

## `acceleration.snapshots_creation_policy`

Optional. Controls when new snapshots are created after data refreshes. Defaults to `on_change`.

Supported values:

- `on_change` (default) – Only create a new snapshot when the data has changed since the last snapshot.
- `always` – Create a new snapshot after every refresh, regardless of whether the data has changed.

## `acceleration.snapshots_reset_expiry_on_load`

Optional. Has no effect: resetting the expiry of cached data on snapshot load applied only to the `duckdb` acceleration engine, which v2.5 removes. A dataset that sets `enabled` logs ``Resetting expiry on load is not supported by the `<engine>` acceleration engine. Ignoring snapshots_reset_expiry_on_load.`` Defaults to `disabled`.

## `acceleration.snapshots_location`

Optional. The object store location of this dataset's snapshots, for example `s3://my-bucket/spice/snapshots/`. Defaults to the `snapshots/` folder of [`runtime.state.location`](./runtime.md#runtimestate). The deprecated top-level [`snapshots.location`](./index.md#snapshotslocation), when set, applies to datasets that do not set this field. See [Override the snapshot location per dataset](../../features/data-acceleration/snapshots#override-the-snapshot-location-per-dataset).

## `acceleration.snapshots_params`

Optional. Object store params for this dataset's snapshots, such as `s3_region` or `s3_queue_url`. When set, they are the only params the dataset's snapshots use. When not set, a dataset with `snapshots_location` uses no params, and a dataset whose snapshots are stored under `runtime.state` uses `runtime.state.params`. The deprecated top-level [`snapshots.params`](./index.md#snapshotsparams), when set, apply to `snapshots.location` and replace `runtime.state.params` for snapshots stored under `runtime.state`. The accepted keys are listed in [Configure snapshot storage](../../features/data-acceleration/snapshots#configure-snapshot-storage).

## `acceleration.snapshots_bootstrap_on_failure_behavior`

Optional. What Spice does when it cannot load this dataset's most recent snapshot: `warn` (default), `retry`, or `fallback`. The deprecated top-level [`snapshots.bootstrap_on_failure_behavior`](./index.md#snapshotsbootstrap_on_failure_behavior), when set, applies to datasets that do not set this field. See [Failure behavior](../../features/data-acceleration/snapshots#failure-behavior).

## `acceleration.refresh_mode`

Optional. How to refresh the dataset. The following values are supported:

- `full` - Refresh the entire dataset.
- `append` - Append new data to the dataset. When `time_column` is specified, new records are fetched from the latest timestamp in the accelerated data at the `acceleration.refresh_check_interval`.
- `changes` - Apply change data capture (CDC) events to incrementally update the dataset.
- `caching` - Cache data based on request metadata (HTTP requests). Uses row-level replacement based on cache keys. See [Caching Mode](../../features/data-acceleration/refresh-modes/caching) for details.
- `snapshot` - Reload exclusively from the [snapshot store](../../features/data-acceleration/snapshots). The federated source is never queried; the runtime polls for newer snapshots at `refresh_check_interval` (default: 60s). Requires `acceleration.snapshots: enabled` or `bootstrap_only` and a snapshot-capable file-based engine (Cayenne). Writes (`INSERT INTO`) are rejected. See [Snapshot Refresh Mode](../../features/data-acceleration/data-refresh#snapshot).

## `acceleration.write_mode`

Optional. Controls how writes to a `read_write` accelerated dataset propagate between the local accelerator and the federated source. Only applies when the dataset has `access: read_write`. `write_through` and `write_back` require a source connector that supports writes.

Supported values:

- `write_through` (default) – Writes are sent to the federated source synchronously. The client receives an ACK only after the source commits the change, providing ACID guarantees. The local accelerator is updated through the configured refresh path (for example, the WAL stream when `refresh_mode: changes`).
- `write_back` – Writes commit to the local accelerator before asynchronous delivery to the source. This provides eventual consistency at the source. [Durable write-back](../../components/data-accelerators/cayenne/#transactions) requires Cayenne over PostgreSQL, a single-column `primary_key`, `mode: file`, and no acceleration retention. Writes must be transactional; `DELETE` is unsupported. Also requires [`replication.enabled: true`](#replicationenabled).
- `acceleration` – Writes, including Spice Cayenne `BEGIN … COMMIT` [transactions](../../components/data-accelerators/cayenne/index.md#transactions), go only to the acceleration and never reach the federated source, which need not accept writes. Refreshes still load the source's data into the acceleration, so a `full` refresh discards rows that were written only to the acceleration. An `append` refresh keeps them, unless it reads a version of the same key that replaces the written row, but acceleration-only writes can cause it to skip source rows (see the warning below). Not valid with `refresh_mode: changes`, set explicitly or by the connector's default, because the source's changes would overwrite the writes.

A `read_write` dataset whose source connector only supports reads fails to load unless it sets `write_mode: acceleration`:

```text
Dataset 'orders' sets `access: read_write`, but its source connector only supports reads, so the dataset cannot load. Set `acceleration.write_mode: acceleration` to keep its writes in the acceleration, or set `access: read`. See: https://spiceai.org/docs/reference/spicepod/datasets#accelerationwrite_mode
```

A dataset that sets `write_mode: acceleration` and refreshes by `changes` also fails to load:

```text
Dataset 'orders' sets `acceleration.write_mode: acceleration` and refreshes by `changes` (set by `refresh_mode` or by its connector's default), but the source's changes would overwrite writes kept only in the acceleration, so the dataset cannot load. Use `write_mode: write_through` or `write_back` with a change stream, or another `refresh_mode`. See: https://spiceai.org/docs/reference/spicepod/datasets#accelerationwrite_mode
```

Both are configuration errors: the dataset fails to load once and is not retried. See [`select_accelerated_write_mode`](https://github.com/spiceai/spiceai/blob/bccd19955b60d2271b1cf7b3816f451aaece7629/crates/runtime/src/datafusion/mod.rs) for how the write destination is chosen.

In a [distributed query cluster](../../features/distributed-query/index.md), a scheduler refuses writes to a `read_write` dataset whose writes go only to the acceleration: one that sets `write_mode: acceleration`, or one whose source is `sink`. A scheduler does not read its own acceleration, so no query would return those rows. `INSERT`, `UPDATE`, `DELETE`, and `TRUNCATE` statements fail with a planning error, and an Arrow Flight `DoPut` fails with the `FAILED_PRECONDITION` status:

```text
INSERT on orders is not supported on a cluster scheduler: its writes go only to the acceleration, which the executors hold
```

Executors, runtimes outside a cluster, and datasets that use `write_through` or `write_back` are not affected. See [`scheduler_write_refusal`](https://github.com/spiceai/spiceai/blob/70b0a0ca69af5a8c364444873332ea0b5f280de9/crates/runtime-table/src/accelerated/mod.rs#L1851).

:::warning Append refreshes and acceleration-only writes
An `append` refresh reads only the source rows newer than the latest `time_column` value stored in the acceleration, less `refresh_append_overlap`. For a [day-granular `time_column`](../../features/data-acceleration/refresh-modes/append.md#day-granular-time-columns) (`Date32` or `Date64`), the overlap is subtracted first and the result is rounded down to the start of its day, and the refresh reads from that day, inclusive. A positive overlap can therefore start the read on an earlier day. That latest value includes rows written only to the acceleration ([`max_timestamp_df`](https://github.com/spiceai/spiceai/blob/bccd19955b60d2271b1cf7b3816f451aaece7629/crates/runtime-table/src/accelerated/refresh_task.rs#L2994) reads the acceleration table). A write whose `time_column` is later than that latest value moves the refresh's starting point forward. Source rows that the acceleration has not loaded yet, and whose times are at or before the new starting point, are then not loaded by any later `append` refresh. On a day-granular column, the starting day itself is still read, so only rows on earlier days are skipped. This can happen even when the write's time is earlier than the source's newest row.

To avoid this, give acceleration-only writes a `time_column` value no later than the latest value already stored in the acceleration, or set `refresh_append_overlap` to at least how far past that value a write's time can be.
:::

```yaml
datasets:
  - from: s3://my-bucket/orders/
    name: orders
    access: read_write
    time_column: updated_at
    params:
      file_format: parquet
    acceleration:
      enabled: true
      engine: cayenne
      mode: file
      refresh_mode: append
      refresh_append_overlap: 1h
      primary_key: id
      write_mode: acceleration
```

## `acceleration.refresh_check_interval`

Optional. How often data should be refreshed. For `append` datasets without a specific `time_column`, this config is not used. If not defined, the accelerator will not refresh after it initially loads data. Cannot be specified in conjunction with a `refresh_cron`.

See [Duration](../duration)

## `acceleration.refresh_cron`

Optional. Specifies a cron schedule which controls how often data is refreshed. For `append` datasets without a specific `time_column`, this config is not used. If not defined, the accelerator will not refresh after it initially loads data.

See the [cron schedule reference](../cron).

## `acceleration.params.caching_ttl`

Optional. The time-to-live (TTL) for cached data before it is considered stale. Only applicable when `refresh_mode: caching`. Defaults to `30s`.

Also accepted as `acceleration.params.caching_item_ttl`, spelling the `item_ttl` suffix used by the results, search-results and embeddings caches. Both names are read, so neither is silently ignored; setting both to *different* values is a load error.

When cached data exceeds this age (measured from the `fetched_at` timestamp), it becomes stale. If `caching_stale_while_revalidate_ttl` is also configured, stale data is immediately served to queries (no delay) while a background refresh is triggered to update the cache, implementing the Stale-While-Revalidate (SWR) pattern. If `caching_stale_while_revalidate_ttl` is not set, queries wait for fresh data once the TTL expires.

**Example**:

```yaml
datasets:
  - from: https://api.tvmaze.com
    name: tv_shows
    acceleration:
      enabled: true
      refresh_mode: caching
      engine: cayenne
      mode: file # Persist cache to disk
      params:
        caching_ttl: 15s # Cache data is fresh for 15 seconds
      refresh_check_interval: 30s # Periodic background refresh
```

A `caching_ttl` of `0s` marks entries stale immediately. With `caching_stale_while_revalidate_ttl: 0s` and `caching_stale_if_error` set to `enabled` or a finite duration, Spice does not serve the accelerator while the origin is healthy. A successful origin response is still stored, and that entry is consulted only when a later origin request fails. Zero TTL alone does not mean every read is served from the accelerator. Pair unbounded `caching_stale_if_error: enabled` with `caching_max_size`, `caching_max_items`, or retention. See [Prefer the origin, fall back on failure](../../features/data-acceleration/refresh-modes/caching#prefer-the-origin-fall-back-on-failure).

See [Caching Mode](../../features/data-acceleration/refresh-modes/caching#cache-ttl-time-to-live) for detailed TTL configuration and behavior.

See [Duration](../duration)

## `acceleration.params.caching_stale_while_revalidate_ttl`

Optional. The duration after `caching_ttl` expires during which stale data is served while refreshing in the background. Only applicable when `refresh_mode: caching`. Defaults to none (stale data is not served).

When `caching_ttl` expires and data becomes stale, this parameter controls how long stale data continues to be served immediately while a background refresh occurs. After the combined `caching_ttl + caching_stale_while_revalidate_ttl` period, queries wait for fresh data instead of returning stale results.

If omitted, cached data becomes "rotten" immediately after `caching_ttl` expires, and queries will wait for fresh data rather than returning stale results.

**Example**:

```yaml
datasets:
  - from: https://api.tvmaze.com
    name: tv_shows
    acceleration:
      enabled: true
      refresh_mode: caching
      engine: cayenne
      mode: file
      params:
        caching_ttl: 15s # Cache data is fresh for 15 seconds
        caching_stale_while_revalidate_ttl: 30s # Serve stale data for 30 seconds while refreshing
      refresh_check_interval: 60s
```

See [Caching Mode](../../features/data-acceleration/refresh-modes/caching#cache-ttl-time-to-live) for detailed TTL configuration and behavior.

See [Duration](../duration)

## `acceleration.params.caching_stale_if_error`

Optional. Controls whether — and for how long — expired cached data is served when the upstream data source returns an error. Only applicable when `refresh_mode: caching`. Defaults to `disabled`.

This is Spice's implementation of RFC 5861 `stale-if-error`, and it accepts a [duration](../duration) as well as the two keywords. The window is measured from the point the entry went stale — that is, past `caching_ttl` — not from when it was fetched. Staleness is taken when Spice sends the request to the origin, so a slow origin failure does not move an entry out of the window. An expired entry with no rows is never served as a fallback; the origin's error propagates instead.

Valid values:

- A duration such as `600s` or `10m` — serve expired cached data on an upstream error only while its staleness past `caching_ttl` is at most that long; beyond it, the upstream error propagates. `0` and `0s` mean the same thing as `disabled`.
- `enabled` — `stale-if-error` with no upper bound: expired data is served however old it is, and no eviction deadline is derived from this setting. See the warning in [Stale-If-Error Behavior](../../features/data-acceleration/refresh-modes/caching#stale-if-error-behavior).
- `disabled` (default) — never serve expired data; propagate upstream errors to queries.

The two keywords match case-insensitively. A boolean (`true`/`false`, quoted or as a YAML boolean) and `infinity`/`inf` are rejected at load with `Invalid 'caching_stale_if_error' value: '<value>'. Expected a duration such as '600s', or 'enabled'/'disabled'.` — use `enabled` for an unbounded window.

**Example**:

```yaml
datasets:
  - from: https://api.tvmaze.com
    name: tv_shows
    acceleration:
      enabled: true
      refresh_mode: caching
      engine: cayenne
      mode: file
      params:
        caching_ttl: 15s
        caching_stale_while_revalidate_ttl: 30s
        caching_stale_if_error: 60s # Serve stale data on upstream errors, up to 60s past caching_ttl
      refresh_check_interval: 60s
```

See [Caching Mode](../../features/data-acceleration/refresh-modes/caching#stale-if-error-behavior) for detailed behavior.

## `acceleration.params.caching_max_size`

Optional. A byte budget for the rows a caching accelerator stores, e.g. `512MiB` or `1GB`. A plain integer is a byte count. Only applicable when `refresh_mode: caching`. Defaults to none (no byte budget).

The budget measures the payload bytes of the stored rows — text columns exactly, fixed-width columns by their width — excluding the accelerator's own reserved caching columns. It is a payload measure rather than an on-disk one; the engine's indexes and compression are not counted. The connector-managed `response_headers` map is also not measured and does not trigger the unmeasurable-column startup warning, so large or numerous headers can put real cached payload above this budget.

An unparseable value is a load error rather than a silent fallback to unbounded.

**Example**:

```yaml
datasets:
  - from: https://api.tvmaze.com
    name: tv_shows
    acceleration:
      enabled: true
      refresh_mode: caching
      engine: cayenne
      mode: file
      params:
        caching_ttl: 15s
        caching_max_size: 512MiB
```

See [Cache Size and Item Limits](../../features/data-acceleration/refresh-modes/caching#cache-size-and-item-limits).

## `acceleration.params.caching_max_items`

Optional. The maximum number of rows a caching accelerator may keep, e.g. `100000`. Only applicable when `refresh_mode: caching`. Defaults to none (no row budget).

Eviction is entry-granular: all rows belonging to one cache entry are removed together, oldest entries first. An unparseable value is a load error.

**Example**:

```yaml
datasets:
  - from: https://api.tvmaze.com
    name: tv_shows
    acceleration:
      enabled: true
      refresh_mode: caching
      engine: cayenne
      mode: file
      params:
        caching_ttl: 15s
        caching_max_items: 100000
```

See [Cache Size and Item Limits](../../features/data-acceleration/refresh-modes/caching#cache-size-and-item-limits).

## `acceleration.refresh_sql`

Optional. Filters the data fetched from the source to be stored in the accelerator engine. Supported for `full` and `append` refresh mode datasets.

Must be of the form `SELECT * FROM {name} WHERE {refresh_filter}`. `{name}` is the dataset name declared above, `{refresh_filter}` is any SQL expression that can be used to filter the data, i.e. `WHERE city = 'Seattle'` to reduce the working set of data that is accelerated within Spice from the data source.

`refresh_sql` applies on the initial refresh and every later one.

:::warning[Limitations]

- The refresh SQL only supports filtering data from the current dataset - joining across other datasets is not supported.
- Queries for data that have been filtered out will not fall back to querying against the federated table.

:::

## `acceleration.refresh_data_window`

Optional. A duration to filter dataset refresh source queries to recent data (duration into past from now). Requires `time_column` and `time_format` to also be configured. Supported for `full` and `append` refresh mode datasets.

For example, `refresh_data_window: 24h` will include only records with a timestamp within the last 24 hours.

With `refresh_mode: append`, the first load is already windowed. [`retention_period`](#accelerationretention_period) only ages out rows already in the acceleration — it does not backfill extra history on first load. To load more history at cold start, use an additional dataset or a wider window. See [Cold start with append](../../features/data-acceleration/data-refresh#cold-start-with-append).

See [Duration](../duration)

## `acceleration.refresh_append_overlap`

Optional. A duration to specify how far back to include records based on the most recent timestamp found in the accelerated data. Requires `time_column` to also be configured. Only supported for `append` refresh mode datasets.

This setting can help mitigate missing data issues caused by late arriving data.

An [Iceberg](../../components/data-connectors/iceberg.md) source applies the overlap only to the refreshes that read by time: the first refresh, a refresh that cannot follow the table's snapshots, every refresh of a dataset that computes columns over the table (such as embedding columns), and a one-off refresh with its own `refresh_sql`. Other refreshes read the data files new snapshots added, whatever their time values. See [Iceberg sources follow table snapshots](../../features/data-acceleration/refresh-modes/append.md#iceberg-sources-follow-table-snapshots).

Example: If the latest timestamp in the accelerated data table is `2020-01-01T02:00:00Z`, setting `refresh_append_overlap: 1h` will include records starting from `2020-01-01T01:00:00Z`.

See [Duration](../duration)

## `acceleration.refresh_retry_enabled`

Optional. Specifies whether an accelerated dataset should retry data refresh in the event of transient errors. The default setting is true.

Retries follow a [Fibonacci backoff strategy](https://en.wikipedia.org/wiki/Fibonacci_sequence). To disable refresh retries, set `refresh_retry_enabled: false`.

## `acceleration.refresh_retry_max_attempts`

Optional. Defines the maximum number of retry attempts when refresh retries are enabled. The default is undefined, with no upper limit on attempts.

## `acceleration.refresh_on_startup`

Optional. Controls the refresh behavior of an accelerated dataset across restarts. Defaults to `auto`.

### Supported Values

- **`auto` (Default)** – Maintains refresh state across restarts:
  - With `refresh_check_interval`: Schedules next refresh based on last successful refresh time, triggering immediately if interval has already elapsed
  - Without `refresh_check_interval`: No refresh (on-demand only)
- **`always`** – Forces a dataset refresh on every startup, regardless of the existing acceleration state.

Setting `refresh_on_startup: always` ensures that accelerated data is always refreshed to match the source when the service restarts. This is useful in **development environments** or when **data consistency is critical** after deployment.

## `acceleration.params`

Optional. Parameters to pass to the acceleration engine. The parameters are specific to the acceleration engine used.

## `acceleration.retention_check_enabled`

Optional. Enable or disable retention policy check, defaults to `false`.

## `acceleration.retention_period`

Optional. The retention period for the dataset. Combine with `time_column` and `time_format` to determine if the data should be retained or not.

`retention_period` or `retention_sql` must be specified when `acceleration.retention_check_enabled` is `true`. When both `retention_period` and `retention_sql` are configured, both retention policies will be applied during each retention check.

See [Duration](../duration)

## `acceleration.retention_sql`

Optional. Custom SQL statement to define data retention logic. Takes the form of a `DELETE FROM <table> WHERE <predicates>` statement.

This parameter is useful for scenarios like soft-deleting rows in append-only datasets or removing data based on complex business logic that goes beyond simple time-based retention.

`retention_period` or `retention_sql` must be specified when `acceleration.retention_check_enabled` is `true`. When both `retention_period` and `retention_sql` are configured, both retention policies will be applied during each retention check.

## `acceleration.retention_check_interval`

Optional. How often the retention policy should be checked.

Required when `acceleration.retention_check_enabled` is `true`.

See [Duration](../duration)

## `acceleration.refresh_jitter_enabled`

Optional. Enable or disable refresh jitter, defaults to `false`. The refresh jitter adds/substracts a randomized time period from the `refresh_check_interval`.

## `acceleration.refresh_jitter_max`

Optional. The maximum amount of jitter to add to the refresh interval. The jitter is a random value between 0 and `refresh_jitter_max`. Defaults to 10% of `refresh_check_interval`.

## `metrics`

Optional. Enable component-specific metrics for the dataset. Each component can expose its own set of metrics that can be enabled selectively to monitor specific aspects of its operation.

Most component metrics are disabled by default and can be enabled by adding a `metrics` section to the dataset configuration. Each metric can be enabled individually by specifying its name in the metrics list.

Some metrics are **auto-registered**: they export without any `metrics` configuration, and an entry with `enabled: false` is what turns one off. See [Component Metrics](../../features/observability/component_metrics) and each component's own documentation for which metrics are auto-registered.

### Example Configuration

```yaml
datasets:
  - from: mysql:my_table
    name: my_dataset
    metrics:
      - name: connection_count
        enabled: true
      - name: connections_in_pool
        enabled: true
      - name: active_wait_requests
        enabled: true
    params:
      mysql_host: localhost
      mysql_tcp_port: 3306
      mysql_user: root
      mysql_pass: ${secrets:MYSQL_PASS}
```

For detailed information about metrics available for specific components, see the [component metrics documentation](../../features/observability/component_metrics).

## `acceleration.indexes`

Optional. Specify which indexes should be applied to the locally accelerated table. On Spice Cayenne, each entry builds a [secondary index](../../components/data-accelerators/cayenne/index.md#secondary-indexes).

The `indexes` field is a map where the key is the column reference and the value is the index type.

A column reference can be a single column name or a multicolumn key. A multicolumn key is a comma-separated list of column names, and the enclosing parentheses are optional. A column name may be double-quoted the way SQL writes it, and a column whose name contains `,`, `;`, `:`, `(`, `)` or `"` cannot be referenced — see [Column names](../../features/data-acceleration/constraints#column-names).

See [Indexes](../../features/data-acceleration/indexes)

```yaml
datasets:
  - from: spice.ai/eth.recent_blocks
    name: eth.recent_blocks
    acceleration:
      enabled: true
      engine: cayenne
      indexes:
        number: enabled # Index the `number` column
        '(hash, timestamp)': unique # Add a unique index with a multicolumn key comprised of the `hash` and `timestamp` columns
```

## `acceleration.primary_key`

Optional. Specify the primary key constraint on the locally accelerated table. On Spice Cayenne, the primary key decides which row a key keeps and does not create an index; see [Constraints](../../features/data-acceleration/constraints.md#one-row-per-primary-key-on-spice-cayenne).

The `primary_key` field is a string that represents the column reference that should be used as the primary key. The column reference can be a single column name or a multicolumn key. A multicolumn key is a comma-separated list of column names, and the enclosing parentheses are optional. A column name may be double-quoted the way SQL writes it, and a column whose name contains `,`, `;`, `:`, `(`, `)` or `"` cannot be referenced — see [Column names](../../features/data-acceleration/constraints#column-names).

On Spice Cayenne the primary key does not create an index; to index the key, add an [`indexes`](#accelerationindexes) entry on the same columns. See [Primary keys and point lookups](../../features/data-acceleration/indexes#primary-keys-and-point-lookups).

See [Constraints](../../features/data-acceleration/constraints)

```yaml
datasets:
  - from: spice.ai/eth.recent_blocks
    name: eth.recent_blocks
    acceleration:
      enabled: true
      engine: cayenne
      primary_key: hash # Define a primary key on the `hash` column
```

## `acceleration.on_conflict`

:::warning Deprecated
`on_conflict` is deprecated and will be removed in Spice 3.0. Spice Cayenne, the only acceleration engine, does not use it to resolve keys and keeps [one row per primary key](../../features/data-acceleration/constraints.md#one-row-per-primary-key-on-spice-cayenne) without it. A dataset that sets `on_conflict` loads and logs a warning that says to remove it. Cayenne durable write-back does not require it.
:::

The `on_conflict` field is a map where the key is a column reference and the value is one of `upsert`, `upsert_dedup`, `upsert_dedup_by_row_id`, or `drop`. None of these values changes which version of a key is kept. See [Handling conflicts](../../features/data-acceleration/constraints.md#handling-conflicts) and [Duplicate primary keys in one write](../../components/data-accelerators/cayenne/index.md#duplicate-primary-keys-in-one-write).

In v2.4, the `arrow` engine, which v2.5 removes, applied an `upsert` or `drop` target on the primary key.

## `acceleration.on_zero_results`

Optional. Controls the behavior when an accelerated query returns zero results. Defaults to `return_empty`.

The following values are supported:

- `return_empty` - Default. Return an empty result set when the accelerated query returns no rows.
- `use_source` - Fall back to querying the original data source when the accelerated query returns no rows.

When the source is unreachable, a fallback fails with an error rather than waiting for the source. A dataset that registered from its existing acceleration while its source was down asks for one connection attempt and waits for it at most 30 seconds; when the attempt fails, the query fails with an error that names the cause, and a fallback within 1 second of a failed attempt fails at once with the same cause. Queries the acceleration can answer are still served from it. In v2.4.x and earlier, the fallback of a dataset that registered while its source was down waits for the source with no time limit.

The fallback check runs at the accelerator's scan, so a subquery predicate (`IN (SELECT …)`, `EXISTS (…)`, `ANY`/`ALL`, a correlated column reference, or `UNNEST`) does not take part in the zero-results decision. See [Behavior on Zero Results](../../features/data-acceleration/data-refresh#behavior-on-zero-results) for what that means for a partially-populated acceleration.

When `on_zero_results: use_source` is set with `retention_sql` or `retention_period`, the fallback query applies the inverse of the retention policy, so rows that retention removes from the acceleration are not read back from the source. A dataset whose retention policy cannot be evaluated as a filter on the source columns fails to load, as does one whose `retention_sql` compares a string column with a value of another type, which needs a cast that fails on values it cannot convert. In `refresh_mode: caching`, `on_zero_results` is ignored, so neither the filter nor this check applies. See [Fallback with a Retention Policy](../../features/data-acceleration/data-refresh#fallback-with-a-retention-policy).

```yaml
datasets:
  - from: spice.ai/eth.recent_blocks
    name: eth.recent_blocks
    acceleration:
      enabled: true
      on_zero_results: use_source
```

## `acceleration.partition_by`

Optional. Specifies columns to partition the accelerated data by, enabling partition-level operations and optimized storage. Defaults to no partitioning (empty). Spice Cayenne supports partitioning in a file mode, such as `mode: file`, and not in `mode: memory`. See [Partitioning](../../features/data-acceleration/partitioning).

```yaml
datasets:
  - from: spice.ai/eth.recent_blocks
    name: eth.recent_blocks
    acceleration:
      enabled: true
      engine: cayenne
      mode: file
      partition_by: [block_date]
```

## `acceleration.maintained_aggregates`

Optional. Declares aggregate views that Spice Cayenne keeps up to date as change events are applied, so matching `GROUP BY` queries read the maintained state instead of scanning the table. Defaults to disabled. Supported for `engine: cayenne` with `refresh_mode: changes`. See [Maintained Aggregates](../../components/data-accelerators/cayenne/index.md#maintained-aggregates) for the syntax and the supported functions (`count`, `sum`, `avg`, `min`, and `max`).

## `replication.enabled`

Optional. An explicit opt-in to a source that lags the accelerator. Defaults to `false`. Spice reads it only with [`acceleration.write_mode: write_back`](#accelerationwrite_mode), where it is required, because write-back commits to the accelerator first and delivers to the source afterwards. A `write_back` dataset without it fails to load:

```text
An accelerated table for orders was configured with 'acceleration.write_mode: write_back' but 'replication.enabled' is not set. Write-back commits to the local accelerator and a delivery worker carries the write to the federated source afterwards, so the source lags the accelerator, and the source's own changes come back over the change stream. Set 'replication.enabled: true' to opt in, or use a different write_mode.
```


## `columns`

Optional. Define metadata, semantic details and features (e.g. embeddings, or table indexes) for specific columns in the dataset.

```yaml
datasets:
  - from: file:sales_data.parquet
    name: sales
    columns:
      - name: address_line1
        description: The first line of the address.
        embeddings:
          - from: hf_minilm
            row_id: order_number
            chunking:
              enabled: true
              target_chunk_size: 256
              overlap_size: 32
        full_text_search:
          enabled: true
```

## `columns[*].name`

The name of the column in the table schema.

## `columns[*].type`

Optional. Declares the expected data type for the column, overriding the type inferred from the data source. Accepts three families of type expressions:

- **Arrow display forms** — `Int64`, `Utf8`, `Float64`, `Bool`, `Date32`, `Timestamp(Microsecond, UTC)`, `List<Int64>`, `Decimal128(p, s)`, `Map<Utf8, Int64>`, etc.
- **SQL / Postgres forms** — `BIGINT`, `INTEGER`, `TEXT`, `VARCHAR(n)`, `BOOLEAN`, `DOUBLE PRECISION`, `NUMERIC(p,s)`, `DATE`, `TIMESTAMP`, `TIMESTAMP WITH TIME ZONE`, `BYTEA`, etc.
- **Postgres aliases** — `int2`, `int4`, `int8`, `float4`, `float8`, `serial`, `bigserial`, `timestamptz`, `uuid`, and the `T[]` array suffix (e.g. `int4[]`).

```yaml
datasets:
  - from: postgres:public.events
    name: events
    columns:
      - name: event_id
        type: bigint
        nullable: false
      - name: payload
        type: Map<Utf8, Utf8>
      - name: tags
        type: text[]
      - name: amount
        type: numeric(18,4)
```

For JSON, NDJSON, and CSV files read by a file connector such as `file:` or `s3:`, schema inference reads only a sample of records, so a column that is empty in every sampled record is inferred as `Null`. A declared type also applies when such a column is read: a column inferred as `Null`, or as a list or struct made only of `Null`, is read with its declared type when that type has the same shape. Rows with a value in that column after the sampled records then load. v2.4.x and earlier read such a column with its inferred `Null` type even when its type is declared. A file-mode acceleration built before this change stores the column as `Null`; set [`on_schema_change: sync_all_columns`](#on_schema_change) or rebuild the acceleration to load it with its declared type. A JSON column inferred as `Int64` and declared as `Float64` is read as `Float64`. The [GraphQL](../../components/data-connectors/graphql/index.md#types) and [Azure Cosmos DB](../../components/data-connectors/cosmosdb/index.md#tuning-schema-inference) connectors apply declared types in the same way.

## `columns[*].nullable`

Optional. Declares whether the column allows null values. When omitted, the column defaults to nullable. Set to `false` to enforce a non-null constraint.

## `columns[*].description`

Optional. A description of the column's contents and purpose. Used as part of the [Semantic Data Model](../../features/semantic-model).

## `columns[*].embeddings`

Optional. Create vector embeddings for this column.

## `columns[*].embeddings[*].from`

The embedding model to use, specify the component name.

## `columns[*].embeddings[*].row_id`

Optional. For datasets without a primary key, used to explicitly specify column(s) that uniquely identify a row.

Specifying a `row_id` enables unique identifier lookups for datasets from external systems that may not have a primary key.

## `columns[*].embeddings[*].chunking` {#columns-embeddings-chunking}

Optional. The configuration to enable and define the chunking strategy for the embedding column.

```yaml
columns:
  - name: description
    embeddings:
      - from: hf_minilm
        chunking:
          enabled: true
          target_chunk_size: 512
          overlap_size: 128
          trim_whitespace: false
```

See [`embeddings[*].chunking`](#embeddingschunking) for details.

## `columns[*].embeddings[*].vector_size`

Optional. Specifies the size (number of dimensions) of the embedding vector for use in federated queries to databases that do not support arrays with fixed lengths.

```yaml
columns:
  - name: review_body
    embeddings:
      - from: embed-static-retrieval
        vector_size: 1024
```

## `columns[*].embeddings[*].aggregation`

Optional. For multi-vector columns (`List<Utf8>` source), the strategy used to combine per-element similarities into a single per-row score during vector search. Only meaningful when the underlying column is list-typed.

| Value  | Description                                                                        |
| ------ | ---------------------------------------------------------------------------------- |
| `max`  | ColBERT-style `MaxSim`. Row scores as high as its best-matching element (default). |
| `mean` | Average similarity across elements.                                                |
| `sum`  | Sum of similarities across elements.                                               |

See [Multi-Vector Search](../../features/search/multi-vector) for details.

```yaml
columns:
  - name: tags
    embeddings:
      - from: local_embedding_model
        aggregation: max
```

## `columns[*].embeddings[*].max_elements_per_row`

Optional. For multi-vector columns, the maximum number of list elements embedded per row. Defaults to `32`; hard-capped at `1024`. Excess elements are dropped with a warning log.

```yaml
columns:
  - name: tags
    embeddings:
      - from: local_embedding_model
        max_elements_per_row: 128
```

## `columns[*].full_text_search` {#columns-search-full-text}

## `columns[*].full_text_search.enabled`

Optional. Enable or disable full text search support for specific column in the dataset. Default `false`.

## `columns[*].full_text_search.row_id`

Optional. For datasets without a primary key, used to explicitly specify column(s) that uniquely identify a row.

Specifying a `row_id` enables unique identifier lookups for datasets from external systems that may not have a primary key.

## `columns[*].metadata`

Optional. Specific metadata associated to the column.

## `columns[*].metadata.vectors`

Optional. If provided, a vector engine (see [below](#vectors)) should store this column for a particular use, determined by the value, which is one of:

- `non-filterable`: Store the column in the vector engine.
- `filterable`: Store the column in the vector engine, and ensure the engine can filter on the column (if possible in the engine).

For the vector engine, only applicable if `vectors.enabled` is both defined and `true`.

The distinction between the two values is the vector engine's. When the dataset also has a [full-text search index](../../features/search/full-text), either value carries the column into that index, where it is returned by searches and [filterable](../sql/search#full-text-filter-pushdown) — whether or not a vector engine is configured. A column whose type the full-text index cannot represent (a date or timestamp) is skipped there, with a warning logged at startup.

## `embeddings`

Optional. Create vector embeddings for specific columns of the dataset.

```yaml
datasets:
  - from: spice.ai/eth.recent_blocks
    name: eth.recent_blocks
    embeddings:
      - column: extra_data
        use: hf_minilm
```

## `embeddings[*].column`

The column name to create an embedding for.

## `embeddings[*].use`

The embedding model to use, specific the component name `embeddings[*].name`.

## `embeddings[*].column_pk`

Optional. For datasets without a primary key, explicitly specify column(s) that uniquely identify a row.

## `embeddings[*].chunking`

Optional. The configuration to enable and define the chunking strategy for the embedding column.

```yaml
datasets:
  - from: spice.ai/eth.recent_blocks
    name: eth.recent_blocks
    embeddings:
      - column: extra_data
        use: hf_minilm
        chunking:
          enabled: true
          target_chunk_size: 512
          overlap_size: 128
          trim_whitespace: false
```

## `embeddings[*].chunking.enabled`

Optional. Enable or disable chunking for the embedding column. Defaults to `false`.

## `embeddings[*].chunking.target_chunk_size`

The desired size of each chunk, in tokens.

If the desired chunk size is larger than the maximum size of the embedding model, the maximum size will be used.

## `embeddings[*].chunking.overlap_size`

Optional. The number of tokens to overlap between chunks. Defaults to `0`.

## `embeddings[*].chunking.trim_whitespace`

Optional. If enabled, the content of each chunk will be trimmed to remove leading and trailing whitespace. Defaults to `false`.

## `metadata` {#metadata}

Optional. Additional key-value metadata for the dataset.

The `metadata` field serves two purposes:

1. **Semantic metadata** — Arbitrary key-value pairs used as part of the [Semantic Data Model](../../features/semantic-model).

    ```yaml
    datasets:
      - from: spice.ai/eth.recent_blocks
        name: eth.recent_blocks
        metadata:
          instructions: The last 128 blocks.
    ```

2. **File metadata columns** — For [file-listing connectors](../../components/data-connectors/#metadata-columns) (S3, ABFS, GCS, File, FTP, SFTP, SMB, NFS, HTTP/HTTPS, Hugging Face), the following reserved keys enable virtual columns that expose per-file object store metadata in query results. The Delta Lake connector does not add these columns.

    | Key              | Value     | Column Type            | Description                     |
    | ---------------- | --------- | ---------------------- | ------------------------------- |
    | `_location`      | `enabled` | `Utf8`                 | Full URI of the source file     |
    | `_last_modified` | `enabled` | `Timestamp(µs, "UTC")` | When the file was last modified |
    | `_size`          | `enabled` | `UInt64`               | File size in bytes              |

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

    If a data file already contains a column with the same name as a metadata column, the metadata column is not added.

## `full_text_search` {#dataset-full-text-search}

Optional. Dataset-level full-text search engine configuration. When absent, the built-in Tantivy in-process engine is used (controlled by column-level [`columns[*].full_text_search`](#columns-search-full-text) settings).

## `full_text_search.enabled`

Enable or disable the dataset-level FTS engine, defaults to `true`.

## `full_text_search.engine`

The full-text search engine to use. Currently only `elasticsearch` is supported. When absent, the built-in Tantivy engine is used.

## `full_text_search.params`

Optional. Engine-specific connection and tuning parameters. See [Full-Text Search — Elasticsearch](../../features/search/full-text#using-elasticsearch-as-the-fts-engine) for available parameters.

```yaml
datasets:
  - from: file:./articles.parquet
    name: articles
    acceleration:
      enabled: true
    full_text_search:
      engine: elasticsearch
      params:
        elasticsearch_endpoint: http://localhost:9200
        elasticsearch_index: articles-fts
    columns:
      - name: body
        full_text_search:
          enabled: true
          row_id:
            - id
```

## `vectors`

## `vectors.enabled`

Enable or disable vector storage, defaults to `true`.

## `vectors.engine`

The vector engine to use. The following engines are supported for datasets:

- [`s3_vectors`](../../components/vectors/s3_vectors) - Vectors are created and indexed into [Amazon S3 Vectors](https://aws.amazon.com/s3/features/vectors/).
- [`elasticsearch`](../../components/vectors/elasticsearch) - Vectors are created and indexed into an [Elasticsearch](https://www.elastic.co/) cluster.

Dataset and view support may differ. If a view uses `vectors`, refer to the views reference for the engines supported there.
## `vectors.params`

Optional. Parameters to pass to the vector engine. The parameters are specific to the vector engine used.
