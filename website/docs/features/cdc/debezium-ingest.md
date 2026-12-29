---
title: 'Debezium Push Ingest (CDC without Kafka)'
sidebar_label: 'Debezium Push Ingest'
description: 'Stream Debezium change events directly into a Spice-accelerated dataset over HTTP — any Debezium source plugin, no Kafka bus required.'
sidebar_position: 7
pagination_prev: null
pagination_next: null
---

Stream change events from **any** [Debezium](https://debezium.io/) source plugin directly into a Spice-accelerated dataset over HTTP, with **no Kafka bus**. The Debezium source (Debezium Server or the Embedded Engine) POSTs change events to `spiced`, which decodes them and applies them to the accelerator.

Spice supports a **dual-path** CDC model:

| Path | When to use |
| ---- | ----------- |
| **Native CDC** | Postgres WAL, MySQL binlog, MongoDB change streams, DynamoDB Streams — Spice captures directly from the database. Prefer this when a native path exists. See [Change Data Capture](./index.md). |
| **Debezium push ingest** | Any database with a Debezium source plugin (Oracle, SQL Server, Db2, …) where you want change capture without running Kafka. |

This page covers the second path: the `cdc:` connector plus `POST /v1/datasets/{name}/cdc`.

If you already operate Debezium **over Kafka**, continue using the [`debezium:` connector](./debezium.md) — the Kafka consumer path is unchanged.

## How it works

```
  OLTP source (Oracle, SQL Server, Db2, Postgres, …)
           │
           ▼
  Debezium source plugin
  (Debezium Server / Embedded Engine)
           │  HTTP POST  (JSON or Avro)
           ▼
  spiced   POST /v1/datasets/{name}/cdc
           │  decode → change batch
           ▼
  accelerator (Cayenne)
```

The Debezium plugin runs as a separate process and pushes change events into Spice. The HTTP request blocks until the batch has been applied to the accelerator (ack), so the capturer can safely commit its source offsets only after a successful response.

## Spicepod configuration

Configure a dataset with `from: cdc:<name>` and an accelerator running in `refresh_mode: changes`:

```yaml
datasets:
  - from: cdc:orders
    name: orders
    columns:
      - name: id
        type: int64
      - name: customer_id
        type: int64
      - name: amount
        type: float64
    acceleration:
      enabled: true
      engine: cayenne
      mode: file
      refresh_mode: changes
      primary_key: id
    params:
      # Avro only — Confluent-compatible Schema Registry base URL:
      # cdc_schema_registry_url: https://schema-registry:8081
      # Or, for raw (non-Confluent) Avro bodies, embed the Avro schema:
      # cdc_avro_schema: |
      #   { "type": "record", "name": "Envelope", ... }
```

### Requirements

- `acceleration.enabled: true`
- `acceleration.refresh_mode: changes`
- Explicitly declared `columns` with types — there is no upstream bus or catalog to infer the schema from. Each value in a change event must have the JSON type of its column; see [Column types and JSON values](#column-types-and-json-values).
- `primary_key`. An update event or a repeated create event replaces the row with the same key. A dataset without `primary_key` fails to load with an error that begins ``The CDC ingest connector requires `acceleration.primary_key`, so that UPDATE and DELETE events can be applied to the rows they change``. In v2.4, the append-only [Arrow](../../components/data-accelerators/arrow/index.md) accelerator, removed in v2.5, accepted a dataset without one.

### Parameters

| Parameter                 | Description                                                                                                                                                          |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cdc_schema_registry_url` | Confluent-compatible Schema Registry base URL for Avro CDC ingest (Confluent wire format). Avro only.                                                                |
| `cdc_avro_schema`         | Avro schema JSON used when the request body is raw Avro (not Confluent wire format). Can also be sent per-request via the `X-Avro-Schema` header. Avro only.         |

## HTTP API

```http
POST /v1/datasets/{name}/cdc
```

`{name}` resolves as a table name does in SQL, in the `spice` catalog and the `public` schema: `orders`, `public.orders`, and `spice.public.orders` name the same dataset, and `archive.orders` names a different one. A change is applied only to the dataset that `{name}` resolves to, and a name that resolves to no `cdc:` dataset gets `404`. In v2.4.3 and earlier, when two datasets had the same table name, such as `orders` and `archive.orders`, a change posted to one could be applied to the other.

The endpoint accepts JSON or Avro, selected by the `Content-Type` header:

| Content-Type | Body |
| ------------ | ---- |
| `application/json`, `application/vnd.debezium+json` | JSON change event(s) |
| `application/avro`, `application/vnd.debezium+avro` | Avro change event |

Writing to this endpoint requires write access — see [API authentication](../../api/auth/index.md).

### JSON body shapes

A JSON body may be:

- A single Debezium change event (schemaless, or with an embedded `schema`).
- A JSON array of change events.
- Newline-delimited JSON (NDJSON).

Example create event:

```json
{
  "before": null,
  "after": { "id": 1, "customer_id": 9, "amount": 12.5 },
  "source": { "connector": "oracle", "ts_ms": 1710000000000 },
  "op": "c",
  "ts_ms": 1710000000000
}
```

The `op` field maps to a row-level change: `c` create, `u` update, `d` delete, `r` snapshot read, `t` truncate. Debezium `m` (message) events are skipped when the request also has row changes. A JSON request that has only message events is refused with `400 Bad Request`, and an Avro message event [stops the dataset](#limitations).

### Column types and JSON values

Spice stores a value only when it has a JSON type that its declared column is read from. It does not convert between JSON types: it does not parse a number from a string, read `0` or `1` as a boolean, or round a number to an integer. The one string a number column reads is the name of a float that is not finite, because JSON has no number for it.

| Declared column type | JSON value |
| -------------------- | ---------- |
| `utf8`, `text`, `varchar` | A string. |
| `int16`, `int32`, `int64` (`smallint`, `int`, `bigint`) | An integer within the range of the type. A number written with a fraction or an exponent, such as `2.0` or `1e3`, is not an integer. |
| `float32`, `float64` (`real`, `double precision`) | A number. An integer is accepted when the column holds it exactly, which covers every integer up to 2<sup>53</sup> in magnitude for `float64` and up to 2<sup>24</sup> for `float32`, or when it is the digits the float prints as, such as `1234567890123456800`. An integer written beyond the 64-bit range is read as a floating-point number and takes the nearest value. The strings `"NaN"`, `"Infinity"`, and `"-Infinity"`, which is how Kafka Connect's JSON converter writes a float that is not finite, are stored as those values. Every other string is refused, including other spellings such as `"nan"` or `"inf"`, and so are these three when the event carries a schema that gives the source field another Kafka Connect type, such as `string` or `bytes`. |
| `boolean` | `true` or `false`. |
| `numeric(p, s)` | A number, or a decimal as Debezium encodes it: a base64 string (`decimal.handling.mode=precise`), or an object with `scale` and `value`. |
| `date` | An integer count of days since 1970-01-01, as Debezium's `io.debezium.time.Date` is. |
| `time` | An integer count of microseconds since midnight, or a string such as `02:12:51.219026Z`. |
| `timestamp`, `timestamptz` | An ISO 8601 string or an integer. See [Timestamp Columns](../../components/data-connectors/debezium/index.md#timestamp-columns). |
| `bytea` | A base64 string. |
| `T[]` | An array. Each element is a value of `T` or `null`. |

A JSON `null` is stored as `NULL`, and so is a column that the change event does not carry. A column declared with `nullable: false` accepts neither.

A delete (`op: d`) is applied by its primary key, so each key column of `before` must carry a value that its column is read from. Spice refuses a delete whose `before` leaves a key column out or carries `null` for it. Spice reads the rest of `before` too, as it reads the row of any other event: a value that its column cannot hold, or a missing column declared `nullable: false`, refuses the delete, and the row stays. A delete never goes by its key alone: an image that the dataset cannot read may be the image of another table, as when a source has changed its columns or its primary key since the dataset was declared, and the key columns of such an image can name a row that the source did not delete. Debezium fills the other columns of `before` with placeholders under PostgreSQL's default replica identity, and with the deleted row's values under `REPLICA IDENTITY FULL`, so a dataset that declares each column with the type the source sends reads every delete. An update (`op: u`) is applied from `after`, and the values of its `before` are not checked against the columns.

An Avro value is stored by the rules of the table above, as the JSON value of the same type. An Avro `float` or `double` that is NaN or infinite is stored as that value in a `float32` or `float64` column, and is refused for a column of any other type. Avro has a float for those values, so a `float32` or `float64` column refuses the Avro strings `NaN`, `Infinity`, and `-Infinity`, and Avro bytes, as it refuses every other string.

When a change event carries a value that its column cannot hold, the request returns `400 Bad Request` and Spice stores nothing from the request, including the other change events of a batch. The message names the dataset, the column, the declared type, and the kind of value received, and never the value:

```text
Failed to decode CDC body for dataset 'orders': column 'amount' is declared `Float64`, but a change event carries a string for it. Send a JSON number, or declare the column with the type of the values the source sends. See: https://spiceai.org/docs/features/cdc/debezium-ingest
```

Declare each column with the type of the JSON value Debezium sends. Debezium sends `DECIMAL` and `NUMERIC` values as strings under `decimal.handling.mode=string`, so declare those columns `utf8`, or set `decimal.handling.mode=double` and declare them `float64`.

In v2.4 and earlier, Spice stored `NULL` for a value of the wrong JSON type and returned `200 OK`, so an update could replace a stored value with `NULL`. That included the strings `"NaN"`, `"Infinity"`, and `"-Infinity"` and an Avro float that is not finite, which are now stored as those floats. It also stored an integer array element outside the range of its type as a different number.

### Avro body

| Mode | How |
| ---- | --- |
| Confluent wire format | Body begins with the magic byte `0` and a 4-byte schema id; set `cdc_schema_registry_url` on the dataset so Spice can resolve the schema. |
| Raw Avro | Body is a single Avro datum; provide the schema via the `cdc_avro_schema` dataset param or the `X-Avro-Schema` request header. |

Spice refuses a recursive Avro schema, one whose record contains itself directly or through a union, array, map, or another record, with `400 Bad Request`. The check applies to schemas from Schema Registry, the `cdc_avro_schema` param, and the `X-Avro-Schema` header, before Spice decodes the body:

```text
Invalid Avro schema: record 'Node' contains itself, directly or through other types. CDC ingest does not accept recursive Avro schemas; send a schema without self-referencing records
```

A schema that reuses a named record in several fields, such as the Debezium `before` and `after` fields, is not recursive and is accepted. In v2.4.3 and earlier, Spice accepted recursive schemas.

Spice also limits how much memory an Avro body can claim while it is decoded. A body can decode to at most 64 MiB of values, or 256 bytes per byte of the body when that is more, and never more than 512 MiB. Spice counts the lengths an array, map, string, bytes, or `fixed` value declares against that limit before it decodes the items, and refuses a body that declares more with `400 Bad Request`:

```text
Failed to decode CDC body for dataset 'orders': Failed to decode Avro datum: a 96-byte datum can decode to at most 67108864 bytes, and this one declares more. Check that its array, map, bytes, string and fixed lengths match the data it carries. For details, visit: https://spiceai.org/docs/features/cdc
```

In v2.4.3 and earlier, a small body that declared large arrays or maps could make Spice reserve gigabytes of memory while it decoded.

### Response

On success the endpoint returns the number of applied changes:

```json
{ "applied": 1, "dataset": "orders" }
```

| Status | Meaning |
| ------ | ------- |
| `200 OK` | Batch applied |
| `400 Bad Request` | Malformed body or a decode failure, such as a value that its column cannot hold (see [Column types and JSON values](#column-types-and-json-values)): nothing from the request is stored. Also an apply failure. |
| `403 Forbidden` | Write access required (see [API authentication](../../api/auth/index.md)) |
| `404 Not Found` | Dataset is not registered for CDC ingest (not yet initialized, or not configured with `from: cdc:…` + `refresh_mode: changes`) |
| `501 Not Implemented` | This `spiced` build was compiled without the `debezium` feature |
| `503 Service Unavailable` | Ingest channel closed (stream stopped) |
| `504 Gateway Timeout` | Apply timed out |

Because the request blocks until the change is applied, a Debezium Server or Embedded sink should commit source offsets only after receiving `200 OK`.

## Debezium Server sink

Point a [Debezium Server](https://debezium.io/documentation/reference/stable/operations/debezium-server.html) HTTP sink at the Spice endpoint. Example `application.properties`:

```properties
debezium.sink.type=http
debezium.sink.http.url=http://spiced:8090/v1/datasets/orders/cdc
debezium.format.value=json
debezium.format.value.schemas.enable=false

# Source — any Debezium connector
debezium.source.connector.class=io.debezium.connector.oracle.OracleConnector
debezium.source.database.hostname=oracle
# ... connector-specific settings ...

# Schema change events carry no row change, and Spice refuses them
debezium.source.include.schema.changes=false
```

The sink stops after Spice refuses the same event five times, and it cannot send an API key. The [Deployment Guide](./debezium-ingest-deployment.md) lists the events to turn off, and how to authenticate, restart, and monitor it.

Debezium Server's HTTP sink sends text, so it cannot push Avro. For Avro payloads, post from your own program, for example one that uses the Debezium Embedded Engine, and either set `cdc_schema_registry_url` on the Spice dataset (Confluent wire format) or provide `cdc_avro_schema`.

A ready-to-copy example lives in the [`cdc-debezium-ingest`](https://github.com/spiceai/spiceai/tree/trunk/examples/cdc-debezium-ingest) directory of the `spiceai/spiceai` repository.

## Native vs. push

|  | Native (`postgres` / `mysql` / `mongodb` / `dynamodb`) | Push (`cdc`) |
| -- | -- | -- |
| Where capture runs | Inside `spiced` | Debezium plugin process |
| Kafka required | No | No |
| Formats | Internal | JSON + Avro |
| Sources | Those Spice implements natively | Any database with a Debezium source plugin |

Prefer a native path when one exists. Use push ingest for Oracle, SQL Server, Db2, and other engines where Debezium already ships a source connector but Spice has no native capture.

## Limitations

- **An update can replace a long PostgreSQL value with a placeholder.** By default, PostgreSQL does not send Debezium a long value (usually over 2 kB) that an update leaves unchanged. Debezium sends the text `__debezium_unavailable_value` in its place, and Spice stores that text over the real value in a `utf8` column. The request returns `200 OK`, and nothing is logged. To prevent this, run `ALTER TABLE <table> REPLICA IDENTITY FULL` on each captured table before you start Debezium. To repair rows that already hold the placeholder, run it, then update each of those rows in PostgreSQL. See [Toasted values](https://debezium.io/documentation/reference/stable/connectors/postgresql.html#postgresql-toasted-values) in the Debezium documentation.
- **Events that change no row are refused.** Schema change, heartbeat, and transaction events, and a request with only message events, get `400 Bad Request`, and Debezium Server stops after five refusals. Turn them off as described in [Events Without a Row](./debezium-ingest-deployment.md#events-without-a-row).
- **Two kinds of event stop the dataset until Spice restarts.** A create or update whose `after` has `null` for a primary key column, or leaves the column out, gets `400 Bad Request`. So does an Avro message event (`op: m`). Every later push to the dataset then gets `404 Not Found`. Use only columns that are never `NULL` in `primary_key`, and do not send message events as Avro.
- **Only the first event of an Avro body is applied.** A request with two Avro events returns `200 OK` with `applied: 1`, and the second is lost. Send one Avro event in each request.
- **Changes to several tables are not applied together.** Each request applies changes to one dataset. When a source transaction changes several tables, each table's changes become queryable on their own, so a query that joins those datasets can see part of the transaction. Tracked in [spiceai/spiceai#11786](https://github.com/spiceai/spiceai/issues/11786).
- **The apply time limit is fixed at 60 seconds.** A request waits at most 60 seconds for room in the dataset's ingest queue and for the apply, then returns `504 Gateway Timeout`. The limit cannot be changed.
- **A declared `time` or `numeric` column can hold a wrong value.** When a dataset declares `columns`, Spice reads an integer time as microseconds and a decimal at the declared scale, even when the change event carries a schema that says otherwise. The request returns `200 OK` unless the result does not fit the column.
  - A time that Debezium sends as milliseconds is stored 1,000 times too small. `12:34:56.789` from a PostgreSQL `time(3)` column becomes `00:00:45.296789`. This affects `io.debezium.time.Time` and `org.apache.kafka.connect.data.Time` fields. An `io.debezium.time.NanoTime` value is stored 1,000 times too large. For a time in milliseconds, declare the column `int`, and read it as a time with `CAST(arrow_cast(ms, 'Time32(Millisecond)') AS time)`.
  - A decimal sent as a base64 string, which is Debezium's default (`decimal.handling.mode=precise`), has its decimal point moved when its scale differs from the declared one. `12.3456` from a `numeric(20, 4)` column becomes `0.123456` in a column declared `numeric(30, 6)`. Declare the column with the scale of its source column.

## Feature availability

Push ingest requires the `debezium` feature, which is included in the default `spiced` builds and official container images. A build compiled without it returns `501 Not Implemented` from the ingest endpoint.
