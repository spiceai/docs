---
title: 'Azure Cosmos DB Data Connector'
sidebar_label: 'Azure Cosmos DB Data Connector'
description: 'Query Azure Cosmos DB (NoSQL / Core SQL API) containers as SQL tables in Spice. Read-only scan with schema inferred from a sample of documents.'
tags:
  - data-connectors
  - cosmosdb
  - azure
  - nosql
---

The Azure Cosmos DB Data Connector exposes Cosmos DB containers (NoSQL / Core SQL API) as SQL tables in Spice. The connector samples a configurable number of documents at startup, infers an Arrow schema, and streams documents into DataFusion for federated SQL queries alongside data from other connectors.

```yaml
datasets:
  - from: cosmosdb:store.products
    name: products
    params:
      cosmosdb_connection_string: ${secrets:COSMOSDB_CONNECTION_STRING}
```

## Configuration

### `from`

The `from` field takes the form `cosmosdb:{database}.{container}` or `cosmosdb:{database}/{container}`. The connector also accepts a bare `{container}` when `cosmosdb_database` is provided in `params`.

```yaml
datasets:
  - from: cosmosdb:store.orders
    name: orders
```

### `name`

The dataset name used as the table name within Spice. The dataset name cannot be a [reserved keyword](../../reference/spicepod/keywords).

### `params`

#### Authentication

Provide either a full Cosmos DB connection string (preferred) or the discrete `account_endpoint` + `account_key` pair. Secrets must be sourced from a [secret store](../secret-stores) in production.

| Parameter Name                 | Description                                                                                              | Required               |
| ------------------------------ | -------------------------------------------------------------------------------------------------------- | ---------------------- |
| `cosmosdb_connection_string`   | Full connection string copied from the Azure portal. Takes precedence over `account_endpoint` / `account_key`. | Either this or both endpoint+key |
| `cosmosdb_account_endpoint`    | Account endpoint URL, e.g. `https://my-account.documents.azure.com:443/`.                                | When connection string isn't set |
| `cosmosdb_account_key`         | Primary or secondary account key.                                                                        | When connection string isn't set |

Microsoft Entra ID and managed-identity authentication are tracked as a post-RC enhancement and are not supported in the current release.

#### Data Shape

| Parameter Name                | Description                                                                                                                                          | Default            |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| `cosmosdb_database`           | Database name. When unset, parsed from the `from:` path (`database.container`).                                                                       | -                  |
| `query`                       | Cosmos SQL query used to scan the container. Useful when the container is large and only a subset should be surfaced as a dataset.                    | `SELECT * FROM c`  |
| `schema_infer_max_records`    | Number of documents sampled during schema inference at dataset registration. Larger samples produce a more precise schema at the cost of more RU consumption. | `100`              |

#### Resilience

The connector applies per-account concurrency limits, bounded retries with backoff, and a permanent-error latch that disables the connector account-wide on 401/403/404 responses.

| Parameter Name                | Description                                                                                                                                                                                          | Default        |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| `max_concurrent_requests`     | Maximum number of concurrent Cosmos DB requests per account endpoint, shared across all datasets pointing at the same account.                                                                       | `4`            |
| `http_max_retries`            | Maximum number of retries for a transient error (HTTP 408, 410, 429, 449, 5xx, or a broken connection), when Spice samples documents at dataset registration and for each page of a scan. Retries honor `Retry-After` and `x-ms-retry-after-ms` headers.    | `3`            |
| `backoff_method`              | Backoff strategy between retries. `exponential` doubles the delay each attempt (capped at 30s); `fibonacci` follows the Fibonacci sequence (capped at 30s).                                          | `exponential`  |
| `disable_on_permanent_error`  | When `true`, a permanent error (401/403/404) latches the connector into a disabled state and short-circuits subsequent requests until Spice is restarted.                                            | `true`         |

See the [deployment guide](./deployment.md) for sizing, troubleshooting, and observability details.

## Authentication

### Connection String (recommended)

Copy the connection string from the Azure portal under **Settings → Keys** for the Cosmos DB account, then reference it from a secret store:

```yaml
datasets:
  - from: cosmosdb:store.products
    name: products
    params:
      cosmosdb_connection_string: ${secrets:COSMOSDB_CONNECTION_STRING}
```

### Explicit Endpoint and Key

When the endpoint and key are stored separately (for example in Key Vault), provide both:

```yaml
datasets:
  - from: cosmosdb:store.products
    name: products
    params:
      cosmosdb_account_endpoint: https://my-account.documents.azure.com:443/
      cosmosdb_account_key: ${secrets:COSMOSDB_ACCOUNT_KEY}
```

