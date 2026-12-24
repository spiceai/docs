---
title: 'API Overview'
sidebar_label: 'Overview'
sidebar_position: 1
description: 'Spice.ai API overview, including SQL query interfaces, OpenAI-compatible endpoints, Iceberg catalog REST APIs, and the Model Context Protocol (MCP) for integrating external tools.'
pagination_prev: null
pagination_next: null
---

Spice provides high-performance, industry-standard APIs:

### SQL Query APIs

- **Arrow Flight** / **Arrow Flight SQL**: High-performance SQL query.
- **ODBC**, **JDBC**, **ADBC**: Standard SQL interfaces for database clients and analytics tools.

### OpenAI-Compatible APIs

- **HTTP APIs**: Compatible with the OpenAI SDK and AI SDK. Supports local model serving (CUDA/Metal accelerated) and gateway to hosted models.

### Anthropic Messages API

- **HTTP APIs**: `POST /v1/messages` is compatible with Anthropic SDKs and tools such as Claude Code, and is served by any chat model in the Spicepod. For details, see the [Messages API documentation](../features/large-language-models/messages.md).

### Gemini API

- **HTTP APIs**: `/v1beta/models` serves the Gemini API's `models.list`, `models.get`, `generateContent`, and `streamGenerateContent` methods with any chat model in the Spicepod, for Gemini clients such as the Antigravity CLI. For details, see the [Gemini API documentation](../features/large-language-models/gemini.md).

### OpenTelemetry Ingest APIs

