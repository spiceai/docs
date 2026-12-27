---
title: 'Azure OpenAI Model Deployment Guide'
sidebar_label: 'Deployment Guide'
description: 'Operating guide for Azure OpenAI models in production: credentials, rate limits, readiness, sizing, metrics, and troubleshooting.'
sidebar_position: 10
pagination_prev: null
pagination_next: null
tags:
  - models
  - observability
---

Production operating guide for models served by an Azure OpenAI resource through the `azure` model provider.

## Authentication and Secrets

Give each model one credential:

| Credential | Parameters | Use it when |
| --- | --- | --- |
| Identity of the environment | None | The runtime runs on AKS with workload identity, or on an Azure service with a managed identity. See [AKS Workload Identity](./index.md#aks-workload-identity). |
| Workload identity federation | `azure_tenant_id`, `azure_client_id` | The runtime has an identity on another platform. No Azure OpenAI key is stored with Spice. See [Workload Identity Federation](./index.md#workload-identity-federation). |
| API key | `azure_api_key` | Any other deployment. Load the key from a [secret store](../../secret-stores/index.md). |

Avoid `azure_entra_token` in production: Spice does not renew the token, so requests fail once it expires.

```yaml
models:
  - from: azure:gpt-4o-mini
    name: gpt
    params:
      endpoint: https://my-resource.openai.azure.com
      azure_api_version: 2024-10-21
      azure_deployment_name: my-deployment
      azure_api_key: ${secrets:AZURE_OPENAI_API_KEY}
```

- **Name the underlying model in `from`**, not the deployment. Spice reads the name to choose request parameters, such as `max_completion_tokens` for a reasoning model on an older API version. Put the deployment in `azure_deployment_name`.
- **Set `azure_api_version`.** There is no default, and the model does not load without it.
- **Leave out line breaks** at the end of the key, and the slash at the end of `endpoint`. See [Limitations](./index.md#limitations).

Allow outbound HTTPS to the host in `endpoint` from every runtime that serves the model. With an Entra identity, also allow the [authority of the Azure cloud](./index.md#workload-identity-federation).

## Rate Limits

Azure limits [tokens and requests a minute](https://learn.microsoft.com/azure/ai-services/openai/quotas-limits) for each deployment. Spice also limits what it sends:

| Requests | At once | Requests a minute | Can be changed |
| --- | --- | --- | --- |
| `/v1/chat/completions` and `/v1/responses` | 4 | 500, after a burst of 500 | No |
| [`ai` SQL function](../../../reference/sql/ai.md) and [decisions](../../../features/large-language-models/decisions.md) | 50 | 5,000 for a model whose name contains `mini` or `nano`, 1,000 for any other | With `max_concurrency` and `requests_per_minute_limit` |

A request over a Spice limit waits; it does not fail. A streamed response counts towards the 4 only until Azure starts to answer, so more than 4 streams can be open at once. Requests from the `ai` function and from decisions pass through both limits, and `ai` streams its answers, so `max_concurrency` limits how many are open while the limit of 4 still applies to those that wait for an answer to start.

The limits apply to each model in each runtime. Models and replicas that share a deployment can together exceed its quota. To serve more than 4 chat requests at once without streaming, run more replicas.

A refusal of a `/v1/chat/completions` or `/v1/responses` request, before Spice has started its response, reaches the client with the endpoint's message and a status mapped from the endpoint's, as for [OpenAI models](../openai/deployment.md#retry-behavior), also when a gateway in front of Azure answers with plain text. A refusal after a streamed response has started reaches the client as an error event in the stream.

When Azure refuses a request with `429`, Spice does not retry `/v1/chat/completions` requests or the `ai` function, and does not pass on Azure's `Retry-After` header. Retry from the client, with a backoff. The SQL decision functions, such as `ai_classify`, [make up to 3 attempts](../../../features/large-language-models/decisions.md) for each row before the query fails.

## Loading and Readiness

When a model loads, Spice sends its deployment one short request, of at most 300 output tokens, which Azure bills. It checks the credential, the deployment, the API version, and the network path. `/v1/ready` returns `503` until every model has loaded. Spice [retries a failed load in the background](../index.md#model-loading-and-readiness), so a cause fixed in Azure needs no restart.

A failure in Azure after the model has loaded does not change readiness. Requests fail until Azure recovers, and the next request then succeeds without a restart. Alert on `llm_failures` to detect it.

## Sizing

- **CPU and memory**: the runtime forwards requests and holds no model weights. Size it for the datasets and queries it serves.
- **Timeouts and response size**: see [Hosted Model Endpoint Timeouts and Response Limits](../index.md#hosted-model-endpoint-timeouts-and-response-limits).
- **SQL over many rows**: `ai` sends one request for each row. At most 4 wait for Azure to start its answer at a time, so a slow deployment slows the query.

## Monitoring

| Metric | Type | Description |
| --- | --- | --- |
| `llm_requests` | Counter | Requests to the model. |
| `llm_failures` | Counter | Requests that failed. |
| `llm_internal_request_duration_ms` | Histogram | Request latency. |
| `llm_prompt_tokens_total` | Counter | Prompt tokens. |
| `llm_completion_tokens_total` | Counter | Completion tokens. |

Each metric carries a `model` label with the model's name, except for requests from the `ai` SQL function, whose `model` label is empty. Requests to `/v1/responses` also carry `responses_api="true"`, so add both series for the total of a model.

[Task history](../../../reference/task_history.md) records each request, with the error of a failed one. A streamed answer that fails is the exception: its row has no `error_message`, so use `llm_failures` and the runtime log to find it.

## Troubleshooting

| Symptom | Likely cause | Resolution |
| --- | --- | --- |
| The model does not load, and the cause is `Resource not found` | `azure_api_version` is not set, `endpoint` ends in a slash, or the model sets `responses_api: enabled`. | Correct the parameter. See [Limitations](./index.md#limitations). |
| The model does not load, and the cause is `The API deployment for this resource does not exist` | `azure_deployment_name`, or the model name used in its place, is not a deployment of the resource. | Set `azure_deployment_name` to the name on the resource's deployments page. A new deployment can take a few minutes. |
| The model does not load, and the cause names an invalid subscription key | The key belongs to another resource, or was rotated. | Update the secret, and check that `endpoint` is the same resource. |
| Requests return `429` | The deployment is over its quota. The message is Azure's. | Retry with a backoff, or raise the deployment's quota in Azure. |
| Requests return `400` with the code `content_filter` | Azure's content filter refused the prompt. | Change the prompt, or the deployment's content filter. |
| Chat requests are slow under load, and Azure reports low latency | More than 4 requests wait for the model in one runtime. | Stream the responses, or add replicas. |
