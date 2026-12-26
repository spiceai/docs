---
title: 'Model Routing'
sidebar_label: 'Model Routing'
description: 'Define a model or an embedding model as a route over other models of the Spicepod, with fallback, weighted, round robin, and lowest latency strategies.'
sidebar_position: 11
pagination_prev: null
pagination_next: null
tags:
  - models
  - embeddings
---

Give clients one model name, such as `chat`. Spice can try a local model first, split traffic between models, or prefer a target with low latency. Clients keep using the same name when the targets change.

:::info

Model routes require Spice v2.5 or later. [Migrate any workers that use `load_balance`](#migrate-a-worker) before upgrading.

:::

## Define a route

Define the targets and the route in the same section, either `models` or `embeddings`. Use `from` for the underlying models and `route` for the model that clients call.

In this example, `chat` tries `local` first. If it fails or takes more than 20 seconds to start its answer, Spice tries `hosted`. Configure the `OPENAI_API_KEY` secret for the hosted model.

```yaml
models:
  - name: local
    from: huggingface:huggingface.co/Qwen/Qwen3-8B-GGUF
  - name: hosted
    from: openai:gpt-4o-mini
    params:
      openai_api_key: ${secrets:OPENAI_API_KEY}

  - name: chat
    route:
      timeout: 20s
      targets: [local, hosted]
```

A client calls the route as it calls a model:

```bash
curl http://localhost:8090/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{"model": "chat", "messages": [{"role": "user", "content": "Hello"}]}'
```

The response returns `chat` in the `model` field.

## Schedule a prompt

A [worker](../workers/index.md) can call the same `chat` route as a client. Add this worker to the Spicepod above.

```yaml
workers:
  - name: daily_tip
    model: chat
    cron: '0 8 * * *'
    params:
      prompt: Suggest one way to reduce query latency.
```

For a single model, set `model: local` instead. Each run uses the loaded model or route. Changing the route updates both clients and scheduled prompts.

Each runtime that loads a worker runs its own schedule. If two replicas load the same worker, both can run the task. Use one scheduler for tasks that must run once. Make tool calls safe to repeat.

The Spicepod stores the prompt even when zero data retention is enabled. Keep secrets out of the prompt. Scheduled prompts run with the runtime's permissions. Review the tools the model can call.

## Choose a strategy

The `strategy` sets the order in which the targets get a request. When a target fails, the next target in that order gets the request.

| Strategy               | Order of the targets                                                                                                                                                                                  |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fallback` (default)   | The order of the list.                                                                                                                                                                                |
| `weighted`             | One target at random, in proportion to its `weight` (default `1`), then the others by weight, highest first. A target with weight `0` gets a request only when the others fail.                       |
| `round_robin`          | Each target in turn, then the others in turn.                                                                                                                                                         |
| `lowest_latency`       | The lowest moving average of time to first token first. Each target gets one request first, in list order. A target with no request for 10 seconds gets the next one, so the route sees a target that got faster. |

A weighted route sends a share of traffic to each target. This route sends about 90% of requests to `current` and 10% to `candidate`:

```yaml
models:
  - name: rollout
    route:
      strategy: weighted
      targets:
        - model: current
          weight: 9
        - model: candidate
          weight: 1
```

Only the `weighted` strategy uses `weight`. A route that sets a weight under another strategy fails to load.

## Set the route's params

A route takes the `params` that shape what a client gets from a model: `system_prompt`, `tools`, `tool_recursion_limit`, `parameterized_prompt`, and request defaults such as `temperature`. They apply to each request the route serves, whichever target answers:

```yaml
models:
  - name: chat
    route:
      targets: [local, hosted]
    params:
      tools: auto
      system_prompt: Answer in one paragraph.
```

The route runs its own tools, so each round of tool calls goes through the route and can go to the next target. A target serves a route without its own `tools`. A target's own `system_prompt` and request defaults still apply: its system prompt comes before the route's, and where both set a request default, the route's applies.

## Failover and health

A route moves a request to the next target when a target returns an error, is rate limited, closes its stream before any output, or sends no first output within `timeout`. The first output is the first text, reasoning, refusal, or tool call, or the chunk that ends the answer. Once it arrives, the route stays with that target.

The route streams each request to its target, whether or not the client streams. A client that does not stream gets the whole answer at the end, so `timeout` limits the wait for the first output in both cases.

A target that fails 3 requests in a row is passed over for 30 seconds, then gets requests again. A request that a target refuses as invalid (HTTP 400) also goes to the next target, but does not count against the target's health, because it says something about the request, not the target. When every loaded target is passed over, they still get requests.

When every target the route tries fails, the error names each target and why it failed. When every target was rate limited, the route answers HTTP 429. When every target refused the request as invalid, the route answers HTTP 400.

A chat route loads at once. A target that is not loaded when a request arrives, such as a local model that is still downloading, is passed over until it loads.

## Embeddings routes

An embeddings route sends each request to one of several embedding models. Its targets must be the same model: vectors from different models are not comparable, so a search that embeds its query with one model finds nothing useful among vectors that another model wrote. A common use is the same model from two providers. This route sends each request to OpenAI, and to Azure OpenAI when OpenAI fails:

```yaml
embeddings:
  - name: openai_embed
    from: openai:text-embedding-3-small
    params:
      openai_api_key: ${secrets:OPENAI_API_KEY}
  - name: azure_embed
    from: azure:text-embedding-3-small
    params:
      endpoint: ${secrets:SPICE_AZURE_AI_ENDPOINT}
      azure_deployment_name: text-embedding-3-small
      azure_api_version: 2023-05-15
      azure_api_key: ${secrets:SPICE_AZURE_API_KEY}

  - name: embed
    route:
      targets: [openai_embed, azure_embed]
```

An embeddings route loads once its first target loads. The first target sets the size of the route's vectors, and the vectors that each other target must match, so the route's vectors stay in the same space after a restart. Before another target serves, the route embeds three fixed texts with it and compares the vectors with those of the first target. A target whose vectors have another size, or whose vectors for any text have a cosine similarity below 0.9 with the first target's, gets no request, and the runtime logs why:

```
Route 'embed' passes over model 'azure_embed': its vectors are not in the route's vector space (cosine similarity 0.12, below 0.9). The targets of an embeddings route must be the same model. Remove 'azure_embed' from the route, or change it to the model of the route's other targets.
```

The check sends only the fixed texts. A target that reloads is checked again, and a request waits up to 10 seconds for that check. A check that fails, or takes longer than 10 seconds, passes over the target and runs again 30 seconds later. No request waits for that later check. For an embeddings route, `timeout` limits the time each target takes to answer.

A change to a target of an embeddings route reloads the route, and the datasets and views that embed with the route.

## Validation

A route that has a problem fails to load, and its status names the problem and the fix. A route fails to load when it:

- sets both `from` and `route`;
- names a target that is not a model in the same section;
- lists itself, or lists a target more than once;
- leads back to itself through other routes;
- sets a weight under a strategy other than `weighted`;
- sets a `timeout` that is not a duration greater than zero.

For example:

```
Route 'chat' lists 'hosted-typo', which is not a model in this Spicepod. Set the target to the name of a model under models.
```

## Monitor a route

`GET /v1/models` lists each chat route with `owned_by: spiceai` and its `route`: the strategy and the targets. With `?status=true`, each target also has its status.

Spice records two metrics for each routed request:

| Metric                                 | Type        | Dimensions                                                                       |
| -------------------------------------- | ----------- | -------------------------------------------------------------------------------- |
| `model_route_requests`                 | _count_     | `model` (the route), `target`, `outcome`: `ok`, `error`, `timeout`, `rate_limited` or `skipped` |
| `model_route_first_token_duration_ms`  | _histogram_ | `model`, `target`. For an embeddings route, the time to the answer.              |

Chat and embedding routes share metrics when both the route name and target name match. For example, one successful chat request and one successful embedding request increase the same counter by two. Give the routes different names to track them separately.

A `skipped` outcome counts a target that a request passed over, because the target was not loaded, was passed over for its health, or failed the vector check of an embeddings route.

In [task history](../../reference/task_history.md), the label `route_target` names the target that answered. A chat route has an `ai_completion` row for each request it sends to a target, one per round of tool calls, with the label. An embeddings route's `text_embed` rows have it too.

## Zero data retention

Set [`runtime.zero_data_retention: enabled`](../../reference/spicepod/runtime.md#runtimezero_data_retention) to keep request and response content out of task history and traces. The default is `disabled`.

Spice checks each target, including fallback targets. Declare `params.zero_data_retention: true` on each hosted target only after confirming the provider agreement. A declaration on the route cannot replace a target's declaration.

## Migrate a worker

Spice v2.5 rejects `workers[].load_balance`. Move routing to `models` and keep the old worker name as the route name. Clients can keep using that name.

List each target's `from` value in `route.targets`. For weighted routing, use `{ model: name, weight: number }` for each target.

| Worker entries | Route strategy | How to list the targets |
| --- | --- | --- |
| Each has `order` | `fallback` (default) | Sort by ascending `order`. Keep tied targets in their original order. Omit `order`. |
| Each has `weight` | `weighted` | Keep each weight, including zero. |
| Each has only `from` | `round_robin` | Keep the original list order. |

Remove the old worker if it served only client requests. For a scheduled prompt, keep `cron` and `params.prompt` on the worker. Replace `load_balance` with `model`.

For example, assume the original scheduled worker is named `chat`. Its targets are `local` with order 1 and `hosted` with order 2. Add the route alongside the two existing models and update the worker in the same edit.

```yaml
models:
  - name: local
    from: huggingface:huggingface.co/Qwen/Qwen3-8B-GGUF
  - name: hosted
    from: openai:gpt-4o-mini
    params:
      openai_api_key: ${secrets:OPENAI_API_KEY}
  - name: chat
    route:
      targets: [local, hosted]

workers:
  - name: chat
    model: chat
    cron: '0 8 * * *'
    params:
      prompt: Suggest one way to reduce query latency.
```

The worker and the route have separate names in separate sections. They can share a name. A worker name alone does not create a model endpoint.

Set [`params.tools`](#set-the-routes-params) on the route if the old worker used tools from its targets. Verify the schedule with `spice workers`. Check the route and its targets with `GET /v1/models?status=true`.

## Related

- [`models` reference](../../reference/spicepod/models.md#route)
- [`embeddings` reference](../../reference/spicepod/embeddings.md#route)
- [Large Language Models](./index.md)
- [Embeddings](../embeddings/index.md)
