---
title: 'Spice.ai Embedding Deployment Guide'
sidebar_label: 'Deployment Guide'
description: 'Operating guide for spice.ai embedding models in production: topology, API keys, request limits, retries, readiness, metrics, and troubleshooting.'
sidebar_position: 10
pagination_prev: null
pagination_next: null
tags:
  - embeddings
  - observability
---

Production operating guide for embedding models served by the Spice.ai Cloud Platform, or by another Spice runtime, through the `spiceai` embedding source.

## Topology

A `spice.ai` embedding model computes no vectors in the runtime that defines it. The runtime sends the texts to `spiceai_endpoint` and stores or returns the vectors it gets back. Two topologies are common:

- **Cloud Platform**: leave `spiceai_endpoint` unset. Requests go to `https://data.spiceai.io/v1`.
- **Spice to Spice**: set `spiceai_endpoint` to a Spice runtime that holds the provider keys or the model weights. Many runtimes, such as [sidecars](../../../deployment/architectures/cluster-sidecar.md), then use the model without a key or a copy of their own.

```yaml
# The runtime that serves applications
embeddings:
  - from: spice.ai:minilm # the model's name in the central runtime's Spicepod
    name: minilm
    params:
      spiceai_endpoint: https://spice.internal.example.com:8090
      spiceai_api_key: ${secrets:SPICEAI_API_KEY}
```

Every runtime that searches a dataset must embed queries with the model that embedded the rows. Vectors from different models cannot be compared, so changing the model behind a name in the central runtime means embedding every stored row again.

## Authentication and Secrets

| Endpoint | `spiceai_api_key` |
| --- | --- |
| Spice.ai Cloud Platform | Required. A model without a key fails to load. |
| Spice runtime with [`runtime.auth`](../../../api/auth/index.md) | One of that runtime's API keys. A read-only key is enough. |
| Spice runtime without authentication | Leave unset. |

Spice sends the key in the `X-API-Key` header of every request. Load it from a [secret store](../../secret-stores/index.md), and use an `https://` endpoint for any runtime that is not on the same host, because the key and the texts travel in each request.

## Request Limits and Retries

Each `spice.ai` embedding model sends at most 4 requests at once to its endpoint. It can send 500 in a burst, and then about 500 a minute; an idle model regains its burst at the same rate. A busy minute can therefore bring close to 1,000 requests from one model. Further requests wait in the runtime for their turn. These limits are not configurable, and each model in each runtime has its own, so size the endpoint for all the models and runtimes that share it. Spice splits the texts of a dataset column into requests of at most 256 texts and about 512 KiB.

What happens when the endpoint refuses a request depends on what sent it:

| Request | When the endpoint refuses it |
| --- | --- |
| A dataset column, a search query, or `embed()` | Spice sends it again up to 10 times, over about 4 minutes, and then fails the refresh or query. |
| `/v1/embeddings` | The client receives `500` at once, with the endpoint's message. Retry from the client, with a backoff. |

:::warning[A text the model cannot take is also retried]

A Spice runtime answers `500` for a text that its model's provider refuses, such as one longer than the model's context window. The runtime that sent the text cannot tell this from a failure that will clear, so a query or refresh with such a text waits for about 4 minutes before it fails. Enable [chunking](../../../features/search/index.md) for columns with long texts.

:::

## Loading and Readiness

When the model loads, Spice sends two short requests to the endpoint. `/v1/ready` returns `503` until every embedding model has loaded, so in a Spice-to-Spice deployment the runtimes that forward requests become ready only after the central runtime is serving the model. They retry in the background, so no start order is needed.

A load attempt retries for about 4 minutes before it logs that the model failed to load, also when the key is wrong or the endpoint does not serve the model. To check a new deployment without the wait, send a request to the endpoint itself with the same key and model name:

```bash
curl https://spice.internal.example.com:8090/v1/embeddings \
  -H "X-API-Key: $SPICEAI_API_KEY" -H "Content-Type: application/json" \
  -d '{"model": "minilm", "input": "hello"}'
```

An endpoint that fails after the model has loaded does not change readiness. Queries that need a new embedding fail until it recovers, and an accelerated dataset serves the rows of its last successful refresh. Alert on `embeddings_failures` to detect it, and on failed queries if they call `embed()`, which these metrics do not count.

## Sizing

- **CPU and memory**: the runtime forwards requests and holds no model weights. Size it for the datasets and queries it serves.
- **Storage**: a vector of 1,536 dimensions, the size `text-embedding-3-small` returns, takes 6 KiB for each embedded text or chunk, before compression.
- **Client timeouts**: a request that waits for one of the 4 places has not been sent yet. Set client timeouts to cover the wait as well as the answer.

## Monitoring

| Metric | Type | Description |
| --- | --- | --- |
| `embeddings_requests` | Counter | Requests to the embedding model. |
| `embeddings_failures` | Counter | Requests that failed. |
| `embeddings_internal_request_duration_ms` | Histogram | Request latency, measured in this runtime. |
| `embeddings_load_state` | Gauge | Load state: `1` is ready, `3` is error. |

[Task history](../../../reference/task_history.md) records each request as a `text_embed` task, with the error of a failed one. The central runtime records its own metrics and tasks for the same requests.

A request that the SQL `embed()` function makes adds nothing to `embeddings_requests` or `embeddings_failures` in this runtime, and has no `text_embed` task. The query itself is recorded as a `sql_query` task, with its error.

## Troubleshooting

| Symptom | Likely cause | Resolution |
| --- | --- | --- |
| The model does not load: ``Missing `spiceai_api_key` `` | The endpoint is the Spice.ai Cloud Platform, and `spiceai_api_key` is not set. | Set `spiceai_api_key`. |
| `/v1/ready` returns `503` for minutes, and the log repeats `failed deserialization of: Unauthorized` or `failed deserialization of: model not found`, or nothing | The endpoint is unreachable, rejects the key, or does not serve the model in `from`. | Send the request in [Loading and Readiness](#loading-and-readiness). For a Spice runtime, `from` must name an embedding model in its Spicepod. |
| Latency rises under load, and the endpoint is not busy | Requests are waiting in the runtime for one of the 4 places, or for the rate of 500 a minute. | Send several texts in one `/v1/embeddings` request, or add runtime replicas. |
| A query or refresh waits for about 4 minutes and then fails | The endpoint refuses the text, or is throttled or down for longer than that. | Read the reason in the error. Enable chunking for long texts. |
| `/v1/embeddings` returns `500` with `rate limit` in the message | The provider behind the endpoint is throttling. | Retry from the client with a backoff, or raise the provider's limit. |
