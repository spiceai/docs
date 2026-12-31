---
title: 'Amazon Bedrock Model Provider'
description: 'Instructions for using Amazon Bedrock embedding models'
sidebar_label: 'Amazon Bedrock'
sidebar_position: 8
---

To use an embedding model deployed to [AWS Bedrock service](https://aws.amazon.com/bedrock/), specify the model endpoint name prefixed with `bedrock:` in the `from` field and include the required parameters in the `params` section.

For production deployments, see the [Deployment Guide](./deployment.md).

### Parameters

#### AWS Parameters

| Parameter                    | Description                                                                                                                             |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `aws_region`                 | AWS region. Default: `us-east-1`.                                                                                                       |
| `aws_profile`                | Optional. AWS profile to use when loading credentials.                                                                                  |
| `aws_access_key_id`          | Optional. AWS access key ID for authentication. If not provided, credentials will be loaded from environment variables or IAM roles     |
| `aws_secret_access_key`      | Optional. AWS secret access key for authentication. If not provided, credentials will be loaded from environment variables or IAM roles |
| `aws_session_token`          | Optional. AWS session token for authentication                                                                                          |
| `aws_iam_role_source`        | Optional. IAM role credential source. `auto` (default) uses the default AWS credential chain, `metadata` uses only web identity (EKS IRSA), container (ECS, EKS Pod Identity), and EC2 instance metadata credentials, `env` uses only environment variables. An access key pair takes precedence over every source; see [Authentication](#authentication). |
| `max_concurrent_invocations` | Optional. The maximum number of concurrent API invocations. Must be at least `1`. Defaults to `40`                                      |
| `requests_per_min_limit`     | Optional. The maximum number of requests made per minute. Must be at least `1`. Defaults to `1500`                                      |

With either limit set to `0`, no Bedrock call could start, so the embedding fails to load at once with an error that names the parameter, and the load is not retried. In v2.4.3 and earlier, both parameters accepted `0`.

#### AWS Titan Models

These parameters are used for [Amazon Titan Text](https://docs.aws.amazon.com/bedrock/latest/userguide/titan-embedding-models.html) embedding model

| Parameter    | Description                                                                                                             |
| ------------ | ----------------------------------------------------------------------------------------------------------------------- |
| `normalize`  | Whether or not to normalize the output embedding. Defaults to `true`.                                                   |
| `dimensions` | **Required**. The number of dimensions the output embedding should have. Accepted values: 1024, 512, or 256. |

#### Amazon Nova Models

These parameters are used for [Amazon Nova](https://docs.aws.amazon.com/nova/latest/userguide/embeddings-schema.html) multimodal embedding models

| Parameter           | Description                                                                                                                                                                                                        |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `dimensions`        | **Required**. The number of dimensions the output embedding should have. Accepted value: 256, 384, 1024 or 3072.                                                                                                   |
| `truncate_mode`     | Optional. Specifies how the API handles inputs longer than the maximum token length. One of: `START`, `END` or `NONE` (default). Also accepted as `truncate`.                                                      |
| `embedding_purpose` | Optional. Use the Nova embeddings model optimized for different purposes. Default `GENERIC_INDEX`. See reference [docs](https://docs.aws.amazon.com/nova/latest/userguide/embeddings-schema.html) for all options. |

#### Cohere Models

| Parameter    | Description                                                                                                                                                     |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `truncate`   | Specifies how the API handles inputs longer than the maximum token length. One of: `START`, `END` (default) or `NONE`.                                          |
| `input_type` | Use the Cohere embeddings model optimized for different types of inputs. One of: `search_document` (default), `search_query`, `classification` or `clustering`. |

### Example `spicepod.yaml` configuration, Cohere model

```yaml
embeddings:
  - from: bedrock:cohere.embed-english-v3
    name: cohere-embeddings
    params:
      aws_region: us-east-1
      input_type: classification
      truncate: END
      aws_access_key_id: ${ secrets:AWS_ACCESS_KEY_ID }
      aws_secret_access_key: ${ secrets:AWS_SECRET_ACCESS_KEY }
```

### Example `spicepod.yaml` configuration, Titan model

```yaml
- from: bedrock:amazon.titan-embed-text-v2:0
  name: titan-embeddings
  params:
    dimensions: '256'
```

### Example `spicepod.yaml` configuration, Amazon Nova model

```yaml
embeddings:
  - from: bedrock:amazon.nova-2-multimodal-embeddings-v1:0
    name: nova-embeddings
    params:
      dimensions: '3072'
      truncate_mode: START
      embedding_purpose: GENERIC_RETRIEVAL
      aws_region: us-east-1
      aws_access_key_id: ${ secrets:AWS_ACCESS_KEY_ID }
      aws_secret_access_key: ${ secrets:AWS_SECRET_ACCESS_KEY }
```

### Authentication

An access key pair, `aws_access_key_id` with `aws_secret_access_key`, takes precedence over every other credential source and over `aws_iam_role_source`. Spice loads `aws_access_key_id`, `aws_secret_access_key`, and `aws_session_token` from the Spicepod's secret stores when the Spicepod does not set them: the default [`env` secret store](../../secret-stores/env/index.md) reads them from the `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, and `AWS_SESSION_TOKEN` environment variables. A key pair found this way is used even when `aws_iam_role_source` is `metadata`.

Without a key pair, Spice resolves credentials from the sources that `aws_iam_role_source` selects. With `auto`, the default, it tries the following sources in order.

1. **Environment Variables**:
   - `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`
   - `AWS_SESSION_TOKEN` (if using temporary credentials)

2. **Shared AWS Config/Credentials Files**:
   - Config file: `~/.aws/config` (Linux/Mac) or `%UserProfile%\.aws\config` (Windows)
   - Credentials file: `~/.aws/credentials` (Linux/Mac) or `%UserProfile%\.aws\credentials` (Windows)
   - The `AWS_PROFILE` environment variable can be used to specify a named profile, otherwise the `[default]` profile is used.
   - Supports both static credentials and SSO sessions
   - Example credentials file:

     ```ini
     # Static credentials
     [default]
     aws_access_key_id = YOUR_ACCESS_KEY
     aws_secret_access_key = YOUR_SECRET_KEY

     # SSO profile
     [profile sso-profile]
     sso_start_url = https://my-sso-portal.awsapps.com/start
     sso_region = us-west-2
     sso_account_id = 123456789012
     sso_role_name = MyRole
     region = us-west-2
     ```

   :::tip
   To set up SSO authentication:
   1. Run `aws configure sso` to configure a new SSO profile
   2. Use the profile by setting `AWS_PROFILE=sso-profile`
   3. Run `aws sso login --profile sso-profile` to start a new SSO session
      :::

3. **AWS STS Web Identity Token Credentials**:
   - Used primarily with OpenID Connect (OIDC) and OAuth
   - Common in Kubernetes environments using IAM roles for service accounts (IRSA)

4. **ECS Container Credentials**:
   - Used when running in Amazon ECS containers
   - Automatically uses the task's IAM role
   - Retrieved from the ECS credential provider endpoint
   - Relies on the environment variable `AWS_CONTAINER_CREDENTIALS_RELATIVE_URI` or `AWS_CONTAINER_CREDENTIALS_FULL_URI` which are automatically injected by ECS.
   - Also used by [EKS Pod Identity](https://docs.aws.amazon.com/eks/latest/userguide/pod-identities.html), which sets `AWS_CONTAINER_CREDENTIALS_FULL_URI` and `AWS_CONTAINER_AUTHORIZATION_TOKEN_FILE`.

5. **AWS EC2 Instance Metadata Service (IMDSv2)**:
   - Used when running on EC2 instances.
   - Automatically uses the instance's IAM role.
   - Retrieved securely using [IMDSv2](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/configuring-instance-metadata-service.html).

The connector will try each source in order until valid credentials are found. If no valid credentials are found, an authentication error will be returned. With `aws_iam_role_source: metadata`, it tries only sources 3 to 5, and with `env`, only source 1.

### Workload Identity

Bedrock embedding models resolve credentials the same way as Bedrock models, so they need no long-lived access key on Amazon EKS with IRSA or EKS Pod Identity, with an OIDC token file and `AWS_ROLE_ARN`, or in GitHub Actions with `aws-actions/configure-aws-credentials`. See [Workload Identity](../../models/bedrock/index.md#workload-identity) for each platform and the IAM trust policy.

:::note[IAM Permissions]
Regardless of the credential source, the IAM role or user must have appropriate bedrock permissions (e.g., `bedrock:InvokeModel`) to access the model. If the Spicepod connects to multiple different AWS services, the permissions should cover all of them.
:::

## Limitations

- **Loading an embedding model sends an embedding request.** To check the model, Spice embeds the text `health` once when the model loads. It is a real request, billed by AWS like any other.
- **Only foundation model IDs load.** Spice recognizes a model by the start of its ID: `amazon.titan-embed`, `cohere.embed`, or `amazon.nova-2-multimodal-embeddings`. A cross-region inference profile ID, such as `us.cohere.embed-v4:0`, fails to load with `The specified model '…' does not exist`. Spice keeps retrying the load, and `/v1/ready` reports not ready until the model is removed from the Spicepod.
- **Every Titan model is called as Titan Text Embeddings V2.** Spice sends requests for any `amazon.titan-embed` model, such as `amazon.titan-embed-text-v1`, to `amazon.titan-embed-text-v2:0` ([spiceai/spiceai#17746](https://github.com/spiceai/spiceai/issues/17746)).
- **Titan models need `dimensions`.** A Titan model without `dimensions` fails to load with ``Expected `param.dimensions`, but it was not provided``, so there is no default size.
- **The vector size of a Cohere model cannot be changed.** Spice sends no `output_dimension`, so each model returns its default size: [1536 for Cohere Embed v4](https://docs.aws.amazon.com/bedrock/latest/userguide/model-parameters-embed-v4.html) (`cohere.embed-v4:0`) and [1024 for Embed v3](https://docs.aws.amazon.com/bedrock/latest/userguide/model-parameters-embed-v3.html).
- **Cohere inputs are limited to 2048 characters.** Spice counts characters, not bytes, and rejects a longer input before sending it, whatever `truncate` is set to. `/v1/embeddings` answers HTTP `400` with `a text has N characters, and Cohere models take at most 2048. Shorten the text, or split it into chunks.` In v2.5.0-rc.1 and earlier, Spice counted bytes, so a text of 1,025 accented characters was refused, and the answer was HTTP `500`.
- **Titan models embed one input per request.** A `/v1/embeddings` request with 200 inputs sends 200 requests to Bedrock, at most `max_concurrent_invocations` (default `40`) at a time. Cohere models send up to 96 inputs per request.
- **Some `/v1/embeddings` fields are not sent.** `dimensions` and `user` are left out without an error: the vector size comes from the model's `dimensions` parameter. `encoding_format: base64` is applied by Spice to the vectors Bedrock returns. In v2.5.0-rc.1 and earlier, `encoding_format` was ignored and vectors were always returned as a list of floats.
- **Token arrays are sent as text.** An input given as an array of token IDs is sent as the IDs joined by spaces, such as `101 102 103`.
- **Throttled requests are retried, then fail with HTTP `429`.** When Bedrock answers with `ThrottlingException`, Spice retries the request up to 10 times with increasing delays, about three to four minutes in all, plus any wait for `requests_per_min_limit`, which each retry counts against. A request that is still throttled after its retries fails with HTTP `429` and `Embedding rate limit exceeded. ThrottlingException: …`. In v2.5.0-rc.1 and earlier, it failed with HTTP `500`.

## Required IAM Permissions

The IAM role or user needs the following permissions to invoke Bedrock embedding models:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["bedrock:InvokeModel"],
      "Resource": ["arn:aws:bedrock:us-east-1::foundation-model/amazon.titan-*"]
    }
  ]
}
```

### Permission Details

| Permission            | Purpose                                       |
| --------------------- | --------------------------------------------- |
| `bedrock:InvokeModel` | Required. Used to invoke the embedding model. |

### Additional Information

Refer to the [Amazon Bedrock documentation](https://docs.aws.amazon.com/bedrock/) for more details on available models and configurations.
