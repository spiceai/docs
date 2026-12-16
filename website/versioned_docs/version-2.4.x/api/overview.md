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

### Iceberg Catalog REST APIs

- **HTTP APIs**: Unified API for consuming Apache Iceberg catalogs in data lake architectures.

### MCP API

- **HTTP APIs**: The Model Context Protocol (MCP) helps integrate external tools and services into the Spice runtime. MCP tools can be accessed via HTTP APIs for tool integration and orchestration. For details, see the [MCP documentation](../features/large-language-models/mcp).

### Request Correlation

HTTP, Arrow Flight, and Flight SQL requests accept a `spice-trace-id` header (gRPC metadata for Flight) carrying a 32-character hexadecimal trace ID. The runtime records the ID in [`runtime.task_history`](../reference/task_history#correlating-requests-with-spice-trace-id) and prefixes the query's log records with it. SQL query responses return the ID in a `spice-trace-id` header.

HTTP and Arrow Flight responses, including query errors, name the instance that served them in a `Spice-Instance-Id` header (`spice-instance-id` gRPC metadata for Flight), so a client behind a load balancer can tell which replica answered. The value is the runtime's [instance identity](../reference/spicepod/runtime#instance-identity): the `SPICE_INSTANCE_ID` environment variable, else `HOSTNAME`, else `COMPUTERNAME`, else the host name. On Kubernetes, that is the pod name unless `SPICE_INSTANCE_ID` is set. The header needs no configuration. A response to a request that fails authentication (HTTP `401`, Flight `UNAUTHENTICATED`) does not carry it, and neither does a response to an HTTP request that matches no route. The `/health` and `/v1/ready` probes, which need no credentials, never carry it. To keep the host name from authenticated callers as well, set `SPICE_INSTANCE_ID` to an opaque value. An identity that is not a valid header value, such as an empty value or one with a space at either end, is not sent, and the runtime logs a warning that names the cause.

With Flight SQL, `GetFlightInfo` and `DoGet` can reach different instances behind a load balancer. The query runs on `DoGet`, so read the instance from the `DoGet` response.

### HTTP SQL Request Bodies

`POST /v1/sql` reads the request body as JSON when the `Content-Type` is `application/json`, compared without regard to case and ignoring parameters such as `charset`, so `application/json; charset=utf-8` and `Application/JSON` are also JSON. Any other `Content-Type`, or none, sends the body as SQL text.

A JSON body holds the SQL in `sql` and, for a [parameterized query](../features/query-federation/parameterized-queries.mdx), its values in `parameters`. Omit `parameters`, or set it to `null`, when the SQL has no placeholders:

```bash
curl -X POST http://localhost:8090/v1/sql \
  -H "Content-Type: application/json; charset=utf-8" \
  -d '{"sql": "SELECT 1 AS one"}'
```

### HTTP SQL Response Formats

`POST /v1/sql` returns results in the format named by the `Accept` header: `application/json` (default), `application/vnd.spiceai.sql.v1+json`, `text/csv`, or `text/plain`.

`application/vnd.spiceai.sql.v1+json` returns a single JSON object with the row count in `row_count`, the result schema in `schema`, and the rows in `data`. `DECIMAL` values in `data` keep their exact digits and scale, the same as `application/json`.

An `application/json` response streams rows as the query produces them, unless the result has a union column. Every other format, and an `application/json` response whose result has a union column, holds the whole result before it is written and reserves it from the query memory pool. See [How a Memory Refusal Surfaces](../reference/memory.md#how-a-memory-refusal-surfaces).

### Text-to-SQL Context

`GET /v1/nsql/context` returns the context that [`POST /v1/nsql`](./HTTP/post-nsql) gives a model to generate SQL: the datasets in scope and their schemas, the Spice-specific SQL functions, registered user-defined functions, and, when requested, sample data. It builds the context without calling the model, so it helps inspect what a text-to-SQL model sees or supply the same context to a model outside Spice.

```bash
curl "http://localhost:8090/v1/nsql/context?include_sampling=true" -H "Accept: application/json"
```

The `Accept` header selects Markdown (`text/markdown`, the default), plain text (`text/plain`), or a structured JSON object (`application/json`). Any other type returns `406`. The `model` query parameter names the model whose dataset allowlist applies. When it is omitted and the Spicepod has exactly one model, Spice uses that model; with no models or several, the request returns `400`. Sample data is off by default: `include_sampling=true` adds distinct-value samples, and `include_examples` adds example rows and defaults to the value of `include_sampling`. `sampling_limit` and `examples_limit` set the rows per sample, default to 3, and accept at most 100.
