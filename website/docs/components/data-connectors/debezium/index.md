---
title: 'Debezium Data Connector'
sidebar_label: 'Debezium Data Connector'
description: 'Debezium Data Connector Documentation'
tags:
  - data-connectors
  - debezium
  - component-metrics
---

[Debezium](https://debezium.io/) is an open-source platform that enables [Change Data Capture (CDC)](../../../features/cdc/index.md) for efficient real-time updates of locally accelerated datasets. Spice supports connecting to a Kafka topic managed by Debezium to keep datasets up-to-date with the source data.

```yaml
datasets:
  - from: debezium:my_kafka_topic_with_debezium_changes
    name: my_dataset
    params:
      debezium_transport: kafka # Optional. Only `kafka` is currently supported.
      debezium_message_format: json # Optional. Only `json` is currently supported.
      kafka_bootstrap_servers: broker1:9092,broker2:9092,broker3:9092 # Required. A comma separated list of Kafka broker servers.
      kafka_security_protocol: sasl_ssl # Default is `sasl_ssl`. Valid values are `plaintext`, `ssl`, `sasl_plaintext`, `sasl_ssl`.
      kafka_sasl_mechanism: SCRAM-SHA-512 # Default is `SCRAM-SHA-512`. Valid values are `PLAIN`, `SCRAM-SHA-256`, `SCRAM-SHA-512`.
      kafka_sasl_username: kafka # Required if `kafka_security_protocol` is `sasl_plaintext` or `sasl_ssl`.
      kafka_sasl_password: ${secrets:kafka_sasl_password} # Required if `kafka_security_protocol` is `sasl_plaintext` or `sasl_ssl`.
      kafka_ssl_ca_location: ./certs/kafka_ca_cert.pem # Optional. Used to verify the SSL/TLS certificate of the Kafka broker.
      kafka_ssl_certificate_location: ./certs/client_cert.pem # Optional. Client SSL/TLS certificate for mTLS authentication.
      kafka_ssl_key_location: ./certs/client_key.pem # Optional. Client SSL/TLS private key for mTLS authentication.
      kafka_ssl_key_password: ${secrets:kafka_ssl_key_password} # Optional. Password for the client SSL/TLS private key, if encrypted.
      kafka_enable_ssl_certificate_verification: true # Default is `true`. Set to `false` to disable SSL/TLS certificate verification.
      kafka_ssl_endpoint_identification_algorithm: https # Default is `https`. Valid values are `none` and `https`.
      batch_max_size: 10000 # Default is `10000`. Maximum number of change events to batch together before processing.
      batch_max_duration: 1s # Default is `1s`. Maximum time to wait for a batch to fill before processing.

    acceleration:
      enabled: true # Acceleration is required for the debezium connector.
      engine: cayenne
      refresh_mode: changes # Optional. If specified, this is required to be set to `changes` - any other value is an error.
      mode: file # Persistence is recommended to not have to rebuild the table each time Spice starts.
```

## Overview

Upon startup, Spice subscribes to the specified Debezium-managed Kafka topic using either a uniquely generated consumer group or a custom one specified via `kafka_consumer_group_id`. If a persistent acceleration engine is used (with `mode: file`), data is fetched starting from the last processed record, so Spice can resume without reprocessing all historical change events.

When its changes stream starts, Spice reads the newest offset of each partition of the topic, and reports the dataset ready only after it has applied every change event up to those offsets. After a restart with a persistent acceleration, the first query after the dataset is ready therefore returns each row's state as of the latest change event on the topic when Spice started, not an older version. Change events produced after the stream starts do not delay readiness. Until the broker returns those offsets, Spice retries with backoff and the dataset stays not ready. A change event that fails to convert counts as applied: Spice reports it as an error rather than waiting for it.

For running this connector in production, see the [Deployment Guide](./deployment.md).

## Change Events That Fail to Decode

Spice decodes each change event in a batch read from Kafka on its own. When an event cannot be decoded, for example because it is missing a required field, Spice skips that event and applies the other events of the batch in order. Each skipped event:

- Logs an error that names the dataset, the Kafka topic, partition, and offset, and the kind of decode error. The log does not include the row or its field values.
- Increments the `dataset_acceleration_cdc_decode_errors` counter, labeled by `dataset`. See [Observability](../../../features/observability/index.md).
- Sets the dataset's status to `Error`. The status stays `Error` while later events apply, because the acceleration is missing the skipped change, and returns to `Ready` only after a full refresh or an acceleration snapshot load succeeds, or after the runtime restarts.

An event that does not carry a required column, such as an event written before the source table gained a `NOT NULL DEFAULT` column, takes the default that the dataset's Debezium schema declares for the column. A missing nullable column is `NULL`, and a missing required column without a declared default fails to decode.

An event also fails to decode when it carries a value that its column cannot hold: a value whose JSON type is not the one the column's type is read from, such as a string for a column declared `float64` in `columns`, an integer outside the range of the column's type, or a `null` for a required column. The cause in the log names the column, its type, and the kind of value received:

```text
Failed to decode a change event for dataset 'orders' from Kafka topic 'dbserver1.public.orders' partition 0 offset 42, so that event was skipped and the dataset is Error until a full refresh or restart. Cause: column_type_mismatch: column 'amount' is declared `Float64`, but a change event carries a string for it. See: https://spiceai.org/docs/components/data-connectors/debezium
```

[Column types and JSON values](../../../features/cdc/debezium-ingest.md#column-types-and-json-values) lists the JSON value each column type is read from. In v2.4 and earlier, Spice stored `NULL` for such a value and applied the event.

A float column reads the strings `"NaN"`, `"Infinity"`, and `"-Infinity"`, which is how Kafka Connect's JSON converter writes a float that is not finite, as those values, unless the event's schema gives the source field another Kafka Connect type, such as `string` or `bytes`. A delete is applied by the topic's key, and Spice skips a delete whose `before` carries `null` for a key column (cause `delete_key_not_carried`). Spice reads the rest of `before` too, as it reads the row of any other event, and skips a delete with a value that its column cannot hold. A delete never goes by its key alone: `before` disagrees with the schema Spice holds only when the source table has changed since Spice read it, and the key may have changed with it. A skipped delete is reported like any other skipped event, as described above.

## Consumer Group Management

The Debezium connector manages consumer groups to ensure data consistency across restarts. Offsets are committed to Kafka, so Spice can track consumption progress.

With a persistent acceleration, Spice stores the offset of the last message it processed in each partition with the accelerated rows and, after a restart, resumes from those stored offsets rather than from the consumer group's committed offsets. When the group assigns it partitions, Spice starts fetching each one at the message after its stored offset (the stored offset plus one) and commits that position to the group, so the group's committed offsets match the acceleration.

**Default behavior:** When no `kafka_consumer_group_id` is specified, Spice automatically generates a unique consumer group ID and stores it in the acceleration metadata. On subsequent restarts, Spice retrieves and reuses this stored consumer group ID to maintain offset tracking and resume consumption from where it left off.

**Custom consumer group:** If you specify a custom `kafka_consumer_group_id`, Spice stores this ID in the acceleration metadata. The same consumer group must be used on subsequent restarts. If no acceleration data exists and a custom consumer group is provided, Spice will reset its position to the oldest available offset and begin consuming from the start of the topic.

**Consumer group mismatch error:** Spice will return an error if a restart is attempted with a different consumer group than what is stored in the acceleration metadata. This applies to both auto-generated and custom consumer group IDs. This safeguard prevents data inconsistency that could occur from mixing offsets between different consumer groups.

To resolve a consumer group mismatch, either:
- Use the same consumer group ID as stored in the acceleration
- Reset the acceleration data to start fresh with a new consumer group

## Configuration

### `from`

The `from` field takes the form of `debezium:kafka_topic` where `kafka_topic` is the name of the Kafka topic where Debezium is notifying consumers about any upstream changes. In the example above it would listen to the `my_kafka_topic_with_debezium_changes` topic.

### `name`

The dataset name. This will be used as the table name within Spice.

```yaml
datasets:
  - from: debezium:my_kafka_topic_with_debezium_changes
    name: cool_dataset
```

```sql
SELECT COUNT(*) FROM cool_dataset;
```

```shell
+----------+
| count(*) |
+----------+
| 6001215  |
+----------+
```

The dataset name cannot be a [reserved keyword](../../../reference/spicepod/keywords.md).

### `params`

| Parameter Name                                | Description                                                                                                                                                                                                                                                                                                                     |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `debezium_transport`                          | Optional. The message broker transport to use. The default is `kafka`. Possible values:<ul><li>`kafka`: Use Kafka as the message broker transport. Spice may support additional transports in the future.</li></ul>                                                                                                             |
| `debezium_message_format`                     | Optional. The message format to use. The default is `json`. Possible values: <ul><li>`json`: Use JSON as the message format. Spice is expected to support additional message formats in the future, like `avro`.</li></ul>                                                                                                      |
| `kafka_bootstrap_servers`                     | **Required**. A list of host/port pairs for establishing the initial Kafka cluster connection. The client will use all servers, regardless of the bootstrapping servers specified here. This list only affects the initial hosts used to discover the full server set and should be formatted as `host1:port1,host2:port2,...`. |
| `kafka_security_protocol`                     | Security protocol for Kafka connections. Default: `sasl_ssl`. Options: <ul><li>`plaintext`</li><li>`ssl`</li><li>`sasl_plaintext`</li><li>`sasl_ssl`</li></ul>                                                                                                                                                                  |
| `kafka_sasl_mechanism`                        | SASL (Simple Authentication and Security Layer) authentication mechanism. Default: `SCRAM-SHA-512`. Options: <ul><li>`PLAIN`</li><li>`SCRAM-SHA-256`</li><li>`SCRAM-SHA-512`</li></ul>                                                                                                                                          |
| `kafka_sasl_username`                         | SASL username.                                                                                                                                                                                                                                                                                                                  |
| `kafka_sasl_password`                         | SASL password.                                                                                                                                                                                                                                                                                                                  |
| `kafka_ssl_ca_location`                       | Path to the SSL/TLS CA certificate file for server verification.                                                                                                                                                                                                                                                                |
| `kafka_ssl_certificate_location`              | Path to the client SSL/TLS certificate file for mTLS authentication.                                                                                                                                                                                                                                                            |
| `kafka_ssl_key_location`                      | Path to the client SSL/TLS private key file for mTLS authentication.                                                                                                                                                                                                                                                            |
| `kafka_ssl_key_password`                      | Password for the client SSL/TLS private key, if encrypted.                                                                                                                                                                                                                                                                      |
| `kafka_enable_ssl_certificate_verification`   | Enable SSL/TLS certificate verification. Default: `true`.                                                                                                                                                                                                                                                                       |
| `kafka_ssl_endpoint_identification_algorithm` | SSL/TLS endpoint identification algorithm. Default: `https`. Options: <ul><li>`none`</li><li>`https`</li></ul>                                                                                                                                                                                                                  |
| `kafka_consumer_group_id`                     | Kafka consumer group ID to use. If not set, a unique ID will be generated automatically. The consumer group ID (whether auto-generated or custom) is stored in the acceleration metadata and must remain consistent across restarts. See [Consumer Group Management](#consumer-group-management) for details.                   |
| `batch_max_size`                              | Maximum number of change events to batch together before processing. Default: `10000`.                                                                                                                                                                                                                                          |
| `batch_max_duration`                          | Maximum time to wait for a batch to fill before processing. Default: `1s`.                                                                                                                                                                                                                                                      |
| `schema_evolution`                            | Enable automatic schema evolution detection on reload. When `true`, the connector peeks at the latest Kafka message to detect schema changes. Default: `false`.                                                                                                                                                                 |

### `metrics`

The connector supports the following optional [component metrics](../../../features/observability/component_metrics.md):

| Metric Name              | Type    | Description                                                                          |
| ------------------------ | ------- | ------------------------------------------------------------------------------------ |
| `bytes_consumed_total`   | Counter | Total number of bytes consumed from the Kafka topic                                  |
| `records_consumed_total` | Counter | Total number of records (messages) consumed from Kafka topics                        |
| `records_lag`            | Gauge   | Total consumer lag across all topic partitions (number of messages not yet consumed) |

These metrics are not enabled by default, enable them by setting the `metrics` parameter:

```yaml
datasets:
  - from: debezium:my_kafka_topic_with_debezium_changes
    name: cool_dataset
    metrics:
      - name: records_lag
      - name: records_consumed_total
      - name: bytes_consumed_total
    params: 
    ...

```

### Acceleration Settings

:::warning

Using the Debezium connector **requires** [acceleration](../../data-accelerators/index.md) to be enabled.

:::

The following settings are required:

| Parameter Name | Description                                                                                                                                                                                                                                                                                                                                                |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `enabled`      | Required. Must be set to `true` to enable acceleration.                                                                                                                                                                                                                                                                                                    |
| `engine`       | Required. The acceleration engine to use. Possible valid values: <ul><li>`cayenne`: Use [Spice Cayenne](../../data-accelerators/cayenne/index.md) as the acceleration engine.</li></ul> |
| `refresh_mode` | Optional. The refresh mode to use. If specified, this must be set to `changes`. Any other value is an error.                                                                                                                                                                                                                                               |
| `mode`         | Optional. The persistence mode to use. When using the `cayenne` engine, it is recommended to set this to `file` to persist the data across restarts. Spice also persists metadata about the dataset, so it can resume from the last known state of the dataset instead of re-fetching the entire dataset.                                     |

### Kafka message keys

Every acceleration engine applies Debezium updates and deletes by the Kafka message key, so each message on the topic must carry one. A dataset whose messages carry no key fails to load with this error:

```text
The Debezium messages for this dataset carry no Kafka message key, so updates and deletes cannot be applied to its acceleration. Give the source table a primary key, or set `message.key.columns` in the Debezium connector, so that each message carries a key. For details, visit: https://spiceai.org/docs/components/data-connectors/debezium
```

Give the source table a primary key, or set `message.key.columns` in the Debezium connector (see the [PostgreSQL connector's property](https://debezium.io/documentation/reference/stable/connectors/postgresql.html#postgresql-property-message-key-columns); other Debezium connectors have the same property). Declaring `acceleration.primary_key` in the Spicepod does not help, because the key must be in the messages.

Spice checks for a key when the dataset loads. A topic with no messages at that point loads only when the dataset declares typed `columns` and `acceleration.primary_key`; without `acceleration.primary_key`, it fails with the error above. Spice then applies later changes by those key columns, read from each message's value, and does not check whether each message carries a Kafka key.

With a persistent acceleration (`mode: file`), the first load stores the dataset's Debezium metadata, including its key columns, before the key check runs, and later loads reuse the stored metadata. A dataset that failed the check therefore keeps failing after the source is fixed, or after `acceleration.primary_key` is added, until its acceleration starts again from empty state.

## Timestamp Columns

A column declared in `columns` with `type: timestamptz` or `type: timestamp` holds nanoseconds, and a column declared as `Timestamp(Microsecond)` or `Timestamp(Millisecond)` holds that unit. Spice converts each change event's timestamp value into the declared column's unit:

- An ISO 8601 string with `Z` or a UTC offset, such as Debezium's `io.debezium.time.ZonedTimestamp` value `2026-11-18T21:00:00.123456Z`, is converted for a column declared with or without a time zone. A string without `Z` or an offset, such as `2026-11-18T21:00:00`, is not a timestamp and fails the change event.
- An integer is read in the unit of its Debezium type in the event's schema: milliseconds for `io.debezium.time.Timestamp` and Kafka Connect's `org.apache.kafka.connect.data.Timestamp`, microseconds for `io.debezium.time.MicroTimestamp`, and nanoseconds for `io.debezium.time.NanoTimestamp`.
- An integer with no Debezium type in the schema is read in the column's own unit when the column is declared in milliseconds or microseconds.

A change event fails, with an error that names the column, instead of loading a wrong value when a value does not fit the column's unit (a nanosecond column holds 1677 through 2262), when a value is not a timestamp, when an integer has a Debezium type that is not a timestamp, such as `io.debezium.time.Date`, or when an integer in a second or nanosecond column has no Debezium type:

```text
Failed to ingest a change event: the integer value 1795035600123456 of column 'at' has no Debezium timestamp type, so its unit is unknown. Send change events with their schema, or declare the column with the unit of its values, such as `Timestamp(Microsecond)` or `Timestamp(Microsecond, UTC)`. See: https://spiceai.org/docs/components/data-connectors/debezium
```

## JSON Nesting

When a change event carries many fields but you only need a few as discrete columns, you can consolidate the rest into a single JSON column using the `json_object` metadata option. Declare the fields you want as top-level columns explicitly in the `columns` list, then add a "catch-all" column with `json_object: "*"` metadata — every field not otherwise listed is nested into it as a JSON object. This applies to the change-stream (CDC) events the connector decomposes into the accelerator.

```yaml
datasets:
  - from: debezium:my_kafka_topic_with_debezium_changes
    name: orders
    columns:
      - name: id
      - name: status
      - name: data_json
        metadata:
          json_object: '*'
    acceleration:
      enabled: true
      engine: cayenne
      refresh_mode: changes
```

Any field other than `id`, `status`, and `data_json` is folded into `data_json` as a JSON object. Primary-key columns must be declared explicitly and cannot be folded into the catch-all column.

:::warning[Limitations]

- The `json_object` metadata only accepts `"*"` as its value, which captures all unspecified fields.
- Only one column can carry the `json_object` metadata; declaring more than one is an error.

:::

## Limitations

- **Kafka and JSON only.** `debezium_transport` accepts only `kafka`, and `debezium_message_format` accepts only `json`. Avro messages and schema registries are not supported. A dataset that sets another value fails to load.
- **An acceleration holds only what the topic still holds.** When an acceleration starts from empty state, Spice reads the topic from its oldest retained offset. That happens on a dataset's first load, after its acceleration data is removed, and on every restart when the acceleration is not persisted (`mode: file`). Rows whose change events Kafka has already deleted under the topic's retention policy are missing from the acceleration. Before an acceleration starts from empty state, make sure the topic still holds each row's latest change, for example by having Debezium take a new snapshot of the table. Log compaction also keeps the latest change of each row, but a dataset that falls behind on a compacted topic can miss deletes. See [Compacted Topics](./deployment.md#compacted-topics).
- **The topic of a persisted acceleration cannot change.** One dataset reads one topic. When `from` names a different topic than the one a persisted acceleration was built from, the dataset fails to load with `The topic has changed from <old> to <new>`. Rename the dataset, or remove its acceleration data so it starts from empty state.
- **Some field types fail the whole dataset.** When a column's type comes from the change events' schema, a field of Kafka Connect type `int8` or `map`, or of type `struct` other than `io.debezium.data.VariableScaleDecimal` (such as Debezium's geometry types), fails the dataset with `Debezium field type <type> not supported yet`. The column is not skipped. Exclude the column in the Debezium connector, for example with `column.exclude.list`.
- **Some field types fail each change event that carries them.** The dataset loads, but each change event that carries one of these values fails to decode and is skipped, as [Change Events That Fail to Decode](#change-events-that-fail-to-decode) describes:
  - `io.debezium.time.Time` values;
  - `org.apache.kafka.connect.data.Decimal` values with a precision above 38;
  - arrays whose items are not strings, booleans, 16-, 32-, or 64-bit integers, or floating-point numbers.
- **A declared `time` or `numeric` column can hold a wrong value.** When a dataset declares `columns`, Spice reads an integer time as microseconds and a decimal at the declared scale, whatever the source column uses. It reports an error only when the result does not fit the column.
  - A time that Debezium sends as milliseconds is stored 1,000 times too small. `12:34:56.789` from a PostgreSQL `time(3)` column becomes `00:00:45.296789`. This affects `io.debezium.time.Time` and `org.apache.kafka.connect.data.Time` fields. An `io.debezium.time.NanoTime` value is stored 1,000 times too large. For a time in milliseconds, declare the column `int`, and read it as a time with `CAST(arrow_cast(ms, 'Time32(Millisecond)') AS time)`.
  - A decimal sent as a base64 string, which is Debezium's default (`decimal.handling.mode=precise`), has its decimal point moved when its scale differs from the declared one. `12.3456` from a `numeric(20, 4)` column becomes `0.123456` in a column declared `numeric(30, 6)`. Declare the column with the scale of its source column.

## Secrets

Spice integrates with multiple secret stores to help manage sensitive data securely. For detailed information on supported secret stores, refer to the [secret stores documentation](../../secret-stores/index.md). Additionally, learn how to use referenced secrets in component parameters by visiting the [using referenced secrets guide](../../secret-stores/index.md#using-secrets).

## Cookbook

- See an example of configuring a dataset to use CDC with Debezium by following the sample [Streaming changes in real-time with Debezium CDC](https://github.com/spiceai/cookbook/tree/trunk/cdc-debezium#readme).

- An example of [Streaming changes in real-time with Debezium CDC and SASL/SCRAM authentication](https://github.com/spiceai/cookbook/tree/trunk/cdc-debezium/sasl-scram#readme) is available as well.
