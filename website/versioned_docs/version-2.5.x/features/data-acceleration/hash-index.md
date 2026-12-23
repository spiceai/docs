---
title: 'Hash Index for Arrow Acceleration'
sidebar_label: 'Hash Index'
sidebar_position: 3
description: 'The Arrow hash index is removed in v2.5 with the arrow acceleration engine. Use Spice Cayenne indexes for point lookups.'
pagination_next: null
---

> **Deprecated in v2.4**: The hash index belonged to the `arrow` acceleration engine, which was deprecated in v2.4 and removed in v2.5. See the [v2.4 docs](https://github.com/spiceai/docs/blob/trunk/website/versioned_docs/version-2.4.x/features/data-acceleration/hash-index.md) for documentation of this feature.

A dataset or view that sets `acceleration.engine: arrow` fails to load in v2.5 (see [In-Memory Arrow Data Accelerator](../../components/data-accelerators/arrow/index.md)), so no acceleration builds a hash index. The `hash_index` parameter is not read by [Spice Cayenne](../../components/data-accelerators/cayenne/index.md); remove it from `acceleration.params`.

For point lookups on Cayenne, set an [`indexes`](./indexes.md) entry on the lookup column or columns. A `primary_key` alone does not create an index on Cayenne. See [Secondary indexes](../../components/data-accelerators/cayenne/index.md#secondary-indexes) and [Point Lookups and Random Access](../../components/data-accelerators/cayenne/index.md#point-lookups-and-random-access).
