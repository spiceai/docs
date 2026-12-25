---
title: 'Azure Cosmos DB Data Connector Deployment Guide'
sidebar_label: 'Deployment Guide'
description: 'Operating guide for the Azure Cosmos DB data connector in production: authentication, RU sizing, resilience, metrics, and observability.'
sidebar_position: 10
pagination_prev: null
pagination_next: null
tags:
  - data-connectors
  - cosmosdb
  - azure
  - nosql
  - observability
---

Production operating guide for the Azure Cosmos DB (NoSQL / Core SQL API) data connector covering authentication, Request Unit (RU) cost, resilience tuning, observability, and troubleshooting.

## Authentication & Secrets

The connector currently supports key-based authentication only. Microsoft Entra ID and managed identity are tracked as a post-RC enhancement.

| Parameter                      | Description                                                                                              |
| ------------------------------ | -------------------------------------------------------------------------------------------------------- |
| `cosmosdb_connection_string`   | Full connection string from the Azure portal (`AccountEndpoint=...;AccountKey=...`). Takes precedence.   |
| `cosmosdb_account_endpoint`    | Account endpoint URL when storing endpoint and key separately.                                           |
| `cosmosdb_account_key`         | Primary or secondary account key.                                                                        |

Credentials must be sourced from a [secret store](../../secret-stores/) in production. Prefer the **secondary** account key for Spice and rotate keys via the Azure portal — this lets you revoke access without taking the primary down. Because the connector authenticates with account keys, access cannot be narrowed with data-plane RBAC roles such as **Cosmos DB Built-in Data Reader** — those apply only to Microsoft Entra ID identities, which this connector does not yet support (see above).

### TLS

Cosmos DB endpoints are HTTPS-only. The Azure-issued certificate is signed by a public CA, so no extra trust-store configuration is required. Self-hosted gateways or proxies in front of Cosmos must be trusted by the runtime's host OS / container.

## Resilience Controls

### Per-Account Concurrency Budget

The connector enforces a per-account concurrency semaphore that is shared across every dataset targeting the same Cosmos endpoint. This matches Cosmos DB's per-account RU model — multiple datasets pointing at the same account compete for the same backend budget.

| Parameter                  | Default | Notes                                                                                                                |
| -------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------- |
| `max_concurrent_requests`  | `4`     | Per-account upper bound on requests in flight. A scan counts only while it requests a page, so more scans than this can be open at once. Datasets configured with conflicting values keep the **first-seen** value and log a warning. |

For workloads that fan out across many datasets, raise the budget (e.g. `8`–`16`) only after observing how it affects the account's provisioned RU/s consumption. Datasets that rarely query against the same account can each set their own value.

### Retries and Backoff

Retries cover the schema-inference sample at dataset registration and every page of a scan. A page that is throttled or fails is requested again from its own continuation token, so no row is lost or repeated, and each page has its own `http_max_retries`. A page that still fails fails the query. A client that streams results can receive some rows before the error, but the query never succeeds with only part of them.

| Parameter         | Default       | Behavior                                                                                                                       |
| ----------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `http_max_retries` | `3`           | Retries for HTTP 408, 410, 429, 449, 5xx, and broken connections. The connector honors `Retry-After` and `x-ms-retry-after-ms` headers; the effective sleep is `max(retry_after, backoff)`. |
| `backoff_method`  | `exponential` | `exponential`: 500ms × 2ⁿ, capped at 30s. `fibonacci`: 500ms × Fₙ, capped at 30s.                                              |

For accounts at provisioned RU limits, prefer `fibonacci` — it grows slower than exponential between attempts 3 and 5 and reduces head-of-line stalls for downstream datasets sharing the budget.

### Permanent-Error Latch

A 401 (unauthorized), 403 (forbidden), or 404 (not found) from any request flips a per-account flag that short-circuits subsequent requests. This avoids a thundering herd of failed calls when credentials are wrong or the database/container has been deleted.

| Parameter                    | Default | Behavior                                                                                                  |
| ---------------------------- | ------- | --------------------------------------------------------------------------------------------------------- |
| `disable_on_permanent_error` | `true`  | When `true`, latches the connector account-wide on 401/403/404 until Spice is restarted.                   |

