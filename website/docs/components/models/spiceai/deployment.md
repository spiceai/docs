---
title: 'Spice Cloud Platform Model Deployment Guide'
sidebar_label: 'Deployment Guide'
description: 'Operating guide for spice.ai models in production: topology, API keys, request pacing, readiness, metrics, and troubleshooting.'
sidebar_position: 10
pagination_prev: null
pagination_next: null
tags:
  - models
  - observability
---

Production operating guide for models served by the Spice.ai Cloud Platform, or by another Spice runtime, through the `spice.ai` model provider.

## Topology

A `spice.ai` model runs no inference in the runtime that defines it. The runtime forwards each chat completion to `spiceai_endpoint` and returns the answer. Two topologies are common:

- **Cloud Platform**: leave `spiceai_endpoint` unset. Requests go to `https://data.spiceai.io/v1`.
- **Spice to Spice**: set `spiceai_endpoint` to a Spice runtime that holds the provider keys or the GPUs. Many runtimes, such as sidecars, then use the model without a provider key of their own.

```yaml
# The runtime that serves applications
models:
  - from: spice.ai:assistant # the model's name in the central runtime's Spicepod
    name: assistant
    params:
      spiceai_endpoint: https://spice.internal.example.com:8090
      spiceai_api_key: ${secrets:SPICEAI_API_KEY}
```

[Tools](../../../features/large-language-models/tools.md) set on the model run in the runtime that defines it, so the `sql` tool queries that runtime's datasets. The endpoint receives the tool definitions and the tool results as part of the chat completion.

## Authentication and Secrets

| Endpoint | `spiceai_api_key` |
| --- | --- |
| Spice.ai Cloud Platform | Required. A model without a key fails to load. |
| Spice runtime with [`runtime.auth`](../../../api/auth/index.md) | One of that runtime's API keys. A read-only key is enough for chat completions. |
| Spice runtime without authentication | Leave unset. |

Spice sends the key in the `X-API-Key` header of every request. Load it from a [secret store](../../secret-stores/index.md), and use an `https://` endpoint for any runtime that is not on the same host, because the key and the prompts travel in each request.

## Rate Limits

Each `spice.ai` model sends at most 4 chat completions at once and 500 a minute to its endpoint. Requests beyond that wait in the runtime for their turn. A streamed request holds one of the 4 places only until the endpoint starts its response, so more than 4 streams can be open at once. These limits are not configurable, and each runtime applies its own, so size the endpoint's limit for the number of runtimes that share a key.

Spice does not retry a chat completion that the endpoint refuses. When the endpoint's own rate limit is reached, the client receives a `429` with the endpoint's message, without a `Retry-After` header. Retry from the client, with a backoff.

## Loading and Readiness

Spice sends one chat completion to each model when it loads, and `/v1/ready` returns `503` until the endpoint has answered it. In a Spice-to-Spice deployment, the runtimes that forward requests therefore become ready only after the central runtime is serving the model. They retry in the background, so no start order is needed. See [Model Loading and Readiness](../index.md#model-loading-and-readiness).

An endpoint that fails after the model has loaded does not change readiness. Requests to the model fail until the endpoint recovers, and the next request then succeeds without a restart. Alert on `llm_failures` to detect it.

## Sizing

- **CPU and memory**: the runtime forwards requests and holds no model weights. Size it for the datasets and queries it serves.
- **Response size and timeouts**: a response is limited to 256 MiB, and an endpoint has 10 seconds to accept a connection and 10 minutes to start its answer. See [Hosted Model Endpoint Timeouts and Response Limits](../index.md#hosted-model-endpoint-timeouts-and-response-limits).
- **Client timeouts**: a request that waits for one of the 4 places has not been sent yet. Set client timeouts to cover the wait as well as the model's answer.

## Monitoring

| Metric | Type | Description |
| --- | --- | --- |
| `llm_requests` | Counter | Requests to the model. |
| `llm_failures` | Counter | Requests that failed. |
| `llm_internal_request_duration_ms` | Histogram | Request latency, measured in this runtime. |
| `llm_prompt_tokens_total` | Counter | Prompt tokens, as the endpoint reports them. |
| `llm_completion_tokens_total` | Counter | Completion tokens, as the endpoint reports them. |

Each metric carries a `model` label with the model's name. With tools, one client request can make several requests to the endpoint.

[Task history](../../../reference/task_history.md) records an `ai_chat` task for each `/v1/chat/completions` request, with an `ai_completion` task for each request to the endpoint and a `tool_use::<tool>` task for each tool call beneath it.

## Troubleshooting

| Symptom | Likely cause | Resolution |
| --- | --- | --- |
| The model does not load: ``Missing `spiceai_api_key` `` | The endpoint is the Spice.ai Cloud Platform, and `spiceai_api_key` is not set, or references a secret that no secret store has. For a missing secret, the log also names the secret. | Set `spiceai_api_key`, or add the secret to the store. Restart Spice after a change to an environment variable or a `.env` file, which Spice reads only at startup. |
| The model does not load, and `/v1/ready` returns `503` | The endpoint is unreachable, rejects the key, or does not serve the model identifier in `from`. | Read the cause in the log, or in `error_message` from [`/v1/models?status=true`](../../../api/HTTP/get-models). For a Spice runtime, `from` must name a model in its Spicepod. |
| Chat completions return `429` | The endpoint's rate limit is reached. | Retry from the client with a backoff, or raise the endpoint's limit. |
| Latency rises under load, and the endpoint is not busy | More than 4 requests at once are waiting in the runtime. | Add runtime replicas, or stream responses. |
