---
title: 'Debezium Push Ingest Deployment Guide'
sidebar_label: 'Push Ingest Deployment Guide'
description: 'Operating guide for Debezium push ingest in production: topology, Debezium Server settings, API keys, outages, sizing, monitoring, and troubleshooting.'
sidebar_position: 8
pagination_prev: null
pagination_next: null
tags:
  - deployment
  - debezium
  - observability
---

For a source that Spice reads natively, such as PostgreSQL or MySQL, use its [native CDC](./index.md) instead: it needs none of the steps below.

This guide covers running [Debezium Push Ingest](./debezium-ingest.md) in production with [Debezium Server](https://debezium.io/documentation/reference/stable/operations/debezium-server.html): how many servers to run, the settings that keep it from stopping, authentication, what happens in an outage, and what to monitor.

## Topology

The HTTP sink of Debezium Server posts every event to one URL, and each URL names one Spice dataset. Run one Debezium Server for each table, with `debezium.source.table.include.list` set to that table.

A pushed change is applied only by the Spice instance that receives it. When several instances each keep their own copy of the rows:

- Run a separate Debezium Server for each instance, with its own offsets and, for PostgreSQL, its own replication slot.
- Post to each instance's own address. Behind a load balancer, each instance receives only some of the changes, and their answers differ without an error.

Use `mode: file` for the acceleration, on storage that survives a restart. Debezium does not send its snapshot again once its offsets are stored, so rows lost with `mode: memory` do not come back until you [reset the dataset](#resetting-a-dataset).

## Debezium Server Settings

```properties
debezium.sink.type=http
debezium.sink.http.url=http://spice-0.internal:8090/v1/datasets/orders/cdc
debezium.format.value=json
debezium.format.value.schemas.enable=false

debezium.source.table.include.list=public.orders
debezium.source.offset.storage.file.filename=/var/lib/debezium/offsets.dat
debezium.source.offset.flush.interval.ms=0

# Send TRUNCATE, which Debezium skips by default
debezium.source.skipped.operations=none

# MySQL, SQL Server, Oracle and Db2
debezium.source.include.schema.changes=false
debezium.source.schema.history.internal=io.debezium.storage.file.history.FileSchemaHistory
debezium.source.schema.history.internal.file.filename=/var/lib/debezium/schema-history.dat
```

With `debezium.source.skipped.operations` unset, Debezium does not send a `TRUNCATE`, and the rows it removed at the source stay in Spice.

### Events Without a Row

The sink also posts events that describe no row, and Spice refuses them with `400 Bad Request`. After five refusals of one event, Debezium Server stops. Turn these events off:

| Event | Setting |
| ----- | ------- |
| Schema changes of MySQL, SQL Server, Oracle, and Db2 | `debezium.source.include.schema.changes=false`. The default is `true`. |
| Heartbeats | Leave `debezium.source.heartbeat.interval.ms` at `0`, the default. For PostgreSQL, see the warning below. |
| Transaction metadata | Leave `debezium.source.provide.transaction.metadata` at `false`, the default. |
| Messages from PostgreSQL's `pg_logical_emit_message` | `debezium.source.message.prefix.exclude.list=.*`. By default, every message is sent. As JSON, Spice skips a message that is in a request with row changes, and refuses a request that has only messages. Never send one as Avro: the dataset then refuses every later push with `404 Not Found` until Spice restarts. |

:::warning[PostgreSQL can run out of disk space while the table is idle]

Without heartbeats, Debezium moves its replication slot forward only when the captured table changes. While other tables are written and the captured one is not, the slot keeps their WAL on the primary, even though Debezium Server is running. Watch the size of the WAL each slot retains, and set `max_slot_wal_keep_size`, or write to the captured table on a schedule. A slot that passes `max_slot_wal_keep_size` is lost, and Debezium needs a new snapshot. The [PostgreSQL connector](./postgres-replication.md) does not need Debezium.

:::

### Versions

- **Avoid Debezium Server 3.2 and 3.3.** Their HTTP sink sends the headers of earlier events again with each event, so requests grow until the server refuses them with `431 Request Header Fields Too Large` and capture stops.
- **Up to 3.4, a failed connection stops Debezium Server at once.** From 3.5, a failed connection is retried as a refused event is.

### Format

The HTTP sink sends each event as text, so use `debezium.format.value=json`. To push Avro, post it from a program of your own that uses the Debezium Embedded Engine.

## Authentication & Secrets

Configure [`runtime.auth`](../../api/auth/index.md) with a read-write key before you push from another host. Without it, a Spice instance that listens on an address other than loopback answers every push with `403 Forbidden`. With it:

| Request | Answer |
| ------- | ------ |
| No key, or an unknown key | `401 Unauthorized` |
| A read-only key | `403 Forbidden` |
| A read-write key in `X-API-Key: <key>` or `Authorization: Bearer <key>` | The push is applied |

Debezium Server has no setting that sends a fixed API key. Run a proxy beside it that adds the header, and point `debezium.sink.http.url` at the proxy. Give the proxy a request size limit and a read timeout above those in [Sizing](#sizing).

Keep the key in a [secret store](../../components/secret-stores/index.md) on the Spice side, and in your orchestrator's secrets on the proxy's side. Post to Spice over TLS when the two run on different hosts.

## Outages and Restarts

Spice answers `200 OK` after the change is stored in the acceleration, and Debezium records its position after that answer. A change that was not answered is sent again.

| Event | What happens |
| ----- | ------------ |
| Spice stops, even abruptly | Answered changes are kept with `mode: file`. Debezium Server retries, then stops. |
| Spice starts | A push gets `404 Not Found` until the dataset has loaded. |
| Debezium Server restarts | It resumes from its stored offsets and can send some changes again. Spice applies each repeated change to the row with the same key, so no row is duplicated, and rows are current again once Debezium has caught up. |

Debezium Server tries a refused event five times, a second apart, then exits. Allow for this:

- Run it under a supervisor that restarts it, such as a Kubernetes `Deployment` or `systemd` with `Restart=always`.
- Keep `offsets.dat` and `schema-history.dat` on a persistent volume. For MySQL, SQL Server, Oracle, and Db2, Debezium does not start when it has offsets but no schema history. Without the offsets, Debezium takes a new snapshot at each start, and a row deleted at the source in the meantime stays in Spice.
- Raise `debezium.sink.http.retries` and `debezium.sink.http.retry.interval.ms` to cover a Spice restart, for example `60` and `2000`.
- Start Debezium Server after `/v1/ready` returns `200`.
- Alert when pushes keep getting `404 Not Found` while `/v1/ready` returns `200`. The dataset has stopped taking changes, and only a restart of Spice resumes it. See [Limitations](./debezium-ingest.md#limitations).
- Watch the source's log. While Debezium Server is stopped, a PostgreSQL replication slot keeps WAL on the primary, and MySQL can purge binlog files that Debezium has not read yet.

### Resetting a Dataset

To load one dataset again from the source:

1. Stop the Debezium Server that posts to it.
2. Clear the dataset by pushing a truncate event. The event must get `200 OK`:

   ```bash
   curl -X POST http://spice-0.internal:8090/v1/datasets/orders/cdc \
     -H "Content-Type: application/json" -H "X-API-Key: $SPICE_WRITER_KEY" \
     -d '{"op": "t", "source": {}}'
   ```

3. Delete that Debezium Server's offsets and schema history. For PostgreSQL, drop its replication slot too.
4. Start Debezium Server. It takes a new snapshot.

Queries return no rows, then part of them, until the snapshot is complete. Do not delete acceleration files to reset a dataset: datasets share a catalog there, so this can remove or damage the others.

## Sizing

- **Requests.** Debezium Server waits for the answer to each request before it sends the next, so the time of one request limits the rate. Keep it close to Spice on the network.
- **Batches.** Spice accepts a JSON array of events in one request and applies them in order. Debezium Server versions with `debezium.sink.http.batch.enabled` can send one; the default is off.
- **Body size.** A request body can be at most 128 MiB. In v2.5 and earlier the limit is 2 MB.
- **Freshness.** A row is stored when Spice answers, and queries return it about a second later.
- **Timeout.** Spice answers `504 Gateway Timeout` after 60 seconds. The change may still be applied, and sending it again is safe. Keep `debezium.sink.http.timeout.ms` above `60000`, its default.

## Observability

| What to watch | Where | Investigate when |
| ------------- | ----- | ---------------- |
| Debezium Server is running | Your supervisor's restart count | It restarts repeatedly: read its log for the answer from Spice. |
| `Failed to publish event` | Debezium Server's log | Always. The line carries Spice's error message. |
| `dataset_load_state` | [Spice metrics](../observability/index.md) | It is not `Ready`. |
| `dataset_acceleration_size_bytes` | Spice metrics | It approaches the size of the volume. |
| Rows behind the source | `SELECT max(updated_at) FROM orders`, compared with the source | The gap grows. A dataset stays `Ready` when Debezium stops sending, so its state does not show this. |

## Troubleshooting

| Message or symptom | Cause | Fix |
| ------------------ | ----- | --- |
| ``Failed to parse Debezium JSON: missing field `op` `` | A schema change, heartbeat, or transaction event. | Turn it off. See [Events Without a Row](#events-without-a-row). |
| `Empty CDC ingest body` | The request has no row change. Usually a PostgreSQL message event. | Exclude message events. See [Events Without a Row](#events-without-a-row). |
| `No CDC ingest listener is registered for dataset` | The dataset is still loading, failed to load, or has another name. | Check `/v1/datasets?status=true` and Spice's log. |
| `CDC change was dropped before apply commit`, then `404 Not Found` for every push | An event without its primary key, or an Avro message event, stopped the dataset. Spice's log names the cause. | Restart Spice, and correct the event or the dataset's `primary_key` before you push again. See [Limitations](./debezium-ingest.md#limitations). |
| `Avro CDC ingest requires a schema` | The request was sent as Avro without a schema. | Send JSON, or see [Avro body](./debezium-ingest.md#avro-body). |
| `column '…' is declared …, but a change event carries …` | A value does not have the JSON type its column is read from. | Declare the column as the message says. See [Column types and JSON values](./debezium-ingest.md#column-types-and-json-values). |
| `401 Unauthorized`, `403 Forbidden` | No key, a read-only key, or `runtime.auth` is not configured. | See [Authentication & Secrets](#authentication--secrets). |
| `413 Payload Too Large` | The request is over the size limit. | See [Sizing](#sizing). |
| `431 Request Header Fields Too Large` | Debezium Server 3.2 or 3.3. | Use another version. See [Versions](#versions). |
| A `utf8` column holds `__debezium_unavailable_value` | The PostgreSQL table does not have `REPLICA IDENTITY FULL`. | Set it, then update the affected rows in PostgreSQL. See [Limitations](./debezium-ingest.md#limitations). |
| Rows deleted at the source remain | Debezium took a new snapshot after losing its offsets, or skipped a `TRUNCATE`. | [Reset the dataset](#resetting-a-dataset). |

For other limits, see [Limitations](./debezium-ingest.md#limitations).