If both styles are supplied, the connection string takes precedence.

## Schema Inference

Cosmos DB has no native schema. At dataset registration the connector runs the configured `query` (default `SELECT * FROM c`) limited to `schema_infer_max_records` documents and hands the result to Arrow's JSON inference. The inferred schema is locked for the lifetime of the runtime process.

### JSON → Arrow type mapping

| Cosmos / JSON value         | Arrow type   | Notes                                                                                                                                            |
| --------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `"abc"`                     | `Utf8`       |                                                                                                                                                  |
| Integer (`42`, `-7`)        | `Int64`      | `Float64` if a sampled document holds a decimal value for the same field, or if the column is declared as `Float64`. See [Limitations](#limitations) for decimals outside the sample. |
| Floating (`3.14`, `1.0e9`)  | `Float64`    |                                                                                                                                                  |
| `true` / `false`            | `Boolean`    |                                                                                                                                                  |
| Object `{ ... }`            | `Struct`     | Nested objects are preserved as Arrow structs.                                                                                                   |
| Array `[ ... ]`             | `List`       | The element type is inferred from the first non-null item; heterogeneous arrays may surface as `Utf8` or require a wider sample to disambiguate. |
| All-null in sample          | `Null`       | Warn-dropped by default. Declare the column's type in `columns`, set `unsupported_type_action: string` to coerce to `Utf8`, or widen the sample so real values appear.                   |
| System fields (`_rid`, ...) | stripped     | The system fields `_rid`, `_self`, `_etag`, `_attachments`, and `_ts` are stripped and never appear in the dataset schema.                       |

Cosmos does not emit `Date`, `Time`, `Timestamp`, `Decimal`, or `Binary` natively — they round-trip as strings and should be handled with `CAST` at query time.

### Tuning Schema Inference

When optional fields are sparse in the first 100 documents but present in production data, increase `schema_infer_max_records`:

```yaml
datasets:
  - from: cosmosdb:store.orders
    name: orders
    params:
      cosmosdb_connection_string: ${secrets:COSMOSDB_CONNECTION_STRING}
      schema_infer_max_records: '500'
```

Each unit increase costs additional Request Units (RUs) at startup.

Alternatively, declare the type of a field that the sample does not show in full with [`columns[*].type`](../../../reference/spicepod/datasets.md#columnstype):

```yaml
datasets:
  - from: cosmosdb:store.orders
    name: orders
    params:
      cosmosdb_connection_string: ${secrets:COSMOSDB_CONNECTION_STRING}
    columns:
      - name: discount # whole numbers in the sample
        type: Float64
      - name: coupon # null in the sample
        type: Utf8
      - name: tags # empty arrays in the sample
        type: List<Utf8>
      - name: shipping # an object whose `carrier` is null in the sample
        type: 'Struct("carrier": Utf8)'
```

A declared type applies only where it widens the inferred one: a field, array element, or object property that is `null` in every sampled document takes its declared type, and whole numbers declared as `Float64` are read as `Float64`. An object's declared type must name every property the sample contains. In every other case the column keeps its inferred type, for example whole numbers declared as a decimal. A declared column that no sampled document contains is not added.

## `unsupported_type_action`

Optional. Controls behavior for fields that infer as `DataType::Null` (every sampled document had `null` for the field) and have no declared type in `columns`. Defaults to `warn`.

- `error` — Fail dataset registration.
- `warn` — Log a warning and drop the column. (Default.)
- `ignore` — Silently drop the column.
- `string` — Coerce the column to `Utf8`.

```yaml
datasets:
  - from: cosmosdb:store.products
    name: products
    unsupported_type_action: string
    params:
      cosmosdb_connection_string: ${secrets:COSMOSDB_CONNECTION_STRING}
```

## Querying

After registering a dataset, query it like any other Spice table:

```sql
SELECT id, name, price
FROM products
WHERE price > 100
ORDER BY price DESC
LIMIT 10;
```

```sql
SELECT
  category,
  COUNT(*)   AS count,
  AVG(price) AS avg_price
FROM products
GROUP BY category
ORDER BY count DESC;
```

### Custom Cosmos SQL Queries

When the container is large and only a subset should be surfaced as a dataset, push the predicate to Cosmos with a custom `query`:

```yaml
datasets:
  - from: cosmosdb:store.orders
    name: active_orders
    params:
      cosmosdb_connection_string: ${secrets:COSMOSDB_CONNECTION_STRING}
      query: "SELECT * FROM c WHERE c.status = 'active'"
```

### Joins Across Containers

Cosmos DB does not support joins across containers. Spice federates joins between Cosmos-backed datasets (and any other connector) in the local DataFusion engine:

```sql
SELECT
  o.id    AS order_id,
  p.name  AS product_name,
  p.price AS unit_price
FROM active_orders o
JOIN products p ON o.product_id = p.id
LIMIT 50;
```

### Acceleration

Standard Spice acceleration (Cayenne) works on top of the Cosmos DB connector. Acceleration is recommended when the container is large or when query latency matters — it avoids per-query RU consumption against the Cosmos account.

```yaml
datasets:
  - from: cosmosdb:store.products
    name: products
    params:
      cosmosdb_connection_string: ${secrets:COSMOSDB_CONNECTION_STRING}
    acceleration:
      enabled: true
      engine: cayenne
      mode: file
      refresh_check_interval: 1h
```

## Limitations

- **Read-only**: Only `SELECT` scans are supported. Writes (`INSERT` / `UPDATE` / `DELETE`) are not implemented.
- **Partial filter pushdown**: When `query` is left at its default, `SELECT * FROM c`, Spice pushes the projection and supported `WHERE` conditions into the Cosmos DB query. Supported conditions are a column compared with a literal (`=`, `<>`, `<`, `<=`, `>`, `>=`), `IS NULL`, `IS NOT NULL`, `BETWEEN` with literal bounds, an `IN` list of up to 256 non-null literals, `LIKE 'prefix%'` and DataFusion's built-in `starts_with` with a non-empty literal prefix on a string column, a boolean column or its `NOT`, and `AND` and `OR` combinations of these. `NOT IN`, `NOT BETWEEN`, and other functions are evaluated in Spice. A condition pushes down only on a column of type `Utf8`, `Int64`, `Float64`, or `Boolean`. A comparison on a boolean column supports only `=` and `<>` (and `BETWEEN` does not push down on one), a string range comparison (`<`, `<=`, `>`, `>=`) needs an ASCII bound, an integer literal must be smaller than 2^53 in absolute value, and a floating-point literal must be finite: a condition on `NaN`, `Infinity`, or `-Infinity` is evaluated in Spice. Spice evaluates any other condition itself. Each pushed condition reads a superset of the matching documents, and DataFusion filters the rows again, so the returned rows match a query that pushes nothing down. A document that a pushed condition excludes is not read, so a value in it that another column cannot hold no longer fails the query. With a custom `query`, Spice pushes no conditions or projection and reads the documents that query returns. With either kind of query, a `LIMIT` stops the read once enough documents have been read.
- **Schema is frozen at registration**: New fields added in Cosmos after startup are not picked up until the runtime restarts.
- **Decimals outside the schema sample fail the query**: A field whose sampled values are all whole numbers is typed `Int64`. When a document outside the sample holds a decimal value for that field, a query that reads the field fails with `whilst decoding field '<field>': failed to parse 2.5 as Int64` (with a custom `query`, so does a query that does not read the field). Declare the column as `Float64` in `columns`, or raise `schema_infer_max_records` until the sample includes a decimal value for the field.
- **Empty arrays and nested nulls in the sample**: A field that holds only empty arrays in every sampled document, or an object property that is `null` in every sampled document, gets an element or property type of `Null`. A query that reads the field then fails with `expected null got ...` at the first document that holds a value there (with a custom `query`, so does a query that does not read the field), and `unsupported_type_action` does not apply, because it covers only top-level fields. [Declare the field's type](#tuning-schema-inference) in `columns`, or raise `schema_infer_max_records` until the sample includes a value.
- **No change feed**: `acceleration.refresh_mode: changes` is not supported.
- **No native temporal / decimal / binary types**: Cosmos stores everything as JSON. Round-trip these as strings and `CAST` in SQL.
- **Microsoft Entra ID / managed identity not supported**: Use account keys via connection string or `account_endpoint` + `account_key`.

## Cookbook

- The [Azure Cosmos DB recipe](https://github.com/spiceai/cookbook/blob/trunk/cosmosdb/README.md) runs Microsoft's Cosmos DB emulator in Docker, so it needs no Azure account. It queries nested documents, joins two containers, and keeps a refreshed local copy of one.
- An example Spicepod for your own account is in the runtime repo at [`examples/cosmosdb-connector/`](https://github.com/spiceai/spiceai/tree/trunk/examples/cosmosdb-connector).
