---
title: 'Observability & Monitoring'
sidebar_label: 'Observability'
description: 'Monitor Spice with Prometheus metrics, OpenTelemetry, and distributed tracing.'
sidebar_position: 14
pagination_prev: null
pagination_next: null
---

Spice provides monitoring and observability through four mechanisms:

- **Prometheus-compatible metrics endpoint**: Exposes metrics in the [Prometheus exposition format](https://prometheus.io/docs/instrumenting/exposition_formats/#basic-info) for scraping by monitoring systems like [Datadog](https://www.datadoghq.com/), [New Relic](https://newrelic.com/), and [Chronosphere](https://chronosphere.io/).
- **OpenTelemetry metrics export**: Pushes metrics to an [OpenTelemetry](https://opentelemetry.io/) collector using gRPC.
- **OpenTelemetry logs export**: Sends the runtime's log to the same collector as structured OTLP log records, each logged during a query carrying that query's trace id. See [Exporting logs](../reference/spicepod/runtime#exporting-logs).
- **Distributed tracing**: Integrates with [Zipkin](https://zipkin.io/) and compatible tracing systems for request tracing.

<img width="740" alt="observability" src="https://github.com/user-attachments/assets/2468e3e7-4fb4-4a74-8b26-45eeeee90310" />

### Monitoring Integrations

- [Datadog](../monitoring/datadog)
- [Grafana & Prometheus](../monitoring/grafana)
- [New Relic](../monitoring/new-relic)
- [Zipkin](../monitoring/zipkin)

## Prometheus Metrics Endpoint

Spice exposes a Prometheus-compatible metrics endpoint that monitoring systems can scrape. The endpoint serves metrics in the [Prometheus exposition format](https://prometheus.io/docs/instrumenting/exposition_formats/), which is supported by most enterprise monitoring platforms including Datadog, New Relic, Chronosphere, Grafana Cloud, and others.

Query metrics on this endpoint — `query_duration_ms`, `query_executions`, `query_failures` — are independent of [`runtime.task_history`](../reference/task_history). Disabling task history removes the `runtime.task_history` table and plan capture. It does not remove these counters. Scrape `/metrics` (or the [OpenTelemetry exporter](#opentelemetry-metrics-exporter) and the [Datadog](../monitoring/datadog) template) to confirm query observability on a lookup path that has turned task history off. Confirm the metric names against the release you run; the two subsystems are configured separately.

### Default Configuration

The metrics endpoint is disabled by default. When `spiced` starts with `--metrics`, the endpoint address is logged at startup:

```bash
2024-11-28T19:48:10.942003Z  INFO runtime::metrics_server: Spice Runtime Metrics listening on 127.0.0.1:9090
```

### Custom Port Binding

Use the `--metrics` flag to bind to a specific address and port:

```bash
spiced --metrics 0.0.0.0:9091
```

For Docker deployments:

```Dockerfile
FROM spiceai/spiceai:latest

CMD ["--metrics", "0.0.0.0:9090"]
EXPOSE 9090
```

### Restrict Access to the Metrics Endpoint

The metrics endpoint does not check [API keys](../../api/auth/index.md). It also does not require a client certificate when [mTLS](../../api/tls/index.md#probe-and-metrics-access) is configured. Any caller that can reach the `--metrics` address can read every metric, and metric labels include dataset names and HTTP route templates. When [TLS](../../api/tls/index.md) is enabled, the endpoint is served over TLS, which encrypts the connection but does not restrict who can scrape it.

Bind the metrics endpoint to a loopback or private interface that only the metrics scraper can reach. When the scraper runs on the same host, bind to loopback:

```bash
spiced --metrics 127.0.0.1:9090
```

In containers and Kubernetes, the endpoint must listen on `0.0.0.0` inside the container for a scraper in another pod or on another host to reach it, and the Spice Helm chart starts `spiced` with `--metrics 0.0.0.0:9090`. Keep the metrics port off public load balancers and ingress, and restrict which pods can connect to it, for example with a Kubernetes [NetworkPolicy](https://kubernetes.io/docs/concepts/services-networking/network-policies/). Do not publish the metrics port to the host or the internet unless the network in front of it limits access to the scraper.

### Rate Limits on the Metrics Endpoint

The metrics endpoint answers at most 1,200 scrapes of the instance a minute, in bursts of at most 100, and responds `429 Too Many Requests`, with a `Retry-After` header, to scrapes beyond that. Cluster-wide scrapes (`/metrics?scope=cluster`), each of which fans out to the cluster's nodes, have a separate limit of 100 a minute, so neither kind of scrape uses up the other's budget. The limits are not configurable. In v2.4.4 and earlier, both kinds of scrape share one limit of 100 a minute.

When every node answers, a cluster-wide scrape returns the samples of each node once. When collecting fails, the response is HTTP `200` with only the line `# Error collecting cluster metrics: <error>`, and no samples. A node that answers with no samples, or with samples Spice cannot read, is left out of the response without that error. In v2.5.0-rc.1, the scheduler that answers the scrape also requests its own metrics as a peer, so the response holds two copies of each of its samples, such as two `scheduler_count` samples for one scheduler.

### Verifying the Endpoint

Verify the metrics endpoint is working with a GET request:

```bash
curl http://localhost:9090/metrics

# HELP runtime_flight_server_started Indicates the runtime Flight server has started.
# TYPE runtime_flight_server_started counter
runtime_flight_server_started 1
# HELP runtime_http_server_started Indicates the runtime HTTP server has started.
# TYPE runtime_http_server_started counter
runtime_http_server_started 1

# HELP dataset_load_state Status of the dataset. 0=Initializing, 1=Ready, 2=Disabled, 3=Error, 4=Refreshing, 5=ShuttingDown.
# TYPE dataset_load_state gauge
dataset_load_state{dataset="taxi_trips"} 2
dataset_load_state{dataset="taxi_trips_accelerated"} 2

# HELP dataset_active_count Number of currently loaded datasets.
# TYPE dataset_active_count gauge
dataset_active_count{engine="None"} 1
dataset_active_count{engine="cayenne"} 1
...
```

## OpenTelemetry Metrics Exporter

Spice can push metrics to an [OpenTelemetry](https://opentelemetry.io/) collector, enabling integration with platforms such as [Jaeger](https://www.jaegertracing.io/), [New Relic](https://newrelic.com/), [Honeycomb](https://www.honeycomb.io/), and other OpenTelemetry-compatible backends.

### Configuration

Configure the OpenTelemetry exporter in `spicepod.yaml` under `runtime.telemetry.otel_exporter`:

| Parameter       | Required | Default | Description                                                                                                                                                                                                 |
| --------------- | -------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `enabled`       | No       | `true`  | Whether the OpenTelemetry exporter is enabled.                                                                                                                                                              |
| `endpoint`      | Yes      | -       | The OpenTelemetry collector endpoint. Protocol (gRPC or HTTP) is inferred from the format.                                                                                                                  |
| `push_interval` | No       | `60s`   | How frequently metrics are pushed to the collector.                                                                                                                                                         |
| `metrics`       | No       | `[]`    | List of metric names to export. When empty, all metrics are exported.                                                                                                                                       |
| `headers`       | No       | `{}`    | Map of headers to send with each export request. For HTTP: sent as HTTP headers. For gRPC: sent as metadata entries (keys must be lowercase ASCII). Values support the `${secrets:...}` replacement syntax. |

### Protocol

Spice infers the OTLP protocol from the `endpoint` format:

- **gRPC** — bare host:port with no scheme (e.g. `localhost:4317`). Default port: `4317`.
- **HTTP** — includes the `http://` or `https://` scheme and ends in `/v1/metrics` (e.g. `http://localhost:4318/v1/metrics`, `https://otlp.us3.datadoghq.com/v1/metrics`). Default port: `4318`.

### Authentication

For collectors that require authentication (Datadog, Grafana Cloud, New Relic, Honeycomb, etc.), set the `headers` map. Secret values should be loaded from a [supported secret store](../components/secret-stores) using the `${secrets:...}` [replacement syntax](../components/secret-stores#using-secrets) rather than committed to source:

```yaml
runtime:
  telemetry:
    otel_exporter:
      endpoint: 'https://otlp.example.com/v1/metrics'
      headers:
        Authorization: 'Bearer ${secrets:otlp_token}'
```

:::tip gRPC metadata keys must be lowercase
When exporting over gRPC, header keys are sent as gRPC metadata and **must be lowercase ASCII** — use `authorization`, not `Authorization`. The runtime fails fast at startup if any gRPC metadata key is invalid. HTTP exports preserve the casing you provide.
:::

### Examples

#### Local gRPC collector

```yaml
runtime:
  telemetry:
    enabled: true
    otel_exporter:
      endpoint: 'localhost:4317'
      push_interval: '30s'
```

#### Local HTTP collector

```yaml
runtime:
  telemetry:
    enabled: true
    otel_exporter:
      endpoint: 'http://localhost:4318/v1/metrics'
      push_interval: '30s'
```

#### Datadog (OTLP/HTTP)

Replace `us3` with your Datadog site (`us3`, `us5`, `eu`, `ap1`, etc.) and store the API key in a secret store:

```yaml
runtime:
  telemetry:
    enabled: true
    otel_exporter:
      endpoint: 'https://otlp.us3.datadoghq.com/v1/metrics'
      push_interval: '30s'
      headers:
        DD-API-KEY: ${secrets:dd_api_key}
```

Equivalent standard OTLP environment-variable form (for cross-reference):

```bash
export OTEL_EXPORTER_OTLP_ENDPOINT="https://otlp.us3.datadoghq.com"
export OTEL_EXPORTER_OTLP_HEADERS="DD-API-KEY=${DD_API_KEY}"
```

For a complete Datadog setup including metric prefixing and custom tags via OTLP resource attributes, see the [Datadog monitoring guide](/docs/next/monitoring/datadog#opentelemetry-otlp-export).

#### Grafana Cloud (OTLP/HTTP)

Grafana Cloud's OTLP gateway expects HTTP Basic authentication. Obtain the base64-encoded `instanceID:accessPolicyToken` credential from the Grafana Cloud "OpenTelemetry" connection page and store it in a secret:

```yaml
runtime:
  telemetry:
    enabled: true
    otel_exporter:
      endpoint: 'https://otlp-gateway-us-central2.grafana.net/otlp/v1/metrics'
      push_interval: '30s'
      headers:
        Authorization: 'Basic ${secrets:grafana_cloud_auth}'
```

Equivalent standard OTLP environment-variable form (for cross-reference):

```bash
export OTEL_EXPORTER_OTLP_ENDPOINT="https://otlp-gateway-us-central2.grafana.net/otlp"
export OTEL_EXPORTER_OTLP_HEADERS="Authorization=Basic ${GRAFANA_CLOUD_AUTH}"
```

Match the region in the URL to your Grafana Cloud stack (`us-central2`, `eu-west-2`, `prod-ap-south-0`, etc.).

#### gRPC collector with auth metadata

```yaml
runtime:
  telemetry:
    enabled: true
    otel_exporter:
      endpoint: 'otel-collector.internal:4317'
      push_interval: '30s'
      headers:
        # Keys MUST be lowercase for gRPC
        api-key: ${secrets:collector_api_key}
```

## OpenTelemetry Logs Export

The same exporter can send the runtime's log as structured OTLP log records. Add `logs` to `signals`, and set [`runtime.query.log_errors`](../reference/spicepod/runtime#runtimequerylog_errors) to also log failed queries:

```yaml
runtime:
  telemetry:
    otel_exporter:
      endpoint: 'otel-collector:4317'
      signals: [metrics, logs]
  query:
    log_errors: execution # none (default) | execution | all
```

A record logged during a query carries that query's trace id, so it can be matched to its [`runtime.task_history`](../reference/task_history) row. `log_errors` also applies when logs are not exported: the records are printed to stdout either way. See [Exporting logs](../reference/spicepod/runtime#exporting-logs) for the record fields and delivery.

## Metric Naming and Custom Tags

Two runtime fields control how exported metrics are named and labeled:

- [`runtime.telemetry.metric_prefix`](/docs/next/reference/spicepod/runtime#runtimetelemetrymetric_prefix) — prepends a string to every metric name (e.g. `spiceai.query_duration_ms`). Useful for namespacing in shared backends.
- [`runtime.telemetry.properties`](/docs/next/reference/spicepod/runtime#runtimetelemetryproperties) — attaches custom key/value attributes as OpenTelemetry resource attributes, which most backends surface as dimensions or tags.

```yaml
runtime:
  telemetry:
    metric_prefix: 'spiceai.'
    properties:
      environment: prod
      region: us-west-2
      team: data-platform
```

`metric_prefix` applies to every reader: the Prometheus scrape, the cluster OTLP reader, and the `otel_exporter` push exporter. `properties` apply to every reader except the Prometheus scrape endpoint, which does not carry resource attributes. Exported OTLP metrics and logs also carry `service.name` (default `spiced`), `service.version`, and `service.instance.id` resource attributes; see [`runtime.telemetry.properties`](../reference/spicepod/runtime#runtimetelemetryproperties) for their defaults and precedence. See the [Datadog monitoring guide](/docs/next/monitoring/datadog#opentelemetry-otlp-export) for backend-specific notes (Datadog requires `dd-otel-metric-config` to map resource attributes to tags).

### Metric Filtering

To export only specific metrics, use the `metrics` parameter:

```yaml
runtime:
  telemetry:
    enabled: true
    otel_exporter:
      endpoint: 'localhost:4317'
      metrics:
        - query_duration_ms
        - query_executions
        - dataset_load_state
```

When `metrics` is empty or omitted, all available metrics are exported.

:::caution Filtering happens after `metric_prefix` is applied
The whitelist is matched against the **final** metric name, after `runtime.telemetry.metric_prefix` has been prepended. If you set `metric_prefix: 'spiceai.'`, the entries under `metrics:` must include the prefix (e.g. `spiceai.query_duration_ms`), otherwise nothing will match and no metrics will be exported.
:::

For full configuration details, see the [runtime.telemetry reference](../reference/spicepod/runtime#runtimetelemetry).

## Available Metrics

Spice exposes the following metrics. The **Dimensions** column lists labels available for filtering and aggregation; `—` indicates the metric is emitted without dimensions. Dimensions annotated _(request context)_ expand to: `protocol`, `cache_namespace_kind` (`public`, `principal`, or `system`), `client`, `runtime`, `runtime_version`, and `runtime_system`. The `client`, `runtime`, `runtime_version`, and `runtime_system` labels are emitted only when the request has a `User-Agent`. `client` is the name of a known Spice client (`spice`, `repl`, `spicepy`, `spice-rs`, `gospice`, `spice.js`, `spice-java`, or `spice-dotnet`) or `other`. Request header values, such as the client version, the `User-Agent` string, or W3C `baggage`, are not recorded as labels. A request that the runtime rejects with `401 Unauthorized` carries only `method`, `path`, `status`, and `protocol` on the `http_requests` and `http_requests_duration_ms` series, and those labels plus `outcome` on the `http_responses` and `http_responses_duration_ms` series, because its headers come from a caller that has not authenticated.

In Spice v2.5 and later, model request metrics omit `user`, `metadata`, `instructions`, and embedding `dimensions` from labels. Update dashboards that group by these fields. This applies with either [zero data retention setting](../../reference/spicepod/runtime.md#runtimezero_data_retention).

Chat completions report a named tool as `tool_choice="function"` without the tool name. The Responses API adds `responses_api="true"`. Native Messages requests add `messages_api="true"`.

The cache counters (`results_cache_*`, `search_results_cache_*`, `embeddings_cache_*`) are published at zero when the runtime starts, so a counter that has not yet fired appears in a scrape as a zero series rather than being absent — an absent series indicates a scrape or exporter problem, not an idle cache.

All three families register the **same** instrument set, so every name below appears under all three prefixes in a scrape. The stale-serving and invalidation counters — `*_cache_stale_rejections`, `*_cache_table_invalidations`, `*_cache_swr_revalidations`, `*_cache_stale_swr_count` and `*_cache_swr_background_query_count` — are only ever incremented by the SQL results cache; their `search_results_cache_*` and `embeddings_cache_*` copies are exported at zero and stay there. Read them on the `results_cache_*` prefix only.

The `drasi_*` instruments cover runtime-table forwarding and dataset forwarding with `delivery: queued`. A dataset that uses the default `delivery: acknowledged` forwards each change directly and reports none of them.

Component-specific instruments are documented with their component. The `cayenne_*` families — CDC apply, write and compaction, maintenance, storage footprint, metastore, primary-key index, and memory attribution — are listed in the [Cayenne deployment guide](../components/data-accelerators/cayenne/deployment#metrics).

| Metric                                                                                                                                                                                                                              | Type        | Dimensions                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------- | ----------------------------------------------------------------------------------------------------------- |
| `accelerated_ready_state_federated_fallback`<br/><br/>Number of times the federated table was queried due to the accelerated table loading the initial data.                                                                 | _count_     | `dataset_name`                                                                                              |
| `accelerated_zero_results_federated_fallback`<br/><br/>Number of times the federated table was queried due to the accelerated table returning zero results.                                                                  | _count_     | `dataset_name`                                                                                              |
| `ai_inferences_with_spice_count`<br/><br/>AI Inferences with Spice count.                                                                                                                                                    | _count_     | `tools_used`                                                                                                |
| `async_query_active_count`<br/><br/>Async queries this scheduler holds, by `status` (`pending`, `running`). Both series are published at `0` when the runtime starts. | _gauge_ | `status` |
| `async_query_submissions_rejected`<br/><br/>Async query submissions refused, by `reason`: `queue_full` when the caller's queue of pending queries is full, `result_budget` when the caller's stored results have reached their budget. Both series are published at `0` when the runtime starts. | _count_ | `reason` |
| `catalog_acceleration_accelerated_tables`<br/><br/>Accelerated tables in a CDC-accelerated catalog, labeled by catalog and acceleration kind (primary_key, unique_index, full). | _gauge_ | `catalog`, `kind` |
| `catalog_acceleration_tables`<br/><br/>Relations resolved by a CDC-accelerated catalog, labeled by catalog and category (accelerated, skipped, excluded, views_not_replicated). | _gauge_ | `catalog`, `category` |
| `catalog_load_errors`<br/><br/>Number of errors loading the catalog provider.                                                                                                                                                | _count_     | —                                                                                                           |
| `catalog_load_state`<br/><br/>Status of the catalog provider. 0=Initializing, 1=Ready, 2=Disabled, 3=Error, 4=Refreshing, 5=ShuttingDown.                                                                                    | _gauge_     | `catalog`                                                                                                   |
| `component_metric_registered_count`<br/><br/>Number of currently registered component metrics.                                                                                                                               | _gauge_     | —                                                                                                           |
| `dataset_acceleration_cdc_applied_commit_unix_time_ms`<br/><br/>Upstream commit timestamp, in Unix milliseconds, of the latest applied CDC change batch: the source position the acceleration has caught up to. For sources with several shards, such as DynamoDB, it tracks the slowest shard. Recorded only for changes that carry a source commit timestamp. | _gauge_ | `dataset` |
| `dataset_acceleration_cdc_decode_errors`<br/><br/>Number of CDC change events that failed to decode and were skipped so later events in the same batch could still apply. Recorded by the [Debezium connector](../../components/data-connectors/debezium/index.md#change-events-that-fail-to-decode); a skipped event also sets the dataset's status to `Error`. | _count_ | `dataset` |
| `dataset_acceleration_cdc_received_commit_unix_time_ms`<br/><br/>Upstream commit timestamp, in Unix milliseconds, of the latest CDC change received from the source, before it is applied. Compare its rate of advance with `dataset_acceleration_cdc_applied_commit_unix_time_ms` to tell a slow source or delivery from a slow apply. | _gauge_ | `dataset` |
| `dataset_acceleration_cdc_replication_lag_ms`<br/><br/>CDC replication lag in milliseconds: the current time minus the upstream commit timestamp of the latest applied change batch. The value is sampled when a timestamped change batch is applied, not when `/metrics` is scraped, so it keeps its last value while no such batch is applied: a near-zero value does not show that a stalled stream has caught up. To check that replication is advancing, compare `dataset_acceleration_cdc_applied_commit_unix_time_ms` with the current time. For sources with several shards, such as DynamoDB, it tracks the slowest shard. Recorded only for changes that carry a source commit timestamp. | _gauge_ | `dataset` |
| `dataset_acceleration_ingestion_lag_ms`<br/><br/>Lag between the current wall-clock time and the maximum time_column value after the refresh operation, in milliseconds. [Disabled by default](../reference/spicepod/runtime#runtimemetrics) | _gauge_     | `dataset`, `mode`                                                                                           |
| `dataset_acceleration_last_refresh_unix_time_ms`<br/><br/>Unix timestamp in milliseconds when the last refresh completed. [Disabled by default](../reference/spicepod/runtime#runtimemetrics)                                     | _gauge_     | `dataset`                                                                                                   |
| `dataset_acceleration_max_timestamp_after_refresh_ms`<br/><br/>Maximum value of the dataset's time_column after the refresh operation, in milliseconds. [Disabled by default](../reference/spicepod/runtime#runtimemetrics)  | _gauge_     | `dataset`, `mode`                                                                                           |
| `dataset_acceleration_max_timestamp_before_refresh_ms`<br/><br/>Maximum value of the dataset's time_column before the refresh operation, in milliseconds. [Disabled by default](../reference/spicepod/runtime#runtimemetrics) | _gauge_     | `dataset`, `mode`                                                                                           |
| `dataset_acceleration_refresh_data_fetches_skipped`<br/><br/>Number of refresh data fetches skipped due to unchanged file metadata.                                                                                          | _count_     | `dataset`, `mode`                                                                                           |
| `dataset_acceleration_refresh_duration_ms`<br/><br/>Duration in milliseconds to load a full or appended refresh data.                                                                                                        | _histogram_ | `dataset`, `mode`                                                                                           |
| `dataset_acceleration_refresh_fallbacks`<br/><br/>Number of `append` refreshes of an Iceberg source that fall back to reading by time because the table's snapshot history cannot be followed, split by `reason`: `table_replaced`, `snapshot_not_ancestor`, `table_has_no_snapshot`, or `rows_rewritten_without_primary_key`. The first refresh, datasets with computed columns, and one-off refreshes with their own `refresh_sql` also read by time but are not counted. See [Iceberg sources follow table snapshots](../data-acceleration/refresh-modes/append.md#iceberg-sources-follow-table-snapshots). | _count_ | `dataset`, `mode`, `reason` |
| `dataset_acceleration_refresh_errors`<br/><br/>Number of errors refreshing the dataset. Always split by `reason`: `object_generation_changed` (a listed object was replaced while the scan still held the previous generation — a retriable precondition failure, not corruption), `parquet_decode` (the Parquet payload itself failed to decode), `snapshot_not_found` (a `refresh_mode: snapshot` reader found no published snapshot and keeps serving the one it loaded), `snapshot_older_than_loaded` (the published snapshot is older than the loaded one, so it was not loaded), `snapshot_download_failed` (a newer published snapshot could not be loaded, so the reader keeps serving the one it loaded), or `other`. Snapshot readers report `mode="snapshot"`. | _count_ | `dataset`, `mode`, `reason` |
| `dataset_acceleration_refresh_lag_ms`<br/><br/>Difference between the maximum time_column value after and before the refresh operation, in milliseconds.                                                                     | _gauge_     | `dataset`, `mode`                                                                                           |
| `dataset_acceleration_refresh_processed_rows`<br/><br/>Number of rows a completed refresh wrote to the acceleration, recorded once per refresh. | _count_ | `dataset` |
| `dataset_acceleration_refresh_processed_bytes`<br/><br/>Arrow in-memory size, in bytes, of the data a completed refresh wrote to the acceleration, recorded once per refresh. | _count_ | `dataset` |
| `dataset_acceleration_refresh_rows_written`<br/><br/>Cumulative number of rows read from the federated source and written into the accelerated table, counted as they are read. A row the table does not keep is also counted in `dataset_acceleration_rows_superseded` once its refresh succeeds.                                                                        | _count_     | `dataset`                                                                                                   |
| `dataset_acceleration_refresh_bytes_written`<br/><br/>Cumulative number of bytes (Arrow in-memory size) read from the federated source and written into the accelerated table.                                               | _count_     | `dataset`                                                                                                   |
| `dataset_acceleration_refresh_worker_panics`<br/><br/>Number of times a refresh worker panicked while refreshing a dataset.                                                                                                  | _count_     | `dataset`                                                                                                   |
| `dataset_acceleration_replica_lag_ms`<br/><br/>On an instance that serves a dataset another instance writes, how long ago the writer published the oldest commit this instance does not serve yet. When it serves every commit it has read, the delay between the writer's commit of the newest version it serves and the moment it began serving that version, so a caught-up replica reports a value above `0`. Absent on the writer. In v2.5.0-rc.1 and earlier, a caught-up replica reports `0`. See [How current replica reads are](../data-acceleration/snapshots.md#how-current-replica-reads-are). | _gauge_ | `dataset` |
| `dataset_acceleration_rows_superseded`<br/><br/>Cumulative number of rows a refresh or statement received but the accelerated table did not keep, because another version of the same primary key was kept. Split by `reason`: `older` (a version with a later `time_column` was kept) or `arrival` (a version that arrived later was kept; in a refresh ordered by `time_column`, only between versions with the same time). A SQL statement keeps the last arrival, so its superseded rows are counted as `arrival`. Recorded by [Spice Cayenne](../../components/data-accelerators/cayenne/index.md#duplicate-primary-keys-in-one-write) for a dataset with a `primary_key`. The series start at `0` when the dataset loads, except for a `refresh_mode: changes` dataset. | _count_ | `dataset`, `reason` |
| `dataset_acceleration_size_bytes`<br/><br/>Size of the accelerated table storage in bytes.                                                                                                                                   | _gauge_     | `dataset`                                                                                                   |
| `dataset_acceleration_snapshot_bootstrap_bytes`<br/><br/>Number of bytes downloaded when bootstrapping the acceleration from a snapshot.                                                                                     | _gauge_     | `dataset`                                                                                                   |
| `dataset_acceleration_snapshot_bootstrap_checksum`<br/><br/>Checksum of the snapshot downloaded during bootstrap (emitted with `checksum` attribute).                                                                         | _gauge_     | `dataset`, `checksum`                                                                                       |
| `dataset_acceleration_snapshot_bootstrap_duration_ms`<br/><br/>Time in milliseconds taken to download the snapshot used to bootstrap acceleration.                                                                           | _count_     | `dataset`                                                                                                   |
| `dataset_acceleration_snapshot_failure_count`<br/><br/>Number of snapshots the dataset gave up creating after retries, whichever step failed. Each snapshot counts once, not once per retry. A dataset that creates snapshots reports the series from `0` when it loads.                                                                                                               | _count_     | `dataset`                                                                                                   |
| `dataset_acceleration_snapshot_skipped_count`<br/><br/>Number of snapshot creations skipped because the data did not change. | _count_ | `dataset` |
| `dataset_acceleration_snapshot_write_bytes`<br/><br/>Number of bytes written for the most recent snapshot.                                                                                                                   | _gauge_     | `dataset`                                                                                                   |
| `dataset_acceleration_snapshot_write_checksum`<br/><br/>Checksum of the most recent snapshot write (emitted with `checksum` attribute).                                                                                      | _gauge_     | `dataset`, `checksum`                                                                                       |
| `dataset_acceleration_snapshot_write_duration_ms`<br/><br/>Time in milliseconds taken to write the latest snapshot to object storage.                                                                                        | _histogram_ | `dataset`                                                                                                   |
| `dataset_acceleration_snapshot_write_timestamp`<br/><br/>Unix timestamp (seconds) when the most recent snapshot write completed.                                                                                             | _gauge_     | `dataset`                                                                                                   |
| `dataset_acceleration_write_back_pending_keys`<br/><br/>Committed keys awaiting [durable write-back](../components/data-accelerators/cayenne/#transactions). Counted from the durable pending set when a write transaction commits, when a delivery clears keys, and at startup, so it reads the backlog while a delivery attempt is still waiting on an unreachable source; resets to `0` when the dataset unloads. A persistent backlog indicates a delivery problem. | _gauge_     | `dataset`                                                                                                   |
| `dataset_active_count`<br/><br/>Number of currently loaded datasets.                                                                                                                                                         | _gauge_     | `engine`                                                                                                    |
| `dataset_append_stream_reloads_refused`<br/><br/>Number of reloads of a `spice.ai` append-stream dataset refused because staging the reload needed more memory than the query memory pool had free. The dataset keeps serving its previous data. | _count_ | `dataset` |
| `dataset_append_stream_stale_seconds`<br/><br/>Seconds since a `spice.ai` append-stream dataset last changed, while a reload of it was refused or discarded and it keeps serving its previous data. Reads `0` while the dataset is current and once a reload succeeds. Reported for each dataset with a running append stream; the series disappears when the dataset's last stream stops, so a missing series does not mean the dataset is current. | _gauge_ | `dataset` |
| `dataset_load_errors`<br/><br/>Number of errors loading the dataset.                                                                                                                                                         | _count_     | —                                                                                                           |
| `dataset_load_state`<br/><br/>Status of the dataset. 0=Initializing, 1=Ready, 2=Disabled, 3=Error, 4=Refreshing, 5=ShuttingDown.                                                                                             | _gauge_     | `dataset`                                                                                                   |
| `dataset_unavailable_time_ms`<br/><br/>Time dataset went offline in milliseconds.                                                                                                                                            | _gauge_     | `dataset`                                                                                                   |
| `drasi_dead_letter_batches`<br/><br/>Drasi change batches currently retained in the dead-letter store for redelivery, including batches recovered from disk at startup. Returns to `0` once the store drains, and stays at `0` for a component with no dead-letter store. | _gauge_     | `component`                                                                                                 |
| `drasi_forward_batches`<br/><br/>Drasi change batches by outcome. `component` is the forwarded dataset or runtime table. `outcome` is `delivered` (Drasi accepted the batch), `retried` (a delivery attempt failed with an error that can clear, and the batch is kept for redelivery), `dead_lettered` (the batch was added to the dead-letter store without a delivery attempt, or was dropped because it could not be retained), or `discarded` (the batch is never redelivered, because Drasi rejected it with an error that never clears, because a full dead-letter store dropped it as the oldest batch, or because the dead-letter store could not read it back). `transport` is `http` or `redis`. Every outcome is published at `0` when a forwarder starts. | _count_     | `component`, `transport`, `outcome`                                                                         |
| `drasi_forward_latency_ms`<br/><br/>Milliseconds from a change's source commit time (or the time it was queued, when the batch has no commit time) to Drasi's acknowledgement. Recorded only for batches Drasi accepts.              | _histogram_ | `component`, `transport`                                                                                    |
| `drasi_queue_depth`<br/><br/>Drasi change batches waiting in memory to be delivered. Returns to `0` once the queue drains.                                                                                                           | _gauge_     | `component`                                                                                                 |
| `embeddings_active_count`<br/><br/>Number of currently loaded embeddings.                                                                                                                                                    | _gauge_     | `embeddings`, `source`                                                                                      |
| `embeddings_cache_evictions`<br/><br/>Number of entries removed from the cache, split by `reason`: `size` (over `max_size`), `expired` (past `item_ttl`), or `invalidated` (a refresh or DML write dropped the entries referencing a table). | _count_ | `reason` |
| `embeddings_cache_hit_ratio`<br/><br/>Cache hit ratio (hits / total requests).                                                                                                                                               | _gauge_     | —                                                                                                           |
| `embeddings_cache_hits`<br/><br/>Cache hit count.                                                                                                                                                                            | _count_     | —                                                                                                           |
| `embeddings_cache_items_count`<br/><br/>Number of items currently in the cache.                                                                                                                                              | _gauge_     | —                                                                                                           |
| `embeddings_cache_max_size_bytes`<br/><br/>Maximum allowed size of the cache in bytes.                                                                                                                                       | _gauge_     | —                                                                                                           |
| `embeddings_cache_misses`<br/><br/>Cache miss count.                                                                                                                                                                         | _count_     | —                                                                                                           |
| `embeddings_cache_requests`<br/><br/>Number of requests to get a key from the cache.                                                                                                                                         | _count_     | —                                                                                                           |
| `embeddings_cache_size_bytes`<br/><br/>Size of the cache in bytes.                                                                                                                                                           | _gauge_     | —                                                                                                           |
| `embeddings_cache_stale_rejections`<br/><br/>Exported for this cache but never incremented — only the SQL results cache records stale rejections. Stays at the published zero (one series per `reason`); read `results_cache_stale_rejections` instead. | _count_ | `reason` |
| `embeddings_cache_stale_swr_count`<br/><br/>Exported for this cache but never incremented — only the SQL results cache skips in-flight stale-while-revalidate refreshes. Stays at the published zero; read `results_cache_stale_swr_count` instead. | _count_ | — |
| `embeddings_cache_swr_background_query_count`<br/><br/>Exported for this cache but never incremented — only the SQL results cache triggers stale-while-revalidate background queries. Stays at the published zero; read `results_cache_swr_background_query_count` instead. | _count_ | — |
| `embeddings_cache_swr_revalidations`<br/><br/>Exported for this cache but never incremented — only the SQL results cache runs background stale-while-revalidate revalidations. Stays at the published zero (one series per `outcome`); read `results_cache_swr_revalidations` instead. | _count_ | `outcome` |
| `embeddings_cache_table_invalidations`<br/><br/>Exported for this cache but never incremented — only the SQL results cache applies table invalidations. Stays at the published zero (one series per `mode`); read `results_cache_table_invalidations` instead. | _count_ | `mode` |
| `embeddings_failures`<br/><br/>Number of embedding failures.                                                                                                                                                                 | _count_     | `model`, `encoding_format`                                                                                  |
| `embeddings_internal_request_duration_ms`<br/><br/>The duration of running an embedding(s) internally.                                                                                                                       | _histogram_ | `model`, `encoding_format`                                                                                  |
| `embeddings_load_errors`<br/><br/>Number of errors loading the embedding.                                                                                                                                                    | _count_     | —                                                                                                           |
| `embeddings_load_state`<br/><br/>Status of the embedding. 0=Initializing, 1=Ready, 2=Disabled, 3=Error, 4=Refreshing, 5=ShuttingDown.                                                                                        | _gauge_     | `model`                                                                                                     |
| `embeddings_requests`<br/><br/>Number of embedding requests.                                                                                                                                                                 | _count_     | `model`, `encoding_format`                                                                                  |
| `executor_assigned_partitions_count`<br/><br/>Number of acceleration partitions currently assigned to this executor in distributed query mode.                                                                                | _gauge_     | `node_id`, `dataset`                                                                                        |
| `executor_memory_available_bytes`<br/><br/>Memory available to the executor, in bytes, as the executor last reported it (distributed query). | _gauge_ | `node_id` |
| `executor_scheduler_active_connections`<br/><br/>Active control-stream connections from the executor to each scheduler (0 or 1 per scheduler).                                                                                | _gauge_     | `node_id`, `scheduler`                                                                                      |
| `executor_scheduler_connection_retries`<br/><br/>Reconnections initiated by the executor to a scheduler.                                                                                                                      | _count_     | `node_id`, `scheduler`                                                                                      |
| `executor_shuffle_read_local_bytes`<br/><br/>Bytes in shuffle partitions read from the same executor's files, as recorded in each partition's statistics (distributed query). Only successful reads of shuffle files and fetches from executors are counted; partitions read from memory or from object storage (`runtime.params.shuffle_location`) are not. | _count_ | `node_id` |
| `executor_shuffle_read_local_count`<br/><br/>Number of shuffle reads served from the same executor's files (distributed query). | _count_ | `node_id` |
| `executor_shuffle_read_local_duration_ms`<br/><br/>Duration in milliseconds of shuffle reads from the same executor's files (distributed query). | _histogram_ | `node_id` |
| `executor_shuffle_read_local_rows`<br/><br/>Rows in shuffle partitions read from the same executor's files, as recorded in each partition's statistics (distributed query). Only successful reads of shuffle files and fetches from executors are counted; partitions read from memory or from object storage (`runtime.params.shuffle_location`) are not. | _count_ | `node_id` |
| `executor_shuffle_read_remote_bytes`<br/><br/>Bytes in shuffle partitions fetched from other executors, as recorded in each partition's statistics (distributed query). Only successful reads of shuffle files and fetches from executors are counted; partitions read from memory or from object storage (`runtime.params.shuffle_location`) are not. | _count_ | `node_id` |
| `executor_shuffle_read_remote_count`<br/><br/>Number of shuffle reads fetched from other executors (distributed query). | _count_ | `node_id` |
| `executor_shuffle_read_remote_duration_ms`<br/><br/>Duration in milliseconds of shuffle reads fetched from other executors (distributed query). | _histogram_ | `node_id` |
| `executor_shuffle_read_remote_rows`<br/><br/>Rows in shuffle partitions fetched from other executors, as recorded in each partition's statistics (distributed query). Only successful reads of shuffle files and fetches from executors are counted; partitions read from memory or from object storage (`runtime.params.shuffle_location`) are not. | _count_ | `node_id` |
| `executor_shuffle_write_bytes`<br/><br/>Bytes the executor wrote to shuffle files (distributed query). The pinned Ballista engine does not track shuffle bytes yet, so this counter currently stays at `0`. | _count_ | `node_id` |
| `executor_shuffle_write_duration_ms`<br/><br/>Shuffle write time in milliseconds for each completed task on the executor (distributed query). | _histogram_ | `node_id` |
| `executor_shuffle_write_rows`<br/><br/>Rows reported by each completed task (distributed query). The value sums the `output_rows` of every operator in the task's plan, not only the shuffle writer, so it overstates the rows written to shuffle files. | _count_ | `node_id` |
| `executor_task_duration_ms`<br/><br/>Duration in milliseconds of tasks that completed on the executor (distributed query). | _histogram_ | `node_id` |
| `executor_task_failures`<br/><br/>Number of tasks that failed on the executor (distributed query). | _count_ | `node_id`, `error_type` |
| `executor_task_slots`<br/><br/>Maximum number of tasks the executor runs at once, recorded when the executor starts (distributed query). | _gauge_ | `node_id` |
| `executor_tasks_active`<br/><br/>Number of tasks currently running on the executor (distributed query). | _gauge_ | `node_id` |
| `executor_tasks_total`<br/><br/>Number of tasks the executor finished, by `status` (`completed`, `failed`) (distributed query). | _count_ | `node_id`, `status` |
| `flatten_json_errors_total`<br/><br/>Number of parse failures and cap hits in `flatten_json`, by `kind` (`parse`, `depth_exceeded`, `row_cap_hit`, `output_cap_hit`, `input_too_large`, `batch_cap_hit`). | _count_ | `kind` |
| `flatten_json_invocations_total`<br/><br/>Number of JSON documents passed to `flatten_json`, counted before size and parse checks. | _count_ | — |
| `flatten_json_properties_errors_total`<br/><br/>Number of parse failures, `$ref` cycles, and cap hits in `flatten_json_properties`, by `kind` (`parse`, `depth_exceeded`, `row_cap_hit`, `output_cap_hit`, `cycle`, `input_too_large`, `batch_cap_hit`, `work_cap_hit`). | _count_ | `kind` |
| `flatten_json_properties_invocations_total`<br/><br/>Number of JSON documents passed to `flatten_json_properties`, counted before size and parse checks. | _count_ | `dialect` (`json-schema`, `openapi`) |
| `flatten_json_properties_rows_emitted_total`<br/><br/>Number of rows `flatten_json_properties` emitted. | _count_ | — |
| `flatten_json_rows_emitted_total`<br/><br/>Number of rows `flatten_json` emitted. | _count_ | — |
| `flight_do_exchange_data_updates_sent`<br/><br/>Number of data updates sent via DoExchange.                                                                                                                                  | _count_     | —                                                                                                           |
| `flight_do_put_bytes_written`<br/><br/>Cumulative number of bytes (Arrow in-memory size) received and written via Flight DoPut.                                                                                              | _count_     | `dataset`                                                                                                   |
| `flight_do_put_rows_written`<br/><br/>Cumulative number of rows received and written via Flight DoPut.                                                                                                                       | _count_     | `dataset`                                                                                                   |
| `flight_request_duration_ms`<br/><br/>Measures the duration of Flight requests in milliseconds.                                                                                                                              | _histogram_ | `method`, `command`, _(request context)_                                                                    |
| `flight_requests`<br/><br/>Total number of Flight requests.                                                                                                                                                                  | _count_     | `method`, `command`, _(request context)_                                                                    |
| `http_requests`<br/><br/>Number of HTTP requests, counted when the response head is produced. A streaming response that fails after its head was sent is still counted here with the `200` status it started with — use `http_responses` to see the outcome.            | _count_     | `method`, `path`, `status`, _(request context)_                                                             |
| `http_requests_duration_ms`<br/><br/>Measures the duration of HTTP requests in milliseconds, up to the response head. For streaming responses (such as the default `/v1/sql` JSON format) the body continues after this is recorded — use `http_responses_duration_ms` for end-to-end duration. | _histogram_ | `method`, `path`, `status`, _(request context)_                                                             |
| `http_requests_total`<br/><br/>Deprecated: use `http_requests`. Number of HTTP requests, recorded with the same labels at the same point as `http_requests`. | _count_ | `method`, `path`, `status`, _(request context)_ |
| `http_responses`<br/><br/>Number of HTTP responses, counted once the response body terminates. The `outcome` label reports how it terminated, so a streaming response that fails after its `200` head is not counted as a success.                                            | _count_     | `method`, `path`, `status`, `outcome` (one of `complete`, `error`, `incomplete`), _(request context)_        |
| `http_responses_duration_ms`<br/><br/>End-to-end HTTP response duration in milliseconds, from the request arriving to the response body terminating. Unlike `http_requests_duration_ms`, this includes the time spent streaming the body.                                | _histogram_ | `method`, `path`, `status`, `outcome` (one of `complete`, `error`, `incomplete`), _(request context)_        |
| `json_tree_errors_total`<br/><br/>Number of parse failures and cap hits in `json_tree`, by `kind` (`parse`, `depth_exceeded`, `input_too_large`, `row_cap_hit`, `output_cap_hit`, `batch_cap_hit`). | _count_ | `kind` |
| `json_tree_invocations_total`<br/><br/>Number of JSON documents passed to `json_tree`, counted before size and parse checks. | _count_ | — |
| `json_tree_rows_emitted_total`<br/><br/>Number of rows `json_tree` emitted. | _count_ | — |
| `llm_failures`<br/><br/>Number of LLM failures.                                                                                                                                                                              | _count_     | `model`, `stream`, `request_level_tools`, `tool_choice`, `responses_api`, `messages_api`                     |
| `llm_internal_request_duration_ms`<br/><br/>The duration of running an LLM request internally.                                                                                                                               | _histogram_ | `model`, `stream`, `request_level_tools`, `tool_choice`, `responses_api`, `messages_api`                     |
| `llm_load_state`<br/><br/>Status of the LLM model. 0=Initializing, 1=Ready, 2=Disabled, 3=Error, 4=Refreshing, 5=ShuttingDown.                                                                                               | _gauge_     | `model`                                                                                                     |
| `llm_requests`<br/><br/>Number of LLM requests.                                                                                                                                                                              | _count_     | `model`, `stream`, `request_level_tools`, `tool_choice`, `responses_api`, `messages_api`                     |
| `model_active_count`<br/><br/>Number of currently loaded models.                                                                                                                                                             | _gauge_     | `model`, `source`                                                                                           |
| `model_load_duration_ms`<br/><br/>Duration in milliseconds to load the model.                                                                                                                                                | _histogram_ | —                                                                                                           |
| `model_load_errors`<br/><br/>Number of errors loading the model.                                                                                                                                                             | _count_     | —                                                                                                           |
| `model_load_state`<br/><br/>Status of the model. 0=Initializing, 1=Ready, 2=Disabled, 3=Error, 4=Refreshing, 5=ShuttingDown.                                                                                                 | _gauge_     | `model`                                                                                                     |
| `model_route_first_token_duration_ms`<br/><br/>Time from a routed request to the first token of the target that answered it. For an embeddings route, the time to the answer. See [Model Routing](../large-language-models/model-routing.md#monitor-a-route). | _histogram_ | `model`, `target` |
| `model_route_requests`<br/><br/>Number of requests a route sent to each target, by outcome: `ok`, `error`, `timeout`, `rate_limited`, or `skipped`. See [Model Routing](../large-language-models/model-routing.md#monitor-a-route). | _count_ | `model`, `target`, `outcome` |
| `node_status`<br/><br/>Status of the cluster node: `0` Unknown, `1` Healthy, `2` Unhealthy, `3` Draining. | _gauge_ | `node_id`, `role` |
| `node_task_failures`<br/><br/>Number of failed tasks, from the executor's or the scheduler's view (distributed query). | _count_ | `node_id`, `role` (`executor`, `scheduler`), `error_type` |
| `node_task_retries`<br/><br/>Number of task retries the scheduler made (distributed query). | _count_ | `node_id`, `role` |
| `node_tasks_active`<br/><br/>Number of tasks in flight on the node (distributed query). On an executor, these are running tasks. On the scheduler, these are tasks assigned to an executor that have not yet completed or failed. | _gauge_ | `node_id`, `role` (`executor`, `scheduler`) |
| `node_tasks_total`<br/><br/>Number of finished tasks, by `status` (`completed`, `failed`), from the executor's or the scheduler's view (distributed query). | _count_ | `node_id`, `role` (`executor`, `scheduler`), `status` |
| `otlp_log_records_written`<br/><br/>Cumulative number of OpenTelemetry log records written to each logs dataset. Its rate is the log ingest throughput. | _count_ | `dataset` |
| `otlp_spans_written`<br/><br/>Cumulative number of OpenTelemetry spans written to each traces dataset. Its rate is the trace ingest throughput. | _count_ | `dataset` |
| `otlp_staging_batches_in_flight`<br/><br/>Batches of a staged OpenTelemetry dataset that are staging, or sent to the dataset's writer and not yet answered, across its lanes (at most 8). A dataset is staged when it is a logs or traces dataset accelerated by a Cayenne file table with no primary key and no partitioning, in an object-native state location that other instances can read, with `runtime.params.cayenne_vnext: enabled`. Not in v2.5.0-rc.1 and earlier. | _gauge_ | `dataset`, `signal` |
| `otlp_staging_lanes_active`<br/><br/>Lanes of a staged OpenTelemetry dataset that hold a batch staging, or sent and not yet answered (at most 8). Lanes past the first open only under load, so this shows how much of the dataset's staging a steady load uses. A dataset is staged when it is a logs or traces dataset accelerated by a Cayenne file table with no primary key and no partitioning, in an object-native state location that other instances can read, with `runtime.params.cayenne_vnext: enabled`. Not in v2.5.0-rc.1 and earlier. | _gauge_ | `dataset`, `signal` |
| `otlp_staging_queue_bytes`<br/><br/>In-memory bytes of the OpenTelemetry exports waiting for a lane of a staged dataset. A stager keeps at most 2048 exports, waiting or in a batch; a further export waits to be admitted and is not counted here, so this gauge stops growing at that bound while exporters keep waiting. Counted per instance. A dataset is staged when it is a logs or traces dataset accelerated by a Cayenne file table with no primary key and no partitioning, in an object-native state location that other instances can read, with `runtime.params.cayenne_vnext: enabled`. Not in v2.5.0-rc.1 and earlier. | _gauge_ | `dataset`, `signal` |
| `otlp_staging_queue_exports`<br/><br/>OpenTelemetry exports waiting for a lane of a staged dataset. A stager keeps at most 2048 exports, waiting or in a batch; a further export waits to be admitted and is not counted here, so this gauge stops growing at that bound while exporters keep waiting. Counted per instance. A queue that grows while `otlp_staging_batches_in_flight` stays at 8 shows that staging and commits bound the dataset's ingest. A dataset is staged when it is a logs or traces dataset accelerated by a Cayenne file table with no primary key and no partitioning, in an object-native state location that other instances can read, with `runtime.params.cayenne_vnext: enabled`. Not in v2.5.0-rc.1 and earlier. | _gauge_ | `dataset`, `signal` |
| `otlp_staging_queue_rows`<br/><br/>Records in the OpenTelemetry exports waiting for a lane of a staged dataset. A stager keeps at most 2048 exports, waiting or in a batch; a further export waits to be admitted and is not counted here, so this gauge stops growing at that bound while exporters keep waiting. Counted per instance. A dataset is staged when it is a logs or traces dataset accelerated by a Cayenne file table with no primary key and no partitioning, in an object-native state location that other instances can read, with `runtime.params.cayenne_vnext: enabled`. Not in v2.5.0-rc.1 and earlier. | _gauge_ | `dataset`, `signal` |
| `process_resident_anon_bytes`<br/><br/>Anonymous resident bytes of the `spiced` process: heap and stacks, which the kernel cannot reclaim. Emitted with `process_resident_memory_bytes`. | _gauge_     | —                                                                                                           |
| `process_resident_file_bytes`<br/><br/>File-backed resident bytes of the `spiced` process: mapped files and page cache the kernel evicts on demand. Emitted with `process_resident_memory_bytes`. | _gauge_     | —                                                                                                           |
| `process_resident_memory_bytes`<br/><br/>Total resident set size (RSS) of the `spiced` process, in bytes. Includes `process_resident_file_bytes`, so compare budgets and pool gauges against `process_resident_anon_bytes`. Sampled every 2 seconds. | _gauge_     | —                                                                                                           |
| `query_active_count`<br/><br/>Up-down counter of top-level queries in flight. There is no separate query-queue metric. A wait for [`runtime.query.max_concurrent_queries`](../reference/spicepod/runtime#runtimequerymax_concurrent_queries) counts toward both `query_duration_ms` and `query_execution_duration_ms`, so their difference does not measure it. A query that is cancelled while it waits records neither. Sustained waits usually show up as this gauge holding near the limit while the running queries are short, but the gauge counts a query only once its result stream is built, after planning, so it is an indirect signal. | _gauge_ | `protocol` (one of `http`, `flight`, `flightsql`, `internal`)                                               |
| `query_duration_ms`<br/><br/>The total amount of time spent planning and executing queries in milliseconds.                                                                                                                  | _histogram_ | `tags`, `datasets`, _(request context)_                                                                     |
| `query_execution_duration_ms`<br/><br/>The total amount of time spent only executing queries (0 for cached queries).                                                                                                         | _histogram_ | `tags`, `datasets`, _(request context)_                                                                     |
| `query_executions`<br/><br/>Number of query executions.                                                                                                                                                                      | _count_     | `tags`, `datasets`, _(request context)_                                                                     |
| `query_executor_count`<br/><br/>Number of executors selected per query during partition-aware planning (distributed query).                                                                                                   | _histogram_ | `node_id`                                                                                                   |
| `query_failures`<br/><br/>Number of query failures. `err_code` is `SyntaxError`, `QueryPlanningError`, `QueryExecutionError`, `ResourcesExhausted`, or `InternalError`. The counter does not include the SQL or the error text. See [Query execution errors](../../troubleshooting/index.md#query-execution-errors).                                                                                                                                                                          | _count_     | `tags`, `datasets`, `err_code`, _(request context)_                                                         |
| `query_memory_pool_used_bytes`<br/><br/>Live bytes reserved in the query memory pool (`runtime.query.memory_limit`), excluding the in-memory CDC tier's mirror account. Sampled every 2 seconds, and only emitted when [Spice Cayenne](../components/data-accelerators/cayenne) acceleration is configured.                                                     | _gauge_     | —                                                                                                           |
| `query_planning_failures`<br/><br/>Queries that failed during partition-aware planning before execution. Indicates missing partitions or unavailable executors.                                                               | _count_     | `node_id`, `error_type` (`missing_partitions`, `no_executors`)                                              |
| `query_processed_bytes`<br/><br/>Number of bytes processed by the runtime.                                                                                                                                                   | _count_     | _(request context)_                                                                                         |
| `query_produced_spills`<br/><br/>Number of spills produced by the query.                                                                                                                                                     | _count_     | _(request context)_                                                                                         |
| `query_returned_bytes`<br/><br/>Number of bytes returned to query clients.                                                                                                                                                   | _count_     | _(request context)_                                                                                         |
| `query_returned_rows`<br/><br/>Number of rows returned to query clients.                                                                                                                                                     | _histogram_ | _(request context)_                                                                                         |
| `query_spilled_bytes`<br/><br/>Number of spilled bytes produced by the query.                                                                                                                                                | _count_     | _(request context)_                                                                                         |
| `query_spilled_rows`<br/><br/>Number of spilled rows produced by the query.                                                                                                                                                  | _count_     | _(request context)_                                                                                         |
| `rerankers_active_count`<br/><br/>Number of currently loaded rerankers. | _gauge_ | `reranker` |
| `rerankers_load_errors`<br/><br/>Number of errors loading a reranker. | _count_ | — |
| `rerankers_load_state`<br/><br/>Status of the reranker. 0=Initializing, 1=Ready, 2=Disabled, 3=Error, 4=Refreshing, 5=ShuttingDown. | _gauge_ | `model` |
| `results_cache_evictions`<br/><br/>Number of entries removed from the cache, split by `reason`: `size` (over `max_size`), `expired` (past `item_ttl`), or `invalidated` (a client write, dataset reload, or unload dropped the entries that read a table; refreshes do not). | _count_ | `reason` |
| `results_cache_hit_ratio`<br/><br/>Cache hit ratio (hits / total requests).                                                                                                                                                  | _gauge_     | —                                                                                                           |
| `results_cache_hits`<br/><br/>Cache hit count.                                                                                                                                                                               | _count_     | —                                                                                                           |
| `results_cache_items_count`<br/><br/>Number of items currently in the cache.                                                                                                                                                 | _gauge_     | —                                                                                                           |
| `results_cache_max_size_bytes`<br/><br/>Maximum allowed size of the cache in bytes.                                                                                                                                          | _gauge_     | —                                                                                                           |
| `results_cache_misses`<br/><br/>Cache miss count.                                                                                                                                                                            | _count_     | —                                                                                                           |
| `results_cache_requests`<br/><br/>Number of requests to get a key from the cache.                                                                                                                                            | _count_     | —                                                                                                           |
| `results_cache_size_bytes`<br/><br/>Size of the cache in bytes.                                                                                                                                                              | _gauge_     | —                                                                                                           |
| `results_cache_stale_rejections`<br/><br/>Number of lookups that found an entry but refused to serve it because a client write, dataset reload, or unload changed a table it read after its query started. Reported with `reason` `write_during_read`. These are also counted as misses. | _count_ | `reason` |
| `results_cache_stale_swr_count`<br/><br/>Number of stale-while-revalidate background refreshes skipped because a revalidation of the same entry is in flight or the concurrent revalidation limit is reached.                                                                               | _count_     | —                                                                                                           |
| `results_cache_swr_background_query_count`<br/><br/>Number of background queries triggered for stale-while-revalidate cache refreshes.                                                                                       | _count_     | —                                                                                                           |
| `results_cache_swr_revalidations`<br/><br/>Number of completed background stale-while-revalidate revalidations, split by `outcome` (`stored`, `query_failed`, `collect_failed`, `invalidated_mid_flight`, `transient_errors`, `unboundable`, `encode_failed`, `put_failed`, `timed_out`). Any outcome other than `stored` leaves the previous entry in place to be served stale until it expires. | _count_ | `outcome` |
| `results_cache_table_invalidations`<br/><br/>Number of table invalidations applied to the cache by client writes, dataset reload, and unload, always with `mode` `evict`. Refreshes, CDC, and retention do not increment it. Counts invalidations, not the entries each one affected. | _count_ | `mode` |
| `runtime_flight_server_started`<br/><br/>Indicates the runtime Flight server has started.                                                                                                                                    | _count_     | —                                                                                                           |
| `runtime_http_server_started`<br/><br/>Indicates the runtime HTTP server has started.                                                                                                                                        | _count_     | —                                                                                                           |
| `runtime_tls_reload_total`<br/><br/>Number of TLS certificate hot-reload attempts.                                                                                                                                           | _count_     | `scope` (`public`, `cluster`), `result` (`ok`, `io_error`, `parse_error`, `key_mismatch`)                                   |
| `scheduler_active_executors_count`<br/><br/>Number of executors currently connected to the scheduler node.                                                                                                                   | _gauge_     | `node_id`                                                                                                   |
| `scheduler_count`<br/><br/>Number of schedulers in the cluster's scheduler registry, as this scheduler sees it (distributed query). | _gauge_ | `node_id` |
| `scheduler_executor_active_connections`<br/><br/>Active control-stream connections from the scheduler to each executor (0 or 1 per executor).                                                                                 | _gauge_     | `node_id`, `executor`                                                                                       |
| `scheduler_executor_assignments`<br/><br/>Number of task-to-executor assignments the scheduler made (distributed query). | _count_ | `node_id` |
| `scheduler_executor_connection_retries`<br/><br/>Reconnections observed by the scheduler for an executor.                                                                                                                     | _count_     | `node_id`, `executor`                                                                                       |
| `scheduler_job_queue_depth`<br/><br/>Number of jobs waiting in the scheduler queue (distributed query). | _gauge_ | `node_id` |
| `scheduler_partition_assignments`<br/><br/>Acceleration-partition assignment operations executed by the scheduler.                                                                                                            | _count_     | `node_id`, `executor`, `status` (`committed`, `failed`)                                                     |
| `scheduler_partition_discovery_duration_ms`<br/><br/>Duration of acceleration-partition discovery against the upstream source.                                                                                                | _histogram_ | `node_id`, `dataset`                                                                                        |
| `scheduler_partition_state_operations`<br/><br/>Partition status update operations on the scheduler.                                                                                                                          | _count_     | `node_id`, `status` (`added`, `removed`, `reassigned`)                                                      |
| `scheduler_partitioned_write_forwards`<br/><br/>Partitioned writes forwarded by the scheduler to executors.                                                                                                                   | _count_     | `node_id`, `executor`, `status` (`completed`, `failed`)                                                     |
| `scheduler_partitions_count`<br/><br/>Number of acceleration partitions known to the scheduler, broken down by assignment status.                                                                                             | _gauge_     | `node_id`, `dataset`, `status` (`assigned`, `unassigned`)                                                   |
| `scheduler_planning_duration_ms`<br/><br/>Time in milliseconds the scheduler spent planning a query (distributed query). | _histogram_ | `node_id` |
| `scheduler_result_fetch_bytes`<br/><br/>Bytes the scheduler fetched from executors when collecting a query's final results (distributed query). | _count_ | `node_id` |
| `scheduler_result_fetch_count`<br/><br/>Number of result fetches the scheduler made from executors (distributed query). | _count_ | `node_id` |
| `scheduler_result_fetch_duration_ms`<br/><br/>Time in milliseconds each result fetch from an executor took (distributed query). | _histogram_ | `node_id` |
| `scheduler_result_fetch_rows`<br/><br/>Rows the scheduler fetched from executors when collecting a query's final results (distributed query). | _count_ | `node_id` |
| `scheduler_stage_duration_ms`<br/><br/>Duration in milliseconds of query stages that completed (distributed query). | _histogram_ | `node_id` |
| `scheduler_stage_failures`<br/><br/>Number of query stages that failed (distributed query). | _count_ | `node_id`, `error_type` |
| `scheduler_stage_retries`<br/><br/>Number of query stage retries (distributed query). | _count_ | `node_id` |
| `scheduler_stages_total`<br/><br/>Number of finished query stages, by `status` (`completed`, `failed`) (distributed query). | _count_ | `node_id`, `status` |
| `scheduler_task_queue_depth`<br/><br/>Number of tasks waiting to be scheduled (distributed query). | _gauge_ | `node_id` |
| `scheduler_task_scheduling_latency_ms`<br/><br/>Time in milliseconds the scheduler took to schedule a task (distributed query). | _histogram_ | `node_id` |
| `scheduler_tasks_per_stage`<br/><br/>Number of tasks in a query stage, recorded when the stage starts (distributed query). Each completed stage also records a `0`, so the lowest bucket counts completed stages as well as stages with no tasks. | _histogram_ | `node_id` |
| `schema_evolution_detected`<br/><br/>Schema changes detected between an incoming source schema and the accelerated or stored schema. | _count_ | `dataset`, `kind`, `action` |
| `schema_evolution_applied`<br/><br/>Schema changes applied to the acceleration or to the cached source schema. | _count_ | `dataset`, `kind`, `action` |
| `schema_evolution_failed`<br/><br/>Schema changes that were not applied because they are incompatible, blocked by the dataset's `on_schema_change` policy, or require a restart. | _count_ | `dataset`, `kind`, `action` |
| `schema_interner_rows`<br/><br/>Number of distinct Arrow schemas currently shared across cache entries. Populated by both the SQL results cache and the search results cache, so its bytes cannot be attributed to `results_cache_size_bytes` alone — read it against `search_results_cache_size_bytes` too. Shared schemas are not charged to any entry, so they appear in neither.                        | _gauge_     | —                                                                                                           |
| `schema_interner_value_bytes`<br/><br/>Total size of the shared Arrow schemas, counted once per distinct schema rather than once per cache entry holding it.                                                                  | _gauge_     | —                                                                                                           |
| `schema_interner_overhead_bytes`<br/><br/>The schema pool's own bookkeeping: its hash-map slots and bucket vectors.                                                                                                           | _gauge_     | —                                                                                                           |
| `schema_interner_collapsed`<br/><br/>Number of Arrow schemas collapsed onto an allocation the pool already held — the direct evidence that sharing is removing duplicates.                                                    | _count_     | —                                                                                                           |
| `schema_interner_already_shared`<br/><br/>Interns whose caller already held the shared schema allocation. Counted apart from `schema_interner_collapsed` because no duplicate was removed.                                    | _count_     | —                                                                                                           |
| `schema_interner_misses`<br/><br/>Interns that adopted an Arrow schema the pool had not seen. Rising misses mean schemas are arriving distinct and nothing is being shared only when `schema_interner_collapsed` **and** `schema_interner_already_shared` are both flat — a pool whose shapes settled long ago shares steadily through `already_shared` with `collapsed` flat.                                        | _count_     | —                                                                                                           |
| `search_results_cache_evictions`<br/><br/>Number of entries removed from the cache, split by `reason`: `size` (over `max_size`), `expired` (past `item_ttl`), or `invalidated` (a refresh or DML write dropped the entries referencing a table). | _count_ | `reason` |
| `search_results_cache_hit_ratio`<br/><br/>Cache hit ratio (hits / total requests).                                                                                                                                           | _gauge_     | —                                                                                                           |
| `search_results_cache_hits`<br/><br/>Search cache hit count. A search sent with `Cache-Control: no-cache` does not read the cache and is not counted here or in `search_results_cache_requests`; in v2.4.x and v2.5.0-rc.1, it still looks up the cache, so it is counted as a request, and as a hit when a usable entry exists.                                                                                                                                                                 | _count_     | —                                                                                                           |
| `search_results_cache_items_count`<br/><br/>Number of items currently in the search cache.                                                                                                                                   | _gauge_     | —                                                                                                           |
| `search_results_cache_max_size_bytes`<br/><br/>Maximum allowed size of the search cache in bytes.                                                                                                                            | _gauge_     | —                                                                                                           |
| `search_results_cache_misses`<br/><br/>Cache miss count.                                                                                                                                                                     | _count_     | —                                                                                                           |
| `search_results_cache_requests`<br/><br/>Number of requests to get a key from the search cache.                                                                                                                              | _count_     | —                                                                                                           |
| `search_results_cache_size_bytes`<br/><br/>Size of the search cache in bytes.                                                                                                                                                | _gauge_     | —                                                                                                           |
| `search_results_cache_stale_rejections`<br/><br/>Exported for this cache but never incremented — only the SQL results cache records stale rejections. Stays at the published zero (one series per `reason`); read `results_cache_stale_rejections` instead. | _count_ | `reason` |
| `search_results_cache_stale_swr_count`<br/><br/>Exported for this cache but never incremented — only the SQL results cache skips in-flight stale-while-revalidate refreshes. Stays at the published zero; read `results_cache_stale_swr_count` instead. | _count_ | — |
| `search_results_cache_swr_background_query_count`<br/><br/>Exported for this cache but never incremented — only the SQL results cache triggers stale-while-revalidate background queries. Stays at the published zero; read `results_cache_swr_background_query_count` instead. | _count_ | — |
| `search_results_cache_swr_revalidations`<br/><br/>Exported for this cache but never incremented — only the SQL results cache runs background stale-while-revalidate revalidations. Stays at the published zero (one series per `outcome`); read `results_cache_swr_revalidations` instead. | _count_ | `outcome` |
| `search_results_cache_table_invalidations`<br/><br/>Exported for this cache but never incremented — only the SQL results cache applies table invalidations. Stays at the published zero (one series per `mode`); read `results_cache_table_invalidations` instead. | _count_ | `mode` |
| `secrets_store_load_duration_ms`<br/><br/>Duration in milliseconds to load the secret stores.                                                                                                                                | _histogram_ | —                                                                                                           |
| `spiced_cpu_budget_cores`<br/><br/>CPU cores the runtime sizes itself for, in whole cores. See [`runtime.cpu`](../reference/spicepod/runtime#runtimecpu).                                                                      | _gauge_     | `source` (`configured`, `cgroup_quota`, `request_burst`, `all_cores`, `affinity`, `fallback`)                                              |
| `spiced_cpu_budget_millicores`<br/><br/>CPU millicores the runtime sizes itself for — the same entitlement, exact.                                                                                                            | _gauge_     | `source` (`configured`, `cgroup_quota`, `request_burst`, `all_cores`, `affinity`, `fallback`)                                              |
| `spiced_cpu_limit_millicores`<br/><br/>CPU limit read from the cgroup CPU quota (Kubernetes `limits.cpu`). Not emitted when the cgroup expresses no limit, so it is never confused with a real zero.                           | _gauge_     | —                                                                                                           |
| `spiced_cpu_request_millicores`<br/><br/>The pod's own CPU request (Kubernetes `requests.cpu`), in millicores. Sizing derives from it only when nothing outranks it — no CPU limit, and no explicit `runtime.cpu.cores`; the `source` label above reports whether it did. Not emitted when no request was declared. The runtime cannot read the request itself: the pod spec must pass it in through `SPICE_CPU_REQUEST_MILLICORES` (see below).                  | _gauge_     | —                                                                                                           |
| `state_store_cleanup_deleted_total`<br/><br/>Objects that cleanup deleted from a state location because no instance needs them: async query jobs and their result chunks (`scheduler`), rate-control files (`rate_control`), and snapshot files (`snapshots`). Published at zero. See [Metrics for the state location](../../reference/spicepod/runtime.md#metrics-for-the-state-location). | _count_ | `feature` |
| `state_store_conflicts_total`<br/><br/>Conditional writes to a state location that the store refused because another writer created or changed the object first. Published at zero. | _count_ | `feature` |
| `state_store_read_bytes_total`<br/><br/>Object bytes a feature read from a state location. Published at zero. See [Metrics for the state location](../../reference/spicepod/runtime.md#metrics-for-the-state-location). | _count_ | `feature` |
| `state_store_request_duration_ms`<br/><br/>Time in milliseconds each request to a state location took. `operation` is `read`, `conditional_write`, `write`, `list`, or `delete`. | _histogram_ | `feature`, `operation` |
| `state_store_write_bytes_total`<br/><br/>Bytes of the objects and multipart upload parts a state location stored for a feature. Published at zero. | _count_ | `feature` |
| `table_set_interner_rows`<br/><br/>Number of distinct input-table sets currently shared across cache entries. Populated by both the SQL results cache and the search results cache, so its bytes cannot be attributed to `results_cache_size_bytes` alone — read it against `search_results_cache_size_bytes` too. Shared table sets are not charged to any entry, so they appear in neither.  | _gauge_     | —                                                                                                           |
| `table_set_interner_value_bytes`<br/><br/>Total size of the shared input-table sets, counted once per distinct set rather than once per cache entry holding it.                                                               | _gauge_     | —                                                                                                           |
| `table_set_interner_overhead_bytes`<br/><br/>The table-set pool's own bookkeeping: its hash-map slots and bucket vectors.                                                                                                     | _gauge_     | —                                                                                                           |
| `table_set_interner_collapsed`<br/><br/>Number of input-table sets collapsed onto an allocation the pool already held — the direct evidence that sharing is removing duplicates.                                              | _count_     | —                                                                                                           |
| `table_set_interner_already_shared`<br/><br/>Interns whose caller already held the shared table-set allocation. Counted apart from `table_set_interner_collapsed` because no duplicate was removed.                           | _count_     | —                                                                                                           |
| `table_set_interner_misses`<br/><br/>Interns that adopted an input-table set the pool had not seen. Rising misses mean table sets are arriving distinct and nothing is being shared only when `table_set_interner_collapsed` **and** `table_set_interner_already_shared` are both flat — a pool whose shapes settled long ago shares steadily through `already_shared` with `collapsed` flat.                               | _count_     | —                                                                                                           |
| `tokio_runtime_alive_tasks`<br/><br/>Alive (spawned, not-yet-completed) tasks per tokio runtime.                                                                                                                              | _gauge_     | `runtime` (`main`, and `cpu`, `refresh`, `cdc_apply`, `compaction` when active)                             |
| `tokio_runtime_global_queue_depth`<br/><br/>Tasks waiting in the runtime's global (injection) queue per tokio runtime.                                                                                                        | _gauge_     | `runtime`                                                                                                   |
| `tokio_runtime_worker_busy_seconds`<br/><br/>Cumulative worker-busy time (summed across workers) per tokio runtime; `rate()` / `tokio_runtime_workers` gives the busy ratio. Only emitted in builds compiled with the `tokio_unstable` cfg. | _gauge_     | `runtime`                                                                                                   |
| `tokio_runtime_worker_park_count`<br/><br/>Cumulative worker park count (summed across workers) per tokio runtime. Only emitted in builds compiled with the `tokio_unstable` cfg.                                              | _gauge_     | `runtime`                                                                                                   |
| `tokio_runtime_worker_steal_count`<br/><br/>Cumulative task-steal count (summed across workers) per tokio runtime. Only emitted in builds compiled with the `tokio_unstable` cfg.                                              | _gauge_     | `runtime`                                                                                                   |
| `tokio_runtime_workers`<br/><br/>Worker threads per tokio runtime.                                                                                                                                                            | _gauge_     | `runtime`                                                                                                   |
| `tool_active_count`<br/><br/>Number of currently loaded LLM tools.                                                                                                                                                           | _gauge_     | `tool` or `tool_catalog`                                                                                    |
| `tool_load_errors`<br/><br/>Number of errors loading the LLM tool.                                                                                                                                                           | _count_     | —                                                                                                           |
| `tool_load_state`<br/><br/>Status of the LLM tools. 0=Initializing, 1=Ready, 2=Disabled, 3=Error, 4=Refreshing, 5=ShuttingDown.                                                                                              | _gauge_     | `tool` or `tool_catalog`                                                                                    |
| `view_load_errors`<br/><br/>Number of errors loading the view.                                                                                                                                                               | _count_     | —                                                                                                           |
| `view_load_state`<br/><br/>Status of the views. 0=Initializing, 1=Ready, 2=Disabled, 3=Error, 4=Refreshing, 5=ShuttingDown.                                                                                                  | _gauge_     | `view`                                                                                                      |
| `worker_active_count`<br/><br/>Number of currently loaded workers.                                                                                                                                                           | _gauge_     | `worker`                                                                                                    |
| `worker_load_state`<br/><br/>Status of the worker: `0` Initializing, `1` Ready, `2` Disabled, `3` Error, `4` Refreshing, `5` ShuttingDown. | _gauge_ | `worker` |
| `workers_load_duration_ms`<br/><br/>Duration in milliseconds to load the worker.                                                                                                                                             | _histogram_ | —                                                                                                           |

#### CPU entitlement metrics

`spiced_cpu_budget_cores` carries a `source` label naming the rung of the [detection ladder](../reference/spicepod/runtime#detection) the entitlement came from. It is the authority on *why* a pod is sized the way it is, which makes a fleet greppable for pods that resolved somewhere unexpected:

| `source`       | Meaning                                                                                                        |
| -------------- | ---------------------------------------------------------------------------------------------------------------- |
| `configured`   | An explicit `runtime.cpu.cores`, `SPICE_CPU_CORES`, or `--cpu-cores` quantity. Used exactly as written.           |
| `cgroup_quota` | A cgroup CPU quota — Kubernetes `resources.limits.cpu`, `docker run --cpus`. Capped by the CPU affinity mask.     |
| `request_burst`| Derived from the pod's declared CPU request as `min(max(2 cores, request × 2), available CPUs)`. The 2× exceeds the request deliberately, so a burstable pod can still burst above its scheduling floor. |
| `all_cores`    | `runtime.cpu.cores: all` — every CPU the process may use, ignoring any CPU request. A CPU limit still caps it.    |
| `affinity`     | No quota, no declared request, nothing configured: every CPU the process may run on. Bare metal, `docker run` with no CPU flags, and every benchmark land here. |
| `fallback`     | Nothing could be determined; one core.                                                                            |

`request_burst` requires the pod spec to pass the request in — the runtime cannot read `resources.requests.cpu` on its own. The Kubernetes downward API supplies it:

```yaml
env:
  - name: SPICE_CPU_REQUEST_MILLICORES
    valueFrom:
      resourceFieldRef:
        containerName: spiceai
        resource: requests.cpu
        divisor: 1m # required: makes the value millicores
```

The Spice Helm chart and the Spice Kubernetes Operator both emit this by default whenever the pod sets a CPU request, so a deployment using either gets `request_burst` with no configuration. A hand-written pod spec that omits it reports `affinity` instead — sized for the machine rather than the request — and the runtime warns at startup naming the variable to set.

:::note Component Metrics

In addition to these core metrics, individual components can expose their own metrics. For example, the MySQL data connector exposes [connection pool metrics](../components/data-connectors/mysql/#metrics). See [Component Metrics](observability/component_metrics) for more information.

:::
