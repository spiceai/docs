---
title: 'Caching'
sidebar_label: 'Caching'
description: 'Learn how to use Spice in-memory caching'
sidebar_position: 3
pagination_prev: null
pagination_next: null
tags: [caching]
---

Spice supports in-memory caching for SQL query results and search results, which are both enabled by default when querying or searching via the HTTP (`/v1/sql`, `/v1/search`) and Arrow Flight APIs.

Results caching improves performance for repeated requests and non-accelerated results, such as refresh data returned [on zero results](data-acceleration/data-refresh#behavior-on-zero-results).

The cache uses a [least-recently-used (LRU)](https://en.wikipedia.org/wiki/Cache_replacement_policies#LRU) replacement policy. You can configure the cache to set an item expiration duration, which defaults to 1 second.

```yaml
version: v1
kind: Spicepod
name: app

runtime:
  caching:
    sql_results:
      enabled: true
      max_size: 1GiB # Default 128 MiB
      item_ttl: 1m # Default 1s
      stale_while_revalidate_ttl: 30s # Default 0s (disabled)
    search_results:
      enabled: true
      max_size: 1GiB # Default 128 MiB
      item_ttl: 1m # Default 1s
```

## `caching` Parameters

| Parameter name   | Optional | Description                                                                                                                                                                  |
| ---------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sql_results`    | Yes      | Enabled by default. Configures the Runtime cache for results from SQL queries. See the [SQL Results Parameters](#cachingsql_results-parameters) for cache parameter details. |
| `search_results` | Yes      | Enabled by default. Configures the Runtime cache for results from searches. See the [Common Caching Parameters](#common-caching-parameters) for cache parameter details.     |
| `embeddings`     | Yes      | Enabled by default. Configures the Runtime cache for embeddings requests. See the [Common Caching Parameters](#common-caching-parameters) for cache parameter details.       |

## Common Caching Parameters

Every cache type (`sql_results`, `search_results`, `embeddings`) supports the following parameters:

| Parameter name      | Optional | Default  | Description                                                                                                                                                                                                  |
| ------------------- | -------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `enabled`           | Yes      | `true`   | Defaults to `true`.                                                                                                                                                                                          |
| `max_size`          | Yes      | `128MiB` | Maximum cache size. Defaults to `128MiB`.                                                                                                                                                                    |
| `eviction_policy`   | Yes      | `lru`    | Cache replacement policy when the cache reaches `max_size`. Defaults to `lru`. Supports `lru` (Least Recently Used), `lfu` (Least Frequently Used), and `tiny_lfu` (Window TinyLFU, higher hit rate for skewed access patterns). See [Choosing an `eviction_policy`](#choosing-an-eviction_policy). |
| `item_ttl`          | Yes      | `1s`     | Cache entry expiration duration (Time to Live). Defaults to 1 second.                                                                                                                                        |
| `hashing_algorithm` | Yes      | `xxh3`   | Selects which hashing algorithm is used to hash the cache keys when storing the results. Defaults to `xxh3`. Supports `xxh3`, `ahash`, `siphash`, `blake3`, `xxh64`, or `xxh128`. `xxh32` is deprecated.                   |
| `engine`            | Yes      | -        | Ignored. Accepted so existing spicepods still load. See [The `engine` parameter](#the-engine-parameter).                                                                                                    |

### Choosing an `eviction_policy`

All three caches store entries in a sharded in-memory cache with 16 shards. `eviction_policy` decides which entry leaves a shard when the cache reaches `max_size`:

- **`lru` (default):** Evicts the least recently used entry. Suited to recency-biased traffic, such as streaming or time-windowed reads.
- **`lfu`:** Evicts the entry with the fewest hits, found by walking the whole shard. Suited to a stable set of keys that is read far more often than the rest and must survive a burst of one-off queries.
- **`tiny_lfu`:** Window TinyLFU. A small admission window feeds a segmented LRU main region, and a frequency sketch decides whether a new entry displaces an existing one. The general-purpose choice for mixed database, search, and analytics workloads.

`caching_policy` is accepted as an alias for `eviction_policy`.

### The `engine` parameter

`engine` is accepted for compatibility with existing spicepods and is ignored. SQL results, search results, and embeddings caches always use the sharded cache described above, whatever `engine` is set to. `engine: pingora` no longer selects the Pingora cache and logs a one-time warning at startup:

```
The `engine` cache setting is ignored at runtime; SQL, search, and embeddings caches always use the Spice sharded-cache backend (`engine: pingora` no longer selects Pingora). Remove `engine` from the spicepod, or leave it for compatibility. See: https://spiceai.org/docs/features/caching
```

`engine: moka` is accepted without a warning, but it does not preserve Moka's eviction or timing behavior. Remove `engine` from the spicepod, and use `eviction_policy` to choose eviction behavior.

The search results and embeddings caches name the shard count in their startup lines:

```
Initialized search results cache; max size: 128.00 MiB, item ttl: 1s, shards: 16
```

A table invalidation walks every shard to evict the entries that read the table, so its cost is
proportional to the number of cached entries. The walk runs on a blocking thread, not on the query
runtime. SQL results are invalidated only by client writes, dataset reload, dataset unload, and
the view, catalog, and function changes listed in
[Cached Results and Definition Changes](#cached-results-and-definition-changes); an accelerated
refresh leaves them to expire by age. See
[Cached Results and Dataset Refresh](#cached-results-and-dataset-refresh). Search results are also
invalidated by refreshes, and search result invalidations always evict entries.

### Serving repeated lookups

For a high-throughput lookup path:

- Compare `eviction_policy: tiny_lfu` and `lfu` with the default `lru` using `results_cache_hit_ratio`.
- Set `encoding: zstd` on `sql_results` when cached payloads are large. See [Choosing an `encoding`](#choosing-an-encoding).

When memory is tight, give `sql_results.max_size` room for the hot working set before shrinking the Cayenne [segment and footer caches](../components/data-accelerators/cayenne/performance#cache-tuning) below a useful set. A segment cache smaller than the segments a lookup reads mostly misses; the results cache can still answer the repeated query. After the change, read `results_cache_evictions` by `reason`: `size` is capacity pressure, `invalidated` is a client write, dataset reload, or unload, `expired` is `item_ttl`. Pair that with `results_cache_hit_ratio`.

## `caching.sql_results` Parameters

In addition to the common caching parameters, `sql_results` also supports additional parameters:

| Parameter name               | Optional | Default | Description                                                                                                                                                                                                           |
| ---------------------------- | -------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cache_key_type`             | Yes      | `plan`  | Determines how cache keys are generated. Defaults to `plan`. `plan` uses the query's logical plan, while `sql` uses the raw SQL query string.                                                                         |
| `encoding`                   | Yes      | `none`  | Compression algorithm for cached results. Defaults to `none`. Supports `none` or `zstd`.                                                                                                                              |
| `stale_while_revalidate_ttl` | Yes      | `0s`    | Duration to serve stale cache entries while revalidating in the background. When set to a non-zero value, entries past `item_ttl` and within this extra window are served stale while one background revalidation replaces them. Defaults to `0s` (disabled). See [Stale-While-Revalidate](#stale-while-revalidate). |
| `warmup`                     | Yes      | `disabled` | Whether to warm the cache after a restart. `disabled` or `on_first_refresh`. See [Warming the Cache After a Restart](#warming-the-cache-after-a-restart). |

### Choosing a `cache_key_type`

- **`plan` (Default):** Uses the query's logical plan as the cache key. This approach matches semantically equivalent queries, even if their SQL syntax differs. However, it requires query parsing, which introduces some overhead.
- **`sql`:** Uses the raw SQL string, together with the type and value of each bound parameter, as the cache key. This method provides faster lookups but requires exact string matches. Queries with dynamic functions, such as `NOW()`, may produce unexpected results because the cache key changes with each execution. Use `sql` only when query results are predictable and consistent.

Use `sql` for the lowest latency with identical queries that do not include dynamic functions. Use `plan` for greater flexibility and semantic matching of queries.

## Choosing a `hashing_algorithm`

The hashing algorithm determines how cache keys are hashed before being stored, impacting both lookup speed and protection against potential DOS attacks.

- **`xxh3` (Default):** Uses the [XXH3](https://cyan4973.github.io/xxHash/) algorithm for hashing the cache keys. XXH3 is a fast, non-cryptographic hash algorithm that provides high performance and good distribution. It is suitable for scenarios where speed is critical and cryptographic security is not required.
- **`siphash`:** Uses the SipHash1-3 algorithm for hashing the cache keys, the [default hashing algorithm of Rust](https://github.com/rust-lang/rust/commit/db1b1919baba8be48d997d9f70a6a5df7e31612a). This hashing algorithm is a secure algorithm that implements verified protections against ["hash flooding"](https://v8.dev/blog/hash-flooding) denial of service (DoS) attacks. Reasonably performant, and provides a high level of security.
- **`ahash`:** Uses the [AHash](https://github.com/tkaitchuck/ahash) algorithm for hashing the cache keys. The AHash algorithm is a [high quality](https://github.com/tkaitchuck/aHash/blob/master/compare/readme#Quality) hashing algorithm, and has claimed resistance against hashing DoS attacks. AHash has higher performance than SipHash1-3, especially when used with `cache_key_type: plan`.
- **`blake3`:** Uses the [BLAKE3](https://github.com/BLAKE3-team/BLAKE3) cryptographic hash function. BLAKE3 is a fast, parallelizable hash function that provides cryptographic security while maintaining high performance. It is suitable for scenarios requiring both speed and cryptographic guarantees.
- **`xxh64`, `xxh128`:** Variants of the XXH hashing algorithm with different output sizes. These algorithms offer a balance between speed and collision resistance, with larger hash sizes providing better collision resistance at the cost of performance.
- **`xxh32`:** Deprecated, and will be removed in a future release. A runtime that sets it logs a warning at startup. Use `xxh3` instead. A cache key is a 64-bit hash, and a 32-bit hash would leave half of it unused, so `xxh32` builds its keys with XXH64, the same as `xxh64`.

Use `xxh3` (the default) for its superior speed in most scenarios. Use `ahash`, `xxh64` or `xxh128` for reduced collision probability when caching a large number of queries. Use `blake3` when cryptographic security is required. Use `siphash` when protection against hash flooding attacks is a priority.

### Choosing an `encoding`

The encoding algorithm determines how cached results are compressed in memory, trading CPU for memory efficiency. Currently supported for SQL results only.

- **`none` (Default):** Stores query results uncompressed. Uses more memory but has zero compression overhead. Best for small result sets or when memory is not a constraint.
- **`zstd`:** Uses the [Zstandard compression algorithm](https://facebook.github.io/zstd/) to compress cached query results. Provides high compression ratios (often 50-90% reduction) with fast decompression speeds. Recommended when caching large result sets to maximize cache capacity.

Use `zstd` when maximizing cache efficiency is important, especially for large queries that would otherwise quickly fill the cache. Use `none` for the lowest latency when memory is not constrained.

### What Counts Against `max_size`

`max_size` bounds what the cache **holds**, not the raw size of the results that went into it. Each entry is charged for the Arrow buffers it owns, plus a per-buffer allowance for the allocator rounding and array metadata around each one, plus a fixed per-entry allowance for the store's own bookkeeping — its entry record, key handle and hash-table slot, none of which is reachable from the cached value itself. A five-column single-row result is eight or more separate buffers, so on the small, high-cardinality results most worth caching this fixed overhead, not the row data, is the larger half of the entry.

Two components are deliberately **not** charged to any entry: a result's Arrow schema and the set of input tables it read. Both are shared process-wide across every entry of the same shape, so charging each entry for a private copy would bill one allocation thousands of times over. They are reported separately instead — see [Shared Entry Components](#shared-entry-components).

That exclusion makes `max_size` an **entry budget, not a ceiling on cache memory**. The shared pools hold real memory that no entry is billed for, so a workload presenting enough distinct shapes can exceed `max_size` by the size of those allocations — the runtime reports the residual rather than enforcing it.

Alert on both halves: `results_cache_size_bytes` is the figure `max_size` is enforced against, and `schema_interner_value_bytes` + `schema_interner_overhead_bytes` + `table_set_interner_value_bytes` + `table_set_interner_overhead_bytes` are the memory outside it. Total cache memory is the sum.

### Results That Cannot Be Cached

An uncompressed (`encoding: none`) SQL results-cache entry must own the memory it holds. Some sources hand the runtime a result resting on memory they own themselves — a driver's result chunk imported over FFI, an Arrow Flight message body sliced out of a gRPC frame — and an entry over such a result would pin the producer's whole chunk while being billed only for the buffers it declares, so `max_size` could not bound it.

The runtime therefore copies each result off the producer's memory before storing it, then checks whether the copy succeeded rather than predicting it from the column types. A result that still rests on memory it does not own is **declined**: nothing is stored, no error is returned to the caller, and a repeat of the same query re-executes instead of hitting the cache. The check is per result, so the same query can be cacheable against one source and declined against another.

Entries written with `encoding: zstd` are exempt — they keep the serialized bytes and drop the arrays, so they own everything they hold.

When a background [stale-while-revalidate](#stale-while-revalidate) revalidation is declined for this reason it is reported as `results_cache_swr_revalidations{outcome="unboundable"}`, and the previous entry is left in place to be served stale until it expires.

While a cacheable SQL result streams to the client, the runtime keeps a copy of its batches to store when the stream ends. That copy is charged to the query memory pool, [`runtime.query.memory_limit`](../../reference/spicepod/runtime#runtimequerymemory_limit). When the pool cannot hold it, the copy is dropped and the result is not cached; the query still returns every row. Under memory pressure, large results therefore go uncached more often, and they compete with joins and sorts for the same pool. In v2.4.3 and earlier, the copy was not counted against the limit, so concurrent cacheable queries with large results could go over `memory_limit`. A copy dropped this way is not reported as `unboundable`; the runtime logs it at `DEBUG` level.

## Warming the Cache After a Restart

A restarted runtime starts with an empty SQL results cache, so the first queries after a deploy or a crash all miss. Setting `warmup: on_first_refresh` records the queries the runtime serves and replays them after the next restart, so the cacheable results of the replays that succeed are already cached when the runtime reports ready. A replay goes through the same cache as a live query, so a result the cache [declines](#results-that-cannot-be-cached) is not stored by warmup either. A replay that times out or fails is skipped, so its results are not cached until a live query runs it.

```yaml
runtime:
  caching:
    sql_results:
      enabled: true
      warmup: on_first_refresh
```

Warmup works in two phases:

1. **Record.** The runtime remembers the first 10 distinct query *shapes* it caches and persists them. A shape is the query's logical plan with each equality-filter value replaced by a placeholder, so `WHERE id = 1` and `WHERE id = 2` are one shape. Only the first 10 are kept, not the 10 most frequent.
2. **Replay.** After a restart, once each accelerated dataset with `refresh_mode: full` or `refresh_mode: append` completes its first refresh, the runtime runs one `SELECT DISTINCT` over the shape's filtered columns and replays the shape once for each returned combination of values, until the cache is full. A shape with several equality filters is replayed only with value combinations that exist together in the dataset, not every possible pairing. Later refreshes do not warm the cache again.

While the replay runs, datasets stay not ready, so [`/v1/ready`](../api/HTTP/ready) does not report ready on a cold cache. Each replayed query is bounded by [`runtime.query.timeout`](../reference/spicepod/runtime#runtimequerytimeout), or 1 minute when that is unset; a query that exceeds it is skipped with a warning. Warmup bypasses query admission, so it does not compete with user queries for concurrency slots. It runs on the refresh thread pool, unless [`runtime.params.dedicated_thread_pool`](../reference/spicepod/runtime#dedicated-thread-pools) is `disabled`.

The first start with warmup enabled has no recorded shapes, so it records only. The restart after that is the first one that warms the cache.

Warmup has the following requirements and limits:

- `enabled` must be `true`.
- `cache_key_type` must be `plan` (the default). `warmup: on_first_refresh` with `cache_key_type: sql` fails Spicepod validation and the runtime does not start, because a warmed entry keyed by raw SQL can never match a live query. The error reads ``invalid spicepod: `runtime.caching.sql_results.warmup: on_first_refresh` requires `cache_key_type: plan` (or the default).``
- Only queries in the public cache namespace are recorded. Queries from authenticated principals, which are cached [per principal](#per-principal-cache-isolation), are not recorded or replayed.
- Only datasets with `refresh_mode: full` or `refresh_mode: append` gate the replay. Datasets with other refresh modes, such as `changes` or `caching`, are not waited for, so when no `full` or `append` refresh remains, the replay starts immediately.
- Queries that read the `runtime` schema (for example, `runtime.task_history`) and DML, DDL, and statement plans are never recorded.
- A shape with no equality filters is recorded and replayed as-is, whatever other tables it reads. A shape with equality filters is recorded only when its filters can be refilled from a single table: it is not recorded when its equality filters span more than one table (for example, filters on both sides of a join), bind the same column more than once, sit under an `OR`, or filter a subquery rather than a table. Such queries are still cached normally; they are only left out of warmup.
- Each shape is replayed for at most 1,024 distinct key combinations.

### Where recorded shapes are stored

By default, the recorded shapes are written to `.spice/data/results_cache_warmup.json` on the local disk. To keep them across replicas or across ephemeral containers, set [`runtime.state`](../reference/spicepod/runtime#runtimestate) to a shared object store:

```yaml
runtime:
  state:
    location: s3://my-bucket/spice-state
    params:
      s3_region: us-east-1
      s3_auth: iam_role
  caching:
    sql_results:
      enabled: true
      warmup: on_first_refresh
```

The shapes are written to `results-cache/results_cache_warmup.json` below the location's path, which is `spice-state/results-cache/results_cache_warmup.json` in the bucket for this example. See [Runtime state layout](../../reference/spicepod/runtime.md#runtime-state-layout).

If the object store fails to initialize, the runtime logs a warning and writes the shapes to the local file instead.

## Logical Plan Cache

Separately from the result caches above, the runtime keeps a small cache of **logical plans**, so a repeated query skips parsing and planning even when its results are not cached. It is not part of the `caching` configuration and has no `enabled` flag: it is installed on every runtime, whatever `sql_results`, `search_results` and `embeddings` are set to.

| | |
| --- | --- |
| Configurable | No — always on |
| Capacity | 512 plans |
| Entry lifetime | 1 hour from insertion |
| Key | The SQL text — **not** the bound parameter values |
| Hashing algorithm | [`sql_results.hashing_algorithm`](#choosing-a-hashing_algorithm) |

Four consequences are worth knowing:

- A parameterized query has **one** cached plan however many value tuples are sent through it. Planning happens against the placeholders and the values are bound into the plan afterwards, so the plan does not depend on them; keying on them would give each tuple its own entry and fill the 512 slots with copies of a single query.
- The values still key the **results**. Two executions of the same SQL text with different parameter values share the cached plan and remain separate [`sql_results`](#cachingsql_results-parameters) cache entries, so each returns its own rows.
- `sql_results.hashing_algorithm` is read even when `sql_results.enabled` is `false`, because the plan cache borrows it. It is the one `sql_results` setting that still has an effect with the results cache switched off.
- Bypassing the results cache does not bypass the plan cache. A query sent with `cache-control: no-cache` re-executes, but it is still planned from the cached plan if one is present, and still populates the plan cache if one is not.

The cache is dropped wholesale — every entry, not only the affected ones — whenever something a plan was built against changes:

- a dataset or a view is registered, updated, or removed;
- a spicepod hot reload changes the set of registered [`functions`](../../reference/spicepod/functions.md);
- a spicepod hot reload replaces a [`catalog`](../../reference/spicepod/catalogs.md) — one whose declaration changed, or one whose name a provider is already registered under. Re-registering a catalog builds a fresh provider under the same name, and a plan holds the table source it was planned against;
- a periodic [Unity Catalog](../../components/catalogs/unity-catalog/index.md) or [Databricks](../../components/catalogs/databricks.md) catalog refresh replaces or removes a table;
- an accelerated table's schema evolves, in place or by recreation.

A reload that adds a catalog name nothing was registered under invalidates nothing — no cached plan can have resolved a table in it — and a reload that changes no catalog leaves the cache intact.

A plan is otherwise held for its full hour, so a change made outside these paths is not picked up until the entry expires.

## Per-Principal Cache Isolation

When [authentication](../api/auth) is enabled, all cache layers (SQL results, search results, and caching-mode acceleration storage) are automatically scoped per principal. Each authenticated caller has an isolated cache namespace — one caller's cached output is never served to a different caller.

| Scenario | Cache namespace |
| --- | --- |
| Auth disabled or anonymous request | `public` — all callers share the cache |
| Authenticated principal (e.g., API key) | Per-principal — isolated by a hash of the principal's identity |
| Background / system tasks (e.g., SWR revalidation) | Inherits the originating principal's namespace |

There are no user-facing knobs to disable isolation. Scope follows authentication presence by construction.

:::warning[Breaking change for caching accelerator]
The caching accelerator storage schema gains an internal `__spice_cache_namespace` column. Existing accelerator storage from earlier versions must be deleted (e.g., remove the `duckdb_file`, drop the backing table) before upgrading. The runtime errors with a clear message at startup if it encounters a non-extended schema.

The SQL results cache and search cache are in-memory and require no migration.
:::

## Cached Responses

Responses from HTTP APIs include headers that indicate the cache status and scope:

| Cache            | Status Header                 | Scope Header                    |
| ---------------- | ----------------------------- | ------------------------------- |
| `sql_results`    | `Results-Cache-Status`        | `Results-Cache-Scope`           |
| `search_results` | `Search-Results-Cache-Status` | `Search-Results-Cache-Scope`    |

The status header indicates the cache status:

| Header value         | Description                                                                                                                              |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `HIT`                | The query result was served from the cache.                                                                                              |
| `MISS`               | The cache was checked, but the result was not found.                                                                                     |
| `BYPASS`             | The cache was bypassed for this query (e.g., when `cache-control: no-cache` is specified).                                               |
| `STALE`              | An entry past `item_ttl` was served while the cache is being revalidated in the background (when `stale_while_revalidate_ttl` is set to a non-zero duration). |
| _header not present_ | The cache did not apply to this query (e.g., when caching is disabled or querying a system table).                                       |

The scope header indicates the cache namespace:

| Scope value | Description |
| --- | --- |
| `shared` | The cache entry is in the public namespace (auth disabled or anonymous). |
| `user` | The cache entry is scoped to the authenticated principal. When the scope is `user`, the response also includes `Vary: Authorization`. |
| `system` | The cache entry is in the system/background namespace. |

### Examples

#### Cached Response

```bash
$ curl -XPOST -i http://localhost:8090/v1/sql -d 'select * from taxi_trips limit 1;'
HTTP/1.1 200 OK
content-type: text/plain; charset=utf-8
results-cache-status: HIT
results-cache-scope: shared
vary: origin, access-control-request-method, access-control-request-headers
content-length: 416
date: Thu, 13 Feb 2025 03:05:39 GMT
```

#### Uncached Response

```bash
$ curl -XPOST -i http://localhost:8090/v1/sql -d 'select * from taxi_trips limit 1;'
HTTP/1.1 200 OK
content-type: text/plain; charset=utf-8
results-cache-status: MISS
results-cache-scope: shared
vary: origin, access-control-request-method, access-control-request-headers
content-length: 416
date: Thu, 13 Feb 2025 03:13:19 GMT
```

#### Bypassed Cache with `cache-control: no-cache`

```bash
$ curl -H "cache-control: no-cache" -XPOST -i http://localhost:8090/v1/sql -d 'select * from taxi_trips limit 1;'
HTTP/1.1 200 OK
content-type: text/plain; charset=utf-8
results-cache-status: BYPASS
vary: origin, access-control-request-method, access-control-request-headers
content-length: 416
date: Thu, 13 Feb 2025 03:14:00 GMT
```

#### Stale Cache Response (Stale-While-Revalidate)

```bash
$ curl -XPOST -i http://localhost:8090/v1/sql -d 'select * from taxi_trips limit 1;'
HTTP/1.1 200 OK
content-type: text/plain; charset=utf-8
results-cache-status: STALE
vary: origin, access-control-request-method, access-control-request-headers
content-length: 416
date: Thu, 13 Feb 2025 03:15:30 GMT
```

## Cache Control

You can control caching behavior for specific requests using HTTP headers. The `Cache-Control` header helps skip the cache for a request while caching the results for subsequent requests.

### Stale-While-Revalidate

The `stale_while_revalidate_ttl` parameter configures a grace period during which stale cache entries continue to be served while a background revalidation runs. This technique reduces latency for end users by serving cached data immediately, even after `item_ttl` expires, while the system fetches fresh data asynchronously.

An entry's age counts from when the query that produced it started, not from when its result was stored. The start time is taken before the cache lookup and before any wait for a query worker, so time spent queued counts toward `item_ttl`. A result that is already older than `item_ttl + stale_while_revalidate_ttl` when its query finishes is not stored.

When `stale_while_revalidate_ttl` is set to a non-zero value:

1. Cache entries are served normally until `item_ttl` expires.
2. After `item_ttl` expires but before `item_ttl + stale_while_revalidate_ttl` expires, the stale entry is served immediately with a `STALE` cache status.
3. Simultaneously, a background task revalidates the cache entry. Revalidation is single-flighted per key, so concurrent requests for the same key start one query and are all served stale.
4. Once the background revalidation stores its result, subsequent requests receive the new data. The replacement's age counts from when the revalidation query started, so it returns `HIT` while that age is within `item_ttl`. A revalidation that runs longer than `item_ttl` stores a result that is already stale, and one that runs longer than `item_ttl + stale_while_revalidate_ttl` is discarded.
5. After `item_ttl + stale_while_revalidate_ttl` expires, the entry is no longer served and the next request results in a `MISS`.

If a revalidation fails or its result is discarded, the previous result keeps being served until `item_ttl + stale_while_revalidate_ttl`, then becomes a miss. `results_cache_swr_revalidations` reports the failure.

At most a quarter of the query admission limit, and at least one, background revalidations run at once: a quarter of [`runtime.query.max_concurrent_queries`](../../reference/spicepod/runtime#runtimequerymax_concurrent_queries), or, when it is unset or `0`, a quarter of the default the runtime sizes from its CPU entitlement. A stale hit that arrives while that many revalidations are running is still served from the cache, with `STALE`, but starts no revalidation; the entry stays stale, a later stale hit revalidates it, and `results_cache_stale_swr_count` counts the skip. A revalidation that has not finished 5 minutes after the stale hit that started it is cancelled, which frees its slot, and is reported as `results_cache_swr_revalidations{outcome="timed_out"}`. The cancellation also ends a revalidation query that is still waiting for query admission or planning, so it does not run after its deadline. The cancellation applies only to that revalidation; other queries continue.

In v2.4.1 and earlier, a burst of stale hits on many different queries started one revalidation per query, with no limit and no deadline, and client queries that arrived after the burst waited behind them.

#### Example Configuration

```yaml
runtime:
  caching:
    sql_results:
      enabled: true
      item_ttl: 10s
      stale_while_revalidate_ttl: 10s
```

With this configuration:

- Cache entries are served fresh for 10 seconds after their query started.
- Between 10 and 20 seconds, stale entries are served while being revalidated in the background.
- After 20 seconds, the entry is a miss if it has not been revalidated.

This approach is particularly useful for queries that take significant time to execute, providing a better user experience by reducing perceived latency while keeping data reasonably fresh.

:::warning[Conflict with Caching Accelerator SWR]
When using a dataset with `refresh_mode: caching`, you cannot configure both the results cache's `stale_while_revalidate_ttl` and the caching accelerator's `caching_stale_while_revalidate_ttl` for the same dataset. These parameters control similar behavior at different layers.

Choose one approach:

- **Results cache SWR**: Configure `runtime.caching.sql_results.stale_while_revalidate_ttl` for SQL query results caching
- **Caching accelerator SWR**: Configure `acceleration.params.caching_stale_while_revalidate_ttl` for [HTTP-based dataset caching](data-acceleration/refresh-modes/caching)

:::

### Cached Results and Dataset Refresh

An accelerated dataset refresh does not invalidate cached SQL results. This applies to every refresh mode, including `changes` (CDC), and to [retention](data-acceleration/data-refresh#retention-policy) passes. A refresh invalidates the [logical plan cache](#logical-plan-cache), the search results cache, and the SQL results that read the dataset through `text_search` or `vector_search` (see [Search Results and Dataset Refresh](../search/index.md#search-results-and-dataset-refresh)), but any other cached SQL result is replaced only once it ages past `item_ttl`: the next request is a `MISS` when `stale_while_revalidate_ttl` is unset, or is served `STALE` while a background revalidation runs when it is set. Because entries were stored at different times, they expire at different times, so the queries that replace them are spread out rather than all arriving at the moment of a refresh.

A result can therefore reflect the data from before a refresh for up to `item_ttl` as a `HIT`, and for up to `item_ttl + stale_while_revalidate_ttl` as `STALE`. Set `item_ttl` to how long a result may be served after it was computed. To have results follow each refresh closely, set `item_ttl` to about the refresh interval or less.

For a lookup that reads an accelerated dataset through the results cache, the worst case is about one refresh interval, plus the time that refresh takes, plus `item_ttl`, when each refresh succeeds. With `stale_while_revalidate_ttl` set, a stale result can add that duration as well. The acceleration can be as old as the interval plus the refresh, and the cache can keep a result computed from that data until `item_ttl` expires. Shorten the refresh interval, which reads the source more often, or lower `item_ttl`, when that bound is too loose. While the source is unavailable, Spice keeps serving the acceleration it already has ([Serving an Existing Acceleration While the Source Is Unavailable](../data-acceleration/data-refresh.md#serving-an-existing-acceleration-while-the-source-is-unavailable)). A results-cache miss then recomputes from that same data. Lowering `item_ttl` only shortens how long one computed result is reused. It does not make the acceleration newer.

:::warning[Migrating from earlier releases]
In earlier releases, including v2.3.x and `v2.4.0-rc.1`, each accelerated refresh, CDC batch, and retention pass invalidated the cached SQL results that read the dataset: it evicted them, or, with a non-zero `stale_while_revalidate_ttl`, marked them stale as of the refresh. A deployment that set a long `item_ttl` (for example `48h`) and relied on refreshes to keep results current now serves results up to `item_ttl` old. Lower `item_ttl` to the staleness the application can accept. The default `item_ttl` of `1s` is unaffected in practice.
:::

Client writes still evict dependent results immediately, so a client reads its own writes. These are SQL DML statements such as `INSERT INTO`, Arrow Flight `DoPut`, Flight SQL updates, and transactions. A result whose query started before such a write to a table it read is never served, even inside the `stale_while_revalidate_ttl` window. When the write lands while the query is still running, the query returns its result to the caller but the result is not cached.

A dataset **reload** invalidates the results cached from its previous contents: a hot reload, or any other re-registration of a dataset, invalidates them both when the reload starts and again once the new registration is in place, so a query that began mid-reload cannot store a result from the previous contents. It invalidates the [logical plan cache](#logical-plan-cache) too. If the invalidation cannot be recorded the reload still completes, and the runtime warns that queries may be answered from the previous contents until they expire.

Removing a dataset, for example by deleting it from a Spicepod the runtime watches, evicts every result cached from it, whatever `stale_while_revalidate_ttl` is set to, and drops the logical plan cache. A repeat of an earlier query then fails with `table '...' not found`, under either `cache_key_type`.

:::note[Expiry from memory still counts from storage]
The cache removes an entry from memory `item_ttl + stale_while_revalidate_ttl` after it was stored, while servability counts from when its query started. An entry can therefore stay in memory, unserved, for about as long as its query ran. A lookup that finds such an entry counts as a miss.
:::

### Cached Results and Definition Changes

A change to a definition that cached results were computed from clears every cached SQL result, together with the [logical plan cache](#logical-plan-cache). The following changes clear both caches:

- a [view](../../reference/spicepod/views.md) is updated or removed;
- a Spicepod hot reload replaces a [`catalog`](../../reference/spicepod/catalogs.md), either one whose declaration changed or one whose name a provider is already registered under;
- a Spicepod hot reload changes the set of registered [`functions`](../../reference/spicepod/functions.md);
- a periodic [Unity Catalog](../../components/catalogs/unity-catalog/index.md) or [Databricks](../../components/catalogs/databricks.md) catalog refresh replaces or removes a table.

A cached result records the tables a view reads, not the view itself, so the cache cannot find the entries that read through a changed view and clears all of them. A query that started before the clear does not store its result, even when it reads no table. After a view is updated, a repeat of an earlier query returns the result of the new definition. After a view is removed, the repeat fails because the view no longer exists.

In earlier releases, including v2.4.x, updating or removing a view and replacing a catalog cleared only the logical plan cache. A query on an updated view could return the previous definition's result, and with `cache_key_type: sql` a removed view could still answer, until the cached result aged past `item_ttl`, or past `item_ttl + stale_while_revalidate_ttl` when `stale_while_revalidate_ttl` is set.

### HTTP/Flight API

The following endpoints support the standard HTTP [`Cache-Control` header](https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Cache-Control):

- SQL query (HTTP and Arrow Flight)
- Search (HTTP)

The following `Cache-Control` directives are supported:

| Directive                                                                                                  | Description                                                                                                                                                                                                                                        |
| ---------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`no-cache`](https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Cache-Control#no-cache)             | Skips the cache for the current request but caches the results for future requests.                                                                                                                                                                |
| [`min-fresh`](https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Cache-Control#min-fresh)           | Specifies the minimum time (in seconds) that a cached response must remain fresh. For example, `min-fresh=60` serves a cached SQL result only while its age is less than `item_ttl` minus 60 seconds. A `min-fresh` request is never served a stale entry and never starts a background revalidation; when no entry qualifies, the query runs. |
| [`max-stale`](https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Cache-Control#max-stale)           | Indicates the client will accept a stale response. An optional value in seconds specifies the maximum staleness accepted. For example, `max-stale=30` accepts responses stale for up to 30 seconds. It can only narrow what the cache serves: an entry older than `item_ttl + stale_while_revalidate_ttl` is never served, so with `stale_while_revalidate_ttl` unset, `max-stale` cannot return an entry past `item_ttl`. A stale entry served this way returns `STALE` and starts a background revalidation. |
| [`only-if-cached`](https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Cache-Control#only-if-cached) | Returns only cached responses. On a SQL query whose result is not cached, the query is not run: the HTTP API returns `504 Gateway Timeout`, as [RFC 9111 §5.2.1.7](https://www.rfc-editor.org/rfc/rfc9111#section-5.2.1.7) specifies, and Arrow Flight returns `FAILED_PRECONDITION`. |

A `no-cache` request stores its result under the key a plain request with the same headers reads: the logical plan by default, the SQL text with `cache_key_type: sql`, or the request's `Spice-Cache-Key`. When that result is stored, the next plain request for the same query is served it. A `no-cache` request does not remove the existing entry, so when its result is not stored, for example because the query memory pool cannot hold its copy (see [Results That Cannot Be Cached](#results-that-cannot-be-cached)), plain requests keep being served the existing entry until it expires. In v2.4.1 and earlier, a `no-cache` request stored its result under the SQL text key, so with the default `cache_key_type: plan` later plain requests kept being served the older entry.

When a request sets more than one directive, only one applies, in this order of precedence: `no-cache`, `only-if-cached`, `min-fresh`, then `max-stale`.

In v2.4.1 and earlier, the SQL results cache ignored `min-fresh` and `only-if-cached`: a `min-fresh` request could be served an entry that expired sooner than it asked for, or a stale one within the `stale_while_revalidate_ttl` window, and an `only-if-cached` request that missed ran the query against the source.

#### HTTP Example

```bash
# Default behavior (uses cache)
curl -XPOST http://localhost:8090/v1/sql -d 'SELECT 1'

# Skip cache for this query, but cache the results for future queries
curl -H "cache-control: no-cache" -XPOST http://localhost:8090/v1/sql -d 'SELECT 1'

# Only use cached response if it will be fresh for at least 30 more seconds
curl -H "cache-control: min-fresh=30" -XPOST http://localhost:8090/v1/sql -d 'SELECT 1'

# Accept cached responses that are stale for up to 60 seconds, within item_ttl + stale_while_revalidate_ttl
curl -H "cache-control: max-stale=60" -XPOST http://localhost:8090/v1/sql -d 'SELECT 1'

# Only return cached responses, fail if cache miss
curl -H "cache-control: only-if-cached" -XPOST http://localhost:8090/v1/sql -d 'SELECT 1'
```

#### Arrow FlightSQL Example

The following example skips the cache for a specific query using FlightSQL in Rust:

```rust
let sql_command = arrow_flight::sql::CommandStatementQuery {
    query: "SELECT 1".to_string(),
    transaction_id: None,
};
let sql_command_bytes = sql_command.as_any().encode_to_vec();

let mut request = FlightDescriptor::new_cmd(sql_command_bytes).into_request();

request
  .metadata_mut()
  .insert("cache-control", "no-cache");

// Send the request
```

The cache can be controlled using JDBC properties. For example,

```java
Properties props = new Properties();
props.setProperty("cache-control", "no-cache");
Connection conn = DriverManager.getConnection("jdbc:arrow-flight-sql://localhost:50051", props);
```

### `spice` CLI

The `spice sql` and `spice search` commands accept a `--cache-control` flag, which takes `cache` (the default) or `no-cache`:

```bash
# Default behavior (use cache if available)
spice sql
# Same as above
spice sql --cache-control cache
# Skip cache for this query, but cache the results for future queries
spice sql --cache-control no-cache

# Default behavior (use cache if available)
spice search
# Same as above
spice search --cache-control cache
# Skip cache for this search, but cache the results for future searches
spice search --cache-control no-cache
```

:::note

`--cache-control` chooses between normal cache behavior (`cache`) and bypassing the cache
lookup for this request (`no-cache`, which still stores the result for later requests). It
does not accept the other `Cache-Control` directives: `spice search` rejects any value
other than `cache` or `no-cache`, and `spice sql` silently falls back to `cache`. To use
`min-fresh`, `max-stale`, or `only-if-cached`, send the `Cache-Control` header directly
against the HTTP or Arrow Flight API.

:::

## Custom Cache Keys

Set the `Spice-Cache-Key` header to add a custom key to a request's cache entry. A custom key partitions entries; it does not replace the request's own key. Spice hashes the custom key together with:

- for SQL queries, the raw SQL text and the type and value of each bound parameter;
- for search requests, the full search request.

When the header is set, Spice looks up the entry before planning, so `caching.sql_results.cache_key_type` does not apply to that request. The raw SQL text is used as is, the same text `cache_key_type: sql` keys on.

As a result:

- Requests with the same custom key, the same SQL text, and the same parameters share one entry.
- A different query, or the same query with a different parameter value or parameter type, gets its own entry, even under the same custom key.
- Queries that differ only in whitespace, formatting, or form (for example, two semantically equivalent queries) do not share an entry. To share one, send the same SQL text.
- Entries cached with a custom key never collide with entries cached without one, and a custom key never shares entries across principals.

In Spice v2.4.3 and earlier, the SQL text key covered the parameter values but not their types, so a query could be served the cached result of the same SQL text bound to a value of another type with the same bits, such as an `Int64` and a `Float64`, or to a `NULL` of another type.

There is no option to make a custom key the whole cache key, so different queries cannot be made to share one result.

:::info[Info]
A valid cache key consists of up to 128 alphanumeric characters (and the characters `-` and `_`).
:::

### HTTP Example

The first request under a custom key is a cache miss:

```bash
$ curl -i -XPOST http://localhost:8090/v1/sql -H"spice-cache-key: users_spiceai" -d "select * from users where org_id = 1;"
HTTP/1.1 200 OK
content-type: application/json
results-cache-status: MISS
vary: Spice-Cache-Key
...

[{"id":1,"org_id":1,"name":"Jane","email":"jane@spice.ai"},{"id":2,"org_id":1,"name":"Sarah","email":"sarah@spice.ai"}]
```

The same SQL text under the same key is a cache hit:

```bash
$ curl -i -XPOST http://localhost:8090/v1/sql -H"spice-cache-key: users_spiceai" -d "select * from users where org_id = 1;"
HTTP/1.1 200 OK
content-type: application/json
results-cache-status: HIT
vary: Spice-Cache-Key
...

[{"id":1,"org_id":1,"name":"Jane","email":"jane@spice.ai"},{"id":2,"org_id":1,"name":"Sarah","email":"sarah@spice.ai"}]
```

A different query under the same key is its own entry, so it is a miss and returns its own result:

```bash
$ curl -i -XPOST http://localhost:8090/v1/sql -H"spice-cache-key: users_spiceai" -d "select * from users where split_part(email, '@', 2) = 'spice.ai';"
HTTP/1.1 200 OK
content-type: application/json
results-cache-status: MISS
vary: Spice-Cache-Key
...
```

The same holds for parameterized queries. With one `Spice-Cache-Key`, `SELECT count(*) FROM t WHERE x > $1` with `$1 = 7` and with `$1 = 8` are two entries.

:::warning[Changed behavior]
In earlier releases the custom key was the whole cache key. Different queries sent with the same `Spice-Cache-Key` shared one entry and returned whichever result was cached first. Clients that relied on this to share a result across equivalent queries now get a miss for each distinct SQL text. Send the same SQL text to share an entry.
:::

## Metrics

Cache metrics can be monitored using the [Prometheus-compatible Metrics Endpoint](observability). The following metrics are available for each cache type:

| Metric                   | Type    | Description                                                |
| ------------------------ | ------- | ---------------------------------------------------------- |
| `*_cache_max_size_bytes` | Gauge   | Maximum configured cache size in bytes.                    |
| `*_cache_requests`       | Counter | Total number of cache lookup requests.                     |
| `*_cache_hits`           | Counter | Total number of cache hits.                                |
| `*_cache_misses`         | Counter | Total number of cache misses.                              |
| `*_cache_items_count`    | Gauge   | Current number of items in the cache.                      |
| `*_cache_size_bytes`     | Gauge   | Current cache size in bytes.                               |
| `*_cache_evictions`      | Counter | Total number of entries removed from the cache, split by a `reason` label. |
| `*_cache_hit_ratio`      | Gauge   | Current cache hit ratio (hits / total requests).           |
| `*_cache_stale_swr_count` | Counter | Stale-while-revalidate background refreshes skipped because a revalidation was already in flight or the concurrent revalidation limit was reached. |
| `*_cache_swr_background_query_count` | Counter | Background queries triggered to revalidate a stale entry. |

`*_cache_evictions` carries a `reason` label with one of three values:

| `reason`      | Meaning                                                                        |
| ------------- | ------------------------------------------------------------------------------ |
| `size`        | The cache exceeded `max_size` and reclaimed an entry.                          |
| `expired`     | The entry outlived `item_ttl`.                                                 |
| `invalidated` | An invalidation dropped the entries that read a table, counted once per entry dropped. For SQL results, only a client write, dataset reload, or unload invalidates, except that an accelerated refresh also invalidates the results read through `text_search` or `vector_search`. For search results, an accelerated refresh also invalidates. |

`invalidated` is a separate label value so that client writes do not mask cache pressure: an alert on cache pressure should watch `size` and `expired`. For the SQL results cache, an accelerated refresh produces `invalidated` evictions only for results read through `text_search` or `vector_search`, because refreshes leave other cached results to expire by age.

Every cache counter is published at zero when the runtime starts, so a counter that has not yet fired still appears in a scrape as a zero series rather than being absent.

The SQL results cache additionally emits three counters covering [table invalidation](#cached-results-and-dataset-refresh) and stale-while-revalidate:

| Metric                                 | Labels    | Description                                                                                                                                                                    |
| -------------------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `results_cache_stale_rejections`       | `reason`  | Lookups that found an entry but refused to serve it because a client write, dataset reload, or unload changed a table it read after its query started, or because a refresh changed a table it read through `text_search` or `vector_search`. Also counted in `results_cache_misses`. An entry that is only too old is an ordinary miss, not a rejection. |
| `results_cache_table_invalidations`    | `mode`    | Table invalidations applied to the cache by client writes, dataset reload, and unload. Refreshes, CDC, and retention do not increment it. Counts invalidations, not the entries each one affected. |
| `results_cache_swr_revalidations`      | `outcome` | Completed background revalidations. Any outcome other than `stored` leaves the previous entry in place to be served stale until it expires.                                     |

`reason` on `results_cache_stale_rejections` is always `write_during_read`.

`mode` on `results_cache_table_invalidations` is always `evict`.

Earlier releases also exported `results_cache_invalidation_stale_hits`, the `mark_stale` value of `mode`, and the `no_window`, `window_expired`, and `fresh_required` values of `reason`. They were removed when refreshes stopped invalidating SQL results; update dashboards and alerts that read them.

`outcome` on `results_cache_swr_revalidations` is `stored`, `query_failed`, `collect_failed`, `invalidated_mid_flight`, `transient_errors`, `unboundable`, `encode_failed`, `put_failed`, or `timed_out`. `timed_out` means the revalidation did not finish before its 5-minute deadline and was cancelled. `unboundable` means the revalidated result rested on memory its producer owns, so an entry over it could not have been bounded by `max_size`.

:::note
These three counters are published at zero for the search-results and embeddings caches as well, but only the SQL results cache ever increments them.
:::

The `*` prefix corresponds to the cache type:

- `results_*` - SQL query results cache metrics
- `search_results_*` - Search results cache metrics
- `embeddings_*` - Embeddings cache metrics

### Shared Entry Components

The Arrow schema and the input-table set behind a cached result are shared process-wide rather than copied per entry (see [What Counts Against `max_size`](#what-counts-against-max_size)). Because they are not charged to any entry, they do not appear in `results_cache_size_bytes`; two pools report them instead, one per component:

| Metric                            | Type       | Description                                                                                                                   |
| --------------------------------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `*_interner_rows`                 | Gauge      | Distinct values the pool currently shares.                                                                                     |
| `*_interner_value_bytes`          | Gauge      | Total size of the shared values, counted once per distinct value rather than once per entry holding it.                        |
| `*_interner_overhead_bytes`       | Gauge      | The pool's own bookkeeping: its hash-map slots and bucket vectors.                                                             |
| `*_interner_collapsed`            | Counter    | Values collapsed onto an allocation the pool already held — the direct evidence that sharing is removing duplicates.           |
| `*_interner_already_shared`       | Counter    | Interns whose caller already held the shared allocation. Counted apart from `collapsed` because no duplicate was removed.      |
| `*_interner_misses`               | Counter    | Interns that adopted a value the pool had not seen. Read alongside both sharing counters, not against `collapsed` alone.                    |

The `*` prefix is the pool:

- `schema_interner_*` - Arrow schemas
- `table_set_interner_*` - input-table sets

Both pools are **shared by the SQL results cache and the search results cache**, and are registered whenever either one is configured. A search entry interns the schema of each table's aggregated results and the set of input tables the search read, exactly as a SQL entry does. So neither pool's bytes can be attributed to `results_cache_size_bytes` alone: on a runtime with `search` caching enabled they also cover entries counted by `search_results_cache_size_bytes`.

All six are observable instruments, sampled when metrics are collected rather than emitted as they happen. A point-lookup workload — many distinct queries over a handful of tables, the shape worth caching at all — should show `*_interner_collapsed` climbing far faster than `*_interner_rows`.

Judging whether sharing is working takes **both** sharing counters, because they record different moments of the same saving. `*_interner_collapsed` counts a duplicate allocation removed; `*_interner_already_shared` counts a caller re-presenting the pointer the pool had already given it, which is the steady state once a workload's shapes have stabilized. A pool whose shapes settled long ago therefore shows `already_shared` climbing with `collapsed` flat while sharing is fully in effect. Treat rising `*_interner_misses` as evidence that values are arriving distinct and the pool is holding memory without saving any only when `*_interner_collapsed` **and** `*_interner_already_shared` are both flat.

Reclamation is driven by the runtime's cache-maintenance loop, not by metric collection, so a pool holds the same memory whether or not `--metrics` is enabled.

Example metrics output:

```
# HELP results_cache_evictions Number of entries evicted, split by `reason`: `expired` past their age, `size` to stay under max_size, or `invalidated` dropped by a client write, dataset reload or unload of a table they read.
# TYPE results_cache_evictions counter
results_cache_evictions{reason="size"} 2
results_cache_evictions{reason="expired"} 5
results_cache_evictions{reason="invalidated"} 41
# HELP results_cache_hit_ratio Cache hit ratio (hits / total requests).
# TYPE results_cache_hit_ratio gauge
results_cache_hit_ratio 0.625
# HELP results_cache_hits Cache hit count.
# TYPE results_cache_hits counter
results_cache_hits 14
# HELP results_cache_items_count Number of items currently in the cache.
# TYPE results_cache_items_count gauge
results_cache_items_count 1
# HELP results_cache_max_size_bytes Maximum allowed size of the cache in bytes.
# TYPE results_cache_max_size_bytes gauge
results_cache_max_size_bytes 134217728
# HELP results_cache_misses Cache miss count.
# TYPE results_cache_misses counter
results_cache_misses 4
# HELP results_cache_requests Number of requests to get a key from the cache.
# TYPE results_cache_requests counter
results_cache_requests 18
# HELP results_cache_size_bytes Size of the cache in bytes.
# TYPE results_cache_size_bytes gauge
results_cache_size_bytes 7776
# HELP results_cache_stale_rejections Number of lookups that found an entry but refused to serve it because a client write, dataset reload or unload changed a table it read after its query started. Reported with reason `write_during_read`. These are also counted as misses.
# TYPE results_cache_stale_rejections counter
results_cache_stale_rejections{reason="write_during_read"} 0
```

## Cookbook

- A cookbook recipe to cache query results in memory. [In-Memory Results Caching](https://github.com/spiceai/cookbook/tree/trunk/caching/sql_results#readme)
