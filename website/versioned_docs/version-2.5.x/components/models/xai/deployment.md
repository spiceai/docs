---
title: 'xAI Model Deployment Guide'
sidebar_label: 'Deployment Guide'
description: 'Operating guide for xAI Grok models in production: API keys, rate limits, readiness, sizing, metrics, and troubleshooting.'
sidebar_position: 10
pagination_prev: null
pagination_next: null
tags:
  - models
  - observability
---

Production operating guide for Grok models served by xAI through the `xai` model provider.

## Authentication and Secrets

Load `xai_api_key` from a [secret store](../../secret-stores/index.md). Spice sends it to `https://api.x.ai/v1` as a bearer token. The endpoint is fixed, so allow outbound HTTPS to `api.x.ai` from every runtime that serves the model.

```yaml
models:
  - from: xai:grok-4.3
    name: grok
    params:
      xai_api_key: ${secrets:XAI_API_KEY}
```

Name the model in `from` rather than relying on the default, so that an upgrade of Spice does not change the model.

## Rate Limits

xAI limits [requests and tokens for each model](https://docs.x.ai/docs/rate-limits), by the usage tier of the account. Spice paces the requests it sends by count, not by tokens:

| Requests | Budget in Spice | Configurable |
| --- | --- | --- |
| Chat completions | 4 at once, 500 a minute | No |
| Responses (`/v1/responses`) | 4 at once, 500 a minute | No |
| [`ai` SQL function](../../../reference/sql/ai.md) and [decisions](../../../features/large-language-models/decisions.md) | `xai_usage_tier`, below, and then the chat completions budget | Yes |

| `xai_usage_tier` | At once | Requests a minute |
| --- | --- | --- |
| `0` | 2 | 5 |
| `1`, or not set | 10 | 60 |
| `2` | 25 | 200 |
| `3` | 50 | 500 |
| `4` | 100 | 1,000 |

These values are fixed in Spice and can be lower than what xAI allows the account. Set `max_concurrency` and `requests_per_minute_limit` on the model to replace them. Each of these requests is also a chat completion, so no more than 4 run at once, and the chat rate applies too, whatever the tier or the parameters allow.

A rate is a refill, not a cap on each calendar minute. After a quiet period a model can send a full minute's requests at once, and then sends them at an even pace: at 500 a minute, 500 at once and then one every 120 milliseconds. A burst can therefore exceed the requests a second that xAI allows, or put close to twice the rate into one minute.

Requests over a budget wait in the runtime for their turn. A streamed request holds one of the 4 places only until xAI starts its answer, so more than 4 streams can be open at once. Each model in each runtime has budgets of its own, so models and replicas that share an API key can together exceed the account's limit.

Spice does not retry a request that xAI refuses. When xAI's own limit is reached, the client receives a `429` with xAI's message, without a `Retry-After` header. Retry from the client, with a backoff.

## Loading and Readiness

When a model loads, Spice asks xAI for the model by name, which checks the key and the model identifier. `/v1/ready` returns `503` until xAI has answered. A refused load is [retried in the background](../index.md#model-loading-and-readiness), so a cause fixed at xAI needs no restart.

Spice then sends one short request to xAI's Responses API. If that fails, the model still serves chat completions, `/v1/ready` returns `200`, and a warning in the log says that the model is not available on `/v1/responses`. Spice does not send that request again, so requests to `/v1/responses` return `503` until the runtime restarts, even after xAI recovers. They are not sent to xAI. If applications use the Responses API, check `/v1/responses` itself after each start, and restart the runtime when it returns `503`.

A failure at xAI after the model has loaded does not change readiness. Requests fail until xAI recovers, and the next request then succeeds without a restart. Alert on `llm_failures` to detect it.

## Prompt Caching

Spice passes a chat completion's `prompt_cache_key` to xAI in the `x-grok-conv-id` header. Send the same key for each turn of a conversation to raise the chance of a cache hit.

## Sizing

- **CPU and memory**: the runtime forwards requests and holds no model weights. Size it for the datasets and queries it serves.
- **Timeouts and response size**: see [Hosted Model Endpoint Timeouts and Response Limits](../index.md#hosted-model-endpoint-timeouts-and-response-limits).
- **Client timeouts**: a request that waits for its turn has not been sent yet. Set client timeouts to cover the wait as well as the model's answer.
- **SQL over many rows**: `ai` sends one request for each row. With no tier set, 6,000 rows take about 100 minutes at 60 requests a minute. Set `requests_per_minute_limit` to what the account allows, up to 500.

## Monitoring

| Metric | Type | Description |
| --- | --- | --- |
| `llm_requests` | Counter | Requests to the model. |
| `llm_failures` | Counter | Requests that failed. |
| `llm_internal_request_duration_ms` | Histogram | Request latency. For a streamed request, only the time from the start of the answer to its end. |
| `llm_prompt_tokens_total` | Counter | Prompt tokens, as xAI reports them. |
| `llm_completion_tokens_total` | Counter | Completion tokens, [including reasoning](./index.md#token-usage). |

Each metric carries a `model` label with the model's name, except for requests from the `ai` SQL function, whose `model` label is empty. With tools, one client request can make several requests to xAI.

The latency metric does not show how long a streamed request, or a row of the `ai` SQL function, waited for its turn or for xAI to start its answer. Measure the latency in the client, or the duration of the query, to detect requests that queue in the runtime.

[Task history](../../../reference/task_history.md) records an `ai_completion` task for each chat completion sent to xAI, below the `ai_chat` or `ai` task that caused it.

## Troubleshooting

| Symptom | Likely cause | Resolution |
| --- | --- | --- |
| The model does not load, and `/v1/ready` returns `503` | xAI is unreachable, refuses the key, or does not serve the model in `from`. | Read the cause in the log, or in `error_message` from [`/v1/models?status=true`](../../../api/HTTP/get-models). |
| `/v1/responses` returns `503` with `is unavailable via /v1/responses`, and chat completions work | xAI refused the check of its Responses API when the model loaded. | Restart the runtime once xAI answers. |
| Requests return `402` or `429` | The account is out of credits, or over its limit. The message is xAI's. | Add credits or raise the limit at xAI, or retry with a backoff. See [Errors](./index.md#errors). |
| Latency rises under load, and xAI is not slow | More than 4 requests at once are waiting in the runtime. | Stream responses, or add runtime replicas. |
| `ai` over many rows is slow | The budget for the model's tier. | Set `requests_per_minute_limit`. |
