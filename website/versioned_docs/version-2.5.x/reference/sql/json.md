---
title: 'JSON Functions and Operators'
sidebar_label: 'JSON'
description: 'Reference for JSON functions and operators in Spice SQL'
sidebar_position: 7
---

JSON support in Spice is based on [datafusion-functions-json](https://github.com/datafusion-contrib/datafusion-functions-json), which provides functions and operators to extract, query, and manipulate JSON data stored as strings. Advanced features for JSON creation, modification, or complex path expressions are not supported.

:::warning[Limitations]

- JSON functions and operators are supported only **during DataFusion (Arrow)** execution.
- **Federated or accelerated sources** (non-Arrow) may **not support all JSON functions**.
  See [Federation and pushdown](#federation-and-pushdown).

:::

- [JSON Functions](#json-functions)
  - [`json_contains`](#json_contains)
    - [Arguments](#arguments)
    - [Example](#example)
  - [`json_get`](#json_get)
    - [Arguments](#arguments-1)
    - [Example](#example-1)
  - [`json_get_str`](#json_get_str)
    - [Arguments](#arguments-2)
    - [Example](#example-2)
  - [`json_get_int`](#json_get_int)
    - [Arguments](#arguments-3)
    - [Example](#example-3)
  - [`json_get_float`](#json_get_float)
    - [Arguments](#arguments-4)
    - [Example](#example-4)
  - [`json_get_bool`](#json_get_bool)
    - [Arguments](#arguments-5)
    - [Example](#example-5)
  - [`json_get_json`](#json_get_json)
    - [Arguments](#arguments-6)
    - [Example](#example-6)
  - [`json_get_array`](#json_get_array)
    - [Arguments](#arguments-7)
    - [Example](#example-7)
  - [`json_as_text`](#json_as_text)
    - [Arguments](#arguments-8)
    - [Example](#example-8)
  - [`json_length`](#json_length)
    - [Arguments](#arguments-9)
    - [Example](#example-9)
  - [`json_object_keys`](#json_object_keys)
    - [Arguments](#arguments-13)
    - [Example](#example-13)
  - [`json_from_scalar`](#json_from_scalar)
  - [`json_union_to_text`](#json_union_to_text)
- [JSON Operators](#json-operators)
  - [`->`](#op_json_get)
    - [Arguments](#arguments-10)
    - [Example](#example-10)
  - [`->>`](#op_json_as_text)
    - [Arguments](#arguments-11)
    - [Example](#example-11)
  - [`?`](#op_json_contains)
    - [Arguments](#arguments-12)
    - [Example](#example-12)
- [Usage Examples](#usage-examples)
  - [Nested Object Access](#nested-object-access)
  - [Array Access](#array-access)
  - [Conditional JSON Queries](#conditional-json-queries)
  - [Using JSON Functions in Views](#using-json-functions-in-views)
- [Federation and Pushdown](#federation-and-pushdown)
  - [How the document column is declared matters](#how-the-document-column-is-declared-matters)
- [Further Reading](#further-reading)

---

## JSON Functions

Enables extracting and manipulating data from JSON strings. Each function takes a JSON string as the first argument, followed by one or more keys or indices to specify the path.

### `json_contains`

Returns `true` if a JSON string contains a specific key at the specified path.

```sql
json_contains(json_string, key1[, key2, ...])
```

#### Arguments

- **json_string**: String containing valid JSON data.
- **key1, key2, ...**: Path to the key to check. Can be string keys for objects or integer indices for arrays.

#### Example

```sql
> SELECT json_contains('{"a": 1, "b": 2}', 'a');
+-------------------------------------------------+
| json_contains(Utf8("{\"a\": 1, \"b\": 2}"),Utf8("a")) |
+-------------------------------------------------+
| true                                            |
+-------------------------------------------------+
```

### `json_get`

Retrieves a value from a JSON string based on its path.

```sql
json_get(json_string, key1[, key2, ...])
```

#### Arguments

- **json_string**: String containing valid JSON data.
- **key1, key2, ...**: Path to the value. Can be string keys for objects or integer indices for arrays.

#### Example

```sql
> SELECT json_get('{"a": 1, "b": 2}', 'a');
+----------------------------------------------+
| json_get(Utf8("{"a": 1, "b": 2}"),Utf8("a")) |
+----------------------------------------------+
| {int=1}                                      |
+----------------------------------------------+
```

### `json_get_str`

Retrieves a string value from a JSON string based on its path.

```sql
json_get_str(json_string, key1[, key2, ...])
```

#### Arguments

- **json_string**: String containing valid JSON data.
- **key1, key2, ...**: Path to the string value.

#### Example

```sql
> SELECT json_get_str('{"name": "John", "age": 30}', 'name');
+----------------------------------------------------------------+
| json_get_str(Utf8("{"name": "John", "age": 30}"),Utf8("name")) |
+----------------------------------------------------------------+
| John                                                           |
+----------------------------------------------------------------+
```

### `json_get_int`

Retrieves an integer value from a JSON string based on its path.

```sql
json_get_int(json_string, key1[, key2, ...])
```

#### Arguments

- **json_string**: String containing valid JSON data.
- **key1, key2, ...**: Path to the integer value.

#### Example

```sql
> SELECT json_get_int('{"name": "John", "age": 30}', 'age');
+---------------------------------------------------------------+
| json_get_int(Utf8("{"name": "John", "age": 30}"),Utf8("age")) |
+---------------------------------------------------------------+
| 30                                                            |
+---------------------------------------------------------------+
```

### `json_get_float`

Retrieves a float value from a JSON string based on its path.

```sql
json_get_float(json_string, key1[, key2, ...])
```

#### Arguments

- **json_string**: String containing valid JSON data.
- **key1, key2, ...**: Path to the float value.

#### Example

```sql
> SELECT json_get_float('{"price": 19.99, "quantity": 2}', 'price');
+-----------------------------------------------------------------------+
| json_get_float(Utf8("{"price": 19.99, "quantity": 2}"),Utf8("price")) |
+-----------------------------------------------------------------------+
| 19.99                                                                 |
+-----------------------------------------------------------------------+
```

### `json_get_bool`

Retrieves a boolean value from a JSON string based on its path.

```sql
json_get_bool(json_string, key1[, key2, ...])
```

#### Arguments

- **json_string**: String containing valid JSON data.
- **key1, key2, ...**: Path to the boolean value.

#### Example

```sql
> SELECT json_get_bool('{"active": true, "visible": false}', 'active');
+--------------------------------------------------------------------------+
| json_get_bool(Utf8("{"active": true, "visible": false}"),Utf8("active")) |
+--------------------------------------------------------------------------+
| true                                                                     |
+--------------------------------------------------------------------------+
```

### `json_get_json`

Retrieves a nested JSON object or array as a raw JSON string from a JSON string based on its path.

```sql
json_get_json(json_string, key1[, key2, ...])
```

#### Arguments

- **json_string**: String containing valid JSON data.
- **key1, key2, ...**: Path to the nested JSON value.

#### Example

```sql
> SELECT json_get_json('{"user": {"name": "John", "age": 30}}', 'user');
+---------------------------------------------------------------------------+
| json_get_json(Utf8("{"user": {"name": "John", "age": 30}}"),Utf8("user")) |
+---------------------------------------------------------------------------+
| {"name": "John", "age": 30}                                               |
+---------------------------------------------------------------------------+
```

### `json_get_array`

Retrieves an arrow array from a JSON string based on its path.

```sql
json_get_array(json_string, key1[, key2, ...])
```

#### Arguments

- **json_string**: String containing valid JSON data.
- **key1, key2, ...**: Path to the array value.

#### Example

```sql
> SELECT json_get_array('{"numbers": [1, 2, 3, 4]}', 'numbers');
+-------------------------------------------------------------------+
| json_get_array(Utf8("{"numbers": [1, 2, 3, 4]}"),Utf8("numbers")) |
+-------------------------------------------------------------------+
| [1, 2, 3, 4]                                                      |
+-------------------------------------------------------------------+
```

### `json_as_text`

Retrieves any value from a JSON string based on its path and represents it as a string. This is useful for converting JSON values to text format.

```sql
json_as_text(json_string, key1[, key2, ...])
```

#### Arguments

- **json_string**: String containing valid JSON data.
- **key1, key2, ...**: Path to the value to convert to text.

#### Example

```sql
> SELECT json_as_text('{"age": 30, "active": true}', 'age');
+---------------------------------------------------------------+
| json_as_text(Utf8("{"age": 30, "active": true}"),Utf8("age")) |
+---------------------------------------------------------------+
| 30                                                            |
+---------------------------------------------------------------+
```

### `json_length`

Returns the length of a JSON string, array, or object. For objects, returns the number of key-value pairs. For arrays, returns the number of elements. For strings, returns the character count.

```sql
json_length(json_string[, key1, key2, ...])
```

#### Arguments

- **json_string**: String containing valid JSON data.
- **key1, key2, ...**: Optional path to a nested value. If omitted, returns the length of the root JSON value.

#### Example

```sql
> SELECT json_length('{"a": 1, "b": 2, "c": 3}');
+-----------------------------------------------+
| json_length(Utf8("{"a": 1, "b": 2, "c": 3}")) |
+-----------------------------------------------+
| 3                                             |
+-----------------------------------------------+

> SELECT json_length('[1, 2, 3, 4, 5]');
+--------------------------------------+
| json_length(Utf8("[1, 2, 3, 4, 5]")) |
+--------------------------------------+
| 5                                    |
+--------------------------------------+
```

### `json_object_keys`

Returns the top-level keys of a JSON object as an array of strings. If a path is provided, returns the keys of the object at that path. Returns `NULL` if the value at the path is not an object.

```sql
json_object_keys(json_string[, key1, key2, ...])
```

Alias: `json_keys`.

#### Arguments

- **json_string**: String containing valid JSON data.
- **key1, key2, ...**: Optional path to a nested object. If omitted, returns the keys of the root object.

#### Example

```sql
> SELECT json_object_keys('{"a": 1, "b": 2, "c": 3}');
+-----------------------------------------------------+
| json_object_keys(Utf8("{"a": 1, "b": 2, "c": 3}"))  |
+-----------------------------------------------------+
| [a, b, c]                                           |
+-----------------------------------------------------+

> SELECT json_object_keys('{"user": {"name": "John", "age": 30}}', 'user');
+-----------------------------------------------------------------------------+
| json_object_keys(Utf8("{"user": {"name": "John", "age": 30}}"),Utf8("user")) |
+-----------------------------------------------------------------------------+
| [name, age]                                                                 |
+-----------------------------------------------------------------------------+
```

---

### `json_from_scalar`

Converts a scalar value into the JSON union type that [`json_get`](#json_get) returns, so a plain value can be combined or compared with `json_get` results. `scalar_to_json` is an alias.

```sql
json_from_scalar(value)
```

#### Arguments

- **value**: A `NULL`, boolean, integer, floating-point, or string value. Any other type, such as a list or a struct, fails the query with `Unsupported type for json_from_scalar`.

#### Example

```sql
> SELECT json_from_scalar(42) AS a, json_from_scalar('hello') AS b, json_from_scalar(true) AS c;
+----------+-------------+-------------+
| a        | b           | c           |
+----------+-------------+-------------+
| {int=42} | {str=hello} | {bool=true} |
+----------+-------------+-------------+
```

### `json_union_to_text`

Converts a value of the JSON union type, as returned by [`json_get`](#json_get) or [`json_from_scalar`](#json_from_scalar), into its JSON text. A string is returned quoted, an object or array as JSON, and a JSON `null` as SQL `NULL`. The result is a `Utf8View` string.

```sql
json_union_to_text(json_value)
```

#### Arguments

- **json_value**: A value of the JSON union type. A plain string is not accepted: pass it through `json_get` or `json_from_scalar` first, or use [`json_as_text`](#json_as_text) to read a value from a JSON string as text.

#### Example

```sql
> SELECT json_union_to_text(json_get('{"a": {"b": [1, 2]}}', 'a')) AS t;
+---------------+
| t             |
+---------------+
| {"b": [1, 2]} |
+---------------+

> SELECT json_union_to_text(json_from_scalar('x')) AS t;
+-----+
| t   |
+-----+
| "x" |
+-----+
```

## JSON Operators

### `->` {#op_json_get}

JSON access operator. Retrieves a value from a JSON string based on its path. This operator is an alias for [`json_get`](#json_get).

```sql
json_string -> key
json_string -> key1 -> key2
```

#### Arguments

- **json_string**: String containing valid JSON data.
- **key**: Object key (string) or array index (integer).

#### Example

```sql
> SELECT '{"user": {"name": "John", "age": 30}}' -> 'user' -> 'name';
+-------------------------------------------------------------+
| '{"user": {"name": "John", "age": 30}}' -> 'user' -> 'name' |
+-------------------------------------------------------------+
| {str=John}                                                  |
+-------------------------------------------------------------+
```

### `->>` {#op_json_as_text}

JSON access operator for text extraction. Retrieves any value from a JSON string and converts it to text. This operator is an alias for [`json_as_text`](#json_as_text).

```sql
json_string ->> key
json_string -> key1 ->> key2
```

#### Arguments

- **json_string**: String containing valid JSON data.
- **key**: Object key (string) or array index (integer).

#### Example

```sql
> SELECT '{"user": {"name": "John", "age": 30}}' -> 'user' ->> 'age';
+-------------------------------------------------------------+
| '{"user": {"name": "John", "age": 30}}' -> 'user' ->> 'age' |
+-------------------------------------------------------------+
| 30                                                          |
+-------------------------------------------------------------+
```

### `?` {#op_json_contains}

JSON containment operator. Returns `true` if a JSON string contains the specified key. This operator is an alias for [`json_contains`](#json_contains).

```sql
json_string ? 'key'
```

#### Arguments

- **json_string**: String containing valid JSON data.
- **key**: Key to check for existence.

#### Example

```sql
> SELECT '{"user": {"name": "John", "age": 30}}' ? 'user';
+--------------------------------------------------+
| '{"user": {"name": "John", "age": 30}}' ? 'user' |
+--------------------------------------------------+
| true                                             |
+--------------------------------------------------+
```

---

## Usage Examples

### Nested Object Access

```sql
> SELECT '{"inventory": {"stock": {"S": 12, "M": 20}}}' -> 'inventory' -> 'stock' ->> 'S' as size_s_stock;
+---------------+
| size_s_stock  |
+---------------+
| 12            |
+---------------+
```

### Array Access

```sql
> SELECT '{"sizes": ["S", "M", "L", "XL"]}' -> 'sizes' ->> 0 as first_size;
+------------+
| first_size |
+------------+
| S          |
+------------+
```

### Conditional JSON Queries

```sql
> SELECT name, properties ->> 'color' as color
  FROM products
  WHERE properties ? 'color' AND properties ->> 'color' IN ('black', 'white');
```

### Using JSON Functions in Views

JSON functions can be used in views to simplify access to nested JSON data:

```sql
CREATE VIEW products_with_color AS
SELECT
  id,
  name,
  properties ->> 'color' as color,
  json_get_int(properties, 'stock') as stock_count
FROM products;
```

## JSON Table Functions (UDTFs)

Spice includes table-valued functions for decomposing JSON structures into relational rows. Each function is available as both a UDTF (in the `FROM` clause with literal input) and a scalar UDF returning a list of structs (for per-row use with `UNNEST`).

Each function bounds the work one document can cause. A document larger than `max_bytes` produces no rows. A walk stops, and returns the rows emitted so far, when it reaches `max_rows` rows, or when the rows of one document reach 32 times `max_bytes` of output (256 MiB with the default `max_bytes`). `flatten_json_properties` also stops after 4,194,304 schema-node visits while resolving `$ref` pointers and `allOf`, `oneOf`, and `anyOf` combinators for one document. A schema whose rows reuse a large shared definition can reach this cap well below the other limits, and raising `max_rows` or `max_bytes` does not lift it; split or simplify such a schema. None of these caps is an error. Each cap that is reached increments the function's OpenTelemetry error counter (`flatten_json_errors_total`, `flatten_json_properties_errors_total`, or `json_tree_errors_total`) with a `kind` attribute such as `row_cap_hit`, `output_cap_hit`, or, for the resolution cap, `work_cap_hit`. The counters are aggregate totals, not a per-query flag, and `flatten_json_properties` also records `row_cap_hit` when the document's last row is exactly the `max_rows`-th, so treat a cap hit as a sign that a result may be truncated, not as proof. Each function also counts the documents passed to it and the rows it emits: `flatten_json_invocations_total` and `flatten_json_rows_emitted_total`, `flatten_json_properties_invocations_total` (with a `dialect` attribute) and `flatten_json_properties_rows_emitted_total`, and `json_tree_invocations_total` and `json_tree_rows_emitted_total`. The [Available Metrics](../../features/observability#available-metrics) table lists every counter. The scalar UDF form fails the query when one input batch would produce more than 10,000,000 rows or more than 1 GiB of output. Split such input across smaller queries, or use the UDTF form, where `max_rows` bounds each document.

### `flatten_json`

Walks an arbitrary JSON value and emits one row per reachable leaf.

```sql
flatten_json(input Utf8 [, options...]) -> TABLE(
    path         Utf8,
    parent_path  Utf8,
    key          Utf8,
    value        Utf8,
    type         Utf8     -- "object"|"array"|"string"|"number"|"integer"|"boolean"|"null"
)
```

**Options (named arguments):**

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `max_depth` | UInt | `64` | Maximum recursion depth. |
| `max_rows` | UInt | `1000000` | Per-document row cap. |
| `max_bytes` | UInt | `8388608` | Input size limit (bytes). |
| `path_style` | Utf8 | `"dot"` | `"dot"` or `"json-pointer"`. |
| `include_internal` | Bool | `false` | Also emit interior object/array rows. |
| `array_wildcard` | Bool | `false` | Collapse array indices to `[*]` instead of `[0]`, `[1]`, etc. |

**UDTF example:**

```sql
SELECT path, value, type
FROM flatten_json('{"user": {"name": "Alice", "scores": [95, 87]}}');
```

| path | value | type |
| --- | --- | --- |
| `user.name` | `Alice` | `string` |
| `user.scores[0]` | `95` | `integer` |
| `user.scores[1]` | `87` | `integer` |

**Scalar UDF example (per-row with `UNNEST`):**

```sql
SELECT rows.path, rows.value, rows.type
FROM (SELECT UNNEST(flatten_json(body)) AS rows FROM documents);
```

### `flatten_json_properties`

Decomposes a JSON Schema document into one row per field, extracting metadata such as types, descriptions, required status, enums, and format.

```sql
flatten_json_properties(input Utf8 [, options...]) -> TABLE(
    path         Utf8,
    parent_path  Utf8,
    name         Utf8,
    description  Utf8,
    type         Utf8,
    required     Boolean,
    format       Utf8,
    enum_values  List<Utf8>,
    metadata     Utf8
)
```

Handles `properties` recursion, `items.properties` (arrays of objects), `additionalProperties` maps, `allOf`/`oneOf`/`anyOf` merging, and local `$ref` pointers with cycle detection.

**Options (named arguments):**

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `max_depth` | UInt | `32` | Maximum recursion depth. At most `128`; a larger value fails the query. |
| `max_rows` | UInt | `100000` | Per-document row cap. |
| `max_bytes` | UInt | `8388608` | Input size limit (bytes). |
| `path_style` | Utf8 | `"dot"` | `"dot"` or `"json-pointer"`. |
| `dialect` | Utf8 | `"json-schema"` | `"json-schema"` or `"openapi"` (metrics tagging). |
| `include_internal` | Bool | `false` | Also emit container rows (objects, arrays). |
| `expand_maps` | Bool | `false` | Walk into `additionalProperties` and emit child paths with a wildcard segment (e.g., `parent.[*].child`). |
| `map_wildcard` | Utf8 | `"[*]"` | Wildcard segment for map values when `expand_maps` is `true`. |

**Example:**

```sql
SELECT path, type, required, description
FROM flatten_json_properties('{
  "type": "object",
  "properties": {
    "name": {"type": "string", "description": "User name"},
    "age": {"type": "integer"}
  },
  "required": ["name"]
}');
```

| path | type | required | description |
| --- | --- | --- | --- |
| `name` | `string` | `true` | `User name` |
| `age` | `integer` | `false` | |

**Expanding maps:**

When a JSON Schema uses `additionalProperties` to describe map values, enable `expand_maps` to produce JSONPath-style paths:

```sql
SELECT path, type
FROM flatten_json_properties(
  '{"type": "object", "additionalProperties": {"type": "object", "properties": {"id": {"type": "string"}, "primary": {"type": "boolean"}}}}',
  expand_maps => true
);
```

| path | type |
| --- | --- |
| `[*].id` | `string` |
| `[*].primary` | `boolean` |

### `json_tree`

Recursive depth-first walk of an arbitrary JSON document. Schema-agnostic sibling of `flatten_json_properties` that mirrors the `json_tree` table function in DuckDB and SQLite: one row per node (interior and leaf) in depth-first order, with JSON-Path addresses and a parent pointer for reconstructing the tree.

```sql
json_tree(input Utf8 [, options...]) -> TABLE(
    key       Utf8,    -- key under the parent (object field name) or array index; NULL for the root
    value     Utf8,    -- JSON-encoded value of the node
    type      Utf8,    -- "object"|"array"|"string"|"number"|"integer"|"boolean"|"null"
    atom      Utf8,    -- scalar value for primitive nodes; NULL for objects and arrays
    id        Int64,   -- depth-first row id (root = 0)
    parent    Int64,   -- id of the parent node; NULL at the root
    fullkey   Utf8,    -- absolute JSON-Path of this node, e.g. $.user.scores[0]
    path      Utf8     -- JSON-Path of the parent node; NULL at the root
)
```

**Options (named arguments, UDTF form only):**

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `max_depth` | UInt | `64` | Maximum recursion depth. |
| `max_rows` | UInt | `1000000` | Per-document row cap. |
| `max_bytes` | UInt | `8388608` | Input size limit (bytes). |

**UDTF example:**

```sql
SELECT id, parent, fullkey, type, atom
FROM json_tree('{"user": {"name": "Alice", "scores": [95, 87]}}');
```

| id | parent | fullkey | type | atom |
| --- | --- | --- | --- | --- |
| `0` |  | `$` | `object` |  |
| `1` | `0` | `$.user` | `object` |  |
| `2` | `1` | `$.user.name` | `string` | `Alice` |
| `3` | `1` | `$.user.scores` | `array` |  |
| `4` | `3` | `$.user.scores[0]` | `integer` | `95` |
| `5` | `3` | `$.user.scores[1]` | `integer` | `87` |

**Scalar UDF example (per-row with `UNNEST`):**

```sql
SELECT rows.fullkey, rows.atom
FROM (SELECT UNNEST(json_tree(body)) AS rows FROM documents);
```

The scalar form takes only the JSON argument and always runs with default caps; the named options above are only accepted in the UDTF (`FROM` clause) form.

## Federation and Pushdown

These functions come from a Spice library, not from the source database, so a remote engine has no
equivalent to call. A connector that installs the Spice function deny-list keeps each node that calls
one of these functions in Spice and federates the largest parts of the plan beneath it. A predicate
such as `WHERE json_get_int(doc, 'id') = 1` runs in Spice, so the column is streamed from the source
at the cost of a full remote scan. Work beneath the function still runs at the source:
`json_get_str(MIN(doc), 'a')` sends `SELECT min(doc)` to the source and applies `json_get_str` to the
one row returned. Whether, and which, JSON functions push down is therefore connector-specific.

**BigQuery** is the exception. A dataset read through the [ADBC data
connector](../../components/data-connectors/adbc) with `adbc_driver: bigquery` uses a BigQuery
dialect that rewrites these functions into native BigQuery SQL, so they push down to the source:

| Function                                | Pushed down to BigQuery                            |
| --------------------------------------- | -------------------------------------------------- |
| [`json_get_str`](#json_get_str)         | Yes                                                 |
| [`json_get_int`](#json_get_int)         | Yes                                                 |
| [`json_get_float`](#json_get_float)     | Yes                                                 |
| [`json_get_bool`](#json_get_bool)       | Yes                                                 |
| [`json_length`](#json_length)           | Yes (alias `json_len`)                              |
| [`json_object_keys`](#json_object_keys) | Yes (alias `json_keys`)                             |
| [`json_contains`](#json_contains)       | Yes, when the source declares the document's type   |
| [`json_as_text`](#json_as_text)         | Yes, on a `STRING` document only                    |
| [`json_get`](#json_get)                 | Only as `json_get(...) IS NULL`, on a `STRING` document |
| [`json_get_json`](#json_get_json)       | No                                                  |
| [`json_get_array`](#json_get_array)     | No                                                  |

`json_get_json` and `json_get_array` stay local because BigQuery cannot reproduce their results,
not because the translation is unwritten: `json_get_json` returns the matched node's own bytes,
spacing and number spelling intact, where BigQuery's `JSON_QUERY` re-renders it — a document
holding `{"b": -1}` comes back as `{"b":-1}` — and `json_get_array` returns the library's JSON
union type, which has no SQL type to unparse into. `json_get` returns that same union type, so
only its nullness crosses the boundary (below).

The [operators](#json-operators) `->`, `->>` and `?` are spellings of `json_get`, `json_as_text`
and `json_contains`, and each follows its function's row above.

Pushdown always requires every path argument to be a **literal**, because BigQuery's JSON path must
be a constant. `json_get_int(doc, 'id')` pushes down; `json_get_int(doc, key_column)` is legal SQL
in Spice but is evaluated locally. A key containing a quote, a backslash or a control character is
also refused.

### How the document column is declared matters

BigQuery holds JSON either as a native `JSON` column or as JSON text in a `STRING` column, and both
arrive in Spice as a string. The three rows above that are conditional are the ones whose
translation depends on which it is, so they read the remote type the driver reports for the column
(the Arrow `arrow.json` extension name, or the driver's own `BIGQUERY:type`). An expression the
source did not type — a computed string, or a literal — establishes neither, and the call stays
local. `json_as_text` and `json_get(...) IS NULL` also support `COALESCE` of columns with the same
declared type. `json_contains` requires a declared column.

- **`json_contains`** needs the declared type in order to pick between two BigQuery expressions
  that are *not* interchangeable: `JSON_QUERY(doc, '<path>') IS NOT NULL` on a native `JSON`
  column, and the same test over `SAFE.PARSE_JSON(doc)` on a `STRING` column. Applied to a raw
  string, `JSON_QUERY` returns SQL `NULL` for a JSON `null` that is genuinely present, which is
  exactly the confusion that would make the result wrong.
- **`json_as_text`** and **`json_get(...) IS NULL`** push down on a `STRING` column only. On a
  native `JSON` column, BigQuery need not retain a numeric token's input spelling — `1.50` and
  `1e+00` do not survive — so the local answer and the remote one would differ.

The following extractions from `STRING` documents fail because BigQuery changes the result.
These queries require [`query_federation: disabled`](../../components/data-connectors/adbc) on the dataset or its
[ADBC catalog](../../components/catalogs/adbc):

- **A container.** `json_as_text` returns the matched array or object's original serialization,
  and BigQuery's `JSON_QUERY` re-spaces it.
- **A UTF-16 surrogate escape.** Extracting from a `STRING` can replace a `\uD800`–`\uDFFF` escape
  with the replacement character `U+FFFD`. An escaped `U+FFFD` that was already in the document is
  preserved by both engines and is not affected, so only a document carrying a surrogate escape
  *and* an extracted value containing `U+FFFD` is refused.

## Further Reading

- [datafusion-functions-json](https://github.com/datafusion-contrib/datafusion-functions-json) - The underlying JSON manipulation library
- [Spice JSON Cookbook](https://github.com/spiceai/cookbook/tree/trunk/json_strings) - Spice Cookbook demonstrating how to work with JSON strings in Spice
