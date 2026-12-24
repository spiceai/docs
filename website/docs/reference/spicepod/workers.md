---
title: 'Workers'
sidebar_label: 'Workers'
description: 'Workers YAML reference'
---

Workers run one task on a [cron schedule](../cron). A prompt worker selects an entry in [`models`](./models.md). A SQL worker runs a query.

## `workers`

```yaml
workers:
  - name: daily_tip
    model: chat
    cron: '0 8 * * *'
    params:
      prompt: Suggest one way to reduce query latency.
  - name: hourly_check
    sql: SELECT CURRENT_TIMESTAMP
    cron: '0 * * * *'
```

### `name`

Choose a unique name within `workers`. Use this name to find the worker in `spice workers` or `GET /v1/workers`.

### `description`

Optional text that describes the task.

### `model`

On Spice v2.5 or later, set `model` to a chat model or [route](../../features/large-language-models/model-routing.md) in the same Spicepod. The worker uses the loaded model each time it runs. Embedding models cannot answer chat prompts.

Set exactly one of `model` and `sql`. [Migrate older `load_balance` workers](../../features/large-language-models/model-routing.md#migrate-a-worker) before upgrading.

### `cron`

Specify when to run the task. Prompt workers require a schedule. A SQL worker without a schedule does not run automatically.

Each runtime that loads a worker runs its own schedule. If two replicas load the same worker, both can run the task. Use one scheduler for tasks that must run once. Make tool calls safe to repeat.

### `params.prompt`

A prompt worker requires a nonempty string. The worker sends the prompt as a user message. The runtime executes it with operator permissions, including access to configured tools. Review those tools before enabling the schedule.

The Spicepod stores this text. [Zero data retention](./runtime.md#runtimezero_data_retention) controls request and response capture at runtime. Keep secrets out of the prompt.

### `sql`

The SQL statement to run at each scheduled time. The runtime executes the statement and consumes its results.
