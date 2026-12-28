---
title: 'Distributed Query'
sidebar_label: 'Distributed Query'
description: 'Learn how to run Spice in distributed mode for larger scale queries, including the async queries API.'
sidebar_position: 4
pagination_prev: null
pagination_next: null
---

Learn how to configure and run Spice in distributed mode to handle larger scale queries across multiple nodes.

:::info Preview
Multi-node distributed query execution based on Apache Ballista is available as a preview feature in Spice `v1.9.0`.
:::

## Overview

Spice integrates [Apache Ballista](https://github.com/apache/datafusion-ballista) to schedule and coordinate distributed queries across multiple executor nodes. This integration is useful when querying large, partitioned datasets in data lake formats such as Parquet, Delta Lake, or Iceberg. For smaller workloads or non-partitioned data, a single Spice instance is typically sufficient.

## Architecture

A distributed Spice cluster consists of two components:

- **Scheduler** – Plans distributed queries and manages the work queue for the executor fleet. Also manages async query jobs when a scheduler state location is configured.
- **Executors** – One or more nodes responsible for executing physical query plans.

The scheduler holds the cluster-wide configuration for a Spicepod, while executors connect to the scheduler to receive work. A cluster can run with a single scheduler for simplicity, or multiple schedulers for [high availability](#high-availability).

### Network Ports

Spice separates public and internal cluster traffic across different ports:

| Port  | Service         | Description                                                                                            |
| ----- | --------------- | ------------------------------------------------------------------------------------------------------ |
| 50051 | Flight SQL      | Public query endpoint                                                                                  |
| 8090  | HTTP API        | Public REST API                                                                                        |
| 9090  | Prometheus      | Metrics endpoint                                                                                       |
| 50052 | Cluster Service | Internal scheduler/executor communication (mTLS required unless `--allow-insecure-connections` is set) |

Internal cluster services are isolated on port 50052. A node in cluster mode requires cluster mTLS unless it is started with [`--allow-insecure-connections`](#local-development-without-mtls) for local development.

## Secure Cluster Communication (mTLS)

Distributed query cluster mode uses mutual TLS (mTLS) for secure communication between schedulers and executors. Internal cluster communication includes highly privileged RPC calls like fetching Spicepod configuration and expanding secrets. mTLS ensures only authenticated nodes can join the cluster and access sensitive data.

An executor resolves the [secret references](../../components/secret-stores/index.md#using-secrets) in its Spicepod through the scheduler, so a secret only has to be available to the scheduler. `${ secrets:<key> }` resolves through the stores the Spicepod lists, in their precedence order, and a reference to a named store from the Spicepod's `secrets:` section, such as `${ aws:PG_PASS }`, resolves from that store alone. An executor can read only the keys the Spicepod references. In v2.4.1 and earlier, a reference to a named store resolved to an empty string on executors, which logged an "undefined store" error, so a dataset whose credentials came from a named store failed to read data on executors.

### Certificate Requirements

Each node in the cluster requires:

- A CA certificate (`ca.crt`) trusted by all nodes
- A node certificate with the node's advertise address in the Subject Alternative Names (SANs)
- A private key for the node certificate

Production deployments should use the organization's PKI infrastructure to generate certificates with proper SANs for each node.

The certificate must name the address the node advertises with `--node-advertise-address`. Each node checks this at startup, before an executor registers and before a scheduler serves, and exits with an error when the certificate does not name it:

```text
Failed to start executor 'executor-1': its cluster certificate (CN=executor-1) does not name its advertise address '10.0.0.7', so other cluster nodes cannot connect to it. Issue a certificate that names it, for example `spice cluster tls add executor-1 --host 10.0.0.7`, or set `--node-advertise-address` to a name the certificate covers. See: https://spiceai.org/docs/features/distributed-query
```

The scheduler also refuses, with gRPC `PermissionDenied`, an executor registration whose advertised address the executor's certificate does not name. When a [hot-reloaded](../../api/tls/index.md#certificate-hot-reload) cluster certificate no longer names the node's advertise address, the node keeps its current certificate, logs an error, and counts the attempt as `runtime_tls_reload_total{scope="cluster",result="parse_error"}`.

#### Node identity

A node's identity is the issuer, subject, and Subject Alternative Names of its certificate. A renewed certificate for the same node keeps its identity. The cluster uses that identity to decide what each node may do:

- An executor ID belongs to the node whose certificate registered it. Another node that names that executor ID is refused with `PermissionDenied`, and the registered executor keeps serving.
- An executor treats a peer as the scheduler when the peer presents the certificate identity seen at the scheduler address. Only the scheduler can send writes to an executor. Requests from other cluster nodes without an API key are read-only, as a peer executor's shuffle fetch is.
- The scheduler's cluster port serves only the calls that executors make. The calls that submit and inspect queries are refused on that port with `PermissionDenied`.

Nodes that share one certificate share one identity and cannot be told apart. Issue the scheduler and the executors separate certificates. An executor that held the scheduler's certificate would be trusted as the scheduler.

The scheduler's cluster port refuses a message larger than 256 MiB, and an executor's Flight server refuses one larger than 100 MiB. Responses, which carry plans and shuffle data, are not limited.

Without cluster mTLS (`--allow-insecure-connections`), nodes have no identity and none of these checks apply. In v2.4.3 and earlier, a node starts whatever address its certificate names, any node with a certificate from the cluster CA can act as any executor, and cluster messages have no size limit.

### Development Certificates

For local development and testing, the Spice CLI provides commands to generate self-signed certificates:

```bash
# Initialize CA and generate CA certificate
spice cluster tls init

# Generate certificate for the scheduler node
spice cluster tls add scheduler1 --host scheduler1

# Generate certificate for an executor node
spice cluster tls add executor1 --host executor1
```

Certificates are stored in `~/.spice/pki/` by default. Each certificate lists `localhost` and `127.0.0.1` as Subject Alternative Names. When a node advertises any other hostname or IP address with `--node-advertise-address`, add that address with `--host`.

:::warning
CLI-generated certificates are not intended for production use. Production deployments should use certificates issued by the organization's PKI or a trusted certificate authority.
:::

### Local development without mTLS

For local development and testing on a trusted network, start each node with `--allow-insecure-connections` in place of the three `--node-mtls-*` flags. The cluster then runs without certificates or executor API keys, including distributed queries that exchange shuffle data between executors:

```bash
spiced --role scheduler \
  --node-advertise-address scheduler1 \
  --allow-insecure-connections
```

```bash
spiced --role executor \
  --scheduler-address http://scheduler1:50052 \
  --node-advertise-address executor1 \
  --allow-insecure-connections
```

Without cluster mTLS, the scheduler address uses `http://`. When `--scheduler-address` has no scheme, the executor uses `http` without cluster mTLS and `https` with it. A node started with the flag and without the `--node-mtls-*` flags logs this warning at startup:

```text
Cluster connections are not authenticated or encrypted because `--allow-insecure-connections` is set. Use only on a trusted network for local development and testing. For secure clusters, create certificates with `spice cluster tls init` and `spice cluster tls add <node-name>` and set the `--node-mtls-*` flags.
```

When the `--node-mtls-*` flags are also set, the node uses cluster mTLS and the flag has no effect. A node in cluster mode with neither the flag nor the `--node-mtls-*` flags fails to start with an error that names the missing flags.

:::warning
Do not use `--allow-insecure-connections` in production. Without cluster mTLS, internal cluster traffic, which includes the Spicepod configuration, expanded secrets, and shuffle data, is neither authenticated nor encrypted.
:::

## Getting Started

Cluster deployment typically starts with a scheduler instance, followed by one or more executors that register with the scheduler.

The following examples use CLI-generated development certificates. For production, substitute certificates from your organization's PKI.

### Generate Development Certificates

```bash
spice cluster tls init
spice cluster tls add scheduler1 --host scheduler1
spice cluster tls add executor1 --host executor1
```

### Start the Scheduler

The scheduler is the only `spiced` process that needs to be configured (i.e. have a `spicepod.yaml` in the current dir). Override the Flight bind address when it must be reachable outside of `localhost`. Every scheduler and executor must set `--node-advertise-address`, the hostname or IP address other nodes use to reach it; a node in cluster mode without it fails to start:

```bash
spiced --role scheduler \
  --flight 0.0.0.0:50051 \
  --node-advertise-address scheduler1 \
  --node-mtls-ca-certificate-file ~/.spice/pki/ca.crt \
  --node-mtls-certificate-file ~/.spice/pki/scheduler1.crt \
  --node-mtls-key-file ~/.spice/pki/scheduler1.key
```

### Start Executors

Executors connect to the scheduler's internal cluster port (50052) to register and pull work. Executors do not require a `spicepod.yaml`; they fetch the configuration from the scheduler. That configuration leaves out [`runtime.auth`](../../reference/spicepod/runtime.md#runtimeauth) and [`runtime.tls`](../../reference/spicepod/runtime.md#runtimetls), so the scheduler's API keys and the private key of its public endpoints are not sent to executors. Each executor automatically selects a free port if the default is unavailable:

```bash
spiced --role executor \
  --scheduler-address https://scheduler1:50052 \
  --node-advertise-address executor1 \
  --node-mtls-ca-certificate-file ~/.spice/pki/ca.crt \
  --node-mtls-certificate-file ~/.spice/pki/executor1.crt \
  --node-mtls-key-file ~/.spice/pki/executor1.key
```

Specifying `--scheduler-address` implies `--role executor`.

An executor that cannot bind its configured cluster port listens on a free port instead, logs `Unable to bind executor flight server to <configured address>, using dynamic port <address>`, and registers that port with the scheduler, which sends the executor's Flight requests to it. In v2.4.x and earlier, the executor registered the configured port, so schedulers sent its Flight requests, such as cluster `runtime.task_history` queries, to whichever process held that port.

### Instance Identity

Each scheduler and executor registers under its [instance identity](../../reference/spicepod/runtime.md#instance-identity): the `SPICE_INSTANCE_ID` environment variable, else `HOSTNAME`, else `COMPUTERNAME`, else the host name. Nodes on separate hosts or Kubernetes pods already have distinct identities. Processes on one host share its host name, so two schedulers, or two executors, on one host each need their own `SPICE_INSTANCE_ID`. This is in addition to what any two `spiced` processes on one host already need, such as their own instance directory, set with `SPICE_CONFIG_DIR`, because each process holds an exclusive lock on its instance directory.

The identity is stable across restarts, so the scheduler recognizes an executor that restarts under the same identity as the same executor. It logs `Executor '<id>' restarted, so the tasks and shuffle output of its earlier run are rescheduled` and reschedules that work instead of waiting for the earlier run to time out.

Schedulers decide which of an executor's processes is the latest by the order in which the processes first registered, which they record in `executor_processes.json` beside `cluster.json` in the scheduler's state location. A replacement process is therefore accepted as a restart even when its host's clock reads earlier than its predecessor's, and a process that registered before the executor's current process is refused as a duplicate. When the record cannot be read or written, schedulers order the processes by their process IDs, which depend on the clocks of the hosts that created them. An executor's entry is removed 24 hours after its latest process registered, unless the executor is connected. In v2.4.x and earlier, schedulers always ordered by process ID, so a replacement whose host clock read earlier than its predecessor's was refused as a duplicate, and queries failed with `no ready executor` until those schedulers restarted.

A scheduler restarted after a crash under the same identity waits until its predecessor's heartbeat has stayed unchanged for 30 seconds, then registers. A scheduler whose identity is held by a running scheduler logs an error and is refused. See [Instance identity](../../reference/spicepod/runtime.md#instance-identity).

In v2.4.0-rc.2 and earlier, a scheduler registered under its `host:port` address and an executor under its advertise address, so two nodes on one host did not need distinct identities.

### Version Compatibility

Run the same Spice version on every scheduler and executor in a cluster, and upgrade all of them together. A scheduler checks the cluster protocol version that each executor reports when it registers and polls for work, and rejects an executor built for a different Spice version. A rejected executor receives no work. The scheduler logs `Rejecting executor <id>: protocol version mismatch`, and the executor logs a warning like the following on each retry:

```text
WARN ballista_executor::execution_loop: Executor poll work loop failed. If this continues to happen the Scheduler might be marked as dead. Error: code: 'The system is not in a state required for the operation's execution', message: "protocol version mismatch: scheduler=3, executor=0"
```

## Query Execution

Queries run against the scheduler endpoint. The `EXPLAIN` output confirms that distributed planning is active—Spice includes a `distributed_plan` section showing how stages are split across executors:

```sql
EXPLAIN SELECT count(id) FROM my_dataset;
```

:::warning[Limitations]

- In open source, distributed query targets partitioned data lake sources (e.g. Parquet, Delta Lake, Iceberg) and unaccelerated [HTTP/HTTPS](../../components/data-connectors/https/index.md) datasets, whose scan each executor issues with its own client, credentials and headers, preserving the connector's pagination. Distributing **accelerated** datasets across executors is a Spice.ai Enterprise feature (see below).
- As a preview feature, clusters may encounter stability or performance issues.
- An accelerated dataset or view without `partition_by` is not partition-sharded. Each executor loads it whole, and a query over `/v1/sql` or Flight SQL reads it from one executor. The scheduler starts with such accelerations and logs their names at `info`, and an acceleration with `enabled: false` is ignored. Async queries reject them (see [Defaults and Limitations](#defaults-and-limitations)). In v2.4.3 and earlier, the scheduler refused to start with an error that the dataset `has no partition keys configured`.

:::

:::tip[Spice.ai Enterprise]

[**Distributed Accelerations**](https://docs.spice.ai/docs/enterprise/features/distributed-accelerations) partition-shard accelerated datasets across executors — each executor materializes and serves only the partitions it owns, with partition-aware read routing and write-through semantics. This is available in [Spice.ai Enterprise](https://spice.ai) and requires a [`SpicepodCluster`](https://docs.spice.ai/docs/enterprise/kubernetes-operator/spicepodcluster).

:::

## Async Queries API

For long-running queries, the async queries API enables submitting queries for background execution, polling for status, and retrieving paginated results when ready.

:::warning
The async queries API is experimental and requires a scheduler state location: the shared [`runtime.state.location`](../../reference/spicepod/runtime.md#runtimestate), or the deprecated `runtime.scheduler.state_location`.
:::

### Prerequisites

- Spice runtime running in cluster mode with `--role scheduler`
- `runtime.state.location` configured in the Spicepod (see [High Availability > Configuration](#configuration))
- At least one executor node connected to the scheduler

### Enabling Async Queries

Configure [`runtime.state.location`](../../reference/spicepod/runtime.md#runtimestate) in your `spicepod.yaml` to enable the async queries API. The scheduler keeps its state in the location's `cluster/` folder:

```yaml
runtime:
  state:
    location: s3://my-bucket/spice-state
    params:
      s3_region: us-east-1
```

The state location is a shared object store (S3, GCS, Azure Blob, or local filesystem via `file://`) used to persist async query job state and result chunks.

For local development:

```yaml
runtime:
  state:
    location: file:///tmp/spice-state/
```

`runtime.scheduler.state_location` and `runtime.scheduler.params` are deprecated. A scheduler that sets them logs a startup warning that shows how to move to `runtime.state`. See [`runtime.scheduler`](../../reference/spicepod/runtime.md#runtimescheduler).

### Query Ownership

A query is owned by the principal that submitted it, and **only that principal can list, poll, fetch results from, or cancel it**. This applies to the HTTP, Arrow Flight, and CLI surfaces alike.

Ownership follows the same principal boundary as [Per-Principal Cache Isolation](../caching/index.md#per-principal-cache-isolation), and is not configurable:

| Caller                                              | Owner scope                                                                                       |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Unauthenticated (or [authentication](../../api/auth/index.md) not enabled) | A single shared `public` scope — every caller sees every query, matching pre-isolation behavior. |
| Authenticated principal (e.g., API key)             | The principal's own isolated scope.                                                               |
| Internal / background runtime tasks                 | An internal `system` scope that can never reach a user-submitted query.                            |

There is no administrator or organization-wide scope. Every authenticated principal sees only its own queries; no principal can list, poll, or cancel another's, and there is no role or setting that grants a wider view.

For a query it does not own, a caller always receives **404 Not Found** — never 403, and never 410. Ownership is checked before result expiry, so the response does not reveal that the query exists:

| Caller             | Query is running or complete | Query's results have expired |
| ------------------ | ---------------------------- | ---------------------------- |
| The owner          | `200 OK`                     | `410 Gone`, then `404 Not Found` once [cleanup](#storage-layout) deletes the job |
| Any other principal | `404 Not Found`              | `404 Not Found`              |

Ownership tracking was introduced in **v2.2.0**. A job written by an earlier runtime carries no owner and is treated as belonging to the `public` scope.

### HTTP REST API

Base path: `/v1/queries`

#### Endpoints

| Method | Path                                                  | Description                             |
| ------ | ----------------------------------------------------- | --------------------------------------- |
| `POST` | `/v1/queries`                                         | Submit a query for async execution      |
| `GET`  | `/v1/queries`                                         | List the caller's queries               |
| `GET`  | `/v1/queries/{query_id}`                              | Get query status and first result chunk |
| `GET`  | `/v1/queries/{query_id}/status`                       | Get query status only                   |
| `GET`  | `/v1/queries/{query_id}/results`                      | Get results (with pagination)           |
| `GET`  | `/v1/queries/{query_id}/results/chunks/{chunk_index}` | Get a specific result chunk             |
| `POST` | `/v1/queries/{query_id}/cancel`                       | Cancel a running query                  |

#### Submit Query

`POST /v1/queries`

Submits a SQL query for asynchronous execution and returns immediately with a job ID.

**Request Body** (`application/json`):

| Field             | Type    | Required | Description                                                                      |
| ----------------- | ------- | -------- | -------------------------------------------------------------------------------- |
| `sql`             | string  | Yes      | SQL statement to execute                                                         |
| `parameters`      | array   | No       | Bind variables for parameterized queries (`$1`, `$2`, ...)                       |
| `timeout_seconds` | integer | No       | Maximum execution time in seconds. The query is cancelled and failed on timeout. |
| `maximum_size`    | integer | No       | Maximum result size in bytes, at most `107374182400` (100 GiB), which is also the limit when the field is omitted. The query is failed if results exceed this limit. |

The timeout is a deadline counted from submission. It covers the whole job: planning and submitting the distributed query, waiting for it, and reading its results back and writing them to the job store. A scheduler that takes a job over keeps its deadline. When [`runtime.query.timeout`](../../reference/spicepod/runtime.md#runtimequerytimeout) is set, it is the timeout of a job that sets no `timeout_seconds`, and a `timeout_seconds` longer than it is refused with `400 Bad Request` before the job is created. A `maximum_size` above 100 GiB is refused with `400` as well. A job that reaches its deadline fails with the `TIMEOUT` error code. In v2.4.x and earlier, `runtime.query.timeout` does not apply to asynchronous jobs, and neither request field is checked against a limit at submission.

**Request Example**:

```json
{
  "sql": "SELECT * FROM large_table WHERE status = $1 AND created_at > $2",
  "parameters": ["active", "2025-01-01"],
  "timeout_seconds": 300,
  "maximum_size": 104857600
}
```

**Response** (HTTP 202 Accepted):

```json
{
  "query_id": "01ABC-DEF-456-7890AB",
  "status": "PENDING",
  "error": null,
  "status_url": "/v1/queries/01ABC-DEF-456-7890AB/status",
  "results_url": "/v1/queries/01ABC-DEF-456-7890AB/results"
}
```

#### Get Query

`GET /v1/queries/{query_id}`

Returns the full query status, result manifest, and the first result chunk (if completed successfully).

**Response** (HTTP 200):

```json
{
  "query_id": "01ABC-DEF-456-7890AB",
  "status": "SUCCEEDED",
  "error": null,
  "manifest": {
    "format": "ARROW_IPC",
    "schema": {
      "column_count": 3,
      "columns": [
        { "name": "id", "type_name": "Int64", "nullable": false, "position": 0 },
        { "name": "status", "type_name": "Utf8", "nullable": true, "position": 1 },
        { "name": "created_at", "type_name": "Timestamp(Microsecond, Some(\"UTC\"))", "nullable": true, "position": 2 }
      ]
    },
    "total_row_count": 25000,
    "total_chunk_count": 3
  },
  "result": {
    "chunk_index": 0,
    "row_offset": 0,
    "row_count": 10000,
    "next_chunk_index": 1,
    "next_chunk_url": "/v1/queries/01ABC-DEF-456-7890AB/results/chunks/1",
    "data_array": [
      { "id": 1, "status": "active", "created_at": "2025-06-15T10:30:00Z" }
    ]
  },
  "created_at": "2026-03-02T12:00:00+00:00",
  "started_at": "2026-03-02T12:00:00.050+00:00",
  "completed_at": "2026-03-02T12:00:05.200+00:00",
  "expires_at": "2026-03-03T00:00:05.200+00:00"
}
```

#### Get Status

`GET /v1/queries/{query_id}/status`

Returns the current status of a query without result data. Use this for lightweight polling.

**Response** (HTTP 200):

```json
{
  "status": "RUNNING",
  "error": null
}
```

When the query has failed:

```json
{
  "status": "FAILED",
  "error": {
    "error_code": "EXECUTION_FAILED",
    "message": "Table 'missing_table' not found",
    "sql_state": null
  }
}
```

#### Get Results

`GET /v1/queries/{query_id}/results`

Returns result data for a completed query. Use the `partition` query parameter to paginate through chunks.

**Query Parameters**:

| Parameter   | Type    | Default | Description                       |
| ----------- | ------- | ------- | --------------------------------- |
| `partition` | integer | `0`     | Chunk index to retrieve (0-based) |

**Response** (HTTP 200):

```json
{
  "chunk_index": 0,
  "row_offset": 0,
  "row_count": 10000,
  "next_chunk_index": 1,
  "next_chunk_url": "/v1/queries/01ABC-DEF-456-7890AB/results/chunks/1",
  "data_array": [
    { "id": 1, "status": "active" }
  ]
}
```

When the last chunk is reached, `next_chunk_index` and `next_chunk_url` are `null`.

#### Get Chunk

`GET /v1/queries/{query_id}/results/chunks/{chunk_index}`

Returns a specific result chunk by index. Same response format as **Get Results**.

#### Cancel Query

`POST /v1/queries/{query_id}/cancel`

Cancels a running query. Also cancels the underlying distributed query on the Ballista scheduler. Only the principal that submitted the query can cancel it; any other caller receives 404 Not Found and the query keeps running — see [Query Ownership](#query-ownership).

**Response** (HTTP 200):

```json
{
  "query_id": "01ABC-DEF-456-7890AB",
  "status": "CANCELLED",
  "error": null,
  "manifest": null,
  "result": null,
  "created_at": "2026-03-02T12:00:00+00:00",
  "started_at": "2026-03-02T12:00:00.050+00:00",
  "completed_at": "2026-03-02T12:00:02.100+00:00",
  "expires_at": null
}
```

#### List Queries

`GET /v1/queries`

Lists the queries submitted by the calling principal, optionally filtered by status. Queries submitted by other principals are never listed — see [Query Ownership](#query-ownership).

**Query Parameters**:

| Parameter | Type    | Default | Description                                                                                               |
| --------- | ------- | ------- | --------------------------------------------------------------------------------------------------------- |
| `status`  | string  | *all*   | Filter by status: `queued`/`pending`, `running`, `completed`/`succeeded`, `failed`, `cancelled`, `closed` |
| `limit`   | integer | `100`   | Maximum number of results                                                                                 |

**Response** (HTTP 200):

```json
{
  "queries": [
    {
      "query_id": "01ABC-DEF-456-7890AB",
      "status": "RUNNING",
      "sql_preview": "SELECT * FROM large_table WHERE status = ...",
      "created_at": "2026-03-02T12:00:00+00:00"
    }
  ],
  "total_count": 1
}
```

The `sql_preview` field contains the first 100 characters of the SQL statement.

#### HTTP Error Responses

| HTTP Status               | Condition                                                              |
| ------------------------- | ---------------------------------------------------------------------- |
| 202 Accepted              | Query successfully submitted                                           |
| 200 OK                    | Status/results retrieved successfully                                  |
| 404 Not Found             | Query ID, chunk, or result not found, or the query was submitted by a different principal |
| 409 Conflict              | Query not yet complete (when fetching results by chunk)                |
| 410 Gone                  | Query results have expired                                             |
| 425 Too Early             | Query still running (results endpoint)                                 |
| 500 Internal Server Error | Execution or serialization failure                                     |
| 503 Service Unavailable   | Not running in scheduler cluster mode, or executor not yet initialized |

### Arrow Flight API

The async query API is also available via Apache Arrow Flight `DoAction` requests. This is more efficient for programmatic access since results are returned in Arrow IPC binary format instead of JSON.

Every action below is scoped to the principal that submitted the query, exactly as the HTTP endpoints are — see [Query Ownership](#query-ownership).

| Action Type           | Request Body (JSON)                     | Response                                                              |
| --------------------- | --------------------------------------- | --------------------------------------------------------------------- |
| `SubmitAsyncQuery`    | `{"sql": "...", "parameters": [...]}`   | JSON: `{"query_id": "...", "status": "PENDING"}`                      |
| `GetAsyncQueryStatus` | `{"query_id": "..."}`                   | JSON: query status with error/result metadata                         |
| `GetAsyncQueryResult` | `{"query_id": "...", "chunk_index": 0}` | Binary: Arrow IPC stream                                              |
| `CancelAsyncQuery`    | `{"query_id": "..."}`                   | JSON: `{"query_id": "...", "cancelled": true, "status": "CANCELLED"}` |

#### SubmitAsyncQuery

**Request**:

```json
{
  "sql": "SELECT * FROM large_table",
  "parameters": []
}
```

**Response** (JSON):

```json
{
  "query_id": "01ABC-DEF-456-7890AB",
  "status": "PENDING"
}
```

#### GetAsyncQueryStatus

**Request**:

```json
{
  "query_id": "01ABC-DEF-456-7890AB"
}
```

**Response** (JSON):

```json
{
  "query_id": "01ABC-DEF-456-7890AB",
  "status": "SUCCEEDED",
  "error": null,
  "result": {
    "total_row_count": 25000,
    "total_chunk_count": 3
  }
}
```

#### GetAsyncQueryResult

**Request**:

```json
{
  "query_id": "01ABC-DEF-456-7890AB",
  "chunk_index": 0
}
```

**Response**: Arrow IPC binary stream containing the `RecordBatch` data for the requested chunk.

#### CancelAsyncQuery

**Request**:

```json
{
  "query_id": "01ABC-DEF-456-7890AB"
}
```

**Response** (JSON):

```json
{
  "query_id": "01ABC-DEF-456-7890AB",
  "cancelled": true,
  "status": "CANCELLED"
}
```

### CLI

The `spice query` command provides a CLI and interactive REPL for the async queries API.

#### Submit and Wait

```bash
spice query "SELECT * FROM orders WHERE total > 100 LIMIT 50;"
```

The CLI auto-polls with a spinner and displays results when ready. Press `Ctrl+C` to stop waiting — the query continues running in the background.

#### Submit Without Waiting

```bash
spice query "SELECT * FROM large_table;" --no-wait
```

#### Options

| Option                  | Default | Description                                                                                       |
| ----------------------- | ------- | ------------------------------------------------------------------------------------------------- |
| `--no-wait`             | `false` | Submit the query and return immediately without waiting for results                               |
| `--timeout <DURATION>`  | *none*  | Maximum client-side wait time (e.g., `30s`, `5m`). The query itself continues running on timeout. |
| `-o, --output <FORMAT>` | `table` | Output format: `table` or `json`                                                                  |

#### Subcommands

```bash
spice query list [--status X] [--limit N]    # List queries
spice query status <query_id>                # Check query status
spice query results <query_id>               # Fetch results of completed query
spice query cancel <query_id>                # Cancel a running query
```

These subcommands reach only the queries submitted with the same credentials — see [Query Ownership](#query-ownership).

#### Interactive REPL

When invoked without arguments, `spice query` starts an interactive REPL:

```
query> SELECT COUNT(*)
     > FROM large_table
     > WHERE status = 'active';
Submitted query: 01ABC-DEF-456-7890AB (PENDING)
Press Ctrl+C to stop waiting (query continues in background)
⠹ RUNNING (2.3s)...
✓ SUCCEEDED (5.1s)
+----------+
| count(*) |
+----------+
| 42000    |
+----------+

Time: 5.10000000 seconds. 1 rows.
```

**REPL Commands**:

| Command                | Description                                    |
| ---------------------- | ---------------------------------------------- |
| `.list`                | List all queries tracked in this REPL session  |
| `.status <id>`         | Show detailed status of a query                |
| `.results <id>`        | Fetch and display results of a completed query |
| `.wait <id>`           | Resume waiting for a query to complete         |
| `.cancel <id>`         | Cancel a running query                         |
| `.clear`               | Clear the local tracked queries list           |
| `.clear history`       | Clear command history                          |
| `.help`                | Show available commands                        |
| `.exit`, `.quit`, `.q` | Exit the REPL                                  |

Query IDs can be abbreviated if they uniquely identify a query within the tracked session.

### Job Lifecycle

```
PENDING → RUNNING → SUCCEEDED → CLOSED (after 12h TTL)
                   → FAILED
                   → CANCELLED
```

| Status      | Description                                          |
| ----------- | ---------------------------------------------------- |
| `PENDING`   | Job is queued but not yet executing                  |
| `RUNNING`   | Job is actively executing on the distributed cluster |
| `SUCCEEDED` | Job completed successfully, results are available    |
| `FAILED`    | Job execution failed (see `error` field for details) |
| `CANCELLED` | Job was cancelled by the user                        |
| `CLOSED`    | Job results have expired and been cleaned up         |

The first final status a job reaches is kept. A job that is `SUCCEEDED`, `FAILED`, or `CANCELLED` is not restarted or moved to another status. For example, a cancellation that arrives before the job starts running leaves the job `CANCELLED`.

### Error Codes

When a query fails, the `error` object contains an `error_code` field:

| Error Code                 | Description                                             |
| -------------------------- | ------------------------------------------------------- |
| `SCHEDULER_UNAVAILABLE`    | The Ballista scheduler is not reachable, or the scheduler running the query stopped and the query cannot be resumed (see [Scheduler Failover](#scheduler-failover)) |
| `SUBMISSION_FAILED`        | Failed to submit the query to the distributed scheduler, or the scheduler running the query stopped before saving it (see [Scheduler Failover](#scheduler-failover)) |
| `EXECUTION_FAILED`         | The query failed during execution                       |
| `FETCHING_RESULTS_FAILED`  | Failed to retrieve results from executor nodes          |
| `CANCELLED`                | The query was explicitly cancelled                      |
| `PARAMETER_BINDING_FAILED` | Failed to bind the provided query parameters            |
| `NOT_FOUND`                | The referenced query or job was not found               |
| `INTERNAL`                 | An unexpected internal error occurred                   |
| `TIMEOUT`                  | The query exceeded the configured `timeout_seconds`     |

### Storage Layout

Job state and result chunks are stored in the shared object store configured via `runtime.state.location`, or the deprecated `runtime.scheduler.state_location`. `{base_prefix}` is the `cluster/` folder below the path of `runtime.state.location`, or the root of `state_location` (see [Runtime state layout](../../reference/spicepod/runtime.md#runtime-state-layout)):

```
{base_prefix}/
├── jobs/
│   ├── {job_id}.json          # Job state (JSON)
│   └── {job_id}/
│       ├── chunk_0.arrow      # Result chunk 0 (Arrow IPC)
│       ├── chunk_1.arrow      # Result chunk 1
│       └── ...
```

Each scheduler deletes, with their result chunks, the jobs whose results have expired and the jobs that failed or were cancelled at least 12 hours ago. It runs this cleanup about once an hour, at a random time between 30 and 90 minutes after the previous run. An expired job answers its owner with `410 Gone` until the next cleanup deletes it, and with `404 Not Found` after that. A cleanup that deletes jobs logs how many it deleted.

### Defaults and Limitations

| Setting    | Default     |
| ---------- | ----------- |
| Chunk size | 10,000 rows |
| Result TTL | 12 hours    |
| List limit | 100 queries |

- Only available in cluster mode with `--role scheduler`
- Requires `runtime.state.location`, or the deprecated `runtime.scheduler.state_location`, to be configured
- The `format` query parameter on the results endpoint is declared but not yet implemented (results are always JSON over HTTP, Arrow IPC over Flight)
- Result TTL is not yet configurable per-query (fixed at 12 hours)
- Chunk size is not yet configurable per-query (fixed at 10,000 rows)
- Async queries reject locally accelerated datasets, Cayenne catalog tables, and `runtime.task_history` (including `runtime.local_task_history`), because task history is read only on the scheduler. Run these queries through `/v1/sql` or Flight SQL. A rejected query fails with the error code `EXECUTION_FAILED`.
- An async query with `NOT IN (subquery)` runs across executors: the scheduler rewrites the predicate into an anti join. A subquery that does not return the same rows each time it is read, one with `random()`, a `LIMIT`, a window function, or `first_value`, is not rewritten. It runs as a null-aware anti join in a single task, and the job fails at planning when that join's build side is larger than `ballista.optimizer.broadcast_join_threshold_bytes`, with an error that names the setting.
- Async queries cannot read a file whose rows a per-file filter removes, such as a [Delta Lake](../../components/data-connectors/delta-lake/index.md) data file with a deletion vector, because executors cannot apply the filter. Such a query fails with an error that names the first such file, and asks you to run it through `/v1/sql` or Flight SQL instead. Files without deletion vectors are still read by executors. In v2.4.3 and earlier, an async query returned the rows that a deletion vector had removed.

## High Availability

For production deployments, Spice supports running multiple active schedulers in an active/active configuration. This eliminates the scheduler as a single point of failure and enables graceful handling of node failures.

### HA Architecture

In an HA cluster:

- Multiple schedulers run simultaneously, each capable of accepting queries
- Schedulers share state via an S3-compatible object store
- Executors discover all schedulers automatically
- A load balancer distributes client queries across schedulers

```
                    ┌─────────────────────┐
                    │    Load Balancer    │
                    └─────────────────────┘
                               │
              ┌────────────────┼────────────────┐
              ▼                ▼                ▼
       ┌────────────┐   ┌────────────┐   ┌────────────┐
       │ Scheduler  │   │ Scheduler  │   │ Scheduler  │◄──►  Object Store
       │            │   │            │   │            │        (S3)
       └────────────┘   └────────────┘   └────────────┘
              ▲                ▲                ▲
              │    (executor-initiated)         │
       ┌────────────┐   ┌────────────┐   ┌────────────┐
       │  Executor  │   │  Executor  │   │  Executor  │
       └────────────┘   └────────────┘   └────────────┘
```

### Configuration

Enable HA by configuring the shared [`runtime.state.location`](../../reference/spicepod/runtime.md#runtimestate) in the Spicepod to point to an S3-compatible object store. The schedulers keep their shared state in its `cluster/` folder:

```yaml
runtime:
  state:
    location: s3://my-bucket/spice
    params:
      s3_region: us-east-1
```

The object store is used for scheduler registration and discovery, and to persist [async query](#async-queries-api) job state (the execution graph plus its status) so that schedulers are effectively stateless for async queries.

### Scheduler Failover

When a scheduler state location is configured, each async query's execution graph and status are persisted to the shared object store. If the scheduler driving an async query becomes unavailable, another scheduler detects the orphaned job and resumes it to completion from the persisted execution graph — the query is re-driven rather than replanned, and consumers and executors do not need to know which scheduler is running it. Takeover is single-winner: ownership transfers via a compare-and-set on the job's metadata, and a scheduler never reclaims its own in-flight jobs.

A job submitted by an authenticated principal is not resumed. The job records only an opaque owner ID, not an identity that table access and masking can be applied to, so resuming it would run the query without the submitter's permissions. Instead, the scheduler that detects the orphaned job marks it `FAILED` with the error code `SCHEDULER_UNAVAILABLE` and a message to resubmit the query. Jobs submitted without a principal are resumed.

A job submitted without a principal can also be `RUNNING` before its scheduler has saved the execution graph. If that scheduler stops at this point, there is nothing to resume, so the scheduler that detects the orphaned job marks it `FAILED` with the error code `SUBMISSION_FAILED` and a message to resubmit the query.

This failover applies to async queries, which require a scheduler state location. Synchronous queries in flight on a scheduler that becomes unavailable are not resumed automatically; the client should retry them against another scheduler. Without a scheduler state location, job state is held in memory and a single-scheduler cluster behaves as before (no failover).

### S3 Configuration

`runtime.state.params` supports the following S3 parameters for the scheduler's state:

| Parameter          | Description                                           | Default    |
|--------------------| ----------------------------------------------------- | ---------- |
| `s3_region`        | AWS region for the S3 bucket                          | -          |
| `s3_endpoint`      | Custom S3-compatible endpoint URL                     | -          |
| `s3_auth`          | Authentication method: `iam_role` or `key`            | `iam_role` |
| `s3_key`           | AWS access key ID (required when `s3_auth: key`)      | -          |
| `s3_secret`        | AWS secret access key (required when `s3_auth: key`)  | -          |
| `s3_session_token` | AWS session token for temporary credentials           | -          |
| `client_timeout`   | S3 client timeout                                     | -          |
| `allow_http`       | Allow HTTP (non-TLS) connections to S3 endpoint       | `false`    |

Example with explicit credentials:

```yaml
runtime:
  state:
    location: s3://my-bucket/spice
    params:
      s3_region: us-east-1
      s3_auth: key
      s3_key: ${secrets:aws_access_key}
      s3_secret: ${secrets:aws_secret_key}
```

With `s3_auth: key` and either key missing, the scheduler state store fails to initialize with an error instead of using credentials from the environment. To use environment credentials, set `s3_auth: iam_role` or omit `s3_auth`.

A `gs://` state location takes the [GCS data connector](../../components/data-connectors/gcs/index.md#authentication-parameters) parameters (`gcs_service_account_path`, `gcs_service_account_key`, `gcs_application_default_credentials`, or `gcs_skip_signature`) instead. See [State location parameters](../../reference/spicepod/runtime.md#state-location-parameters).

### Starting an HA Cluster

1. **Configure shared state** in `spicepod.yaml`:

   ```yaml
   runtime:
     state:
       location: s3://my-bucket/spice
       params:
         s3_region: us-east-1
   ```

2. **Start multiple schedulers**, each with unique certificates:

   ```bash
   # Scheduler 1
   spiced --role scheduler \
     --flight 0.0.0.0:50051 \
     --node-advertise-address scheduler1 \
     --node-mtls-ca-certificate-file ~/.spice/pki/ca.crt \
     --node-mtls-certificate-file ~/.spice/pki/scheduler1.crt \
     --node-mtls-key-file ~/.spice/pki/scheduler1.key

   # Scheduler 2 (on a different node)
   spiced --role scheduler \
     --flight 0.0.0.0:50051 \
     --node-advertise-address scheduler2 \
     --node-mtls-ca-certificate-file ~/.spice/pki/ca.crt \
     --node-mtls-certificate-file ~/.spice/pki/scheduler2.crt \
     --node-mtls-key-file ~/.spice/pki/scheduler2.key
   ```

3. **Start executors** (they discover all schedulers automatically):

   ```bash
   spiced --role executor \
     --scheduler-address https://scheduler1:50052 \
     --node-advertise-address executor1 \
     --node-mtls-ca-certificate-file ~/.spice/pki/ca.crt \
     --node-mtls-certificate-file ~/.spice/pki/executor1.crt \
     --node-mtls-key-file ~/.spice/pki/executor1.key
   ```

4. **Configure a load balancer** to distribute queries across scheduler Flight SQL endpoints (port 50051).

### HA Considerations

- **Object store latency** – The object store is accessed during scheduler coordination. Use a low-latency object store (e.g., S3 Express One Zone) for best performance.

:::info Object Store Requirements
The object store must support conditional writes (S3 ETags). Most S3-compatible stores support this, including AWS S3, MinIO, and Google Cloud Storage (with S3 compatibility mode).
:::

## Cookbook

- A cookbook recipe to run a Spice scheduler and executors and query data across them. [Distributed Query](https://github.com/spiceai/cookbook/tree/trunk/distributed#readme)
- A cookbook recipe to submit long-running queries and retrieve results with the [Async Queries API](#async-queries-api). [Async Queries](https://github.com/spiceai/cookbook/tree/trunk/async-queries#readme)