- **HTTP APIs**: `POST /v1/metrics` and `POST /v1/logs` accept OTLP/HTTP exports from OpenTelemetry SDKs and Collectors and store them in the datasets configured to receive them. For details, see [OpenTelemetry Data Ingestion](../features/data-ingestion/index.md#opentelemetry-data-ingestion).

### Iceberg Catalog REST APIs

- **HTTP APIs**: Unified API for consuming Apache Iceberg catalogs in data lake architectures.

### MCP API

- **HTTP APIs**: The Model Context Protocol (MCP) helps integrate external tools and services into the Spice runtime. MCP tools can be accessed via HTTP APIs for tool integration and orchestration. For details, see the [MCP documentation](../features/large-language-models/mcp).

### Request Correlation

HTTP, Arrow Flight, and Flight SQL requests accept a `spice-trace-id` header (gRPC metadata for Flight) carrying a 32-character hexadecimal trace ID. The runtime records the ID in [`runtime.task_history`](../reference/task_history#correlating-requests-with-spice-trace-id) and prefixes the query's log records with it. SQL query responses return the ID in a `spice-trace-id` header.

HTTP and Arrow Flight responses, including query errors, name the instance that served them in a `Spice-Instance-Id` header (`spice-instance-id` gRPC metadata for Flight), so a client behind a load balancer can tell which replica answered. The value is the runtime's [instance identity](../reference/spicepod/runtime#instance-identity): the `SPICE_INSTANCE_ID` environment variable, else `HOSTNAME`, else `COMPUTERNAME`, else the host name. On Kubernetes, that is the pod name unless `SPICE_INSTANCE_ID` is set. The header needs no configuration. It is sent only to callers that authentication and the request-origin check admit: a response to a request that fails authentication (HTTP `401`, Flight `UNAUTHENTICATED`) or that the request-origin check refuses (HTTP `403`) does not carry it, and neither does a response to an HTTP request that matches no route. The `/health` and `/v1/ready` probes, which need no credentials, never carry it. To keep the host name from authenticated callers as well, set `SPICE_INSTANCE_ID` to an opaque value. An identity that is not a valid header value, such as an empty value or one with a space at either end, is not sent, and the runtime logs a warning that names the cause.

With Flight SQL, `GetFlightInfo` and `DoGet` can reach different instances behind a load balancer. The query runs on `DoGet`, so read the instance from the `DoGet` response.

### HTTP Request Body Size

The HTTP API accepts a request body of up to 128 MiB, enough for a large `INSERT` sent to `/v1/sql` or a chat request that carries images or a long context. Two groups of routes accept less: `/v1/mcp` accepts up to 32 MiB, and `/health` and `/v1/ready` accept up to 128 KiB. A larger body is refused with HTTP `413`. These limits have no setting. [OpenTelemetry ingest](../features/data-ingestion/index.md#opentelemetry-data-ingestion) also limits the size of an export after it is decompressed.

In v2.5.0-rc.1 and earlier, routes that parse the whole body, including `/v1/sql` and `/v1/chat/completions`, refuse a body over 2 MiB with `413 Failed to buffer the request body: length limit exceeded`.

### HTTP SQL Request Bodies

`POST /v1/sql` reads the request body as JSON when the `Content-Type` is `application/json`, compared without regard to case and ignoring parameters such as `charset`, so `application/json; charset=utf-8` and `Application/JSON` are also JSON. Any other `Content-Type`, or none, sends the body as SQL text.

A JSON body holds the SQL in `sql` and, for a [parameterized query](../features/query-federation/parameterized-queries.mdx), its values in `parameters`. Omit `parameters`, or set it to `null`, when the SQL has no placeholders:

```bash
curl -X POST http://localhost:8090/v1/sql \
  -H "Content-Type: application/json; charset=utf-8" \
  -d '{"sql": "SELECT 1 AS one"}'
```

### HTTP SQL Response Formats

`POST /v1/sql` returns results in the format named by the `Accept` header: `application/json` (default), `application/vnd.spiceai.sql.v1+json`, `text/csv`, or `text/plain`. `POST /v1/nsql` accepts the same formats.

`application/vnd.spiceai.sql.v1+json` returns a single JSON object with the result schema, the rows, the row count, and, when requested, the SQL that ran. The keys are written in the order `schema`, `data`, `row_count`, `sql`, and the response streams rows as the query produces them, as `application/json` and `text/csv` do. `row_count` follows `data` because the count is known only after the last row is sent.

```json
{
  "schema": {
    "fields": [
      {
        "name": "id",
        "data_type": "Int64",
        "nullable": false,
        "dict_id": 0,
        "dict_is_ordered": false
      }
    ]
  },
  "data": [{ "id": 1 }, { "id": 2 }],
  "row_count": 2
}
```

JSON object keys are unordered, so clients should parse the response as a JSON object, as the Spice SDKs do, rather than read the body as text or match on key positions. `DECIMAL` values in this format keep their exact digits and scale, the same as `application/json`.

`application/json`, `application/vnd.spiceai.sql.v1+json`, and `text/csv` responses stream. A `text/plain` response, a `text/csv` response whose result has a nested column such as a list or struct, a response in any format whose result has a union column, and the final result of a `BEGIN … COMMIT` [transaction](../components/data-accelerators/cayenne/index.md#transactions) body are buffered: the whole result is collected before the body is written. A buffered result, and for `text/plain` an estimate of the rendered table, is reserved from the query memory pool that [`runtime.query.memory_limit`](../reference/memory.md#memory-limit-configuration) bounds. When the pool cannot hold it, the request fails with `503 Service Unavailable` and a body that starts with `The query result is too large to buffer in memory for this response.`, and a transaction is aborted before any of its writes are committed. That message is only for a result the pool cannot hold. A query that runs out of memory while it executes, such as a large join or aggregate, fails with its own `Resources exhausted` error in every format, as a streamed response does, and fetching fewer rows does not avoid it. For a large result, request `application/json` or `text/csv` rather than `text/plain`, and `application/json` when the result has nested columns, which CSV cannot represent.

`POST /v1/nsql` buffers the result of the SQL it generates and reserves it from the same pool, in every format except `Accept: application/sql`, which returns the generated SQL without running it. A result that does not fit returns the same `503` response, and the model is not asked for another query.

### Text-to-SQL Context

`GET /v1/nsql/context` returns the context that [`POST /v1/nsql`](./HTTP/post-nsql) gives a model to generate SQL: the datasets in scope and their schemas, the Spice-specific SQL functions, registered user-defined functions, and, when requested, sample data. It builds the context without calling the model, so it helps inspect what a text-to-SQL model sees or supply the same context to a model outside Spice.

```bash
curl "http://localhost:8090/v1/nsql/context?include_sampling=true" -H "Accept: application/json"
```

The `Accept` header selects Markdown (`text/markdown`, the default), plain text (`text/plain`), or a structured JSON object (`application/json`). Any other type returns `406`. The `model` query parameter names the model whose dataset allowlist applies. When it is omitted and the Spicepod has exactly one model, Spice uses that model; with no models or several, the request returns `400`. Sample data is off by default: `include_sampling=true` adds distinct-value samples, and `include_examples` adds example rows and defaults to the value of `include_sampling`. `sampling_limit` and `examples_limit` set the rows per sample, default to 3, and accept at most 100.
