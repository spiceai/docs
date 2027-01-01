---
title: 'PostgreSQL Logical Replication (Native CDC)'
sidebar_label: 'PostgreSQL Logical Replication'
description: 'Stream INSERT, UPDATE, and DELETE events from PostgreSQL directly into a Spice-accelerated dataset using native logical replication.'
sidebar_position: 2
pagination_prev: null
pagination_next: null
---

Stream every `INSERT`, `UPDATE`, and `DELETE` from a PostgreSQL table directly into a Spice-accelerated dataset over Postgres' native logical replication protocol.

This is the recommended way to keep a Spice accelerator ([Cayenne](../../components/data-accelerators/cayenne)) continuously in sync with a PostgreSQL source.

## How it works

```
┌────────────────┐   WAL (pgoutput)   ┌───────────────────┐   ChangeBatch   ┌───────────────┐
│   PostgreSQL   │──────────────────▶│    Spice runtime  │────────────────▶│  Accelerator  │
│  wal_level=    │   replication     │  (postgres        │    (INSERT/     │  Cayenne      │
│  logical       │   slot            │   connector)      │     UPDATE /    │               │
│                │                   │                   │     DELETE)     │               │
└────────────────┘                   └───────────────────┘                 │               │
                                                                           └───────────────┘
```

On first start the connector:

1. Creates a **publication** (default name `spice_<dataset>_<hash>_pub`) containing the source table.
2. Creates a **replication slot** (default `spice_<dataset>_<dataset-hash>_<instance-hash>`). The `<instance-hash>` gives each Spice replica its own slot.
3. Runs a **REPEATABLE READ snapshot** of the source table so the accelerator starts with all existing rows.
4. Starts streaming WAL changes from the slot. Each committed transaction is delivered as a `ChangeBatch` (grouped `INSERT`/`UPDATE`/`DELETE`) and applied to the accelerator.

