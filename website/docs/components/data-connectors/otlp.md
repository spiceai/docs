---
title: 'OpenTelemetry (OTLP) Data Connector'
sidebar_label: 'OpenTelemetry (OTLP) Data Connector'
description: 'Store OpenTelemetry logs, metrics, traces, and profiles sent to Spice over OTLP, and query them with SQL.'
pagination_prev: null
tags:
  - data-connectors
  - write
---

The OTLP Data Connector stores the OpenTelemetry logs, metrics, traces, or profiles that collectors and SDKs send to Spice over OTLP, and serves them as a SQL table. Each dataset stores one signal: every record of that signal from every export, whatever service sent it, in a fixed schema with attributes as JSON, so a new service or attribute never changes the table.

```yaml
datasets:
  - from: otlp:logs
    name: otel_logs
    access: read_write
    time_column: timestamp
    time_format: timestamptz
    acceleration:
      enabled: true
      engine: cayenne
      mode: file
      refresh_mode: append

  - from: otlp:metrics
    name: otel_metrics
    access: read_write
    time_column: time_unix_nano
    time_format: unix_nanos
    acceleration:
      enabled: true
      engine: cayenne
      mode: file
      refresh_mode: append
      primary_key: (time_unix_nano, series_hash)

  - from: otlp:traces
    name: otel_traces
    access: read_write
    time_column: timestamp
    time_format: timestamptz
    acceleration:
      enabled: true
      engine: cayenne
      mode: file
      refresh_mode: append
```

