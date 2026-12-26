---
title: 'Sink Data Connector'
sidebar_label: 'Sink Data Connector'
description: 'Sink Data Connector Documentation'
pagination_prev: null
tags:
  - data-connectors
  - write
---

The Sink Data Connector defines a dataset that has no source of its own. Reading the source returns no rows, and data written to it is discarded, so the dataset's [acceleration](../../features/data-acceleration/index.md) holds all of its data. Data reaches it through writes, such as an Arrow Flight `DoPut` or SQL `INSERT INTO`.

```yaml
datasets:
  - from: sink:events
    name: events
    access: read_write
    acceleration:
      enabled: true
      engine: cayenne
      mode: file
```

To store the OpenTelemetry logs, metrics, traces, or profiles sent to Spice, use the [OTLP data connector](otlp.md) (`from: otlp:logs`, `otlp:metrics`, `otlp:traces`, or `otlp:profiles`) instead.

## Schema

A `sink` dataset has no schema until data is written to it. Spice reports the dataset ready at startup, and registers its table with the schema of the first write. A `sink` dataset whose file-mode acceleration already holds rows from an earlier run is registered at startup with the stored schema.

The first write can be an Arrow Flight `DoPut` to a dataset with `access: read_write`. Later writes, through `DoPut` or SQL `INSERT INTO`, then find the table. In v2.4.x and earlier, a `DoPut` could not be the first write to a `sink` dataset, because the dataset had no table to look its schema up from yet.

## Configuration

### `from`

`sink`, optionally followed by a name, such as `sink:otel_metrics`. A dataset with an empty `from` also uses this connector.

### `name`

The dataset name. This is used as the table name within Spice.

### `params`

| Parameter name | Description |
| -------------- | ----------- |
| `otlp_metrics` | Deprecated: use `from: otlp:metrics`. Set to `all` to store every metric received on the OTLP metrics endpoints in this dataset; the runtime logs a warning naming the dataset. Any other value fails the dataset's load. See [Migrating from `sink`](otlp.md#migrating-from-sink). |

A dataset that sets `otlp_logs`, a param of pre-release builds, fails to load with an error that names `from: otlp:logs`.

### `acceleration`

Enable acceleration for a `sink` dataset: the connector stores nothing, so without an acceleration, data written to the dataset is lost. Use `mode: file` to keep the data across restarts.

When `acceleration.refresh_mode` is not set, it is `disabled`, because there is no source to refresh from.
