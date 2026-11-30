---
title: 'Constraints'
sidebar_label: 'Constraints'
sidebar_position: 2
description: 'Learn how to add/configure constraints on local acceleration tables in Spice.'
---

Constraints enforce data integrity in a database. Spice supports constraints on locally accelerated tables to ensure data quality and configure behavior for data updates that violate constraints.

Constraints are specified using [column references](#column-references) in the Spicepod via the `primary_key` field in the acceleration configuration. On Spice Cayenne, an [`indexes`](./indexes) entry with the value `unique` builds a read-path index and does not reject duplicate rows (see [Secondary indexes](../../components/data-accelerators/cayenne/index.md#secondary-indexes)).

Spice Cayenne keeps [one row per primary key](#one-row-per-primary-key-on-spice-cayenne). The deprecated `on_conflict` setting does not change that, as described in [Handling conflicts](#handling-conflicts).

Example Spicepod:

```yaml
datasets:
  - from: spice.ai/eth.recent_blocks
    name: eth.recent_blocks
    acceleration:
      enabled: true
      engine: cayenne
      primary_key: hash # Define a primary key on the `hash` column
```

## Column References

Column references can be used to specify which columns are part of the constraint. The column reference can be a single column name or a multicolumn key. A multicolumn key is a comma-separated list of column names, and the enclosing parentheses are optional.

Examples

- `number`: Reference a constraint on the `number` column
- `(hash, timestamp)`: Reference a constraint on the `hash` and `timestamp` columns
- `hash, timestamp`: The same multicolumn key, written without parentheses

### Column names

The names in a column reference are matched against the schema's field names as written — they are not SQL identifiers, so a name that SQL would read as a qualifier chain (`service.instance.id`) or reject outright (`sentry-environment`, `2xx_count`) is a single column name here and needs no special treatment.

A name may also be double-quoted the way SQL writes it. The quotes are not part of the name, and any whitespace or casing inside them is preserved:

- `service.instance.id` and `"service.instance.id"` both reference the same column
- `(time_unix_nano, "service.instance.id")`: A multicolumn key mixing both forms

A column whose name contains `,`, `;`, `:`, `(`, `)` or `"` cannot be referenced. Each of those characters separates fields in the strings a column reference is carried in, so such a name cannot be read back unambiguously; the runtime refuses it at load with a configuration error naming the column and the character, rather than silently splitting it.

### Primary key columns must be non-null

Every column named by `primary_key` must be populated in the incoming data. On the [Spice Cayenne](../../components/data-accelerators/cayenne) accelerator a batch carrying a null in any primary key column is rejected with an error naming the offending column(s), for example:

```text
Primary key column 'region' has null values. Every primary key column must be non-null: populate it in the source data, or set `primary_key` to columns that are always present.
```

Either populate the column in the source data, or choose a `primary_key` made only of columns that are always present.

## One row per primary key on Spice Cayenne

On the [Spice Cayenne](../../components/data-accelerators/cayenne/index.md) accelerator, a `primary_key` alone decides which version of a key is kept, with nothing else to configure. Cayenne is the [default engine](../../components/data-accelerators/index.md#default-engine), so this also applies to an acceleration that sets no `engine`. A refresh keeps:

| Dataset                                                                   | Version kept for a repeated key                                                                                   |
| ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `primary_key` and a `time_column` that is not part of the `primary_key`, with `refresh_mode: full` or `append` | The newest by `time_column`. On equal times, the version that arrived last. A `NULL` time is older than any time. |
| `refresh_mode: changes`                                                   | Each source change, applied in order.                                                                             |
| Any other dataset with a `primary_key`, such as one with no `time_column` or with the `time_column` in its `primary_key` | The version that arrived last.                                                                                    |

The rule applies to a key repeated within one write and to a key the table already stores. A SQL `INSERT` keeps the version that arrived last. Arrival order is not defined when a source is read in parallel, so set a [`time_column`](../../reference/spicepod/datasets.md#time_column) for a reproducible result. With `refresh_mode: append`, set [`refresh_append_overlap`](../../reference/spicepod/datasets.md#accelerationrefresh_append_overlap) to how late rows can arrive, so that a late update to an older row is re-read. Each Cayenne dataset with a `primary_key` logs its rule at load, for example:

```text
Dataset 'events' keeps one row per 'id': the newest by 'updated_at', or the version that arrived last when times are equal.
```

A refresh that orders versions by `time_column` fails when the rows it reads do not include that column. An `UPDATE` that would give a row a key another row keeps, or a `NULL` key, fails and changes nothing. See [Duplicate primary keys in one write](../../components/data-accelerators/cayenne/index.md#duplicate-primary-keys-in-one-write) for the full rules, the messages Cayenne logs, and the `dataset_acceleration_rows_superseded` metric.

Two configurations do not keep one row per key. [`cayenne_pk_conflict_detection: none`](../../components/data-accelerators/cayenne/index.md#parameters) turns off key resolution, so repeated keys are stored as written; registration refuses it on datasets that rewrite stored keys, such as `refresh_mode: changes` and durable write-back. A partitioned acceleration (`partition_by`) resolves keys within each partition, so a key that lands in two partitions is stored once in each unless every partition column is part of the `primary_key`.

## Handling conflicts

:::warning Deprecated
`acceleration.on_conflict` is deprecated and will be removed in Spice 3.0.
:::

Spice Cayenne, the only acceleration engine, does not use `on_conflict` to resolve keys. It keeps [one row per primary key](#one-row-per-primary-key-on-spice-cayenne), with the exceptions listed there, whatever `on_conflict` says, and the values `drop`, `upsert`, `upsert_dedup`, and `upsert_dedup_by_row_id` all behave the same. A dataset that sets `on_conflict` loads and logs a warning that names any change in which version of a key is kept:

```text
Dataset 'events' sets `acceleration.on_conflict`, which Cayenne no longer uses; `drop` kept the first version of a key, and now the newest by 'updated_at' is kept. Remove `on_conflict`. See: https://spiceai.org/docs/features/data-acceleration/constraints
```

Remove `on_conflict` from the dataset. See [`on_conflict` is deprecated](../../components/data-accelerators/cayenne/index.md#on_conflict-is-deprecated) for how Cayenne's behavior differs from what `on_conflict` did in Spice v2.3 and earlier. In v2.4, the `arrow` engine still applied an `on_conflict` `upsert` or `drop` on the primary key; v2.5 removes that engine (see [In-Memory Arrow Data Accelerator](../../components/data-accelerators/arrow/index.md)).

Change streams and [durable write-back](../../components/data-accelerators/cayenne/index.md#transactions) need only `primary_key`. `on_conflict` does not decide where a read-write dataset's writes go; set [`acceleration.write_mode: acceleration`](../../reference/spicepod/datasets.md#accelerationwrite_mode) to keep writes in the acceleration.

## Cookbook

- A cookbook recipe to enforce constraints on locally accelerated data in Spice. [Accelerated table data quality with constraint enforcement](https://github.com/spiceai/cookbook/tree/trunk/acceleration/constraints#readme)
