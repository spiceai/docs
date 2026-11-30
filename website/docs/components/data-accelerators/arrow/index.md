---
title: 'In-Memory Arrow Data Accelerator'
sidebar_label: 'In-Memory Arrow Data Accelerator'
description: 'The In-Memory Arrow data accelerator is deprecated in v2.4 and removed in v2.5. Migrate Arrow accelerations to Spice Cayenne.'
sidebar_position: 2
pagination_next: null
tags:
  - data-accelerators
---

> **Deprecated in v2.4**: The `arrow` acceleration engine was deprecated in v2.4 and removed in v2.5. See the [v2.4 docs](https://github.com/spiceai/docs/blob/trunk/website/versioned_docs/version-2.4.x/components/data-accelerators/arrow/index.md) for documentation of this feature.

A dataset or view that sets `acceleration.engine: arrow` fails to load, with or without `partition_by`, and the other components in the Spicepod load normally:

```text
Failed to load dataset 'orders': the acceleration engine `arrow` is no longer supported as of v2.5 and cannot be used. Set `acceleration.engine: cayenne`, or remove `engine` to use the default, which is `cayenne`, then delete the old engine's acceleration files and snapshots. See: https://spiceai.org/docs/components/data-accelerators/cayenne/migration
```

Spice does not switch an Arrow acceleration to Cayenne on its own. An Arrow acceleration is in memory, which is Cayenne's default `mode`, so setting `acceleration.engine: cayenne`, or removing `engine`, is usually the whole change. Remove the Arrow parameters `arrow_sort_columns` and `hash_index` from `acceleration.params`; Cayenne does not read them. To keep rows sorted, use Cayenne [`sort_columns`](../cayenne/performance.md#sorted-data-and-segment-pruning).

Some configurations that Arrow loaded fail to load on Cayenne. [Migrating to Spice Cayenne](../cayenne/migration.md) lists them and covers each step, including `partition_by` in `mode: memory`, which Cayenne refuses, and a [Debezium push ingest](../../../features/cdc/debezium-ingest.md) dataset without `primary_key`.

An Arrow acceleration holds its data only in memory, so it leaves no files to delete. An Arrow acceleration with `write_mode: acceleration`, or with `refresh_mode: append` or `changes`, can hold rows its source does not have, and a migrated acceleration starts empty and loads from the source. Check [Step 1 of the migration guide](../cayenne/migration.md#step-1-check-whether-the-acceleration-can-be-rebuilt) before upgrading.

Apache Arrow remains Spice's in-memory data format: Arrow files as a source (`file_format: arrow`), Arrow Flight, and Arrow data types are not affected.
