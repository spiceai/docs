---
title: 'Azure OpenAI Embedding Deployment Guide'
sidebar_label: 'Deployment Guide'
description: 'Operating guide for Azure OpenAI embedding models in production: credentials, rate limits, retries, sizing, metrics, and troubleshooting.'
sidebar_position: 10
pagination_prev: null
pagination_next: null
tags:
  - embeddings
  - azure
  - observability
---

Production operating guide for embedding models served by an Azure OpenAI resource through the `azure` embedding provider. For chat models, see the [Azure OpenAI Model Deployment Guide](../../models/azure/deployment.md).

## Authentication and Secrets

Give each embedding model one credential:

| Credential | Parameters | Use it when |
| --- | --- | --- |
| Identity of the environment | None | The runtime runs on AKS with workload identity, or on an Azure service with a managed identity. |
| Workload identity federation | `azure_tenant_id`, `azure_client_id` | The runtime has an identity on another platform. No Azure OpenAI key is stored with Spice. |
| API key | `azure_api_key` | Any other deployment. Load the key from a [secret store](../../secret-stores/index.md). |

See [Workload Identity Federation](./index.md#workload-identity-federation) for the first two. Avoid `azure_entra_token` in production: Spice does not renew the token, so requests fail once it expires.

```yaml
embeddings:
  - from: azure:text-embedding-3-small
    name: embeddings-model
    params:
      endpoint: https://my-resource.openai.azure.com
      azure_api_version: 2024-10-21
      azure_deployment_name: my-deployment
      azure_api_key: ${secrets:AZURE_OPENAI_API_KEY}
```

- **Name the underlying model in `from`**, not the deployment. Spice reads the vector size and the tokenizer from it. Put the deployment in `azure_deployment_name`.
- **Set `endpoint` and `azure_api_version`.** Neither has a default, and requests fail without them.
- **Leave out line breaks** at the end of the key, and the slash at the end of `endpoint`. See [Limitations](./index.md#limitations).

Open outbound HTTPS to the host in `endpoint` from every runtime that serves the model. With an Entra identity, also open it to the [authority of the Azure cloud](../../models/azure/index.md#workload-identity-federation).

## Choosing a Model

Vectors from different models, or of different sizes, cannot be compared. Changing the model later means embedding every stored row again, so decide on it before loading data.

## Rate Limits

Azure limits [tokens and requests a minute](https://learn.microsoft.com/azure/ai-services/openai/quotas-limits) for each deployment. Spice sends at most 4 requests at once to each embedding model, and at most 500 a minute after a burst of 500. No parameter changes these limits. A request over them waits; it does not fail.

Spice counts requests, not tokens. When it embeds a column, one request holds up to 256 texts or 512 KiB, so a refresh of a large dataset can exceed the deployment's token quota while it is within the request limits. The limits apply to each model in each runtime, so models and replicas that share a deployment can together exceed its quota.

## Retries

| Request | When Azure refuses it with `429` | When Azure answers `5xx`, or the connection fails |
| --- | --- | --- |
| A dataset column, a search query, or `embed()` | Up to 10 retries with backoff, over about four minutes, when the error's code is `429`. Not retried when the code is a name. | Up to 10 retries with backoff |
| `/v1/embeddings` | Not retried: the client receives `500` with Azure's message, whatever status Azure sent | Not retried: the client receives `500` |

:::warning[A refresh larger than the quota may never finish]

Azure can also send the code `RateLimitReached` or `too_many_requests` with HTTP `429`. Spice does not retry a request refused with one of these. A query that calls `embed()` or searches fails with Azure's message. A refresh fails and starts again from its first row, so a dataset that needs more tokens than the quota in one attempt does not load, and each attempt uses the quota again. The log repeats `Failed to load data for dataset … (code: RateLimitReached)`. Raise the deployment's quota so that one refresh fits.

:::

Spice does not read Azure's `Retry-After` header.

## Loading and Readiness

When an embedding model loads, Spice embeds the text `health` once, which Azure bills. It checks the credential, the deployment, the API version, and the network path. `/v1/ready` returns `503` until every embedding model has loaded. Spice retries a failed load in the background, so a cause fixed in Azure needs no restart.

A failure in Azure after the model has loaded does not change readiness. Queries that need a new embedding fail until Azure recovers, and an accelerated dataset serves the rows of its last successful refresh. Alert on `embeddings_failures` to detect it, and on failed SQL queries when they call `embed()`: the embedding metrics do not count its requests.

## Sizing

- **CPU and memory**: the runtime forwards requests and holds no model weights. Size it for the datasets and queries it serves.
- **Storage**: a vector of 1536 dimensions takes 6 KiB for each embedded text or chunk, and one of 3072 dimensions takes 12 KiB, before compression.
- **Long texts**: a text longer than the model's context window is refused, and Spice does not shorten it. Enable [chunking](../../../features/search/index.md) for columns with long texts.

## Monitoring

| Metric | Type | Description |
| --- | --- | --- |
| `embeddings_requests` | Counter | Requests to the embedding model. |
| `embeddings_failures` | Counter | Requests that failed. |
| `embeddings_internal_request_duration_ms` | Histogram | Request latency. |
| `embeddings_load_state` | Gauge | Load state: `1` is ready, `3` is error. |

Each metric carries a `model` label with the embedding model's name. [Task history](../../../reference/task_history.md) records each request as a `text_embed` task, with the error of a failed one.

The metrics and the `text_embed` tasks cover `/v1/embeddings` requests, dataset columns, and searches. They leave out the requests that the SQL `embed()` function makes. The query that calls `embed()` is recorded as a `sql_query` task, with the error when the call fails, and Azure's own metrics count its requests.

## Troubleshooting

| Symptom | Likely cause | Resolution |
| --- | --- | --- |
| The embedding model does not load, and the cause is `http error: builder error` | `endpoint` is not set. | Set `endpoint` to the resource's endpoint. |
| The embedding model does not load, and the cause is `Resource not found` | `azure_api_version` is not set, or `endpoint` ends in a slash. | Correct the parameter. |
| The embedding model does not load, and the cause is `The API deployment for this resource does not exist` | `azure_deployment_name`, or the model name used in its place, is not a deployment of the resource. | Set `azure_deployment_name` to the name on the resource's deployments page. A new deployment can take a few minutes. |
| The embedding model does not load, and the cause names an invalid subscription key | The key belongs to another resource, or was rotated. | Update the secret, and check that `endpoint` is the same resource. |
| A dataset does not load, and the log repeats `RateLimitReached` or `too_many_requests` | The refresh needs more than the deployment's quota. | See [Retries](#retries). |
| A dataset does not load, and the log names a `maximum context length` | A text is longer than the model accepts. | Enable chunking for the column. |
| A dataset does not load, and the error gives two vector sizes | `from` names another model than the deployment serves. | Correct `from`. See [Limitations](./index.md#limitations). |
