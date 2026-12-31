---
title: 'Amazon Bedrock Embedding Deployment Guide'
sidebar_label: 'Deployment Guide'
description: 'Operating guide for Amazon Bedrock embedding models in production: credentials, rate limits, retries, sizing, metrics, and troubleshooting.'
sidebar_position: 10
pagination_prev: null
pagination_next: null
tags:
  - embeddings
  - observability
---

Production operating guide for embedding models served by Amazon Bedrock through the `bedrock` embedding provider. For chat models, see the [Amazon Bedrock Model Deployment Guide](../../models/bedrock/deployment.md).

## Authentication and Permissions

Run Spice with an IAM role from its platform, so that no AWS access key is stored with it. [Workload Identity](../../models/bedrock/index.md#workload-identity) covers each platform. On Amazon EKS, or with an OIDC token file, the Spicepod needs no access key:

```yaml
embeddings:
  - from: bedrock:amazon.titan-embed-text-v2:0
    name: titan
    params:
      aws_region: us-east-1
      aws_iam_role_source: metadata
      dimensions: '1024'
```

An access key pair takes precedence over the role, and Spice also loads one from the `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` environment variables. Leave both unset on these platforms. In GitHub Actions, omit `aws_iam_role_source` and keep the variables, because `configure-aws-credentials` passes the role's temporary credentials in them. When a model loads, the log names the source of its credentials.

Grant the role `bedrock:InvokeModel` on the models it uses. See [Required IAM Permissions](./index.md#required-iam-permissions).

Allow outbound HTTPS to `bedrock-runtime.<region>.amazonaws.com`, and to AWS STS when the credentials come from a web identity token. In a private network, use an [interface VPC endpoint for Bedrock Runtime](https://docs.aws.amazon.com/bedrock/latest/userguide/vpc-interface-endpoints.html).

## Choosing a Model

Vectors from different models, or of different sizes, cannot be compared. Changing `from` or `dimensions` later means embedding every stored row again, so decide on them before loading data.

Set `from` to a model that Spice calls by its own ID: `amazon.titan-embed-text-v2:0`, a Cohere Embed model, or `amazon.nova-2-multimodal-embeddings-v1:0`. Do not use another Titan model: Spice sends its requests to Titan Text Embeddings V2 ([spiceai/spiceai#17746](https://github.com/spiceai/spiceai/issues/17746)).

## Rate Limits

Amazon Bedrock limits [requests and tokens a minute](https://docs.aws.amazon.com/bedrock/latest/userguide/quotas.html) for each account, Region, and model. Spice limits the requests of each embedding model in each runtime:

| Parameter | Default | Limits |
| --- | --- | --- |
| `max_concurrent_invocations` | `40` | Requests to Bedrock at once |
| `requests_per_min_limit` | `1500` | Requests to Bedrock a minute |

Each attempt that Spice sends counts once against `requests_per_min_limit`, so a request that Spice retries counts once for each retry. The limit refills continuously, so a burst at startup can send more than the limit in the first minute. Requests over a limit wait. In v2.5.0-rc.1 and earlier, the first attempt of each request counted twice. Set both below the AWS quota, divided by the number of runtimes that share the account:

```yaml
embeddings:
  - from: bedrock:cohere.embed-english-v3
    name: cohere
    params:
      aws_region: us-east-1
      max_concurrent_invocations: '20'
      requests_per_min_limit: '600'
```

## Retries and Errors

| Amazon Bedrock answers | Spice |
| --- | --- |
| `ThrottlingException` | Sends the request again up to 10 times, with growing delays, for about four minutes |
| `InternalServerException`, `ServiceUnavailableException`, `ModelNotReadyException`, or no connection | Sends the request up to 3 times, with a short delay between them |
| Any other error | Does not retry |

A request to `/v1/embeddings` that Bedrock still throttles after every retry returns HTTP `429`. An input that Spice rejects before sending it, such as a Cohere text over 2048 characters, returns HTTP `400`. Any other failure of the model, including an input that Bedrock itself rejects, returns HTTP `500`, with Bedrock's message in the body. Read the body to tell a missing permission from an invalid input. In v2.5.0-rc.1 and earlier, throttled requests and Cohere texts over the limit returned HTTP `500`.

## Loading and Readiness

When a model loads, Spice embeds the text `health` once, which AWS bills. `/v1/ready` returns `503` until every embedding model has loaded, and Spice retries a failed load in the background. A failure at Bedrock after the model has loaded does not change readiness. Alert on `embeddings_failures` to detect it.

## Sizing

The number of requests, not of texts, decides how long a dataset takes to embed:

| Model | Texts in a request | 100,000 texts with the default limits |
| --- | --- | --- |
| Amazon Titan and Amazon Nova | 1 | 100,000 requests: about 1 hour 7 minutes at 1,500 a minute, when each request takes under 1.6 seconds |
| Cohere Embed | Up to 96 | 1,042 requests: about 30 seconds, 40 at a time, when each request takes 1 second |

The estimates assume no throttling or retries. When requests take longer, `max_concurrent_invocations` sets the pace instead: 40 requests at once that each take 2 seconds send about 1,200 a minute.

- **Long texts**: Spice refuses a text of more than 2,048 characters for a Cohere model, whatever `truncate` is set to. Set [`chunking`](../../../reference/spicepod/datasets.md#columns-embeddings-chunking) on the column to split longer texts.
- **CPU and memory**: the runtime holds no model weights. Size it for the vectors it stores: a vector of 1,024 dimensions takes 4 KB before compression.

## Monitoring

| Metric | Type | Description |
| --- | --- | --- |
| `embeddings_requests` | Counter | Embedding requests. |
| `embeddings_failures` | Counter | Embedding requests that failed. |
| `embeddings_internal_request_duration_ms` | Histogram | Request latency, with the time a request waits for a limit or a retry. |
| `embeddings_load_state` | Gauge | Load state: `0` initializing, `1` ready, `2` disabled, `3` error, `4` refreshing, `5` shutting down. |

These metrics cover `/v1/embeddings` requests, the texts of dataset columns and searches, and calls to `embed()`. [Task history](../../../reference/task_history.md) records the same requests as `text_embed` tasks, with the error of a failed one.

Throttled attempts are not counted, so a rise in latency without failures can mean that Bedrock is throttling. Amazon CloudWatch reports them as [`InvocationThrottles`](https://docs.aws.amazon.com/bedrock/latest/userguide/monitoring.html).

## Troubleshooting

| Symptom | Likely cause | Resolution |
| --- | --- | --- |
| The model does not load, and `/v1/ready` returns `503` | Bedrock is unreachable, or refuses the credentials, the permission, or the model ID. | Read the cause in the log. |
| The message says `no answer from Amazon Bedrock` | Spice could not connect to Bedrock, or the connection timed out. The kind of failure follows in parentheses, such as `(timed out)`. | Check `aws_region`, DNS, and outbound HTTPS to the Bedrock Runtime endpoint. |
| `The specified model '…' does not exist` for a model that AWS lists | The ID is an inference profile ID, such as `us.cohere.embed-v4:0`. | Use the foundation model ID. See [Limitations](./index.md#limitations). |
| Requests take minutes, then fail with `Embedding rate limit exceeded` | The account is over its Bedrock quota. | Lower `requests_per_min_limit`, or request a higher quota. |
| A dataset takes hours to embed | One request for each Titan text, within `requests_per_min_limit` and `max_concurrent_invocations`. | Raise `requests_per_min_limit`, within the AWS quota, or use a Cohere model. |
