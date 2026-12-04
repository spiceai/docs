---
title: 'MySQL Binlog Replication (Native CDC)'
sidebar_label: 'MySQL Binlog Replication'
description: 'Stream INSERT, UPDATE, and DELETE events from MySQL directly into a Spice-accelerated dataset using native binary log (binlog) replication.'
sidebar_position: 3
pagination_prev: null
pagination_next: null
---

Stream every `INSERT`, `UPDATE`, and `DELETE` from a MySQL table directly into a Spice-accelerated dataset by subscribing to the source's binary log (binlog) — the MySQL analog of [PostgreSQL Logical Replication](./postgres-replication.md).

This is the recommended way to keep a Spice accelerator ([Cayenne](../../components/data-accelerators/cayenne)) continuously in sync with a MySQL source. No Kafka, no Debezium, no external CDC infrastructure — one `spicepod.yml` entry gives you a locally materialized, continuously updated copy of a MySQL table.

## How it works

```text
┌────────────┐   binlog (ROW events)   ┌──────────────────────────────┐
│   MySQL    │ ──────────────────────► │            spiced            │
│  (source)  │                         │  decode → ChangeBatch →      │
│            │                         │  accelerator upsert/delete   │
└────────────┘                         └──────────────────────────────┘
       ▲                                        │
       └── resume position persisted in the ────┘
           accelerator (spice_sys_mysql_binlog)
```

On first start the connector:

