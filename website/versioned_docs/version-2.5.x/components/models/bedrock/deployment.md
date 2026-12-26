---
title: 'Amazon Bedrock Model Deployment Guide'
sidebar_label: 'Deployment Guide'
description: 'Operating guide for Amazon Bedrock models in production: credentials, rate limits, retries, readiness, sizing, metrics, and troubleshooting.'
sidebar_position: 10
pagination_prev: null
pagination_next: null
tags:
  - models
  - observability
---

Production operating guide for chat models served by Amazon Bedrock through the `bedrock` model provider. For embedding models, see the [Amazon Bedrock Embedding Deployment Guide](../../embeddings/bedrock/deployment.md).

## Authentication and Permissions

Run Spice with an IAM role from its platform, so that no AWS access key is stored with it. [Workload Identity](./index.md#workload-identity) covers each platform. On Amazon EKS, or with an OIDC token file, the Spicepod needs no access key:

```yaml
models:
  - from: bedrock:us.amazon.nova-lite-v1:0
    name: nova
    params:
      aws_region: us-east-1
      aws_iam_role_source: metadata
```

An access key pair takes precedence over the role, and Spice also loads one from the `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` environment variables. Leave both unset on these platforms. In GitHub Actions, omit `aws_iam_role_source` and keep the variables, because `configure-aws-credentials` passes the role's temporary credentials in them. When a model loads, the log names the source of its credentials.

Grant the role `bedrock:InvokeModel` and `bedrock:InvokeModelWithResponseStream` on the models it uses. Without the second, only streamed requests fail. An inference profile and a guardrail each need further permissions. See [Required IAM Permissions](./index.md#required-iam-permissions).

Allow outbound HTTPS to `bedrock-runtime.<region>.amazonaws.com`, and to AWS STS when the credentials come from a web identity token. In a private network, use an [interface VPC endpoint for Bedrock Runtime](https://docs.aws.amazon.com/bedrock/latest/userguide/vpc-interface-endpoints.html).

## Rate Limits

Amazon Bedrock limits [requests and tokens a minute](https://docs.aws.amazon.com/bedrock/latest/userguide/quotas.html) for each account, Region, and model. Spice limits its own requests, for each model in each runtime:

| Requests | At once | A minute | Change it with |
| --- | --- | --- | --- |
| `/v1/chat/completions` | 40 | About 750 | These limits are fixed |
| [`ai` SQL function](../../../reference/sql/ai.md) and [decisions](../../../features/large-language-models/decisions.md) | 20 | 800 | `max_concurrency` and `requests_per_minute_limit` on the model |

Requests over a limit wait. The limits count requests, not tokens, and runtimes that share an AWS account can together exceed its quota. Use a [cross-region inference profile](https://docs.aws.amazon.com/bedrock/latest/userguide/cross-region-inference.html) for more throughput than one Region gives.

## Retries and Errors

| Amazon Bedrock answers | Spice | `/v1/chat/completions` returns |
| --- | --- | --- |
| `ThrottlingException` | Sends the request again up to 10 times, with growing delays, for about four minutes | `429` if Bedrock still throttles it |
| `InternalServerException`, `ServiceUnavailableException`, or `ModelNotReadyException` | Sends the request up to 3 times within a second | `500` |
| No connection | Sends the request up to 3 times within a second | `500` |
| `AccessDeniedException` | Does not retry | `403`, with the permission to grant |
| Rejected or expired credentials | Does not retry | `401`, with the parameters to change |
| `ValidationException` | Does not retry | `400` |
| `ResourceNotFoundException` | Does not retry | `404` |

A throttled request holds one of the 40 places while it waits, so a model that stays throttled also delays the requests behind it.

Set a timeout in the client. Spice waits for a slow answer from Bedrock and does not end the request itself.

## Loading and Readiness

When a model loads, Spice sends it one short chat request, of at most 100 output tokens, which AWS bills. It checks the credentials, the permission, the model, and the network path. `/v1/ready` returns `503` until every model has loaded. Spice [retries a failed load in the background](../index.md#model-loading-and-readiness), so a cause fixed at AWS needs no restart.

A failure at Bedrock after the model has loaded does not change readiness. Requests fail until Bedrock recovers, and the next request then succeeds without a restart. Alert on `llm_failures` to detect it.

## Sizing

- **CPU and memory**: the runtime forwards requests and holds no model weights. Size it for the datasets and queries it serves.
- **Chat throughput**: with 40 requests at once, a model that answers in 2 seconds serves about 20 requests a second in a burst, and then about 750 a minute. Add runtimes to serve more, within the AWS quota.
- **SQL over many rows**: `ai` sends one request for each row. At 800 requests a minute, 6,000 rows take about 8 minutes. Set `requests_per_minute_limit` to what the AWS quota allows.

## Monitoring

| Metric | Type | Description |
| --- | --- | --- |
| `llm_requests` | Counter | Requests to the model. |
| `llm_failures` | Counter | Requests that failed. |
| `llm_internal_request_duration_ms` | Histogram | Request latency, with the time a request waits for a limit or a retry. |
| `llm_prompt_tokens_total` | Counter | Prompt tokens. |
| `llm_completion_tokens_total` | Counter | Completion tokens. |

Each metric carries a `model` label with the model's name, except for requests from the `ai` SQL function, whose `model` label is empty. Throttled attempts are not counted, so a rise in latency without failures can mean that Bedrock is throttling. Amazon CloudWatch reports them as [`InvocationThrottles`](https://docs.aws.amazon.com/bedrock/latest/userguide/monitoring.html).

[Task history](../../../reference/task_history.md) records chat requests, with the error of a failed one.

## Troubleshooting

| Symptom | Likely cause | Resolution |
| --- | --- | --- |
| The model does not load, and `/v1/ready` returns `503` | Bedrock is unreachable, or refuses the credentials, the permission, or the model ID. | Read the cause in the log, or in `error_message` from [`/v1/models?status=true`](../../../api/HTTP/get-models). |
| The message is only `dispatch failure` | Spice could not connect to Bedrock. | Check `aws_region`, DNS, and outbound HTTPS to the Bedrock Runtime endpoint. |
| Only streamed requests return `403` | The role lacks `bedrock:InvokeModelWithResponseStream`. | Add the permission. |
| Loading fails with a `ValidationException` about on-demand throughput | The model is served only through an inference profile. | Use the [inference profile ID](./index.md#inference-profile-for-models-without-on-demand-throughput) in `from`. |
| Requests take minutes, then return `429` | The account is over its Bedrock quota. | Request a higher quota, use a cross-region inference profile, or send fewer requests. |
| `ai` over many rows is slow | The default limit of 800 requests a minute. | Set `max_concurrency` and `requests_per_minute_limit`. |
