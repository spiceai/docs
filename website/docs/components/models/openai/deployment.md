---
title: 'OpenAI Model Deployment Guide'
sidebar_label: 'Deployment Guide'
description: 'Operating guide for the OpenAI model in production: API keys, usage tiers, rate limiting, Responses API, metrics, and observability.'
sidebar_position: 10
pagination_prev: null
pagination_next: null
tags:
  - models
  - openai
  - observability
---

Production operating guide for the OpenAI model provider (and OpenAI-compatible endpoints) covering authentication, usage-tier-based rate limiting, the Responses API, and observability.

## Authentication & Secrets

| Parameter                | Description                                                                                                                |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| `openai_api_key`         | OpenAI API key. Use `${secrets:...}` to resolve from a configured secret store.                                             |
| `openai_org_id`          | OpenAI organization ID (optional).                                                                                          |
| `openai_project_id`      | OpenAI project ID (optional).                                                                                               |
| `endpoint`               | Endpoint override. Defaults to `https://api.openai.com/v1`. Set for OpenAI-compatible providers (Azure OpenAI, Groq, etc.). |

API keys must be sourced from a [secret store](../../secret-stores/) in production. Rotate keys periodically; OpenAI dashboard tracks per-key usage which helps with rotation planning.

### OpenAI-Compatible Providers

Set `endpoint` to target any OpenAI-compatible provider (Azure OpenAI, xAI, Groq, Together, on-prem vLLM, etc.). See the [OpenAI model reference](./) for provider-specific configuration examples. The `/v1/responses` endpoint and `responses_api: enabled` both need a provider that implements OpenAI's Responses API, as [Responses API](#responses-api) describes.

## Resilience Controls

### Usage Tier Rate Limiting