1. **Validates and discovers.** Spice validates the source server settings (see [Prerequisites](#prerequisites)) and reads the table's column layout from `information_schema` (binlog row events are positional — they carry no column names).
2. **Captures the head position.** The current binlog file and offset is captured _before_ the snapshot, so changes racing the snapshot are delivered at least once and converge via the primary-key upsert.
3. **Snapshots.** The table's existing rows stream in over a `START TRANSACTION WITH CONSISTENT SNAPSHOT` read, in batches of `mysql_replication_bootstrap_batch_size`. A truncate barrier is applied first so a re-bootstrap over a persistent accelerator starts clean.
4. **Persists the position.** Once the snapshot is durably applied, the captured head position is written to the accelerator's `spice_sys_mysql_binlog` sidecar table. This is Spice's replacement for a Postgres replication slot — MySQL keeps no per-replica cursor server-side.
5. **Streams.** Spice attaches as a replica (`COM_BINLOG_DUMP`) and turns committed transactions into insert/update/delete/truncate changes. The committed position checkpoints to the sidecar every `mysql_replication_checkpoint_interval`.

On subsequent restarts, if a persisted position exists, the connector resumes from it directly — no snapshot — and marks the dataset ready immediately. Because the position lives inside the accelerator itself, data and cursor share one lifecycle: a non-persistent accelerator (`mode: memory`) boots with no position and naturally re-snapshots — no special configuration needed.

Delivery is **at-least-once**: a crash between applying a change and checkpointing its position replays up to one checkpoint interval of history, which the primary-key upsert absorbs idempotently. This is the same contract as the [PostgreSQL connector's](./postgres-replication.md) snapshot/WAL boundary.

## Minimal configuration

```yaml
datasets:
  - from: mysql:mydb.orders
    name: orders
    params:
      mysql_host: db.internal
      mysql_tcp_port: '3306'
      mysql_user: replicator
      mysql_pass: ${secrets:mysql_pass}
      mysql_db: mydb
    acceleration:
      enabled: true
      engine: cayenne
      mode: file
      refresh_mode: changes
      primary_key: id
```

`primary_key` is **required**: UPDATE events apply as upserts keyed on the primary key and DELETE events are routed by it. `cayenne` keeps one row per primary key. The connector fails fast at startup with an actionable message if a required setting is missing.

The `cayenne` engine applies updates as upserts and persists the binlog resume position in its `spice_sys_mysql_binlog` sidecar when file-backed.

## Prerequisites

The following source server settings are required. Spice validates them at startup and fails fast with an actionable message if any is wrong.

| Setting                      | Required value                       | Notes                                                                        |
| ---------------------------- | ------------------------------------ | ---------------------------------------------------------------------------- |
| `log_bin`                    | `ON`                                 | Default on MySQL 8.0+.                                                        |
| `binlog_format`              | `ROW`                                | Default on MySQL 8.0+. Validated at startup.                                 |
| `binlog_row_image`           | `FULL`                               | Default. Validated at startup; `MINIMAL` images are rejected.               |
| `binlog_row_value_options`   | `''` (empty)                         | Validated at startup; partial JSON row images cannot be applied.            |
| `binlog_expire_logs_seconds` | ≥ longest expected spiced downtime   | See [When the position is purged](#when-the-position-is-purged).             |

The connecting user needs:

```sql
GRANT SELECT ON mydb.orders TO 'replicator'@'%';           -- snapshot + layout discovery
GRANT REPLICATION SLAVE, REPLICATION CLIENT ON *.* TO 'replicator'@'%';
```

`REPLICATION SLAVE` (streams the binlog) and `REPLICATION CLIENT` (reads its position) are **global-only** privileges in MySQL — they cannot be granted per-database, which is why they are granted `ON *.*`. On MariaDB 10.5+ the same two privileges are named `REPLICATION REPLICA` and `BINLOG MONITOR`; either spelling satisfies Spice, as does `ALL PRIVILEGES`.

Spice pre-flights these grants via `SHOW GRANTS FOR CURRENT_USER()` before it validates the server settings above — an account without `REPLICATION CLIENT` can still read those settings, so checking them first would report a healthy server and defer the real problem to an opaque `Access denied` at stream start. A definitively missing privilege fails the dataset with the account name, the privileges it lacks, and a ready-to-paste `GRANT`:

```text
MySQL account replicator@% is missing privileges required for change data capture:
REPLICATION SLAVE, REPLICATION CLIENT. Grant them with:
GRANT REPLICATION SLAVE, REPLICATION CLIENT, SELECT ON *.* TO 'replicator'@'%';
```

The suggested `GRANT` includes `SELECT ON *.*` so it can be pasted as-is; narrow the `SELECT` to the replicated tables (as in the block above) if you prefer least privilege.

Two cases deliberately do **not** fail the pre-flight:

- **`SELECT` is not audited.** It is grantable at database, table, and column scope, and the check runs before the dataset's table is known — so a valid per-table grant would read as missing. A missing `SELECT` instead surfaces at snapshot time, named against the table that needs it.
- **An inconclusive `SHOW GRANTS` defers to the server.** If the statement cannot be read, or lists a role grant (whose constituent privileges `SHOW GRANTS` does not expand), no conclusion is drawn and startup proceeds rather than blocking a dataset that would replicate correctly.

## Parameters

Configure replication behavior with the following `params` on the MySQL dataset:

| Parameter                                    | Default   | Description                                                                                                                                                                                                                        |
| -------------------------------------------- | --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mysql_replication_server_id`                | derived   | The `server_id` this replica registers with. Must be unique among all replicas attached to the source. The default is derived from the **connection identity** (host, port, user, credentials, TLS) mixed with a per-process nonce, so datasets sharing a connection coalesce onto one binlog connection while two spiced instances don't collide, and derived values stay at or above `100000` to avoid hand-assigned replica ids. Setting distinct explicit values is how to opt a dataset out of [connection sharing](#sharing-one-binlog-connection). |
| `mysql_replication_initial_snapshot`         | `auto`    | `auto` resumes a saved position or snapshots if none exists; `disabled` initially streams changes only; `always` discards the saved position on every start. Existing accelerations may still require a [rebuild](#when-the-position-is-purged). |
| `mysql_replication_checkpoint_interval`      | `10s`     | How often the committed position persists to the sidecar. Bounds crash-replay volume.                                                                                                                                              |
| `mysql_replication_bootstrap_batch_size`     | `8192`    | Rows per emitted snapshot batch. Maximum: `1048576`.                                                                                                                                                                              |
| `mysql_replication_invalid_checkpoint_behavior` | `error`   | What to do when the persisted position cannot be resumed losslessly — it was purged from the source, the source's GTID history diverged from the checkpoint, or the source table's column layout drifted incompatibly with the recorded position: `error`, or `restart` (drop the position and re-snapshot). |
| `mysql_replication_ready_lag`                | `2s`      | For `refresh_mode: changes`, the dataset is marked Ready once its replication lag (now minus the newest applied commit's [source commit time](#source-commit-time)) falls below this. The dataset stays not-ready while snapshotting or draining a backlog on resume, so it never serves stale data. |

The runtime-level CDC apply tunables (`cdc_prefetch_buffer`, `cdc_max_coalesced_envelopes`, `cdc_max_coalesced_bytes`, `cdc_max_coalesce_age_ms`, `cdc_commit_timeout_ms`) apply to this connector the same way they do to the PostgreSQL one — see [Tuning ingestion](./index.md#tuning-ingestion).

## Resume identity: GTID or file + offset

The connector picks its resume identity from the source. When the source reports `@@GLOBAL.gtid_mode = ON`, Spice resumes with **GTID auto-positioning** and persists the executed GTID set in the `spice_sys_mysql_binlog` sidecar alongside the binlog file and offset. Otherwise it resumes from **file + offset**:

| Source `@@GLOBAL.gtid_mode`                 | Resume identity |
| ------------------------------------------- | --------------- |
| `ON`                                        | GTID auto-positioning |
| `OFF`, `ON_PERMISSIVE`, `OFF_PERMISSIVE`    | File + offset — a mixed topology can still emit anonymous transactions, which GTID auto-positioning cannot resume from. |
| Variable not supported (MariaDB, pre-GTID MySQL) | File + offset |

A GTID cursor survives a source failover: a promoted replica inherits the same global GTIDs, so the persisted set still resolves against the new primary. File + offset positions do not — binlog coordinates are per-server.

On a GTID source, Spice tracks the GTIDs delivered to each dataset and sends a transaction to every dataset whose set does not hold its GTID, so a failover does not depend on how the two servers' binlog file names and offsets compare. In v2.4.1 and earlier, the shared binlog connection compared binlog positions instead: after a failover, transactions on the new primary whose position sorted below the old primary's were skipped and recorded as applied, and the dataset stayed `Ready` with the rows from before the failover. To recover an acceleration that failed over on v2.4.1 or earlier, start it once with `mysql_replication_initial_snapshot: always` to take a new snapshot, then set the parameter back.

A resume compares the dataset's columns with the checkpoint: their names, types, nullability, and metadata. Schema-level metadata is ignored, including the source's row and size estimates (`spice.inferred_row_count`, `spice.inferred_table_bytes`), which change after `ANALYZE TABLE`. In v2.4.1 and earlier, a restart after those estimates changed failed with `layout/schema drift`, or took a new snapshot under `mysql_replication_invalid_checkpoint_behavior: restart`.

## When the source is reset or rebuilt

On a GTID resume, Spice requires the persisted GTID set to be a **subset of the source's current `@@gtid_executed`**. A `RESET MASTER`, a rebuilt server with a fresh `server_uuid`, a different source, or a diverged history reports an executed set that no longer contains the checkpoint — resuming from it would silently serve pre-reset data.

When the check fails, `mysql_replication_invalid_checkpoint_behavior` decides the response, exactly as for a purged position: `error` (the default) stops with an actionable error, and `restart` drops the stale position and re-snapshots. On the file + offset path the equivalent guard is the presence of the persisted binlog file in the source's log index.

## When the position is purged

MySQL expires binary logs on its own schedule (`binlog_expire_logs_seconds`, default 30 days; much shorter on some managed services). If spiced is down long enough for the persisted position's file to be purged, the stream cannot resume losslessly. By default this surfaces as an error naming the fix; set:

```yaml
params:
  mysql_replication_invalid_checkpoint_behavior: restart
```

to instead drop the stale position and rebuild the accelerated table from the source automatically.

With `restart`, an existing acceleration is rebuilt atomically even when
`mysql_replication_initial_snapshot: disabled`. That setting controls the initial load and does
not preserve stale rows after a lost position. Setting `mysql_replication_initial_snapshot: always`
also rebuilds an existing acceleration by discarding its saved position.

## When the binlog connection goes silent

A binlog client only reads, so a connection that stops delivering without failing looks the same as an idle source. This happens when the source closes the connection during a network outage and the close never reaches Spice, or when an HA proxy or relay stops forwarding it. Spice asks the source for a heartbeat on the binlog connection every half `mysql_replication_checkpoint_interval` (at least 500 ms), which is every 5 seconds at the default `10s`. MySQL sends one whenever it has nothing else to send, so a live connection is never silent for long.

When nothing arrives, not even a heartbeat, for three heartbeat periods (at least 10 seconds, so 15 seconds at the default), Spice reopens the connection from the last checkpoint and the datasets on it catch up. The check does not query the source, so it behaves the same behind HA endpoints and proxies. The runtime logs a warning that contains `binlog connection lost; reconnecting` and `nothing arrived on the binlog stream for 15s`.

A live connection also looks silent while a single large row event arrives, because an event is read only once it is complete. So after a reopen that delivered no commit, the limit doubles, up to 240 seconds, and the next commit resets it. Opening the connection times out after 30 seconds, so a reopen during an outage does not hang.

In Spice v2.4.3 and earlier, a silent connection stopped the dataset's changes until a restart, while the dataset still reported `Ready`.

## Sharing one binlog connection

`COM_BINLOG_DUMP` has no server-side table filter — every subscriber receives the whole server binlog — so a connection per dataset would duplicate the entire stream for no benefit. Sharing is therefore **always on and requires no configuration**: every `refresh_mode: changes` dataset that connects the same way joins a single shared source (one dump connection, one `server_id`), and decoded transactions are routed to each member's accelerator by `(database, table)`.

Sharing is keyed by connection identity — host, port, user, password, TLS settings, and `mysql_replication_server_id`. The database is **not** part of the key, so datasets on the same server but different databases still share one connection. Datasets that connect differently (a different user, or an explicit distinct `mysql_replication_server_id`) get their own connection.

Because MySQL keeps no server-side cursor, each member persists its own committed position in its own `spice_sys_mysql_binlog` sidecar row, and the shared connection resumes from the **minimum** committed position across members; members already ahead of it suppress the replay. A member taking its initial snapshot is held out of routing with its floor pinned at the position it joined at, so a long snapshot never back-pressures the others.

Delivery into a member is must-deliver: the pump has to place each envelope in that dataset's bounded channel before it reads more of the stream, so one member's stalled apply loop stops the dump socket being drained for every member on the connection. `COM_BINLOG_DUMP` is one-way once started — the server is never waiting on Spice — so the source's `net_write_timeout` counts purely against data Spice has not read, and at the MySQL default of 60 seconds one long apply cycle is enough for the source to abort the dump and make the whole group reconnect. Spice therefore raises the timeout on the dump session before starting the dump:

```sql
SET SESSION net_write_timeout = GREATEST(@@SESSION.net_write_timeout, 180)
```

It is a **floor**, not an assignment — raising `net_write_timeout` on the source is the manual workaround for this symptom, and a value already higher than 180 seconds is left alone. If the source rejects the statement (for example the replication user may not set session variables), Spice logs a warning and continues on the server's value; grant that permission or raise `net_write_timeout` on the source itself. Time the pump spends blocked on a member accrues per dataset in `replication_member_send_stalled_seconds_total`.

The shared connection reads the binlog on a dedicated thread, `mysql-binlog-pump`, separate from the CDC apply runtime. If that thread cannot start, Spice reads the binlog on the CDC apply runtime and logs a warning that begins `Failed to start a dedicated thread to read the MySQL binlog for connection`; replication can then fall behind under a heavy write load.

:::warning[A stalled member can force the group to re-bootstrap]

Unlike a PostgreSQL replication slot, a held binlog position pins nothing server-side. If a member detaches — a schema change classified as DDL is member-fatal, detaching that one dataset while the group keeps running — its held floor holds back only the shared resume position. Should the source then purge binlogs past that point (`binlog_expire_logs_seconds`), the whole group must re-bootstrap.

A detach logs an `ERROR` and flips that dataset's `dataset_mysql_replication_member_attached` gauge to `0`, which identifies exactly which dataset is holding the group back. Recovery is bounded per member by `mysql_replication_invalid_checkpoint_behavior` on the next resume. A slow-but-live member is handled by back-pressure and is never detached.

:::

## When the source layout changes

Binlog row events are positional — each event carries column values in source-ordinal order, not by name — so the connector tracks the source table's column layout and refuses to apply events it can't line up against that layout. Compatible changes are adopted automatically: an additive `ALTER TABLE` is picked up from `information_schema` at the schema-change boundary and the stream continues without interruption — subject to the cross-check in [Layout adopted under lag](#layout-adopted-under-lag).

An **incompatible** change — one where the recorded position would replay row images against a layout that no longer matches (for example resuming after the source table's shape drifted while spiced was down, in a way the stream cannot reconcile with the events it still needs to replay) — cannot be applied without risking silent column misalignment. Rather than corrupt the accelerator, the connector stops and leaves the last known-good position in place. As with a purged position, `mysql_replication_invalid_checkpoint_behavior` controls the response: `error` (the default) surfaces an actionable error, and `restart` drops the position and re-snapshots the table from the current layout.

### Layout adopted under lag

A layout re-read from `information_schema` describes the source table **as it is now**, which under replication lag can already be a *later* DDL than the events still in flight. If the source applies a second `ALTER TABLE` with the same column count — a reorder (`MODIFY ... FIRST` / `AFTER`) or a rename swap — before Spice reaches the first one, the adopted layout maps ordinals the in-flight row images do not use. Column counts still agree, every name still resolves, and values still convert, so nothing would fail on its own.

To catch this, every routed change is cross-checked against the column types the binlog's own `TableMap` event carries — the one description of the row image that travels *with* it. A disagreement is member-fatal: that dataset detaches with an error naming the column and its ordinal, and the rest of the shared binlog group keeps running. Recover by letting replication catch up before the next schema change, then re-bootstrapping the detached dataset with `mysql_replication_invalid_checkpoint_behavior: restart`.

The comparison is deliberately coarse, because a false positive would break a healthy stream. It compares only type *classes*, and skips types whose wire encoding is ambiguous — `DATETIME`/`TIMESTAMP`/`TIME`, `TEXT`/`BLOB`, and `REAL` are not compared at all, and `CHAR`/`VARCHAR`/`BINARY`/`VARBINARY`/`ENUM`/`SET` are treated as a single class. What it does detect decisively is a reorder that moves columns of genuinely different types across each other (for example `INT` ↔ `VARCHAR`, `INT` ↔ `BIGINT`, or `DECIMAL` ↔ `INT`). Each detection increments `replication_schema_mismatch_errors_total`.

## Semantics and type notes

- **TRUNCATE TABLE** on the source applies as a truncate on the accelerator.
- **Primary-key updates** (`UPDATE ... SET id = ...`) apply as a delete of the old key plus an upsert of the new row, so no orphan rows linger.
- **TIMESTAMP columns** replicate as UTC (that is how the binlog stores them), and the snapshot pins its session to UTC to match. Set `mysql_time_zone: '+00:00'` (the default) so federated reads agree.
- **Zero dates** (`0000-00-00`) coerce to `NULL`, matching the read connector's default `mysql_zero_date_behavior: null`.
- **ENUM / SET** columns resolve to their label strings using the definition in `information_schema`.
- **UNSIGNED integers** map to the same signed Arrow types the read connector uses; values above the signed maximum fail loudly rather than wrap.
- **Negative `TIME` values** and spatial/geometry types are not supported — exclude such columns from the dataset schema.

## Schema changes

On `ALTER TABLE` against the replicated table, Spice re-fetches the table's layout from `information_schema` and keeps streaming as long as every dataset column still exists on the source — the same tolerance the PostgreSQL connector's block mode has:

- **Columns added on the source** are not replicated (a warning names them); add them to the dataset schema and restart to capture them.
- **Dropping or renaming a dataset column** (or `RENAME TABLE` / `DROP TABLE`) stops the stream with an actionable error.
- **Retyping a dataset column** is handled as described in [Column type changes](#column-type-changes).

If the stream stopped across a DDL boundary with an un-checkpointed tail, the restart may be unable to decode pre-DDL events — re-bootstrap with `mysql_replication_invalid_checkpoint_behavior: restart`. Quiescing writes to the table around DDL avoids that case entirely.

Issuing a second `ALTER TABLE` before replication has caught up on the first can also detach the dataset — see [Layout adopted under lag](#layout-adopted-under-lag).

### Column type changes

When `ALTER TABLE ... MODIFY` changes a dataset column to a type that holds every value of its old type, such as `INT` to `DOUBLE` or `DECIMAL(10,2)` to `DECIMAL(12,2)`, what happens depends on the dataset's [`on_schema_change`](../../reference/spicepod/datasets#on_schema_change):

- **`block`** (the default) keeps the column's registered type. A later value is stored only when that type holds it exactly: an integer column takes the `DOUBLE` value `2.0` as `2`, and a value such as `1.5` stops the stream with an error. A value is never stored rounded.
- **`fail`** receives the new type as a schema change, so the dataset stops at the type change, as it does for any schema change.
- **`append_new_columns`, `sync_all_columns`, and `drop_and_recreate`** receive the new type as a schema change and apply it as the policy does for any schema change. For example, under `sync_all_columns` a non-partitioned [Cayenne](../../components/data-accelerators/cayenne/index.md) acceleration widens the column without a restart. A partitioned Cayenne acceleration refuses a widened change on a `refresh_mode: changes` stream (see [`on_schema_change`](../../reference/spicepod/datasets#on_schema_change)), so the stream stops there. A primary key column always keeps its registered type, as under `block`.

The stream stops at the `ALTER` itself when the new type does not hold every value of the old one, such as `BIGINT` to `DOUBLE` or `FLOAT` to `DOUBLE(5,2)`. MySQL rewrites the stored values of such a column in place, with no row events, so the acceleration would otherwise keep values the source no longer has. This applies to primary key columns too. The stream also stops at the `ALTER` for a type change its change batches cannot carry: an integer column that becomes a `DECIMAL` with a scale, an unsigned integer column that becomes any `DECIMAL`, and a column still stored as `FLOAT` whose source becomes another numeric type, which is every such change under `block` and on a primary key column. Under the other policies, the stream widens a non-key `FLOAT` column that becomes `DOUBLE` in its change batches, and the policy then handles it like any other widening above.

The error names the dataset, the source table, and the `ALTER`, and the dataset keeps serving the rows it held before it. To load the dataset with the new column type, stop Spice, remove the dataset's acceleration data, including the saved binlog position in its accelerator's `spice_sys_mysql_binlog` sidecar, and start Spice again, so the dataset registers the new type and takes a fresh initial snapshot. If the saved position remains, the dataset resumes from it instead of reloading the table. Cayenne datasets that share a `cayenne_metadata_dir` share one [metastore](../../components/data-accelerators/cayenne/index.md#metastore-location), which holds the catalog of every one of them, so do not delete the metastore or a directory that other datasets use to reset one dataset: that removes their accelerations too. Before removing any acceleration data, check that every dataset it holds can be rebuilt from its source: one with `write_mode: acceleration` keeps writes that never reach the source, one with `write_mode: write_back` can hold writes not yet delivered, and one with `refresh_mode: append` or `refresh_mode: changes` can hold history the source no longer keeps (see [Check whether the acceleration can be rebuilt](../../components/data-accelerators/cayenne/migration.md#step-1-check-whether-the-acceleration-can-be-rebuilt)). A dataset with `mysql_replication_initial_snapshot: disabled` must restart with `auto`, so the reload reads the table's existing rows. A dataset with [`snapshots: enabled` or `bootstrap_only`](../data-acceleration/snapshots.md#enable-snapshots-per-dataset) would restore its newest acceleration snapshot on that start, with the old column type, so keep bootstrap off until a snapshot of the reloaded dataset has been published: set `snapshots: create_only` on the instance that publishes the dataset's snapshots, and `disabled` on its `bootstrap_only` instances that stream from MySQL. A snapshot is published only when its schema matches or widens the schema of the dataset's earlier snapshots, as `INT` to `BIGINT` does. After another change, such as `BIGINT` to `DOUBLE`, the snapshot fails with `Schema mismatch for dataset`, so set a new [`acceleration.snapshots_location`](../data-acceleration/snapshots.md#override-the-snapshot-location-per-dataset) for the dataset on every instance before the reload, with its `acceleration.snapshots_params`: a dataset's `snapshots_location` does not use `runtime.state.params`. These fields need a Spice version newer than v2.4.0-rc.2. An instance with [`refresh_mode: snapshot`](../data-acceleration/refresh-modes/snapshot.md) reads only snapshots and keeps its `snapshots` setting. It serves its rows from before the change until its acceleration data is removed, so once the reloaded dataset's snapshot has been published, remove that data and restart it. Resetting only the position with `mysql_replication_invalid_checkpoint_behavior: restart` does not apply the new type: the reload keeps the registered column type and stores a value such as `50.5` as `50` ([spiceai/spiceai#13132](https://github.com/spiceai/spiceai/issues/13132)).

## Source commit time

Replication lag, readiness against `mysql_replication_ready_lag`, and the `replication_lag_ms` metric are all measured from each change's source commit time. MySQL 8.0.1 and later write every transaction's commit time, in microseconds, into its GTID event (`immediate_commit_timestamp`), whether or not `gtid_mode` is `ON`. Spice reads the commit time from there, to the millisecond.

A server that writes no commit time, such as MariaDB, falls back to the binlog event header's timestamp, which has whole seconds only. On those servers a change reads up to one second older than it is, so reported lag can be up to one second high. Runtimes up to and including v2.4.0-rc.2 used the event header's timestamp on every server.

## Metrics

Exposed under `dataset_mysql_*` alongside the connection-pool [component metrics](../observability/component_metrics):

| Metric                                                                                                   | Meaning                                                                                                                        |
| -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `replication_gtid_enabled`                                                                                | `1` while the stream positions by GTID auto-positioning, `0` for binlog file + offset — see [Resume identity](#resume-identity-gtid-or-file--offset). |
| `replication_lag_ms`                                                                                      | Now minus the newest applied [source commit time](#source-commit-time): millisecond precision on MySQL 8.0.1 and later, whole seconds on MariaDB. |
| `replication_lag_bytes`                                                                                   | Binlog bytes between the source head and the resume position. Reported only while both are in the same binlog file; absent otherwise. |
| `replication_source_head_file` / `replication_source_head_pos`                                            | The source server's binlog head, polled every checkpoint interval.                                                            |
| `replication_committed_binlog_file` / `replication_committed_binlog_pos`                                  | The checkpointed resume position.                                                                                             |
| `replication_transactions_total`                                                                          | Source transactions observed.                                                                                                 |
| `replication_inserts_total` / `replication_updates_total` / `replication_deletes_total` / `replication_truncates_total` | Row events applied.                                                                                            |
| `replication_bootstrap_rows_total` / `replication_bootstrap_rows_expected` / `replication_bootstrap_complete` | Snapshot progress.                                                                                                       |
| `replication_decode_errors_total`                                                                         | Binlog decode failures.                                                                                                       |
| `replication_schema_mismatch_errors_total`                                                                | Mid-stream DDL detections.                                                                                                    |
| `replication_recv_errors_total` / `replication_reconnects_total`                                          | Transport health.                                                                                                             |
| `replication_checkpoint_persists_total` / `replication_checkpoint_persist_errors_total`                   | Sidecar checkpoint writes.                                                                                                    |
| `replication_member_attached`                                                                             | `1` while the dataset is an attached member of its shared binlog group, `0` once detached — see [Sharing one binlog connection](#sharing-one-binlog-connection). |
| `replication_member_send_stalled_seconds_total`                                                           | Seconds the shared dump pump spent blocked delivering changes into this dataset's channel. Rising means this member's apply loop is holding up the stream for every member on the connection — see [Sharing one binlog connection](#sharing-one-binlog-connection). |

## Limitations

- **Failover only survives on a GTID source.** With `gtid_mode = ON` the persisted GTID set resolves against a promoted replica; on a file + offset source, resume positions do not survive a failover to a different primary (see [Resume identity](#resume-identity-gtid-or-file--offset)).
- **One table per dataset.** Every dataset replicates a single source table, though datasets that connect the same way share one binlog connection — see [Sharing one binlog connection](#sharing-one-binlog-connection).
- **New source columns are not adopted** — compatible `ALTER TABLE` is tolerated (see [Schema changes](#schema-changes)), and a column type change reaches `on_schema_change` (see [Column type changes](#column-type-changes)), but `on_schema_change` policies that _adopt_ new columns (`append_new_columns` / `sync_all_columns`) do not add a column added on the source.
- **Tagged GTIDs are not supported.** On a GTID source, a transaction committed under a tagged GTID (`uuid:tag:number`, MySQL 8.3 and later) stops replication with an error that names the GTID, rather than recording it under an untagged GTID and skipping or repeating transactions on resume. Commit transactions on the source without a GTID tag. Spice v2.4.1 and earlier do not stop on such a transaction.
- **XA (two-phase) transactions are not supported.** An XA transaction that touches the replicated table stops the stream with an error; XA activity on other tables logs a warning and is ignored.
- Not supported source types: geometry/spatial, vectors, negative `TIME`.

## Cookbook

- A cookbook recipe to stream changes from a MySQL table over the binary log. [MySQL CDC (Binlog Replication)](https://github.com/spiceai/cookbook/tree/trunk/mysql/cdc#readme)
- A cookbook recipe to stream changes from an AWS-hosted Aurora MySQL cluster over the binary log. [Aurora MySQL CDC (Binlog Replication, AWS Hosted)](https://github.com/spiceai/cookbook/tree/trunk/mysql/rds-aurora-cdc#readme)
