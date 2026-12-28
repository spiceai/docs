---
title: 'Databricks Embedding Deployment Guide'
sidebar_label: 'Deployment Guide'
description: 'Operating guide for Databricks embedding models in production: credentials, request limits, readiness, sizing, metrics, and troubleshooting.'
sidebar_position: 10
pagination_prev: null
pagination_next: null
tags:
  - embeddings
  - databricks
  - observability
---

Production operating guide for embedding models served by [Databricks Mosaic AI Model Serving](https://docs.databricks.com/aws/en/machine-learning/model-serving/) through the `databricks` embedding provider. For Databricks tables, see the [Databricks Data Connector Deployment Guide](../../data-connectors/databricks/deployment.md).

## Authentication and Secrets

Give each embedding model one credential:

| Credential | Parameters | Use it when |
| --- | --- | --- |
| Workload identity federation | `databricks_client_id`, with `databricks_oidc_token_filepath` or `databricks_token_audience` | The runtime's platform gives it an identity token, such as a Kubernetes service account token. No Databricks secret is stored with Spice. |
| Service principal | `databricks_client_id`, `databricks_client_secret` | Any other production deployment. Spice renews the token. |
| Personal access token | `databricks_token` | Development. Spice does not renew the token, so requests fail once it expires. |

Load every secret from a [secret store](../../secret-stores/index.md). A service principal needs the "Can Query" permission on the serving endpoint.

```yaml
embeddings:
  - from: databricks:databricks-gte-large-en
    name: gte-large-en
    params:
      databricks_endpoint: dbc-a12cd3e4-56f7.cloud.databricks.com
      databricks_client_id: ${secrets:DATABRICKS_CLIENT_ID}
      databricks_client_secret: ${secrets:DATABRICKS_CLIENT_SECRET}
```

- **Name the serving endpoint in `from`**, after `databricks:`.
- **Set `databricks_endpoint` to the workspace's host name**, without `https://`. Spice always connects with TLS.

Open outbound HTTPS to the workspace from every runtime that serves the model.

## Choosing a Model

Vectors from different models, or of different sizes, cannot be compared. Changing the model later means embedding every stored row again, so decide on it before loading data.

## Request Limits

:::warning[A dataset with more than 150 texts in a batch of rows does not load]

Databricks refuses a request with more than 150 texts for the embedding models it hosts, and Spice sends all the texts of a batch of rows, or their chunks, in one request. Before using the provider for a dataset column, read its [limitations](./index.md#limitations).

:::

Databricks also limits [requests for each model](https://docs.databricks.com/aws/en/machine-learning/foundation-model-apis/limits), and answers `429` over the limit. Spice does not retry an embedding request that Databricks refuses:

| Request | When Databricks answers `429` or `5xx` |
| --- | --- |
| A dataset column | The refresh fails, and starts again from its first row |
| A search query, or `embed()` | The query fails |
| `/v1/embeddings` | The client receives `500` |

## Loading and Readiness

When an embedding model loads, Spice embeds the text `health` once. This checks the credential, the serving endpoint, and the network path. `/v1/ready` returns `503` until every embedding model has loaded. Spice retries a failed load in the background, so a cause fixed in Databricks needs no restart.

A failure in Databricks after the model has loaded does not change readiness. Queries that need a new embedding fail until Databricks recovers, and an accelerated dataset serves the rows of its last successful refresh. Alert on `embeddings_failures` to detect it.

## Sizing

- **CPU and memory**: the runtime forwards requests and holds no model weights. Size it for the datasets and queries it serves.
- **Storage**: a vector of 1024 dimensions, the size `databricks-gte-large-en` returns, takes 4 KiB for each embedded text or chunk, before compression.
- **Long texts**: Spice does not shorten a text that is longer than the model's context window. Enable [chunking](../../../features/search/index.md) for columns with long texts. Each chunk counts toward the 150 texts of a request.

## Monitoring

| Metric | Type | Description |
| --- | --- | --- |
| `embeddings_requests` | Counter | Requests to the embedding model. |
| `embeddings_failures` | Counter | Requests that failed. |
| `embeddings_internal_request_duration_ms` | Histogram | Request latency. |
| `embeddings_load_state` | Gauge | Load state: `1` is ready, `3` is error. |

[Task history](../../../reference/task_history.md) records each request as a `text_embed` task, with the error of a failed one.

A query that calls `embed()` adds nothing to these metrics and no `text_embed` task. Its own `sql_query` task has the error when it fails.

## Troubleshooting

| Symptom | Likely cause | Resolution |
| --- | --- | --- |
| A dataset does not load, and the log says `exceeding 150 limit` | A batch of rows holds more than 150 texts. | See [Request Limits](#request-limits). |
| A dataset does not load, and the log repeats `REQUEST_LIMIT_EXCEEDED` | The workspace's rate limit for the model is reached. | Raise the limit, or embed fewer rows in each refresh. |
| The embedding model does not load, and the cause names a permission | The service principal may not query the serving endpoint. | Grant it "Can Query" on the endpoint. |
