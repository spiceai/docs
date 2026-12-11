---
title: 'Kubernetes Deployment'
sidebar_label: 'Kubernetes'
sidebar_position: 5
description: 'Deploy Spice.ai on Kubernetes using Helm, Argo CD, or Flux.'
tags:
  - deployment
  - kubernetes
  - spiceai
---

Spice.ai runs on any Kubernetes cluster — managed (EKS, GKE, AKS) or self-hosted (kubeadm, k3s, Kind, RKE2). The official [Spice Helm chart](https://github.com/spiceai/helm-charts) is the foundation for all three deployment paths covered here.

Choose the workflow that matches the operating model:

| Path                         | When to use                                                                                                                                         |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Helm](kubernetes/helm)      | Direct, imperative deploys with `helm install` / `helm upgrade`. Simplest path for getting started or CI-driven pipelines that already invoke Helm. |
| [Argo CD](kubernetes/argocd) | GitOps with continuous reconciliation. Define the desired state in Git; Argo CD applies and self-heals.                                             |
| [Flux](kubernetes/flux)      | GitOps with native Kubernetes-style controllers (`HelmRelease`, `HelmRepository`, `Kustomization`). Lightweight alternative to Argo CD.             |

All three options consume the same chart and `values.yaml`, so configuration learned in one path transfers directly to the others.

