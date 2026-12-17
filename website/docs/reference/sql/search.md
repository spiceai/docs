---
title: 'Search in SQL'
sidebar_label: 'Search'
description: 'Reference for search functions and filtering in Spice SQL.'
sidebar_position: 20
---

This section documents search capabilities in Spice SQL, including vector search, full-text search, and lexical filtering methods. These features help retrieve relevant data using semantic similarity, keyword matching, and pattern-based filtering.

## Table of Contents

- [Table of Contents](#table-of-contents)
- [Vector Search (`vector_search`)](#vector-search-vector_search)
  - [Usage](#usage)
    - [Example](#example)
  - [Multi-Query (Late-Interaction) Form](#multi-query-late-interaction-form)
- [Full-Text Search (`text_search`)](#full-text-search-text_search)
  - [Usage](#usage-1)
    - [Example](#example-1)
- [Full-Text Match Predicate (`text_match`)](#full-text-match-predicate-text_match)
- [Reciprocal Rank Fusion (`rrf`)](#reciprocal-rank-fusion-rrf)
  - [Usage](#usage-2)
    - [Examples](#examples)
- [Reranking (`rerank`)](#reranking-rerank)
- [Search Once per Row with `LATERAL`](#search-once-per-row-with-lateral)
- [Parameterized Search Queries](#parameterized-search-queries)
- [Lexical Search: LIKE, =, and Regex](#lexical-search-like--and-regex)
  - [LIKE (Pattern Matching)](#like-pattern-matching)
  - [= (Keyword/Exact Match)](#-keywordexact-match)
  - [Regex Filtering](#regex-filtering)
    - [Example](#example-2)

---

## Vector Search (`vector_search`)

Vector search retrieves records by semantic similarity using embeddings. It is ideal for finding related content even when exact keywords differ.

### Usage

```sql
SELECT id, _score
FROM vector_search(table, 'search query')
ORDER BY _score DESC
LIMIT 5;
```

:::note
The relevance column returned by `vector_search` and `text_search` is named `_score`. Earlier versions of these docs incorrectly referred to it as `score`; queries selecting `score` fail with `No field named score`.
:::

- `table`: Dataset name (required)
- `query`: Search text, or an array of strings for [multi-query](#multi-query-late-interaction-form) search (required)
- `column`: Column name (optional if only one embedding column; required when the table has multiple embedded columns)
- `limit`: Maximum results (optional). When omitted, the engine-defined maximum is used.
- `include_score`: Include relevance scores (optional, default `TRUE`)
- `distance_metric`: Similarity metric used to rank candidate vectors (optional, named argument). Supported values: `'cosine'` (default) and `'l2'` (negated Euclidean distance). `'dot'` is parsed but not yet wired through the scan path.
- `rank_weight`: Per-query ranking weight (optional, named argument). Only meaningful when `vector_search` is passed as a subquery to [`rrf`](#reciprocal-rank-fusion-rrf).

#### Filter Pushdown

`WHERE` predicates on base table columns (e.g., `created_at`, `product_category`) are pushed down as **pre-filters** — they are applied before the similarity ranking, so only matching rows are scored and returned. This means results reflect the top-K _within the filtered set_, not the top-K of the entire table filtered afterward.

Predicates on computed columns like `_score` are applied as post-filters after ranking.

#### Example

```sql
-- Filters on created_at are pushed down before ranking
SELECT review_id, rating, customer_id, body, _score
FROM vector_search(reviews, 'issues with same day shipping', 1500)
WHERE created_at >= to_unixtime(now() - INTERVAL '7 days')
ORDER BY _score DESC
LIMIT 2;
```

To override the similarity metric, pass `distance_metric` as a named argument:

```sql
SELECT id, body, _score
FROM vector_search(reviews, 'issues with shipping', distance_metric => 'l2')
ORDER BY _score DESC
LIMIT 10;
```

See [Vector-Based Search](../../features/search/vector-search) for configuration and advanced usage.

### Multi-Query (Late-Interaction) Form

When the target column is a [multi-vector column](../../features/search/multi-vector), `vector_search` also accepts an array of query strings. Each query is embedded independently and the per-row score is `Σ_q max_e cos(q, e)` — ColBERT-style late interaction. Passing an array to a scalar or chunked column returns an error. At most 32 query strings are accepted per call.

```sql
SELECT product_id, name, _score
FROM vector_search(products, ['hiking', 'waterproof', 'lightweight'], tags)
ORDER BY _score DESC
LIMIT 10;
```

---

## Full-Text Search (`text_search`)

Full-text search uses BM25 scoring to retrieve records matching keywords in indexed columns.

### Usage

```sql
SELECT id, _score
FROM text_search(table, 'search terms', col)
ORDER BY _score DESC
LIMIT 5;
```

- `table`: Dataset name (required)
- `query`: Keyword or phrase (required)
- `column`: Column to search (optional if the table has a single full-text index; required when multiple columns are indexed)
- `limit`: Maximum results (optional). Defaults to 1000, which is the maximum supported.
- `include_score`: Include relevance scores (optional, default `TRUE`)
- `rank_weight`: Per-query ranking weight (optional, named argument). Only meaningful when `text_search` is passed as a subquery to [`rrf`](#reciprocal-rank-fusion-rrf).

By default, `text_search` retrieves up to 1000 results. To request fewer, specify a smaller `limit`.

#### Filter Pushdown {#full-text-filter-pushdown}

With the built-in Tantivy engine, `WHERE` predicates on columns carried in the full-text index are pushed into the index scan as **pre-filters** — they are applied before the top-K limit, so the results are the top-K _within the filtered set_ rather than the filtered remainder of an unfiltered top-K. A predicate the index cannot apply is left to Spice's query engine above the scan, and one the index applies only approximately is re-checked there, so results are the same either way; only how many rows survive the limit changes.

```sql
-- state and additions are applied inside the index, before the limit of 5
SELECT id, title, _score
FROM text_search(doc.pulls, 'search keywords', body, 5)
WHERE state = 'open' AND additions > 100;
```

Filterable columns are the dataset's primary key (or [`full_text_search.row_id`](../spicepod/datasets#columnsfull_text_searchrow_id)) and any column declared with [`metadata.vectors`](../spicepod/datasets#columnsmetadatavectors), whose values are carried into the index alongside the searched text. Columns of a type the index cannot represent — dates and timestamps — are skipped, with a warning logged at startup naming the column.

Predicates that push down: `=`, `!=`, `<`, `<=`, `>`, `>=`, `BETWEEN`, `IN`, a prefix `LIKE 'x%'` on a string column, and `AND` / `OR` / `NOT` combinations of them. Predicates that do not, and are applied above the scan instead: anything on the searched text column itself (it is tokenized), on a floating-point column, or on a binary column; a case-insensitive or negated `LIKE`; an `IN` list containing `NULL`; and any comparison whose operands are not a column and a literal.

The Tantivy warm tier used with [`engine: elasticsearch`](../../features/search/full-text#warm-tier) is built without those extra columns — its schema is the primary key and `_score` alone — so only primary-key predicates push into it.

#### Example

```sql
SELECT id, title, _score
FROM text_search(doc.pulls, 'search keywords', body)
ORDER BY _score DESC
LIMIT 5;
```

See [Full-Text Search](../../features/search/full-text) for configuration and details.

---

## Full-Text Match Predicate (`text_match`)

`text_match(column, 'query')` is a scalar function that returns `true` for rows whose `column` matches a full-text query. It filters rows in a `WHERE` clause, so it combines with time ranges, other filters, joins, and `GROUP BY`:

```sql
SELECT "ScopeName", count(*) AS cnt
FROM otel_logs
WHERE text_match("Body", 'error failed -retry')
  AND "ServiceName" = 'frontend'
GROUP BY "ScopeName"
ORDER BY cnt DESC
LIMIT 20;
```

Unlike [`text_search`](#full-text-search-text_search), `text_match` does not score or rank rows and has no row limit, so a count or an aggregate sees every matching row. Use `text_search` to rank results by relevance, and `text_match` to filter.

### Arguments

- `column`: A string column (required). A column of another type fails with `text_match needs a string column as its first argument, but got <type>.`
- `query`: A non-null string literal in the full-text query syntax (required): terms, `+required` and `-excluded` terms, `"phrases"`, `AND`, `OR`, and `NOT`, and regular expressions as `<column>:/pattern/`. Terms without an operator are joined with `OR`, so `'error failed'` matches rows that contain either term. A query made only of excluded terms, such as `'-debug'`, matches the rows that do not contain them. A query that cannot be parsed is an error; unlike `text_search`, `text_match` does not fall back to a word search, because that would match a different set of rows. See [Query Syntax](../../features/search/full-text#query-syntax).

The column's text and the query terms are analyzed as the built-in engine analyzes them (see [Text Analysis](../../features/search/full-text#text-analysis)): lowercased and reduced to their English stem. When Spice reads from a column's index, the index's own analysis applies.

`text_match` works on any string column. When the column has a [full-text index](../../features/search/full-text#enabling-full-text-search), Spice reads the matching rows from the index instead of evaluating the query on each row, and pushes the rest of the `WHERE` clause into that scan. Spice uses the index only when all of the following hold:

- The call is a top-level `AND` condition of a `WHERE` clause, not inside `OR` or `NOT`, and not in a `SELECT` list.
- The `WHERE` clause holds one `text_match` call.
- The `WHERE` clause filters a table directly, optionally with an alias (`FROM logs AS l`), rather than a subquery or a join.
- The arguments are a column and a string literal.

Otherwise, Spice builds a temporary in-memory index for each batch of rows it scans, with the `en_stem` analysis. Both paths accept the same query syntax, and the index path is faster. They can return different rows in two cases:

- **A `NULL` value.** The in-memory path returns `NULL` for a row whose column is `NULL`, so the row never matches. With a query made only of excluded terms, the index path can match such a row. Add `AND <column> IS NOT NULL` to leave those rows out on both paths.
- **An index with older analysis.** A [persisted index](../../features/search/full-text#changing-the-configuration-of-a-persisted-index) built before stemming became the default keeps its original analysis, so moving a `text_match` call between the two paths, for example into an `OR`, can change which rows match. Delete the index directory so Spice rebuilds the index with the current analysis.

---

## Reciprocal Rank Fusion (`rrf`)

Reciprocal Rank Fusion (RRF) combines results from multiple search queries to improve relevance by merging rankings from different search methods. Advanced features include per-query ranking weights, recency boosting, and flexible decay functions.

### Usage

`rrf` is variadic and takes two or more search UDTF calls as arguments. Named parameters provide advanced control over ranking, recency, and fusion behavior.

:::info
The `rrf` function automatically adds a `_fused_score` column to the result set, which contains the combined relevance score from all input search queries. Results are sorted by `_fused_score DESC` by default when no explicit `ORDER BY` clause is specified.
:::

```sql
SELECT id, content, _fused_score
FROM rrf(
    vector_search(table, 'search query', rank_weight => 20),
    text_search(table, 'search terms', column),
    join_key => 'id',    -- explicit join key for performance
    k => 60.0            -- smoothing parameter
)
ORDER BY _fused_score DESC
LIMIT 10;
```

**Arguments:**

Note that `rank_weight` is specified as the last argument to either a `text_search` or `vector_search` UDTF call (as shown above). All other arguments can be specified in any order after the search calls (within an `rrf` invocation).

| Parameter           | Type             | Required | Description                                                                                                                                  |
| ------------------- | ---------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `query_1`           | Search UDTF call | Yes      | First search query (e.g., `vector_search`, `text_search`)                                                                                    |
| `query_2`           | Search UDTF call | Yes      | Second search query. `rrf` requires at least two subqueries.                                                                                 |
| `...`               | Search UDTF call | No       | Additional search queries (variadic)                                                                                                         |
| `join_key`          | String           | No       | Column name to use for joining subquery results. If omitted, the primary key is inferred from the underlying tables; otherwise rows are auto-hashed. |
| `k`                 | Float            | No       | Smoothing parameter for RRF scoring (default: 60.0)                                                                                          |
| `limit`             | Integer          | No       | Upper bound on the fused result set. Also propagated as a default limit to any nested search subquery that does not specify its own.         |
| `time_column`       | String           | No       | Column name containing timestamps for recency boosting                                                                                       |
| `recency_decay`     | String           | No       | Decay function: 'linear' or 'exponential' (default: 'exponential')                                                                           |
| `decay_constant`    | Float            | No       | Decay rate for exponential decay (default: 0.01)                                                                                             |
| `decay_scale_secs`  | Float            | No       | Time scale in seconds for decay (default: 86400)                                                                                             |
| `decay_window_secs` | Float            | No       | Window size for linear decay in seconds (default: 86400)                                                                                     |
| `rank_weight`       | Float            | No       | Per-query ranking weight (**specified within the individual search subquery call**)                                                          |

#### Filter Pushdown

`WHERE` predicates on base table columns (e.g., `review_date`, `product_category`) are pushed down into each nested search subquery as **pre-filters** — they are applied before ranking and fusion, so each subquery only considers matching rows. This means the fused results reflect the top-K _within the filtered set_, not a post-filtered slice of unfiltered rankings.

Predicates on computed columns like `_fused_score` are applied as post-filters after fusion.

```sql
-- review_date and product_category are pushed into each vector_search before ranking
SELECT review_id, review_headline
FROM rrf(
    vector_search(amazon_reviews, 'cannot exit the app', rank_weight => 20),
    vector_search(amazon_reviews, 'app not working', rank_weight => 10),
    join_key => 'review_id',
    k => 60.0
)
WHERE review_date > '2015-06-15' AND product_category = 'Mobile_Apps'
LIMIT 10;
```

#### Examples

**Basic Hybrid Search:**

```sql
-- Combine vector and text search for enhanced relevance
SELECT id, title, content, _fused_score
FROM rrf(
    vector_search(documents, 'machine learning algorithms'),
    text_search(documents, 'neural networks deep learning', content),
    join_key => 'id'  -- explicit join key for performance
)
WHERE _fused_score > 0.01
ORDER BY _fused_score DESC
LIMIT 5;
```

**Weighted Ranking:**

```sql
-- Boost semantic search over exact text matching
SELECT _fused_score, title, content
FROM rrf(
    text_search(posts, 'artificial intelligence', rank_weight => 50.0),
    vector_search(posts, 'AI machine learning', rank_weight => 200.0)
)
ORDER BY _fused_score DESC
LIMIT 10;
```

**Recency-Boosted Search:**

```sql
-- Exponential decay favoring recent content
SELECT _fused_score, title, created_at
FROM rrf(
    text_search(news, 'breaking news'),
    vector_search(news, 'latest updates'),
    time_column => 'created_at',
    recency_decay => 'exponential',
    decay_constant => 0.05,
    decay_scale_secs => 3600  -- 1 hour scale
)
ORDER BY _fused_score DESC
LIMIT 10;
```

**Linear Decay:**

```sql
-- Linear decay over 24 hours
SELECT _fused_score, content
FROM rrf(
    text_search(posts, 'trending'),
    vector_search(posts, 'viral popular'),
    time_column => 'created_at',
    recency_decay => 'linear',
    decay_window_secs => 86400
)
ORDER BY _fused_score DESC;
```

**How RRF works:**

- Each input query is ranked independently by score
- Rankings are combined using the formula: `RRF Score = Σ(rank_weight / (k + rank))`
- Documents appearing in multiple result sets receive higher scores
- The `k` parameter controls ranking sensitivity (lower = more sensitive to rank position)

**Advanced query tuning**:

- **Rank weighting**: Individual queries can be weighted using `rank_weight` parameter
- **Recency boosting**: When `time_column` is specified, scores are multiplied by a decay factor
  - **Exponential decay**: `e^(-decay_constant * age_in_units)` where age is in `decay_scale_secs`
  - **Linear decay**: `max(0, 1 - (age_in_units / decay_window_secs))`
- **Auto-join**: When no `join_key` is specified, `rrf` infers the primary key from the underlying tables; if none is available, rows are joined by an auto-generated row identifier. The identifier hashes the row's columns but not the search outputs `_score`, `_value`, and `_match` or embedding columns, which differ between subqueries for the same row, so a row that several chunked `vector_search` or `text_search` subqueries return is fused once and its scores are summed. Spice v2.4.3 and earlier include `_value` and `_match` in the hash, so such a row can appear more than once in the `rrf` result.

---

## Reranking (`rerank`)

Reranking reorders candidate results using a dedicated reranker model, a chat model (LLM-as-reranker), or a decision model for improved relevance. The input can be any search UDTF (`vector_search`, `text_search`, `rrf`) or a plain table.

### Usage

```sql
SELECT *
FROM rerank(
    <input>,
    document => 'column_name',
    model    => 'reranker_name',
    limit    => 10
)
```

**Arguments:**

| Parameter         | Type              | Required | Description |
| ----------------- | ----------------- | -------- | ----------- |
| `input`           | Table or UDTF     | Yes      | Input rows to rerank. Can be a search UDTF call (`vector_search`, `text_search`, `rrf`) or a table name. |
| `model`           | String            | No       | Name of a registered reranker, chat model, or decision model. A reranker is used as is; any other model reranks through the path `via` selects (see [Model Resolution](../../components/rerankers/llm.md#model-resolution)). Omit it only when exactly one such model is registered, in which case that one is used. With more than one registered, the query fails and `model` chooses between them. With none registered, the query fails whether or not `model` is given — no name can resolve until a reranker, chat model, or decision model is added to the Spicepod. |
| `document`        | String            | Yes      | Column containing the text to send to the reranker for scoring. |
| `query`           | String            | No       | Query string for relevance scoring. Auto-extracted from nested search UDTFs when omitted; required for bare-table inputs. |
| `limit`           | Integer           | No       | Maximum number of rows returned. It caps the **output** only and never shrinks the candidate pool, so every candidate is still scored by the reranker — narrow the inner search's own `limit` to reduce reranker calls. |
| `strategy`        | String            | No       | Reranking strategy: `'listwise'` or `'pointwise'`. The default is `'listwise'` on the chat path and `'pointwise'` on the decisions path. Ignored by dedicated rerankers. |
| `prompt_template` | String            | No       | Custom prompt template for LLM-as-reranker. Use `{query}` and `{document}` placeholders. Selects the chat path, so it implies `via => 'chat'`, and fails the query with `via => 'decisions'` or a model that has no chat completions. |
| `via`             | String            | No       | `'chat'` or `'decisions'`. Forces the chat (LLM-as-reranker) or decisions (one relevance question per candidate) path. When omitted, a model with a native decisions API reranks via decisions and any other model via chat. Not accepted for dedicated rerankers. |

#### Candidate Pool

`rerank` scores every row its input produces, so the input decides the reranker cost:

- **Nested search UDTF** — the inner UDTF's own `limit` bounds the candidate pool. `rerank`'s `limit` is not pushed into it, which is what lets the recall-then-rerank pattern pass a large inner `limit` and a small outer one.
- **Bare table** — there is no inner limit, so a fixed ceiling of **1000 candidate rows** is applied to the scan. A larger table is silently truncated to the first 1000 rows reaching the reranker; use a nested search UDTF, or a subquery with its own filter, when the table is bigger than that.

#### Query Auto-Propagation

When the input is a search UDTF (`vector_search`, `text_search`, or `rrf` wrapping search UDTFs), the query string is automatically extracted from the nested call. Single-string, `make_array(...)`, and `ARRAY[...]` query forms are all supported. For multi-query inputs, the first query string is used.

For bare-table inputs, `query` must be provided explicitly.

#### Examples

**Rerank hybrid search results:**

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

**Rerank a plain table with an explicit query:**

```sql
SELECT * FROM rerank(
    tickets,
    query    => 'auth failures',
    document => 'body',
    model    => 'voyage_rr',
    limit    => 5
);
```

**LLM-as-reranker with custom prompt:**

```sql
SELECT * FROM rerank(
    vector_search(kb, 'onboarding checklist', limit => 40),
    document        => 'content',
    model           => 'gpt_mini',
    strategy        => 'pointwise',
    prompt_template => 'Is this document useful for a new hire? Query: {query} Document: {document} Return only a JSON object of the form {"score": <number from 0 to 1>}.',
    limit           => 10
);
```

See [Reranking](../../features/search/rerank) for configuration, provider setup, and additional examples.

---

## Search Once per Row with `LATERAL` {#search-once-per-row-with-lateral}

A search table function can take its arguments from the rows of another relation with `CROSS JOIN LATERAL`. The function runs once for each row of the left relation, with that row's values:

```sql
SELECT q.term, s.id, s._score
FROM (VALUES ('fox'), ('dog')) AS q(term)
CROSS JOIN LATERAL text_search(docs, q.term) s;
```

Each row is its own search, even when two rows hold the same value. `CROSS JOIN LATERAL` drops a row whose search finds nothing. To keep such a row, with `NULL` in the search columns, use `LEFT JOIN LATERAL ... ON true`:

```sql
SELECT q.term, s.id
FROM (VALUES ('fox'), ('unicorn')) AS q(term)
LEFT JOIN LATERAL text_search(docs, q.term) s ON true;
```

`LATERAL` works with `vector_search`, `text_search`, and the other table functions Spice provides, including [user-defined table functions](../../features/functions/index.md). A view defined with `LATERAL` can be accelerated. In v2.4.x and earlier, a table function cannot take its arguments from a `LATERAL` join.

A column of the `LATERAL` input must be a direct argument of the outer table function. A nested table function call that reads one fails at planning, so `rrf(vector_search(docs, q.term), text_search(docs, q.term))` and a `rerank` over a search that reads `q.term` are refused with an error such as:

```text
rrf() cannot take a nested vector_search() call whose arguments read columns of the LATERAL input; pass vector_search() literal arguments
```

---

## Parameterized Search Queries

Arguments of `vector_search`, `text_search`, `rrf`, `rerank`, and other table functions accept query parameters such as `$1` and `$2`. A search string from user input can then be passed as a parameter value instead of being written into the SQL text. Pass the values in the `parameters` field of the HTTP [`/v1/sql`](../../api/HTTP/post-sql) endpoint, or with [Flight SQL parameter binding](./prepared_statements#flight-sql-parameter-binding):

```bash
curl -X POST http://localhost:8090/v1/sql \
  -H "Content-Type: application/json" \
  -d '{
    "sql": "SELECT id, title, _fused_score FROM rrf(vector_search(doc.pulls, $1), text_search(doc.pulls, $1, body)) LIMIT 10",
    "parameters": ["search keywords"]
  }'
```

Spice substitutes the parameter values into the table function arguments before it plans the query. Because the resulting plan holds those values, it is not stored in the [logical plan cache](../../features/caching#logical-plan-cache), and each execution plans the query again.

Parameters in table function arguments are not supported with SQL `PREPARE` and `EXECUTE`. In v2.4.0-rc.2 and earlier, a parameter in a table function argument fails at planning with an error such as `Second argument must be a query string`.

---

## Lexical Search: LIKE, =, and Regex

Spice SQL supports traditional filtering for exact and pattern-based matches:

### LIKE (Pattern Matching)

```sql
SELECT * FROM my_table WHERE column LIKE '%substring%';
```

- `%` matches any sequence of characters.
- `_` matches a single character.

### = (Keyword/Exact Match)

```sql
SELECT * FROM my_table WHERE column = 'exact value';
```

Returns rows where the column exactly matches the value.

### Regex Filtering

Spice SQL supports the PostgreSQL regex operators `~` (match), `~*` (case-insensitive match), `!~` (not match), and `!~*` (case-insensitive not match) — see [Operators](./operators#op_re_match). Alternatively, use scalar functions such as `regexp_like`, `regexp_match`, and `regexp_replace`. For details and examples, see the [Scalar Functions documentation](./scalar_functions#regular-expression-functions).

#### Example

```sql
SELECT * FROM my_table WHERE column ~ '^spice.*ai$';
-- Or, equivalently:
SELECT * FROM my_table WHERE regexp_like(column, '^spice.*ai$');
```

---

For more on hybrid and advanced search, see [Search Functionality](../../features/search) and [Vector-Based Search](../../features/search/vector-search)
