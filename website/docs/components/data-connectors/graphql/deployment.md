---
title: 'GraphQL Data Connector Deployment Guide'
sidebar_label: 'Deployment Guide'
description: 'Operating guide for the GraphQL data connector in production: authentication, pagination, rate limits, and observability.'
sidebar_position: 10
pagination_prev: null
pagination_next: null
tags:
  - data-connectors
  - graphql
  - observability
---

Production operating guide for the GraphQL data connector covering authentication, pagination, and operational tuning.

## Authentication & Secrets

Authentication is endpoint-specific. The connector supports bearer tokens, custom headers via `graphql_auth_header`, and HTTP Basic Auth:

| Parameter                  | Description                                                                  |
| -------------------------- | ---------------------------------------------------------------------------- |
| `graphql_auth_header`      | Custom authorization header name. The value of `graphql_auth_token` is sent as this header's value. |
| `graphql_auth_token`       | Bearer token for GraphQL requests. Typically `"${secrets:api_token}"`.        |
| `graphql_auth_user`        | Username for HTTP Basic Auth.                                                 |
| `graphql_auth_pass`        | Password for HTTP Basic Auth.                                                 |
| `graphql_query`            | The GraphQL query to execute.                                                 |
| `json_pointer`             | RFC-6901 JSON pointer to the row collection inside the response (e.g. `/data/repository/issues/nodes`). |

Tokens must be sourced from a [secret store](../../secret-stores/) in production.

### TLS

Use HTTPS endpoints in production. Self-signed certificates require a trusted CA bundle in the container / host OS trust store.

## Resilience Controls

### Retry Behavior

