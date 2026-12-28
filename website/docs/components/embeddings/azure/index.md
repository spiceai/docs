---
title: 'Azure OpenAI Embedding Models'
sidebar_label: 'Azure OpenAI'
sidebar_position: 2
tags:
  - embeddings
  - azure
  - openai
---

To use an embedding model hosted on Azure OpenAI, specify the `azure` path in the `from` field and the following parameters from the [Azure OpenAI Model Deployment](https://ai.azure.com/resource/deployments) page:

| Param                   | Description                                                                         | Default    |
| ----------------------- | ----------------------------------------------------------------------------------- | ---------- |
| `azure_api_key`         | The Azure OpenAI API key from the models deployment page.                           | -          |
| `azure_api_version`     | The API version used for the Azure OpenAI service.                                  | -          |
| `azure_deployment_name` | The name of the model deployment.                                                   | Model name |
| `endpoint`              | The Azure OpenAI resource endpoint, e.g., `https://resource-name.openai.azure.com`. | -          |
| `azure_entra_token`     | A Microsoft Entra access token for authentication. Spice sends the token as given and does not renew it, so requests fail once it expires. | -          |
| `azure_tenant_id` | The Microsoft Entra tenant (directory) ID, or a domain name such as `contoso.onmicrosoft.com`. With `azure_client_id`, the embedding model authenticates with [workload identity federation](#workload-identity-federation) instead of `azure_api_key` or `azure_entra_token`. | `AZURE_TENANT_ID` |
| `azure_client_id` | The client ID of the user-assigned managed identity or app registration whose federated credential trusts the workload's identity token. Required for workload identity federation. | `AZURE_CLIENT_ID` |
| `azure_federated_token_file` | A file that holds the workload's identity token, such as a Kubernetes projected service account token. Spice reads it again for every exchange. When neither this parameter nor `AZURE_FEDERATED_TOKEN_FILE` is set, Spice requests the token from GitHub Actions. | `AZURE_FEDERATED_TOKEN_FILE` |
| `azure_federated_token_audience` | The audience Spice requests a GitHub Actions identity token for. It must match the audience of the federated credential. Applies only to a token from GitHub Actions. | `api://AzureADTokenExchange` |

An embedding model authenticates with exactly one of `azure_api_key`, `azure_entra_token`, or [workload identity federation](#workload-identity-federation).

Example:

```yaml
embeddings:
  - name: embeddings-model
    from: azure:text-embedding-3-small
    params:
      endpoint: ${ secrets:SPICE_AZURE_AI_ENDPOINT }
      azure_deployment_name: text-embedding-3-small
      azure_api_version: 2023-05-15
      azure_api_key: ${ secrets:SPICE_AZURE_API_KEY }
```

For running Azure OpenAI embedding models in production, see the [Deployment Guide](./deployment.md).

## Limitations

- **Set `azure_api_version`.** Spice has no default API version: an embedding model without `azure_api_version` sends every request with an empty `api-version` query parameter.
- **Loading the embedding model sends an embedding request.** To check the deployment, Spice embeds the text `health` once when the embedding model loads. It is a real request, billed by Azure like any other.
- **An embedding model loads only once the endpoint answers.** When the endpoint is unreachable, the embedding model fails to load and `/v1/ready` reports `not ready`. Spice retries the load, and serves the embedding model as soon as a retry succeeds.
- **Requests are limited per embedding model.** Spice sends at most 4 requests at a time to each Azure OpenAI embedding model, and after a burst of 500 requests, at most 500 a minute. Further requests wait. No parameter changes these limits.
- **`/v1/embeddings` does not retry a throttled request.** When Azure answers a `/v1/embeddings` request with `429 Too Many Requests`, Spice returns HTTP `429` when the error's code is `429`, and HTTP `500` when the code is a name such as `RateLimitReached`, with the message `Failed to create embedding: …` in both cases, without retrying. Retry from the client.
- **Some throttled requests are not retried.** Column embeddings, searches, and `embed()` retry `5xx` answers, and `429` answers whose error code is `429`. They do not retry a `429` answer whose code is a name, such as `RateLimitReached`, so a refresh that exceeds the deployment's quota can start over without ever finishing. See [Retries](./deployment.md#retries).
- **`endpoint` must not end in a slash.** Spice then requests a URL with two slashes together, and the request fails with `Resource not found`.
- **The credential must not contain a line break.** An embedding model whose `azure_api_key` or `azure_entra_token` ends in a line break, as a secret read from a file can, never finishes loading.
- **A `/v1/embeddings` request takes at most 2048 inputs.** A request with more returns HTTP `400` with the message `` `input` has N items, and a request may embed at most 2048 ``, and Spice does not split it.
- **`from` must name the model the deployment hosts.** Spice expects 1536-dimension vectors from `text-embedding-3-small` and `text-embedding-ada-002`, and 3072-dimension vectors from `text-embedding-3-large`. When `from` names one of these and the deployment in `azure_deployment_name` returns vectors of another size, a dataset with a column embedded by the model fails to load with an error that gives both sizes, such as `returned vectors of 3072 dimensions for column 'body', but 1536 were expected`. The refresh is not retried. Correct `from`, then restart Spice. An acceleration in [`mode: file`](../../../reference/spicepod/datasets.md#accelerationmode) keeps the vector size it was created with. When the dataset has loaded successfully before, so that a checkpoint records the schema the table was created with, [`on_schema_change: drop_and_recreate`](../../../reference/spicepod/datasets.md#on_schema_change) or `mode: file_update` with `refresh_mode: full` drops it and rebuilds it from the source with the new size after that restart. In v2.5.0-rc.1 and earlier, neither rebuilds it for another size. When the first load failed, or without either setting, with `refresh_mode: full`, the default `write_mode: write_through`, and a source that still returns the rows, rebuild it by giving that dataset a new `cayenne_file_path` and setting `cayenne_metadata_dir` to the metastore directory already in use (`.spice/data/metadata` by default), as described in [Changing settings on an existing acceleration](../../data-accelerators/cayenne/index.md#changing-settings-on-an-existing-acceleration). Spice then loads that dataset from its source again and leaves the others as they are. For any other model ID, Spice takes the vector size from the deployment's answers.

## Workload Identity Federation

Workload identity federation for Azure OpenAI embedding models is new in v2.5.0. v2.4.1 and earlier do not have these parameters.

An Azure OpenAI embedding model can authenticate with Microsoft Entra workload identity federation, with the same parameters, identity token sources, environment variables, and errors as an [Azure OpenAI model](../../models/azure/index.md#workload-identity-federation). See [Troubleshooting](../../models/azure/index.md#troubleshooting) for the load errors. On AKS with workload identity, in a pod with the `azure.workload.identity/use: "true"` label, the embedding model needs only its `endpoint`.

```yaml
embeddings:
  - from: azure:text-embedding-3-small
    name: embeddings-model
    params:
      endpoint: https://my-resource.openai.azure.com
      azure_deployment_name: text-embedding-3-small
      azure_api_version: 2023-05-15
      azure_tenant_id: ${ secrets:AZURE_TENANT_ID }
      azure_client_id: ${ secrets:AZURE_CLIENT_ID }
```

In a pod where AKS sets `AZURE_FEDERATED_TOKEN_FILE`, this embedding model logs the following line when it loads. The log line and the errors name the embedding model rather than a model:

```text
Authenticated embedding 'embeddings-model' (azure) as a Microsoft Entra workload identity, with the tenant from `azure_tenant_id`, the client from `azure_client_id` and the identity token from `AZURE_FEDERATED_TOKEN_FILE`.
```

An embedding model with no key and no federation parameter uses an identity from its environment, as a model does: a workload identity, then a managed identity, then the Azure CLI login. When none answers, it fails to load with an error that lists what it tried:

```text
Found no credential for embedding 'embeddings-model' (azure): it sets no `azure_api_key` or `azure_entra_token`, and no Microsoft Entra identity answered. Tried …. Set `azure_api_key`, or give the workload an identity: on AKS, label the pod `azure.workload.identity/use: "true"`; on an Azure VM, App Service or Container Apps, assign it a managed identity; locally, run `az login`. See: https://spiceai.org/docs/components/models/azure
```

Unlike a model, an embedding model also loads `azure_api_key` and `azure_entra_token` from a secret store when the Spicepod does not set them, such as `AZURE_API_KEY` from the default [`env` secret store](../../secret-stores/env/index.md). An embedding model with `azure_api_key` or `azure_entra_token`, whether the Spicepod sets it or Spice loads it from a secret store, never uses an identity from the environment. A key loaded from a secret store does not conflict with federation parameters that the Spicepod sets: those parameters take precedence over the key, and a tenant, client, or token file that the Spicepod does not set comes from `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, or `AZURE_FEDERATED_TOKEN_FILE`, as for a model. `azure_federated_token_audience` has no environment variable: when the Spicepod does not set it, the audience is `api://AzureADTokenExchange`. A key that the Spicepod sets together with a federation parameter is a configuration error.

Refer to the [Azure OpenAI Service models](https://learn.microsoft.com/en-us/azure/ai-services/openai/concepts/models) for more details on available models and configurations.

Follow the [Azure OpenAI Models Cookbook](https://github.com/spiceai/cookbook/tree/trunk/azure_openai) to try Azure OpenAI models for vector-based search and chat functionalities with structured (taxi trips) and unstructured (GitHub files) data.
