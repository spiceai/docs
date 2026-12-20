---
title: 'Azure OpenAI Models'
description: 'Instructions for using Azure OpenAI models'
sidebar_label: 'Azure OpenAI'
sidebar_position: 2
---

To use a language model hosted on Azure OpenAI, specify the `azure` path in the `from` field and the following parameters from the [Azure OpenAI Model Deployment](https://ai.azure.com/resource/deployments) page:

| Param                   | Description                                                                         | Default    |
| ----------------------- | ----------------------------------------------------------------------------------- | ---------- |
| `azure_api_key`         | The Azure OpenAI API key from the models deployment page.                           | -          |
| `azure_api_version`     | The API version used for the Azure OpenAI service.                                  | -          |
| `azure_deployment_name` | The name of the model deployment.                                                   | Model name |
| `endpoint`              | The Azure OpenAI resource endpoint, e.g., `https://resource-name.openai.azure.com`. | -          |
| `azure_entra_token`     | The Azure Entra token for authentication.                                           | -          |
| `responses_api`           | `enabled` or `disabled`. Controls the Chat Completions backend: `enabled` proxies `/v1/chat/completions` through the backend Responses API; `disabled` uses the standard Chat Completions backend. The `/v1/responses` endpoint is available for all models regardless of this setting. | `disabled` |
| `openai_responses_tools`  | Comma-separated list of OpenAI-hosted tools exposed via the Responses API for this model. The key has no `azure_` prefix, and takes effect only when the model also sets `tools` (for example, `tools: auto`). These hosted tools are **not** available from the `/v1/chat/completions` HTTP endpoint. Supported tools: `code_interpreter`, `web_search`, `web_search_preview` (the legacy tool, for older models that do not support `web_search`). | -                           |


Only one of `azure_api_key` or `azure_entra_token` can be provided for model configuration.

Example:

```yaml
models:
  - from: azure:gpt-4o-mini
    name: gpt-4o-mini
    params:
      endpoint: ${ secrets:SPICE_AZURE_AI_ENDPOINT }
      azure_api_version: 2024-08-01-preview
      azure_deployment_name: gpt-4o-mini
      azure_api_key: ${ secrets:SPICE_AZURE_API_KEY }

      # Responses API configuration
      responses_api: enabled
      tools: auto
      openai_responses_tools: web_search
```

## Limitations

- **Set `azure_api_version`.** Spice has no default API version: a model without `azure_api_version` sends every request with an empty `api-version` query parameter.
- **Loading the model sends an inference request.** To check the deployment, Spice sends one request to it when the model loads: a chat completion with the message `Respond with 'ok'` and a limit of 300 tokens, or a Responses API request with the same message for a model with `responses_api: enabled`. It is a real request, billed by Azure like any other.
- **A model that fails to load is not retried.** When the endpoint is unreachable as Spice starts, the model fails to load and stays unloaded after the endpoint recovers: `/v1/ready` reports `not ready` until Spice is restarted. Make sure the endpoint is reachable before Spice starts.
- **Chat requests are limited per model.** Spice sends at most 4 `/v1/chat/completions` requests at a time to each Azure OpenAI model. Further requests wait. `max_concurrency` does not change this limit.
- **`responses_api: enabled` drops some Chat Completions fields.** With `responses_api: enabled`, Spice translates each `/v1/chat/completions` request into a Responses API request. Fields that the Responses API does not have, such as `n` and `seed`, are left out without an error, so a request with `n: 2` returns one choice.

Refer to the [Azure OpenAI Service models](https://learn.microsoft.com/en-us/azure/ai-services/openai/concepts/models) for more details on available models and configurations.

Follow the [Azure OpenAI Models Cookbook](https://github.com/spiceai/cookbook/tree/trunk/azure_openai) to try Azure OpenAI models for vector-based search and chat functionalities with structured (taxi trips) and unstructured (GitHub files) data.
