---
title: 'Workers'
description: 'Schedule SQL queries and prompts that call a model or route in Spice.'
sidebar_label: 'Workers'
sidebar_position: 17
---

Workers run SQL queries or send prompts on a schedule. On Spice v2.5 or later, a prompt can use a chat model or a [model route](../large-language-models/model-routing.md).

## Schedule a prompt

This Spicepod sends a prompt to `chat` each day at 08:00. Configure the `OPENAI_API_KEY` secret for the hosted target.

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

workers:
  - name: daily_tip
    model: chat
    cron: '0 8 * * *'
    params:
      prompt: Suggest one way to reduce query latency.
```

For a single model, set `model: local` instead. Each run uses the loaded model or route. Changing the route updates both clients and scheduled prompts.

The Spicepod stores the prompt even when zero data retention is enabled. Keep secrets out of the prompt. Scheduled prompts run with the runtime's permissions. Review the tools the model can call.


## Schedule SQL

Add a worker with `sql` and `cron` to run a query every hour.

```yaml
workers:
  - name: hourly_check
    cron: '0 * * * *'
    sql: SELECT CURRENT_TIMESTAMP
```

## Check a schedule

Run `spice workers` or call `GET /v1/workers`. A prompt worker has `is_llm: true`. Check `scheduled_worker` entries in `runtime.task_history` for individual runs when task history is enabled.

Call the model or route name for interactive requests. To upgrade an older Spicepod, [migrate worker routing](../large-language-models/model-routing.md#migrate-a-worker) before starting Spice v2.5.

See the [workers reference](../../reference/spicepod/workers.md) for the configuration fields.
