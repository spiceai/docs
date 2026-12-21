---
title: 'Read/Write Separation'
sidebar_label: 'Read/Write Separation'
description: 'Separate write/ingest workloads (cluster) from read workloads (application sidecars, agents) using shared snapshots and live query delegation.'
sidebar_position: 8
pagination_next: null
keywords:
  [
    spice.ai,
    deployment,
    architecture,
    read write separation,
    cluster sidecar,
    snapshots,
    bootstrap,
    ingest,
    cqrs,
    sidecar,
    agent
  ]
tags:
  - deployment
  - kubernetes
  - helm
---

Production data and AI applications typically have two very different workloads on the same data:

- **Writes / ingest** — pulling from source systems, normalizing, accelerating, indexing, and refreshing. CPU-, network-, and memory-heavy. Bursty. Doesn't need to be co-located with the application.
- **Reads** — answering user-facing requests, feeding context to AI agents, serving dashboards. Latency-sensitive. Often horizontally scaled with the application itself.

Running both on the same Spice instance forces a single hardware shape, refresh schedule, and failure domain on workloads that have nothing in common. Read/write separation splits them into two tiers: a centralized **write/ingest cluster** that owns refresh and acceleration, and one or more lightweight **read instances** (typically [sidecars](architectures/sidecar) next to the application) that serve queries from a local materialized copy.

The two tiers communicate through two channels:

1. **Snapshots** in object storage — the cluster periodically writes a complete copy of each acceleration file (DuckDB, SQLite, Cayenne, or Turso) to standard S3, GCS, or ADLS. The copy is the whole accelerated dataset. Spice does not publish an incremental delta of what changed. Read instances bootstrap from the latest snapshot on startup and (optionally) refresh from snapshots on a schedule. No live network dependency on the cluster.
2. **Live query delegation** — when a read instance needs data outside its materialized working set (a historical query, a cross-dataset join, a broad search), it transparently delegates to the cluster over Arrow Flight. See [Cluster-Sidecar Architecture](architectures/cluster-sidecar).

Most production deployments use both: snapshots for the steady-state working set, and live delegation for the long tail.

