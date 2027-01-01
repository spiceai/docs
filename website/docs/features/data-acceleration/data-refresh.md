---
title: 'Data Refresh'
sidebar_label: 'Data Refresh'
description: 'Data refresh for accelerated datasets'
sidebar_position: 1
pagination_prev: null
pagination_next: null
---

Acceleration data can be refreshed (updated) by:

- **API**: POST to `/v1/datasets/:name/acceleration/refresh`. See [Refresh Dataset HTTP API](../../api/HTTP/post-dataset-refresh).

- **Interval**: Time-based refresh interval. See [Refresh Interval](#refresh-interval).

- **Change Data Capture (CDC)**: CDC from a database using Debezium. See [Change Data Capture](../cdc).

- **Push**: Spice-to-Spice Push over Apache Arrow DoExchange.

![Spice.ai Open Source Acceleration Refresh](/img/features/acceleration-refresh.png).

## Refresh Modes

Spice supports five modes to refresh/update local data from a connected data source. `full` is the default mode.

| Mode       | Description                                          | Example                                                          |
| ---------- | ---------------------------------------------------- | ---------------------------------------------------------------- |
| `full`     | Replace/overwrite the entire dataset on each refresh | A table of users                                                 |
| `append`   | Append/add data to the dataset on each refresh       | Append-only, immutable datasets, such as time-series or log data |
| `changes`  | Apply incremental changes                            | Customer order lifecycle table                                   |
| `caching`  | Read-through caching for SQL queries                 | API search results or dynamic content endpoints                  |
| `snapshot` | Reload exclusively from the snapshot store           | Read-only replicas bootstrapped from centralized snapshots       |

Learn more about each mode:

- [Full Mode](./refresh-modes/full)
- [Append Mode](./refresh-modes/append)
- [Changes Mode](./refresh-modes/changes)
- [Caching Mode](./refresh-modes/caching)
- [Snapshot Mode](./refresh-modes/snapshot)

Example:

```yaml
datasets:
  - from: databricks:my_dataset
    name: accelerated_dataset
    acceleration:
      refresh_mode: full
      refresh_check_interval: 10m
```

### Append

Using `refresh_mode: append` requires the use of a [`time_column` dataset parameter](../../reference/spicepod/datasets#time_column), specifying a column to compare the local acceleration against the remote source. Data will be incrementally refreshed where the `time_column` value in the remote source is greater-than (gt) the `max(time_column)` value in the local acceleration. A date-typed `time_column` (`time_format: date`) is compared greater-than-or-equal (gte) against the start of that day instead, since every row of a day shares one value — see [Day-Granular Time Columns](./refresh-modes/append#day-granular-time-columns).

E.g.

```yaml
datasets:
  - from: databricks:my_dataset
    name: accelerated_dataset
    time_column: created_at
    acceleration:
      refresh_mode: append
      refresh_check_interval: 10m
```

:::info Readiness with snapshots
An append-mode acceleration that defines a `time_column` and meets the conditions in [Serving an Existing Acceleration While the Source Is Unavailable](#serving-an-existing-acceleration-while-the-source-is-unavailable) is served as soon as its existing acceleration is available, whether it was reopened from disk or restored by [snapshot bootstrap](./snapshots), including while the source is unavailable. The first append refresh then catches up from the newest `time_column` value in the acceleration. [`last_refresh`](#monitoring-freshness) does not show how current the data is until a refresh completes: a dataset that creates acceleration snapshots or was restored from one does not restore `last_refresh` from its checkpoint at startup, so while the source is unavailable it serves the persisted data without reporting it. In v2.4.0-rc.3 and earlier, such a dataset with snapshots enabled waited to report ready until its first append refresh completed.
:::

If late arriving data or clock-skew needs to be accounted for, an optional overlap can also be specified. See [`acceleration.refresh_append_overlap`](../../reference/spicepod/datasets#accelerationrefresh_append_overlap).

#### `time_partition_column`

Datasets that are partitioned by a less-granular time-column (e.g. day, month, year) can also use the `time_partition_column` parameter in addition to the `time_column` parameter to specify the time-column to use for efficient partition pruning.

Example:

```yaml
datasets:
  - from: databricks:my_dataset
    name: accelerated_dataset
    time_column: created_at
    time_format: iso8601
    time_partition_column: created_at_day
    time_partition_format: date
```

#### Append only modified files

Spice can automatically detect and append only newly created or updated files from object-store data sources. This is useful for append-only datasets where only new files are added to the source and existing files are not modified or deleted.

Enable this feature by setting `time_column` to `_last_modified` and `time_format` to `timestamptz`. When configured this way with `refresh_mode: append`, Spice will use the file/object's metadata to determine which files are new or have been updated.

The metadata column was renamed from `last_modified` to `_last_modified` in v2.0. Set `time_format: timestamptz` because the column is `Timestamp(µs, "UTC")`. `refresh_mode: append` still requires a `time_column` or a `primary_key`; `time_partition_column` alone is not enough.

In vNext, a Spicepod that still sets `time_column: last_modified` (or `time_partition_column: last_modified`) loads when the source has no data column named `last_modified`: Spice reads `_last_modified` instead and logs a deprecation warning. When `time_column` or `time_partition_column` resolves to `_last_modified` and the matching `time_format` or `time_partition_format` is unset, Spice uses `timestamptz` when the column carries a time zone, as the metadata column does. An explicit format is kept. In v2.4.2 and earlier, `time_column: last_modified` on such a source fails dataset setup with `time_column 'last_modified' was not found in dataset <name>`.

This approach can drastically speed up incremental updates for large datasets, as Spice only needs to process the new files rather than scanning the entire dataset for changes to a column. This optimization is particularly valuable for datasets with many files or large file sizes.

If a data column named `_last_modified` already exists, that column value takes precedence over the metadata value from the file itself.

This mode is for append-only datasets where only new files are added. Overwriting an existing file re-reads the whole file and appends its rows, which can duplicate rows. A `primary_key` prevents those duplicates when the accelerator resolves keys. Spice Cayenne does this by default, with the exceptions in [One row per primary key on Spice Cayenne](./constraints.md#one-row-per-primary-key-on-spice-cayenne): key resolution can be disabled, and a partitioned acceleration stores a key once per partition if the key spans partitions. Deleting a file does not remove rows already loaded into the acceleration.

Example using `time_column`:

```yaml
datasets:
  - from: s3://my_bucket/my_dataset
    name: accelerated_dataset
    time_column: _last_modified
    time_format: timestamptz
    params:
      file_format: parquet
    acceleration:
      refresh_mode: append
      refresh_check_interval: 10m
```

Example using `time_partition_column` together with a `time_column`:

```yaml
datasets:
  - from: s3://my_bucket/my_dataset
    name: accelerated_dataset
    time_column: created_at
    time_partition_column: _last_modified
    time_partition_format: timestamptz
    params:
      file_format: parquet
    acceleration:
      refresh_mode: append
      refresh_check_interval: 10m
```

:::info
Appending modified files is only supported for datasets that support setting the [file format parameter](../../reference/file_format), such as `s3://`, `abfs://`, `file://`, etc.
:::

### Changes (CDC)

Datasets configured with acceleration `refresh_mode: changes` requires a [Change Data Capture (CDC)](../cdc) supported data connector. Initial CDC support in Spice is supported by the [Debezium data connector](../../components/data-connectors/debezium/index.md).

### Caching

The `caching` refresh mode is designed for HTTP-based datasets where request metadata acts as cache keys. This mode is particularly useful for API responses that return multiple rows for a single request, such as search results or dynamic content endpoints.

See [Caching Mode](./refresh-modes/caching) for detailed documentation and examples.

### Snapshot

The `snapshot` refresh mode creates a read-only acceleration that reloads exclusively from the [snapshot store](./snapshots). The federated data source is never queried for refreshes — instead, the runtime polls the snapshot store on a configurable interval and atomically swaps in newer snapshots when available.

```yaml
datasets:
  - from: postgres:public.my_table
    name: my_table
    acceleration:
      enabled: true
      engine: cayenne
      mode: file
      refresh_mode: snapshot
      refresh_check_interval: 30s  # Poll interval; defaults to 1m
      snapshots: enabled
      snapshots_location: s3://my-bucket/spice/snapshots/ # The writer's snapshot folder
      params:
        cayenne_file_path: /nvme/
```

**Requirements:**

- `acceleration.snapshots` must be `enabled` or `bootstrap_only`. Snapshot mode is a snapshot *consumer* only, so the two behave identically here: creation is skipped for the mode entirely and the dataset never publishes new snapshots — a separate writer must produce them.
- The acceleration engine must be a snapshot-capable file-based engine: **Cayenne**

**Behavior:**

- On startup, the runtime bootstraps from the most recent snapshot (same as other snapshot-enabled modes). When no snapshot has been published yet, the dataset waits for the first one and restores it once a writer publishes it
- After bootstrap, the runtime polls the snapshot store at `refresh_check_interval` (default: 60 seconds) for newer snapshots. On S3, an SQS queue of the location's event notifications reloads datasets as soon as a snapshot is published; see [Reload on S3 event notifications](./refresh-modes/snapshot#reload-on-s3-event-notifications)
- Each poll reads the snapshot store's metadata conditionally, sending the `ETag` recorded by the previous poll in `If-None-Match`. When the store reports that the metadata is unchanged, the poll ends without downloading it
- When a newer snapshot is found, its schema is validated against the current acceleration schema before downloading
- A poll reads the metadata once and uses that read for the snapshot id comparison, the schema validation, and the download, so the snapshot that is downloaded is the one whose schema was validated, even if a writer publishes another snapshot during the poll
- Until a snapshot is loaded, with [`bootstrap_on_failure_behavior: retry`](./snapshots#failure-behavior), a failed download retries the whole poll. Each attempt reads the metadata again and validates the snapshot before downloading it, so a snapshot published to replace a broken one is picked up
- A poll that does not load the current snapshot records no `ETag`, so the next poll reads the metadata in full. This applies when `bootstrap_on_failure_behavior: warn` skipped a failed download or `fallback` loaded an older snapshot, and when the store's current snapshot id is older than the loaded one
- When a poll finds no published snapshot, or finds one older than the loaded snapshot, the dataset stays `Ready` and keeps serving the loaded snapshot. The poll increments `dataset_acceleration_refresh_errors` with `reason="snapshot_not_found"` or `reason="snapshot_older_than_loaded"` and logs a warning that begins `Dataset '<name>' cannot refresh from its snapshot location, so it keeps serving snapshot <id>`
- Once a snapshot is loaded, a poll that cannot load a newer published snapshot does the same, whatever `bootstrap_on_failure_behavior` is set to: the dataset stays `Ready` and keeps serving the loaded snapshot, the poll increments `dataset_acceleration_refresh_errors` with `reason="snapshot_download_failed"` and logs the same warning, and the next poll tries again. A snapshot file that has not yet reached the location, because `metadata.json` arrived first, is checked every 10 seconds for up to 90 seconds before the poll reports it. A file that fails verification is reported at once
- The accelerator file is swapped atomically — queries continue to be served from the previous snapshot until the swap completes
- `INSERT`, `UPDATE`, `DELETE`, and `TRUNCATE` statements are all rejected with an error since the acceleration is driven exclusively from snapshots

:::tip
Use `refresh_mode: snapshot` for read-only replicas that don't need direct access to the federated source — for example, edge nodes that receive snapshots from a centralized writer.
:::

## Ready State

|                             |           |
| --------------------------- | --------- |
| Supported in `refresh_mode` | Any       |
| Required                    | No        |
| Default Value               | `on_load` |

By default, Spice will return an error for queries against an accelerated dataset that is still loading its initial data. The endpoint [`/v1/ready`](../../api/HTTP/ready) is used in production deployments to control when queries are sent to the Spice runtime.

The ready state for an accelerated dataset can be configured using the [`ready_state`](../../reference/spicepod/datasets#ready_state) parameter in the dataset configuration.

- `ready_state: on_load`: Default. The dataset is considered ready after the initial load of the accelerated data. For file-based accelerated datasets that have existing data, this will be ready immediately. Queries against this dataset before the data is loaded will return an error.
- `ready_state: on_registration`: The dataset is considered ready when the dataset is registered in Spice, even before the initial data is loaded. Until the data is loaded, queries are served from an existing acceleration if there is one, and otherwise fall back to the federated source. Once the data is loaded, queries will be served from the acceleration.
- `ready_state: on_schema_resolved`: The dataset is considered ready once the federated source's schema has been resolved (which also verifies access to the source), without waiting for the initial data refresh. Until the initial load completes, queries are served from an existing acceleration if there is one, and otherwise fall back to the federated source. An existing acceleration does not make the dataset ready: readiness still waits for the source to be reached. Subsequent refresh failures are still reported via dataset status and metrics.

Example:

```yaml
datasets:
  - from: s3://my_bucket/my_dataset
    name: my_dataset
    ready_state: on_load # or on_registration, on_schema_resolved
    acceleration:
      enabled: true
```

:::warning[Warm-only serving]

When queries must be served from a loaded acceleration, keep the defaults: dataset `ready_state: on_load`, runtime [`ready_state: on_load`](../../reference/spicepod/runtime#runtimeready_state), and a Kubernetes readiness probe on [`/v1/ready`](../../api/HTTP/ready). The pod stays out of rotation until the initial acceleration finishes.

`ready_state: on_registration` (and `on_schema_resolved`) reports ready before that load and sends queries to the federated source in the meantime. Combined with a fleet starting together, that is a startup stampede against the origin. [`on_zero_results: use_source`](#behavior-on-zero-results) has the same shape on the query path: an empty accelerated result is followed by a second query to the source. Leave both off when the deployment is meant to serve only warm data.

:::

### Serving an Existing Acceleration While the Source Is Unavailable

When an accelerated dataset already has data on disk from a previous run and meets the conditions below, Spice registers the dataset from that acceleration at startup and connects to the source in the background. Queries return the persisted data while the source is unavailable or slow to respond, and refreshes resume once the source is reached. This includes connectors that connect to their source when the dataset is created, such as [PostgreSQL](../../components/data-connectors/postgres), [MySQL](../../components/data-connectors/mysql), and [DynamoDB](../../components/data-connectors/dynamodb). In Spice v2.3 and earlier, these datasets were not registered until the source answered: queries failed with `table ... not found`, and [`/v1/ready`](../../api/HTTP/ready) returned `503`.

```yaml
datasets:
  - from: postgres:public.orders
    name: orders
    params:
      pg_host: db.example.com
      pg_db: shop
      pg_user: spice_reader
      pg_pass: ${secrets:PG_PASSWORD}
    acceleration:
      enabled: true
      engine: cayenne
      mode: file
      refresh_check_interval: 10m
```

A dataset is served from its existing acceleration this way when its configuration meets every one of these conditions ([`waits_for_source_reason`](https://github.com/spiceai/spiceai/blob/bccd19955b60d2271b1cf7b3816f451aaece7629/crates/runtime/src/init/dataset.rs#L1184-L1224)):

- The acceleration persists across restarts: `mode: file` or `mode: file_update`. `mode: memory` keeps no data across restarts.
- `mode` is not `file_create`, and `mode: file_update` is used only with `refresh_mode: disabled`.
- The acceleration checkpoint records the acceleration's primary key. Checkpoints written by Spice v2.3 and earlier do not; see [Upgrading from Earlier Versions](#upgrading-from-earlier-versions).
- The dataset is read-only: `access` is not `read_write`.
- `refresh_mode` is not `changes` or `caching`, and `append` is used only with a `time_column`. An unset `refresh_mode` resolves to `changes` for the `debezium` and `cdc` connectors.
- The dataset has no embedding columns or full-text search columns, and Drasi forwarding is not enabled.
- The source is not the [`file`](../../components/data-connectors/file) connector.
- [`on_schema_change`](../../reference/spicepod/datasets#on_schema_change) is `block`, the default.

A snapshot reader whose first [acceleration snapshot](./snapshots) download is still pending at startup is also not served this way.

An [accelerated view](../views) is served from its existing acceleration in the same way when the view's acceleration uses `mode: file`, its checkpoint records the acceleration's primary key, and the view has no embedding or full-text search columns. Spice registers the view from its acceleration at startup, so queries return the persisted data while the datasets or views it reads cannot load, and the view's refreshes resume once every table it reads is ready. In v2.4.0-rc.3 and earlier, such a view failed with `table ... not found` until the tables it reads had loaded.

Connectors that reach their source only when the dataset is first read, such as [HTTP(S)](../../components/data-connectors/https) and [S3](../../components/data-connectors/s3), already fell back to the existing acceleration when that first read failed, and they keep doing so, except while the checkpoint was written by an earlier version (see [Upgrading from Earlier Versions](#upgrading-from-earlier-versions)).

A dataset with no existing acceleration to serve, such as one starting for the first time, is registered once its source is reached. Until then, its status is `Error`, queries fail with `table ... not found`, and `/v1/ready` returns `503`. Spice retries the source with a backoff that starts at about one second and grows to at most five minutes between attempts, with no limit on attempts, and loads the dataset when the source answers. Rejected credentials and TLS failures are configuration errors: Spice logs them as an error and does not retry.

#### Readiness and Dataset Status While the Source Is Unavailable

Query availability and source health are reported separately: a dataset can serve its acceleration while its status is `Error`. With the default runtime [`ready_state: on_load`](../../reference/spicepod/runtime#runtimeready_state), the dataset `ready_state` determines when `/v1/ready` returns `200`:

| Dataset `ready_state` | Queries while the source is unavailable | `/v1/ready`                       | Dataset status                                                                                  |
| --------------------- | --------------------------------------- | --------------------------------- | ----------------------------------------------------------------------------------------------- |
| `on_load`             | Served from the existing acceleration   | `200` once registered             | `Ready` at registration, `Error` after a failed connection attempt, `Ready` once reconnected    |
| `on_registration`     | Served from the existing acceleration   | `200` once registered             | `Ready` at registration, `Error` after a failed connection attempt, `Ready` once reconnected    |
| `on_schema_resolved`  | Served from the existing acceleration   | `503` until the source is reached | `Initializing` at registration, `Error` after a failed connection attempt, `Ready` once reached |

`/v1/ready` stays `200` for `on_load` and `on_registration` after the status changes to `Error`, because runtime `on_load` readiness counts a dataset that has been `Ready` once. A dataset that reads acceleration snapshots (`file_format: snapshot`) does not follow this table before it restores a snapshot in this process, because its existing acceleration is not treated as loaded until then. Until it restores one, `on_load` is not ready and queries return an error. `on_registration` is ready at registration and `on_schema_resolved` is ready once the source is reached, but in both cases queries go to the federated source rather than the persisted data, so they fail while the source is unavailable.

[`refresh_on_startup`](#refresh-on-startup) keeps its meaning for `refresh_mode: full`. With `auto`, the persisted data is served and the next refresh follows the refresh schedule. With `always`, the persisted data is served until the source is reached and the startup refresh replaces it. The other eligible refresh modes ignore `refresh_on_startup`: `append` refreshes at startup once the source is reached, adding new data to the persisted data instead of replacing it, `snapshot` checks for a newer snapshot at startup, and `disabled` does not refresh.

#### Logs and Error Messages

While the source cannot be reached and the dataset is served from its existing acceleration, the dataset status is `Error` with the cause in `error_message` from [`GET /v1/datasets?status=true`](../../api/HTTP/get-datasets). Spice logs a warning on the first failure and then at most every five minutes while the connection is retried:

```text
WARN Failed to connect to the source for dataset orders. Serving data from the existing acceleration for orders while retrying the connection. <cause>
```

In these messages, `orders` is the dataset name and `<cause>` is the connector's error. A configuration failure that no retry resolves, such as rejected credentials or a TLS error, is logged as an error instead. It is logged at once, even when a transient failure was reported less than five minutes earlier:

```text
ERROR Dataset 'orders' cannot connect to its source because of its configuration, so it is served from its existing acceleration and will not refresh until the configuration is fixed. <cause>
```

When a dataset's load fails before it is served, for example because its acceleration cannot be opened without the source, its status keeps that load error while the source is retried. The messages above are still logged. In v2.4.2 and earlier, each retry replaced the load error in the status with the connection message within a few seconds.

When a dataset with data on disk waits for its source because of its configuration (the `access`, `refresh_mode`, search column, Drasi, `file` connector, `mode`, or `on_schema_change` conditions above), Spice logs the configuration that requires it when the first load attempt fails, and the dataset's `error_message` starts with `Not served`. The log message is not emitted for a snapshot reader whose first snapshot download is pending:

```text
INFO Dataset 'orders' waits for its source before serving because it uses `refresh_mode: changes`. See: https://spiceai.org/docs/features/data-acceleration/data-refresh
```

```text
Not served: waits for its source because it uses `refresh_mode: changes`. Cause: <cause>
```

A dataset that waits only because its checkpoint was written by an earlier version produces neither message. Its `error_message` is the connector's error, and the checkpoint is reported only in a `DEBUG` log: `The acceleration checkpoint for dataset orders does not record its primary key (written by an earlier version), so it waits for its source before serving.`

#### Monitoring Freshness

`GET /v1/datasets?status=true` includes two RFC 3339 timestamps for accelerated datasets ([`DatasetInfo`](https://github.com/spiceai/spiceai/blob/bccd19955b60d2271b1cf7b3816f451aaece7629/crates/runtime-api-types/src/v1/datasets.rs#L59-L74)):

- `last_refresh`: when the last successful refresh completed, matching the `dataset_acceleration_last_refresh_unix_time_ms` metric. It is restored from the acceleration checkpoint at startup, so it is available while the source is unavailable. Datasets that create acceleration snapshots or were restored from one report it once a refresh completes.
- `next_refresh`: when the next scheduled refresh is due. It is present only when a refresh is scheduled by `refresh_check_interval` or `refresh_cron`. An interval schedule includes [refresh jitter](#refresh-jitter). A cron schedule reports the next cron time, then the jittered start time once the refresh is triggered. A pending or unsuccessful refresh keeps its due time, even after that time has passed, until a refresh succeeds. A synchronized `localpod:` dataset reports the schedule of the parent that refreshes it.

For example, with other fields omitted:

```json
[
  {
    "name": "orders",
    "acceleration_enabled": true,
    "status": "Ready",
    "last_refresh": "2026-10-07T21:36:44.512189Z",
    "next_refresh": "2026-10-07T21:46:51.204Z"
  }
]
```

#### Upgrading from Earlier Versions

Acceleration checkpoints written by Spice v2.3 and earlier do not record the acceleration's primary key. A dataset with such a checkpoint waits for its source at startup, including a dataset whose connector previously fell back to its acceleration when the first read failed. This continues on every restart until the checkpoint is rewritten with the primary key. A completed refresh rewrites it, and so does a snapshot created by the [`snapshots_trigger: time_interval`](./snapshots#snapshot-triggers) trigger, which checkpoints on its own schedule. Reconnecting to the source does not rewrite it. A `refresh_mode: full` dataset with `refresh_on_startup: auto`, no `refresh_check_interval` or `refresh_cron`, unchanged `refresh_sql`, and no time-interval snapshot creation does not rewrite its checkpoint after startup, so the checkpoint stays in the old format. To migrate such a dataset, run a refresh while the source is available, for example with [Refresh On-Demand](#refresh-on-demand), or start it once with `refresh_on_startup: always`. After a refresh completes, later restarts serve the existing acceleration without waiting.

`ready_state: on_schema_resolved` now keeps `/v1/ready` at `503` until the source is reached, including for connectors that reach their source on first read. In Spice v2.3 and earlier, a dataset whose connector reaches its source on first read, such as HTTP, reported `Ready` and `/v1/ready` returned `200` once it fell back to its acceleration, even though the source was unavailable. A deployment that uses `/v1/ready` to admit traffic keeps that instance out of rotation until the source is reached. Use `ready_state: on_load` or `on_registration` when readiness should depend on the existing acceleration rather than the source.

## Fast Cold Starts with Snapshots

File-based Cayenne accelerations can rely on [acceleration snapshots](./snapshots) to download a pre-built database file on startup instead of waiting for the first refresh to finish. Configure a shared snapshot location under the top-level `snapshots` block and opt individual datasets in with `acceleration.snapshots: enabled`, `bootstrap_only`, or `create_only`. Snapshots are stored using Hive-style partitions (`month=YYYY-MM/day=YYYY-MM-DD/dataset=<name>`) and are only supported when each dataset writes to its own acceleration file.

## Filtered Refresh

Typically only a working subset of an entire dataset is used in an application or dashboard. Use these features to filter refresh data, creating a smaller subset for faster processing and to reduce the data transferred and stored locally.

- [Refresh SQL](#refresh-sql) - Specify the filter as arbitrary SQL to be pushed down to the remote source.
- [Refresh Data Window](#refresh-data-window) - Filters data from the remote source outside the specified time window.

### Refresh SQL

|                             |       |
| --------------------------- | ----- |
| Supported in `refresh_mode` | Any   |
| Required                    | No    |
| Default Value               | Unset |

Refresh SQL supports specifying filters for data accelerated from the connected source using arbitrary SQL.

Filters will be pushed down to the remote source when possible, so only the requested data will be transferred over the network.

Example:

```yaml
datasets:
  - from: databricks:my_dataset
    name: accelerated_dataset
    acceleration:
      enabled: true
      refresh_mode: full
      refresh_check_interval: 10m
      refresh_sql: |
        SELECT * FROM accelerated_dataset WHERE city = 'Seattle'
```

The `refresh_sql` parameter can be updated at runtime on-demand using `PATCH /v1/datasets/:name/acceleration`. This change is temporary and will revert to the `spicepod.yml` definition at the next runtime restart.

Columns can be selected in the query via the `SELECT` clause, but only column names are supported. Arbitrary expressions or aliases are not supported.

A `refresh_sql` sent with `PATCH` cannot change the acceleration's columns. It must select `*` or name every column of the acceleration, in the same order, with the same types. A `refresh_sql` that drops, adds, or reorders a column is refused with an error that names the column list to select instead, and the dataset keeps its current `refresh_sql`. In v2.4.3 and earlier, a Cayenne acceleration accepted only `SELECT *` here, and refused a `refresh_sql` that named exactly its columns with an error such as `changing the SELECT statement from 'SELECT id, kind' to 'SELECT id, kind'`.

Example:

```bash
curl -i -X PATCH \
     -H "Content-Type: application/json" \
     -d @- \
     127.0.0.1:8090/v1/datasets/accelerated_dataset/acceleration <<'EOF'
{"refresh_sql": "SELECT * FROM accelerated_dataset WHERE city = 'Bellevue'"}
EOF
```

Queries that return zero results will fallback to the behavior specified by the [`on_zero_results` parameter](#behavior-on-zero-results), and will not have the `refresh_sql` applied to the results from the fallback. The `refresh_sql` only applies to acceleration refresh tasks.

`refresh_sql` applies on the **initial** refresh and every later one.

For the complete reference, view the `refresh_sql` section of [datasets](../../reference/spicepod/datasets#accelerationrefresh_sql).

:::warning[Limitations]

- When `refresh_mode: changes` is specified, Refresh SQL can only modify the selected columns and cannot apply filters.
- Running queries while using refresh SQL will not fallback to the source if any query returns more than zero rows, even when querying against columns that are not explicitly filtered by the refresh SQL. This may result in queries returning partial data, depending on the filters applied in the refresh SQL.
- Refresh SQL only supports filtering data from the current dataset - joining across other datasets is not supported.
- Refresh SQL modifications made via API are temporary and will revert after a runtime restart.

:::

### Refresh Data Window

|                             |                  |
| --------------------------- | ---------------- |
| Supported in `refresh_mode` | `full`, `append` |
| Required                    | No               |
| Default Value               | Unset            |

The `refresh_data_window` parameter supports refreshing data that falls within the specified time window. The `refresh_data_window` is applied cumulatively to any filters specified by the [`refresh_sql`](#refresh-sql), and applies a time filter based on `now() - refresh_data_window`. For example, the following configuration:

```yaml
time_column: column_time
acceleration:
  refresh_sql: "SELECT * FROM my_dataset WHERE column_one = 'value'"
  refresh_data_window: 1d
```

In this example, `refresh_data_window` is converted into an effective Refresh SQL of `SELECT * FROM my_dataset WHERE column_one = 'value' AND column_time > (now() - interval '1' day)`. The `time_column` column can be specified in the `refresh_sql` in conjunction with the `refresh_data_window`, and both filters are combined with `AND`.

This parameter relies on the `time_column` dataset parameter specifying a column that is a timestamp type. Optionally, the `time_format` can be specified to instruct the Spice runtime on how to interpret timestamps in the `time_column`.

When `refresh_data_window` is not set and [`retention_period`](#time-based-retention) is, Spice uses the retention period as the refresh window, so a refresh does not load rows that retention would delete. That window also loads rows whose `time_column` is `NULL`, because retention never deletes them: the effective filter is `column_time > (now() - <retention_period>) OR column_time IS NULL`. The window applies to `full` refreshes, and to an [`append`](./refresh-modes/append) refresh while the acceleration holds no `time_column` value to use as a high-water mark, such as the first load. Once it holds one, `append` refreshes compare `time_column` with the high-water mark instead, so they do not load `NULL`-time rows that reach the source after that. An explicit `refresh_data_window` does not load `NULL`-time rows. Both exclusions apply only to refreshes that filter on `time_column`. An `append` refresh that [follows Iceberg table snapshots](./refresh-modes/append#iceberg-sources-follow-table-snapshots) reads the rows each new snapshot added, whatever their `time_column`, so it loads `NULL`-time rows in either case. To exclude them, add `WHERE column_time IS NOT NULL` to [`refresh_sql`](#refresh-sql). In v2.4.1 and earlier, the window taken from `retention_period` also left out `NULL`-time rows, so they were not loaded even though retention would have kept them.

_Example with `refresh_sql`:_

```yaml
datasets:
  - from: databricks:my_dataset
    name: accelerated_dataset
    time_column: created_at
    acceleration:
      enabled: true
      refresh_mode: full
      refresh_check_interval: 10m
      refresh_sql: |
        SELECT * FROM accelerated_dataset WHERE city = 'Seattle'
      refresh_data_window: 1d
```

This example will only accelerate data from the federated source that matches the filter `city = 'Seattle'` and is less than 1 day old.

_Example with `on_zero_results`:_

```yaml
datasets:
  - from: databricks:my_dataset
    name: accelerated_dataset
    time_column: created_at
    acceleration:
      enabled: true
      refresh_mode: full
      refresh_check_interval: 10m
      refresh_sql: |
        SELECT * FROM accelerated_dataset WHERE city = 'Seattle'
      refresh_data_window: 1d
      on_zero_results: use_source
```

This example will only accelerate data from the federated source that matches the filter `city = 'Seattle'` and is less than 1 day old. If a query against the accelerated data returns zero results, the query will fallback to the source and return the direct results without any filtering.

If a query against the accelerated data returns some results, the query will not fall back. For example, attempting to query for the last 2 days of data would only return the last 1 day of data without falling back.

### Cold start with `append`

With [`refresh_mode: append`](./refresh-modes/append), the **first** load is already windowed — Spice pulls `WHERE time_column > now() - refresh_data_window`. [`retention_period`](#retention-policy) only ages out rows already in the acceleration; it does not backfill extra history on first load. To load more history at cold start, use an additional dataset or a wider `refresh_data_window`. [`refresh_sql`](#refresh-sql) applies on the initial refresh and every later one.

## Behavior on Zero Results

|                             |                  |
| --------------------------- | ---------------- |
| Supported in `refresh_mode` | `full`, `append` |
| Required                    | No               |
| Default Value               | `return_empty`   |

:::warning
`on_zero_results` is ignored when `refresh_mode: caching` is set. Caching mode always queries the source on a cache miss, regardless of this setting. The runtime logs a warning at startup when a caching-mode dataset sets `on_zero_results: use_source`; remove the setting to silence it. An omitted setting or `return_empty` does not warn. In v2.4.0-rc.2 and earlier, every caching-mode dataset logs the warning, including one that does not set `on_zero_results`.
:::

By default, accelerated datasets only return locally materialized data. If this local data is a subset of the full dataset in the federated source—due to settings like `refresh_sql`, `refresh_data_window`, or retention policies—queries against the accelerated dataset may return zero results, even when the federated table would return results.

To address this, `on_zero_results: use_source` can be configured in the acceleration configuration. Queries returning zero results will fall back to the federated source, returning results from querying the underlying data.

Rows removed by a retention policy are the exception, in every refresh mode that honors `on_zero_results`. The fallback query excludes them, so a row that `retention_sql` or `retention_period` evicted is not read back from the source. See [Fallback with a Retention Policy](#fallback-with-a-retention-policy).

`on_zero_results`:

- `return_empty` (Default) - Return an empty result set when no data is found in the accelerated dataset.
- `use_source` - Fall back to querying the federated table when no data is found in the accelerated dataset.

Example:

```yaml
datasets:
  - from: databricks:my_dataset
    name: accelerated_dataset
    acceleration:
      enabled: true
      refresh_sql: SELECT * FROM accelerated_dataset where city = 'Seattle'
      on_zero_results: use_source
```

In this example a query against `accelerated_dataset` within Spice like `SELECT * FROM accelerated_dataset WHERE city = 'Portland'` would initially query against the accelerated data, see that it returns zero results and then fallback to querying against the federated table in Databricks.

The query's filters reach the accelerated scan, so a point lookup against a [Cayenne](../../components/data-accelerators/cayenne) acceleration, which applies most filters only when they reach its scan, reads only the matching rows. Filters that a join or an `ORDER BY … LIMIT` produces while the query runs are not passed to the accelerated scan, because one could empty the accelerated result and send a query to the source that the acceleration can answer. In v2.4.3 and earlier, no filter reached the accelerated scan under `use_source`, so a Cayenne lookup decoded every row of the acceleration and discarded the rows that did not match.

:::warning

- It is possible that even though an accelerated table returns some results, it may not contain all the data that would be returned by the federated table. `on_zero_results` only controls the behavior in the simple case where no data is returned by the acceleration for a given query.
- **A subquery predicate does not take part in the zero-results decision.** The fallback check runs at the accelerator's scan, below the join that a subquery is rewritten into, so a filter containing `IN (SELECT …)`, `EXISTS (…)`, `ANY`/`ALL`, a correlated column reference, or `UNNEST` is left above the scan and the decision is made without it. When the acceleration is a subset of the source and holds any rows at all, the unfiltered scan is non-empty, fallback does not fire, and a query whose only filter is such a subquery can return an empty result even though the source has a matching row. Adding a filter the scan can evaluate itself (for example `WHERE id = 2 AND id IN (SELECT …)`) restores the fallback.
- **`use_source` doubles the cost of an empty accelerated result** and sends that second query to the origin. For a deployment that should serve only warm acceleration, keep the default `return_empty` and gate traffic with [readiness](#ready-state).

:::

### Fallback with a Retention Policy

When a dataset configures [`retention_sql`](#custom-sql-based-retention) or [`retention_period`](#time-based-retention), Spice adds the inverse of the retention policy to the fallback query, so the source returns only rows that retention would keep in the acceleration. Without this filter, a lookup for a soft-deleted or expired key would find nothing in the acceleration, fall back, and return the row that still exists in the source. Keys that the acceleration never loaded and that retention would keep still fall back as before.

The inverse follows SQL three-valued logic. For `retention_sql: DELETE FROM t WHERE <predicate>`, the fallback keeps a source row when `<predicate>` is not true (`NOT (<predicate>) OR <predicate> IS NULL`), which is what the `DELETE` leaves behind. For `retention_period`, the fallback keeps rows whose `time_column` is at or after `now() - retention_period`, and rows whose `time_column` is `NULL`. When the dataset also sets [`time_partition_column`](#time_partition_column) and the scheduled retention check runs on an engine other than Cayenne, the retention check deletes a row only when both columns are older than the cutoff, so the fallback also keeps a row whose `time_column` is expired but whose `time_partition_column` is recent or `NULL`. Cayenne, and any dataset without a scheduled retention check, use `time_column` alone. When both settings are configured, a source row must pass both. The filter applies whenever these settings are configured, including when `retention_check_enabled` is `false`.

For example, with the following configuration, `SELECT * FROM user_events WHERE user_id = 42` returns no rows after the retention check evicts an archived row for user 42, even though the row is still in MySQL:

```yaml
datasets:
  - from: mysql:user_events
    name: user_events
    acceleration:
      enabled: true
      engine: cayenne
      on_zero_results: use_source
      retention_check_enabled: true
      retention_check_interval: 5m
      retention_sql: DELETE FROM user_events WHERE status = 'archived'
```

The inverse must be a filter that Spice can plan against the source columns. When it is not, for example when `time_column` has a type that cannot be used as a source filter or the `retention_sql` predicate does not type-check against the source schema, the dataset fails to load rather than return evicted rows. The error begins:

```text
Failed to register dataset 'user_events' (mysql): `on_zero_results: use_source` cannot be combined with this retention configuration, so the dataset was not loaded.
```

To resolve it, remove `on_zero_results: use_source`, or use a `retention_sql` or `retention_period` policy that can be evaluated as a filter on the source columns.

A `retention_sql` predicate that compares a string column with a value of another type also fails to load with `use_source`. For example, `DELETE FROM t WHERE status > 5` on a `Utf8` `status` column plans only because SQL type coercion casts `status` to `Int64`, and that cast fails on every row whose value is not a number, such as `'active'`. The error names the column and both types:

```text
the retention predicate does not type-check against the source schema: `status` is Utf8 but is compared with a Int64 value, so it is implicitly cast to Int64, and that cast fails at execution on any row whose value does not convert. Compare against a value of the column's type (for example a quoted string), or write the conversion explicitly with TRY_CAST
```

Only a cast that coercion adds is refused. A predicate that compares with a value of the column's own type, such as `status = 'archived'`, loads, and so does one that writes the conversion itself with `TRY_CAST` or `CAST`. `TRY_CAST` returns `NULL` for a value it cannot convert, so the predicate is not true for that row and retention keeps it, while an explicit `CAST` still fails on a value it cannot convert. Without `use_source`, the dataset still loads, and the runtime logs a warning at load time that begins ``Dataset t: `retention_sql` will fail when retention runs on rows it cannot convert``. Spice v2.4.0-rc.2 through v2.4.1 load such a dataset with `use_source` too, and its fallback queries fail with a cast error.

Spice v2.4.0-rc.1 and earlier releases do not apply the retention policy to the fallback query, so on those releases `on_zero_results: use_source` can return soft-deleted and expired rows from the source.

## Refresh on Startup

| Parameter                   | Value  |
| --------------------------- | ------ |
| Supported in `refresh_mode` | Any    |
| Required                    | No     |
| Default Value               | `auto` |

Controls the refresh behavior of an accelerated dataset across restarts.

`refresh_on_startup` Options:

- `auto` (Default) – Maintains refresh state across restarts:
  - With `refresh_check_interval`: Schedules next refresh based on last successful refresh time, triggering immediately if interval has already elapsed
  - Without `refresh_check_interval`: No refresh (on-demand only)
- `always` – Forces a dataset refresh on every startup, regardless of the existing acceleration state.

Setting `refresh_on_startup: always` ensures that accelerated data is always refreshed to match the source when the service restarts. This is useful in **development environments** or when **data consistency is critical** after deployment.

Example Configuration:

```yaml
datasets:
  - from: databricks:my_dataset
    name: accelerated_dataset
    acceleration:
      enabled: true
      refresh_on_startup: always
```

For the complete reference, view the `refresh_on_startup` section of [datasets](../../reference/spicepod/datasets#accelerationrefresh_on_startup).

## Refresh Interval

|                             |                  |
| --------------------------- | ---------------- |
| Supported in `refresh_mode` | `full`, `append` |
| Required                    | No               |
| Default Value               | Unset            |

The [`refresh_check_interval`](../../reference/spicepod/datasets#accelerationrefresh_check_interval) parameter controls how often the accelerated dataset is refreshed.

Example:

```yaml
datasets:
  - from: spice.ai/spiceai/quickstart/datasets/taxi_trips
    name: taxi_trips
    acceleration:
      enabled: true
      refresh_mode: full
      refresh_check_interval: 10s
```

This configuration will refresh `taxi_trips` data every 10 seconds.

Keep the interval aligned with the freshness SLA and with what the origin can serve. A shorter interval increases source load even when query serving is isolated from the refresh workers — see [Isolating refresh from queries](#isolating-refresh-from-queries).

## Isolating refresh from queries

By default the runtime runs acceleration refresh on a dedicated low-priority thread pool (`refresh-worker`), separate from the pool that executes queries. CDC apply (`refresh_mode: changes`) runs on its own default-priority pool (`cdc-apply-worker`) when any dataset streams changes, so a bulk refresh does not deprioritize the apply loop. When any dataset streams changes, the query pool runs at nice 5, so CDC apply and primary-key lookups, which run at nice 0, stay responsive on a saturated host. Cayenne compaction runs on `compaction-worker` when a dataset can produce files to compact.

The pools still share the machine's CPU and memory. A full refresh can raise latency if it saturates the node or the query memory pool. Leave the default in place, and set `runtime.params.dedicated_thread_pool: disabled` only when a single shared pool is intentional — that puts refresh back on the query runtime. See [`dedicated_thread_pool`](../../reference/spicepod/runtime#dedicated-thread-pools).

For a stronger split, run ingest on a cluster and serve lookups from sidecars. The sidecars do not refresh from the origin. See [Cluster-Sidecar](../../deployment/architectures/cluster-sidecar).

## Refresh On-Demand

:::info

Supported for accelerators with a `refresh_mode` of `full` or `append`.

:::

Accelerated datasets can be refreshed on-demand via the `refresh` CLI command or `POST /v1/datasets/:name/acceleration/refresh` API endpoint.

CLI example:

```bash
spice refresh eth_recent_blocks
```

API example using cURL:

```bash
curl -i -XPOST 127.0.0.1:8090/v1/datasets/eth_recent_blocks/acceleration/refresh
```

with response:

```bash
HTTP/1.1 201 Created
content-type: application/json
content-length: 55
date: Thu, 11 Apr 2024 20:11:18 GMT

{"message":"Dataset refresh triggered for eth_recent_blocks."}
```

:::warning[Note]
On-demand refresh always initiates a new refresh, terminating any in-progress refresh for the dataset.
:::

A request can override the refresh for that one run with `refresh_sql`, `refresh_mode`, and `refresh_jitter_max` in its JSON body, which `spice refresh --refresh-sql` and `--refresh-mode` send. Send the body with `Content-Type: application/json`; a body without a `Content-Type` is not read, and the refresh runs with the dataset's configuration. A body with another `Content-Type`, such as `text/plain`, is refused with `415 Unsupported Media Type`. An empty or whitespace-only body is the same as `{}` whatever its `Content-Type`, so a proxy or client that adds `Content-Type: application/json` to a request with no body triggers a refresh with the dataset's configuration. In v2.4.2 and earlier, such a request returned `400 Bad Request` with `Failed to parse the request body as JSON`. The runtime checks the overrides before it queues the refresh and returns `400 Bad Request`, leaving the acceleration unchanged, when:

- `refresh_mode` is `changes`, `caching`, `snapshot`, or `disabled`. The message contains `refresh_mode '<mode>' is not supported for an on-demand refresh. Valid modes are 'full' or 'append'.` A value that is not a refresh mode at all is refused with `422 Unprocessable Entity`.
- `refresh_sql` does not parse, or the dataset has a [`time_column`](../../reference/spicepod/datasets#time_column) and `refresh_sql` does not select it. The message contains `Invalid refresh_sql:`.
- `refresh_mode` is `append`, the dataset is not configured with `refresh_mode: append`, and it has neither a `time_column` nor a primary key. Without either, an append reads the whole source and inserts every row again. The message is the one Spice gives at startup for an `append` dataset with neither: ``Append mode requires either `time_column` or `primary_key` to be specified in the dataset configuration.`` In v2.4.3 and earlier, such an override returned `201 Created` and duplicated the dataset's rows.

```bash
curl -i -XPOST 127.0.0.1:8090/v1/datasets/eth_recent_blocks/acceleration/refresh \
  -H 'Content-Type: application/json' \
  -d '{"refresh_sql": "SELECT * FROM eth_recent_blocks WHERE number > 100", "refresh_mode": "full"}'
```

A [deferred dataset](../../reference/spicepod/datasets#deferred-dataset-initialization) that no query has initialized yet returns `409 Conflict` instead of refreshing. Query the dataset to initialize it, then refresh.

In v2.4.1 and earlier, these overrides returned `201 Created`. A `refresh_mode` override that cannot run on demand then failed in the refresh worker, and an override `refresh_sql` that left out the `time_column` on an `append` dataset loaded its rows with a `NULL` time, and the next append refresh loaded them again.

## Refresh Schedules

|                             |                  |
| --------------------------- | ---------------- |
| Supported in `refresh_mode` | `full`, `append` |
| Required                    | No               |
| Default Value               | Unset            |

The [`refresh_cron`](../../reference/spicepod/datasets#accelerationrefresh_cron) parameter supports specifying a cron schedule which controls when datasets refresh.

Example:

```yaml
datasets:
  - from: spice.ai/spiceai/quickstart/datasets/taxi_trips
    name: taxi_trips
    acceleration:
      enabled: true
      refresh_mode: full
      refresh_cron: '0 12 * * 1-5'
```

This configuration will refresh `taxi_trips` data at midday every weekday. For more information about cron schedules, see the [cron schedule reference](../../reference/cron).

The `refresh_cron` parameter cannot be specified in conjunction with a `refresh_check_interval` parameter.

## Refresh Retries

|                                      |                  |
| ------------------------------------ | ---------------- |
| Supported in `refresh_mode`          | `full`, `append` |
| Required                             | No               |
| Default `refresh_retry_enabled`      | `true`           |
| Default `refresh_retry_max_attempts` | Unset            |

By default, data refreshes for accelerated datasets are retried on transient errors (connectivity issues, compute warehouse goes idle, etc.) using a [Fibonacci](https://en.wikipedia.org/wiki/Fibonacci_sequence) backoff strategy.

A listed Parquet object that is overwritten while a refresh scan is reading it also counts as transient. Scans pin a single object generation (via the object store's version id, or an `If-Match` on the listed ETag), so the overwrite surfaces as a precondition failure rather than as a mix of rows from two generations or a decoder error. The refresh relists, replans and retries. These attempts are counted on [`dataset_acceleration_refresh_errors`](../observability#available-metrics) under `reason="object_generation_changed"`, so an expected overwrite cadence can be filtered out without also hiding genuine `parquet_decode` corruption.

A refresh whose write to object storage fails also counts as transient when the store answers with a `5xx` status or `429`, or when the connection fails, is reset, or times out, for example when Cayenne keeps its data in an `s3://` [`runtime.state.location`](../../reference/spicepod/runtime.md#runtimestate) and the store throttles uploads with `503 SlowDown`. Other `4xx` responses, such as `403` and `404`, are not retried, except the precondition failure of an overwritten object described above. A write that reports the store's failure only as text is not retried, for example when Cayenne uploads a full-text index run early because it reached its target size. An `append` refresh whose write to one target succeeded before another failed is not retried, so the rows it wrote are not added twice. In v2.5.0-rc.1 and earlier, a failed object-store write ends the refresh without a retry.

Retry behavior can be configured using the [`acceleration.refresh_retry_enabled`](../../reference/spicepod/datasets#accelerationrefresh_retry_enabled) and [`acceleration.refresh_retry_max_attempts`](../../reference/spicepod/datasets#accelerationrefresh_retry_max_attempts) parameters.

Example: Disable retries

```yaml
datasets:
  - from: spice.ai/spiceai/quickstart/datasets/taxi_trips
    name: taxi_trips
    acceleration:
      refresh_retry_enabled: false
      refresh_check_interval: 30s
```

Example: Limit retries to a maximum of 10 attempts

```yaml
datasets:
  - from: spice.ai/spiceai/quickstart/datasets/taxi_trips
    name: taxi_trips
    acceleration:
      refresh_retry_max_attempts: 10
      refresh_check_interval: 30s
```

### Source That Stops Sending Mid-Refresh

Once the source has sent the first batch of a `full` or `append` refresh, Spice waits at most 10 minutes for each later batch. A connection that the network stops carrying can otherwise leave a refresh waiting indefinitely, with the dataset serving stale data and other refreshes queued behind it. A refresh that waits longer fails with a transient error, is counted in [`dataset_acceleration_refresh_errors`](../observability#available-metrics), and, unless `refresh_retry_enabled` is `false`, is retried on a new connection with the backoff described above:

```text
The source of dataset 'orders' stopped sending data mid-refresh: no data for 600s after it started sending, so the connection is treated as lost and the refresh is retried
```

The wait for the first batch is not limited, so a source that takes a long time to plan and start a query is unaffected. A refresh that never receives its first batch, such as one that draws a pooled connection that died while idle, is not covered by this limit. The 10-minute limit cannot be configured.

### Slow Refresh Warning

Spice logs a warning while a `full` or `append` refresh of an accelerated dataset or view runs much longer than its recent refreshes did, so a source that slows down is reported before the refresh finishes. Spice keeps the durations of the last 10 successful refreshes of each mode. Once there are at least 3, a refresh that is still running after three times their median, and at least 30 seconds longer than the median, logs one warning:

```text
WARN Refresh of dataset 'orders' has run for 2m 30s, more than 3 times the 50s its last 10 full refreshes took at the median, so its accelerated data is falling further behind the source than usual. A slower source or network path is the usual cause: compare the dataset's `dataset_acceleration_refresh_bytes_written` rate with earlier refreshes, and check the load on the server its connections reached. See: https://spiceai.org/docs/features/data-acceleration/data-refresh
```

The warning does not stop or retry the refresh, and it cannot be configured. To compare the refresh's throughput with earlier refreshes, chart [`dataset_acceleration_refresh_bytes_written`](../observability#available-metrics) as a rate, for example `rate(dataset_acceleration_refresh_bytes_written[1m])` in Prometheus.

## Retention Policy

|                                    |                  |
| ---------------------------------- | ---------------- |
| Supported in `refresh_mode`        | `full`, `append` |
| Required                           | No               |
| Default `retention_check_enabled`  | `false`          |
| Default `retention_period`         | Unset            |
| Default `retention_sql`            | Unset            |
| Default `retention_check_interval` | Unset            |

Accelerated datasets can be configured to automatically evict data using two different retention strategies:

### Time-based Retention

Automatically evict time-series data exceeding a retention period by setting a retention policy based on the configured `time_column` and `acceleration.retention_period`.

The policy is set using the [`acceleration.retention_check_enabled`](../../reference/spicepod/datasets#accelerationretention_check_enabled), [`acceleration.retention_period`](../../reference/spicepod/datasets#accelerationretention_period) and [`acceleration.retention_check_interval`](../../reference/spicepod/datasets#accelerationretention_check_interval) parameters, along with the [`time_column`](../../reference/spicepod/datasets#time_column) and [`time_format`](../../reference/spicepod/datasets#time_format) dataset parameters.

When `retention_check_enabled` is set to `true`, `retention_check_interval` is required, along with **either** `retention_period` (with a `time_column`) **or** `retention_sql`. Setting both applies both policies on every check.

:::warning[An incomplete policy is reported, not silently dropped]
A dataset that enables retention but leaves out one of these settings gets **no scheduled retention pass**, and the runtime logs a `[retention]` error naming the dataset and the missing setting rather than starting nothing quietly. There are three such refusals:

- Neither `retention_period` nor `retention_sql` is set to a valid value, so nothing says which rows to delete.
- `retention_period` is set but `time_column` is not, so there is nothing to compare against the cutoff.
- `retention_check_interval` is missing or is not a valid duration. It has **no default**, so this is one unset field away from any otherwise-complete policy.

`retention_check_enabled: false` stays silent — asking for no retention is not a policy that failed to assemble.
:::

Example:

```yaml
datasets:
  - from: mysql:user_events
    name: user_events
    time_column: created_at
    acceleration:
      enabled: true
      refresh_mode: append
      retention_check_enabled: true
      retention_period: 30d
      retention_check_interval: 1h
```

On a [Cayenne](../../components/data-accelerators/cayenne/index.md) table that has no primary key, keeps its data in object storage, and is partitioned by the time column, queries hide expired rows as soon as they fall outside `retention_period`, but the scheduled pass leaves the partition the cutoff falls in stored until all of its rows have expired. Expired rows can therefore stay stored for up to one more partition interval, and increasing `retention_period` before the pass removes them can make them visible again. This applies only when `retention_period` is the pass's only rule: `retention_sql` and `DELETE` statements remove rows as before. In v2.5.0-rc.1 and earlier, each scheduled pass deleted every expired row.

### Custom SQL-based Retention

Evict data from an acceleration based on custom filter predicates using the [`acceleration.retention_sql`](../../reference/spicepod/datasets#accelerationretention_sql) parameter. This is useful for scenarios like soft-deleting rows in append datasets or removing data based on complex business logic.

The `retention_sql` parameter takes the form of a `DELETE FROM <table> WHERE <predicates>` statement.

Example - Soft delete retention:

```yaml
datasets:
  - from: mysql:user_events
    name: user_events
    time_column: updated_at
    acceleration:
      enabled: true
      engine: cayenne
      refresh_mode: append
      refresh_append_overlap: 10m
      primary_key: user_id
      retention_check_enabled: true
      retention_check_interval: 5m
      retention_sql: DELETE FROM user_events WHERE status = 'archived'
```

The `time_column` must change when a row is updated, as `updated_at` does here. An append refresh reads only rows whose `time_column` is newer than the latest stored value, less `refresh_append_overlap` (from the start of that day, for a [day-granular column](./refresh-modes/append.md#day-granular-time-columns)). With a column that does not change, such as `created_at`, a row archived after it falls outside that window is not re-read, so `retention_sql` never sees its new `status`.

:::note

- Time-based retention (`retention_period`) and custom SQL retention (`retention_sql`) can be used independently or together. When both are configured, both retention policies will be applied during each retention check.

:::

### End-to-End Incremental Ingestion Example

The following example combines the pieces above into a single configuration for keeping an accelerated dataset incrementally up-to-date from a source that supports soft deletes:

- `refresh_mode: append` with a `time_column` for incremental queries
- `refresh_check_interval` to poll for new/changed rows
- `refresh_append_overlap` to tolerate clock skew and late-arriving rows without missing data
- `primary_key` so a row updated in the source replaces the accelerated copy instead of duplicating it. [Spice Cayenne](../../components/data-accelerators/cayenne/index.md#duplicate-primary-keys-in-one-write) keeps the newest version of each key by `time_column`, because `updated_at` is not part of the `primary_key`
- `retention_period` to bound the working set by time
- `retention_sql` to evict soft-deleted rows (`deleted_at IS NOT NULL`)

```yaml
datasets:
  - from: postgres:public.orders
    name: orders
    time_column: updated_at
    acceleration:
      enabled: true
      engine: cayenne
      mode: file
      refresh_mode: append
      refresh_check_interval: 1m
      refresh_append_overlap: 5m
      primary_key: id
      retention_check_enabled: true
      retention_check_interval: 10m
      retention_period: 90d
      retention_sql: DELETE FROM orders WHERE deleted_at IS NOT NULL
```

With this configuration Spice bootstraps from the source, then every minute fetches rows where `updated_at > max(updated_at) - 5m` and keeps the newest version of each `id`. Rows older than 90 days — or rows the source has soft-deleted — are evicted on the retention check.

For an Iceberg append/soft-delete log, this same shape — accelerate the log once, optionally accelerate a view that filters tombstones, bound disk with retention on the log, and prefer [cluster acceleration](../../deployment/architectures/cluster-sidecar) plus a sidecar [SQL results cache](../caching/index.md) rather than re-accelerating the log on every node — is documented under [Current state from an append-only log](../../components/data-connectors/iceberg#current-state-from-an-append-only-log). An accelerated view does not compact the log by itself.

## Refresh Jitter

|                                  |                  |
| -------------------------------- | ---------------- |
| Supported in `refresh_mode`      | `full`, `append` |
| Required                         | No               |
| Default `refresh_jitter_enabled` | `false`          |
| Default `refresh_jitter_max`     | Unset            |

Accelerated datasets can include a random jitter in their refresh interval to prevent the [Thundering herd problem](https://en.wikipedia.org/wiki/Thundering_herd_problem), where multiple datasets refresh simultaneously. The jitter is a random value between 0 and `refresh_jitter_max`, which is added to or subtracted from the base `refresh_check_interval`. If `refresh_jitter_max` is not specified, it defaults to 10% of `refresh_check_interval`.

Refresh Jitter applies to the initial dataset load. If multiple similarly configured Spice instances are restarted at the same time, they will load with a jitter between 0 and `refresh_jitter_max`.

Example:

```yaml
datasets:
  - from: spice.ai/spiceai/quickstart/datasets/taxi_trips
    name: taxi_trips
    acceleration:
      refresh_check_interval: 10s
      refresh_jitter_enabled: true
      refresh_jitter_max: 1s
```

In the configuration above:

1. The initial load will include a random delay between **0** and **1 second**.
1. Subsequent refresh intervals will vary randomly between **9 seconds** and **11 seconds**.

Refresh jitter configuration:

- [`refresh_jitter_enabled`](../../reference/spicepod/datasets#accelerationrefresh_jitter_enabled)
- [`refresh_jitter_max`](../../reference/spicepod/datasets#accelerationrefresh_jitter_max)

## Configuration Examples

### Accelerating a full set of data that sometimes changes

In this example, Spice connects with a dataset that changes infrequently and is not configured for CDC. For example, a list of product categories.

```yaml
datasets:
  - from: mysql:product_categories
    name: product_categories
    acceleration:
      refresh_mode: full
      refresh_check_interval: 8h
```

In this scenario, Spice uses a simple acceleration configuration - full refreshes on an 8 hour schedule. No additional behaviors are enabled, so queries matching for new product codes will return no results until the next refresh cycle.

### Accelerating a subset of data that changes frequently

In this example, Spice connects with a dataset that has frequently changing data that is not configured for CDC. For example, user's posts on a social media platform.

```yaml
datasets:
  - from: mysql:posts
    name: posts
    acceleration:
      refresh_mode: full
      refresh_check_interval: 10m
      refresh_sql: "SELECT * FROM posts WHERE updated_at > now() - interval '1' day"
      on_zero_results: use_source
```

With this configuration, Spice will refresh every 10 minutes accelerating posts that have been updated in the last day.

When querying for posts by direct ID, if a post is not accelerated Spice will fallback to retrieving the post from the non-accelerated source due to the behavior of `on_zero_results: use_source`.

However, if querying for a range of posts that includes some which have updated in the last day Spice will only return those results without falling back to the source. This could result in queries for a range of posts excluding posts that exist in the non-accelerated source because they have been filtered out due to their `updated_at` value.

### Accelerating application logs

In this example, Spice connects to a data source that is immutable, receives new rows, and is not configured for CDC. For example, a database that contains some application logs.

```yaml
datasets:
  - from: duckdb:logs
    name: logs
    time_column: created_at
    params:
      duckdb_open: logs.duckdb
    acceleration:
      refresh_mode: append
      refresh_check_interval: 10m
      refresh_sql: "SELECT * FROM logs WHERE asset = 'asset_id'"
      refresh_data_window: 1d
      on_zero_results: use_source
      retention_check_enabled: true
      retention_period: 7d
      retention_check_interval: 10m
```

This acceleration configuration applies a number of different behaviors:

1. A `refresh_data_window` was specified. When Spice starts, it will apply this `refresh_data_window` to the `refresh_sql`, and retrieve only the last day's worth of logs with an `asset = 'asset_id'`.
2. Because a `refresh_sql` is specified, every refresh (including initial load) will have the filter applied to the refresh query.
3. 10 minutes after loading, as specified by the `refresh_check_interval`, the first refresh will occur - retrieving new rows where `asset = 'asset_id'`.
4. Running a query to retrieve logs with an `asset` that is _not_ `asset_id` will fall back to the source, because of the `on_zero_results: use_source` parameter.
5. Running a query to retrieve a log from more than 1 day ago that is not in the acceleration will fall back to the source, because of the `on_zero_results: use_source` parameter. A log loaded while it was within the last day stays in the acceleration until the retention check removes it. The fallback applies the 7-day `retention_period`, so a log older than 7 days is not returned. See [Fallback with a Retention Policy](#fallback-with-a-retention-policy).
6. Running a query to retrieve logs within a range of now to longer than 1 day ago will only return logs from the last day. This is due to the `refresh_data_window` only accelerating the last day's worth of logs, which will return some results. Because results are returned, Spice will not fall back to the source even though `on_zero_results: use_source` is specified.
7. Spice will retain newly appended log rows for 7 days before discarding them, as specified by the `retention_*` parameters.

## Cookbook

- Configure accelerated dataset retention policy. [Accelerated Dataset Retention Policy](https://github.com/spiceai/cookbook/tree/trunk/retention#readme)
- Dynamically refresh specific data at runtime by programmatically updating refresh_sql and triggering data refreshes. [Advanced Data Refresh](https://github.com/spiceai/cookbook/tree/trunk/acceleration/data-refresh#readme)
- Configure `refresh_data_window` to filter refreshed data to recent data [Refresh Data Window](https://github.com/spiceai/cookbook/tree/trunk/refresh-data-window#readme)
- Refresh accelerated datasets on cron schedules. [Cron-based Dataset Refresh](https://github.com/spiceai/cookbook/tree/trunk/acceleration/cron#readme)
