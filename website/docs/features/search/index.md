---
title: 'Search Functionality'
sidebar_label: 'Search'
description: 'Learn how Spice can search across datasets using database-native and vector-search methods.'
sidebar_position: 10
pagination_prev: null
pagination_next: null
tags:
  - search
  - features
  - models
---

import DocCardList from '@theme/DocCardList';

> 🎓 For a practical walkthrough, see the: [Amazon S3 Vectors with Spice](https://spice.ai/blog/amazon-s3-vectors-with-spice) engineering blog post.

Spice provides comprehensive search capabilities enabling developers to query datasets beyond traditional SQL, including semantic (vector-based) search, full-text keyword search, and hybrid search methods.

## Search Methods Overview

Spice supports multiple search methods:

- **Vector Search**: Semantic search using embeddings to retrieve data by meaning and similarity.
- **Multi-Vector Search**: Search over columns of vectors, including ColBERT-style late-interaction queries.
- **Full-Text Search**: Keyword-driven search optimized for text data retrieval.
- **Hybrid Search**: Combine multiple search methods using Reciprocal Rank Fusion (RRF) for improved relevance.
- **Reranking**: Reorder search results using dedicated reranker models or LLM-as-reranker for improved relevance.
- **SQL Search**: Traditional SQL queries for precise and structured searches.

### Vector Search

Vector search uses embeddings—numerical representations of data—to identify similar or related content based on semantic meaning.

**Requirements:**

- Configured data connectors or accelerators
- Defined embeddings for datasets

**Getting Started:**

- [Configure Embeddings](../components/embeddings)
- [Performing Vector Search](search/vector-search)

**Example SQL Vector Search:**

```sql
SELECT id, extra_column, _score
FROM vector_search(my_table, 'search query')
WHERE date_published > '2021-01-01'
ORDER BY _score DESC
LIMIT 5;
```

For complete SQL UDTF specifications, see [Vector-Based Search SQL UDTF](search/vector-search#sql-udtf).

### Multi-Vector Search

Multi-vector search operates on columns that store many vectors per row, such as per-tag or per-section embeddings. It also supports ColBERT-style late-interaction queries where the query itself is an array of strings.

**Requirements:**

- A list-typed source column (`List<Utf8>`) embedded with a multi-vector aggregation

**Getting Started:**

- [Multi-Vector Search Docs](search/multi-vector)

**Example SQL Multi-Vector Search:**

```sql
SELECT product_id, name, _score
FROM vector_search(products, ['hiking', 'waterproof'], tags)
ORDER BY _score DESC
LIMIT 10;
```

### Full-Text Search

Full-text search efficiently retrieves records matching specific keywords.

**Requirements:**

- Indexed columns within datasets

**Getting Started:**

- [Full-Text Search Docs](search/full-text)

**Example SQL Full-Text Search:**

```sql
SELECT id, extra_column, _score
FROM text_search(my_table, 'search terms')
WHERE date_published > '2021-01-01'
ORDER BY _score DESC
LIMIT 5;
```

For detailed SQL UDTF instructions, see [Full-Text Search SQL UDTF](search/full-text#searching-with-sql).

### Hybrid Search with RRF

Reciprocal Rank Fusion (RRF) combines results by merging rankings from multiple search methods to improve relevance. This is useful when neither vector search nor full-text search alone provides optimal results.

**Requirements:**

- Multiple search methods configured (vector, full-text, etc.)

**When to use hybrid search:**

- The query contains both semantic concepts and specific keywords.
- Results from a single method are missing relevant documents.
- Improved ranking is needed across diverse content types.

**Example SQL Hybrid Search:**

```sql
SELECT id, title, content, fused_score
FROM rrf(
    vector_search(documents, 'machine learning algorithms'),
    text_search(documents, 'neural networks deep learning', content),
    join_key => 'id'  -- join key for optimal performance
)
ORDER BY fused_score DESC
LIMIT 5;
```

For complete RRF syntax and parameters, see [Search SQL Reference](../reference/sql/search#reciprocal-rank-fusion-rrf).

### Reranking

Reranking reorders search results using a dedicated reranker model (Cohere, Voyage AI, Jina AI, a custom HTTP endpoint, or a local Hugging Face cross-encoder), any registered chat model as an LLM-as-reranker, or a [decision model](../large-language-models/decisions.md) such as TypeSafe Jev. This two-stage retrieve-then-rerank pattern improves relevance beyond initial retrieval scores.

**Requirements:**

- A registered reranker (in the `rerankers:` spicepod section), chat model, or decision model

**Getting Started:**

- [Reranking Docs](search/rerank)
- [Reranker Models](../../components/rerankers/index.md)

**Example SQL Rerank:**

```sql
SELECT * FROM rerank(
  rrf(
    vector_search(docs, 'delta lake time travel', limit => 50),
    text_search(docs, 'delta lake time travel', limit => 50)
  ),
  document => 'content',
  model    => 'cohere_rr',
  limit    => 10
);
```

For complete rerank syntax and parameters, see [Search SQL Reference](../reference/sql/search#reranking-rerank).

## Where indexes are built

Build full-text and vector indexes on the central acceleration tier, and let application sidecars answer repeats from the [search results cache](./caching) (`runtime.caching.search_results`). The in-memory full-text index is rebuilt on every start; a file-backed one is a separate directory and is not part of an [acceleration snapshot](./data-acceleration/snapshots#best-practices). See [Cluster-Sidecar](../deployment/architectures/cluster-sidecar).

## Search Results and Dataset Refresh

`POST /v1/search` results are stored in the [search results cache](../caching/index.md) (`runtime.caching.search_results`). A SQL query that calls `text_search` or `vector_search` is stored in the SQL results cache (`runtime.caching.sql_results`), like any other query. An accelerated refresh of a dataset evicts both: the search results for that dataset, and the SQL results that read it through `text_search` or `vector_search`, including a call in a subquery or a join. The next request after the refresh is a `MISS` that returns the refreshed rows. A client write to the dataset, such as `INSERT INTO`, evicts them too.

SQL that only scans the dataset, without a search function, keeps the documented behavior: a refresh does not evict it, and it is replaced once it ages past `item_ttl`. See [Cached Results and Dataset Refresh](../caching/index.md#cached-results-and-dataset-refresh).

- `rrf` and `rerank` results are never stored in the SQL results cache, so they always read the current data.
- A `LATERAL` call, such as `CROSS JOIN LATERAL text_search(docs, q.term)`, is not evicted by a refresh. It is replaced once it ages past `item_ttl`.

## Dataset Readiness

An accelerated dataset cannot be searched until its initial load completes. With the default [`ready_state: on_load`](../reference/spicepod/datasets#ready_state), searching a dataset that is still loading fails with the same error a SQL query returns:

```
Acceleration not ready; loading initial data for <dataset_name>
```

This applies to every search method — vector search (whether served just-in-time or from a vector index) and full-text search — so a partially-loaded index never answers with the subset that happens to have loaded so far. In v2.5.0-rc.1 and earlier, a SQL `text_search` call that a standalone local Tantivy full-text index answers, without an Elasticsearch tier, such as on a replica that is still loading, can return an empty result instead of this error when the index has no match.

When a search request does not name any datasets and instead sweeps every searchable dataset, a dataset that is not ready is excluded from the results rather than failing the whole request. Naming that dataset explicitly returns the error above.

Datasets configured `ready_state: on_registration` or `ready_state: on_schema_resolved` are unaffected: they remain searchable while the accelerator loads, served from the federated source. Datasets accelerated with `refresh_mode: caching` are also exempt, as they serve queries without an initial load.

<DocCardList />

## Cookbook

- A cookbook recipe to combine full-text and vector search with Reciprocal Rank Fusion (RRF). [Hybrid Search & Real Time Indexing](https://github.com/spiceai/cookbook/tree/trunk/search#readme)
- A cookbook recipe to create embeddings for GitHub files and search them with vector search. [Searching GitHub Files](https://github.com/spiceai/cookbook/tree/trunk/search_github_files#readme)
- A cookbook recipe to store embeddings in Amazon S3 Vectors and run similarity search. [Amazon S3 Vectors Engine with Spice.ai](https://github.com/spiceai/cookbook/tree/trunk/vectors/s3#readme)
