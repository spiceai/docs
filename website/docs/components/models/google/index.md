---
title: 'Google Vertex AI Models'
description: 'Instructions for using language models hosted on Google Vertex AI with Spice.'
sidebar_label: 'Google Vertex AI'
sidebar_position: 5
---

`from: google:<model-id>` selects a Vertex AI language model. A model ID, GCP project, location,
and Google Cloud credentials are required. Google AI Studio API keys are not supported.

| Parameter                                | Description                                                                                                                                                          | Default |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| `google_project`                         | Required. GCP project ID containing lowercase letters, digits, and hyphens.                                                                                          | -       |
| `google_location`                        | Required. GCP region (for example `us-central1`) or `global`.                                                                                                         | -       |
| `google_service_account_path`            | Path to a GCP service account JSON key file.                                                                                                                          | -       |
| `google_service_account_key`             | Service account JSON. Supports [secret replacement](../../secret-stores/index.md).                                                                                              | -       |
| `google_application_default_credentials` | Application Default Credentials from the file specified by `GOOGLE_APPLICATION_CREDENTIALS`.                                                                        | `false` |

Authentication requires exactly one of `google_service_account_path`, `google_service_account_key`,
or `google_application_default_credentials: true`.

Example `spicepod.yml` configuration:

```yaml
models:
  - from: google:gemini-2.5-pro
    name: gemini
    params:
      google_project: my-gcp-project
      google_location: us-central1
      google_service_account_path: /etc/spice/gcp-service-account.json
```

`google_service_account_key: ${ secrets:GCP_SERVICE_ACCOUNT_KEY }` selects a secret instead of a file.

[Vertex AI Generative AI models](https://cloud.google.com/vertex-ai/generative-ai/docs/learn/models) lists model availability by project and region.

For production use, see the [Deployment Guide](./deployment.md).

See [Large Language Models](../../../features/large-language-models/index.md) for additional configuration options:

- [Tools](../../../features/large-language-models/tools.md)
- [Memory](../../../features/large-language-models/memory.md)
- [Parameter overrides](../../../features/large-language-models/parameter_overrides.md)

## Reasoning

Gemini returns its thinking only when the request includes thoughts. Spice includes them when the request, or the model's `reasoning_effort` [parameter override](../../../features/large-language-models/parameter_overrides.md), sets `reasoning_effort` to a value other than `none`. Without `reasoning_effort`, or with `none`, Spice sends no thinking configuration and the response carries no reasoning.

The thinking text is returned in `reasoning_content`, apart from the answer in `content`: in `choices[].message.reasoning_content` when the response is not streamed, and in `choices[].delta.reasoning_content` when it is. A streamed chunk carries reasoning or answer text, never both, and no reasoning follows the answer. In v2.4.3 and earlier, a response carried no reasoning in either mode.

## Limitations

Spice does not yet send Gemini everything in a chat request. Until this is fixed:

| Part of the request | What happens |
| --- | --- |
| `tools: auto`, or a conversation that holds tool calls and their results | The request fails after the model's first tool call. Spice sends the call with the role `assistant`, and Vertex AI requires `user` or `model`. |
| `tool_choice` | Ignored. |
| Tool parameters that use JSON Schema such as `anyOf` or a list of types | The tool is offered without its parameters. |
| `max_tokens`, `max_completion_tokens`, `temperature`, `top_p`, `stop`, `seed`, `n`, `frequency_penalty`, `presence_penalty`, `response_format` | Ignored, whether set in the request or as a [parameter override](../../../features/large-language-models/parameter_overrides.md). |
| `prompt_cache_key` | The request fails. |
| Images | Left out of the prompt, with no error. |
| `system` messages | Sent as user messages. `developer` messages are left out. |

Some answers are affected as well:

- An answer that reaches the model's output limit before any text, or that Gemini blocks for a reason such as `SPII`, fails with a deserialization error.
- A refusal by Vertex AI, such as `429`, is returned as `500`. The message holds the original status.
- With `stream: true`, two calls of tools in one answer arrive as one call with joined arguments.
- A streamed answer that Vertex AI stops sending early can end as if it were complete. Check that the last chunk has a `finish_reason`.
- `prompt_tokens` counts cached tokens twice, and the token and request metrics of a streamed answer count it once for each chunk.

Models from the other [providers](../index.md) are not affected.
