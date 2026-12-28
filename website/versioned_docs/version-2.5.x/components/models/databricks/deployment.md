---
title: 'Databricks Model Deployment Guide'
sidebar_label: 'Deployment Guide'
description: 'Operating guide for Databricks models in production: credentials, rate limits, readiness, sizing, metrics, and troubleshooting.'
sidebar_position: 10
pagination_prev: null
pagination_next: null
tags:
  - models
  - databricks
  - observability
---

Production operating guide for language models served by [Databricks Mosaic AI Model Serving](https://docs.databricks.com/aws/en/machine-learning/model-serving/) through the `databricks` model provider. For Databricks tables, see the [Databricks Data Connector Deployment Guide](../../data-connectors/databricks/deployment.md).

## Authentication and Secrets

Give each model one credential:

| Credential | Parameters | Use it when |
| --- | --- | --- |
| Workload identity federation | `databricks_client_id`, with `databricks_oidc_token_filepath` or `databricks_token_audience` | The runtime's platform gives it an identity token, such as a Kubernetes service account token. No Databricks secret is stored with Spice. |
| Service principal | `databricks_client_id`, `databricks_client_secret` | Any other production deployment. Spice renews the token. |
| Personal access token | `databricks_token` | Development. Spice does not renew the token, so requests fail once it expires. |

Load every secret from a [secret store](../../secret-stores/index.md). A service principal needs the "Can Query" permission on the serving endpoint.

```yaml
models:
  - from: databricks:databricks-llama-4-maverick
    name: llama-4-maverick
    params:
      databricks_endpoint: dbc-a12cd3e4-56f7.cloud.databricks.com
      databricks_client_id: ${secrets:DATABRICKS_CLIENT_ID}
      databricks_client_secret: ${secrets:DATABRICKS_CLIENT_SECRET}
```

- **Name the serving endpoint in `from`**, after `databricks:`.
- **Set `databricks_endpoint` to the workspace's host name**, without `https://`. Spice always connects with TLS.

Open outbound HTTPS to the workspace from every runtime that serves the model.

## Choosing a Model

:::warning[Models that answer in content parts do not load]

Databricks returns the answer of some reasoning models, such as Claude with thinking, as a list of reasoning and text parts. Spice does not read such an answer. Before choosing a reasoning model, read the [limitations](./index.md#limitations).

:::

## Rate Limits

Databricks limits [requests and tokens for each model](https://docs.databricks.com/aws/en/machine-learning/foundation-model-apis/limits), and answers `429` over the limit. Spice limits only some of the requests it sends:

| Requests | At once | Requests a minute | Change it with |
| --- | --- | --- | --- |
| Chat requests from clients, such as `/v1/chat/completions` | No limit in Spice | No limit in Spice | Limit requests in the client |
| [`ai` SQL function](../../../reference/sql/ai.md) and [decisions](../../../features/large-language-models/decisions.md) | 10 | 500 | `max_concurrency`, `requests_per_minute_limit` |

A request over a Spice limit waits for its turn. With `tools`, a row of `ai` can send several requests to Databricks, and the limits count them as one. The limits apply to each model in each runtime, so models and replicas that share a workspace can together exceed its quota.

Spice does not retry a chat request that Databricks refuses. Retry from the client, with a backoff.

## Loading and Readiness

When a model loads, Spice sends one short chat request to the serving endpoint. This checks the credential, the endpoint's name, and the network path. `/v1/ready` returns `503` until every model has loaded. Spice [retries a failed load in the background](../index.md#model-loading-and-readiness), so a cause fixed in Databricks needs no restart.

An endpoint that scales to zero has to start before it answers this request. Keep at least one replica running for a model that must be ready soon after the runtime starts.

A failure in Databricks after the model has loaded does not change readiness. Requests fail until Databricks recovers, and the next request then succeeds without a restart. Alert on `llm_failures` to detect it.

## Sizing

- **CPU and memory**: the runtime forwards requests and holds no model weights. Size it for the datasets and queries it serves.
- **Timeouts and response size**: see [Hosted Model Endpoint Timeouts and Response Limits](../index.md#hosted-model-endpoint-timeouts-and-response-limits).
- **SQL over many rows**: `ai` sends one request for each row, and more for a model with `tools`. At 500 requests a minute, 6,000 rows take about 11 minutes after the first 500. Set `requests_per_minute_limit` to what the workspace allows.
- **Tools**: Databricks accepts at most [32 functions in a request](https://docs.databricks.com/aws/en/machine-learning/model-serving/function-calling). The tools Spice adds with `tools` count toward them.

## Monitoring

| Metric | Type | Description |
| --- | --- | --- |
| `llm_requests` | Counter | Requests to the model. |
| `llm_failures` | Counter | Requests that failed. |
| `llm_internal_request_duration_ms` | Histogram | Request latency. For a streamed request, only the time from the start of the answer to its end. |
| `llm_prompt_tokens_total` | Counter | Prompt tokens. |
| `llm_completion_tokens_total` | Counter | Completion tokens. |

Each metric carries a `model` label with the model's name, except for requests from the `ai` SQL function, whose `model` label is empty. With tools, one client request can make several requests to Databricks.

Streamed requests are [counted more than once](./index.md#limitations). For cost, read the usage that Databricks records.

[Task history](../../../reference/task_history.md) records an `ai_completion` task for each chat completion sent to Databricks, below the `ai_chat` or `ai` task that caused it.

## Troubleshooting

| Symptom | Likely cause | Resolution |
| --- | --- | --- |
| The model does not load, and the cause says `invalid type: sequence, expected a string` | The model answers in content parts. | Use a model that answers in plain text. See [Limitations](./index.md#limitations). |
| The model does not load, and the cause names a permission | The service principal may not query the serving endpoint. | Grant it "Can Query" on the endpoint. |
| Requests fail, and the log says `REQUEST_LIMIT_EXCEEDED` | The workspace's rate limit for the model is reached. | Retry with a backoff, or raise the limit in Databricks. |
| `ai` over many rows is slow | The limit of 500 requests a minute. | Set `requests_per_minute_limit`. |