| Parameter            | Default | Description                                                                                           |
| -------------------- | ------- | ----------------------------------------------------------------------------------------------------- |
| `openai_usage_tier`  | `tier1` | OpenAI account [usage tier](https://platform.openai.com/settings/organization/limits). Accepted values: `free`, `tier1`, `tier2`, `tier3`, `tier4`, `tier5`. |

Tier selection governs the internal rate controller's concurrency + per-minute budget:

| Tier        | Max concurrency | Requests / minute |
| ----------- | --------------- | ----------------- |
| `free`      | 1               | 100               |
| `tier1`     | 35              | 3,000             |
| `tier2`     | 60              | 5,000             |
| `tier3`     | 60              | 5,000             |
| `tier4`     | 125             | 10,000            |
| `tier5`     | 125             | 10,000            |

A streamed request (`stream: true`) counts toward the concurrency limit only until its reply starts, so more streams than the limit can be open at once.

These model parameters set the budget for requests from the [`ai` SQL function](../../../reference/sql/ai.md), the [SQL decision functions](../../../features/large-language-models/decisions.md#sql-decision-functions), and the `POST /v1/decisions` endpoint. They do not change the tier budget for chat and responses requests:

| Parameter                      | Description                                         |
| ------------------------------ | --------------------------------------------------- |
| `max_concurrency`              | Override the per-model concurrency budget.          |
| `requests_per_minute_limit`    | Override the per-model RPM budget.                  |

The built-in rate controller queues and paces outbound requests to stay within these budgets, avoiding the tight loop of hitting the OpenAI rate limiter and retrying.

### Retry Behavior

**Chat Completions / Responses** requests rely on the rate controller for pacing; there is no application-level retry loop around the chat/responses path. Transient 429 / 5xx responses surface to the caller. A request whose connection closes before it is sent, such as during the TLS handshake, is sent again on a new connection; see [Requests the endpoint never received](../index.md#requests-the-endpoint-never-received).

**A refusal keeps the endpoint's status and message.** When the endpoint refuses a `/v1/chat/completions` or `/v1/responses` request with an HTTP `4xx` before Spice has started its response to the client, the client gets the endpoint's message, whether the body is an OpenAI `error` object, an object with the error's fields at the top level, as many gateways send, or plain text. A `401`, `402`, `403`, `404`, or `429` reaches the client with the same status, `408`, `409`, and `425` reach it as `500`, and any other `4xx` as `400`. A `code` or `type` in the body that names a kind of error decides the status instead: OpenAI's `429` with the code `insufficient_quota` reaches the client as `402`. A refusal that comes after a streamed response has started, such as the refusal of a request that carries the results of a tool call, reaches the client as an error event in the stream, under the response's HTTP `200`. A refusal during a SQL query, such as one the `ai` function sends, fails the query with the SQL error status instead. In v2.5.0-rc.1, a refusal whose body is not an OpenAI `error` object reaches a `/v1/chat/completions` client as an empty `500`, and a `/v1/responses` client as a `500` with the message `The model failed to answer. The runtime's log has the cause.`

**Embeddings** (see the [OpenAI Embedding Deployment Guide](../../embeddings/openai/deployment)) implement an application-level retry with fibonacci backoff and a 10-retry cap.

**A streamed answer the endpoint closes part-way ends with an error.** Spice follows each streamed answer to its end: `[DONE]` or a `finish_reason` for every requested choice on Chat Completions, and `response.completed`, `response.incomplete`, or `response.failed` on the Responses API. When the endpoint, such as one restarting behind a gateway, closes the stream before then, the client gets an error event and no end-of-answer marker, and Spice does not retry the request. The log gives the cause:

```text
Failed to read a streamed answer from the model endpoint '<url>', so the answer was cut short. Cause: the endpoint closed the stream before the answer was complete. Send the request again, and if this repeats, check the endpoint's logs
```

An OpenAI-compatible server that omits `[DONE]` still works when it sends a `finish_reason` for each choice. In v2.5.0-rc.1 and earlier, a stream cut short was passed to the client as a complete answer, followed by `data: [DONE]` on `/v1/chat/completions`.

### Responses API

Every `openai:` model is registered for the `/v1/responses` endpoint, whatever `responses_api` is set to. Spice sends a `/v1/responses` request to the provider's own `/v1/responses` endpoint and does not translate it to Chat Completions, so it fails when the provider only supports `/v1/chat/completions`. Use `/v1/chat/completions` for a model of such a provider.

When a model uses Spice tools, each tool call Spice ran appears in the `/v1/responses` output as an `mcp_call` item ahead of the answer. See [Tool Calls in Responses API Output](../../../features/large-language-models/tools.md#tool-calls-in-responses-api-output).

| Parameter              | Default    | Description                                                                                    |
| ---------------------- | ---------- | ---------------------------------------------------------------------------------------------- |
| `responses_api`        | `disabled` | Controls the Chat Completions backend. `disabled` proxies `/v1/chat/completions` to the backend's `/v1/chat/completions`. `enabled` proxies `/v1/chat/completions` to the backend's `/v1/responses`, which can improve tool-use and reasoning for providers that natively support the Responses API. |
| `openai_responses_tools`| -         | Comma-separated list of OpenAI-hosted tools (`code_interpreter`, `web_search`, `web_search_preview`) exposed via Responses. |

Note: Responses API hosted tools are **not** available from the `/v1/chat/completions` endpoint.

`web_search` selects OpenAI's current web search tool. `web_search_preview` selects the legacy tool, retained for older models that do not support the current one.

## Capacity & Sizing

- **Context window**: Driven by the selected model (e.g., `gpt-4o-mini`: 128k). Spice does not enforce context trimming — prompt and history management is the caller's responsibility.
- **Concurrency**: Chat and responses requests use the `openai_usage_tier` budget. SQL function and decisions requests use `max_concurrency` when it is set. For high-throughput workloads, upgrade the OpenAI tier rather than over-subscribing the rate limiter.
- **Latency**: Bounded by OpenAI's server-side latency plus network RTT. Streaming (`stream=true`) begins emitting tokens quickly and is preferred for chat interfaces.

## Metrics

All LLM requests (OpenAI, Hugging Face, filesystem) share a common metric namespace:

| Metric                              | Type      | Description                                     |
| ----------------------------------- | --------- | ----------------------------------------------- |
| `llm_requests`                      | Counter   | Total LLM requests issued.                      |
| `llm_failures`                      | Counter   | Total LLM request failures.                     |
| `llm_internal_request_duration_ms`  | Histogram | Request latency (client-side).                  |
| `llm_prompt_tokens_total`           | Counter   | Total prompt tokens sent.                       |
| `llm_completion_tokens_total`       | Counter   | Total completion tokens received.               |

Requests routed through the Responses API carry a `responses_api` label for differentiation.

See [Component Metrics](../../../features/observability/component_metrics) for enabling and exporting metrics.

## Task History

Chat and Responses operations emit these [task history](../../../reference/task_history) spans:

| Span             | Fields                               | Description                                             |
| ---------------- | ------------------------------------ | ------------------------------------------------------- |
| `ai_completion`  | `stream=true|false`, usage tokens    | Chat Completions request.                               |
| `responses`      | `stream=true|false`, usage tokens    | Responses API request.                                  |
| `health`         | -                                    | Health probe against the endpoint (chat or responses).  |

`captured_output` and token usage fields are logged in task-history entries.

## Known Limitations

- **No automatic token counting for rate limiting**: The rate controller counts requests, not tokens. Token-level rate limits imposed by OpenAI (TPM) are not pre-checked; excess requests surface as 429 errors.
- **No chat/responses application retry**: Retries for chat/responses are not implemented at the Spice layer. Pace chat and responses requests with `openai_usage_tier` to stay under rate limits.
- **A reasoning model can decline to run a query that names a table without its catalog**: With `tools: auto`, Spice describes the `sql` tool to the model as needing the `spice` catalog in every query, although `SELECT * FROM orders` runs without it. An OpenAI reasoning model, such as `gpt-6.1-terra`, can take this as a rule. When asked to run that exact query, it sometimes answers that the tool requires a fully qualified table name, and runs nothing ([spiceai/spiceai#18514](https://github.com/spiceai/spiceai/issues/18514)). Name the table in full in the request, such as `SELECT * FROM spice.public.orders`. The model then declines less often, but still can, so check that the answer holds the query's result. A sentence in `system_prompt` that says the catalog is optional does not help.
- **OpenAI-compatible providers vary**: Not every OpenAI-compatible provider implements every parameter (e.g., `responses_api`, `openai_reasoning_effort`). Test against your specific provider.
- **Reply limits behind a custom `endpoint`**: OpenAI replaced `max_tokens` with `max_completion_tokens`, but many OpenAI-compatible servers read only `max_tokens`. Spice sends a request's `max_completion_tokens`, including the limit of a `/v1/messages` or Gemini API request, in the parameter the endpoint reads:
  - With the default endpoint, and for model names that start with `gpt-5`, `o3`, or `o4` on any endpoint, as `max_completion_tokens`.
  - With a custom `endpoint`, such as an LLM gateway or proxy, and any other model name, as `max_tokens`. When the server refuses `max_tokens` with `unsupported_parameter`, Spice sends the request again with `max_completion_tokens`, and uses that parameter for the model from then on.

  A request that sets `max_tokens` itself is passed on unchanged. The short chat request that checks a model when it loads, capped at 300 tokens, follows the same rules. In v2.5.0-rc.1 and earlier, a request's `max_completion_tokens` always keeps that name, so a server that reads only `max_tokens` ignores the limit ([spiceai/spiceai#17539](https://github.com/spiceai/spiceai/issues/17539)). In those versions, the load-time check always sends its cap as `max_tokens` behind a custom `endpoint`, so a GPT-5 or o-series reasoning model there fails to load with `400 unsupported_parameter` ([spiceai/spiceai#15736](https://github.com/spiceai/spiceai/issues/15736)).

## Troubleshooting

| Symptom                                      | Likely cause                                           | Resolution                                                                                           |
| -------------------------------------------- | ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| The model does not load, and `/v1/ready` returns `503` | The endpoint is unreachable, refuses the key or the account, or does not serve the model in `from`. | Read the cause in the log, or in `error_message` from [`/v1/models?status=true`](../../../api/HTTP/get-models). Spice [retries the load](../index.md#model-loading-and-readiness), so a cause fixed at the endpoint, such as an exhausted quota, needs no restart. |
| `401 Unauthorized`                           | Wrong / revoked API key.                               | Rotate the key, update the secret store.                                                             |
| `429 rate_limit_exceeded`                    | Tier budget too low or burst exceeds concurrency.      | Raise `openai_usage_tier`, reduce `max_concurrency`, or upgrade the OpenAI tier.                     |
| `429 tokens_per_min` errors despite pacing   | Spice rate-limits requests, not tokens.                | Reduce per-request token budget; throttle via `max_concurrency`.                                     |
| `/v1/responses` fails, but `/v1/chat/completions` works | The provider does not implement the Responses API. | Send requests for this model to `/v1/chat/completions`. `responses_api: disabled` does not change where `/v1/responses` requests go. |
| Slow first-token latency                     | `stream=false` waits for full completion.              | Use `stream=true` for interactive chat.                                                              |