The latch is per-account-endpoint, not per-dataset: a `404` for one dataset, such as a mistyped container name, also stops every other dataset on that account. Fix the credentials or the `from:` path, then restart Spice to clear the state. Set to `false` only in development when you want to see every failure surface immediately.

## Capacity & Sizing

### Request Units (RU)

Every Cosmos DB read consumes RUs from the account's provisioned (or autoscale) budget. The Spice connector contributes RU consumption in three phases:

1. **Dataset registration** — schema inference samples up to `schema_infer_max_records` documents (default `100`).
2. **Per-query scans** — non-accelerated datasets stream the entire `query` result set on each query.
3. **Acceleration refresh** — accelerated datasets stream the entire query at every `refresh_check_interval` (or `refresh_cron`).

For accounts close to their RU ceiling:

- **Accelerate the dataset** (`acceleration.enabled: true`) to amortize RU cost across queries.
- **Narrow the dataset** with a custom `query: SELECT * FROM c WHERE ...` to push the predicate to Cosmos.
- **Tune `refresh_check_interval`** to control how often the connector replays the scan against the account.
- **Lower `schema_infer_max_records`** if the schema is stable and the default sample is an avoidable RU cost on dataset registration.

Cosmos DB exposes RU consumption per query in the response headers. Monitor account-level RU/s in the Azure portal under **Insights → Throughput** — sustained 429 retries indicate the account is undersized for the Spice workload.

### Schema Inference Cost

Each dataset's schema inference samples documents once at registration. The cost is roughly `schema_infer_max_records × per-document RU cost`. For containers with large documents (multi-KB JSON), a smaller sample (e.g. `50`) costs less, but a field that none of the sampled documents contains is missing from the dataset, and declaring it in `columns` does not add it. For a field that the sample does contain, [declare its type](./index.md#tuning-schema-inference) when the sampled values do not show it.

### Connection Pool

The connector uses a single shared HTTP/2 connection pool to each account endpoint. Cosmos DB's gateway tolerates many concurrent streams over a single connection — the bottleneck is RU/s, not TCP sockets.

## Metrics

The Cosmos DB connector exposes one observable gauge, registered automatically for every dataset:

| Metric Name           | Description                                                                                                                                                  |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `inflight_operations` | Number of Cosmos DB operations currently holding a concurrency permit. Incremented per operation and held across retry-backoff sleeps. **Per-dataset**, not per-account. |

This metric is auto-registered — no configuration is required to export it. To disable it for a dataset, set `enabled: false` in the dataset's `metrics` section:

```yaml
datasets:
  - from: cosmosdb:store.products
    name: products
    params:
      cosmosdb_connection_string: ${secrets:COSMOSDB_CONNECTION_STRING}
    metrics:
      - name: inflight_operations
        enabled: false
```

See [Component Metrics](../../../features/observability/component_metrics) for general configuration.

For broader observability, also monitor:

- Spice query execution metrics (`query_duration_ms`, `query_returned_rows`, `query_failures`) from `runtime.metrics`.
- Azure portal **Cosmos DB account → Insights → Throughput** for RU/s consumption and 429 rates.
- Account-level Azure Monitor metrics: `TotalRequestUnits`, `TotalRequests`, `MetadataRequests`.

## Task History

Cosmos DB requests participate in [task history](../../../reference/task_history) through the connector span. Each query is captured as a child of the enclosing `sql_query` or `acceleration_refresh` task.

## Known Limitations

