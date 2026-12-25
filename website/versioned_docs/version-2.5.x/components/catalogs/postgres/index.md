---
title: 'PostgreSQL Catalog Connector'
sidebar_label: 'PostgreSQL'
description: 'Connect to a PostgreSQL database as a catalog provider for federated SQL query.'
sidebar_position: 8
pagination_prev: null
pagination_next: null
tags:
  - catalogs
  - postgres
  - data-connectors
---

Connect to a [PostgreSQL](https://www.postgresql.org/) database as a catalog provider for federated SQL query. The PostgreSQL Catalog Connector automatically discovers schemas and tables within a PostgreSQL database and makes them available for querying in Spice. This connector also works with PostgreSQL-compatible databases such as [Amazon Redshift](https://aws.amazon.com/redshift/).

For connecting to individual PostgreSQL tables, see the [PostgreSQL Data Connector documentation](../../data-connectors/postgres/index.md). For production use, see the [Deployment Guide](./deployment.md).

## Configuration

```yaml
catalogs:
  - from: pg
    name: my_pg
    include:
      - 'public.*' # include all tables from the public schema
    params:
      pg_connection_string: host=localhost port=5432 dbname=my_database user=${secrets:PG_USER} password=${secrets:PG_PASS} sslmode=prefer
```

## `from`

The `from` field specifies the catalog provider. For PostgreSQL, use `pg`.

## `name`

The `name` field specifies the name of the catalog in Spice. Tables from the PostgreSQL database will be available under this catalog name. The schema hierarchy of the PostgreSQL database is preserved in Spice.

## `include`

Use the `include` field to specify which tables to include from the catalog. The `include` field supports glob patterns to match multiple tables. For example, `*.my_table_name` would include all tables with the name `my_table_name` from any schema. Multiple `include` patterns are OR'ed together.

## `exclude`

Optional. Use the `exclude` field to omit tables that would otherwise be included. It is matched against `schema.table` using the same glob syntax as `include`, and multiple `exclude` patterns are OR'ed together.

`exclude` takes precedence over `include`: a table is registered only when it matches `include` (or no `include` is set) **and** matches no `exclude` pattern.

```yaml
catalogs:
  - from: pg
    name: my_pg
    include:
      - 'public.*' # Consider every table in the "public" schema...
    exclude:
      - 'public.*_audit' # ...except the audit tables.
    params:
      pg_connection_string: host=localhost port=5432 dbname=my_database user=${secrets:PG_USER} password=${secrets:PG_PASS} sslmode=prefer
```

Excluded tables are filtered out before their schema is read, so narrow patterns also reduce the metadata load each refresh places on the source — see [Catalog Refresh](#catalog-refresh). A common use is to keep tables that cannot be CDC-accelerated out of an accelerated catalog's scope, which also suppresses their skip warnings — see [Table eligibility](#table-eligibility).

## `params`

Connection can be configured using a connection string or individual parameters.

### Connection string

| Parameter Name         | Description                                                                                                                                                        |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `pg_connection_string` | A PostgreSQL connection string in [`key=value` form](https://www.postgresql.org/docs/current/libpq-connect.html#LIBPQ-CONNSTRING-KEYWORD-VALUE). E.g. `host=localhost port=5432 dbname=my_database user=my_user password=my_password sslmode=require`. The `postgresql://` URI form is not supported. When neither the string nor `pg_sslmode` sets the SSL mode, it is `verify-full`. A password that contains a space or `=` does not work in the string: use the individual parameters, with the password in `pg_pass`. |

### Individual parameters

| Parameter Name   | Description                                                            |
| ---------------- | ---------------------------------------------------------------------- |
| `pg_host`        | The PostgreSQL host address.                                           |
| `pg_port`        | The PostgreSQL port number.                                            |
| `pg_db`          | The PostgreSQL database name.                                          |
| `pg_user`        | The PostgreSQL username for authentication.                            |
| `pg_pass`        | The PostgreSQL password for authentication.                            |
| `pg_sslmode`     | The SSL mode for the connection (e.g. `require`, `prefer`, `disable`). |
| `pg_sslrootcert` | Path to the SSL root certificate file, or inline PEM content.          |

## `dataset_params`

Optional. Parameters applied to every table discovered through the catalog.

| Parameter Name            | Description                                                                                                                                       |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `unsupported_type_action` | Action to take when a discovered table contains a column of a type that cannot be mapped. One of `string` (default), `error`, `warn`, `ignore`. |

The supported `unsupported_type_action` values are:

- `string` — Default. Attempt to convert the unsupported type to a string (e.g. PostgreSQL `JSONB`). This matches the default of the [PostgreSQL Data Connector](../../data-connectors/postgres/index.md).
- `error` — Fail catalog registration when an unsupported type is encountered.
- `warn` — Log a warning and drop the column containing the unsupported type.
- `ignore` — Drop the column containing the unsupported type without logging.

An invalid value returns a configuration error rather than being silently ignored.

```yaml
catalogs:
  - from: pg
    name: my_pg
    params:
      pg_connection_string: host=localhost port=5432 dbname=my_database user=${secrets:PG_USER} password=${secrets:PG_PASS} sslmode=prefer
    dataset_params:
      unsupported_type_action: warn # string (default) | error | warn | ignore
```

## Authentication

### Connection string

```yaml
catalogs:
  - from: pg
    name: my_pg
    params:
      pg_connection_string: host=localhost port=5432 dbname=my_database user=${secrets:PG_USER} password=${secrets:PG_PASS} sslmode=prefer
```

### Individual parameters

```yaml
catalogs:
  - from: pg
    name: my_pg
    params:
      pg_host: localhost
      pg_port: '5432'
      pg_db: my_database
      pg_user: ${secrets:PG_USER}
      pg_pass: ${secrets:PG_PASS}
      pg_sslmode: require
```

### Amazon Redshift

The PostgreSQL Catalog Connector can also be used with Amazon Redshift:

:::note

Redshift is supported on a **best-effort** basis and is outside the connector's stability claim: the quality level stated in the table of Catalogs covers PostgreSQL. Redshift clusters are not part of the connector's test matrix, and the [Limitations](#limitations) below — datashare and external (Spectrum) objects not being discovered, and reduced metadata coverage — apply. Track [#12109](https://github.com/spiceai/spiceai/issues/12109) for progress.

:::


```yaml
catalogs:
  - from: pg
    name: my_redshift
    params:
      pg_connection_string: host=my-cluster.abc123.us-east-1.redshift.amazonaws.com port=5439 dbname=my_database user=${secrets:REDSHIFT_USER} password=${secrets:REDSHIFT_PASS} sslmode=require
```

## Discovered Relations

The connector discovers the following PostgreSQL relation types from each included schema:

- Base tables
- Standard views
- Materialized views
- Foreign tables

Relations are read directly from `pg_catalog.pg_class`. Only relations the connecting role holds `SELECT` privilege on (checked via `has_table_privilege`) are registered, so the catalog does not surface relations that cannot be read.

For declaratively-partitioned tables (and legacy table inheritance), only the partitioned parent is registered — child partitions are not registered as separate tables. Querying the parent returns rows from every partition.

## Foreign Key Discovery

The PostgreSQL Catalog Connector automatically discovers foreign key relationships by querying `information_schema.referential_constraints` and `key_column_usage` during catalog refresh. Discovered FK metadata is attached to each table's Arrow schema and surfaces through:

- The `table_schema` tool — agents can use FK relationships to infer join paths between tables
- FlightSQL `GetTables` — programmatic clients receive FK metadata in the schema response

No configuration is required. If FK discovery fails for a schema (e.g., due to insufficient permissions on `information_schema`), tables are still registered without FK metadata and a warning is logged.

## Catalog Refresh

The catalog is discovered once when the runtime starts, and then re-discovered every **60 seconds**. This interval is not currently configurable.

Each cycle re-runs discovery from scratch, so schema changes at the source are picked up without restarting Spice: newly created tables and schemas appear, dropped ones disappear, and column additions, removals, and type changes are reflected when the table's schema is re-read. A source DDL change therefore becomes visible in Spice within roughly one refresh interval — up to about 60 seconds, plus the time the refresh itself takes.

A **renamed** table (`ALTER TABLE … RENAME`) is seen as a removal plus an addition, because each cycle rebuilds the catalog from what the source reports rather than tracking identity across cycles. After the next refresh the old name no longer resolves and the new name is queryable, carrying the same rows. Nothing is preserved across the rename: a query that names the old table fails from the moment the refresh completes.

### Source metadata load

Because every cycle re-discovers the catalog, the metadata load on the source database scales with catalog size rather than with query volume. Each refresh issues:

- One query to enumerate non-system schemas.
- Per schema that `include` can reach: one query for its relations (`pg_catalog.pg_class`), one for foreign-key constraints, one for table and column comments, and one that reads the columns of every selected table in that schema at once.

The first load also sends one query to identify the server, so PostgreSQL-compatible variants such as Amazon Redshift are handled correctly.

Use `include`/`exclude` to narrow the catalog on large databases. Tighter patterns reduce the per-cycle query count in two ways:

- A schema that no `include` pattern can match is skipped without being interrogated at all — it is still registered, empty, because that is what interrogating it would have produced.
- Within a schema that is interrogated, only the selected tables have their columns read.

As a measure of the effect, a database of 100 schemas × 10 tables where `include` selects a single schema is loaded with **6 queries**, and refreshed with **5 queries per cycle**.

The column lookup is a per-schema batch on PostgreSQL. On Amazon Redshift it falls back to one lookup per table, because Redshift's `SHOW COLUMNS` cannot describe several relations in a single statement.

### Refresh failures

Failure is handled differently at initial load than on a later refresh cycle:

- **Initial discovery** — the catalog does not register, its status is set to `Error`, and the load is retried with a fibonacci backoff until it succeeds. Two problems are treated as permanent misconfiguration and are _not_ retried: no eligible tables for an accelerated catalog, and a replication slot already actively held by another consumer.
- **Later refresh cycles** — a failure is logged at `ERROR` and the catalog keeps serving its last-known-good state until a subsequent cycle succeeds. The schema map is replaced atomically at the end of a cycle, so queries never observe a partially-refreshed catalog.

Failures isolated to a single schema are handled per-schema rather than failing the whole cycle — see [Limitations](#limitations).

### When no tables are selected

A federated catalog that selects no tables still loads and reports ready — it is a valid state, since a catalog can be configured before the tables it names exist. Because that is indistinguishable from success until a query fails with "table not found", the runtime logs a warning naming the catalog and the patterns that matched nothing:

```
PostgreSQL catalog pg registered no tables, so queries against it will not resolve any table.
None of the tables in the 2 schema(s) it discovered matched include: ['public.orders'].
Patterns match the qualified '<schema>.<table>' name, so an unqualified pattern such as
'orders' never matches — write 'public.orders' (or 'public.*') instead.
```

The warning names the cause it can distinguish:

- **Patterns matched nothing** (above). The most common reason is an unqualified pattern: patterns are matched against `<schema>.<table>`, so `orders` never matches and `public.orders` does.
- **No patterns are configured**, in which case the warning points at the connecting role's `SELECT` and `USAGE` grants instead, since an empty catalog then means the role cannot see any table.
- **Tables matched but none could be registered** — each failure is logged individually first, and the summary says so rather than blaming the configuration:

  ```
  PostgreSQL catalog pg registered no tables, so queries against it will not resolve any table.
  3 table(s) matched, but none could be registered — the errors logged above this name the
  tables that failed and why.
  ```

The warning is logged when the catalog *becomes* empty rather than on every cycle, so a catalog that is legitimately empty for a while does not fill the log.

An **accelerated** catalog treats this as a permanent misconfiguration instead: with no eligible tables it fails to register, with status `Error`, and is not retried. See [Table eligibility](#table-eligibility).

## Catalog-Level CDC Acceleration

A PostgreSQL catalog can be accelerated as a whole. Adding an `acceleration` block bootstraps and CDC-accelerates every discovered table (subject to `include`/`exclude`) with no per-table dataset configuration. All accelerated tables share a single replication slot and publication — derived deterministically from the catalog `name`, see [Shared replication slot](#shared-replication-slot) — so the source's write-ahead log (WAL) is decoded once for the entire catalog instead of once per table.

```yaml
catalogs:
  - from: pg
    name: my_pg
    include:
      - 'public.*'
    acceleration:
      engine: cayenne # optional; cayenne is the only supported engine
      refresh_mode: changes # required
    params:
      pg_connection_string: host=localhost port=5432 dbname=my_database user=${secrets:PG_USER} password=${secrets:PG_PASS} sslmode=prefer
```

### `acceleration.engine`

Optional. The accelerator engine used for every table. Defaults to `cayenne`, which is currently the only supported value.

### `acceleration.refresh_mode`

Required — there is no catalog-level default. The only supported value is `changes` (CDC); there is no catalog-level `full` mode. An `acceleration` block without a `refresh_mode` is a configuration error.

### Requirements

- **Logical replication must be enabled.** Before accelerating any table, Spice validates the PostgreSQL prerequisites CDC requires — `wal_level = logical` and the replication privilege — and fails fast with a specific, actionable error if either is missing.
- **A replication slot must be available.** A CDC-accelerated catalog needs one [shared replication slot](#shared-replication-slot). When that slot does not yet exist, Spice compares the server's in-use slot count against `max_replication_slots` before trying to create it, and fails the catalog to load if the server is already at its limit:

  > Cannot start CDC catalog acceleration: PostgreSQL has no free replication slots (10 of 10 in use; `max_replication_slots` = 10). Drop an unused slot (inspect `pg_replication_slots`, then `SELECT pg_drop_replication_slot('<slot_name>');`), or raise `max_replication_slots` and restart PostgreSQL.

  The check is skipped when the catalog's slot **already** exists, because reusing it consumes no additional capacity — so a restart or reschedule still succeeds on a server whose slots are otherwise full.

### Shared replication slot

The catalog's slot name is `spice_catalog_{catalog_name}_{hash}` — the sanitized catalog `name`, followed by a short hash of the full name so two long names that share a truncated prefix stay distinct, all within PostgreSQL's 63-byte identifier limit. The `spice_catalog_` prefix distinguishes it from the per-dataset `spice_` slots, so a catalog slot and a same-named dataset slot can never collide.

The name is a pure function of the catalog `name`: it carries no instance, host, or process component, and Spice persists no slot identity of its own — the durable state is the PostgreSQL slot itself. Two consequences follow:

- **Restarts and reschedules reuse the slot.** Restarting the runtime, or rescheduling the catalog onto a different node, recomputes the identical name and resumes from the existing slot instead of orphaning it and re-snapshotting the catalog from scratch.
- **Two Spice instances cannot accelerate the same catalog.** PostgreSQL permits one consumer per replication slot, so before it starts streaming Spice checks whether the slot is already **actively** held. An absent slot is created by the per-table replication path; a present-but-inactive slot is reused; an actively-held slot fails the catalog to load with an error naming the slot and the consumer holding it.

Because a slot can also read as active immediately after the runtime's *own* ungraceful exit — PostgreSQL keeps the walsender marked active until `wal_sender_timeout` elapses — Spice waits for it to free before concluding another consumer owns it. The wait is the server's `wal_sender_timeout` plus a 5-second grace, polled once a second, capped at 3 minutes; when `wal_sender_timeout` is `0` (disabled) a 90-second budget is used instead, because the server will not time out the dropped consumer on its own.

:::warning
Run only one Spice instance per accelerated PostgreSQL catalog. Because the slot name is instance-independent, a second instance configured with the same catalog `name` competes for the same slot and fails to load rather than silently splitting the change stream.
:::

### Shared publication

The catalog's publication is built from the **eligible-table set**, one table at a
time (`CREATE PUBLICATION ... FOR TABLE`, then `ALTER PUBLICATION ... ADD TABLE`
for each additional table). It is never created `FOR ALL TABLES`. Three things
follow from that:

- **A skipped table is never a publication member.** A table with no usable CDC
  key is left out of the publication entirely, not merely ignored downstream — so
  PostgreSQL does not decode its changes into the catalog's WAL stream at all.
- **New tables arrive through catalog discovery, not the publication.** A table
  created in a selected schema after startup is not published retroactively; it is
  picked up by the periodic catalog refresh, which then adds it to the publication.
  A `FOR ALL TABLES` publication would have included it immediately, keyless or
  not.
- **The publication is created `WITH (publish_via_partition_root = true)`**, so a
  partitioned source table replicates as the single parent relation rather than as
  its individual partitions. This option requires PostgreSQL 13 or later — see
  [Prerequisites](../../../features/cdc/postgres-replication.md#postgresql-13).

Spice repairs `publish_via_partition_root` on a publication that predates it or
was created by hand, provided the Spice role owns the publication; when it does
not, the alter is skipped with a warning, which only matters if the catalog
contains partitioned tables.

### Table eligibility

Each discovered table is accelerated according to its PostgreSQL [`REPLICA IDENTITY`](https://www.postgresql.org/docs/current/sql-altertable.html#SQL-ALTERTABLE-REPLICA-IDENTITY), which determines the row identity available for change data capture:

- **`DEFAULT` with a primary key** — accelerated, keyed by the primary key.
- **`USING INDEX`** — accelerated, keyed by the nominated unique index.
- **`FULL`** — accelerated, but heavier: PostgreSQL logs the full old-row image on every `UPDATE`/`DELETE`, so a warning is logged. Prefer a primary key or `USING INDEX` where possible.
- **No usable CDC key** (`NOTHING`, a keyless `DEFAULT` or `FULL`, or an unusable identity index) — **skipped with an actionable warning** and left out of the catalog's namespace. The rest of the catalog still replicates; a single ineligible table never fails the whole catalog.

Use `include`/`exclude` to narrow scope and suppress the skip warning for tables you will handle another way (federation, or a per-dataset `refresh_mode: full`).

Views, materialized views, and foreign tables are **not replicated**. They have no `REPLICA IDENTITY`, so they cannot be CDC-accelerated at all — unlike a table with an unusable replica identity, which is at least reported as skipped. Each one is named in a warning at load and is absent from the accelerated catalog's namespace. Query them through a non-accelerated catalog or an individual dataset instead, or exclude them via the catalog's `include`/`exclude` patterns to suppress the warning. This is the one way an accelerated PostgreSQL catalog's namespace differs from the [relation types discovered](#discovered-relations) by an un-accelerated one.

The startup summary reports the accelerated tables broken down by the CDC key each one resolved to — primary key, `USING INDEX`, or `FULL` — alongside the skipped and excluded counts, and names the shared replication slot in use.

If **no** table is eligible, the catalog fails to load with an `ERROR` status rather than registering an empty catalog. The error names the excluded and skipped counts and the fix. Because discovery happens at startup, an empty result is treated as a configuration problem: either every table lacks a usable CDC key, or the `include`/`exclude` patterns matched nothing.

### Acceleration metrics

Each catalog refresh records the current table dispositions as gauges — see [Available Metrics](../../../features/observability/index.md#available-metrics):

| Metric                                    | Dimensions           | Meaning                                                                                     |
| ----------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------- |
| `catalog_acceleration_tables`             | `catalog`, `category` | Relations resolved into each disposition: `accelerated`, `skipped`, `excluded`, or `views_not_replicated`. |
| `catalog_acceleration_accelerated_tables` | `catalog`, `kind`     | Accelerated tables by the CDC key accelerating them: `primary_key`, `unique_index`, or `full`. |

They are gauges rather than counters because each refresh re-plans the whole namespace, so a value can rise or fall.

### Behavior

- Per-table-only acceleration concepts (`primary_key`, `on_conflict`, `indexes`, and other per-dataset overrides) are intentionally not configurable at the catalog level — they remain exclusively on an individual dataset's own `acceleration` block.
- While a table's acceleration is still bootstrapping, that table is reported as not-yet-present rather than being served through the source, so queries do not transparently fall back to the un-accelerated PostgreSQL table.

## Limitations

:::warning

- **`include`/`exclude` filter tables, not schemas.** Both are matched against `schema.table`. All non-system schemas are still enumerated as (possibly empty) schemas even when no tables match.
- **Partial discovery failures.** If discovery of a schema's tables fails, that schema is skipped with a warning rather than aborting the whole catalog load. On refresh, a transient per-schema failure falls back to the last-known-good state for that schema, so intermittent errors do not cause catalog flapping; a schema is only dropped for a cycle if it has never refreshed successfully. Total connectivity loss (a failed `list_schemas`) still fails hard.
- **Amazon Redshift — datashare and external tables are not discovered.** Discovery reads Redshift's _local_ catalog only (`information_schema.schemata` and `pg_catalog.pg_class`). Schemas and tables consumed from a datashare, and external schemas and tables (Redshift Spectrum), are absent from the local `pg_catalog` — Redshift exposes them only through its `svv_all_schemas` / `svv_all_tables` views, which the Catalog Connector does not query. Those relations do not appear in the catalog; register them as individual datasets with the [Redshift Data Connector](../../data-connectors/redshift.md) instead ([#12109](https://github.com/spiceai/spiceai/issues/12109)).
- **Amazon Redshift — metadata coverage.** Redshift is supported over the PostgreSQL wire protocol, but its `pg_catalog` coverage is partial and it does not enforce foreign keys, so table/column comment and foreign-key metadata are often unavailable. Tables present in the local catalog are still registered.
- **Read-only; per-table acceleration not configurable.** Catalog tables are read-only, and per-table `acceleration` blocks cannot be set on individually discovered tables. Catalog-wide CDC acceleration _is_ available for PostgreSQL — see [Catalog-Level CDC Acceleration](#catalog-level-cdc-acceleration).

:::

## Cookbook

There is a [cookbook recipe](https://github.com/spiceai/cookbook/tree/trunk/catalogs/postgres) demonstrating the PostgreSQL Catalog Connector with the TPC-H dataset.

The [PostgreSQL Catalog CDC Acceleration](https://github.com/spiceai/cookbook/tree/trunk/catalogs/postgres-cdc#readme) recipe demonstrates [Catalog-Level CDC Acceleration](#catalog-level-cdc-acceleration), which keeps a local copy of every discovered table current.

## Secrets

Spice integrates with multiple secret stores to help manage sensitive data securely. For detailed information on supported secret stores, refer to the [secret stores documentation](../../secret-stores/index.md). Additionally, learn how to use referenced secrets in component parameters by visiting the [using referenced secrets guide](../../secret-stores/index.md#using-secrets).
