---
title: 'OpenAI Embedding Deployment Guide'
sidebar_label: 'Deployment Guide'
description: 'Operating guide for the OpenAI embedding provider in production: API keys, usage tiers, batching, retries, metrics, and observability.'
sidebar_position: 10
pagination_prev: null
pagination_next: null
tags:
  - embeddings
  - openai
  - observability
---

Production operating guide for the OpenAI embedding provider (and OpenAI-compatible endpoints) covering authentication, usage-tier rate limiting, batching, retries, and observability.

## Authentication & Secrets

| Parameter                                 | Description                                                                                                                |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `openai_api_key`                          | OpenAI API key. Use `${secrets:...}` to resolve from a configured secret store.                                             |
| `openai_org_id`                           | OpenAI organization ID (optional).                                                                                          |
| `openai_project_id`                       | OpenAI project ID (optional).                                                                                               |
| `openai_usage_tier`                       | OpenAI account [usage tier](https://platform.openai.com/settings/organization/limits). Defaults to `tier1`.                  |
| `endpoint`                                | Endpoint override. Defaults to `https://api.openai.com/v1`. Set for OpenAI-compatible providers (Azure OpenAI, etc.).       |

API keys must be sourced from a [secret store](../../secret-stores/) in production.

:::warning[Credential parameters require the openai_ prefix]

`openai_api_key`, `openai_org_id`, `openai_project_id`, and `openai_usage_tier` are only read under their prefixed names. An unprefixed `api_key`, `org_id`, `project_id`, or `usage_tier` is discarded with an `Ignoring parameter ...: must be prefixed with 'openai_'` warning at load time — the embedding model then starts with no credential and fails authentication at first use. `endpoint` is the one parameter that must **not** be prefixed.

:::

### OpenAI-Compatible Providers

Set `endpoint` to route embeddings through any OpenAI-compatible provider (Azure OpenAI, Together, vLLM, Groq, local Ollama with the OpenAI-compat endpoint). Verify the provider implements `/v1/embeddings`.

## Resilience Controls

### Usage Tier Rate Limiting

Tier selection governs the internal rate controller:

| Tier        | Max concurrency | Requests / minute |
| ----------- | --------------- | ----------------- |
| `free`      | 1               | 100               |
| `tier1`     | 35              | 3,000             |
| `tier2`     | 60              | 5,000             |
| `tier3`     | 60              | 5,000             |
| `tier4`     | 125             | 10,000            |
| `tier5`     | 125             | 10,000            |

### Batching

The embeddings client automatically chunks input into batches bounded by:

- **256 inputs per batch** (OpenAI's per-request input cap).
- **~512 KiB of string bytes per request batch** (safeguard against oversized requests).

Large embedding jobs are transparently split across multiple API calls.

When Spice embeds a dataset column, a search query, or a call to `embed()`, it places each vector in a response by the response's `index` field, so an endpoint that answers in another order still stores each vector beside its own row. A response whose indexes repeat, or fall outside the vectors it holds, fails the request with an error that names the `index`. A response that gives every vector the same `index`, as some servers with the OpenAI API do, is read in the order it arrives. Spice does not check that a response holds one vector for each text it sent, so an endpoint must return exactly one. [`/v1/embeddings`](../../../api/HTTP/post-embeddings.api.mdx) returns the endpoint's vectors with their `index` fields as the endpoint sent them. In v2.5.0-rc.1, vectors are placed in the order they arrive, so an endpoint that answers out of order stores vectors beside the wrong rows, with no error.

### Retry Behavior

When Spice embeds a dataset column, a search query, or a call to `embed()`, a failed request is retried up to **10 times** with Fibonacci backoff. The waits add up to about four minutes, plus the time each request takes. These failures are retried:

- A rate limit: HTTP `429` with the code `rate_limit_exceeded` or `429`, or with no code. An exhausted quota (`insufficient_quota`) is not retried
- A server error: HTTP `5xx`
- Any other refusal without an error code Spice can read, such as a `401`, `403`, or `404` from a gateway or proxy, or a `400` in another provider's format
- A connection failure, a timeout, or a response body that is not the expected JSON

A request that the endpoint refuses as invalid is not retried, because the same texts would be refused again: HTTP `400` with the type `invalid_request_error`, `413`, or `422`. On OpenAI, an input longer than the model's context window fails this way, and the query or refresh reports the endpoint's message at once.

A `/v1/embeddings` request that the endpoint refuses is not retried. Retry it in the client.

## Capacity & Sizing

- **Vector dimensions**: Bounded by the selected embedding model (e.g., `text-embedding-3-small`: 1536, `text-embedding-3-large`: 3072). Choose based on downstream storage and retrieval cost.
- **Concurrency budget**: Plan for tier-based concurrency × typical per-request latency (~100-300 ms) to estimate achievable throughput. Embedding requests are IO-bound and scale well with concurrency up to the budget.
- **Token limits**: Each input is bounded by the model's context window (8192 tokens for `text-embedding-3-*`). Inputs longer than the window fail with a `400` — truncate or chunk at the caller.

## Metrics

Spice v2.5 and later use `model` and `encoding_format` as request metric labels. The [metrics reference](../../../features/observability/index.md#available-metrics) lists the labels for each metric.

| Metric                                         | Type      | Labels                                        | Description                        |
| ---------------------------------------------- | --------- | --------------------------------------------- | ---------------------------------- |
| `embeddings_requests`                          | Counter   | `model`, `encoding_format`                    | Total embedding requests issued.   |
| `embeddings_failures`                          | Counter   | same as above                                 | Total embedding request failures.  |
| `embeddings_internal_request_duration_ms`      | Histogram | same as above                                 | Request latency (client-side).     |
| `embeddings_load_errors`                       | Counter   | -                                             | Runtime load-time errors.          |
| `embeddings_active_count`                      | Gauge     | -                                             | Currently-loaded embedding models. |
| `embeddings_load_state`                        | Gauge     | `model`                                       | Load state: `0` initializing, `1` ready, `2` disabled, `3` error, `4` refreshing, `5` shutting down. |

These metrics cover `/v1/embeddings` requests, the texts of dataset columns and searches, and calls to the SQL `embed()` function. See [Component Metrics](../../../features/observability/component_metrics) for enabling and exporting metrics.

## Task History

Embedding request operations emit `text_embed` spans in [task history](../../../reference/task_history), with fields:

- `input` (truncated)
- Labels (`model`, `encoding_format`, optional `user`, optional `dimensions`)
- `outputs_produced` (number of vectors returned)
- Errors (when applicable)

The task of a request that a query makes, such as a vector search or a call to `embed()`, is a child of the query's task: its `parent_span_id` is the query's `span_id`.

## Known Limitations

- **Refused `/v1/embeddings` requests return HTTP `500`**: The response body has the provider's message, but its status is `500` whatever status the provider sent, such as `400` or `429`. Read the body to tell an invalid input from a rate limit.
- **No automatic truncation**: Inputs longer than the model's context window fail with a 400 error; truncate or chunk at the caller.
- **No token-level rate limiting**: The rate controller counts requests; token-level TPM limits imposed by OpenAI may still be hit and surface as 429.
- **Provider compatibility varies**: OpenAI-compatible providers may not implement every parameter (dimensions, user, encoding_format).

## Troubleshooting

| Symptom                                  | Likely cause                                            | Resolution                                                                                                       |
| ---------------------------------------- | ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `401 Unauthorized`                       | Wrong / revoked API key.                                | Rotate the key; update the secret store.                                                                         |
| Sustained `429 rate_limit_exceeded`      | Tier budget too low or burst exceeds concurrency.       | Raise `openai_usage_tier` to match the account's actual tier, or upgrade the OpenAI tier. Embeddings have no per-model concurrency override — the tier is the only knob. |
| `400` with "maximum context length"      | Input exceeds model context window.                     | Truncate or chunk inputs at the caller.                                                                          |
| Embeddings much slower than expected     | Single-threaded caller, no batching.                    | Batch inputs; the client chunks into 256-input / 512 KiB batches but the caller must parallelize embedding jobs. |
| Latency spikes every few hundred requests | Transient 429 with fibonacci backoff recovering.        | Expected at tier ceiling; raise tier or reduce load.                                                             |