:::tip[Spice.ai Enterprise Operator]
For production lifecycle management beyond what the Helm chart provides, the [Spice.ai Enterprise](https://spice.ai) Kubernetes Operator introduces two custom resources:

- [`SpicepodSet`](https://docs.spice.ai/docs/enterprise/kubernetes-operator/spicepodset) — declarative replica management with automatic PVC resizing, rolling/parallel update strategies, crashloop protection, and per-replica `StatefulSet`s when persistent volumes are configured. Use it instead of the chart's `stateful` mode for stateful workloads.
- [`SpicepodCluster`](https://docs.spice.ai/docs/enterprise/kubernetes-operator/spicepodcluster) — distributed query clusters with dedicated scheduler and executor nodes, automatic mTLS, and shared object-store-backed state. Use it for horizontally scaled query execution and high availability.

The operator works alongside Helm, Argo CD, and Flux — install the operator chart and manage `SpicepodSet` / `SpicepodCluster` resources from the same GitOps pipeline.
:::

## CPU sizing

Spice sizes its thread pools, query fan-out, and accelerator concurrency from a single CPU entitlement. In Kubernetes that entitlement comes from the pod's own resources, and the default needs no configuration.

| Pod resources                          | Entitlement                                            |
| -------------------------------------- | ------------------------------------------------------ |
| `requests.cpu`, no `limits.cpu`        | **Twice the request**, floored at 2 cores and capped by the node — a `requests.cpu: 4` pod sizes for 8 cores |
| `limits.cpu` set                       | The limit                                              |
| Neither                                | Every CPU the pod can see                              |

Sizing above the request is deliberate: a CPU request is a scheduling floor rather than a ceiling, so a burstable pod keeps headroom to burst above it — while not building 64 worker threads for a node it only has a slice of.

This requires the pod spec to pass its CPU request in, since the runtime cannot read `resources.requests.cpu` itself. **The Spice Helm chart and the Spice Kubernetes Operator both do this by default** whenever a CPU request is set, so deployments using either — including all three paths above — get it automatically. A hand-written pod spec needs the [downward-API block](../reference/spicepod/runtime#sizing-from-a-cpu-request) itself; without it the pod sizes for the whole node, and the runtime warns at startup.

### Bursting across the whole machine

To pack many mostly-idle instances onto a node while letting each burst wide, state that intent once:

```yaml
runtime:
  cpu:
    cores: all # every available core, regardless of the CPU request
               # (a CPU limit, if one is set, is still respected)
```

The [Spice Cloud Platform](https://spice.ai) sets `SPICE_CPU_CORES=all` on hosted instances for exactly this reason — maximum burst capacity, so an instance is never sized down to a fraction of the machine it is scheduled on.

Prefer `runtime.cpu.cores` over `resources.limits.cpu` for bounding Spice. A CPU limit is a CFS quota and [throttles](https://home.robusta.dev/blog/stop-using-cpu-limits) even when the node has idle CPU; `runtime.cpu.cores` caps how much machine the runtime organizes itself around without capping how much CPU it may use. Bound how many queries each Spice pod runs with [`runtime.query.max_concurrent_queries`](../reference/spicepod/runtime#runtimequerymax_concurrent_queries). The bound is per runtime, so with several application pods and several Spice replicas, size the client pools so their combined in-flight queries fit the replicas' summed bound — see [Client connection pools](../reference/performance-tuning#client-connection-pools). See [`runtime.cpu`](../reference/spicepod/runtime#runtimecpu) and [Resource Allocation](../reference/performance-tuning#resource-allocation).

## Memory sizing

Unlike CPU, memory is enforced by the kernel: a pod that exceeds `resources.limits.memory` is OOM-killed rather than throttled. Size the limit for the whole process, not just for query execution.

A pod's memory divides into a **baseline** that scales with the number of configured datasets, and a **working set** that scales with data volume, per-query cost, and concurrency. The runtime derives `runtime.query.memory_limit` from the pod's cgroup limit with the per-dataset baseline already subtracted, so the common case needs no configuration — leave it unset and set `resources.limits.memory` instead.

Note that much of the baseline is bounded buffers that grow toward their limits as traffic drives them there, so a pod's memory shortly after startup understates what it will settle at. Size the limit from a sustained run, not from a fresh pod.

| Situation                                             | What to set                                                                                     |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Standard deployment                                   | `resources.limits.memory` only; let the runtime derive the query pool                             |
| Co-located accelerators managing their own pools       | `resources.limits.memory` plus an explicit `runtime.query.memory_limit` that leaves room for them |
| Sizing a smaller staging or test environment          | Reduce data volume and concurrency; keep the dataset count and accelerator configuration          |

Two Kubernetes-specific consequences:

- **Do not scale the production memory limit down proportionally for a lower environment.** The baseline does not shrink with the data, so a proportionally smaller pod is not a smaller model of production — it is a different regime that predicts nothing about production behavior, and the limits tuned to fit it do not transfer back.
- **A pod that plateaus just under its memory limit is sized too tightly**, even while healthy. It has no margin for a refresh spike or a burst of concurrency.

Because instances are evicted, preempted, and replaced during rollouts, clients should retry a failed query against the Service before treating it as an outage. See [Managing Memory Usage](../reference/memory) for the full sizing model, the load-testing properties that make a memory validation trustworthy, and client resiliency guidance.

## Storage

File-mode accelerations (Cayenne, DuckDB, SQLite, Turso) and query spill run at the per-I/O latency of the volume beneath them, and the Kubernetes defaults — the node's ephemeral root disk for a plain `emptyDir`, and a network block volume for the default StorageClass — are the slow choices.

| Data                                              | Recommendation                                                                                                                                                       |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Acceleration files                                | A local NVMe PersistentVolume (`local-storage` class via the Local Volume Static Provisioner) with `stateful.enabled: true`; pair with [snapshots](../features/data-acceleration/snapshots) (Spice.ai Enterprise) so a rescheduled pod bootstraps instead of refreshing. Network block storage (`io2` Block Express, Premium SSD v2, Hyperdisk Extreme, then `gp3`) when the volume must follow the pod. |
| Spill (`runtime.query.temp_directory`)            | A directory on the same local NVMe volume. Never an `emptyDir` with `medium: Memory` — its files count against the container's memory limit.                          |
| Network file systems (EFS, Azure Files, Filestore, NFS) | Not recommended for either.                                                                                                                                      |

**[Local NVMe Storage](kubernetes/local-nvme)** is the step-by-step guide: picking NVMe node types on EKS, GKE, AKS, or self-hosted clusters, mounting the disks, publishing them as PersistentVolumes, deploying the chart onto them, and verifying the result. For the reasoning and the fallbacks see [Storage on Kubernetes](../reference/performance-tuning#storage-on-kubernetes), and for the per-cloud classes the [Helm storage class recommendations](kubernetes/helm#storage-class-recommendations).

### Confirm the mount from the main container

Acceleration paths (`duckdb_file`, `cayenne_file_path`, `cayenne_metadata_dir`, a full-text `index_directory`) and `runtime.query.temp_directory` are resolved inside the **main** Spice container. A debug container or ephemeral debug sidecar that mounts the volume at a different path does not show where `spiced` writes. Exec into the Spice container and confirm those paths sit on the persistent volume.

When a reused accelerator file looks stale, point the dataset at a new empty path so the next start creates a file. That separates a mount that never received the data from a file that was reused. Keep the previous file until the new path is serving. Keep spill on that same volume — the container writable layer and a default `emptyDir` are ephemeral and are the wrong place for `temp_directory`.

## Prerequisites

- Access to a Kubernetes cluster (v1.25+ recommended).
- `kubectl` configured for the target cluster. See the [Kubernetes documentation](https://kubernetes.io/docs/tasks/tools/#kubectl).
- For local testing, [Kind](https://kind.sigs.k8s.io/docs/user/quick-start/) or [k3d](https://k3d.io/) provide a quick single-node cluster.

## Cookbook

- [Running Spice.ai in Kubernetes](https://github.com/spiceai/cookbook/tree/trunk/kubernetes)
