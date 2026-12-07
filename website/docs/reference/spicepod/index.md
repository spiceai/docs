---
title: 'YAML syntax for Spicepod manifests'
sidebar_position: 1
sidebar_label: 'Spicepod specification'
description: 'Detailed documentation on the Spicepod manifest syntax (spicepod.yaml)'
tags:
  - reference
  - spicepod
  - yaml
  - manifest
---

Spicepod manifests use YAML syntax. By default they are stored in the root directory of the application and named `spicepod.yaml` or `spicepod.yml` — when the runtime is given a directory path, it looks for one of those two filenames. The runtime also accepts any YAML file path directly (e.g. `spiced ./configs/my-app.yaml`); files passed by path must declare `kind: Spicepod` and a recognized `version` and are otherwise rejected with an explicit error.

:::info[Tip]

Readers who are new to YAML can find a primer in "[Learn YAML in Y minutes](https://learnxinyminutes.com/docs/yaml/)."

:::

A manifest can reuse a node with YAML [anchors and aliases](https://yaml.org/spec/1.2.2/#anchors-and-aliases), which copy the anchored node each place an alias names it. A Spicepod file, the root `spicepod.yaml` or a [dependency's](#dependencies), whose aliases would make loading copy more than 1,000,000 nodes and characters is refused, with an error that ends:

```text
loading the YAML would copy more than 1000000 nodes and characters for its anchors and aliases: anchor smaller nodes or use fewer aliases
```

Each node counts one, and a scalar also counts the length of its text. The limit keeps a small file from expanding past the host's memory while it loads.

## `version`

The version of the Spicepod manifest. The current version is `v2`.

## `kind`

The kind of Spicepod manifest. The kind is `Spicepod`.

## `name`

The name of the Spicepod.

## `secrets`

The secrets section in the Spicepod manifest is optional and is used to configure how secrets are stored and accessed by the Spicepod. For more information, see [Secret Stores](../components/secret-stores).

### `secrets.from`

The `from` field is a string that represents the Uniform Resource Identifier (URI) for the secret store. This URI is composed of two parts: a prefix indicating the Secret Store to use, and an optional selector that specifies the secret to retrieve.

The syntax for the `from` field is as follows:

```yaml
from: <secret_store>:<selector>
```

Where:

- `<secret_store>`: The Secret Store to use

  Currently supported secret stores:
  - [`env`](../components/secret-stores/env)
  - [`kubernetes`](../components/secret-stores/kubernetes)
  - [`keyring`](../components/secret-stores/keyring)
  - [`aws-secrets-manager`](../components/secret-stores/aws-secrets-manager)

  If no secret stores are explicitly specified, it defaults to `env`.

- `<selector>`: The secret within the secret store to load.

The type of secret store for reading secrets.

Example

```yaml
secrets:
  - from: env
    name: env
```

### `secrets.name`

The name of the secret store. This is used to reference the store in the secret replacement syntax, `${<secret_store_name>:<key_name>}`.

## `runtime`

The `runtime` section specifies configuration settings for the Spice runtime. For detailed documentation, see the [Runtime YAML reference](spicepod/runtime).

## `metadata`

An optional `map` of metadata.

**Example**

```yaml
metadata:
  epoch_time: 1605312000
  period: 72h
  interval: 1m
  granularity: 10s
  episodes: 10
```

## `datasets`

A Spicepod can contain one or more [datasets](spicepod/datasets) referenced by relative path.

**Example**

A datasets referenced by relative path.

```yaml
datasets:
  - ref: datasets/uniswap_v2_eth_usdc
```

A dataset defined inline.

```yaml
datasets:
  - from: spice.ai/spiceai/quickstart/datasets/taxi_trips
    name: taxi_trips
    acceleration:
      enabled: true
      refresh_mode: full
      refresh_check_interval: 1h
```

## `catalogs`

A Spicepod can contain one or more [catalogs](spicepod/catalogs), each of which connects to an external data catalog and exposes its schemas and tables without a dataset entry per table.

**Example**

```yaml
catalogs:
  - from: spice.ai:demo-org/tpch # The `tpch` app of the `demo-org` organization
    name: marketplace
    params:
      spiceai_api_key: ${secrets:SPICEAI_API_KEY}
      spiceai_region: us-east-1
    include:
      - 'tpch.*' # Include only the "tpch" tables.
```

## `snapshots` {#snapshots}

:::warning[Deprecated]
Acceleration snapshots are disabled in v2.5, so a v2.5 runtime ignores the top-level `snapshots` section and logs a warning at startup and on each hot reload. Remove the section. See [Removal](../../features/data-acceleration/snapshots.md#removal). The rest of this section describes v2.4 behavior.

The top-level `snapshots` section is deprecated and will be removed in a future release. Snapshots are stored in the `snapshots/` folder of [`runtime.state.location`](./runtime.md#runtimestate). A dataset overrides the location, params, and failure behavior with [`acceleration.snapshots_location`](./datasets.md#accelerationsnapshots_location), [`acceleration.snapshots_params`](./datasets.md#accelerationsnapshots_params), and [`acceleration.snapshots_bootstrap_on_failure_behavior`](./datasets.md#accelerationsnapshots_bootstrap_on_failure_behavior). A Spicepod that sets the section logs a startup warning that shows the replacement configuration. See [Migrate from the top-level `snapshots` section](../../features/data-acceleration/snapshots.md#migrate-from-the-top-level-snapshots-section).
:::

Optional. Configure managed acceleration snapshots that Spice can use to bootstrap file-based accelerations. When enabled, datasets that opt in with [`acceleration.snapshots`](spicepod/datasets#accelerationsnapshots) will download database files from the snapshot location if the local file is missing, and will optionally write new snapshots after each refresh. Cayenne accelerations running in `mode: file` are supported.

```yaml
snapshots:
  enabled: true
  location: s3://my_bucket/snapshots/
  bootstrap_on_failure_behavior: warn # warn | retry | fallback
  params:
    s3_auth: iam_role
```

### `snapshots.enabled`

Enable or disable snapshot management globally. Defaults to `true`.

### `snapshots.location`

The folder where snapshots are stored. Supports S3 bucket URIs (`s3://bucket/prefix/`), Azure ADLS Gen2 URIs (`abfss://container@account.dfs.core.windows.net/path/`), Google Cloud Storage URIs (`gs://bucket/prefix/`), and local filesystem URIs (`file:///path/to/folder/`). The value must be a URI with a scheme: a bare filesystem path such as `/var/spice/snapshots` is not a valid URI, so it fails to parse and snapshots are disabled with an error logged. The location must resolve to a single folder; Spice creates per-dataset folders underneath using Hive-style partitions (`month=YYYY-MM/day=YYYY-MM-DD/dataset=<name>`).

When `location` is not set and the Spicepod sets [`runtime.state`](spicepod/runtime#runtimestate), snapshots go to `<runtime.state.location>/snapshots/`. A `location` that is set takes precedence over `runtime.state`, and a dataset's `acceleration.snapshots_location` takes precedence over `location`. See [Store snapshots under `runtime.state`](../features/data-acceleration/snapshots#store-snapshots-under-runtimestate).

The location's store must enforce conditional writes (create only if absent, update only at the version read), because every publisher updates the location's shared `metadata.json` with them. Amazon S3, Azure ADLS Gen2, Google Cloud Storage, and local `file://` directories do. Each Spice instance probes the store before it creates a dataset's first snapshot, and refuses a store that does not enforce them. The probe creates, updates, and then deletes a `.spice-conditional-write-probe-<id>` object under the location. The credentials of every instance that publishes snapshots need permission to create and update that object. Permission to delete it is needed only for cleanup: a failed delete does not change the probe result and leaves the probe object behind. See [Conditional writes on the snapshot location](../features/data-acceleration/snapshots#conditional-writes-on-the-snapshot-location).

Keep a cloud `location` on standard S3, GCS, or ADLS so bucket or object replication and readers in another region can use the prefix. Each snapshot written there is a complete copy of the acceleration file. This location is separate from Cayenne's S3 Express One Zone data tier (`cayenne_file_path`, `cayenne_s3_*`), which does not substitute for the snapshot bucket. See [Snapshots](../features/data-acceleration/snapshots).

### `snapshots.bootstrap_on_failure_behavior`

Controls what happens when Spice cannot load the most recent snapshot on startup, for datasets that do not set `acceleration.snapshots_bootstrap_on_failure_behavior`. Valid values:

- `warn` (default) – Log a warning and continue with an empty acceleration.
- `retry` – Retry the newest snapshot until it loads successfully.
- `fallback` – Attempt older snapshots in the same dataset folder until one works.

### `snapshots.params`

Optional key-value map passed to the snapshot storage layer. When `location` points to S3, `params` accepts these [S3 parameters](../components/data-connectors/s3): `s3_region`, `s3_endpoint`, `s3_auth` (`iam_role` or `key`; default `iam_role`), `s3_key`, `s3_secret`, `s3_session_token`, `s3_queue_url`, `client_timeout`, and `allow_http`. Spice ignores other keys and logs a warning for each. Snapshots default to `s3_auth: iam_role`, which differs from the S3 dataset default of `public`. With `s3_auth: key`, both `s3_key` and `s3_secret` must be set, or the snapshot location is not used and Spice logs an error. Azure ADLS locations also accept the Azure connector parameters, and GCS locations the GCS connector parameter names (such as `gcs_service_account_key`), for explicit credential overrides; when no overrides are supplied, Spice reads standard environment variables for each cloud provider. Values can reference secrets with `${secrets:<name>}` for all three. An invalid S3 parameter value, such as `s3_auth: public`, disables snapshots for the dataset with an error; Spice does not fall back to default parameters. When `s3_queue_url` is set, the dataset fails to register with the parameter error instead.

For snapshots stored under `runtime.state`, `params` replaces `runtime.state.params` as a whole. When `params` is not set, those snapshots use `runtime.state.params`. A dataset that sets `acceleration.snapshots_params` uses those instead, and a dataset that sets `acceleration.snapshots_location` without `snapshots_params` uses no params.

## `models`

A Spicepod can contain one or more [models](spicepod/models) referenced by relative path.

**Example**

A model referenced by path.

```yaml
models:
  - from: models/drive_stats
```

A model defined inline.

```yaml
models:
  - from: spice.ai:openai/gpt-4o
    name: cloud_llm
    params:
      spiceai_api_key: ${secrets:SPICEAI_API_KEY}
```

## `embeddings`

A Spicepod can contain one or more [embeddings](spicepod/embeddings) referenced by relative path.

**Example**

An embeddings model referenced by path.

```yaml
embeddings:
  - from: embeddings/openai_text_embedding_3
```

An embedding defined inline.

```yaml
embeddings:
  - name: hf_baai_bge
    from: huggingface:huggingface.co/BAAI/bge-small-en-v1.5
```

## `rerankers`

A Spicepod can contain one or more [rerankers](spicepod/rerankers), which the `rerank()` SQL function uses to reorder search results.

```yaml
rerankers:
  - name: cohere_rr
    from: cohere:rerank-v3.5
    params:
      api_key: ${secrets:COHERE_API_KEY}
```

## `dependencies`

A list of dependent Spicepods. Each entry is a Spicepod reference, either a spicerack.org slug such as `spiceai/quickstart` or a path under `spicepods/`, written in the short form or as a mapping with `from` and `trust`:

```yaml
dependencies:
  - lukekim/demo
  - from: spicehq/nfts
    trust: restricted
  - { from: acme/support, trust: full }
```

`trust` sets which components the root `spicepod.yaml` accepts from the dependency:

| Value | Description |
| --- | --- |
| `restricted` | Default, and the trust level of the short form. The dependency may declare any component except one that runs a program or loads native code on the host. |
| `full` | The dependency may declare any component the root Spicepod may. |

A component that runs a program or loads native code on the host is a tool with a `from: mcp:<command>` that starts a local program rather than connecting to an `http://` or `https://` server, an `adbc` dataset or catalog whose driver is given as a path to a library file, or a function with a `build:` command. The runtime leaves such a tool, dataset, or catalog out when it comes from a `restricted` dependency, loads the rest of the dependency, and logs an error that names the component and the entry that trusts it. `spice build` refuses to run a `restricted` dependency's `build:` command.

```
ERROR runtime: Failed to load tool 'fetch' from Spicepod dependency 'acme/support': the tool starts the program 'docker' on this host, and a dependency may do that only when spicepod.yaml trusts it. To trust it, replace `- acme/support` under `dependencies:` with `- { from: acme/support, trust: full }`. See: https://spiceai.org/docs/reference/spicepod#dependencies
```

A mapping entry accepts only `from` and `trust`. Another key, or a `trust` value other than `restricted` or `full`, is an error. In v2.4.x and earlier, `dependencies` accepted only the short form and had no trust levels.

The runtime keeps one component per name, so a dependency cannot declare a component under a name that `spicepod.yaml`, or a dependency listed before it, already uses. The runtime does not start, and the error names both components and the Spicepods that declare them:

```text
<Spicepod> declares <component>, but <other Spicepod> already declares <component>, and the runtime keeps one component per name: rename one of them.
```

Names are compared the way the runtime resolves them. Dataset and view names are table names: a name without a schema is in `public`, and unquoted parts ignore case. Models, workers, and rerankers share one set of names, and scalar functions share the set of tool names. Other names ignore case. In v2.4.3 and earlier, the runtime started with such a name and kept only one of the two components.

## `views` {#views}

A Spicepod can contain one or more views which are virtual tables defined by SQL queries.

**Example**

```yaml
views:
  - name: rankings
    sql: |
      WITH a AS (
        SELECT products.id, SUM(count) AS count
        FROM orders
        INNER JOIN products ON orders.product_id = products.id
        GROUP BY products.id
      )
      SELECT name, count
      FROM products
      LEFT JOIN a ON products.id = a.id
      ORDER BY count DESC
      LIMIT 5
```

## `workers`

A Spicepod can contain one or more [workers](spicepod/workers) defining configurable units of compute.

**Example**

```yaml
workers:
  - name: round-robin
    description: |
      Distributes requests between 'llama3_2' and 'gpt4_1' models in a round-robin fashion.
    load_balance:
      routing:
        - from: llama3_2
        - from: gpt4_1
  - name: fallback
    description: |
      Attempts 'gpt4_1' first, then 'llama3_2', then 'anth_haiku' if previous models fail.
    load_balance:
      routing:
        - from: llama3_2
          order: 2
        - from: gpt4_1
          order: 1
        - from: anth_haiku
          order: 3
  - name: weighted
    description: |
      Routes 80% of traffic to 'llama3_2'.
    load_balance:
      routing:
        - from: llama3_2
          weight: 4
        - from: gpt4_1
          weight: 1
```

For a complete specification of worker configuration, see the [Workers Reference](spicepod/workers).

## `tools`

A Spicepod can contain one or more [tools](spicepod/tools) that the runtime or a language model can call, such as tools served by an MCP server.

**Example**

```yaml
tools:
  - name: my_mcp_tool
    from: mcp:http://localhost:8090/v1/mcp
    description: 'An MCP tool.'
```

## `functions`

A Spicepod can contain one or more [functions](spicepod/functions), user-defined scalar or table functions that Spice registers in its SQL engine. The `functions` section is used only when [`runtime.functions.enabled`](spicepod/runtime#runtimefunctions) is `true`.

**Example**

```yaml
runtime:
  functions:
    enabled: true

functions:
  - name: double_it
    from: sql
    description: Double a 64-bit integer.
    volatility: immutable
    signature:
      args:
        - { name: x, type: int64 }
      returns: int64
    body: 'x * 2'
```

## `management`

Optional. Connects a self-hosted runtime to the [Spice Cloud Platform](../monitoring/spice-cloud), which receives the runtime's task history. `api_key` is required.

**Example**

```yaml
management:
  api_key: ${secrets:SPICEAI_API_KEY}
```