On subsequent restarts the connector compares the slot against the position it recorded locally for this acceleration, and either resumes streaming or rebuilds the accelerated table — see [Recovering from a lost replication slot](#recovering-from-a-lost-replication-slot).

## Prerequisites

### 1. PostgreSQL 13 or later {#postgresql-13}

Spice creates its publication with `publish_via_partition_root = true`, an option
introduced in PostgreSQL 13. On PostgreSQL 12 and earlier the `CREATE PUBLICATION`
fails and the dataset does not start.

```sql
SHOW server_version;   -- must be 13 or later
```

The option makes a partitioned table's changes arrive under the parent relation
rather than under each leaf partition, which is what lets a partitioned source
table be accelerated as a single table. It has no effect on regular tables, but
it is set unconditionally, so the version requirement applies either way.

### 2. Enable logical replication on the source Postgres

This requires a server restart.

```conf
# postgresql.conf
wal_level = logical
max_replication_slots = 10   # at least one per Spice replica per dataset
max_wal_senders = 10
```

Verify:

```sql
SHOW wal_level;        -- must be 'logical'
SHOW max_replication_slots;
```

On managed Postgres services:

| Service              | How to enable                                                                       |
|----------------------|-------------------------------------------------------------------------------------|
| AWS RDS              | Set `rds.logical_replication = 1` in the parameter group and restart.               |
| Aurora PostgreSQL    | Set `rds.logical_replication = 1`; wait for DB reboot.                              |
| GCP Cloud SQL        | Flag: `cloudsql.logical_decoding = on`.                                             |
| Azure Database       | Under **Replication**, set *Replication support* to `LOGICAL`.                      |
| Supabase / Neon      | Logical replication is enabled by default.                                          |

### 3. Every row needs a primary key

Spice applies each `UPDATE` and `DELETE` to the row with the same primary key, so the key columns must be in every event. One of the following must be true:

- The table has a **primary key** (default — nothing to do).
- Or the table has no primary key: set [`acceleration.primary_key`](../../reference/spicepod/datasets.md#accelerationprimary_key) to columns that identify a row, and make Postgres send those columns with every event, with `REPLICA IDENTITY USING INDEX` on a unique index over them or with `REPLICA IDENTITY FULL`:

  ```sql
  ALTER TABLE public.users REPLICA IDENTITY FULL;
  ```

  PostgreSQL accepts an index for `REPLICA IDENTITY USING INDEX` only when it is unique, non-partial, and non-deferrable, and every indexed column is `NOT NULL`. Otherwise the `ALTER TABLE ... REPLICA IDENTITY USING INDEX` statement fails. See [Replica identity](https://www.postgresql.org/docs/current/logical-replication-publication.html#LOGICAL-REPLICATION-PUBLICATION-REPLICA-IDENTITY) and [`ALTER TABLE`](https://www.postgresql.org/docs/current/sql-altertable.html#SQL-ALTERTABLE-REPLICA-IDENTITY) in the PostgreSQL documentation.

  Cayenne needs only the `primary_key`.

`REPLICA IDENTITY FULL` alone is not enough: it does not give a row a unique identity, because identical rows are indistinguishable. A `refresh_mode: changes` dataset over a table with no primary key and no `acceleration.primary_key` fails to load with an error that names both fixes. Tables with `REPLICA IDENTITY NOTHING` are rejected at startup.

### 4. The Postgres role needs these privileges

```sql
GRANT CONNECT ON DATABASE mydb TO spice;
GRANT USAGE ON SCHEMA public TO spice;
GRANT SELECT ON public.users TO spice;
ALTER ROLE spice WITH REPLICATION;            -- or be a superuser
-- If you let Spice create the publication (default):
GRANT CREATE ON DATABASE mydb TO spice;
```

## Minimal configuration

```yaml
datasets:
  - from: postgres:public.users
    name: users
    params:
      pg_host: pg.internal
      pg_port: '5432'
      pg_user: spice
      pg_pass: ${secrets:pg_pass}
      pg_db: myapp
      pg_sslmode: verify-full      # or: disable | prefer | require | verify-ca
      pg_sslrootcert: /etc/ssl/pg-ca.pem   # optional; omit to use the Mozilla roots shipped with Spice for the WAL stream and the system CA store for setup
    acceleration:
      enabled: true
      engine: cayenne
      refresh_mode: changes    # <-- triggers WAL streaming
      primary_key: id
```

Start the runtime. Spice will:

- Auto-create publication `spice_users_<dataset-hash>_pub`.
- Auto-create replication slot `spice_users_<dataset-hash>_<instance-hash>`.
- Snapshot `public.users` into the Cayenne accelerator.
- Stream every subsequent change as it commits on Postgres.

:::tip Use a persistent accelerator
Pair with `mode: file` on Cayenne so restarts resume from the last acknowledged LSN instead of re-snapshotting.
:::

## Full configuration reference

All replication-specific parameters live under `params:` on the dataset and start with `pg_`:

| Parameter                            | Default                                          | Description                                                                                                                                                                                            |
|--------------------------------------|--------------------------------------------------|--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| `pg_replication_slot`                | `spice_<dataset>_<dataset-hash>_<instance-hash>` | Name of the replication slot to create/reuse — see [Replication slot naming](#replication-slot-naming) for the accepted characters. Datasets on the same connection that name the same slot **share** it — one slot, one publication, one replication connection — see [Sharing one slot across datasets](#sharing-one-slot-across-datasets). Each Spice replica must still use its own unique slot.                                          |
| `pg_publication`                     | `spice_<dataset>_<dataset-hash>_pub`             | Publication name. Defaults to `<slot>_pub` when `pg_replication_slot` is set explicitly (so datasets sharing a slot agree on it). Shared across replicas. Auto-created if missing.                                                                  |
| `pg_replication_initial_snapshot`    | `auto`                                           | When `refresh_mode: changes` first loads existing rows: `auto` (default) snapshots a freshly-created slot and resumes an existing one without a snapshot (a non-persistent accelerator still re-snapshots on every start); `disabled` streams WAL changes only; `always` snapshots on every start, including slot resume. The legacy booleans `true`/`false` are deprecated and map to `auto`/`disabled`. |
| `pg_replication_ready_lag`           | `2s`                                             | For `refresh_mode: changes`, the dataset is marked Ready once its replication lag (now minus the newest applied commit's source time) falls below this. It stays not-ready while snapshotting or draining a backlog on resume, so it never serves stale data. See [Readiness after a restart](#readiness-after-a-restart).  |
| `pg_replication_temporary_slot`      | —                                                | **Deprecated and ignored.** The slot is always durable. A temporary slot belongs to the Postgres session that creates it, and Spice creates the slot on a short-lived setup connection, so Postgres dropped it before `START_REPLICATION` could attach and the stream could never start. Setting it logs a deprecation warning and has no other effect — remove it. To stop an unused slot retaining WAL on the source, drop it with `SELECT pg_drop_replication_slot('<slot_name>')`. |
| `pg_replication_status_interval`     | `10s`                                            | How often `StandbyStatusUpdate` (LSN acknowledgement) is sent back to Postgres. Spice asks the server to reply once per interval, so Postgres sends a keepalive at least once per interval even when the source writes no WAL. A dataset that has finished its initial snapshot is marked ready on a keepalive once the stream has passed a WAL position that Spice read from the source, so its readiness does not wait for other writes on the source. While a dataset waits for that position and the connection is idle, Spice asks for a reply every second instead of once per interval. Lower values free WAL faster; higher values reduce network chatter. Accepts any duration string (`500ms`, `30s`, `2m`). |
| `pg_replication_bootstrap_batch_size` | `8192`                                          | Rows per emitted batch during the initial-snapshot bootstrap. Larger batches reduce per-batch overhead at the cost of more memory per batch. Maximum: `1048576`.                                       |
| `pg_replication_member_channel_capacity` | `1024`                                       | Shared-slot only: envelopes buffered per member table before the shared replication pump back-pressures. Too small a value lets one member's transient stall block the whole slot (head-of-line blocking). Maximum: `1048576`. |

All existing `pg_host`, `pg_port`, `pg_user`, `pg_pass`, `pg_db`, `pg_sslmode`, `pg_connection_string` parameters continue to apply — see the [PostgreSQL Data Connector](../../components/data-connectors/postgres) reference.

### Replication slot naming

PostgreSQL restricts replication slot names to `[a-z0-9_]` — lowercase letters, digits, and underscores only — with a maximum length of 63 bytes, and reserves `pg_conflict_detection` for its own conflict-detection slot. An explicit `pg_replication_slot` is validated against these rules while the dataset's replication parameters are built, so a name with (for example) a hyphen or an uppercase letter fails immediately with an error naming the parameter, rather than surfacing later as a refresh-task failure from the server.

The generated default (`spice_<dataset>_<dataset-hash>_<instance-hash>`) already conforms: the dataset name is sanitized and truncated to keep the whole identifier within the 63-byte limit.

### Connecting with `pg_connection_string`

`refresh_mode: changes` accepts `pg_connection_string` in place of the discrete `pg_host` / `pg_port` / `pg_user` / `pg_pass` / `pg_db` parameters, in libpq `key=value` form. A dataset with a `postgresql://` URI does not load, because the federated read path does not accept that form:

```yaml
datasets:
  - from: postgres:public.users
    name: users
    params:
      pg_connection_string: host=pg.internal port=5432 dbname=myapp user=spice password=${secrets:pg_pass}
    acceleration:
      enabled: true
      engine: cayenne
      refresh_mode: changes
      primary_key: id
```

- The connection string **takes precedence** over discrete host/user/database parameters when both are set.
- `pg_sslmode` and `pg_sslrootcert` are the exception: set discretely, they override whatever the connection string carries.
- A connection string that omits `sslmode` defaults to **`verify-full`** on the replication transport — unlike the discrete-parameter path, where an unset `pg_sslmode` defaults to `prefer` (see below).
- Unix-socket hosts are not supported for replication; the connection string must name a TCP host.

### `pg_sslmode` for WAL streaming

`verify-full` is the recommended production default.

Set `pg_sslmode: verify-full` to verify the server certificate and hostname for setup connections and WAL streaming. The following dataset uses Cayenne and a custom CA certificate through `pg_sslrootcert`; the host, credentials, database, and certificate path must match the PostgreSQL deployment.

```yaml
datasets:
  - from: postgres:public.users
    name: users
    params:
      pg_host: pg.internal
      pg_port: '5432'
      pg_user: spice
      pg_pass: ${secrets:pg_pass}
      pg_db: myapp
      pg_sslmode: verify-full
      pg_sslrootcert: /etc/ssl/pg-ca.pem
    acceleration:
      enabled: true
      engine: cayenne
      refresh_mode: changes
      primary_key: id
```

:::note
With discrete connection parameters and no explicit `pg_sslmode`, the `prefer` default attempts TLS without certificate verification for both setup connections and WAL streaming, falling back to plaintext only if the server does not support TLS. Spice logs one deprecation warning per dataset at startup. The default changes to `verify-full` in v3.0.0. Connection strings are unaffected; see [Connecting with `pg_connection_string`](#connecting-with-pg_connection_string).
:::

| `pg_sslmode`       | Replication transport | Cert chain verified | Hostname verified |
|--------------------|-----------------------|:-------------------:|:-----------------:|
| `disable`          | plaintext             | —                   | —                 |
| `prefer` (default with discrete parameters) | TLS (falls back to plaintext if server does not support TLS) | ❌                  | ❌                |
| `require`          | TLS                   | ❌                  | ❌                |
| `verify-ca`        | TLS                   | ✅                  | ❌                |
| `verify-full`      | TLS                   | ✅                  | ✅                |

:::info
`prefer` sends an [`SSLRequest`](https://www.postgresql.org/docs/current/protocol-flow.html#PROTOCOL-FLOW-SSL) first. If the server answers `S`, the connection upgrades to TLS without certificate verification. If the server answers `N`, the connection falls back to plaintext. A TLS handshake error fails the connection without falling back to plaintext. Set `require`, `verify-ca`, or `verify-full` to force TLS on the WAL stream.

When the connection is configured with [`pg_connection_string`](#connecting-with-pg_connection_string) and the string omits `sslmode`, the replication transport defaults to `verify-full` instead of `prefer`.
:::

### Accelerator engines

| Engine     | `INSERT` |           `UPDATE`           | `DELETE` | Notes                                                                                                                                                                                                  |
|------------|:--------:|:----------------------------:|:--------:|--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| `cayenne`  |    ✅    | ✅ (upsert)                  |    ✅    | Recommended for most workloads. Vortex columnar format on local disk or S3 Express One Zone. Keeps one row per `primary_key` without `on_conflict`.                                                                                        |

Cayenne is the only acceleration engine. The `arrow` engine, which appended `UPDATE`s as new rows when no primary key was set, is removed in v2.5 (see [In-Memory Arrow Data Accelerator](../../components/data-accelerators/arrow/index.md)).

## Sharing one slot across datasets

By default each changes-mode dataset gets its own replication slot and publication. On the source database that costs one logical slot **and** one walsender decoder over the full WAL stream per dataset, so mirroring many tables can exhaust `max_replication_slots` and multiply decode work.

When several datasets on the **same connection** name the same `pg_replication_slot`, Spice multiplexes them onto **one slot, one publication, and one replication connection**, routing decoded changes to each dataset's accelerator by `(schema, table)`. Sharing is implicit — name the same slot and the datasets share it:

```yaml
datasets:
  - from: postgres:public.users
    name: users
    params: &repl
      pg_host: db.internal
      pg_db: app
      pg_user: spice
      pg_pass: ${secrets:pg_pass}
      pg_replication_slot: spice_app_cdc   # same slot ⇒ shared
    acceleration:
      enabled: true
      engine: cayenne
      refresh_mode: changes
      primary_key: id
  - from: postgres:public.orders
    name: orders
    params: *repl                          # same connection + slot ⇒ shares the slot above
    acceleration:
      enabled: true
      engine: cayenne
      refresh_mode: changes
      primary_key: id
```

Notes:

- A slot named by only one dataset behaves exactly as before (a single member).
- Datasets without an explicit `pg_replication_slot` keep their dedicated per-dataset slot and publication.
- Members of a shared slot must agree on the publication. The default becomes `<slot>_pub`; an explicit `pg_publication` still wins and is validated for consistency across members.
- Each source table can back **at most one dataset per shared slot**. Pointing two datasets at the same `(schema, table)` through one slot is rejected — give the second dataset a different `pg_replication_slot` (or remove the param for a dedicated slot).
- Sharing is per Spice instance. Across replicas, each replica must still use its own unique slot — see [Multi-replica deployments](#multi-replica-deployments).

### Published tables with no dataset

When Spice resumes a shared slot, it holds the slot's acknowledged position for every table in the publication that has no dataset yet. The hold keeps a dataset that loads later from resuming past changes it never received. A dataset that subscribes to the table takes the hold over.

A hold that no dataset claims within 5 minutes pins WAL retention for every dataset on the slot, so Spice retires it. This usually happens after a dataset is removed from the spicepod or renamed. The outcome depends on how the publication includes the table:

| Publication                                                      | What Spice does                                                                                                                                                                                                     |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Names the table (the default `<slot>_pub`, or a `FOR TABLE` list) | Drops the table from the publication with `ALTER PUBLICATION ... DROP TABLE`, releases the hold, and logs an error naming the table. A dataset added for the table later takes a fresh initial snapshot.            |
| `FOR ALL TABLES` or `FOR TABLES IN SCHEMA`                        | PostgreSQL cannot drop a single table from these publications, so the table stays published. Spice releases the hold and logs a warning naming the table, slot, and publication. A dataset added for the table later is reloaded from the source when the changes since it last ran are no longer retained. |

If the drop fails for another reason, such as a lost connection or a missing privilege, Spice keeps the hold, logs a warning, and retries after another 5 minutes. Until a retry succeeds, the slot keeps retaining WAL for every dataset on it. When the cause is a privilege Spice lacks, drop the table from the publication manually; the next retry then finds it unpublished and releases the hold.

### Envelope coalescing

Committed changes reach each member of a shared slot as **change envelopes**, not one unit of work per source transaction. A workload that commits constantly in small transactions would otherwise put an envelope per commit into each member's buffer, filling it long before the buffered rows are worth an apply — and while the shared pump is blocked delivering, it is not reading from the replication connection, so the back-pressure reaches the source walsender.

The pump folds consecutive commits for the same member table together in two stages, both operating on raw pgoutput message chunks with no tuple decode:

1. **Eager hold** — the throughput stage. The pump holds one unpublished envelope per member and folds later commits for that table into it, until the envelope reaches the row limit or the age limit elapses. The age is measured from the *first* commit the envelope absorbed, so a low-traffic table is never held indefinitely.
2. **Mailbox tail fold** — the back-pressure stage. Publishing folds into the unclaimed tail of the member's buffer, with no age limit, so a member whose accelerator has stopped draining collapses envelopes instead of multiplying them.

Folding never crosses a correctness boundary: changes destined for a different acknowledgement position, relation generation, or working schema are always kept in separate envelopes.

The defaults need no tuning. They are process-wide operator escape hatches, set by environment variable rather than as dataset `params`:

| Environment variable                                     | Default            | Maximum   | Effect                                                                                                        |
| -------------------------------------------------------- | ------------------ | --------- | ------------------------------------------------------------------------------------------------------------- |
| `SPICE_POSTGRES_CDC_MAX_ENVELOPE_AGE_MS`                 | `10`               | `60000`   | How long the pump may hold a member's envelope open. `0` publishes every commit straight through, disabling stage 1. |
| `SPICE_POSTGRES_CDC_MAX_ROWS_PER_ENVELOPE`               | `8192`             | `1048576` | Rows at which a held envelope is published.                                                                    |
| `SPICE_POSTGRES_CDC_MAX_BACKPRESSURE_ROWS_PER_ENVELOPE`  | `2048`             | `1048576` | Rows at which mailbox-tail folding seals an envelope.                                                          |
| `SPICE_POSTGRES_CDC_MAX_MAILBOX_BYTES`                   | `33554432` (32 MiB) | 8 GiB    | Estimated Arrow bytes one member's buffer may hold across every buffered envelope.                             |

A value that is unparseable or above the maximum logs a warning and the default is used instead.

The two stage-2 bounds ship deliberately low, because mailbox folding absorbs back-pressure rather than adding throughput. Raise them only on evidence: `dataset_postgres_replication_member_mailbox_coalesce_limited_total` rising alongside `dataset_postgres_replication_member_envelope_mailbox_merges_total` means the bounds are binding while folding is still paying off, whereas a `dataset_postgres_replication_member_mailbox_coalesce_limited_total` that stays at `0` means the bounds never bind and there is nothing to tune. See [Metrics](#metrics).

## Multi-replica deployments

Every Spice replica must have its own replication slot. Spice hashes the replica's identity into the default slot name:

| Source                          | Used for                                                       |
|---------------------------------|----------------------------------------------------------------|
| `SPICE_INSTANCE_ID` env         | Preferred — set it explicitly per replica.                     |
| `HOSTNAME` / `COMPUTERNAME` env | Fallback — works on Kubernetes where each pod has a distinct hostname. |
| The host name                   | Last fallback, when none of the variables above is set.        |

This is the [instance identity](../../reference/spicepod/runtime#instance-identity) that every Spice feature coordinating through shared state uses. An empty variable counts as unset. When an instance's identity changes, for example when `SPICE_INSTANCE_ID` is set on an instance that had none, its default slot name changes too: Spice creates a new slot, and the old slot keeps retaining WAL on the source until it is dropped. Find slots that no replica consumes with `SELECT slot_name, active FROM pg_replication_slots WHERE slot_name LIKE 'spice_%'`, then drop a confirmed-abandoned slot with `SELECT pg_drop_replication_slot('<slot name>')`.

:::warning[Upgrading from v2.4.0-rc.2 and earlier]

Earlier versions used the first of `SPICE_INSTANCE_ID`, `HOSTNAME`, and `COMPUTERNAME` that was set, even when its value was empty, and `unknown` when none was set. Later versions skip empty variables and fall back to the host name. Two kinds of instances therefore get a new default slot name, and create a new slot, on upgrade:

- An instance with none of the variables set, such as a `systemd` service. Its old slot's name ends in `_3f484bfe`.
- An instance whose earlier version selected an empty variable, for example an empty `SPICE_INSTANCE_ID`, or an unset `SPICE_INSTANCE_ID` with an empty `HOSTNAME`. It now uses the next non-empty variable, or the host name. Its old slot's name ends in `_38d394c2`.

The old slot keeps retaining WAL until it is dropped. An instance whose earlier version selected a non-empty variable keeps its slot name.

:::

### Example: Kubernetes StatefulSet

```yaml
apiVersion: apps/v1
kind: StatefulSet
metadata:
  name: spice
spec:
  replicas: 3
  serviceName: spice
  template:
    spec:
      containers:
        - name: spice
          env:
            - name: SPICE_INSTANCE_ID
              valueFrom:
                fieldRef:
                  fieldPath: metadata.name   # spice-0, spice-1, spice-2
```

### Example: explicit slot names

```yaml
# Replica A
params:
  pg_replication_slot: spice_users_a

# Replica B
params:
  pg_replication_slot: spice_users_b
```

Each Spice replica can use a different `pg_replication_slot` while sharing a publication (`pg_publication`).

## Operations

### Readiness after a restart

A dataset with `refresh_mode: changes` becomes Ready in one of two ways: a batch of changes whose newest commit is younger than [`pg_replication_ready_lag`](#full-configuration-reference), or a keepalive from the server once the replication stream has passed a WAL position that Spice read from the source with `pg_current_wal_lsn()`, less than `pg_replication_ready_lag` after that read. A keepalive that names an earlier position does not count, and neither does one whose server timestamp is `pg_replication_ready_lag` or more behind, so a source clock that trails Spice's by more than that can keep an idle dataset not ready. The first position is the one read when the dataset joins the replication slot. Spice reads it again over a short SQL connection when replaying the backlog takes longer than `pg_replication_ready_lag`, or after a reconnect. This applies to the instance that streams from the slot, with the default dataset [`ready_state: on_load`](../../reference/spicepod/datasets.md#ready_state); `on_registration` and `on_schema_resolved` report Ready without waiting for the stream.

Spice also runs `SELECT txid_current()` on the source when it sets up the slot, and after a later read only when the position is ahead of what the stream has sent. The empty transaction changes no data: it uses one transaction ID and writes a small commit record, so the server can stream past the position it reported. The statement is best effort: if it fails, or a later one times out, the dataset can become ready later. The statement at slot setup has no time limit of its own, so a source that accepts it and does not answer holds up the start of replication.

Readiness follows from these rules in the following cases:

- When the slot can no longer stream what the dataset is missing, Spice rebuilds the dataset with a full read, which can report Ready before the replay that follows has caught up.
- With a long backlog of old changes, the dataset becomes Ready once the replay reaches the position or a commit younger than `pg_replication_ready_lag`.
- When the source is idle except for a transaction that has written rows and stays open, PostgreSQL holds back the end of its log, and readiness can wait until a commit on the server or the next record its background writer adds.
- Because a recent commit marks the dataset Ready by its commit time, changes committed just before the restart, and changes younger than `pg_replication_ready_lag`, can arrive just after the dataset becomes Ready.

In v2.5.0-rc.1 and earlier, the first keepalive after the connection starts counts as caught up, so a restarted dataset can report Ready and answer with rows from before the restart for one to two seconds.

### Monitoring replication lag

```sql
SELECT
  slot_name,
  active,
  confirmed_flush_lsn,
  pg_wal_lsn_diff(pg_current_wal_lsn(), confirmed_flush_lsn) AS lag_bytes
FROM pg_replication_slots
WHERE slot_name LIKE 'spice_%';
```

### What removes a replication slot

A replication slot retains WAL on the source for as long as it exists, so the source's disk grows whenever nothing is consuming it. Exactly one of three things ends that retention, and which one applies depends on the acceleration and on the source server:

| What removes it | When it applies |
| --- | --- |
| **Spice, at graceful shutdown** | The acceleration does not survive a restart and re-snapshots on the next start (for example `mode: memory` or `mode: file_create`, with `pg_replication_initial_snapshot` left at `auto`/`always`). Such a slot has no resume value, so Spice drops it and creates a replacement at startup — it retains WAL only while Spice is running. The drop is best-effort: an ungraceful exit, an unreachable source, or a missing privilege leaves the slot behind. |
| **PostgreSQL, after an idle period** | The source is PostgreSQL 18 or later and `idle_replication_slot_timeout` is set to a non-zero value. PostgreSQL invalidates the slot once nothing has consumed it for roughly that long, and Spice rebuilds the acceleration from the source if it was down longer than that. |
| **Nothing** | Spice reuses the slot across restarts (any durable acceleration), and the server is not configured to retire idle slots. Removing Spice leaves the slot retaining WAL until an operator drops it; until then `max_slot_wal_keep_size` is the only bound on what it retains. |

Spice states which of the three applies in a log line emitted when it creates the slot and again at graceful shutdown, and reads `server_version_num` and `idle_replication_slot_timeout` once during setup to do so. It never writes them: `idle_replication_slot_timeout` is a server-wide setting governing every slot on the server, including other systems', so changing it is an operator decision.

On PostgreSQL 18+ where the setting exists but is disabled, `idle_replication_slot_timeout = '120s'` has the server retire abandoned slots on its own. Two caveats: the effective delay is longer and fuzzier than the value, because PostgreSQL rounds it to the nearest minute and only invalidates at a checkpoint (`checkpoint_timeout`, 5 minutes by default); and Spice rebuilds any acceleration whose slot the server invalidates, so set it above the longest planned downtime if an occasional full re-read of the source is unacceptable.

### Decommissioning a replica

:::danger Drop unused slots
A permanent replication slot **holds on to WAL** until dropped. If you retire a Spice replica without cleaning up its slot, Postgres will keep accumulating WAL indefinitely and can run out of disk.
:::

List every slot Spice created — including after Spice is uninstalled — and what each retains:

```sql
SELECT
  slot_name,
  active,
  wal_status,
  pg_size_pretty(pg_wal_lsn_diff(pg_current_wal_lsn(), restart_lsn)) AS retained
FROM pg_replication_slots
WHERE slot_name LIKE 'spice_%';
```

After removing a Spice replica, drop its slot:

```sql
SELECT pg_drop_replication_slot('spice_users_<old-instance-hash>');
```

### Recovering from a lost replication slot

A replication slot that is dropped or invalidated takes the server-side `confirmed_flush_lsn` with it, so the source can no longer say which changes a resumed stream still owes. Spice therefore records the position **locally** as well: each dataset keeps an applied-LSN watermark — the LSN its accelerated table is complete as of — in a `spice_sys_postgres_replication` sidecar table inside its own accelerator, the same way MySQL replication uses `spice_sys_mysql_binlog`.

The watermark is written by the same call that acknowledges the slot, so it can never claim rows that are not durable yet.

On each start the decision is arithmetic rather than an inference:

Each start matches exactly one row. "The slot can serve it" means the slot has acknowledged no further than the watermark and its `restart_lsn` is at or before it, so the WAL in between is still retained. "A snapshot is going to run" means one of the [`creation_cause`](#unplanned-source-reads) conditions holds — the acceleration does not persist, `pg_replication_initial_snapshot: always`, the table was only just added to the publication, or the slot was created by this process — and `pg_replication_initial_snapshot` is not `disabled`.

| Recorded watermark | Slot and acceleration state | Action |
| --- | --- | --- |
| None, on an accelerator that does not survive restarts | `pg_replication_initial_snapshot` is not `disabled` | **First bootstrap** — snapshot, then stream (the accelerator boots empty every start) |
| None, on an accelerator that does not survive restarts | `pg_replication_initial_snapshot: disabled` | **Stream only** — no snapshot ever runs, so the retained WAL is replayed onto whatever the accelerator holds; the documented workflow is to pre-seed it yourself |
| None, on a durable acceleration that has nowhere to record one | any | **No rebuild** — slot loss cannot be detected for it, and Spice warns at startup (see below) |
| None, on a durable acceleration that can record one | The acceleration is observed to hold **no rows**, and a snapshot is going to run | **Bootstrap** — a table holding nothing cannot be hiding a row the source deleted, and the snapshot is what loads it |
| None, on a durable acceleration that can record one | Anything else: rows present, the acceleration could not be read, or no snapshot is going to run | **Rebuild** — a table that outlives the process may already hold rows this start did not load |
| Recorded against a different source, unreadable, or ahead of a source that was rewound | any | **Rebuild** — LSNs are only comparable within one source's history |
| Present | The slot cannot serve it: it acknowledged past the watermark, its `restart_lsn` is past it, or the slot is gone | **Rebuild** — the missing changes can no longer be streamed |
| Present | The slot can serve it, and a snapshot is going to run | **Snapshot, then resume** — the snapshot loads the table, and the retained WAL is replayed on top of it |
| Present | The slot can serve it, no snapshot is going to run, and the accelerated table is observed to hold rows | **Resume** — the WAL in between is still retained and is replayed |
| Present | The slot can serve it, no snapshot is going to run, and the accelerated table is observed to hold **no rows** | **Rebuild** — the watermark asserts every change below it is already applied, so those rows will never be resent |
| Present | The slot can serve it, no snapshot is going to run, and the accelerated table **could not be read** to check | **Rebuild** — an unanswered probe cannot license resuming onto a table that may have been recreated |

A rebuild replaces the accelerated table's contents through the ordinary full-refresh write path, so it is atomic: on Cayenne, readers keep seeing the pre-rebuild table until the new snapshot swaps in.

:::note Why an empty acceleration with a usable watermark is a gap

A watermark says every change below it has already been applied here, so the slot will never resend those changes however much WAL it retains. An acceleration that is nonetheless empty is missing every row committed before that position, with nothing left anywhere to supply them — resuming completes without error and the table stays permanently short of the source.

This is reachable without anything being broken: when the dataset has a schema checkpoint, which it writes when it creates or loads an acceleration [snapshot](../data-acceleration/snapshots), `mode: file_update` recreates the accelerated table when the source schema changes incompatibly, while the `spice_sys_postgres_replication` sidecar lives in the same accelerator and survives, so the next start finds an empty table and a perfectly usable watermark. Restoring an older accelerator file, or clearing the table by hand, lands in the same state.

A legitimately empty acceleration — every source row deleted, or retention having aged them all out — is rebuilt too. The two states are indistinguishable from here, and the rebuild of a genuinely empty source reads nothing.

Emptiness only counts when nothing else is going to load the table. Against a *missing* watermark the reading is the opposite: an acceleration observed to hold no rows has nothing stale and no missing deletion, so a snapshot bootstrap loads it and no rebuild is needed.

:::

:::note Why a rebuild rather than another snapshot

A snapshot bootstrap emits only insert events, and nothing clears a durable accelerated table first — so re-snapshotting over the existing rows is an upsert merge. A row deleted at the source while the slot was gone has no change event left to replay, and would survive in the acceleration and be returned by every later query. Rebuilding re-reads the table instead.

:::

The first start after upgrading a durable `refresh_mode: changes` dataset to a version that records watermarks has no recorded position, so it rebuilds once and records one from then on.

An empty table is rebuilt even with a valid watermark, for example after
[`mode: file_update`](../../reference/spicepod/datasets#accelerationmode) recreates it or its rows
are deleted. If the source is also empty, the rebuild reads no rows.

If a slot is lost while streaming, Spice replaces it, rebuilds every acceleration sharing it, and
resumes streaming without a runtime restart. This also applies when a newly joining dataset
triggers replacement. Slots can be dropped manually or invalidated by PostgreSQL's
`max_slot_wal_keep_size` or `idle_replication_slot_timeout` limits.

Replacement is rate-limited to **3 slots per hour per replication connection**. A process running for months may legitimately be invalidated a few times, each one a genuine recovery, but three inside an hour means the source is not retaining enough WAL to cover the dataset — and every replacement costs a full re-read of every table on the slot, so retrying indefinitely would turn a retention limit into sustained load on the source. Past the budget the dataset surfaces a terminal error instead: raise `max_slot_wal_keep_size` on the source, or reduce replication lag, then reload the dataset.

If a durable acceleration has nowhere to record a watermark, Spice logs a warning at startup naming the dataset: slot loss cannot be detected for it, and rows deleted at the source while the slot was gone would survive in the acceleration.

### Detecting an unplanned source read {#unplanned-source-reads}

Reading the source is the most expensive thing an acceleration does, and both paths that do it say so in the log, naming the dataset, the condition that fired, and where to read about changing it.

A **rebuild** re-reads a table the dataset was already serving, so it is logged at `warn!`:

```text
WARN Dataset 'orders' will have its acceleration rebuilt from the source before changes are applied,
which re-reads the whole table: the slot no longer retains the changes following the position it
recorded as applied. See: https://spiceai.org/docs/components/data-connectors/postgres
```

The line carries a `rebuild_cause` field holding a stable identifier to select on, alongside `recorded_position` and `slot_acknowledged_position`:

| `rebuild_cause` | What happened | Where to look |
| --- | --- | --- |
| `no_record` | No position was recorded, on a durable acceleration that could have recorded one. | Expected exactly once per dataset on the first start after upgrading to a watermark-recording version. Recurring means the sidecar is not surviving restarts. |
| `foreign_source` | The recorded position names a different server, database, or table than the dataset streams from now. | An endpoint or table was repointed under an existing accelerator. |
| `unreadable` | The recorded position could not be read or parsed. | The `spice_sys_postgres_replication` sidecar in the dataset's own accelerator. |
| `rewound_source` | The source no longer contains the recorded position, because it was restored or rewound afterwards. | Worth chasing: one rewind escapes detection entirely, so check whether **other** datasets on the same source resumed when they should not have. |
| `acknowledged_past` | The slot acknowledged past the recorded position, so it can no longer be streamed from. | Not a WAL retention problem — the WAL may still be on disk. |
| `retention_lost` | The slot no longer retains the WAL following the recorded position. | `max_slot_wal_keep_size` on the source, and replication lag. |
| `empty_with_usable_position` | The accelerated table was observed to hold no rows while recording a position the slot can still stream from, and no snapshot was going to load it. | The accelerator itself — a `mode: file_update` recreate, a restored accelerator file, or a source whose rows were all legitimately deleted. |
| `unproven_contents_with_usable_position` | The accelerated table could not be read to check whether it still holds rows, while recording a usable position, and no snapshot was going to load it. | The accelerator being unreadable is its own problem, and is what forced the re-read. |

A **creation** is the connector taking its initial snapshot of the source, which is ordinary, so it is logged at `info!` with a `creation_cause` field. Three of the four causes below fire because there is nothing to resume from; `snapshot_always` is the exception, and re-reads the source even on a start that resumes an existing slot:

| `creation_cause` | Why the source is read |
| --- | --- |
| `ephemeral_acceleration` | The acceleration does not persist across restarts, so it starts empty on every start and only the source can fill it. |
| `snapshot_always` | `pg_replication_initial_snapshot: always` asks for the source to be re-read on every start, including one that resumes an existing slot. |
| `table_added` | The table was only just added to the replication publication, so the slot carries no change history it could be built from. |
| `slot_created` | The replication slot was created in this process, so the source retains no change history from before now. |

#### What the metrics report

The two paths are timed differently, because they are performed by different halves of the system.

A **rebuild** is the runtime's: it replaces the accelerated table as an ordinary full refresh, so it reports on the shared acceleration refresh family — `dataset_acceleration_refresh_duration_ms{mode="full"}` for how long the re-read took, `dataset_acceleration_refresh_processed_rows` / `_processed_bytes` and `_rows_written` / `_bytes_written` for how much moved, and `dataset_acceleration_last_refresh_unix_time_ms` for when it finished.

A dataset on `refresh_mode: changes` emits `mode="full"` for no other reason — the refresh-task runner is not built at all on a changes-mode dataset except to serve a rebuild. So **on a changes-mode dataset, every `mode="full"` observation is a rebuild**, which makes any new one the signal to alert on, and it arrives with the duration and row counts a bare "it rebuilt" flag could not carry.

A **creation** is the connector's: it is read as the slot's initial snapshot, which reports rows and completion on `dataset_postgres_replication_bootstrap_rows_total`, `_bootstrap_rows_expected` and `_bootstrap_complete` — but is never timed, because at the apply loop a bootstrap row is indistinguishable from a live change, so there is no start and no end to measure. For a creation the `info!` line is the whole account of why it happened.

The cause is deliberately **not** a metric label on either path. A source read is an event rather than a rate, so a per-cause series would carry a single point per dataset with no proportion to watch; the log line names it instead, where it can also name the dataset and say what to do about it.

### Rebuilding an accelerator from scratch

Stop Spice, delete the dataset's acceleration data, drop the replication slot with `pg_drop_replication_slot`, then start Spice again. Spice creates a fresh slot, snapshots the table with its current source schema, and resumes streaming. Keep the default `pg_replication_initial_snapshot: auto`: a fresh slot is snapshotted under it, while `always` re-reads the source on every later start.

If the dataset bootstraps from [acceleration snapshots](../data-acceleration/snapshots) (`snapshots: enabled` or `bootstrap_only`), keep bootstrap off until a snapshot of the rebuilt acceleration has been published: set `snapshots: create_only` on the instance that publishes the dataset's snapshots, and `disabled` on its `bootstrap_only` instances. Otherwise a start restores the latest snapshot, and with it the old schema.

A snapshot is published only when its schema matches or widens the schema of the dataset's earlier snapshots. After any other change, such as a narrowed or retyped column, a dropped or renamed column, or a new non-nullable column, set a new [`acceleration.snapshots_location`](../data-acceleration/snapshots#override-the-snapshot-location-per-dataset) for the dataset on every instance before the rebuild, with its `acceleration.snapshots_params`: a dataset's `snapshots_location` does not inherit `runtime.state.params`. These fields need a Spice version newer than v2.4.0-rc.2.

What to delete depends on the engine, and deleted data is gone, so copy it first if it must be kept:

- **Cayenne**: the data directory and the shared metastore, which also reloads every other Cayenne dataset that uses the metastore. Follow the steps in [Changing `partition_by` after refresh](../data-acceleration/partitioning.md#changing-partition_by-after-refresh), without changing `partition_by`.
- **`mode: memory` and `mode: file_create`**: nothing to delete. These accelerations start empty on every start, so dropping the slot is enough.

Dropping a slot that other datasets share makes each of them [rebuild from the source](#recovering-from-a-lost-replication-slot) on the next start.

### Source column type changes {#source-column-type-changes}

When a replicated column's type changes on the source (`ALTER TABLE ... ALTER COLUMN ... TYPE`), the dataset's [`on_schema_change`](../../reference/spicepod/datasets#on_schema_change) policy and the accelerator engine decide what happens. When a dataset joins the replication stream, Spice reads each column's type from the Postgres catalog (`pg_attribute`). Under a policy other than `block`, Spice compares each `Relation` message against those types, so a type change is detected even when the first change Spice receives for the table was written after the `ALTER`.

| `on_schema_change`                         | What happens to a type change                                                                                                                                                                                                                                                                                         |
|--------------------------------------------|-----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| `block` (default)                          | The column keeps its registered type. Each incoming number is decoded as its source type and stored only if the column's type holds it exactly: after `integer` becomes `double precision`, `2.0` is stored as `2`, and `2.5` is an error that names the column. A column of a fixed-width type (a number, `boolean`, date, time, or timestamp) rejects a value of another known source type. The exception is a number that converts exactly: an integer source value (`smallint`, `integer`, `bigint`, `oid`, or `"char"`) is stored in an integer, floating-point, or `numeric` column, and a `real` or `double precision` value is stored in an integer or floating-point column. A floating-point value written to a `numeric` column is an error. A `numeric` source value is rejected by a column of any other type. A text column, or a change such as `varchar` to `text`, keeps decoding as before. |
| `fail`                                     | The stream stops with an error that names the column and the type change.                                                                                                                                                                                                                                             |
| `append_new_columns`                       | A lossless widening is not adopted, and a warning is logged. Values are cast to the current column type, and a change is applied only if every value it writes casts exactly.                                                                                                                                               |
| `sync_all_columns` or `drop_and_recreate` on non-partitioned `cayenne` | A lossless widening, such as `integer` to `bigint` or `double precision`, is adopted while the stream runs. The accelerated column takes the new type and changes keep applying.                                                                                                                                  |
| `sync_all_columns` or `drop_and_recreate` on partitioned `cayenne` | A partitioned table cannot change a column's type in place, so a change that carries the widening is refused before anything is written, even when its values fit the current type. The source position is kept. Under `mode: file_create`, restart Spice: the table is created from the current source schema and reloaded from the source under the default `pg_replication_initial_snapshot: auto`, unless the dataset bootstraps from an acceleration snapshot, which restores the old schema. Under `mode: file`, and under `mode: file_update` without a schema checkpoint (written when the dataset creates or loads an acceleration snapshot), a restart keeps the stored table and refuses again: [rebuild the acceleration](#rebuilding-an-accelerator-from-scratch). Removing `partition_by` alone does not recover the table. |

On a `refresh_mode: changes` dataset, `drop_and_recreate` behaves like `sync_all_columns`: the replication stream never drops and recreates the accelerated table, because the source cannot replay the history that would be lost.

A change whose values do not cast exactly is refused rather than stored rounded, and the source position is kept. The refusal's error text suggests a restart, but on a persistent acceleration of an engine that cannot evolve mid-stream the recovery is a [rebuild](#rebuilding-an-accelerator-from-scratch). A delete is applied by primary key, so only its key values are checked: a key value that does not fit the registered key type still refuses the delete.

Under `append_new_columns`, `sync_all_columns`, and `drop_and_recreate`, a type change that is not a lossless widening, such as `double precision` to `integer`, stops the stream with an error. A widening of a `primary_key` column cannot be applied in place and stops the stream too. To recover, revert the source column type, or [rebuild the acceleration](#rebuilding-an-accelerator-from-scratch) so the dataset registers the new schema.

A change that keeps the column's type OID, such as `numeric(10,2)` to `numeric(14,4)`, is not detected ([spiceai/spiceai#15067](https://github.com/spiceai/spiceai/issues/15067)).

### Resilience

- **Network blips / Postgres restarts**: transient — retried with exponential backoff (500 ms → 30 s, ±20 % jitter). The slot's server-side state is the source of truth, so reconnects resume from the last acknowledged LSN — no data loss.
- **Dropped or invalidated slot**: recovered automatically, whether it is lost between runs or while streaming — the slot is replaced and the acceleration is rebuilt from the source rather than resumed on a gap. Replacement is bounded at 3 per hour per replication connection, past which the dataset errors instead of re-reading the source on a cycle. See [Recovering from a lost replication slot](#recovering-from-a-lost-replication-slot).
- **Auth failures, schema mismatch**: fatal — surfaced as a stream-level error so operators can fix the configuration.
- **Watch `dataset_postgres_replication_reconnects_total`** to detect flaky networks.

## Metrics

Spice emits OpenTelemetry metrics for every replicated Postgres dataset. Metric names follow the pattern `dataset_postgres_replication_<metric>` with a `name=<dataset>` attribute.

Core freshness signals (auto-registered):

| Metric                                     | Type    | Description                                                                                           |
|--------------------------------------------|---------|-------------------------------------------------------------------------------------------------------|
| `dataset_postgres_replication_lag_ms`      | Gauge   | `now() − commit_time(latest ingested txn)`. Primary CDC freshness signal.                             |
| `dataset_postgres_replication_lag_bytes`   | Gauge   | `server_wal_end_lsn − confirmed_flush_lsn`. Unacknowledged WAL held by Spice's slot.                  |
| `dataset_postgres_replication_transactions_total` | Counter | Committed transactions applied.                                                                 |
| `dataset_postgres_replication_inserts_total` / `dataset_postgres_replication_updates_total` / `dataset_postgres_replication_deletes_total` | Counter | Row-level events from WAL.                                      |
| `dataset_postgres_replication_reconnects_total` | Counter | Number of times the stream reconnected after a transient failure.                            |

Shared-slot delivery and coalescing (auto-registered; reported only for datasets on a shared, explicitly-named slot — see [Envelope coalescing](#envelope-coalescing)):

| Metric                                                                     | Type    | Description                                                                                                                                                                             |
|----------------------------------------------------------------------------|---------|-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| `dataset_postgres_replication_member_envelopes_delivered_total`            | Counter | Change envelopes delivered to this dataset as distinct units of work. Divide `dataset_postgres_replication_transactions_total` by this for the coalescing factor the accelerator's apply loop actually sees. |
| `dataset_postgres_replication_member_envelope_eager_merges_total`          | Counter | Committed transactions folded into an envelope the pump was still holding back, before it crossed into this dataset's buffer (stage 1).                                                   |
| `dataset_postgres_replication_member_envelope_mailbox_merges_total`        | Counter | Committed transactions folded into an envelope already sitting unclaimed in this dataset's buffer (stage 2). Rising alongside a flat `dataset_postgres_replication_member_send_stalled_seconds_total` means back-pressure is being absorbed rather than stalling the slot. |
| `dataset_postgres_replication_member_mailbox_coalesce_limited_total`       | Counter | Times a committed transaction could not be folded into the unclaimed buffer tail because a configured bound refused it, rather than because the changes were not foldable. `0` means the bounds never bind. |

[Rebuilds](#recovering-from-a-lost-replication-slot) appear in
`dataset_acceleration_refresh_duration_ms{mode="full"}`. For `refresh_mode: changes` datasets,
each full-refresh event is a rebuild; the preceding log gives its reason.

## Troubleshooting

| Symptom                                                                      | Cause and fix                                                                                                                     |
|------------------------------------------------------------------------------|-----------------------------------------------------------------------------------------------------------------------------------|
| Error: *`Table public.X has REPLICA IDENTITY NOTHING`*                       | If the table has a primary key, run `ALTER TABLE public.X REPLICA IDENTITY DEFAULT;`. Otherwise run `ALTER TABLE public.X REPLICA IDENTITY FULL;` and set `acceleration.primary_key`. See [Every row needs a primary key](#3-every-row-needs-a-primary-key) for engines that also need `acceleration.on_conflict`. |
| Error: *`Table public.X has no primary key and REPLICA IDENTITY DEFAULT`*    | Add a primary key to the table, or run `ALTER TABLE public.X REPLICA IDENTITY FULL;` and set `acceleration.primary_key`. See [Every row needs a primary key](#3-every-row-needs-a-primary-key) for engines that also need `acceleration.on_conflict`. |
| Error: *`Table public.X has no primary key, and refresh_mode: changes needs one`* | Set `acceleration.primary_key` to columns that identify a row, under `REPLICA IDENTITY FULL` or `REPLICA IDENTITY USING INDEX` on an eligible unique index over them. See [Every row needs a primary key](#3-every-row-needs-a-primary-key). |
| Error: *`replication slot "..." already exists`* on startup                  | Another Spice replica is using the same slot name. Set `pg_replication_slot` uniquely, or ensure `SPICE_INSTANCE_ID` differs.     |
| Error mentioning *permission denied for database* during setup               | The role needs `CREATE` on the database, or pre-create the publication/slot yourself.                                             |
| `pg_replication_slots.active` is `true` but the accelerator isn't updating   | Check Spice logs for schema-mismatch errors. The replication task holds the slot even after failure — restart after fixing.       |
| Error: *`cannot be stored in the accelerated column's type ... without loss, so the change is refused rather than stored rounded`* | A source column's type changed, and the acceleration has not adopted it. On a persistent acceleration (`mode: file`, or `mode: file_update` without a schema checkpoint, which the dataset writes when it creates or loads an acceleration snapshot), do not restart to apply it: a restart keeps the stored column, and the refused change can be stored rounded ([spiceai/spiceai#15024](https://github.com/spiceai/spiceai/issues/15024)). [Rebuild the acceleration](#rebuilding-an-accelerator-from-scratch) instead. On a non-persistent acceleration (`mode: file_create` or `mode: memory`), a restart creates the table from the current source schema, unless the dataset bootstraps from an acceleration snapshot, which restores the old schema. A rebuild or a fresh start adopts the current source type under any `on_schema_change` policy. To have later widenings adopted without a rebuild where the engine supports it, use `on_schema_change: sync_all_columns`. Partitioned `cayenne` reports a different error and needs a mode-specific recovery. See [Source column type changes](#source-column-type-changes). |
| `wal` on the source disk growing forever                                     | An abandoned slot. Drop it with `pg_drop_replication_slot`.                                                                       |
| The whole table is re-read on a restart that used to resume                  | The recorded position was missing or unusable on attach, or the accelerated table was empty beneath a usable one, so resume was not possible. The `rebuild_cause` field on the `warn!` line says which — see [Detecting an unplanned source read](#unplanned-source-reads) and [Recovering from a lost replication slot](#recovering-from-a-lost-replication-slot). |
| Huge `TEXT`/`JSONB` columns show as `NULL` after `UPDATE`                    | Unchanged TOASTed columns are omitted by pgoutput. Run `ALTER TABLE ... REPLICA IDENTITY FULL;` if you need them in every event.  |

## Limitations

- **One table per dataset.** Each Spice dataset replicates exactly one source table; each dataset gets its own slot and publication.
- **Limited DDL replication.** New columns and column type changes are applied only as [`on_schema_change`](../../reference/spicepod/datasets#on_schema_change) permits. See [Source column type changes](#source-column-type-changes). Other DDL, such as a column rename, is not propagated. Add new columns as nullable on the source first, update the Spice dataset, then reload the Spicepod.

## Comparison with Debezium + Kafka

| Aspect                   | Debezium + Kafka                                | Native WAL streaming (this feature)   |
|--------------------------|-------------------------------------------------|---------------------------------------|
| External services        | Kafka + Schema Registry + Debezium + Connect    | None — Spice connects to Postgres directly |
| Deployment footprint     | JVM stack + ZooKeeper/KRaft                     | Zero extra pods                       |
| Setup complexity         | Multiple topics, connector configs, ACLs        | One connector config                  |
| Operational model        | Consumer groups, topic retention                | One replication slot per replica      |
| Schema registry required | Yes (Avro/Protobuf)                             | No — schema derived from Postgres catalog |
| Latency                  | Kafka-bound (~100 ms+)                          | Commit-driven, typically &lt;100 ms   |

For greenfield Postgres → Spice CDC, prefer native WAL streaming. If Kafka is already deployed for other reasons, the [Debezium](../../components/data-connectors/debezium/index.md) path continues to work.

## See also

- [Change Data Capture overview](./index.md)
- [PostgreSQL Data Connector](../../components/data-connectors/postgres)
- [PostgreSQL CDC (Logical Replication)](https://github.com/spiceai/cookbook/tree/trunk/postgres/cdc#readme) — cookbook recipe.
- [PostgreSQL Catalog CDC Acceleration](https://github.com/spiceai/cookbook/tree/trunk/catalogs/postgres-cdc#readme) — catalog-wide CDC cookbook recipe.
- [PostgreSQL: Logical Replication](https://www.postgresql.org/docs/current/logical-replication.html)