:::note[Enterprise edition]
Acceleration Snapshots are available in the Spice [Enterprise edition](https://spice.ai/docs/enterprise/getting-started/distributions). The open-source `spiced` build and the `spiceai/spiceai` image do not include them, and ignore snapshot settings with a warning, so both the cluster, which creates snapshots, and the read instances, which bootstrap from them, need the Enterprise distribution.
:::

```mermaid
flowchart LR
    subgraph Sources["Data Sources"]
        S3[("S3 / Iceberg")]
        PG[("PostgreSQL")]
        DB[("Databricks")]
    end

    subgraph Cluster["Write/Ingest Cluster"]
        direction TB
        I1["Spice Node 1"]
        I2["Spice Node 2"]
        I3["Spice Node 3"]
    end

    Snapshots[("Object Storage<br/>(snapshots)")]

    subgraph App1["App Pod"]
        A1["Application"] <-->|"loopback"| R1["Spice Read Instance"]
    end
    subgraph App2["App Pod"]
        A2["Agent"] <-->|"loopback"| R2["Spice Read Instance"]
    end
    subgraph App3["App Pod"]
        A3["Service"] <-->|"loopback"| R3["Spice Read Instance"]
    end

    Sources --> Cluster
    Cluster -->|"write snapshots"| Snapshots
    Snapshots -->|"bootstrap / refresh"| R1 & R2 & R3
    R1 & R2 & R3 -.->|"live delegation<br/>(Arrow Flight)"| Cluster
```

## When to use read/write separation

Use this pattern when:

- Application instances need **sub-millisecond reads** but data refresh, ingestion, or acceleration would saturate them.
- The same datasets are read by **many replicas**, each currently re-ingesting from source systems.
- Read instances need to **start fast** — autoscaling, scale-to-many agent containers, or ephemeral Cloud Run / Knative workloads where cold-starting from source is too slow.
- Upstream data sources have **rate or cost limits** that prevent every replica from connecting directly.
- Read instances run **outside the cluster's network** — at the edge, in another VPC, on a developer laptop — and cannot maintain a permanent dependency on the source system.

It is overkill when one Spice instance is sufficient (start with [Sidecar](architectures/sidecar)) or when the workload is purely batch/analytical with relaxed latency (use [Microservice](architectures/microservice)).

## How it works

### The cluster (write tier)

The cluster owns every refresh, acceleration, and search index for the datasets in scope. It runs as a standalone Spice deployment — typically a Kubernetes [`Deployment`](./kubernetes/helm) or [`StatefulSet`](https://docs.spice.ai/docs/enterprise/kubernetes-operator/spicepodset), or a managed [Spice Cloud](./cloud) app — and holds the only credentials to the source systems.

Cluster Spicepod responsibilities:

- Connect to every source: object stores, OLTP databases, lakehouses, search indices, message queues.
- Run all refresh schedules, CDC, and stream ingest.
- Accelerate to file-mode engines (Cayenne, DuckDB, SQLite, or Turso) so the materialization can be exported as a snapshot.
- Write [snapshots](../features/data-acceleration/snapshots) to a shared object store after each refresh that writes data.
- Run more than one writer instance. Per table, one writer holds the snapshot lease and publishes, and another takes over if it stops. Data freshness during a writer outage is bounded by the last published snapshot.

```yaml
# cluster spicepod.yaml
datasets:
  - from: s3://my-lake/orders/
    name: orders
    params:
      file_format: parquet
    acceleration:
      enabled: true
      engine: cayenne
      mode: file
      refresh_check_interval: 5m
      snapshots: enabled # write a new snapshot after each refresh that writes data
      snapshots_location: s3://spiceai-snapshots/prod/
      snapshots_params:
        s3_auth: iam_role
      snapshots_trigger: refresh_complete
      params:
        cayenne_file_path: /data/

  - from: postgres:public.customers
    name: customers
    params:
      pg_host: postgres.internal
      pg_user: ${ secrets:PG_USER }
      pg_pass: ${ secrets:PG_PASS }
    acceleration:
      enabled: true
      engine: cayenne
      mode: file
      refresh_mode: changes # CDC
      snapshots: enabled
      snapshots_location: s3://spiceai-snapshots/prod/
      snapshots_params:
        s3_auth: iam_role
      snapshots_trigger: time_interval
      snapshots_trigger_threshold: 10m
      params:
        cayenne_file_path: /data/
```

Snapshots are partitioned by date and dataset (`month=YYYY-MM/day=YYYY-MM-DD/dataset=<name>/...`), and the publishing instance keeps each dataset's snapshots of the last 28 days. See [Snapshot retention](../features/data-acceleration/snapshots#snapshot-retention), and [Snapshots](../features/data-acceleration/snapshots) for the full configuration reference.

### The read instances (read tier)

Read instances run alongside applications — typically as Kubernetes pod sidecars, but the same configuration works in Cloud Run, on bare metal, or on a developer laptop. They never connect to source systems; their only inbound dependencies are the snapshot bucket and (optionally) the cluster's Arrow Flight endpoint.

Read Spicepod responsibilities:

- Bootstrap each accelerated dataset from the latest snapshot on startup. No source connection required.
- Optionally pick up newer snapshots on a schedule with [`refresh_mode: snapshot`](../features/data-acceleration/data-refresh#snapshot), which polls the snapshot store instead of the federated source.
- Optionally delegate queries that fall outside the materialized working set to the cluster over Arrow Flight.

```yaml
# read instance spicepod.yaml
datasets:
  - from: s3://my-lake/orders/ # same source URL, but never used at runtime
    name: orders
    params:
      file_format: parquet
    acceleration:
      enabled: true
      engine: cayenne
      mode: file
      refresh_mode: snapshot # reload from the snapshot store; never query the source
      refresh_check_interval: 1m # poll the snapshot store every minute
      snapshots: bootstrap_only # download only; never write back
      snapshots_location: s3://spiceai-snapshots/prod/
      snapshots_params:
        s3_auth: iam_role
      snapshots_bootstrap_on_failure_behavior: fallback # try older snapshots if the newest fails
      params:
        cayenne_file_path: /local/

  - from: postgres:public.customers
    name: customers
    acceleration:
      enabled: true
      engine: cayenne
      mode: file
      refresh_mode: snapshot
      refresh_check_interval: 1m
      snapshots: bootstrap_only
      snapshots_location: s3://spiceai-snapshots/prod/
      snapshots_params:
        s3_auth: iam_role
      snapshots_bootstrap_on_failure_behavior: fallback
      params:
        cayenne_file_path: /local/
```

Two settings make the read tier read-only. `snapshots: bootstrap_only` means read instances **read** snapshots but never **write** them, so multiple replicas don't race to upload. `refresh_mode: snapshot` makes every steady-state refresh a snapshot reload — the federated source is never queried, so a read instance stays functional with no source credentials at all. `refresh_mode: snapshot` also rejects `INSERT`, `UPDATE`, `DELETE`, and `TRUNCATE` against the accelerated table.

### Live delegation for the long tail

Snapshots cover the working set. For queries that span beyond it — historical analytics, cross-dataset joins, distributed search — read instances delegate to the cluster using a [`spiceai` connector](../components/data-connectors/spiceai) entry pointing at the cluster's Arrow Flight endpoint.

```yaml
# read instance spicepod.yaml (continued)
datasets:
  - from: spiceai:orders_history
    name: orders_history
    params:
      spiceai_endpoint: grpc+tls://cluster.spice.svc.cluster.local:50051
      spiceai_api_key: ${ secrets:CLUSTER_API_KEY }
```

Both params carry the connector's `spiceai_` prefix — an unprefixed `endpoint:` or `api_key:` is dropped at load time with a warning, leaving the connector with no endpoint at all. Use `grpc+tls://` (or `https://`) for TLS; plaintext Flight is `http://`.

The application sees a single SQL surface — accelerated tables and delegated tables compose normally in joins and CTEs. See [Cluster-Sidecar Architecture](architectures/cluster-sidecar) for the conceptual model.

## Operational model

### Bootstrap and refresh on read instances

When a read instance starts:

1. For each accelerated dataset, Spice checks for the local acceleration data (the Cayenne data directory, or the `duckdb_file` or `sqlite_file`).
2. If absent and snapshots are enabled, Spice lists the snapshot prefix, downloads the newest snapshot for that dataset, and the dataset goes ready immediately.
3. If no snapshot exists yet, the dataset starts without one, whatever `snapshots_bootstrap_on_failure_behavior` is set to.
4. If a snapshot exists but downloading it fails, behavior is governed by the dataset's `acceleration.snapshots_bootstrap_on_failure_behavior`:
   - `warn` (default) — log a warning and continue without a snapshot. Avoid in read-tier instances that should not have source access.
   - `fallback` — try older snapshots until one loads.
   - `retry` — keep retrying the download.

For zero-source-credentials read instances, set `snapshots_bootstrap_on_failure_behavior: fallback` or `retry` and ensure the dataset is **never** configured with usable source credentials. Neither setting waits for a first snapshot, so start read instances only after the cluster has published one.

Steady-state refresh on read instances is configured per dataset:

```yaml
acceleration:
  refresh_mode: snapshot # refresh by reloading snapshots, not by querying the source
  refresh_check_interval: 1m # poll the snapshot store every minute (default: 60s)
  snapshots: bootstrap_only
```

`refresh_mode: snapshot` is what turns `refresh_check_interval` into a snapshot-store poll. Without it the dataset keeps its normal refresh mode (`full` by default) and `refresh_check_interval` refreshes **from the federated source** — which a read instance holding no source credentials cannot do. When a newer snapshot is found, its schema is validated against the current acceleration and the accelerator file is swapped atomically, so queries keep being served from the previous snapshot until the swap completes; no pod restart is needed. See [Snapshot refresh mode](../features/data-acceleration/data-refresh#snapshot) for the full requirements.

### Snapshot retention and storage

Snapshots are written to Hive-partitioned paths so retention is straightforward:

```text
s3://spiceai-snapshots/prod/
  month=2026-05/day=2026-05-01/dataset=orders/orders_20260501T120000Z_019de368f9537198907799402bf53e23.cayenne
  month=2026-05/day=2026-05-02/dataset=orders/orders_20260502T120000Z_019de88f551578938b0a2ade9bd70122.cayenne
```

The extension names the engine that wrote the snapshot (`.duckdb`, `.sqlite`, `.cayenne`, or `.turso`), so the cluster and read tiers must accelerate a dataset with the same engine.

The publishing instance deletes snapshots older than 28 days, keeping each dataset's current and newest snapshot at any age, so the bucket needs no expiration rule for current objects. On a bucket with versioning enabled, each delete leaves a noncurrent version, so add a noncurrent-version expiration rule. A replicated destination keeps deleted files unless replication carries deletes or the destination has its own lifecycle rule. See [Snapshot retention](../features/data-acceleration/snapshots#snapshot-retention). To keep a longer archive, copy snapshots to another prefix or bucket.

The snapshot bucket is the only shared dependency between the tiers, so keep it in the same region as the read instances and apply VPC endpoints / Private Google Access to keep traffic on the private network. When read instances run in another region, replicate this standard bucket. Keep `snapshots_location` on standard S3, GCS, or ADLS for that replication. Cayenne's S3 Express One Zone settings (`cayenne_file_path`, `cayenne_s3_*`) store the Cayenne data tier in one zone and do not substitute for the snapshot bucket. See [Snapshot location and the Cayenne data tier](../features/data-acceleration/snapshots#snapshot-location-and-the-cayenne-data-tier).

### Full copies and incremental replication

Each snapshot object is the full acceleration file. Replicating the snapshot bucket between regions copies that entire file on every snapshot. Size the bucket for dataset size times the number of snapshots written in about 29 days: 28 days of retention plus at least 24 hours before a dropped file is deleted. DuckDB `snapshots_compaction` shrinks each copy; the result is still a full file. See [What each snapshot contains](../features/data-acceleration/snapshots#what-each-snapshot-contains).

When changed data should replicate as objects between regions or tiers, use a path that publishes the change:

- The [Cayenne cold object-store tier](../components/data-accelerators/cayenne#cold-object-store-tier) (`cayenne_datalake_location`) writes changed data to standard object storage (a general-purpose S3 or S3-compatible bucket). Unchanged cold files are carried forward.
- [Iceberg batched writes](../components/data-connectors/iceberg#write-support) append new data files, and [deletes](../components/data-connectors/iceberg#deleting-rows) are merge-on-read equality delete files. A catalog commit publishes those objects.

Use either path when it fits the workload. Neither path bootstraps a file-mode accelerator.

### Versioning the Spicepod

The cluster and the read instances share dataset _names_ but not full Spicepods. Two patterns work well:

- **Fork two Spicepods from a common base.** Keep `datasets:` definitions in a shared file and merge the cluster-only and read-only fields at deploy time (Helm value overlays, Kustomize, Jsonnet).
- **Single Spicepod, role-based behavior.** Use [Spicepod dependencies](../reference/spicepod#dependencies) and environment-specific values to switch `snapshots: enabled` (cluster) vs `snapshots: bootstrap_only` (reads) per role.

Whichever approach is chosen, treat schema changes as backward-compatible by default — read instances may be running snapshots from a previous cluster version during a rollout.

## Deploy on Kubernetes

The reference topology runs the cluster as a `StatefulSet` (or [`SpicepodSet`](https://docs.spice.ai/docs/enterprise/kubernetes-operator/spicepodset) on Spice.ai Enterprise) and the read instances as sidecars in application pods. Both use the same [Spice Helm chart](./kubernetes/helm).

The examples below use the open-source `spiceai/spiceai:2.4.5` image, which runs without snapshots. For the snapshot workflow, replace it on both tiers with the Spice.ai Enterprise image from the [Enterprise distribution](https://spice.ai/docs/enterprise/getting-started/distributions): in the cluster release, set the chart's `image.repository` and `image.tag`, and `imagePullSecrets` when the registry needs credentials; in each application pod, set the sidecar container's `image` and the pod's `imagePullSecrets`.

### Cluster release

```yaml
# cluster-values.yaml
replicaCount: 3
stateful:
  enabled: true
  storageClass: gp3 # or hyperdisk-balanced, managed-csi-premium
  size: 100Gi

serviceAccount:
  create: true
  name: spiceai-cluster
  annotations:
    eks.amazonaws.com/role-arn: arn:aws:iam::123456789012:role/SpiceAIClusterRole

spicepod:
  # full Spicepod with sources, refresh schedules, and snapshots: enabled
  ...
```

```bash
helm upgrade --install spiceai-cluster spiceai/spiceai \
  -n spiceai-cluster --create-namespace \
  -f cluster-values.yaml
```

### Read instance sidecars

Read instances are deployed as a sidecar container in application pods, configured via a `ConfigMap` that holds the read-tier Spicepod. The application points at `127.0.0.1:8090` (HTTP) or `127.0.0.1:50051` (Arrow Flight) — no service discovery needed.

```yaml
# application Deployment
spec:
  template:
    spec:
      serviceAccountName: spiceai-read # IRSA / Workload Identity for snapshot bucket
      volumes:
        - name: spicepod
          configMap:
            name: spiceai-read-spicepod
        - name: accel
          emptyDir: {} # ephemeral; bootstrapped from snapshots
      containers:
        - name: app
          image: my-app:1.2.3
          env:
            - name: SPICEAI_HTTP_URL
              value: http://127.0.0.1:8090

        - name: spiceai
          image: spiceai/spiceai:2.4.5
          args: ['--http', '0.0.0.0:8090', '--flight', '0.0.0.0:50051', '/spicepod']
          volumeMounts:
            - name: spicepod
              mountPath: /spicepod
              readOnly: true
            - name: accel
              mountPath: /local
          readinessProbe:
            httpGet: { path: /v1/ready, port: 8090 }
          livenessProbe:
            httpGet: { path: /health, port: 8090 }
```

The read sidecar's `ServiceAccount` only needs read access to the snapshot bucket. It should **not** be granted source-system credentials — that's what makes the read tier safe to scale to many replicas.

### Spice.ai Enterprise

For production, the [Spice.ai Enterprise Kubernetes Operator](https://docs.spice.ai/docs/enterprise/kubernetes-operator/kubernetes) manages both tiers as custom resources:

- [`SpicepodSet`](https://docs.spice.ai/docs/enterprise/kubernetes-operator/spicepodset) — per-replica `StatefulSet`s for the cluster, with automatic PVC resizing, configurable update strategies, and crashloop protection.
- [`SpicepodCluster`](https://docs.spice.ai/docs/enterprise/kubernetes-operator/spicepodcluster) — distributed scheduler/executor tiers when the cluster itself is large enough to need its own internal split.
- Sidecar injection via webhook, so application teams add a single annotation to opt in.

## Capacity sizing

Rough first-pass sizing rules:

| Tier             | Typical shape                                                                                        |
| ---------------- | ---------------------------------------------------------------------------------------------------- |
| Cluster (writer) | 3+ replicas. Memory sized for the largest accelerated dataset. Network bandwidth for source ingest.  |
| Read instance    | 1 replica per application pod. 0.5–2 vCPU, 512Mi–4Gi memory, 10–50Gi local SSD.                      |
| Snapshot bucket  | Standard tier, same region. Dataset size × snapshots written in about 29 days (28 days of retention plus at least 24 hours before a dropped file is deleted), plus each dataset's current and newest snapshot at any age. No expiration rule for current objects. |

Read-tier memory is dominated by the working set of the file-mode acceleration engine. DuckDB compaction (`snapshots_compaction: enabled`) typically reduces snapshot size by 30–60%.

## Security model

The split simplifies the credential surface area:

- **Cluster** — holds source credentials, snapshot **write** credentials, and cluster-internal mTLS. Runs in a private subnet; no public ingress.
- **Read instances** — hold snapshot **read** credentials and a per-instance Arrow Flight token to the cluster (for live delegation). No source credentials.
- **Application** — talks to its sidecar over loopback. No outbound credentials at all.

Compromising a read instance grants the attacker the read tier's snapshot bucket and the delegated query surface — never the source systems.

## Observability

Both tiers expose the same metrics and tracing endpoints. Practical splits:

- **Cluster dashboards** — refresh duration, snapshot upload size and latency, source connector errors, ingest queue depth.
- **Read dashboards** — bootstrap duration, snapshot age (write-time vs current-time), query latency p50/p99, delegation rate (queries served locally vs forwarded to the cluster).

A high delegation rate is a signal to expand the materialized working set. A growing snapshot age is a signal that the cluster is falling behind on refresh.

## Related

- [Cluster-Sidecar Architecture](architectures/cluster-sidecar) — the conceptual model and live-delegation pattern.
- [Snapshots](../features/data-acceleration/snapshots) — full reference for snapshot configuration, triggers, and modes.
- [Sidecar Architecture](architectures/sidecar) — single-instance precursor to this pattern.
- [Cluster Architecture](architectures/cluster) — internal scheduler/executor split for the cluster tier (Spice.ai Enterprise).
- [Kubernetes Deployment Guide](./kubernetes) — Helm, Argo CD, and Flux options for the cluster.
- [CI/CD](./ci-cd) — automating cluster and read-instance rollouts.
- [Spice.ai Enterprise Kubernetes Operator](https://docs.spice.ai/docs/enterprise/kubernetes-operator/kubernetes) — recommended for production self-hosted deployments.
