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
| `azure_entra_token`     | The Azure Entra token for authentication.                                           | -          |

Only one of `azure_api_key` or `azure_entra_token` can be provided for model configuration.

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

## Limitations

- **Set `azure_api_version`.** Spice has no default API version: an embedding model without `azure_api_version` sends every request with an empty `api-version` query parameter.
- **Loading the embedding model sends an embedding request.** To check the deployment, Spice embeds the text `health` once when the embedding model loads. It is a real request, billed by Azure like any other.
- **An embedding model that fails to load is not retried.** When the endpoint is unreachable as Spice starts, Spice repeats the request for about 4 minutes, and the embedding model loads if the endpoint answers in that time. After that, or as soon as the endpoint refuses the API key, the embedding model fails to load and stays unloaded: `/v1/ready` reports `not ready` until Spice is restarted.
- **Requests are limited per embedding model.** Spice sends at most 4 requests at a time to each Azure OpenAI embedding model. Further requests wait. No parameter changes this limit.
- **`/v1/embeddings` does not retry a throttled request.** When Azure answers a `/v1/embeddings` request with `429 Too Many Requests`, Spice returns HTTP `500` with the message `Failed to create embedding: …` at once, without retrying. Retry from the client. Column embeddings computed while a dataset loads or refreshes retry `429` and `5xx` answers with backoff.
- **Spice does not split a large `/v1/embeddings` request.** Spice sends the whole `input` array to Azure in one request, and Azure OpenAI accepts at most 2048 inputs in a request. Split larger inputs across requests.
- **`from` must name the model the deployment hosts.** Spice expects 1536-dimension vectors from `text-embedding-3-small` and `text-embedding-ada-002`, and 3072-dimension vectors from `text-embedding-3-large`. When `from` names one of these and the deployment in `azure_deployment_name` returns vectors of another size, a dataset column embedded with the model fails to load and is retried indefinitely ([spiceai/spiceai#17741](https://github.com/spiceai/spiceai/issues/17741)).

Refer to the [Azure OpenAI Service models](https://learn.microsoft.com/en-us/azure/ai-services/openai/concepts/models) for more details on available models and configurations.

Follow the [Azure OpenAI Models Cookbook](https://github.com/spiceai/cookbook/tree/trunk/azure_openai) to try Azure OpenAI models for vector-based search and chat functionalities with structured (taxi trips) and unstructured (GitHub files) data.
