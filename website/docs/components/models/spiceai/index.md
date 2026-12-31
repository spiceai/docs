---
title: 'Spice Cloud Platform'
description: 'Instructions for using language models served by the Spice.ai Cloud Platform with Spice.'
sidebar_label: 'Spice Cloud Platform'
sidebar_position: 6
---

To use a large language model served by the Spice.ai Cloud Platform AI gateway — or by another Spice runtime — specify the `spice.ai` path in the `from` field and the associated `spiceai_api_key` parameter.

| Param              | Description                                                                                                                                            | Default                    |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------- |
| `spiceai_api_key`  | The API key for the Spice.ai Cloud Platform, or for the Spice runtime serving the model. **Required** when the endpoint is the Spice.ai Cloud Platform. | -                          |
| `spiceai_endpoint` | The endpoint serving the model: the Spice.ai Cloud Platform, or another Spice runtime.                                                                  | `https://data.spiceai.io`  |

Example:

```yaml
models:
  - from: spice.ai:openai/gpt-4o
    name: cloud_llm
    params:
      spiceai_api_key: ${secrets:SPICEAI_API_KEY}
```

## `from` Format

The `from` field is the source prefix — `spice.ai` or `spiceai` — followed by a `:` or `/` separator and the model identifier:

- `spice.ai:openai/gpt-4o`
- `spice.ai/openai/gpt-4o`
- `spiceai:openai/gpt-4o`
- `spiceai/openai/gpt-4o`

All four forms resolve to the same model identifier, `openai/gpt-4o`. Both spellings of the prefix are accepted so that a `from` reads the same whether it names a model or a [dataset](../../data-connectors/spiceai/index.md).

Model identifiers take the form `<provider>/<model>` (for example `openai/gpt-4o` or `anthropic/claude-3-5-sonnet`); the identifiers available depend on what the endpoint serves. A `from` that names only the prefix (e.g. `from: spice.ai` or `from: spice.ai:`) carries no model identifier and fails to load.

## Connecting to Another Spice Runtime

Because the model is reached over an OpenAI-compatible HTTP API, `spiceai_endpoint` can point at another Spice runtime instead of the Cloud Platform. The endpoint is the root of the deployment — the OpenAI-compatible API is served under `/v1`, and an endpoint that already names `/v1` is used as-is.

```yaml
models:
  - from: spice.ai:openai/gpt-4o
    name: upstream_llm
    params:
      spiceai_endpoint: http://localhost:8090
```

An API key is optional for a self-hosted Spice runtime, which may not have authentication enabled. The Spice.ai Cloud Platform always authenticates, so omitting `spiceai_api_key` when the endpoint resolves to the Cloud Platform is rejected at load time.

## Limitations

- **Loading the model sends a chat completion.** To check the endpoint, Spice sends one chat completion to the model when it loads (the message `Respond with 'ok'`, with a limit of 300 tokens). It is a real inference request, served by the endpoint like any other.
- **A model loads only once the endpoint answers.** When the endpoint is unreachable, or rejects the API key, the model fails to load: `/v1/ready` reports `not ready`, and a request to the model returns an error that names the cause. The model is still listed by `/v1/models`. Spice retries the load, and serves the model as soon as a retry succeeds.
- **Chat Completions requests are forwarded as sent.** Spice replaces `model` with the model identifier from `from` and sends every other field unchanged, including `tools`, `tool_choice`, `response_format`, `n`, `seed`, `logprobs`, `reasoning_effort`, and image parts. Which of them take effect depends on the model the endpoint serves.
- **The Responses API is served by translation.** Spice answers `/v1/responses` by translating each request into a chat completion for the endpoint, even when the endpoint serves `/v1/responses` itself. Requests that use `previous_response_id`, `conversation`, `background: true`, or `input_file` content are refused with a `400` that names the field. Hosted tools, such as `web_search`, are left out of the request: the response is returned without them, and the runtime logs a warning. To use the stored state or hosted tools of the Responses API, use a model whose provider serves it natively (`from: openai`, `from: azure`, or `from: xai`).

- **Some endpoint errors reach the client with a different status.** When the endpoint refuses a chat completion, the client receives the endpoint's message. A `401`, `402`, `403`, `404`, or `429` keeps its status. A `408`, `409`, or `425` becomes a `500`, which clients retry, and any other `4xx` becomes a `400`. When the error names a kind that Spice recognizes, that kind sets the status instead: an exhausted OpenAI quota, sent as a `429`, becomes a `402`. The endpoint's `Retry-After` header is not passed on.

- **An endpoint that gives no answer is a `500`.** When the endpoint cannot be reached, times out, or sends a response that Spice cannot read, a chat completion returns a `500` whose `error` names the model and the cause. When the endpoint of a model that has loaded stops answering, `/v1/messages`, the Gemini API, `/v1/nsql` without streaming, `/v1/decisions`, and `ai()` give the same message, and their status codes are unchanged. A model that never loaded fails as described above instead, and a query that reaches `runtime.query.timeout` first fails with the query timeout. A failure after a response has started can still end it without the message; for `ai()`, the SQL response then ends early. v2.4.x and v2.5.0-rc.1 pass on the transport error from those of these APIs they serve. Once a streamed answer has started, its status is already `200`: a later failure arrives as an error event in the stream, which then ends without `data: [DONE]`.

:::note

The `spice.ai` model source serves large language models only. Support for loading and serving traditional machine learning (ONNX) models was removed in v2.2 — see [Machine Learning Models](../../../features/machine-learning-models/index.md).

:::

## Deployment

For authentication, rate limits, sizing, and monitoring in production, see the [Deployment Guide](./deployment.md).
