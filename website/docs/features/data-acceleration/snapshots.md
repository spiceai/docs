---
title: 'Snapshots'
sidebar_label: 'Snapshots'
description: 'Acceleration snapshots are deprecated and disabled. Share an acceleration between instances with an object-native Cayenne acceleration in runtime.state.location instead.'
sidebar_position: 3
---

:::note[Enterprise edition]
Acceleration Snapshots are available in the Spice [Enterprise edition](https://docs.spice.ai/docs/enterprise/getting-started/distributions).
:::

> **Deprecated**: Acceleration snapshots are deprecated and disabled. Spice does not create, download, or serve snapshots. See the [v2.4 docs](https://github.com/spiceai/docs/blob/trunk/website/versioned_docs/version-2.4.x/features/data-acceleration/snapshots.md) for documentation of this feature.

## Removal

Object-native Cayenne accelerations stored in [`runtime.state.location`](../../reference/spicepod/runtime.md#runtimestate) replace acceleration snapshots. Spice handles each snapshot setting as follows:

| Configuration | Behavior |
| --- | --- |
| Any `acceleration.snapshots*` setting on an enabled acceleration, including `snapshots: enabled`, `snapshots_trigger`, `snapshots_location`, and `snapshots_params` | Ignored. The dataset loads and is accelerated as if the setting were absent. |
| The top-level `snapshots:` section | Ignored. |
| `refresh_mode: snapshot` on an enabled acceleration | The dataset fails to load. |
| `file_format: snapshot` | The dataset fails to load. |
| `refresh_mode: snapshot` on an acceleration with `enabled: false` | Ignored, as the acceleration's other settings are. The dataset is served from its source. |

At startup and on each Spicepod hot reload, Spice logs a warning that names the datasets whose snapshot settings it ignores (the first five, then a count of the rest), and a second warning when the Spicepod has the top-level section:

```text
Acceleration snapshots are disabled, so dataset 'orders' ignores its snapshot settings. Remove the snapshot settings. See: https://spiceai.org/docs/features/data-acceleration/snapshots#removal
The top-level `snapshots` section is ignored because acceleration snapshots are disabled. Remove the section. See: https://spiceai.org/docs/features/data-acceleration/snapshots#removal
```

A dataset that reads only snapshots has no data to serve, so it fails to load with an error that names the setting. The other components in the Spicepod load normally:

```text
Failed to load dataset 'orders': acceleration snapshots are disabled, so `refresh_mode: snapshot` has no data to serve. To serve an acceleration that another instance writes, give both instances the same dataset definition with Cayenne `mode: file`, the same `runtime.state.location`, and `runtime.params.cayenne_vnext: enabled`. Cluster mode is not supported yet. See: https://spiceai.org/docs/features/data-acceleration/snapshots#removal
```

The snapshot HTTP routes, `/v1/datasets/{name}/acceleration/snapshots`, `/v1/datasets/{name}/acceleration/snapshots/{id}`, and `/v1/datasets/{name}/acceleration/snapshots/current`, are removed and answer `404 Not Found`. The [`spice acceleration`](../../cli/reference/acceleration.md) subcommands exit with status 1. No snapshot is created, so the `dataset_acceleration_snapshot_*` metrics are not published.

### Share an acceleration between instances

To serve one acceleration from several instances, which `refresh_mode: snapshot` readers did, give every instance the same dataset definition with Cayenne `mode: file`, the same `runtime.state.location`, and `runtime.params.cayenne_vnext: enabled`. Cluster mode does not support this configuration yet.

Check these conditions before enabling it:

- **The flag applies to every file-mode Cayenne dataset in the instance**, not only the ones that used snapshots; `mode: memory` datasets are not affected. Under the flag, a file-mode Cayenne dataset that sets `partition_by`, `cayenne_s3_zone_ids`, `cayenne_datalake_location`, or a `cayenne_file_path` in an object store fails to load. Remove those settings, or keep such datasets on an instance without the flag, before enabling it. A dataset that moves to the new location ignores a `cayenne_file_path` on local disk and logs a warning. Keep the `cayenne_file_path` and `cayenne_metadata_dir` of a `refresh_mode: disabled` dataset, such as a `sink`, unchanged: Spice finds the copy an earlier release stored through them, as the last item describes.
- **Refresh modes.** `refresh_mode: full`, `append`, `changes`, `caching`, and `disabled` are supported under the flag, and `refresh_mode: snapshot` fails to load. A `caching` dataset is not shared: each instance keeps its own cached rows in a catalog under its `.spice/data/.instance/` directory, never in `runtime.state.location`, so a cache miss on one instance does not involve the instance that writes the shared location. With the flag off, a `caching` dataset starts again on the SQLite metastore. For this reason, a `runtime.state.location` that points at the instance's own `.spice/data/.instance/` directory fails to load.
- **The state location must be an `s3://` or `file://` URI.** A dataset whose `runtime.state.location` uses another scheme, such as a `gs://` or `abfss://` location that snapshots accepted, fails to load with this configuration.
- **Existing accelerations reload from their sources.** With `cayenne_vnext: enabled`, Spice does not read a Cayenne acceleration that an earlier release stored. The dataset loads from its source into the new location, and the earlier copy stays on disk unchanged, so a rollback can still serve it. Until the load completes the dataset has no accelerated data, and an unavailable source keeps it that way. An `append` or `changes` dataset gets only the rows its source still holds, so rows the source has since dropped are not carried over. A dataset with `refresh_mode: disabled`, such as a `sink`, is the exception: it keeps serving the copy an earlier release stored, because its source cannot return the rows written to it.

```yaml
runtime:
  params:
    cayenne_vnext: enabled
  state:
    location: s3://some_bucket/some_folder/
    params:
      s3_region: us-east-1

datasets:
  - from: s3://spice-datasets-gjezag77s0hu/taxi_trips/
    name: taxi_trips
    params:
      file_format: parquet
    acceleration:
      enabled: true
      engine: cayenne
      mode: file
```

One instance at a time writes each dataset's acceleration. Every other instance refuses a change to the acceleration before it changes anything: a SQL `INSERT`, `UPDATE`, or `DELETE` on a dataset whose [`acceleration.write_mode`](../../reference/spicepod/datasets.md#accelerationwrite_mode) is `write_back` or `acceleration`, and a push to `POST /v1/datasets/{name}/cdc` for a `from: cdc:` dataset, which answers `409 Conflict`. Both name the instance that writes the dataset:

```text
Failed to write dataset 'orders' (cayenne): instance 'spice-b' writes it, so this instance accepts no change to it and nothing was changed. Send the write to instance 'spice-b'; `/v1/datasets?status=true` shows each dataset's writer. See: https://spiceai.org/docs/components/data-accelerators/cayenne
```

When no instance holds the dataset's writer lease yet, the message says "another Spice instance" in place of the instance name. The message says nothing was changed only for a write refused before it started. A streaming `INSERT` that loses the writer lease partway through can keep the segments it committed before the takeover, and its error does not say that nothing was changed, so check which rows arrived before sending it again to the writer. A write to a dataset with the default `write_mode: write_through` changes only the source, so every instance accepts it, and the writer's refresh or change stream brings the rows into the acceleration.

OpenTelemetry exports are the exception, so a load balancer can send them to any instance:

- An instance that does not write an [OTLP](../../components/data-connectors/otlp.md) logs or traces dataset that has no `primary_key` and no `partition_by` writes the export's records as data files in the dataset's location and sends them to the writer, which commits them.
- An instance that does not write a metrics store dataset sends that dataset's rows to the writer, which appends them.

The exporter gets success only once the writer has committed. Any other outcome, such as a writer that cannot be reached, is answered with gRPC `UNAVAILABLE` (HTTP `503`), which exporters retry. A [per-metric dataset](../data-ingestion/index.md#per-metric-datasets) is still written only by the instance that writes it. Instances send these requests to the writer's internal cluster gRPC service ([`--node-bind-address`](../../cli/reference/spiced.md), port `50052` by default), and a writer serves them only when cluster mTLS is configured or it runs with `--allow-insecure-connections`.

When the state location cannot be reached at startup, such as during an object store outage, a dataset keeps retrying its initialization with a backoff of at most 300 seconds between attempts and loads once the store answers, without a restart. Spice retries when the error keeps the object store's connection failure, timeout, or server error as its cause. Any other failure, such as a configuration error, refused credentials or permissions, or a local location the file system refuses to write, fails the dataset, and a restart once the cause is fixed loads it. A dataset changed in the Spicepod while it retries is retried with the new definition.

Each instance is identified by its [instance identity](../../reference/spicepod/runtime#instance-identity): the `SPICE_INSTANCE_ID` environment variable, else `HOSTNAME`, else `COMPUTERNAME`, else the host name. When a second process starts with the identity of a running writer, for example two instances on one host without `SPICE_INSTANCE_ID`, the new process takes the writer lease over at once, unless the lease was handed to another instance. Each takeover raises the writer generation recorded in the dataset's head, and the head refuses every commit made at an older generation, so only one process's commits are accepted. The earlier process's next commit fails, and at its next lease renewal it finds the lease changed, stops writing, stands by, and logs this error:

```text
Another running instance uses SPICE_INSTANCE_ID 'spice-1' at state location 's3://some_bucket/some_folder/'. Give each instance its own SPICE_INSTANCE_ID (for example the pod name).
```

A process takes its own identity's lease over this way at most once per lease, the first time it decides on that lease, so two processes with one identity do not take the lease back and forth. A restarted pod keeps its identity but runs as a new process, so after its previous process was killed, it takes over the lease that process held and writes at once. Uploads that the earlier process makes before it learns of the takeover are named by no commit, and the [orphan sweep](#unfinished-uploads-and-orphaned-files) removes them. Snapshot writer leases still wait for the lease to lapse, as [Several instances creating one dataset's snapshots](#several-instances-creating-one-datasets-snapshots) describes.

An instance that stops gracefully hands back the writer leases it holds once its connections have drained and its accelerations have closed, so the writes and compactions they finish land under its own lease first. Each dataset is handed over at a commit boundary, and another instance sharing the state location takes it over at its next lease renewal instead of waiting for the lease to lapse. The hand-back gets what remains of [`runtime.shutdown_timeout`](../../reference/spicepod/runtime.md#runtimeshutdown_timeout) after those steps, so a slow drain can leave it no time, and the other instances then take the datasets over only once the leases lapse. The instance logs one line that names the datasets it released:

```text
Released writing of 2 Cayenne datasets ('customers', 'orders') for shutdown, so another instance sharing the state location can take over.
```

A change that reaches a dataset after the instance has handed it back for shutdown is refused with `Dataset 'orders' (cayenne) accepts no change because this instance is shutting down.` When a lease cannot be handed back, Spice logs a warning, and another instance takes the dataset over only once the lease expires:

```text
Failed to hand back writing of 2 Cayenne datasets ('customers', 'orders') for shutdown, so another instance sharing the state location takes over only once this instance's lease expires. Cause: <error>
```

A hand-back that runs out of shutdown time logs a separate warning that begins `Shutdown gave up handing writing of shared accelerations to other instances`.

An [accelerated view](../views/index.md) on the state location has a writer the same way a dataset does. The instance that writes the view refreshes it, and every other instance serves the writer's commits and runs no refresh. An instance that takes the view's writer lease over reopens the view from its committed state and starts its refresh schedule, while the earlier table keeps answering queries until the reopen completes. A reopen that fails, for example because the view's source cannot be reached, is retried every 15 seconds.

Only the instance that writes the state location's dataset registry adds a dataset to it. An instance that loads a dataset the location does not hold yet waits for that instance to create it while the registry keeps gaining datasets, as it does when instances start together with one Spicepod. About 10 seconds after the wait began or the registry last gained a dataset, and at most 2 minutes after the wait began, it asks for the registry's lease, and creates the dataset itself once the holder hands the lease over at its next renewal. So a rolling update that adds a dataset completes even though the instances still running the previous Spicepod never load it. When the dataset is neither created nor handed over in time, it fails to load with this error:

```text
Dataset 'orders' (cayenne) is not in the state location '<location>' yet, and instance 'spice-0' writes the location's dataset registry and did not hand it to this instance, so this instance cannot create the dataset. Check that instance 'spice-0' is running and can reach the state location, then retry loading the dataset. See: https://spiceai.org/docs/reference/spicepod/runtime#runtimestate
```

### How current replica reads are

An instance that does not write a dataset (a replica) reuses a view of the dataset that it confirmed against the dataset's head within the last second by default, instead of reading the head from the object store before every query. So a write that one instance acknowledged can be missing from another instance's results for up to that long. The bound is the same one a read-only `refresh_mode: changes` dataset uses, including its tighter bound under a `target_freshness` goal (see [Visibility of applied changes](../../components/data-accelerators/cayenne/index.md#visibility-of-applied-changes)): set the `CAYENNE_SCAN_VIEW_FRESHNESS_MS` environment variable to `0` to read the head on every scan. An instance always sees its own acknowledged writes.

This bound covers scans of the acceleration. A query answered from the instance's [SQL results cache](../caching/index.md) does not scan it, and each instance clears that cache only on its own writes, so a cached result can be older: up to `item_ttl` (1 second by default), plus `stale_while_revalidate_ttl` when that is set. To read the current data on a replica, send the query with `cache-control: no-cache` (see [Cached Responses](../caching/index.md#cached-responses)) in addition to setting `CAYENNE_SCAN_VIEW_FRESHNESS_MS=0`. Write statements (`INSERT ... SELECT`, `UPDATE`, `DELETE`, and `CREATE TABLE ... AS`) and reads inside a `BEGIN ... COMMIT` transaction read every table at its current state on any instance.

### Unfinished uploads and orphaned files

A write that stops partway, because of a crash, a kill, or a shutdown during a refresh, can leave objects and unfinished multipart uploads in the state location that no commit names. The instance that writes the dataset runs an orphan sweep when the dataset opens and then at most every 15 minutes. The sweep removes those objects and aborts those uploads once they are older than one hour, measured on the store's clock. It never aborts an upload that a write of the same process still has open, and replicas do not run it. A graceful shutdown also aborts the uploads of the writes it stops, and an upload it cannot abort before it exits is left to the sweep.

On S3, aborting uploads needs `s3:ListBucketMultipartUploads` on the state location's bucket (`arn:aws:s3:::<bucket>`) and `s3:AbortMultipartUpload` on its objects (`arn:aws:s3:::<bucket>/<prefix>/*`); see [multipart upload permissions](https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpuoverview.html#mpuAndPermissions). Without them, the rest of the sweep still runs, and Spice logs this warning once per dataset:

```text
Failed to list the unfinished multipart uploads of dataset 'orders' in its state location, so the parts of writes that stopped mid-upload keep using storage. Allow this instance to list and abort multipart uploads in the location (`s3:ListBucketMultipartUploads` and `s3:AbortMultipartUpload` on S3), or add a lifecycle rule that aborts incomplete multipart uploads (https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpu-abort-incomplete-mpu-lifecycle-config.html). Cause: <error>
```

An [S3 lifecycle rule that aborts incomplete multipart uploads](https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpu-abort-incomplete-mpu-lifecycle-config.html) is an alternative to the two permissions.

### Keep object-native data on local disk: the warm tier

With an `s3://` state location, the object store is the cold tier of an object-native acceleration and holds all of its data. The node's **warm tier** keeps the data files and deletion vectors Cayenne reads and writes on local disk, in 1 MiB blocks, up to its size, so a read of data the in-memory caches do not hold is served from the disk instead of the object store, also after a restart. Query results are the same with or without the warm tier. The warm tier needs no setting: it is on wherever it applies, in `<data dir>/warm` (`.spice/data/warm` by default), and sized from the disk it sits on. Two optional parameters change its size and place:

```yaml
runtime:
  params:
    cayenne_vnext: enabled
    cayenne_warm_tier_path: /mnt/nvme/spice-warm # optional, defaults to .spice/data/warm
    cayenne_warm_tier_mb: 65536 # optional, sized from the volume when unset
  state:
    location: s3://some_bucket/some_folder/
    params:
      s3_region: us-east-1
```

The warm tier applies only to an `s3://` state location with `cayenne_vnext: enabled`, outside cluster mode. Anywhere else it is not used, and a warm tier parameter set there, other than `cayenne_warm_tier_mb: 0`, logs a warning that says why it does not apply, such as a state location that is not `s3://`. The warm tier keeps only files Cayenne writes once under unique names, checks each block with a CRC32C checksum, and reads from the object store on an error. Each table's committed state decides what it keeps: the blocks of a file that no committed snapshot names are removed, and when the warm tier is full it first frees the blocks read least per byte, so a stream of new data does not push out data that is read often.

When neither parameter is set, the warm tier takes half of its volume. In a container whose warm directory is on the container's root filesystem or a Kubernetes `emptyDir` volume, which report the node's disk rather than the pod's limit, it takes half of the ephemeral-storage limit given in the `SPICE_EPHEMERAL_STORAGE_LIMIT_BYTES` environment variable, and holds nothing when no limit is given. The [Helm chart](../../deployment/kubernetes/helm/index.md) sets that variable when `resources.limits.ephemeral-storage` is set. Spice cannot see an `emptyDir` volume's own `sizeLimit`: when that limit is below the size Spice would pick, set `cayenne_warm_tier_mb` below it, leaving room for the other files on the volume, or Kubernetes evicts the pod once the volume passes its limit. To use a persistent volume instead, set `cayenne_warm_tier_path` to a folder on it. Whatever its size, the warm tier leaves free space on its volume for other writers, 15% of the volume and at least 4 GiB, at most 64 GiB on a host and with no maximum in a container, and holds less than its size while the volume has less room. A warm directory on an in-memory filesystem such as `tmpfs` or on a network filesystem such as NFS is refused. When the warm tier is disabled, one log line says so, why, and what to change, such as `cayenne_warm_tier_mb: 50GB`, which is not a whole number of MiB. Set `cayenne_warm_tier_mb: 0` to turn it off; Spice then logs one INFO line and no warning, even when `cayenne_warm_tier_path` is also set:

```text
The Cayenne warm tier is disabled: `runtime.params.cayenne_warm_tier_mb` is 0. See: https://spiceai.org/docs/components/data-accelerators/cayenne
```

 The node disk cache that came before the warm tier, which no release included, read `cayenne_vnext_disk_cache`, `cayenne_disk_cache_mb`, and `cayenne_disk_cache_path`. Those keys are not aliases and have no effect: a build from trunk that set them now runs a warm tier at its automatic size in `.spice/data/warm`. Move a size or directory to `cayenne_warm_tier_mb` or `cayenne_warm_tier_path`, set `cayenne_warm_tier_mb: 0` to keep the warm tier off, and delete the old `.spice/data/cache/objects` directory. See [Runtime parameters](../../components/data-accelerators/cayenne/index.md#runtime-parameters-runtimeparams) for both parameters.

Four metrics report the tiers, each with a `tier` label (`hot` for memory, `warm` for the warm tier, `cold` for the object store):

| Metric                   | Description |
| ------------------------ | ----------- |
| `cayenne_read_bytes`     | Bytes reads of Cayenne data were served, by `tier` (`hot`, `warm`, `cold`). Published only while the warm tier holds data. |
| `cayenne_resident_bytes` | Bytes on disk the warm tier's files take (`tier="warm"`). |
| `cayenne_capacity_bytes` | Bytes the warm tier may hold now (`tier="warm"`): its size, or less while its volume is short of free space; `0` for a warm tier that holds nothing. |
| `cayenne_tier_errors`    | Warm tier errors by `operation`: `read`, `fill`, `evict`, or `read_timeout` for a block not read from disk within 1 second. Each such read is served from the object store and still succeeds. Published only while the warm tier holds data. |

When other data fills the warm tier's volume, the warm tier gives up space to keep its reserve free, down to holding nothing, and queries read what it no longer holds from the object store, which is slower. Spice checks the volume every 5 seconds and logs a `WARN` line when the warm tier's room falls below its size, again when it falls under half of its size, and again when it reaches nothing. Each line names the directory, the room left, the volume's free space, and the reserve:

```text
The Cayenne warm tier now uses up to 717 MiB at '/data/warm', below its 1.0 GiB size: other data fills its volume, which has 4.2 GiB free, and the warm tier leaves 4.0 GiB free there. Queries read what it does not hold from the object store. Free space on that volume, or point `runtime.params.cayenne_warm_tier_path` at a disk with room. See: https://spiceai.org/docs/components/data-accelerators/cayenne
```

Once the full size has been available for five minutes, Spice logs an `INFO` line that says the warm tier uses up to its full size again; only after that line can the `WARN` lines repeat. To fix a shrinking warm tier, free space on the volume or set `cayenne_warm_tier_path` to a folder on a disk with room. `cayenne_capacity_bytes` reports the same room as a metric. v2.5.0-rc.1 and earlier log none of these lines.

This warm tier is not the warm tier of the [cold object-store tier](../../components/data-accelerators/cayenne/index.md#cold-object-store-tier), which is the table's own Vortex files on local disk. See [spiceai/spiceai#15971](https://github.com/spiceai/spiceai/issues/15971) for the work that remains.

### What happens to existing snapshots

Spice does not read, change, or delete existing snapshot files under the snapshot location, which is the `snapshots/` folder of `runtime.state.location` unless the Spicepod set `snapshots_location` or the top-level `snapshots.location`. Delete them with the object store's own tools once no v2.4 instance reads them.

A dataset whose local acceleration file is missing at startup, which a v2.4 instance filled from a snapshot, loads from its source instead. Until that load completes, the dataset has no accelerated data, and a dataset whose source is unavailable stays without it.

The rest of this page describes acceleration snapshots as they worked in v2.4.

## Spicepod Example

```yaml
runtime:
  state:
    location: s3://some_bucket/some_folder/
    params:
      s3_region: us-east-1

datasets:
  - name: some_table
    acceleration:
      engine: cayenne
      mode: file
      snapshots: enabled
      snapshots_trigger: refresh_complete
      params:
        cayenne_file_path: /nvme/
```

## Overview

Acceleration snapshots let Spice reuse a pre-built acceleration file on startup instead of waiting for a full refresh. When a dataset uses a file-mode Cayenne acceleration and the local data is missing (for example on first boot or when using ephemeral NVMe storage), Spice downloads the most recent snapshot from object storage and moves the dataset straight to a ready state.

## How it works

- On startup, Spice checks whether the dataset's local acceleration data exists.
- If it is missing and snapshots are enabled, Spice looks under the configured snapshot location and downloads the newest snapshot for that dataset. The download runs as consecutive 8 MiB range requests, four at a time, each with its own retries, so a slow connection does not restart the whole download. Each download holds at most 32 MiB in memory.
- If no snapshot is available, the acceleration boots empty and refreshes from the source. A [`refresh_mode: snapshot`](./refresh-modes/snapshot) reader instead waits for the first snapshot.
- Spice creates new snapshots based on the configured `snapshots_trigger` mode. A snapshot that fails for a transient reason, such as a network or object store error, is retried up to three times with backoff. A permanent failure, such as a schema mismatch, an unreadable `metadata.json`, or a store that does not enforce [conditional writes](#conditional-writes-on-the-snapshot-location), is not retried.

Snapshots are organized with Hive-style partitioning so they are easy to retain and prune. For a dataset named `my_dataset` accelerated with Cayenne, Spice writes files such as:

```bash
s3://some_bucket/some_folder/snapshots/month=2025-09/day=2025-09-19/dataset=my_dataset/my_dataset_20250919T134522Z_01996238f1157a59ae4d69b4f18b22a4.cayenne
```

The timestamp is recorded in UTC using ISO 8601 without punctuation. The UUIDv7 after the timestamp gives each snapshot its own object name, so two snapshots written in the same second do not overwrite each other. The file extension names the acceleration engine that wrote the snapshot, which is `.cayenne` for Cayenne. Snapshots written with the `duckdb`, `sqlite`, and `turso` engines, which Spice does not support, end in `.duckdb`, `.sqlite`, and `.turso`, and Spice refuses them with the [removed-engine error](../../components/data-accelerators/cayenne/migration.md#what-spice-reports). The engine is also recorded in the snapshot metadata, and a snapshot whose engine differs from the dataset's current engine is rejected at bootstrap rather than restored.

:::warning Dedicated files only
Every accelerated dataset must write to its own file (for example, `/nvme/my_dataset.db`). Sharing a single file across multiple datasets is not supported.
:::

## What each snapshot contains

Each snapshot is a complete copy of that dataset's acceleration file at the time Spice writes it. The object under the snapshot location is the whole accelerated dataset, ready for a reader to download and open. Spice writes that full file on every snapshot. It does not publish an incremental delta of the rows or objects that changed since the previous snapshot.

A Cayenne `mode: file` dataset with [`cayenne_cdc_durability: memory`](../../components/data-accelerators/cayenne/index.md#acceleration-parameters-accelerationparams) holds recently applied CDC changes in an in-memory tier until a checkpoint writes them to data files. Before Spice archives such a dataset, it checkpoints that tier, so the snapshot holds every change applied before the snapshot was taken. When that checkpoint fails, no snapshot is created, the runtime reports `Failed to write the in-memory changes of dataset <name> to its data files, so no snapshot was created; the next snapshot retries.`, and the attempt is retried with backoff.

A bootstrap, and a [`refresh_mode: snapshot`](./data-refresh#snapshot) reload, replaces the local acceleration file with that copy. Every upload moves the full file, and bucket or object replication of the snapshot prefix moves the full file again. Storage grows with the size of the accelerated dataset times the number of snapshots kept. The [28-day retention period](#snapshot-retention) applies to the entries in `metadata.json`; dropped files stay at least 24 more hours, until a later publish deletes them, so budget for about 29 days of snapshot files, plus the current and newest snapshot when they are older.

When the workload needs incremental replication of changed data between regions or storage tiers, use a path that publishes the changed objects:

- **Cayenne cold / datalake tier.** [`cayenne_datalake_location`](../../components/data-accelerators/cayenne#cold-object-store-tier) graduates data onto standard object storage (a general-purpose S3 or S3-compatible bucket). Promotion carries unchanged cold files forward and rewrites the cold files a change can touch. The tier requires `refresh_mode: changes` or `append` and a primary key. It is a data tier, separate from the snapshot location.
- **Iceberg batched writes with merge-on-read.** [Iceberg writes](../../components/data-connectors/iceberg#write-support) append new data files, and [deletes](../../components/data-connectors/iceberg#deleting-rows) are equality delete files that readers merge on scan. A catalog commit publishes those objects. Use this path when the dataset lives in Iceberg and readers apply delete files during scan.

Neither path bootstraps a file-mode accelerator. Keep snapshots for that.

## Snapshot retention

Each dataset keeps the snapshots it published in the last 28 days. Its current snapshot and its newest snapshot are kept at any age, so the location always holds a snapshot to bootstrap from, however long ago it was published. The retention period is not configurable.

The instance that creates a dataset's snapshots applies retention each time it publishes one. In the same [conditional write](#conditional-writes-on-the-snapshot-location) of `metadata.json` that records the new snapshot, it drops the entries that are older than 28 days. It deletes a dropped snapshot's file 24 hours after the drop, so a reader that is still downloading the file can finish. About once an hour, the publishing instance also lists the dataset's snapshot files and deletes the files that no entry names and that are at least 24 hours old, such as the upload of a publish that failed. A publish that drops entries or deletes files logs a message such as:

```text
Snapshot cleanup of dataset 'orders' dropped 2 snapshots older than 28d and deleted 2 snapshot files.
```

Retention runs only when a snapshot is published, so the snapshots of a dataset that no longer publishes stay at the location.

A dropped snapshot is no longer listed by `GET /v1/datasets/{name}/acceleration/snapshots`, and `POST /v1/datasets/{name}/acceleration/snapshots/current` cannot make it current: the request returns `404 Not Found`. To roll back further than 28 days, keep a copy of the snapshot outside the location.

A bucket lifecycle rule on the snapshot location can still delete files that `metadata.json` lists. Spice treats a snapshot whose file is gone as a failed download, and [`bootstrap_on_failure_behavior`](#failure-behavior) applies: `fallback` tries the next older snapshot, `warn` continues with an empty acceleration, and `retry` keeps retrying. A [`refresh_mode: snapshot`](./refresh-modes/snapshot.md) reader that has already loaded a snapshot never continues with an empty acceleration: when a poll loads no newer snapshot, the reader keeps serving the one it loaded and reports `reason="snapshot_download_failed"`. When the file of an entry at least 24 hours old is gone, the publishing instance drops the entry and logs a warning that names the snapshot. The current and newest entries are never dropped this way, so a current or newest snapshot whose file is gone stays listed until a newer snapshot is published.

## Configure snapshot storage

Snapshots are stored in the `snapshots/` folder of [`runtime.state.location`](../../reference/spicepod/runtime#runtimestate), the object store that holds the Spicepod's shared runtime state, and use `runtime.state.params` (see [Store snapshots under `runtime.state`](#store-snapshots-under-runtimestate)). A dataset can store its snapshots elsewhere, with other params, by [setting its own snapshot location](#override-the-snapshot-location-per-dataset). The location can point to S3, Azure ADLS Gen2, Google Cloud Storage, or the local filesystem.

### Supported storage backends

| Backend              | URL scheme                | Environment variables                                                                                                       |
| -------------------- | ------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Amazon S3            | `s3://`                   | Standard AWS credentials (`AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, etc.)                                               |
| Azure ADLS Gen2      | `abfss://`, `abfs://`     | `AZURE_STORAGE_ACCOUNT_NAME`, `AZURE_STORAGE_ACCOUNT_KEY`, `AZURE_CLIENT_ID`/`AZURE_TENANT_ID`/`AZURE_FEDERATED_TOKEN_FILE` |
| Google Cloud Storage | `gs://`                   | `GOOGLE_APPLICATION_CREDENTIALS`, Workload Identity                                                                         |
| Local filesystem     | `file://`                 | N/A                                                                                                                         |

A snapshot location must be a URI with a scheme — a bare filesystem path such as `/nvme/snapshots` is not a valid URI, so it fails to parse and snapshots are disabled with an error logged. Use `file:///nvme/snapshots/` for a local folder.

When the location is an S3 bucket, its params accept these [S3 parameters](../../components/data-connectors/s3): `s3_region`, `s3_endpoint`, `s3_auth` (`iam_role` or `key`; default `iam_role`), `s3_key`, `s3_secret`, `s3_session_token`, `s3_queue_url` (an SQS queue that receives the location's S3 event notifications, so [`refresh_mode: snapshot` readers reload on publication](./refresh-modes/snapshot#reload-on-s3-event-notifications)), `client_timeout`, and `allow_http`. Spice ignores other keys and logs a warning for each. With `s3_auth: key`, both `s3_key` and `s3_secret` must be set; without them, Spice logs an error and does not use the snapshot location, rather than connecting with credentials from the environment. Azure locations also accept the Azure connector parameters under `params` for explicit credential overrides. GCS locations accept the [GCS data connector](../../components/data-connectors/gcs#authentication-parameters) parameter names, such as `gcs_service_account_key` and `gcs_skip_signature`, and validate them as a [`runtime.state` location](../../reference/spicepod/runtime#state-location-parameters) does. When no explicit credentials are supplied, Spice reads standard environment variables for each cloud provider. Values in `params` can reference [secrets](../../components/secret-stores) with `${secrets:<name>}` for S3, Azure, and GCS locations.

An invalid S3 parameter value, such as `s3_auth: public`, disables snapshots for the dataset. Spice logs an error that names the dataset, the location, and the parameter, and does not fall back to default parameters. Those defaults would drop every other configured parameter, including `s3_endpoint`, `s3_region`, and the credentials, so snapshots could be written to a different store or with a different identity than the one configured. When `s3_queue_url` is set, the dataset fails to register with the parameter error instead. Fix the parameter and restart Spice.

### Store snapshots under `runtime.state`

When the Spicepod sets [`runtime.state`](../../reference/spicepod/runtime#runtimestate), datasets that enable snapshots store them in the `snapshots/` folder of `runtime.state.location`:

```yaml
runtime:
  state:
    location: s3://my-bucket/spice/

datasets:
  - from: postgres:orders
    name: orders
    acceleration:
      enabled: true
      engine: cayenne
      mode: file
      snapshots: enabled
```

This fragment omits the PostgreSQL connection settings that the `orders` dataset needs; see the [PostgreSQL connector `params`](../../components/data-connectors/postgres/index.md#params). With them, this Spicepod publishes the `orders` snapshots under `s3://my-bucket/spice/snapshots/`, next to the other [runtime state folders](../../reference/spicepod/runtime#runtime-state-layout), in the same layout as any other snapshot location.

With `runtime.state` set, every dataset with `snapshots: enabled` and no snapshot location of its own publishes snapshots to `<runtime.state.location>/snapshots/` and bootstraps from them. Set `acceleration.snapshots: disabled` on a dataset that should not.

### Override the snapshot location per dataset

A dataset that needs another snapshot location, other params, or another failure behavior sets them in its own `acceleration` block:

```yaml
runtime:
  state:
    location: s3://my-bucket/spice/
    params:
      s3_region: us-east-1

datasets:
  - from: postgres:events
    name: events
    acceleration:
      enabled: true
      engine: cayenne
      mode: file
      snapshots: enabled
      snapshots_location: s3://archive-bucket/snapshots/
      snapshots_params:
        s3_region: eu-west-1
      snapshots_bootstrap_on_failure_behavior: fallback
```

| Field | Default |
| ----- | ------- |
| `snapshots_location` | The `snapshots/` folder of `runtime.state.location`. |
| `snapshots_params` | The params of the location the dataset uses: none for a `snapshots_location`, and `runtime.state.params` for the `runtime.state` folder. |
| `snapshots_bootstrap_on_failure_behavior` | `warn`. See [Failure behavior](#failure-behavior). |

`snapshots_params`, when set, are the only params the dataset's snapshots use. A dataset that sets `snapshots_location` without `snapshots_params` uses no params, so `runtime.state.params`, such as an `s3_endpoint` or credentials, never apply to a location they were not written for. When the dataset's location needs credentials or a region that the environment does not supply, set them in `snapshots_params`.

### Migrate from the top-level `snapshots` section

The top-level `snapshots` section is deprecated and will be removed in a future release. Spicepods that set it still load, and each of its settings applies to every dataset that does not set the matching `acceleration` field:

| Deprecated setting | Replacement |
| ------------------ | ----------- |
| `snapshots.location` | `runtime.state.location`, whose `snapshots/` folder holds the snapshots, or `acceleration.snapshots_location` on each dataset. |
| `snapshots.params` | `runtime.state.params`, or `acceleration.snapshots_params` on each dataset. |
| `snapshots.bootstrap_on_failure_behavior` | `acceleration.snapshots_bootstrap_on_failure_behavior` on each dataset. |
| `snapshots.enabled` | No replacement. `acceleration.snapshots` defaults to `disabled`, so leave it unset, or set it to `disabled`, on each dataset that should not use snapshots. |

When the section is set, `snapshots.params` apply to `snapshots.location`, and they replace `runtime.state.params` for snapshots stored under `runtime.state`. `snapshots.enabled: false` still turns snapshots off for every dataset.

At startup, a Spicepod with the section logs one warning that shows the configuration that keeps the existing snapshots where they are. For example, when `snapshots.location` is `s3://my-bucket/spice/snapshots/` and `runtime.state` is not set, the warning asks to delete the section and set `runtime.state.location: s3://my-bucket/spice/`. When the section's location is already the `snapshots/` folder of `runtime.state.location`, the warning asks to delete the section. In other cases, it asks to set `acceleration.snapshots_location` to the section's location on each dataset that enables snapshots. The warning names the keys of `snapshots.params` to move, never their values. A cluster executor does not log it, because the scheduler that shares its Spicepod does.

### Conditional writes on the snapshot location

Each location holds one `metadata.json` document that records the snapshots of every dataset publishing there, from every Spice instance. Spice changes this document only with conditional writes. It creates the document only if it does not exist yet (`If-None-Match: *`), and updates it only if it still has the version Spice read (`If-Match` on its `ETag`). Google Cloud Storage expresses both conditions with the object generation (`x-goog-if-generation-match`). When another writer changes the document first, the store refuses the write, and Spice reads the document again and reapplies its change. Concurrent publishers therefore do not overwrite each other's entries.

The location's store must enforce both conditions. Amazon S3, Azure ADLS Gen2, Google Cloud Storage, and a local `file://` directory do. An S3-compatible store must honor `If-None-Match` and `If-Match` on `PUT`; Spice checks this before it publishes, as described below.

Before each Spice instance creates a dataset's first snapshot, it probes the store by creating, updating, and deleting one `.spice-conditional-write-probe-<id>` object under the location, in at most five requests. When the store rejects conditional writes, or accepts a write whose condition does not hold, Spice uploads no snapshot and does not write `metadata.json`. The snapshot fails with an error that names the dataset, the location, and the reason. Spice keeps this result and does not probe the store again, so restart Spice after moving the snapshot location to a store that enforces conditional writes.

When the probe cannot reach a result, for example after a transient error or because the credentials cannot write the probe object, the snapshot is not published and the next attempt probes again. The error asks for permission to create, update, and delete `.spice-conditional-write-probe-*` objects under the location. Every instance that publishes snapshots probes with its own credentials, and each needs permission to create and update these objects. Permission to delete them is needed only for cleanup: a failed delete does not change the probe result and leaves one small probe object behind.

Spice does not fall back to an unconditional overwrite of `metadata.json`. If the store returns no `ETag` or version for the document, the publish fails after its snapshot file is uploaded, and the file is not recorded.

When other writers keep changing `metadata.json`, Spice makes up to 10 attempts to update it, waiting a randomized interval before each retry. The first wait is 12 to 25 ms, and the upper bound doubles with each retry up to 2 seconds. If every attempt loses to another writer, the snapshot file stays uploaded but is not recorded, and the error names the dataset; the dataset's next snapshot tries again. An update that reached the store but whose response was lost is recognized on the next read and recorded once.

`POST /v1/datasets/{name}/acceleration/snapshots/current` probes the store on every request before it changes the current snapshot. When the store fails the probe, or the probe cannot reach a result, the request returns `500 Internal Server Error` with the reason and `metadata.json` is not changed. Selecting the snapshot that is already current leaves `metadata.json` unwritten. The probe still runs first, so the request still creates, updates, and tries to delete a probe object.

Restoring a snapshot at startup, and reloading one with [`refresh_mode: snapshot`](./refresh-modes/snapshot) or [`file_format: snapshot`](#serve-a-dataset-from-published-snapshots), only reads `metadata.json` and does not probe the store.

### Several instances creating one dataset's snapshots

When more than one Spice instance creates snapshots of the same dataset at the same location, only one of them uploads. The instances race for a lease object, `leases/<dataset>.json` under the location, with the same conditional writes as `metadata.json`. The holder renews the lease each time it is about to create a snapshot. The other instances skip their uploads and log a message such as:

```text
Dataset 'orders' is not creating snapshots while instance 'spice-1' holds its snapshot writer lease; this instance takes over if that lease goes 2m without renewal. See: https://spiceai.org/docs/features/data-acceleration/snapshots
```

A lease lasts twice the dataset's snapshot interval, kept between 30 seconds and 24 hours. The interval is `snapshots_trigger_threshold` with `snapshots_trigger: time_interval` and `refresh_check_interval` with `refresh_complete`, and otherwise 10 minutes. Another instance takes over a lease that has gone unrenewed that long, as measured on its own clock, so clock skew between instances does not expire a live lease. A holder whose snapshot fails releases the lease at once. A holder that loses the lease during an upload does not publish that snapshot over a newer one from the instance that took over.

A holder that shuts down gracefully releases its leases when shutdown starts, so a replacement instance takes over each dataset's snapshots at its next snapshot instead of waiting for the lease to lapse. This keeps readers current during a rolling update that replaces instances with new identities. The release is bounded by [`runtime.shutdown_timeout`](../../reference/spicepod/runtime.md#runtimeshutdown_timeout), and a snapshot already in flight does not take a released lease back. The holder logs:

```text
Released the snapshot writer lease of dataset 'orders', so another instance can take over its snapshots
```

A lease that cannot be released before the timeout lapses on its own.

Each instance is identified by its [instance identity](../../reference/spicepod/runtime#instance-identity): the `SPICE_INSTANCE_ID` environment variable, else `HOSTNAME`, else `COMPUTERNAME`, else the host name. The identity is stable across restarts, so an instance restarted after a crash resumes the lease it held. Give each replica a distinct identity: two processes with the same identity both upload, and a process that finds its lease renewed by the other logs an error naming the identity and the snapshot location:

```text
Another running instance uses SPICE_INSTANCE_ID 'spice-1' at state location 's3://my-bucket/snapshots/'. Give each instance its own SPICE_INSTANCE_ID (for example the pod name).
```

### Snapshot location and the Cayenne data tier

Keep the snapshot location on standard object storage: Amazon S3 (`s3://`), Google Cloud Storage (`gs://`), or Azure ADLS Gen2 (`abfss://`, `abfs://`). A local `file://` folder is valid on a single machine. Standard cloud storage is what bucket and object replication, and readers in another region, use.

The snapshot location is independent of Cayenne's S3 Express One Zone data tier. `cayenne_file_path` and the `cayenne_s3_*` parameters (`cayenne_s3_region`, `cayenne_s3_zone_ids`, `cayenne_s3_auth`, and the related keys) store Cayenne Vortex files on an Express One Zone directory bucket. That bucket is single-zone storage for the accelerator's data files. It does not substitute for the snapshot bucket, and it does not provide the replication or multi-region reads a standard snapshot location does. See [S3 Express One Zone storage](../../components/data-accelerators/cayenne#aws-s3-express-one-zone-storage).

The Cayenne [cold tier](../../components/data-accelerators/cayenne#cold-object-store-tier) uses a general-purpose S3 or S3-compatible bucket, set by `cayenne_datalake_location`, not GCS or ADLS. That prefix is the cold data tier, separate from the snapshot location.

### Failure behavior

`acceleration.snapshots_bootstrap_on_failure_behavior` controls what Spice does when it cannot load a dataset's most recent snapshot.

- `retry` – keep retrying the newest snapshot until it succeeds.
- `fallback` – try older snapshot files until one loads successfully.
- `warn` – log a warning and continue with an empty acceleration. (Default.)

Once a [`refresh_mode: snapshot`](./refresh-modes/snapshot.md) reader has loaded a snapshot, a later poll that cannot load a newer one keeps serving the loaded snapshot under every setting, increments `dataset_acceleration_refresh_errors` with `reason="snapshot_download_failed"`, and tries again at the next poll.

## Enable snapshots per dataset

Each dataset opts into snapshotting through the `acceleration.snapshots` field. Four modes are available:

- `enabled` – download snapshots on startup and write a new snapshot after each refresh.
- `bootstrap_only` – only download snapshots; never write new ones.
- `create_only` – write new snapshots after refreshes, but never download them on startup.
- `disabled` – disable snapshot usage for this dataset. (Default.)

Complete configuration:

```yaml
acceleration:
  snapshots: enabled | disabled # default: disabled
  snapshots_trigger: <trigger_mode> # see trigger modes below
  snapshots_trigger_threshold: <value> # threshold for time_interval or stream_batches
  snapshots_location: <uri> # default: the snapshots/ folder of runtime.state.location
  snapshots_params: <params> # default: the params of that location
  snapshots_bootstrap_on_failure_behavior: warn | retry | fallback # default: warn
```

### Snapshot triggers

The `snapshots_trigger` setting controls when Spice creates new snapshots. The available triggers depend on the dataset's refresh mode.

#### Batch-based datasets

Datasets using `refresh_mode: full`, or `refresh_mode: append` with a `time_column`, support the following triggers:

| Trigger            | Description                                                     |
| ------------------ | --------------------------------------------------------------- |
| `refresh_complete` | Create a snapshot after each data refresh completes. (Default.) |
| `time_interval`    | Create snapshots at a fixed time interval.                      |

Example with default trigger:

```yaml
datasets:
  - from: s3://some_bucket/some_table/
    name: some_table
    acceleration:
      enabled: true
      engine: cayenne
      mode: file
      snapshots: enabled
      # snapshots_trigger defaults to refresh_complete
      params:
        cayenne_file_path: /nvme/
```

Example with time-based trigger:

```yaml
datasets:
  - from: s3://some_bucket/some_table/
    name: some_table
    acceleration:
      enabled: true
      engine: cayenne
      mode: file
      snapshots: enabled
      snapshots_trigger: time_interval
      snapshots_trigger_threshold: 30m
      params:
        cayenne_file_path: /nvme/
```

#### Caching datasets

Datasets using `refresh_mode: caching` support a single trigger:

| Trigger         | Description                                                                           |
| --------------- | ------------------------------------------------------------------------------------- |
| `time_interval` | Create snapshots at a fixed time interval. (Default, and the only supported trigger.) |

The interval is set with `snapshots_trigger_threshold` and defaults to `10m`. Setting `snapshots_trigger` to `refresh_complete` or `stream_batches` on a caching dataset is a configuration error.

#### Stream-based datasets

Datasets using `refresh_mode: changes`, or `refresh_mode: append` without a `time_column`, support the following triggers:

| Trigger          | Description                                                          |
| ---------------- | -------------------------------------------------------------------- |
| `time_interval`  | Create snapshots at a fixed time interval. (Default: 10m.)           |
| `stream_batches` | Create a snapshot after a specified number of batches are processed. |

Example with time-based trigger (default):

```yaml
datasets:
  - from: debezium:cdc_source
    name: cdc_table
    acceleration:
      enabled: true
      engine: cayenne
      mode: file
      refresh_mode: changes
      snapshots: enabled
      # snapshots_trigger defaults to time_interval
      # snapshots_trigger_threshold defaults to 10m
      params:
        cayenne_file_path: /nvme/
```

Example with batch-based trigger:

```yaml
datasets:
  - from: debezium:cdc_source
    name: cdc_table
    acceleration:
      enabled: true
      engine: cayenne
      mode: file
      refresh_mode: changes
      snapshots: enabled
      snapshots_trigger: stream_batches
      snapshots_trigger_threshold: 300
      params:
        cayenne_file_path: /nvme/
```

### Snapshot compaction and expiry reset

`snapshots_compaction` and `snapshots_reset_expiry_on_load` are accepted and have no effect on any acceleration engine. Remove both settings from the Spicepod. A dataset that enables either one logs a warning:

```text
Snapshot compaction enabled but engine does not support it
Resetting expiry on load is not supported by the `cayenne` acceleration engine. Ignoring snapshots_reset_expiry_on_load.
```

## Complete example

```yaml
runtime:
  state:
    location: s3://some_bucket/some_folder/
    params:
      s3_region: us-east-1

datasets:
  # Batch dataset with refresh-triggered snapshots
  - from: s3://some_bucket/batch_table/
    name: batch_table
    params:
      file_format: parquet
      s3_auth: iam_role
    acceleration:
      enabled: true
      engine: cayenne
      mode: file
      snapshots: enabled
      snapshots_trigger: refresh_complete
      params:
        cayenne_file_path: /nvme/

  # Stream dataset with time-interval snapshots
  - from: debezium:cdc_source
    name: stream_table
    acceleration:
      enabled: true
      engine: cayenne
      mode: file
      refresh_mode: changes
      snapshots: enabled
      snapshots_trigger: time_interval
      snapshots_trigger_threshold: 5m
      params:
        cayenne_file_path: /nvme/
```

:::info Readiness with append refreshes
An append-mode acceleration that defines a `time_column` and meets the conditions in [Serving an Existing Acceleration While the Source Is Unavailable](./data-refresh#serving-an-existing-acceleration-while-the-source-is-unavailable) is served as soon as it is restored from a snapshot, including while the source is unavailable, and the first append refresh then catches up from the newest `time_column` value in the acceleration. See [Fast Cold Starts](./data-refresh#fast-cold-starts-with-snapshots) for additional context.
:::

## Serve a dataset from published snapshots

A Spice instance can serve the snapshots another instance publishes without any connection to the original source. Set `from` to the S3 prefix that holds the snapshots' `metadata.json` and set `file_format: snapshot`:

```yaml
datasets:
  - from: s3://some_bucket/some_folder/ # The prefix that holds metadata.json
    name: some_table # Selects the some_table entry in metadata.json
    params:
      file_format: snapshot
      s3_region: us-east-1
      s3_auth: iam_role
```

The dataset name selects the entry in `metadata.json`, so it must match the name of the dataset that publishes the snapshots. Spice reads `metadata.json`, detects the engine that created the dataset's current snapshot, restores that snapshot into the same engine, and serves queries from it. It then checks for newer snapshots and swaps each one in, as the [`snapshot` refresh mode](./refresh-modes/snapshot) does.

Snapshots created with a removed engine, such as `duckdb`, `sqlite`, or `turso`, cannot be restored. The dataset fails to load with an error that names the snapshot location and the engine:

```text
Failed to load dataset 'orders' from its snapshots, so it cannot be queried: the snapshots at 's3://my-bucket/snapshots/' were created with the 'turso' engine, and the acceleration engine `turso` is no longer supported as of v2.5 and cannot be used. Set `acceleration.engine: cayenne`, or remove `engine` to use the default, which is `cayenne`, then delete the old engine's acceleration files and snapshots. See: https://spiceai.org/docs/components/data-accelerators/cayenne/migration
```

Move the publishing dataset to Cayenne, as [Migrating to Spice Cayenne](../../components/data-accelerators/cayenne/migration.md) describes, so it publishes Cayenne snapshots that the reader can load.

A snapshot dataset needs no `acceleration` block, no `refresh_mode`, no `acceleration.snapshots` setting, and no top-level `snapshots` section. The snapshot location comes from the dataset's own `from` and `s3_*` params, not from `runtime.state`. To read snapshots that a writer [stores under `runtime.state`](#store-snapshots-under-runtimestate), set `from` to that location's `snapshots/` folder, such as `s3://my-bucket/spice/snapshots/`. An optional `acceleration` block can set `refresh_check_interval` (default `1m`) and engine params.

### Loading and readiness

The dataset reports Ready only after the current process has restored a snapshot. A local copy left from an earlier run is never served as current. Until the first snapshot is published, the dataset reports an error status and Spice logs a warning such as `Dataset 'some_table' has no snapshot to load yet, so it cannot be queried until one is published`. Spice keeps checking, with a backoff capped at `refresh_check_interval`. A query that reaches the dataset before a snapshot loads returns an error, not an empty result.

Spice keeps the local copy under `.spice/data/`. Cayenne keeps its own layout: a data directory per dataset and one shared catalog, both under `.spice/data/` by default. Each parameter moves its own part. `cayenne_file_path` moves the data directory, and when it is a local path the catalog follows it to `{cayenne_file_path}/metadata`. `cayenne_metadata_dir` moves the catalog alone, and the data directory keeps its default. Setting both lets a reader keep its copy on a chosen volume, in the same layout as the writer:

```yaml
datasets:
  - from: s3://some_bucket/some_folder/
    name: some_table
    params:
      file_format: snapshot
      s3_region: us-east-1
      s3_auth: iam_role
    acceleration:
      params:
        cayenne_file_path: /data/some_table/
        cayenne_metadata_dir: /data/metadata/
```

Snapshot datasets follow the same [metastore location](../../components/data-accelerators/cayenne/index.md#metastore-location) rule as other Cayenne datasets: every Cayenne dataset, including a snapshot dataset that sets `cayenne_file_path` or `cayenne_metadata_dir`, must resolve to the same metastore directory, or the Spicepod is rejected at startup. Set the same `cayenne_metadata_dir` on every Cayenne dataset.

### Disk use of a Cayenne copy

Each reload extracts the new snapshot into the Cayenne data directory beside the snapshot directories already there. Once the new snapshot is serving, Spice marks the directories it no longer references for deletion and deletes each one after a short grace period, once no query still reads it. A query that started before a reload keeps the directories it reads until it finishes, so long-running queries that span several reloads can keep several replaced copies on disk until they complete. A directory still in use when the background cleanup gives up is deleted on a later reload. When a restart restores the first snapshot, Spice applies the same cleanup to the unreferenced directories an earlier run left behind. Partitioned Cayenne tables, and Cayenne copies whose `cayenne_file_path` is an object-store (`s3://`) path, are not reclaimed this way. The [`cayenne_data_dir_snapshot_dirs`](../../components/data-accelerators/cayenne/deployment.md#storage-footprint-metrics) metric reports the number of snapshot directories on disk.

### Configuration constraints

The dataset is read-only. Spice rejects a configuration that contradicts reading snapshots, with an error that names the setting to remove:

- `from` must be an `s3://` location. Other connectors are not supported.
- `params` accepts only `file_format`, `s3_region`, `s3_endpoint`, `s3_auth`, `s3_key`, `s3_secret`, `s3_session_token`, `client_timeout`, and `allow_http`. `s3_auth` must be `iam_role` or `key`.
- `access` must be `read` (the default).
- `embeddings`, `vectors`, and `full_text_search` are not supported. Configure them on the dataset that publishes the snapshots.
- In the `acceleration` block, Spice rejects `enabled: false`, any `refresh_mode` other than `snapshot`, `mode: file_create` or `mode: file_update`, `snapshots: enabled` or `snapshots: create_only`, `refresh_sql`, the `retention_*` settings, `on_zero_results: use_source`, and an `engine` other than the one that created the snapshots.
- Engine path params (`duckdb_file`, `duckdb_data_dir`, `sqlite_file`, and `cayenne_s3_zone_ids`) are rejected, because Spice chooses where the local copy lives. `cayenne_file_path` and `cayenne_metadata_dir` are accepted when the snapshots were created by Cayenne, and rejected by name when another engine created them.

### HTTP API behavior

`GET /v1/datasets/{name}/acceleration/snapshots` lists the snapshots at the dataset's own location. `POST /v1/datasets/{name}/acceleration/snapshots/current` returns `400 Bad Request`, because a reader never changes the metadata it reads; set the current snapshot on the instance that publishes the snapshots. `POST /v1/datasets/{name}/acceleration/refresh` checks for a newer snapshot.

## Best practices

- **Budget storage for a full file on every write.** Each snapshot is a complete copy of the accelerated dataset. See [What each snapshot contains](#what-each-snapshot-contains) and [Snapshot location and the Cayenne data tier](#snapshot-location-and-the-cayenne-data-tier).
- **Treat the snapshot interval as a freshness gap.** A reader that bootstraps from object storage serves the last successful snapshot until its own next refresh. `refresh_complete` is as fresh as the writer's last refresh; `time_interval` can be older still. Size the trigger against the freshness the readers are allowed to serve, and keep a durable volume when that gap is too wide. See [Read/Write Separation](../../deployment/read-write-separation).
- **Pair with ephemeral storage:** Deployments commonly place the acceleration file on fast ephemeral disks (such as NVMe instance storage) while relying on snapshots for persistence across restarts. Local NVMe is the recommended medium for accelerations — see [Storage](../../reference/performance-tuning#storage) for the tiers, the instance-store lifetime, and the capacity figures.
- **Tune trigger thresholds for stream datasets:** For high-throughput streaming datasets, balance snapshot frequency against I/O overhead by adjusting `snapshots_trigger_threshold`.
- **Let Spice expire snapshots:** Spice keeps [28 days of snapshots](#snapshot-retention) and deletes older files itself. An expiration rule for current objects on the snapshot location is not needed. When one is required, set its expiration longer than 28 days. Such a rule can still delete the file of a current or newest snapshot older than its expiration. On a bucket with versioning enabled, a Spice delete leaves a noncurrent version, so add a noncurrent-version expiration rule to reclaim that storage. A replication destination keeps deleted files unless the replication carries deletes or the destination has its own lifecycle rule.
- **One writer per dataset.** One instance holds a dataset's snapshot writer lease. Other instances of that dataset set `snapshots: bootstrap_only`, or read with [`refresh_mode: snapshot`](./refresh-modes/snapshot.md), and need only read access to the snapshot objects. The writer reads `metadata.json` and its lease object, lists the dataset's snapshot files, creates and updates objects, and deletes the files [retention](#snapshot-retention) drops. A role that can only create and update cannot finish that read-modify-write, and without list and delete the expired files stay.
- **Monitor bootstraps:** Track warning logs emitted when Spice falls back to an empty acceleration so operators can respond quickly if snapshot loading fails.
- **Search indexes are not all inside the accelerator file.** A built-in full-text index is not: the default in-memory Tantivy index is rebuilt on every start, and `index_store: file` writes a separate directory (`.spice/data/fts/...` unless `index_directory` is set) that acceleration snapshots do not upload. When that directory is missing at startup, as after a snapshot bootstrap, Spice rebuilds the index from the restored acceleration before the dataset can be queried (see [Index Storage](../search/full-text#index-storage)). To avoid that rebuild, keep the directory on the same durable volume as the acceleration file, or build the index once on a central tier and serve sidecars from the [search results cache](../caching). See [Where indexes are built](../search#where-indexes-are-built).

For the full reference, see [`snapshots` in the Spicepod specification](../../reference/spicepod#snapshots) and [`acceleration.snapshots`](../../reference/spicepod/datasets#accelerationsnapshots).

For the production deployment pattern that uses snapshots to separate ingest from read workloads, see [Read/Write Separation](../../deployment/read-write-separation).

:::warning[Limitations]

- Only datasets are supported for snapshots. Views are not supported.
- **Cayenne with a cold tier** (`cayenne_datalake_location` set) neither creates nor bootstraps from snapshots. The dataset loads from its source, with a warning naming the dataset. See [Cold Object-Store Tier](../../components/data-accelerators/cayenne/index.md#requirements-and-v1-constraints).

:::

## Cookbook

- A cookbook recipe to configure snapshots for file-mode accelerations so datasets avoid cold starts and recover quickly after restarts. [Accelerated Snapshots](https://github.com/spiceai/cookbook/tree/trunk/acceleration/snapshots#readme)
