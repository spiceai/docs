---
title: 'Anthropic Model Deployment Guide'
sidebar_label: 'Deployment Guide'
description: 'Operating guide for Anthropic models in production: credentials, rate limits, readiness, sizing, metrics, and troubleshooting.'
sidebar_position: 10
pagination_prev: null
pagination_next: null
tags:
  - models
  - observability
---

Production operating guide for Claude models served by Anthropic through the `anthropic` model provider.

## Authentication and Secrets

Set one credential for each model, loaded from a [secret store](../../secret-stores/index.md):

| Credential | Parameters | Use it when |
| --- | --- | --- |
| Workload identity federation | `anthropic_federation_rule_id`, `anthropic_organization_id`, `anthropic_service_account_id` | The runtime has an identity on its platform. No Anthropic API key is stored with Spice. See [Workload Identity Federation](./index.md#workload-identity-federation). |
| API key | `anthropic_api_key` | Any other deployment. Add `anthropic_workspace_id` for a key that is not scoped to one workspace. |

```yaml
models:
  - from: anthropic:claude-sonnet-4-6
    name: claude
    params:
      anthropic_api_key: ${secrets:ANTHROPIC_API_KEY}
```

Name the model in `from` rather than relying on the default, so that an upgrade of Spice does not change the model. Anthropic [retires models](https://platform.claude.com/docs/en/about-claude/model-deprecations), so plan to change the model before its retirement date.

Allow outbound HTTPS to `api.anthropic.com` from every runtime that serves the model, or to the host in `endpoint` when the model uses a gateway.

## Rate Limits

Anthropic limits [requests and tokens a minute](https://platform.claude.com/docs/en/api/rate-limits) for each organization. Spice paces only the requests it makes itself for rows and decisions:

| Requests | Paced by Spice |
| --- | --- |
| `/v1/chat/completions` and `/v1/messages` | No. Spice sends each request to Anthropic as it arrives. |
| [`ai` SQL function](../../../reference/sql/ai.md) and [decisions](../../../features/large-language-models/decisions.md) | Yes, by `anthropic_usage_tier` |

| `anthropic_usage_tier` | At once | Requests a minute |
| --- | --- | --- |
| `1` | 10 | 50 |
| `2`, or not set | 50 | 1,000 |
| `3` | 100 | 2,000 |
| `4` | 200 | 4,000 |

These values are fixed in Spice and can differ from the limits of the account. Set `max_concurrency` and `requests_per_minute_limit` on the model to replace them. They count requests, not tokens, and apply to each model in each runtime, so models and replicas that share an organization can together exceed its limit.

To limit chat traffic, limit it in the application or in a gateway in front of Spice.

Spice does not retry a request that Anthropic refuses, and does not pass on Anthropic's `Retry-After` header. Retry from the client, with a backoff:

| Anthropic answers | `/v1/chat/completions` returns | `/v1/messages` returns |
| --- | --- | --- |
| `429`, over a limit | `429` | `429` |
| `529`, overloaded | `500` | `529` |

A streamed chat completion starts with `200`, so these errors arrive in an SSE `error` event.

## Loading and Readiness

When a model loads, Spice sends it one short chat request, of at most 100 output tokens, which Anthropic bills. It checks the credential, the model, and the network path. `/v1/ready` returns `503` until every model has loaded. Spice [retries a failed load in the background](../index.md#model-loading-and-readiness), so a cause fixed at Anthropic needs no restart.

A failure at Anthropic after the model has loaded does not change readiness. Requests fail until Anthropic recovers, and the next request then succeeds without a restart. Alert on `llm_failures` to detect it.

## Sizing

- **CPU and memory**: the runtime forwards requests and holds no model weights. Size it for the datasets and queries it serves.
- **Timeouts and response size**: see [Hosted Model Endpoint Timeouts and Response Limits](../index.md#hosted-model-endpoint-timeouts-and-response-limits).
- **SQL over many rows**: `ai` sends one request for each row. At tier 1, 6,000 rows take about 2 hours at 50 requests a minute. Set `anthropic_usage_tier` or `requests_per_minute_limit` to what the account allows.

## Monitoring

| Metric | Type | Description |
| --- | --- | --- |
| `llm_requests` | Counter | Requests to the model. |
| `llm_failures` | Counter | Requests that failed. |
| `llm_internal_request_duration_ms` | Histogram | Request latency. |
| `llm_prompt_tokens_total` | Counter | Prompt tokens. |
| `llm_completion_tokens_total` | Counter | Completion tokens. |

Each metric carries a `model` label with the model's name, except for requests from the `ai` SQL function, whose `model` label is empty. Requests to `/v1/messages` also carry `messages_api="true"`, so add both series for the total of a model.

[Task history](../../../reference/task_history.md) records chat and Messages API requests, with the error of a failed one. A streamed chat completion that fails is the exception: its row has no `error_message`, so use `llm_failures` and the runtime log to find it. Requests to `/v1/messages/count_tokens` are not recorded.

## Troubleshooting

| Symptom | Likely cause | Resolution |
| --- | --- | --- |
| The model does not load, and `/v1/ready` returns `503` | Anthropic is unreachable, refuses the credential, or does not serve the model in `from`. | Read the cause in the log, or in `error_message` from [`/v1/models?status=true`](../../../api/HTTP/get-models). |
| Requests return `429` | The organization is over a limit. The message is Anthropic's. | Retry with a backoff, limit the application's requests, or raise the limit at Anthropic. |
| Requests return `500` or `529` with `overloaded_error` | Anthropic is overloaded. | Retry with a backoff. |
| Requests return `400` and name `temperature` or `top_p` | The model does not accept the parameter. | Remove it from the request and from the model's `params`, or use a model that accepts it. |
| `ai` over many rows is slow | The budget for the model's tier. | Set `anthropic_usage_tier` or `requests_per_minute_limit`. |
