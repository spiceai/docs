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

These requests fail with a `400` that names the part to change:

| Part of the request | Use instead |
| --- | --- |
| An image given as a URL | A base64 data URL, such as `data:image/png;base64,...`. |
| Audio or files in a user message | Text and images. |
| Custom tools, when the model has no `tools` of its own. With `tools: auto`, they are left out with no error. | Tools of type `function`. |
| Messages with the deprecated role `function` | The role `tool`. |

Other differences:

- `reasoning_effort` only decides whether the answer includes the model's thinking. It does not set how much the model thinks.
- `logprobs`, `logit_bias`, `parallel_tool_calls`, `prompt_cache_key` and other parameters that Spice does not send to Gemini are ignored, with no error.
