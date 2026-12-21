---
title: 'Amazon Bedrock Model Provider'
description: 'Instructions for using Amazon Bedrock embedding models'
sidebar_label: 'Amazon Bedrock'
sidebar_position: 8
---

To use an embedding model deployed to [AWS Bedrock service](https://aws.amazon.com/bedrock/), specify the model endpoint name prefixed with `bedrock:` in the `from` field and include the required parameters in the `params` section.

### Parameters

#### AWS Parameters

| Parameter                    | Description                                                                                                                             |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `aws_region`                 | AWS region. Default: `us-east-1`.                                                                                                       |
| `aws_profile`                | Optional. AWS profile to use when loading credentials.                                                                                  |
| `aws_access_key_id`          | Optional. AWS access key ID for authentication. If not provided, credentials will be loaded from environment variables or IAM roles     |
| `aws_secret_access_key`      | Optional. AWS secret access key for authentication. If not provided, credentials will be loaded from environment variables or IAM roles |
| `aws_session_token`          | Optional. AWS session token for authentication                                                                                          |
| `aws_iam_role_source`        | Optional. IAM role credential source. `auto` (default) uses the default AWS credential chain, `metadata` uses only instance/container metadata (IMDS, ECS, EKS/IRSA), `env` uses only environment variables. |
| `max_concurrent_invocations` | Optional. The maximum number of concurrent API invocations. Defaults to `40`                                                            |
| `requests_per_min_limit`     | Optional. The maximum number of requests made per minute. Defaults to `1500`                                                            |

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

If AWS credentials are not explicitly provided in the configuration, the connector will automatically load credentials from the following sources in order.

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

5. **AWS EC2 Instance Metadata Service (IMDSv2)**:
   - Used when running on EC2 instances.
   - Automatically uses the instance's IAM role.
   - Retrieved securely using [IMDSv2](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/configuring-instance-metadata-service.html).

The connector will try each source in order until valid credentials are found. If no valid credentials are found, an authentication error will be returned.

:::note[IAM Permissions]
Regardless of the credential source, the IAM role or user must have appropriate bedrock permissions (e.g., `bedrock:InvokeModel`) to access the model. If the Spicepod connects to multiple different AWS services, the permissions should cover all of them.
:::

## Limitations

- **Loading an embedding model sends an embedding request.** To check the model, Spice embeds the text `health` once when the model loads. It is a real request, billed by AWS like any other.
- **Only foundation model IDs load.** Spice recognizes a model by the start of its ID: `amazon.titan-embed`, `cohere.embed`, or `amazon.nova-2-multimodal-embeddings`. A cross-region inference profile ID, such as `us.cohere.embed-v4:0`, fails to load with `The specified model '…' does not exist`. The load is not retried, and `/v1/ready` reports not ready.
- **Every Titan model is called as Titan Text Embeddings V2.** Spice sends requests for any `amazon.titan-embed` model, such as `amazon.titan-embed-text-v1`, to `amazon.titan-embed-text-v2:0` ([spiceai/spiceai#17746](https://github.com/spiceai/spiceai/issues/17746)).
- **Titan models need `dimensions`.** A Titan model without `dimensions` fails to load with ``Expected `param.dimensions`, but it was not provided``, so there is no default size.
- **Cohere models must return 1024-dimension vectors.** Spice sends no `output_dimension`, and expects 1024 values per vector. Cohere Embed v4 (`cohere.embed-v4:0`) returns [1536 by default](https://docs.aws.amazon.com/bedrock/latest/userguide/model-parameters-embed-v4.html). A dataset column embedded with it never loads: its refresh fails with `Length of the child array … must be the multiple of the value length (1024)`, retries indefinitely, and `/v1/ready` stays not ready ([spiceai/spiceai#17741](https://github.com/spiceai/spiceai/issues/17741)).
- **Cohere inputs are limited to 2048 characters.** Spice rejects a longer input before sending it, whatever `truncate` is set to, and `/v1/embeddings` answers HTTP `500` with `Input N is longer than maximum supported length 2048`.
- **Titan models embed one input per request.** A `/v1/embeddings` request with 200 inputs sends 200 requests to Bedrock, at most `max_concurrent_invocations` (default `40`) at a time. Cohere models send up to 96 inputs per request.
- **Some `/v1/embeddings` fields are not sent.** `dimensions`, `encoding_format`, and `user` are left out without an error: the vector size comes from the model's `dimensions` parameter, and vectors are always returned as a list of floats.
- **Token arrays are sent as text.** An input given as an array of token IDs is sent as the IDs joined by spaces, such as `101 102 103`.
- **Throttled requests are retried, then fail with HTTP `500`.** When Bedrock answers with `ThrottlingException`, Spice retries the request with increasing delays. A request that is still throttled after three to four minutes fails with HTTP `500` and `Embedding rate limit exceeded. ThrottlingException: …`, so a client cannot back off on a `429` status.

## Required IAM Permissions

The IAM role or user needs the following permissions to access DynamoDB tables:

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