Each GraphQL request is retried up to 5 times after the initial attempt, so a request fails after at most 6 tries. The retries apply to every page of a refresh and to the request the connector sends when a dataset loads to infer or validate its schema. Retries use [Fibonacci backoff](https://github.com/spiceai/spiceai/blob/bccd19955b60d2271b1cf7b3816f451aaece7629/crates/util/src/fibonacci_backoff.rs) of about 1, 2, 3, 5, and 8 seconds with ±30% jitter. When a retried response carries a `Retry-After` header, or a `RateLimit` reset header while no requests remain, the connector waits that long instead, for at most 5 minutes, and the retry still counts against the 5-retry budget. Each retry is logged at `INFO`. Once the budget is spent, the connector logs a `WARN` and returns the error. In v2.4.3 and earlier, each retry was logged at `WARN`.

Before decoding a response as JSON, the connector [classifies the body](https://github.com/spiceai/spiceai/blob/bccd19955b60d2271b1cf7b3816f451aaece7629/crates/data-connectors/connector-graphql/src/graphql/response.rs) from its `Content-Type` header and its first characters as JSON, HTML, text, empty, or incomplete (shorter than its `Content-Length` header). The classification and the HTTP status decide whether a failure is retried:

| Response                                                               | Retried |
| ---------------------------------------------------------------------- | ------- |
| HTTP 5xx, 408, or 429, with any body                                   | Yes     |
| HTTP 2xx with an empty or incomplete body                              | Yes     |
| HTTP 2xx whose JSON body is truncated or invalid                       | Yes     |
| HTTP 4xx with a JSON error message that mentions a rate limit          | Yes     |
| Connection errors, timeouts, and errors reading the response body      | Yes     |
| HTTP 2xx with an HTML or text body                                     | No      |
| Other HTTP 4xx, including 401 and 403                                  | No      |
| GraphQL `errors` in an HTTP 200 JSON body that name a permanent failure | No¹     |
| Other GraphQL `errors` in an HTTP 200 JSON body                         | Yes     |

¹ An `errors` entry names a permanent failure when any of the following holds:

- Its `extensions.code` is a query error: `GRAPHQL_VALIDATION_FAILED`, `GRAPHQL_PARSE_FAILED`, `BAD_USER_INPUT`, `BAD_REQUEST`, `PERSISTED_QUERY_NOT_FOUND`, or `PERSISTED_QUERY_NOT_SUPPORTED`.
- Its `extensions.code` or top-level `type` is `UNAUTHENTICATED`, `FORBIDDEN`, or `UNAUTHORIZED`, or its `type` is `NOT_FOUND`.
- It has a source `locations` entry, which points into the query, and its `extensions.code` is not one of the server failure codes `INTERNAL_SERVER_ERROR`, `SERVICE_UNAVAILABLE`, `TIMEOUT`, `GATEWAY_TIMEOUT`, or `UPSTREAM_ERROR`.

Codes are compared without regard to case. Any other entry, such as a bare `message` like `upstream timeout, please retry`, is treated as a server failure and retried. When `errors` holds several entries, a permanent entry fails the request even when a retriable entry comes before it. A message that contains `Something went wrong while executing your query`, which the GitHub GraphQL API returns when its backend times out on a query, is retried with a smaller page, as described below, unless another entry names a permanent failure. When a dataset loads, a retriable error that remains after the retries leaves the dataset to the runtime's load retry, so the dataset loads once the server recovers. In v2.4.3 and earlier, every `errors` body other than the GitHub backend timeout failed without a retry, and a dataset whose first load received one stayed in the `Error` state until the runtime restarted.

An HTML or text body on HTTP 200 usually means the endpoint URL is wrong or the request was redirected to a login page, so it fails without a retry. For a response that is not JSON, the error message names the HTTP status and body format and includes a short preview: for HTML, the page `<title>` (for example `502 Bad Gateway`), or, when the page has no title, its text with tags, stylesheets, and scripts removed. An empty, incomplete, or invalid JSON body on HTTP 200 is retried on a new connection, because the pooled connection is likely half-closed. The GitHub GraphQL API returns an empty HTTP 200 intermittently.

A 502 or 504 response also closes the pooled connection before the retry. For a paginated query, the retry after a 502, a 504, or the GitHub backend-timeout error requests a smaller page, stepping down a reverse Fibonacci sequence (for example, 100, 55, 34, 21), so an upstream that times out on large pages can still complete the refresh. Each step removes at least a fifth of the page, so a configured page size of 25 retries at 13, not 21.

Separately from retries, the connector's per-origin rate limiter waits before each request while a `Retry-After` or `RateLimit` reset cooldown from an earlier response is in effect. A cooldown is capped at 5 minutes, so a header that asks for a longer wait, such as a `RateLimit-Reset` sent as a Unix time, holds requests to the origin for at most 5 minutes. v2.4.x and earlier do not cap the cooldown, either for retries or for the rate limiter. See [Rate Control Parameters](./index.md#rate-control-parameters) to limit request rate and concurrency. When a rate limit is configured, a `408`, `429`, or `5xx` response, a connection failure, and a timeout also count as failures for [adaptive rate control](../../../reference/spicepod/runtime#adaptive-rate-control), which admits fewer requests to an origin whose error rate exceeds `rate_control_failure_threshold`.

### Pagination

The connector supports cursor-based pagination. Each page is a separate HTTP request; pagination errors mid-sequence cause the entire refresh to fail. A page that reports more rows but returns no usable cursor also fails the query or refresh, as described in [Pagination](./index.md#pagination). Use `json_pointer` to select the row collection and configure the pagination variables to match the upstream schema's cursor fields.

### Server Rate Limits

GraphQL APIs (GitHub, Shopify, etc.) typically enforce query-cost-based rate limits rather than request count. A rate limit reported with HTTP 429, or with a 4xx response whose JSON error message mentions a rate limit, is retried as described in [Retry Behavior](#retry-behavior). A cost or rate-limit error reported in the GraphQL `errors` array of an HTTP 200 response, such as an entry with `extensions.code: THROTTLED` and no `locations`, is retried the same way, because it names no permanent failure (see the footnote in [Retry Behavior](#retry-behavior)); each throttled page can take up to 6 tries. In v2.4.3 and earlier, such an error failed the request without a retry. Reduce refresh frequency or narrow the query to stay within budget.

## Capacity & Sizing

- **Throughput**: Bounded by the upstream rate limit, typical GraphQL endpoints cap at 100s-1000s of requests per minute.
- **Query cost**: Design `graphql_query` to request only the fields you need. Request fewer nested fields to reduce query cost.
- **Pagination depth**: Large datasets requiring hundreds of pages extend refresh duration linearly; plan refresh intervals accordingly.

## Metrics

When used as a dataset connector, GraphQL exposes per-origin HTTP rate-control metrics under the `graphql` component. They are registered automatically for every GraphQL dataset — no `metrics` configuration is required — and the limit gauges report `0` when the corresponding limit is not configured. Catalog components expose none:

| Metric Name                                 | Type    | Description                                                                                              |
| ------------------------------------------- | ------- | -------------------------------------------------------------------------------------------------------- |
| `inflight_operations`                       | Gauge   | Current number of HTTP requests holding a rate-control permit.                                           |
| `rate_control_max_concurrent_requests`      | Gauge   | Configured maximum concurrent HTTP requests for this upstream origin; `0` means disabled.                |
| `rate_control_requests_per_second_limit`    | Gauge   | Configured HTTP request-per-second limit for this upstream origin; `0` means disabled.                   |
| `rate_control_requests_per_minute_limit`    | Gauge   | Configured HTTP request-per-minute limit for this upstream origin; `0` means disabled.                   |
| `rate_control_jitter_min_ms`                | Gauge   | Configured minimum rate-control jitter (ms) before HTTP requests.                                        |
| `rate_control_jitter_max_ms`                | Gauge   | Configured maximum rate-control jitter (ms) before HTTP requests.                                        |
| `rate_control_available_permits`            | Gauge   | Current available permits in the HTTP request concurrency semaphore; `0` when concurrency is disabled.   |
| `rate_control_acquisitions_total`           | Counter | Total HTTP request rate-control permits acquired.                                                        |
| `rate_control_acquire_errors_total`         | Counter | Total HTTP request rate-control permit acquisition errors.                                               |
| `rate_control_wait_duration_ms`             | Counter | Cumulative time (ms) spent waiting for HTTP rate-control permits, quotas, and jitter.                    |
| `rate_limit_retry_after_updates_total`      | Counter | Total upstream cooldown hints accepted from `Retry-After` or `RateLimit` reset headers.                  |
| `rate_limit_retry_after_waits_total`        | Counter | Total waits caused by `Retry-After` or `RateLimit` reset headers.                                        |
| `rate_limit_retry_after_wait_duration_ms`   | Counter | Cumulative time (ms) spent waiting because of `Retry-After` or `RateLimit` reset headers.                |
| `rate_limit_retry_after_remaining_ms`       | Gauge   | Current remaining `Retry-After` / `RateLimit` cooldown (ms) for this upstream origin.                    |
| `rate_control_adaptive_admission_ratio`     | Gauge   | Share of the configured limits that [adaptive rate control](../../../reference/spicepod/runtime#adaptive-rate-control) currently admits for this upstream origin; `1` admits the full limits. Absent when the origin has no limit configured. |
| `rate_control_adaptive_throttled_total`     | Counter | Total requests that adaptive rate control throttled because the origin was failing. Absent when the origin has no limit configured. |
| `rate_control_lease_granted`                | Gauge   | [Cluster rate control](../../../reference/spicepod/runtime#limits-across-instances) only. Tokens this instance holds in the current window, per `limiter`. |
| `rate_control_cluster_budget_remaining`     | Gauge   | [Cluster rate control](../../../reference/spicepod/runtime#limits-across-instances) only. Tokens of the current window that no instance has leased, per `limiter`. |
| `rate_control_lease_refresh_errors_total`   | Counter | [Cluster rate control](../../../reference/spicepod/runtime#limits-across-instances) only. Total failures to read or write the shared rate-control state, per `limiter`. |
| `rate_control_fail_closed_total`            | Counter | [Cluster rate control](../../../reference/spicepod/runtime#limits-across-instances) only. Total requests refused because the shared state was unreachable and this instance's lease had expired, per `limiter`. |

These metrics are auto-registered — no configuration is required to export them. To turn one off for a dataset, set `enabled: false` in the dataset's `metrics` section:

```yaml
datasets:
  - from: graphql:https://api.example.com/graphql
    name: api_data
    metrics:
      - name: rate_control_wait_duration_ms
        enabled: false
```

Instruments are exposed with the prefix `dataset_graphql_`, and each carries an `origin` attribute (`scheme://host:port`) identifying the upstream origin instead of a dataset `name`, because datasets sharing an origin share one rate controller. See [Component Metrics](../../../features/observability/component_metrics) for general configuration.

For broader observability, also monitor:

- Spice query execution metrics (`query_duration_ms`, `query_returned_rows`, `query_failures`) from `runtime.metrics`.
- The upstream GraphQL provider's rate-limit dashboards.

## Task History

GraphQL requests participate in [task history](../../../reference/task_history) through the HTTP client's span. Each page fetch is a child of the enclosing `sql_query` or `acceleration_refresh` task.

## Known Limitations

- **Read-only**: Only GraphQL queries (not mutations or subscriptions) are supported.
- **Single query per dataset**: Each dataset is one GraphQL query. Multi-query datasets require separate dataset definitions.
- **Schema inference**: The connector infers column types from the values in the response it receives when the dataset loads, and keeps them until the dataset loads again. A field that is `null` in every row at load is typed `Null`, and a `Float` field whose values are all whole numbers at load is typed `Int64`. Declare the types of such columns in `columns[*].type`. See [Types](./index.md#types).
- **Batching**: GraphQL query batching (multiple operations in one HTTP request) is not exposed.

## Troubleshooting

| Symptom                                        | Likely cause                                          | Resolution                                                                                  |
| ---------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `401 Unauthorized`                             | Wrong or expired token in `graphql_auth_token`.      | Rotate the token; verify the header format (`Bearer` prefix, etc.).                          |
| Rows missing from the dataset                  | Wrong `json_pointer`.                         | Inspect the response payload; JSON pointer must navigate to the array of rows.              |
| `The GraphQL response has no data at '<pointer>'` | `json_pointer` names a path the response does not have. | Set `json_pointer` to the path of the rows in the response, for example `/data/items`. |
| ``The `json_pointer` parameter is missing`` | `json_pointer` is not set, and the query does not select `pageInfo`, so Spice cannot infer it. | Set `json_pointer`. The dataset fails to load as a configuration error, which a retry cannot clear. |
| Dataset fails to load with `The upstream server returned ... instead of JSON (HTTP <status>)` | The endpoint answered with an error status, such as `404`, `429`, or `5xx`, and a body that is not JSON. | Check the endpoint URL in `from` and the upstream service status. The message gives the status and a preview of the body. In v2.5.0-rc.1 and earlier, the load failed with `An unknown Data Connector Error occurred` and a request to report a bug. |
| Refresh fails mid-pagination                   | Rate-limit or transient network failure.              | Transient errors are retried up to 5 times per page before the refresh fails. Reduce refresh frequency or narrow the query.   |
| `returned HTML instead of JSON (HTTP 200 OK)`  | Wrong endpoint URL, or a redirect to a login page.   | Verify the dataset `from` URL points at the GraphQL endpoint and that authentication is set. |
| `upstream returned an empty response body (HTTP 200)` | The endpoint returned an empty HTTP 200 on every try. | Check the upstream service status, then retry the refresh.                               |
| Query cost exceeded                            | Query requests too many nested fields.                | Simplify the query; fetch only required fields.                                             |
| `whilst decoding field '<field>': expected null got ...` | The field was `null` in every row when the dataset loaded, so its type was inferred as `Null`. | Declare the column's type in `columns[*].type`, or restart Spice once the endpoint returns a value for the field. See [Types](./index.md#types). |
| `whilst decoding field '<field>': failed to parse 2.5 as Int64` | The field's values were all whole numbers when the dataset loaded, so its type was inferred as `Int64`. | Declare the column as `Float64` in `columns[*].type`, or restart Spice once the endpoint returns a fractional value for the field. See [Types](./index.md#types). |
