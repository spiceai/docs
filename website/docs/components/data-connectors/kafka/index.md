---
title: 'Kafka Data Connector'
sidebar_label: 'Kafka Data Connector'
description: 'Kafka Data Connector Documentation'
tags:
  - data-connectors
  - kafka
  - component-metrics
---

The Kafka Data Connector enables direct acceleration of data from [Apache Kafka](https://kafka.apache.org/) topics using `refresh_mode: append` [acceleration](../../data-accelerators/index.md). This provides direct integration with existing Kafka-based event streaming infrastructure for real-time data acceleration and analytics.

```yaml
datasets:
  - from: kafka:my_kafka_topic
    name: my_dataset
    params:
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
      batch_max_size: 100000 # Default is `10000`. Maximum number of change events to batch together before processing.
      batch_max_duration: 1s # Default is `1s`. Maximum time to wait for a batch to fill before processing.

    acceleration:
      enabled: true # Acceleration is required for the kafka connector.
      engine: cayenne
      refresh_mode: append # Required. Must be set to `append` for the Kafka connector.
      mode: file # Persistence is recommended to not have to fully rebuild the table each time Spice starts.
```

## Overview

Upon startup, Spice subscribes to the specified topic using either a uniquely generated consumer group or a custom one specified via `kafka_consumer_group_id`. If a persistent acceleration engine is used (with `mode: file`), data is fetched starting from the last processed record, so Spice can resume without reprocessing all historical data.

Schema is automatically inferred from the first available topic message in JSON format. The connector creates the appropriate table schema for acceleration based on the detected data structure.

While Spice waits for the messages it infers the schema from, a transient broker error, such as a refused connection or all brokers being down, does not fail the dataset: the Kafka client tries the next broker address or reconnects, and Spice keeps waiting. If a transient error has occurred and no message arrives within 20 seconds of the start of the wait for a message, the dataset fails to load with that error. A common case is a `kafka_bootstrap_servers` of `localhost:<port>` on a host where `localhost` resolves to the IPv6 address `::1` first while the broker listens only on IPv4. The [Debezium connector](../debezium/index.md) waits the same way for its first change event. In v2.4.0 and earlier, the first transient error failed the dataset load.

When its changes stream starts, Spice reads the newest offset of each partition of the topic. A dataset whose acceleration starts empty, such as a `mode: memory` acceleration after a restart, reports ready only after Spice has applied every message up to those offsets, so its first query returns the rows of every message that was on the topic when Spice started. Messages produced after the stream starts do not delay readiness. Until the broker returns those offsets, Spice retries with backoff and the dataset stays not ready. A message that fails to convert counts as applied: Spice reports it as an error rather than waiting for it. A persistent acceleration (`mode: file`) that holds data from an earlier run becomes ready once the brokers give its partitions to the restarted instance: without that wait when the earlier run's consumers left their groups as Spice shut down, and about 45 seconds after Spice starts when they did not, such as after an abrupt stop or on v2.5.0-rc.1 or earlier. See [Restarts](./deployment.md#restarts). In v2.4.2 and earlier, a dataset whose acceleration started empty reported ready after its first batch and could return a partial result while Spice read the rest of the topic.

For running this connector in production, see the [Deployment Guide](./deployment.md).

## Consumer Group Management

The Kafka connector manages consumer groups to ensure data consistency across restarts. Offsets are committed to Kafka, so Spice can track consumption progress.

With a persistent acceleration, Spice stores the offset of the last message it processed in each partition with the accelerated rows and, after a restart, resumes from those stored offsets rather than from the consumer group's committed offsets. When the group assigns it partitions, Spice starts fetching each one at the message after its stored offset (the stored offset plus one) and commits that position to the group, so the group's committed offsets match the acceleration. In v2.4.1 and earlier, a restart resumed from the group's committed offsets instead. Spice commits those asynchronously after it stores the rows, so when a commit was lost, for example around a broker restart, the restart read again and appended messages the acceleration already held.

**Default behavior:** When no `kafka_consumer_group_id` is specified, Spice automatically generates a unique consumer group ID and stores it in the acceleration metadata. On subsequent restarts, Spice retrieves and reuses this stored consumer group ID to maintain offset tracking and resume consumption from where it left off.

**Custom consumer group:** If you specify a custom `kafka_consumer_group_id`, Spice stores this ID in the acceleration metadata. The same consumer group must be used on subsequent restarts. If no acceleration data exists and a custom consumer group is provided, Spice will reset its position to the oldest available offset and begin consuming from the start of the topic.

Do not use one group for several datasets or Spice instances: each then receives only part of the topic. See [Topology](./deployment.md#topology).

**Consumer group mismatch error:** Spice will return an error if a restart is attempted with a different consumer group than what is stored in the acceleration metadata. This applies to both auto-generated and custom consumer group IDs. This safeguard prevents data inconsistency that could occur from mixing offsets between different consumer groups.

To resolve a consumer group mismatch, either:
- Use the same consumer group ID as stored in the acceleration
- Reset the acceleration data to start fresh with a new consumer group

## Configuration

### `from`

The `from` field takes the form of `kafka:kafka_topic` where `kafka_topic` is the name of the Kafka topic to consume from.

```yaml
datasets:
  - from: kafka:user_events
    name: events
    ...
```

### `name`

The dataset name. This will be used as the table name within Spice.

```yaml
datasets:
  - from: kafka:orders_events
    name: orders
    ...
```

```sql
SELECT COUNT(*) FROM orders;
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
| `kafka_bootstrap_servers`                     | **Required**. A list of host/port pairs for establishing the initial Kafka cluster connection. The client will use all servers, regardless of the bootstrapping servers specified here. This list only affects the initial hosts used to discover the full server set and should be formatted as `host1:port1,host2:port2,...`. |
| `kafka_security_protocol`                     | Security protocol for Kafka connections. Default: `sasl_ssl`. Options: <ul><li>`plaintext`</li><li>`ssl`</li><li>`sasl_plaintext`</li><li>`sasl_ssl`</li></ul>                                                                                                                                                                  |
| `kafka_sasl_mechanism`                        | SASL (Simple Authentication and Security Layer) authentication mechanism. Default: `SCRAM-SHA-512`. Options: <ul><li>`PLAIN`</li><li>`SCRAM-SHA-256`</li><li>`SCRAM-SHA-512`</li></ul>                                                                                                                                          |
| `kafka_sasl_username`                         | SASL username. Required if `kafka_security_protocol` is `sasl_plaintext` or `sasl_ssl`.                                                                                                                                                                                                                                         |
| `kafka_sasl_password`                         | SASL password. Required if `kafka_security_protocol` is `sasl_plaintext` or `sasl_ssl`.                                                                                                                                                                                                                                         |
| `kafka_ssl_ca_location`                       | Path to the SSL/TLS CA certificate file for server verification.                                                                                                                                                                                                                                                                |
| `kafka_ssl_certificate_location`              | Path to the client SSL/TLS certificate file for mTLS authentication.                                                                                                                                                                                                                                                            |
| `kafka_ssl_key_location`                      | Path to the client SSL/TLS private key file for mTLS authentication.                                                                                                                                                                                                                                                            |
| `kafka_ssl_key_password`                      | Password for the client SSL/TLS private key, if encrypted.                                                                                                                                                                                                                                                                      |
| `kafka_enable_ssl_certificate_verification`   | Enable SSL/TLS certificate verification. Default: `true`.                                                                                                                                                                                                                                                                       |
| `kafka_ssl_endpoint_identification_algorithm` | SSL/TLS endpoint identification algorithm. Default: `https`. Options: <ul><li>`none`</li><li>`https`</li></ul>                                                                                                                                                                                                                  |
| `kafka_consumer_group_id`                     | Kafka consumer group id to use. If not set, a unique id will be generated.                                                                                                                                                                                                                                                      |
| `schema_infer_max_records`                    | Number of Kafka messages to sample for schema inference. Default: `1`. Increase if your data has optional fields or varying structure.                                                                                                                                                                                          |
| `flatten_json`                                | Set `true` to flatten nested structs in JSON as separate columns.                                                                                                                                                                                                                                                               |
| `batch_max_size`                              | Maximum number of change events to batch together before processing. Default: `10000`.                                                                                                                                                                                                                                          |
| `batch_max_duration`                          | Maximum time to wait for a batch to fill before processing. Default: `1s`.                                                                                                                                                                                                                                                      |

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
  - from: kafka:user_events
    name: events
    metrics:
      - name: records_lag
      - name: records_consumed_total
      - name: bytes_consumed_total
    params: 
    ...

```

### Acceleration Settings

:::warning

Using the Kafka connector **requires** [acceleration](../../data-accelerators/index.md) with `refresh_mode: append` enabled.

:::

The following settings are required:

| Parameter Name | Description                                                                                                                                                                                                                                                                                                                                                |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `enabled`      | Required. Must be set to `true` to enable acceleration.                                                                                                                                                                                                                                                                                                    |
| `engine`       | Required. The acceleration engine to use. Possible valid values: <ul><li>`cayenne`: Use [Spice Cayenne](../../data-accelerators/cayenne/index.md) as the acceleration engine.</li></ul> |
| `refresh_mode` | Required. The refresh mode to use. Must be set to `append` for the Kafka connector.                                                                                                                                                                                                                                                                        |
| `mode`         | Optional. The persistence mode to use. When using the `cayenne` engine, it is recommended to set this to `file` to persist the data across restarts. Spice persists metadata about the dataset, so it can resume from the last known state instead of re-processing all messages.                                                             |

## Data Format Support

The Kafka connector currently supports JSON-formatted messages. Schema is automatically inferred from the first available message in the topic, and all subsequent messages are expected to follow a compatible structure.

## Types

Spice infers each column's Apache Arrow type from the JSON values in the first `schema_infer_max_records` messages, and keeps that type with the acceleration.

| JSON value                                       | Arrow type                                      |
| ------------------------------------------------ | ----------------------------------------------- |
| Number with no fraction, in the 64-bit integer range | `Int64`                                     |
| Number with a fraction                           | `Float64`                                       |
| Whole number outside the 64-bit integer range    | `Float64`, rounded                              |
| String, including a date, a timestamp, or a number in quotes | `Utf8`                              |
| `true` or `false`                                | `Boolean`                                       |
| Array                                            | `List` of the element type                      |
| Object                                           | `Struct`, or one column per field with `flatten_json` |

What the sampled messages hold decides how later messages are read:

- **`null` or an empty array in every sampled message:** the column holds no value, and Spice skips each later message that has one. Raise `schema_infer_max_records` so that the sample includes a value. For a `null` field, you can instead declare the column's type.
- **Whole numbers in every sampled message:** the column is `Int64`, and Spice skips a later message with a fraction in that field. Declare the column as `Float64` to read both.
- **Both numbers and strings:** the column is `Utf8`, and Spice skips the messages that hold a number.

[Messages Spice Cannot Read](./deployment.md#messages-spice-cannot-read) describes how Spice reports a message it skips.

### Decimals, Dates, and Timestamps

:::warning

Spice ignores a `DECIMAL`, `DATE`, or `TIMESTAMP` type declared in [`columns[*].type`](../../../reference/spicepod/datasets.md#columnstype) for a field whose sampled values are numbers or strings, and logs no warning. The column keeps the type in the table above.

Filters and sums over a `Float64` column can give different results than over a decimal. For example, `discount BETWEEN 0.06 - 0.01 AND 0.06 + 0.01` leaves out rows whose discount is `0.07`.

:::

Cast these columns in a [view](../../../features/views/index.md), and query the view:

```yaml
datasets:
  - from: kafka:orders
    name: raw_orders
    params:
      kafka_bootstrap_servers: broker1:9092
      kafka_sasl_username: ${secrets:KAFKA_USERNAME}
      kafka_sasl_password: ${secrets:KAFKA_PASSWORD}
    acceleration:
      enabled: true
      engine: cayenne
      mode: file
      refresh_mode: append
views:
  - name: orders
    sql: |
      SELECT
        id,
        CAST(total AS DECIMAL(15, 2)) AS total,
        CAST(ordered_on AS DATE) AS ordered_on
      FROM raw_orders
```

A `Float64` holds about 15 significant digits. For values with more, have the producer send the number as a string, such as `"12345678901234567890.0123456789"`. Spice reads it as `Utf8` with every digit. In the view, cast it to a decimal wide enough for your values: `CAST(total AS DECIMAL(38, 10))` keeps that example exactly. A cast to fewer decimal places rounds the value, and a value with too many digits before the decimal point fails the query.

## Secrets

Spice integrates with multiple secret stores to help manage sensitive data securely. For detailed information on supported secret stores, refer to the [secret stores documentation](../../secret-stores/index.md). Additionally, learn how to use referenced secrets in component parameters by visiting the [using referenced secrets guide](../../secret-stores/index.md#using-secrets).

## Cookbook

- See how to query Kafka real-time data with other datasets using federated queries in [Live Orders Analytics example](https://github.com/spiceai/cookbook/blob/trunk/kafka/README.md).
