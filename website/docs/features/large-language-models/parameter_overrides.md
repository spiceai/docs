---
title: 'Language Model Overrides'
sidebar_label: 'Parameter Overrides'
description: 'Learn how to override default LLM hyperparameters in Spice.'
sidebar_position: 5
pagination_prev: null
pagination_next: null
tags:
  - models
  - parameters
  - overrides
  - configuration
---

### Chat Completion Parameter Overrides

The [`v1/chat/completion`](../../api/HTTP/post-chat-completions) endpoint is compatible with OpenAI's API. It supports a subset of request body parameters defined in the [OpenAI reference documentation](https://platform.openai.com/docs/api-reference/chat/create). Spice helps configure different defaults for these request parameters.

Supported parameters:

- [`frequency_penalty`](https://platform.openai.com/docs/api-reference/chat/create#chat-create-frequency_penalty)
- [`logit_bias`](https://platform.openai.com/docs/api-reference/chat/create#chat-create-logit_bias)
- [`logprobs`](https://platform.openai.com/docs/api-reference/chat/create#chat-create-logprobs)
- [`max_completion_tokens`](https://platform.openai.com/docs/api-reference/chat/create#chat-create-max_completion_tokens)
- [`metadata`](https://platform.openai.com/docs/api-reference/chat/create#chat-create-metadata)
- [`n`](https://platform.openai.com/docs/api-reference/chat/create#chat-create-n)
- [`parallel_tool_calls`](https://platform.openai.com/docs/api-reference/chat/create#chat-create-parallel_tool_calls)
- [`presence_penalty`](https://platform.openai.com/docs/api-reference/chat/create#chat-create-presence_penalty)
- [`prompt_cache_key`](https://platform.openai.com/docs/api-reference/chat/create#chat-create-prompt_cache_key)
- [`reasoning_effort`](https://platform.openai.com/docs/api-reference/chat/create#chat-create-reasoning_effort)
- [`response_format`](https://platform.openai.com/docs/api-reference/chat/create#chat-create-response_format)
- [`seed`](https://platform.openai.com/docs/api-reference/chat/create#chat-create-seed)
- [`stop`](https://platform.openai.com/docs/api-reference/chat/create#chat-create-stop)
- [`store`](https://platform.openai.com/docs/api-reference/chat/create#chat-create-store)
- [`stream`](https://platform.openai.com/docs/api-reference/chat/create#chat-create-stream)
- [`stream_options`](https://platform.openai.com/docs/api-reference/chat/create#chat-create-stream_options)
- [`temperature`](https://platform.openai.com/docs/api-reference/chat/create#chat-create-temperature)
- [`tool_choice`](https://platform.openai.com/docs/api-reference/chat/create#chat-create-tool_choice)
- [`top_logprobs`](https://platform.openai.com/docs/api-reference/chat/create#chat-create-top_logprobs)
- [`top_p`](https://platform.openai.com/docs/api-reference/chat/create#chat-create-top_p)
- [`user`](https://platform.openai.com/docs/api-reference/chat/create#chat-create-user)

A `max_completion_tokens` default applies only to a request that sets neither `max_completion_tokens` nor the older `max_tokens`, so a client that sends its output limit as `max_tokens` keeps that limit. In v2.4.3 and earlier, the default was added to a request that set `max_tokens`, and providers that read `max_completion_tokens` first used the default instead of the request's limit.

For a model with Spice [tools](./tools.md) enabled, `tool_choice: none`, set in the request or as a default override, calls the model without the Spice runtime tools. When the request has no tools of its own either, Spice sends neither `tool_choice` nor `parallel_tool_calls` to the provider, because a provider can reject these fields on a request that offers no tools. In v2.4.3 and earlier, Spice sent both fields as set, including a `parallel_tool_calls` default.

### Example: Setting Default Overrides

:::warning[Deprecated Default Overrides Parameters]

The `openai_` prefix is deprecated for non-OpenAI model providers. Use the [model provider prefix](../../components/models#model-provider-prefix) instead.

:::

To specify a default override for a parameter, use the [model provider prefix](../../components/models#model-provider-prefix) followed by the parameter name. For example, to set the `temperature` parameter to `0.1` for all requests with this model for Hugging Face model, use `hf_temperature: 0.1`. A `temperature` parameter in the request body will still override the default.

```yaml
models:
  - name: pirate-haikus
    from: openai:gpt-4o
    params:
      openai_temperature: 0.1
      openai_response_format: { 'type': 'json_object' }
```

When sending this payload to spice `/v1/chat/completions`:

```js
{
  "model": "pirate-haikus",
  "messages": [
    {
      "role": "user",
      "content": "What is the capital of France?"
    }
  ],
  "temperature": 0.5
}
```

Will be passed to the OpenAI API as:

```js
{
  "model": "gpt-4",
  "messages": [
    {
      "role": "user",
      "content": "What is the capital of France?"
    }
  ],
  "temperature": 0.5,                          // temperature overriden by value in request body
  "response_format": { "type": "json_object" } // default response format from model configuration
}
```

### System Prompt

In addition to any system prompts provided in message dialogue, or added by model providers, Spice can configure an additional system prompt.

```yaml
models:
  - name: pirate-haikus
    from: openai:gpt-4o
    params:
      system_prompt: |
        Write everything in Haiku like a pirate
```

Any request to [HTTP `v1/chat/completion`](../../api/HTTP/post-chat-completions) or `v1/responses` will include the configured system prompt. For `v1/responses`, the system prompt is set as the `instructions` field. If client-provided `instructions` are also included in the request, both are combined: the configured system prompt appears first, followed by the client instructions.

### Example: Enforcing default structured output and using system prompt

This example demonstrates how to create a specialized math tutoring model by combining system prompts with structured JSON output.
The configuration ensures consistent, step-by-step mathematical solutions in a machine-readable format.

```yaml
models:
  - name: math-tutor
    from: openai:gpt-4o
    params:
      system_prompt: |
        You are a helpful math tutor. Guide the user through the solution step by step.
      openai_response_format:
        type: json_schema
        json_schema:
          name: math_reasoning
          schema:
            type: object
            properties:
              steps:
                type: array
                items:
                  type: object
                  properties:
                    explanation:
                      type: string
                    output:
                      type: string
                  required:
                    - explanation
                    - output
                  additionalProperties: false
              final_answer:
                type: string
            required:
              - steps
              - final_answer
            additionalProperties: false
          strict: true
```

To use the configured math tutor, send a simple request to the chat completions endpoint:

```shell
curl -s -XPOST http://localhost:8090/v1/chat/completions -H "Content-Type: application/json" -d \
    '{
      "model": "math-tutor",
      "messages": [{
        "role": "user",
        "content" :"how can I solve 8x + 7 = -23"
      }]
    }' \
  | jq '.choices[0].message.content | fromjson'
```

Example response:

```json
{
  "final_answer": "x = -3.75",
  "steps": [
    {
      "explanation": "We start with the given equation that we need to solve.",
      "output": "8x + 7 = -23"
    },
    {
      "explanation": "Our goal is to solve for x. We can start by isolating the term with x on one side of the equation. To do this, we need to eliminate the constant term (7) on the left side. We subtract 7 from both sides of the equation in order to keep it balanced.",
      "output": "8x + 7 - 7 = -23 - 7"
    },
    {
      "explanation": "Subtracting 7 from both sides simplifies the equation. On the left side, the +7 and -7 cancel out, leaving just the term with the variable.",
      "output": "8x = -30"
    },
    {
      "explanation": "Now, we have 8 times x equals -30. To solve for x, we divide both sides of the equation by the coefficient of x, which is 8.",
      "output": "8x / 8 = -30 / 8"
    },
    {
      "explanation": "Dividing both sides results in x on the left side and simplifies the fraction on the right side. The fraction -30/8 can be simplified further by dividing both the numerator and the denominator by their greatest common divisor, which is 2.",
      "output": "x = -3.75"
    },
    {
      "explanation": "The solution has been simplified completely, giving us the value of x.",
      "output": "x = -3.75"
    }
  ]
}
```

Visit [OpenAI Structured Outputs](https://platform.openai.com/docs/guides/structured-outputs) for more information on how to use structured output formats.

### Prompt Caching

Spice supports provider-aware prompt caching to reduce latency and cost for repeated prompts. Set `prompt_cache_key` on a model to enable the provider's native caching mechanism.

```yaml
models:
  - from: openai:gpt-4o
    name: my_model
    params:
      prompt_cache_key: "schema-context"
```

When `prompt_cache_key` is set as a model default, it is injected into every Chat API and Responses API request to that model (unless the request itself provides one). The key is mapped into the appropriate provider-native mechanism — for example, Anthropic's `cache_control`, xAI's `x-grok-conv-id` header, or Bedrock's `CachePoint` block. See the [full provider mapping](../../reference/spicepod/models#paramsprompt_cache_key).

For the OpenAI Responses API, `prompt_cache_retention` can also be set to request a retention duration (e.g. `"24h"`).

The `prompt_cache_key` can also be passed per-request in the [`/v1/nsql` API](../../api/HTTP/post-nsql) body to enable caching for text-to-SQL queries.

For local models served by mistral.rs (safetensors models, and GGUF models with `distributed_backend: ring` of an architecture llama.cpp does not split across nodes), paged-attention scheduling is requested automatically for KV-cache prefix reuse, but it is not used everywhere: it needs a CUDA build on Unix with a CUDA device actually available, and even there the engine serves dense attention for architectures that have no paged kernel. On a `from: file:` model, `paged_attention: disabled` forces dense attention with a contiguous KV cache; a `huggingface:` model always takes the automatic path.

A GGUF model on a single node, or split across nodes by llama.cpp, is served by llama.cpp, which reuses the prompt prefix a request shares with the tokens its KV cache holds from earlier requests, without `prompt_cache_key`. Reuse is scoped to the caller: a request reuses only what requests from the same authenticated principal left in the cache, and a request from another principal starts the cache over. Unauthenticated requests share one scope. `prompt_cache_key` and `paged_attention` have no effect on it. In v2.4.x and earlier, llama.cpp starts each request from an empty KV cache. See [Local GGUF Models](../../components/models/index.md#local-gguf-models).