- **Read-only**: Writes (`INSERT` / `UPDATE` / `DELETE`) are not supported.
- **Partial filter pushdown**: When `query` is left at its default, `SELECT * FROM c`, Spice pushes the projection and supported `WHERE` conditions into the Cosmos DB query. Supported conditions are a column compared with a literal (`=`, `<>`, `<`, `<=`, `>`, `>=`), `IS NULL`, `IS NOT NULL`, `BETWEEN` with literal bounds, an `IN` list of up to 256 non-null literals, `LIKE 'prefix%'` and DataFusion's built-in `starts_with` with a non-empty literal prefix on a string column, a boolean column or its `NOT`, and `AND` and `OR` combinations of these. `NOT IN`, `NOT BETWEEN`, and other functions are evaluated in Spice. A condition pushes down only on a column of type `Utf8`, `Int64`, `Float64`, or `Boolean`. A comparison on a boolean column supports only `=` and `<>` (and `BETWEEN` does not push down on one), a string range comparison (`<`, `<=`, `>`, `>=`) needs an ASCII bound, an integer literal must be smaller than 2^53 in absolute value, and a floating-point literal must be finite: a condition on `NaN`, `Infinity`, or `-Infinity` is evaluated in Spice. Spice evaluates any other condition itself. Each pushed condition reads a superset of the matching documents, and DataFusion filters the rows again, so the returned rows match a query that pushes nothing down. A document that a pushed condition excludes is not read, so a value in it that another column cannot hold no longer fails the query. With a custom `query`, Spice pushes no conditions or projection and reads the documents that query returns. With either kind of query, a `LIMIT` stops the read once enough documents have been read.
- **Schema is frozen at registration**: Mapping changes after startup require a runtime restart.
- **Empty arrays and nested nulls in the sample**: A field that holds only empty arrays in every sampled document, or an object property that is `null` in every sampled document, gets an element or property type of `Null`. A query that reads the field then fails with `expected null got ...` at the first document that holds a value there (with a custom `query`, so does a query that does not read the field), and `unsupported_type_action` does not apply, because it covers only top-level fields. [Declare the field's type](./index.md#tuning-schema-inference) in `columns`, or raise `schema_infer_max_records` until the sample includes a value.
- **No change feed**: `RefreshMode::Changes` is not wired.
- **No fine-grained partition-key routing**: All scans are cross-partition.
- **Microsoft Entra ID / managed identity unsupported**: Key-based auth only.
- **No native temporal / decimal / binary types**: Round-trip as strings; cast in SQL.
- **Cosmos emulator is not used in CI**: Tested against a live account; emulator coverage is tracked as a future enhancement.

## Troubleshooting

| Symptom                                                            | Likely cause                                                                              | Resolution                                                                                                                       |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Dataset fails to load with `returned no documents to infer schema from` | The container has no documents, or the custom `query` returns zero rows.                  | Add at least one document to the container, or broaden the `query`. Declaring `columns` does not help. |
| Connector latched disabled — every query fails immediately         | A 401/403/404 was observed, and `disable_on_permanent_error` is `true` (the default).     | Fix the credential, or the database or container name, in whichever dataset on the account caused it, then restart `spice run`. Or set `disable_on_permanent_error: 'false'` during development. |
| 429 retries dominate the request budget                            | Account RU/s is undersized for the Spice workload.                                        | Increase RU/s in Azure, accelerate the dataset, or lower `max_concurrent_requests` to back off.                                  |
| RU consumption spikes on every restart                             | `schema_infer_max_records` × document size.                                               | Lower `schema_infer_max_records`, keeping it large enough that the sample contains every field to query.                          |
| Schema doesn't include a field that exists in production           | In the first `schema_infer_max_records` documents, the field was missing or `null`.        | If it was `null`, [declare its type](./index.md#tuning-schema-inference) in `columns`. If it was missing, increase `schema_infer_max_records` until the sample contains it. |
| `whilst decoding field '<field>': failed to parse 2.5 as Int64`    | Every sampled document held a whole number for the field.                                  | Declare the column as `Float64` in `columns`, or increase `schema_infer_max_records` until the sample contains a decimal value.  |
| `Invalid Azure Cosmos DB connection string`                        | Connection string was edited or trimmed.                                                   | Re-copy the full string from the Azure portal — `AccountEndpoint=...;AccountKey=...;` (note the trailing `;`).                    |
| `Could not determine Cosmos DB database from dataset path` error at registration | `from:` does not match `cosmosdb:database.container`.                            | Use `cosmosdb:database.container` or `cosmosdb:database/container`, or set `cosmosdb_database` and use `cosmosdb:container`.      |
| Multiple datasets, one with a different `max_concurrent_requests`  | Spice keeps the **first-seen** value across datasets sharing an endpoint.                  | Set the same value on every dataset that targets the same account, or accept the warning logged at startup.                       |
| Query or refresh fails with a 429 or 5xx error                      | One page of the scan failed more than `http_max_retries` times.                            | Raise `http_max_retries`, raise RU/s in Azure, or accelerate the dataset. The query never succeeds with partial rows.                          |
