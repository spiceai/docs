---
title: 'spiced'
sidebar_label: 'spiced'
description: 'Command-line reference for the spiced runtime binary — flags, defaults, and differences from spice run.'
keywords: [spice.ai, cli, spiced, runtime, binary, flags]
pagination_prev: null
pagination_next: null
---

`spiced` is the Spice.ai runtime binary. It hosts the HTTP and Flight servers, loads a Spicepod, and serves queries.

Most users invoke `spiced` indirectly via [`spice run`](./run), which installs the runtime, applies developer-friendly defaults, and forwards CLI arguments. This page documents `spiced` itself for operators who run the binary directly (for example in containers, systemd units, or CI).

### Usage

```shell
spiced [flags] [SPICEPOD_PATH]
```

If `SPICEPOD_PATH` is omitted, `spiced` uses the current working directory. When the path resolves to a directory, the runtime loads `spicepod.yaml` (or `spicepod.yml`) from inside it. When the path resolves to a file, any YAML filename is accepted (e.g. `spiced ./configs/my-app.yaml`); the file must declare `kind: Spicepod` and a recognized `version` — otherwise `spiced` exits with an explicit validation error.

### Runtime flags

- `--http <BIND_ADDRESS>` — HTTP server bind address. Default: `127.0.0.1:8090`.
- `--flight <FLIGHT_BIND_ADDRESS>` — Arrow Flight server bind address. Default: `127.0.0.1:50051`.
- `--metrics <BIND_ADDRESS>` — Enable the Prometheus scrape endpoint on the given address. Disabled by default.
- `--pods-watcher-enabled` — Watch the Spicepod directory for changes and hot-reload. Disabled by default.
- `--telemetry-enabled <true|false>` — Override anonymous telemetry collection. When unset, the value is taken from `runtime.telemetry.enabled` in the Spicepod.
- `--version` — Print the runtime version, followed by the commit it was built from, such as `v2.5.0+models (6c9b6e4a7e)`, and exit.
- `-v`, `--verbose` — Increase log verbosity. Repeat (`-vv`) for debug output.
- `--very-verbose` — Equivalent to `-vv`.
- `--set-runtime <key.subkey=value>` — Override a runtime configuration value. Can be repeated; see [examples in `spice run`](./run#--set-runtime).

### Hot reload

With `--pods-watcher-enabled`, which `spice run` sets, the runtime applies edits to the Spicepod without a restart. A reload also does the following:

- A view that reads a dataset the edit adds, changes, or removes registers again, including a view that reads the dataset in a subquery or through another view. The view then reads the dataset as the Spicepod now declares it, or fails when the dataset was removed. An accelerated view with `mode: file` and an existing acceleration is the exception: it can keep serving its persisted rows after its dataset is removed, as it can at startup (see [Views](../../features/views/index.md#limitations-and-considerations)). When its data must stop being queryable, remove such a view as well, together with every view that reads it, directly or through other views, because removing a view does not re-register the views that read it.
- When an edit changes an accelerated dataset while its source is unavailable, so the dataset cannot load with its new configuration, the runtime retries loading it, as it does for a newly added dataset, and the dataset answers queries once the source is reachable. A later edit or removal of the dataset replaces the retry. The retry covers a load that fails after the dataset's connector is created. When the connector for the new configuration cannot be created, for example because a changed host cannot be reached, the runtime logs `Unable to update dataset <name>`, does not retry, and leaves the dataset as it was before the edit; the edit takes effect after the next change to the dataset or a restart. A failure to initialize the accelerator itself is not retried either.
- Changes to `embeddings:` and `rerankers:` take effect. An added model loads, a changed one loads again with its new configuration, and a removed one stops serving. A dataset or view that embeds with a changed model is unloaded before the new model loads, then loads again with the new model. A dataset or view with `mode: file` keeps the vectors it stored with the previous model, and the runtime logs a warning that names it. With [`mode: file_create`](../../reference/spicepod/datasets.md#accelerationmode), loading again creates a new acceleration file and removes the existing one, as at startup, so the rows it held are dropped; with snapshots enabled, the existing file is snapshotted first. Until a refresh writes those rows again, a search compares query vectors from the new model with vectors from the previous one, which gives meaningless rankings even when both models have the same dimensions. A refresh with `refresh_mode: append` writes only new rows. A [full refresh](../../features/data-acceleration/data-refresh.md#refresh-on-demand) writes every row again, but it replaces the acceleration with what the source and the dataset's refresh filters, such as `refresh_sql` or `refresh_data_window`, return now, so rows that only the acceleration still holds are dropped. An embedding model or reranker whose load fails for a reason other than its configuration, such as a provider outage or an `insufficient_quota` response, is retried in the background, at startup and on reload, until it loads. The retry loads the model itself: a view that failed to register while its embedding model was unavailable is not registered again when the model loads, so edit the view or restart the runtime. A Cloud Connect deployment does not reload embedding models or rerankers: it reports them as requiring a restart, and the deployed configuration takes effect at the next start.
- With the default [`ready_state: on_load`](../../reference/spicepod/runtime#runtimeready_state), [`/v1/ready`](../../api/HTTP/ready) does not wait for a component that was removed from the Spicepod before it finished loading.

When `spiced` starts with `--pods-watcher-enabled` and no `SPICEPOD_PATH`, as `spice run` starts it, and the Spicepod does not load, the runtime binds no port until it does. It logs the reason and loads the Spicepod again on each change to the directory:

```text
WARN spiced: Failed to load the spicepod in '<dir>', so the runtime does not start serving until it loads. Fix spicepod.yaml and the runtime starts. Cause: <the load error>
```

Once the Spicepod loads, the runtime logs `Loaded the spicepod in '<dir>'; starting the runtime.` and starts as it does from a valid Spicepod, so its [`runtime.auth`](../../reference/spicepod/runtime#runtimeauth) applies. Until then, `/health` and `/v1/ready` do not answer and the HTTP and Flight ports refuse connections, so a supervisor that probes the runtime sees it as down. A runtime with a Spice Cloud Connect identity does not wait: it starts without an app and waits for a deployment.

### TLS flags

These configure TLS for the HTTP and Flight servers.

- `--tls-enabled` — Enable TLS. Default: `false`.
- `--tls-certificate <PEM>` — TLS certificate as an inline PEM string.
- `--tls-certificate-file <PATH>` — Path to a PEM-encoded certificate file.
- `--tls-key <PEM>` — TLS private key as an inline PEM string.
- `--tls-key-file <PATH>` — Path to a PEM-encoded private key file.
- `--tls-client-auth-mode <MODE>` — How the HTTP and Flight servers treat client certificates: `none` (default) asks for none, `request` asks for a certificate but accepts a connection without one, and `required` needs a valid certificate signed by the client CA. Under `required`, the Flight server rejects a connection without one at the TLS handshake, while the HTTP server accepts the connection and answers `401` on every route except `/health` and `/v1/ready`. mTLS is included in the Spice.ai Enterprise distribution: the default open-source `spiced` refuses to start with `request` or `required`. See [Mutual TLS (mTLS)](../../api/tls/index.md#mutual-tls-mtls).
- `--tls-client-auth-ca-file <PATH>` — Path to a PEM-encoded CA bundle that verifies client certificates when the mode is `request` or `required`. The file is reloaded when it changes only when the server certificate and key are also files (`--tls-certificate-file` and `--tls-key-file`); with an inline certificate or key, it is read once at startup, and a change needs a restart.
- `--tls-client-auth-ca <PEM>` — The client CA bundle as an inline PEM string. Not reloaded. Use either this flag or `--tls-client-auth-ca-file`, not both. With `--tls-certificate-file` and `--tls-key-file`, the runtime refuses an inline client CA at startup; use `--tls-client-auth-ca-file` instead.

### Cluster flags

Used when running `spiced` as part of a [distributed cluster](../../features/distributed-query). Omit these for standalone operation.

- `--role <server|sidecar|scheduler|executor>` — The runtime's role. Default: `server`, or `executor` when `--scheduler-address` is set. `sidecar` runs Spice as an [application sidecar](#sidecar-role) and needs none of the other cluster flags. Combining `--scheduler-address` with `--role server` or `--role sidecar` fails at startup with ``--scheduler-address` joins a cluster as an executor and cannot be used with `--role sidecar`. Remove `--scheduler-address`, or use `--role executor`.``
- `--scheduler-address <URL>` — URL of the scheduler service. Required on executors.
- `--node-bind-address <BIND_ADDRESS>` — Bind address for the internal cluster gRPC service. Default: `0.0.0.0:50052`.
- `--node-advertise-address <HOST_OR_IP>` — Hostname or IP this node advertises to the rest of the cluster. Required on every scheduler and executor. With cluster mTLS, it must be a Subject Alternative Name in the node certificate.
- `--node-mtls-ca-certificate-file <PATH>` — CA certificate used to validate peer node identities.
- `--node-mtls-certificate-file <PATH>` — Certificate file used for both server TLS and client mTLS on the node port.
- `--node-mtls-key-file <PATH>` — Private key file for the node certificate.
- `--allow-insecure-connections` — Run cluster connections without mTLS, for local development and testing on a trusted network. Cluster connections are then neither authenticated nor encrypted. Has no effect on cluster connections when the `--node-mtls-*` flags are set. See [Local development without mTLS](../../features/distributed-query/index.md#local-development-without-mtls). It is also required on every node of a GGUF model that llama.cpp splits across nodes, whose connections are never authenticated or encrypted, with or without the `--node-mtls-*` flags. See [GGUF models split across nodes](../../components/models/index.md#gguf-models-split-across-nodes).

### Sidecar role

`spiced --role sidecar` runs Spice next to an application, in the same pod or on the same host, and reads data from an upstream Spice runtime through the [Spice.ai Data Connector](../../components/data-connectors/spiceai/index.md). Compared with the default `server` role, a sidecar:

- Sends the parts of a query the upstream can run as [Substrait](https://substrait.io/) plans instead of SQL text. See [Sidecar mode](../../components/data-connectors/spiceai/index.md#sidecar-mode).
- Runs `vector_search` and `text_search` over a `spice.ai` dataset that the sidecar does not accelerate on the upstream runtime, against the upstream's embeddings and indexes, so the sidecar needs no embedding model. See [Search through a sidecar](../../components/data-connectors/spiceai/index.md#search-through-a-sidecar).
- Sizes itself for at most 4 CPU cores. A `--cpu-cores`, `SPICE_CPU_CORES`, or `runtime.cpu.cores` setting above 4, including `all`, is capped at 4, and Spice logs a warning that quotes the setting. The cap sets the [CPU entitlement](../../reference/spicepod/runtime.md#runtimecpu) that thread pools and query defaults are sized from; it is not a CPU limit. To keep the sidecar from using more CPU than that on a shared host, set a container or OS CPU limit as well.
- Runs each query on one target partition when `runtime.query.target_partitions` is not set, and admits 16 concurrent queries per core when `runtime.query.max_concurrent_queries` is not set, where a server admits 4.
- Refuses DDL on every catalog, with the error ``DDL is not allowed on a sidecar. Run CREATE and DROP statements on the Spice runtime the sidecar reads from, or start Spice without `--role sidecar`.``
- Does not register HTTP or WebAssembly [functions](../../reference/spicepod/functions.md), and logs an error for each one. SQL functions are registered.
- Serves accelerations from memory and local disk only. A dataset that keeps data or a search index on object storage fails to load: one that sets `cayenne_datalake_location`, `cayenne_s3_zone_ids`, or a `cayenne_file_path` on object storage (a URL other than `file://`), or that uses `vectors.engine: s3_vectors`. Configure those datasets on the upstream runtime, or run Spice in the `server` role.

The role is set when `spiced` starts.

### Spice Cloud Connect flags

Use these flags for unattended enrollment. After enrollment, `spiced` uses the identity in the instance's `.spice` directory.

- `--token <ENROLLMENT_KEY>` — Enroll the instance with a one-time Spice Cloud key. You cannot use this option with `--repl`.
- `--region <REGION>` — Set a location label during enrollment. Use 2–64 lowercase letters, digits, or hyphens, starting and ending with a letter or digit. Use this option with `--token`.

Each key can enroll one instance. After enrollment, remove the key and `--token` from the command.

Set `SPICE_CONFIG_DIR` to a persistent location. The instance cannot reconnect if you lose its identity.

See [`spice cloud`](./cloud) and [Headless Cloud Connect](../../deployment/cloud/cloud-connect/headless).

### SQL REPL flags

- `--repl` — Start a SQL REPL against the runtime's Flight endpoint instead of serving requests.
- `--repl-flight-endpoint <HTTP_ENDPOINT>` — Flight endpoint the REPL connects to. Default: `http://localhost:50051`.
- `--http-endpoint <HTTP_ENDPOINT>` — HTTP endpoint the REPL connects to. Default: `http://localhost:8090`.
- `--tls-root-certificate-file <PATH>` — Root certificate used to verify the runtime's TLS certificate.
- `--client-tls-certificate-file <PATH>` — Client certificate for mTLS authentication. Must be used with `--client-tls-key-file`.

### Differences from `spice run`

`spice run` is a thin launcher around `spiced`. When it spawns the runtime, it adds a few flags automatically that `spiced` does **not** apply when invoked directly:

| Behavior                     | `spice run`                                              | `spiced`                                             |
| ---------------------------- | -------------------------------------------------------- | ---------------------------------------------------- |
| Runtime installation         | Auto-installs `spiced` if missing                        | Must already be installed                            |
| Pods watcher                 | Enabled (`--pods-watcher-enabled`)                       | Disabled by default                                  |
| Task history captured output | Forced to `truncated` via `--set-runtime`                | Uses the Spicepod value (default: `full`)            |
| `--endpoint` scheme routing  | Supported — `http://…` sets HTTP, `grpc://…` sets Flight | Not supported — use `--http` and `--flight` directly |

Operators running `spiced` directly who want `spice run`-equivalent behavior should pass `--pods-watcher-enabled` and, if desired, `--set-runtime task_history.captured_output=truncated`.

### Examples

#### Start the runtime with a Spicepod in the current directory

```shell
spiced
```

#### Bind the HTTP and Flight servers to all interfaces

```shell
spiced --http 0.0.0.0:8090 --flight 0.0.0.0:50051
```

#### Enable Prometheus metrics

```shell
spiced --metrics 0.0.0.0:9090
```

#### Enable TLS

```shell
spiced --tls-enabled \
  --tls-certificate-file /path/to/cert.pem \
  --tls-key-file /path/to/key.pem
```

#### Run as a cluster executor

```shell
spiced --role executor \
  --scheduler-address https://scheduler.example.internal:50052 \
  --node-advertise-address executor-1.example.internal \
  --node-mtls-ca-certificate-file /etc/spice/ca.pem \
  --node-mtls-certificate-file /etc/spice/node.pem \
  --node-mtls-key-file /etc/spice/node.key
```

#### Override runtime configuration at launch

```shell
spiced --set-runtime task_history.captured_output=none \
       --set-runtime results_cache.enabled=false
```
