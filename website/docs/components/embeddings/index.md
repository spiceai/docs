---
title: 'Embedding Models'
sidebar_label: 'Embeddings'
description: 'Describes how embedding models are used in Spice to convert text into numerical vectors for machine learning and search applications.'
image: /img/og/embeddings.png
sidebar_position: 6
pagination_prev: null
pagination_next: null
tags:
  - components
  - embeddings
  - models
  - search
---

Embedding models transform raw text into numerical vectors that machine learning models can use. Spice supports running embedding models locally or via hosted services such as OpenAI, Amazon Bedrock, Databricks MosaicAI, or [la Plateforme](https://console.mistral.ai/).

Embeddings enable vector-based and similarity search, such as document retrieval. For chat-based large language models, see [Model Providers](models).

Spice supports a variety of embedding model sources and formats:

| Name                       | Description                             | Status            | Format(s)                       |
| -------------------------- | --------------------------------------- | ----------------- | ------------------------------- |
| [`file`][file]             | Local filesystem                        | Release Candidate | Safetensors, PyTorch            |
| [`huggingface`][hf]        | Models hosted on HuggingFace            | Release Candidate | Safetensors, PyTorch            |
| [`openai`][openai]         | OpenAI (or compatible) LLM endpoint     | Release Candidate | OpenAI-compatible HTTP endpoint |
| [`azure`][azure]           | Azure OpenAI                            | Alpha             | OpenAI-compatible HTTP endpoint |
| [`google`][google]         | Google Vertex AI embedding models       | Alpha             | Vertex AI HTTP endpoint         |
| [`databricks`][databricks] | Models deployed to Databricks Mosaic AI | Alpha             | OpenAI-compatible HTTP endpoint |
| [`bedrock`][bedrock]       | Models deployed on Amazon Bedrock       | Alpha             | OpenAI-compatible HTTP endpoint |
| [`model2vec`][model2vec]   | Model2Vec static word embeddings        | Alpha             | Model2Vec format                |
| [`spiceai`][spiceai]       | Spice.ai Cloud Platform or another Spice runtime | Alpha    | OpenAI-compatible HTTP endpoint |

[file]: embeddings/local
[hf]: embeddings/huggingface
[model2vec]: embeddings/model2vec
[openai]: embeddings/openai
[azure]: embeddings/azure
[google]: embeddings/google
[databricks]: embeddings/databricks
[bedrock]: embeddings/bedrock
[spiceai]: embeddings/spiceai

## Overview

Spice provides three ways to handle embedding columns in datasets:

1. **[Just-in-Time (JIT) Embeddings](#jit-embeddings):** Embeddings are computed on demand during query execution, with no precomputation.
2. **[Accelerated Embeddings](#accelerated-embeddings):** Embeddings are precomputed and stored, enabling faster queries and searches.
3. **[Passthrough Embeddings](#passthrough-embeddings):** Pre-existing embeddings in the source dataset are used directly, with no additional computation.

## Configuring Embedding Models

Define embedding models in the `spicepod.yaml` file as top-level components.

Example configuration in `spicepod.yaml`:

```yaml
embeddings:
  - from: huggingface:huggingface.co/sentence-transformers/all-MiniLM-L6-v2
    name: all_minilm_l6_v2

  - from: openai:text-embedding-3-large
    name: xl_embed
    params:
      openai_api_key: ${ secrets:SPICE_OPENAI_API_KEY }

  - name: my_model
    from: file:model.safetensors
    files:
      - path: config.json
      - path: models/embed/tokenizer.json
```

Embedding models can be used via:

- An OpenAI-compatible [endpoint](../api/HTTP/post-embeddings)
- Augmenting a dataset with column-level [embeddings](../reference/spicepod/datasets#embeddings) for vector-based [search functionality](../features/search#vector-search)

### Configuring Embedding Columns on Datasets

To create vector embeddings for specific dataset columns, define them under `columns` in the `spicepod.yaml` file, within the `datasets` section.

Example configuration in `spicepod.yaml`:

```yaml
embeddings:
  - from: openai:text-embedding-3-large
    name: xl_embed
    params:
      openai_api_key: ${ secrets:SPICE_OPENAI_API_KEY }

datasets:
  - from: file:sales_data.parquet
    name: sales
    columns:
      - name: address_line1
        description: The first line of the address.
        embeddings:
          - from: xl_embed
            row_id: order_number
            chunking:
              enabled: true
              target_chunk_size: 256
              overlap_size: 32
```

See the [embeddings](../reference/spicepod/embeddings) and [datasets](../reference/spicepod/datasets#embeddings) reference for more details.

## Embedding Methods

### Just-in-Time (JIT) Embeddings {#jit-embeddings}

JIT embeddings are computed at query time. This is useful when precomputing is impractical (e.g., large or rarely queried datasets, or heavy prefiltering). To add a JIT embedding column, specify it in the dataset's column config.

```yaml
datasets:
  - name: invoices
    from: sftp://remote-sftp-server.com/invoices/2024/
    columns:
      - name: line_item_details
        embeddings:
          - from: my_embedding_model
    params:
      file_format: parquet
      sftp_user: ${secrets:SFTP_USER}
      sftp_pass: ${secrets:SFTP_PASS}

embeddings:
  # Or any model you like!
  - from: huggingface:huggingface.co/sentence-transformers/all-MiniLM-L6-v2
    name: my_embedding_model
```

### Accelerated Embeddings

To speed up queries, embeddings can be precomputed and stored in a [data accelerator](data-accelerators). Enable this by adding:

```yaml
acceleration:
  enabled: true
```

to the dataset configuration. All other data accelerator configurations are optional, but can be applied as per their respective [documentation](data-accelerators).

**Full example:**

```yaml
datasets:
  - name: invoices
    from: sftp://remote-sftp-server.com/invoices/2024/
    acceleration:
      enabled: true
    columns:
      - name: line_item_details
        embeddings:
          - from: my_embedding_model
    params:
      file_format: parquet
      sftp_user: ${secrets:SFTP_USER}
      sftp_pass: ${secrets:SFTP_PASS}
```

### Adding Embeddings to an Accelerated Dataset

An acceleration keeps the columns it was created with. After adding `embeddings` to a column of a dataset that is already accelerated, restart Spice. Reloading the Spicepod without a restart is not enough. What else is needed depends on the [`acceleration.mode`](../reference/spicepod/datasets#accelerationmode):

| `acceleration.mode`  | What to do                                                                                                                                                                                                                                                                      |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `memory` (default)   | Restart Spice. The acceleration is loaded from the source again, with the embeddings.                                                                                                                                                                                           |
| `file`               | Set [`on_schema_change: append_new_columns`](../reference/spicepod/datasets#on_schema_change) and [`refresh_on_startup: always`](../reference/spicepod/datasets#accelerationrefresh_on_startup), then restart Spice. The restart adds the columns, and the refresh fills them. |
| `file_update`        | Restart Spice. The acceleration is recreated with the embeddings.                                                                                                                                                                                                                |

This applies to datasets that reload every row, with `refresh_mode: full`.

For example, to add embeddings to a dataset that is accelerated to a file:

```yaml
datasets:
  - from: file:sales_data.parquet
    name: sales
    on_schema_change: append_new_columns
    acceleration:
      enabled: true
      mode: file
      refresh_on_startup: always
    columns:
      - name: address_line1
        embeddings:
          - from: my_embedding_model
            row_id: order_number

embeddings:
  - from: huggingface:huggingface.co/sentence-transformers/all-MiniLM-L6-v2
    name: my_embedding_model
```

A search of a dataset whose acceleration lacks the embeddings fails with an error such as `No field named address_line1_embedding` or `Search cannot be run on sales because it has no embeddings or full text search indexes`. With `mode: file` and `on_schema_change: append_new_columns`, but no refresh, the search succeeds and returns no results, because the stored rows are not embedded yet. A [refresh](../features/data-acceleration/data-refresh) of the dataset embeds them.

### Rows That Are Embedded

Spice applies a query's or a refresh's filters and `LIMIT` before it computes embeddings where it can, so the rows they discard cost no embedding requests. A filter that references only the dataset's own columns, and no embedding column, is applied before any embedding is computed: Spice passes the filter to the source where the source can use it, and applies the rest itself. When every filter on the scan is of this kind, a `LIMIT` is applied before embeddings are computed too, to each partition of the scan.

This covers a `WHERE` clause and `LIMIT` in [`refresh_sql`](../features/data-acceleration/data-refresh#refresh-sql), the [refresh data window](../features/data-acceleration/data-refresh#refresh-data-window), the time-column filter of an `append` refresh, and a filtered query on a dataset that is not accelerated. A filter that references an embedding column, or that cannot be evaluated during the scan, such as one that contains a subquery, is applied after embeddings are computed.

In v2.4.0 and earlier, rows that a source returned were embedded before a filter or `LIMIT` that the source applied only in part, or not at all, discarded them. For example, an `append` refresh could embed every row the source returned, not only the new rows it loaded.

### Passthrough Embeddings

If the dataset already contains embedding columns, Spice can use them for vector search and other embedding features. The schema must match that of Spice-generated embeddings (or be adapted with a [view](../reference/spicepod#views)).

**Example:**

A `sales` table with an `address` column and its embedding:

```shell
sql> describe sales;
+-------------------+-----------------------------------------+-------------+
| column_name       | data_type                               | is_nullable |
+-------------------+-----------------------------------------+-------------+
| order_number      | Int64                                   | YES         |
| quantity_ordered  | Int64                                   | YES         |
| price_each        | Float64                                 | YES         |
| order_line_number | Int64                                   | YES         |
| address           | Utf8                                    | YES         |
| address_embedding | FixedSizeList(                          | NO          |
|                   |   Field {                               |             |
|                   |     name: "item",                       |             |
|                   |     data_type: Float32,                 |             |
|                   |     nullable: false,                    |             |
|                   |     dict_id: 0,                         |             |
|                   |     dict_is_ordered: false,             |             |
|                   |     metadata: {}                        |             |
|                   |   },                                    |             |
|                   |   384                                   |             |
+-------------------+-----------------------------------------+-------------+
```

The same table if it was chunked:

```shell
sql> describe sales;
+-------------------+-----------------------------------------+-------------+
| column_name       | data_type                               | is_nullable |
+-------------------+-----------------------------------------+-------------+
| order_number      | Int64                                   | YES         |
| quantity_ordered  | Int64                                   | YES         |
| price_each        | Float64                                 | YES         |
| order_line_number | Int64                                   | YES         |
| address           | Utf8                                    | YES         |
| address_embedding | List(Field {                            | NO          |
|                   |   name: "item",                         |             |
|                   |   data_type: FixedSizeList(             |             |
|                   |     Field {                             |             |
|                   |       name: "item",                     |             |
|                   |       data_type: Float32,               |             |
|                   |     },                                  |             |
|                   |     384                                 |             |
|                   |   ),                                    |             |
|                   | })                                      |             |
+-------------------+-----------------------------------------+-------------+
| address_offset    | List(Field {                            | NO          |
|                   |   name: "item",                         |             |
|                   |   data_type: FixedSizeList(             |             |
|                   |     Field {                             |             |
|                   |       name: "item",                     |             |
|                   |     data_type: Int32,                   |             |
|                   |     nullable: false,                    |             |
|                   |     dict_id: 0,                         |             |
|                   |     dict_is_ordered: false,             |             |
|                   |     metadata: {}                        |             |
|                   |   },                                    |             |
|                   |     2                                   |             |
|                   |   ),                                    |             |
|                   | })                                      |             |
+-------------------+-----------------------------------------+-------------+
```

Passthrough embedding columns must still be defined in the `spicepod.yaml` file. The Spice instance must also have access to the same embedding model used to generate the embeddings.

```yaml
datasets:
  - from: sftp://remote-sftp-server.com/sales/2024.csv
    name: sales
    columns:
      - name: address
        embeddings:
          - from: local_embedding_model

embeddings:
  - name: local_embedding_model # The model originally used for this column
  ...
```

#### Requirements

To ensure compatibility, embedding columns must meet these requirements:

1. **Underlying Column:**
   - The original column must exist and be of `string` [Arrow data type](../reference/datatypes/accelerators).
2. **Naming Convention:**
   - The embedding column must be named `<column_name>_embedding` (e.g., `review_embedding` for a `review` column).
3. **Data Type:**
   - The embedding column must be:
     - `FixedSizeList[Float32 or Float64, N]` for unchunked data, where `N` is the embedding vector size.
     - `List[FixedSizeList[Float32 or Float64, N]]` for chunked data.
4. **Offset Column (for chunked data):**
   - If chunked, an offset column `<column_name>_offset` must exist with type `List[FixedSizeList[Int32, 2]]`, where each pair `[start, end]` maps a chunk to its text segment.
   - Example: `[[0, 100], [101, 200]]` means two chunks covering indices 0–100 and 101–200.

Following these guidelines ensures that the dataset's pre-existing embeddings are fully compatible with Spice.

## Advanced Configuration

### Chunking

Spice supports chunking large text columns before embedding, which is useful for [Document Tables](data-connectors#document-formats). Chunking helps return only the most relevant text during search. Configure chunking in the embedding config:

```yaml
datasets:
  - from: github:github.com/spiceai/spiceai/issues
    name: spiceai.issues
    acceleration:
      enabled: true
    columns:
      - name: body
        embeddings:
          - from: local_embedding_model
            chunking:
              enabled: true
              target_chunk_size: 512
```

The `body` column will be split into chunks of about 512 tokens, preserving sentence and semantic boundaries. See the [API reference](../reference/spicepod/datasets#columns-embeddings-chunking) for details.

#### Row Identifiers

The `row_id` field specifies which column(s) uniquely identify each row, similar to a primary key. This is important for chunked embeddings, so that operations (e.g., [`v1/search`](../api/HTTP/post-search)) can map multiple chunked vectors to a single row. Set `row_id` in `columns[*].embeddings[*].row_id`.

```yaml
datasets:
  - from: github:github.com/spiceai/spiceai/issues
    name: spiceai.issues
    acceleration:
      enabled: true
    columns:
      - name: body
        embeddings:
          - from: local_embedding_model
            chunking:
              enabled: true
              target_chunk_size: 512
            row_id: id
```

### Multi-Vector Embeddings

When the source column is `List<Utf8>` (or `LargeList<Utf8>`), Spice embeds each list element independently and produces a `List<FixedSizeList<Float32, N>>` column. This is the multi-vector (column-of-vectors) mode, useful for rows that carry several independent pieces of text such as tags, section headings, or historical queries.

```yaml
datasets:
  - from: file:products.parquet
    name: products
    acceleration:
      enabled: true
    columns:
      - name: tags              # List<Utf8>
        embeddings:
          - from: local_embedding_model
            aggregation: max
            max_elements_per_row: 64
```

The `aggregation` field controls how per-element similarities are combined into a per-row score during vector search. `max` (default) is ColBERT-style `MaxSim`; `mean` and `sum` are also supported. The `max_elements_per_row` field caps how many list elements are embedded per row (default `32`, hard limit `1024`). Multi-vector columns also support [ColBERT-style late-interaction search](../features/search/multi-vector#late-interaction-multi-query-search) via an array of query strings.

See [Multi-Vector Search](../features/search/multi-vector) for query usage and [`columns[*].embeddings[*]`](../reference/spicepod/datasets#columnsembeddings) for the full field reference.

import DocCardList from '@theme/DocCardList';

<DocCardList />
