---
title: 'Google Vertex AI Model Deployment Guide'
sidebar_label: 'Deployment Guide'
description: 'Operating guide for Gemini models on Vertex AI in production: credentials, quota, readiness, sizing, metrics, and troubleshooting.'
sidebar_position: 10
pagination_prev: null
pagination_next: null
tags:
  - models
  - observability
---

Production operating guide for Gemini models served by Google Vertex AI through the `google` model provider. Read the [limitations](./index.md#limitations) first: they rule out tool use.

## Authentication and Secrets

Spice signs in as a Google Cloud service account and exchanges its key for short-lived access tokens. Set one of:

| Parameter | Use it when |
| --- | --- |
| `google_service_account_key` | The key comes from a [secret store](../../secret-stores/index.md). |
| `google_service_account_path` | The key is a file, such as a mounted Kubernetes secret. |
| `google_application_default_credentials: true` | `GOOGLE_APPLICATION_CREDENTIALS` names the key file. |

```yaml
models:
  - from: google:gemini-2.5-pro
    name: gemini
    params:
      google_project: my-gcp-project
      google_location: us-central1
      google_service_account_key: ${secrets:GCP_SERVICE_ACCOUNT_KEY}
```

Each option takes a service account key. The metadata server of Compute Engine, GKE and Cloud Run is not used, so an attached service account is not enough.

Give the service account the [Vertex AI User role](https://cloud.google.com/vertex-ai/docs/general/access-control) (`roles/aiplatform.user`) on the project in `google_project`, and nothing more.

Spice replaces an access token 60 seconds before it expires. When the exchange fails, Spice logs `GCP service account token refresh failed` and tries again. Requests keep using the last token until it expires, and `/v1/ready` does not change, so alert on that log line.

To rotate the key, add the new key to the service account, update the secret or file, restart each runtime, check that requests succeed, and then delete the old key. Delete a leaked key at once.

Allow outbound HTTPS from every runtime that serves the model to:

- `oauth2.googleapis.com`, or the host of `token_uri` in the key, for access tokens
- `<location>-aiplatform.googleapis.com`, or `aiplatform.googleapis.com` when `google_location` is `global`

## Quota

Vertex AI limits requests by its [quotas](https://cloud.google.com/vertex-ai/generative-ai/docs/quotas) for the project and region. Spice paces only the requests it makes itself for rows:

| Requests | Paced by Spice |
| --- | --- |
| `/v1/chat/completions` | No. Spice sends each request to Vertex AI as it arrives. |
| [`ai` SQL function](../../../reference/sql/ai.md) | Yes, by two limits on each model. |

| Parameter | Limits | Default |
| --- | --- | --- |
| `max_concurrency` | Requests at once | `30` |
| `requests_per_minute_limit` | Requests a minute | `300` for a model with `flash` in its ID, `150` for any other |

Raising one does not raise the other. A minute's requests can go out at once, and the rest then follow at the rate of the limit. The defaults are fixed in Spice and can differ from the project's quota.

Both apply to each model in each runtime, so models and replicas that share a project can together exceed its quota. To limit chat traffic, limit it in the application or in a gateway in front of Spice.

Spice does not retry a request that Vertex AI refuses, and does not pass on a `Retry-After` header. Retry from the client, with a backoff. Every refusal is returned as `500`, so read the status from the message: `API request failed with status 429`.

## Loading and Readiness

When a model loads, Spice sends it one short chat request, which Google bills. It checks the credential, the model, and the network path. `/v1/ready` returns `503` until every model has loaded. See [Model Loading and Readiness](../index.md#model-loading-and-readiness) for how a failed load is retried.

A failure at Vertex AI after the model has loaded does not change readiness. Requests fail until Vertex AI recovers, and the next request then succeeds without a restart. Alert on `llm_failures` to detect it.

## Sizing

- **CPU and memory**: the runtime forwards requests and holds no model weights. Size it for the datasets and queries it serves.
- **Timeouts**: Spice waits up to 10 seconds to connect and 5 minutes for a whole answer. A streamed answer that takes longer is cut off with an error. These limits are not configurable.
- **SQL over many rows**: `ai` sends one request for each row. At 150 requests a minute, 6,000 rows take about 40 minutes. Set `requests_per_minute_limit` to what the project allows.

## Monitoring

| Metric | Type | Description |
| --- | --- | --- |
| `llm_requests` | Counter | Requests to the model. |
| `llm_failures` | Counter | Requests that failed. |
| `llm_internal_request_duration_ms` | Histogram | Request latency. |
| `llm_prompt_tokens_total` | Counter | Prompt tokens. |
| `llm_completion_tokens_total` | Counter | Completion tokens. |

A streamed answer adds to `llm_requests` and the token metrics once for each chunk that reports usage. Use Google's billing data for cost.

[Task history](../../../reference/task_history.md) records chat requests, with the error of a failed one that was not streamed.

## Troubleshooting

| Symptom | Likely cause | Resolution |
| --- | --- | --- |
| The model does not load, and `/v1/ready` returns `503` | Google refuses the key, the service account has no access, or the region does not serve the model. | Read the cause in the log, or in `error_message` from [`/v1/models?status=true`](../../../api/HTTP/get-models). |
| `is not a valid GCP project id` or `is not a valid GCP region` at load | `google_project` or `google_location` has capital letters, dots or slashes. | Use the project's ID, not its name, and a region such as `us-central1`. |
| `500` with `status 429` in the message | Vertex AI has no shared capacity to spare, or the project is over a quota. | Retry with a backoff, and spread requests out. See [Google's guidance](https://cloud.google.com/vertex-ai/generative-ai/docs/provisioned-throughput/error-code-429): raising a quota helps only a model that has one. |
| `ai` over many rows is slow | The model's limit of requests a minute. | Set `requests_per_minute_limit`. |
| `500` with `status 403` in the message | The service account lost its role, or the Vertex AI API is disabled. | Grant `roles/aiplatform.user`, and enable the API in the project. |
| `500` with `Please use a valid role` in the message | The conversation holds a tool call. | See [Limitations](./index.md#limitations). |
