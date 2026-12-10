---
title: 'Load and Serve Models Locally'
sidebar_label: 'Local Models'
description: 'Learn how to load and serve large learning models.'
sidebar_position: 6
pagination_prev: null
pagination_next: null
tags:
  - models
---

Spice supports loading and serving LLMs from various sources for embeddings and inference, including local filesystems and Hugging Face.

### Example: Loading a LLM from Hugging Face

```yaml
models:
  - name: llama_3.2_1B
    from: huggingface:huggingface.co/meta-llama/Llama-3.2-1B
    params:
      hf_token: ${ secrets:HF_TOKEN }
```

## Filesystem

Models can be hosted on a local filesystem and referenced directly in the configuration. For more details, see the [Filesystem Model Component](../../components/models/filesystem).

## Hugging Face

Spice integrates with Hugging Face, enabling you to use a wide range of pre-trained models. For more information, see the [Hugging Face Model Component](../../components/models/huggingface).

## Context and Output Limits

A local model, from the filesystem or Hugging Face, checks each chat request against its context before it generates. Spice counts the tokens of the prompt, which includes the messages and tool definitions rendered with the model's chat template, and refuses a request whose prompt fills the context. `/v1/chat/completions` returns HTTP `400` with an error such as:

```text
the prompt is 13954 tokens, and the model's context holds 8192. Shorten the conversation, or raise `context_length`.
```

The context is 8192 tokens, or the model's own maximum when it is smaller. A [filesystem model](../../components/models/filesystem/index.md#params-optional) sets a different context with the `context_length` parameter, up to the model's maximum. A [Hugging Face model](../../components/models/huggingface/index.md) has no `context_length` parameter and uses the default.

A request's `max_completion_tokens` limits the number of tokens the model generates. A request that sets only `max_tokens` is limited by `max_tokens`.