Send to the endpoints the OpenTelemetry Collector and SDKs already use: OTLP/gRPC on the Flight port (default `127.0.0.1:50051`), and OTLP/HTTP `POST /v1/logs`, `/v1/metrics`, `/v1/traces`, and `/v1development/profiles` on the HTTP port (default `127.0.0.1:8090`). See [OpenTelemetry Data Ingestion](../../features/data-ingestion/index.md#opentelemetry-data-ingestion) for transports, limits, authentication, export outcomes, and each signal's schema.

## Configuration

### `from`

`otlp:logs`, `otlp:metrics`, `otlp:traces`, or `otlp:profiles`. Any other `otlp:` value fails the dataset's load:

```text
`from: otlp:spans` names no OpenTelemetry signal. Use `from: otlp:logs`, `otlp:metrics`, `otlp:traces` or `otlp:profiles`. See: https://spiceai.org/docs/components/data-connectors/otlp
```

Profiles use OTLP Profiles development version 1. See [Profiles](../../features/data-ingestion/index.md#profiles) for the version header and the rows a profile is stored as.

### `name`

The dataset name. This is used as the table name within Spice.

### `access`

Set `read_write`: Spice writes every received record to the dataset. A dataset that is not writable is skipped, and the runtime logs a warning once that names it. When no writable dataset stores a signal, an export of that signal fails with gRPC `UNIMPLEMENTED` (HTTP `501`):

```text
No dataset stores OpenTelemetry traces, so this export was not stored. Add a dataset with `from: otlp:traces`, `access: read_write` and Cayenne acceleration. See: https://spiceai.org/docs/components/data-connectors/otlp
```

When a dataset of the signal is configured but cannot store it, the error names the first such dataset instead: one that is not writable, with the fix, or one whose configuration fails to load, whose error Spice logs:

```text
The OpenTelemetry logs dataset 'app_logs' has no write access, so this export was not stored. Set `access: read_write` on it. See: https://spiceai.org/docs/components/data-connectors/otlp
The OpenTelemetry traces dataset 'spans' cannot load until its configuration changes, so this export was not stored. Fix the configuration error Spice logged for the dataset. See: https://spiceai.org/docs/components/data-connectors/otlp
```

### `time_column`

`timestamp` for logs, traces, and profiles, `time_unix_nano` (with `time_format: unix_nanos`) for metrics.

### `acceleration`

The connector has no source to read: the [Cayenne](../data-accelerators/cayenne/index.md) acceleration holds every stored record, so it is required, and `mode: file` keeps the records across restarts (`mode: memory` keeps them only until the runtime stops). When the `acceleration` block sets no `mode`, an `otlp` dataset uses `mode: file`, unlike other connectors, whose default is `memory`. A `mode` the block sets, `memory` included, is kept. A dataset without Cayenne acceleration fails to load:

```text
OpenTelemetry traces are stored by Cayenne. Set `acceleration.enabled: true` and `acceleration.engine: cayenne`. See: https://spiceai.org/docs/components/data-connectors/otlp
```

Use `refresh_mode: append`, or leave it unset. Any other refresh mode would replace the stored records with the connector's empty source, so a dataset that sets one fails to load:

```text
OpenTelemetry traces arrive only by export, and `acceleration.refresh_mode: full` would replace the stored traces with none. Set `acceleration.refresh_mode: append`. See: https://spiceai.org/docs/components/data-connectors/otlp
```

For the same reason, `mode: file_update`, which recreates the acceleration from its source when the dataset's columns change, fails to load; use `mode: file`. A refresh requested through `POST /v1/datasets/{name}/acceleration/refresh` with any `refresh_mode` other than `append` is refused with HTTP `400`.

An `append` refresh needs a `time_column` or a `primary_key`, and a dataset that sets neither fails to load:

```text
`acceleration.refresh_mode: append` needs `time_column` or `acceleration.primary_key`. Set `time_column: timestamp` and `time_format: timestamptz`, or leave `acceleration.refresh_mode` unset. See: https://spiceai.org/docs/components/data-connectors/otlp
```

`refresh_sql` reads the same empty source, so a dataset that sets it fails to load; list the columns to keep in [`columns`](#columns) instead.

Until every dataset of a signal has loaded, every export of that signal is refused with gRPC `UNAVAILABLE` (HTTP `503`), which exporters retry, so no dataset misses an export. That holds while a dataset loads, for example during startup, and while its load has failed for a reason a retry or a restart can clear, such as a directory it cannot write. Spice logs a warning naming the dataset, and its status names the cause.

A dataset whose configuration fails to load holds no export back, since it cannot load until its configuration changes. That covers the errors on this page and those the acceleration reports, such as a `time_column` the dataset does not have, full-text search without a primary key, or an index on a column that cannot be indexed. When an edit to a running dataset fails to load this way, the edit is not applied: the dataset keeps serving, and keeps storing the signal it stored, until its configuration is fixed. If the configuration the edit replaced is still loading, for example retrying a directory it cannot write, exports of the signal that configuration stores wait for its load as they would without the edit, so the dataset it loads misses none of them.

A metrics dataset sets `primary_key: (time_unix_nano, series_hash)`, which identifies a data point, so a retried export stores each data point once. Logs, traces, and profiles have no key: delivery is at least once, and a log record, span, or profile an exporter retries is stored again.

To delete old records, set `retention_period` with `retention_check_enabled: true`:

```yaml
    acceleration:
      enabled: true
      engine: cayenne
      mode: file
      refresh_mode: append
      retention_period: 7d
      retention_check_enabled: true
      retention_check_interval: 1h
```

### `columns`

Every column of the signal's schema by default. List `columns` to keep only some, in the order listed:

```yaml
datasets:
  - from: otlp:traces
    name: slow_spans
    access: read_write
    time_column: timestamp
    time_format: timestamptz
    columns:
      - name: timestamp
      - name: service_name
      - name: span_name
      - name: duration_ns
      - name: trace_id
    acceleration:
      enabled: true
      engine: cayenne
      mode: file
      refresh_mode: append
```

The list must keep the time column (and, for metrics, `series_hash`), and name only columns of the signal's schema. A `primary_key` or index must name columns the dataset keeps. Otherwise the dataset fails to load:

```text
`columns:` keeps only the columns it lists, so it must include 'timestamp'. See: https://spiceai.org/docs/components/data-connectors/otlp
```

```text
`columns:` keeps only the columns it lists, so 'http_method' must be one of 'timestamp', 'end_timestamp', 'duration_ns', … See: https://spiceai.org/docs/components/data-connectors/otlp
```

A dataset cannot compute embeddings, in a column's `embeddings` or in the dataset's `embeddings:` list: it stores the records exported to it as they arrive, with no column computed from them, so it fails to load:

```text
OpenTelemetry logs datasets do not support `embeddings`, set on column 'body'. Remove it. See: https://spiceai.org/docs/components/data-connectors/otlp
```

A dataset in `mode: file` keeps the columns its table was created with. When `columns:` later adds or removes a column, the table and its stored rows stay as they are, and exports keep storing in the table's columns. To store a different set of columns, give the dataset a new `name`, which starts a new table.

## Schemas

- [Logs schema](../../features/data-ingestion/index.md#logs-schema)
- [Metrics store schema](../../features/data-ingestion/index.md#metrics-store-schema)
- [Traces schema](../../features/data-ingestion/index.md#traces-schema)
- [Profiles schema](../../features/data-ingestion/index.md#profiles-schema)

Each dataset's table is registered when it loads, so it answers queries before its first export.

## Migrating from `sink`

Earlier releases stored metrics in a `sink` dataset with `params.otlp_metrics: all`. That dataset still stores metrics, unless its acceleration breaks one of the rules above for `refresh_mode`, `mode` or `primary_key`, which fail its load the same way. The runtime logs a warning naming it:

```text
Dataset 'otel_metrics' sets the deprecated `params.otlp_metrics: all`. Set `from: otlp:metrics` and remove the param; stored rows are kept. See: https://spiceai.org/docs/components/data-connectors/otlp
```

Change `from: sink:otel_metrics` to `from: otlp:metrics`, remove `params`, and keep the dataset's `name` and `acceleration`: the dataset keeps the rows it stored. A `sink` dataset stores every column whatever its `columns` lists, while an `otlp` dataset keeps only the columns it lists: remove a `columns` block that only describes columns, or list every column to keep.

The `otlp_logs` param of pre-release builds is replaced by `from: otlp:logs`, and a `sink` dataset that sets it fails to load:

```text
`params.otlp_logs` is now `from: otlp:logs`. Use `from: otlp:logs`, `otlp:metrics`, `otlp:traces` or `otlp:profiles`. See: https://spiceai.org/docs/components/data-connectors/otlp
```
