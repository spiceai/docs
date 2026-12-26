---
title: 'Filesystem Hosted Models'
description: 'Instructions for using models hosted on a filesystem with Spice.'
sidebar_label: 'Filesystem'
sidebar_position: 5
---

To use a model hosted on a filesystem, specify the path to the model file or folder in the `from` field:

```yaml
models:
  - from: file://models/llms/llama3.2-1b-instruct/
    name: llama3
```

Supported formats include GGUF and SafeTensor for large language models (LLMs). A GGUF model is served by llama.cpp; see [Local GGUF Models](../index.md#local-gguf-models).

## Configuration

### `from`

An absolute or relative path to the model file or folder:

```yaml
from: file://absolute/path/models/llms/llama3.2-1b-instruct/
from: file:models/llms/llama3.2-1b-instruct/
```

### `params` (optional)

| Param           | Description                                                                                                                                                     |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tools`         | Which [tools](../../features/large-language-models/tools) should be made available to the model. Set to `auto` to use all available tools.                      |
| `system_prompt` | An additional system prompt used for all chat completions to this model.                                                                                        |
| `file_reasoning_effort` | The default `reasoning_effort` for every chat completion to this model. See [Reasoning effort for local models](../index.md#reasoning-effort-for-local-models). |
| `chat_template` | Customizes the transformation of OpenAI chat messages into a character stream for the model. See [Overriding the Chat Template](#overriding-the-chat-template). |
| `trust_pickle`  | Allow loading pickle-based weight files (`.bin`, `.pt`, `.pth`, `.ckpt`). These formats execute arbitrary code when loaded and are rejected by default. Accepts `true` or `false`; defaults to `false`. Set to `true` only when the weights come from a fully trusted source. |
| `context_length` | The context to serve the model with, in tokens, as a positive integer. For a GGUF model that llama.cpp serves, requests running together share it for most architectures; the default is `8192`. For a safetensors model, it sizes the KV cache and plans how layers are placed across devices; the default is `4096`. It does not extend the context the model was trained for, and a larger value uses more memory. See [Local GGUF Models](../index.md#local-gguf-models). |
| `paged_attention` | `auto` (default) or `disabled`. `disabled` serves a safetensors model with dense attention and a contiguous KV cache. It has no effect on a GGUF model that llama.cpp serves. See [Local GGUF Models](../index.md#local-gguf-models). |
| `distributed_backend` | `none` (default) or `ring`, which splits the model across the machines in `nodes`. `ring` is a [Spice.ai Enterprise](https://spice.ai/docs/enterprise/getting-started/distributions) feature. See [GGUF Models Split Across Nodes](../index.md#gguf-models-split-across-nodes). |
| `nodes` | The comma-separated addresses of the machines that hold the model, in rank order and the same on every machine. Requires `distributed_backend: ring`. |
| `node_rank` | This machine's position in `nodes`, starting at `0`. The machine at `0` serves the API. Defaults to `0`. Requires `distributed_backend: ring`. |
| `head_url` | The `http` or `https` URL that clients reach the machine at `node_rank: 0` at. The other machines name it when they refuse a request. Requires `distributed_backend: ring`. |

See [Large Language Models](../../features/large-language-models) for additional configuration options.

- [Tools](../../features/large-language-models/tools)
- [Memory](../../features/large-language-models/memory)
- [Parameter overrides](../../features/large-language-models/parameter_overrides)

### `files` (optional)

The `files` field specifies additional files required by the model, such as tokenizer, configuration, and other files.

For a GGUF model, `files` can also list the other shards of a split model, and a multi-token prediction draft head whose name starts with `mtp-`. See [Multi-Token Prediction Draft Heads](../index.md#multi-token-prediction-draft-heads).

```yaml
- name: local-model
  from: file://models/llms/llama3.2-1b-instruct/model.safetensors
  files:
    - path: //models/llms/llama3.2-1b-instruct/tokenizer.json
    - path: //models/llms/llama3.2-1b-instruct/tokenizer_config.json
    - path: //models/llms/llama3.2-1b-instruct/config.json
```

## Examples

### Example: Loading a SafeTensor Model

```yaml
models:
  - name: safety
    from: file:models/llms/llama3.2-1b-instruct/model.safetensors
    files:
      - path: models/llms/llama3.2-1b-instruct/tokenizer.json
      - path: models/llms/llama3.2-1b-instruct/tokenizer_config.json
      - path: models/llms/llama3.2-1b-instruct/config.json
```

### Loading LLM from a directory

```yaml
models:
  - name: llama3
    from: file:models/llms/llama3.2-1b-instruct/
```

Note: The folder provided should contain all the expected files (see examples above).

### Loading a GGUF Model

```yaml
models:
  - from: file://absolute/path/to/my/model.gguf
    name: local_gguf_model
```

GGUF models are served by llama.cpp, which reads the architecture from the file. See [GGUF architectures](../index.md#gguf-architectures) for the architectures it loads.

### Loading a GGUF Model with an MTP Draft Head

List the draft head in `files`. Its name must start with `mtp-`:

```yaml
models:
  - from: file://absolute/path/to/Qwen3.8-Flash-Next.Q2_K.gguf
    name: qwen3.8-flash-next
    files:
      - path: /absolute/path/to/mtp-Qwen3.8-Flash-Next-Q8_0.gguf
```

A GGUF that carries its own NextN layer, such as GLM-5.3-Flash, drafts for itself with no extra file.

### Overriding the Chat Template

Chat templates convert the OpenAI compatible chat messages (see [format](https://platform.openai.com/docs/api-reference/chat/create#chat-create-messages)) and other components of a request
into a stream of characters for the language model. It follows Jinja3 templating [syntax](https://jinja.palletsprojects.com/en/3.1.x/templates/).

Further details on chat templates can be found [here](https://huggingface.co/docs/transformers/main/chat_templating#advanced-how-do-chat-templates-work).

```yaml
models:
  - name: local_model
    from: file:path/to/my/model.gguf
    params:
      chat_template: |
        {% set loop_messages = messages %}
        {% for message in loop_messages %}
          {% set content = '<|start_header_id|>' + message['role'] + '<|end_header_id|>\n\n'+ message['content'] | trim + '<|eot_id|>' %}
          {{ content }}
        {% endfor %}
        {% if add_generation_prompt %}
          {{ '<|start_header_id|>assistant<|end_header_id|>\n\n' }}
        {% endif %}
```

#### Templating Variables

- `messages`: List of chat messages, in the OpenAI [format](https://platform.openai.com/docs/api-reference/chat/create#chat-create-messages).
- `add_generation_prompt`: Boolean flag whether to add a [generation prompt](https://huggingface.co/docs/transformers/main/chat_templating#what-are-generation-prompts).
- `tools`: List of callable tools, in the OpenAI [format](https://platform.openai.com/docs/api-reference/chat/create#chat-create-tools).

:::warning[Limitations]

- The throughput, concurrency & latency of a locally hosted model will vary based on the underlying hardware and model size. Spice supports Apple Metal and CUDA for accelerated inference. See [CONTRIBUTING.md](https://github.com/spiceai/spiceai/blob/trunk/CONTRIBUTING.md) for build instructions.

:::

## Cookbook

- A cookbook recipe to use a model hosted on the local filesystem. [Filesystem Hosted Model](https://github.com/spiceai/cookbook/tree/trunk/models/filesystem#readme)
