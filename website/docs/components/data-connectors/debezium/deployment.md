---
title: 'Debezium Data Connector Deployment Guide'
sidebar_label: 'Deployment Guide'
description: 'Operating guide for the Debezium data connector in production: Kafka permissions, consumer groups, restarts, message retention, outages, schema changes, and monitoring.'
sidebar_position: 10
pagination_prev: null
pagination_next: null
tags:
  - data-connectors
  - debezium
  - observability
---

This guide covers running the [Debezium Data Connector](./index.md) in production: the Kafka permissions it needs, how consumer groups behave with several datasets or instances, what happens during restarts and outages, and what to monitor. It is about the `debezium:` connector, which reads change events from Kafka. For Debezium Server posting change events to Spice over HTTP, see [Debezium push ingest](../../../features/cdc/debezium-ingest.md).

## Topology

Each dataset follows one topic, which holds the changes of one source table. Each dataset has its own Kafka consumer, reads every partition of its topic, and keeps its own copy of the table. Several Spice instances can follow the same topic: each one reads all of it, so the brokers send the data once per dataset per instance.

:::warning[Do not share a consumer group]

Kafka divides a topic's partitions among the members of a consumer group. When two datasets, or two Spice instances, use the same `kafka_consumer_group_id`, each one receives only part of the changes. One can then report `Ready` and return a table with rows missing, without an error, while the other never becomes ready.

Leave `kafka_consumer_group_id` unset, so that Spice generates a different group for each dataset and instance. If your brokers require fixed names, give every dataset on every instance its own.

:::

Use `mode: file` for the acceleration, on storage that survives a restart. Spice then stores the offset of the last change it applied in each partition beside the rows, and resumes from there. With `mode: memory`, every restart reads the topic again from its oldest message.

## Authentication & Secrets

### Kafka Permissions

Spice only reads from Kafka. Each dataset's account needs these [Kafka permissions](https://kafka.apache.org/documentation/#security_authz):

| Resource | Operation | Used for |
| -------- | --------- | -------- |
| The topic | `Read` | Listing the topic's partitions and reading its change events. |
| Groups whose name starts with `spice.ai-<dataset>-` | `Read` | Reading the topic when `kafka_consumer_group_id` is not set. Spice names the group `spice.ai-<dataset>-<uuid>`. |
| The group in `kafka_consumer_group_id` | `Read` | Reading the topic when it is set. |

```shell
kafka-acls.sh --bootstrap-server broker1.example.com:9093 --command-config admin.properties \
  --add --allow-principal User:spice_reader --operation Read --topic dbserver1.public.orders

kafka-acls.sh --bootstrap-server broker1.example.com:9093 --command-config admin.properties \
  --add --allow-principal User:spice_reader --operation Read \
  --group spice.ai-orders- --resource-pattern-type prefixed
```

In the second command, `orders` is the dataset name. If you set `kafka_consumer_group_id`, grant that one group instead, with `--resource-pattern-type literal`.

### Spicepod

```yaml
datasets:
  - from: debezium:dbserver1.public.orders
    name: orders
    params:
      kafka_bootstrap_servers: broker1.example.com:9093,broker2.example.com:9093
      kafka_security_protocol: sasl_ssl
      kafka_sasl_mechanism: SCRAM-SHA-512
      kafka_sasl_username: ${secrets:KAFKA_USERNAME}
      kafka_sasl_password: ${secrets:KAFKA_PASSWORD}
      kafka_ssl_ca_location: /etc/spice/certs/kafka-ca.pem
    metrics:
      - name: records_lag
      - name: records_consumed_total
      - name: bytes_consumed_total
    acceleration:
      enabled: true
      engine: cayenne
      mode: file
      refresh_mode: changes
```

Keep the user name and password in a [secret store](../../secret-stores/index.md). Use `sasl_ssl`, the default, or `ssl` in production, and leave `kafka_enable_ssl_certificate_verification` on.

## Preparing the Source

- **Give every message a key.** Spice applies updates and deletes by the Kafka message key. Give the source table a primary key, or set `message.key.columns` in the Debezium connector. See [Kafka message keys](./index.md#kafka-message-keys).
- **On PostgreSQL, set `REPLICA IDENTITY FULL`** on each table, so that a delete carries the whole old row. Spice reads that row as well as the key, and skips a delete whose row it cannot read. See [Change Events That Fail to Decode](./index.md#change-events-that-fail-to-decode).
- **Send the schema with each event.** Spice reads column types from it. Debezium's JSON converter does this unless `value.converter.schemas.enable` is `false`.
- **Keep the delete events.** Debezium sends a delete as two messages: an event that carries the old row, then a [tombstone](https://kafka.apache.org/documentation/#compaction), which has a key and no value. Spice applies the event and skips the tombstone. See [Compacted Topics](#compacted-topics).

## Restarts

With `mode: file`, a restarted instance resumes after the last offset it stored, and `/v1/ready` returns `503` until the dataset holds every change that was on the topic when it started.

- **After a normal shutdown**, each dataset leaves its consumer group as Spice stops, so the restarted instance is ready as soon as it has caught up.
- **After an abrupt stop**, such as a crash or `SIGKILL`, the brokers hold the topic's partitions for the stopped instance until its session times out, about 45 seconds. Only then does the restarted instance start to catch up.

Plan deployments for this:

- Run at least two instances and replace them one at a time, waiting for `/v1/ready` to return `200`.
- Give startup probes a minute, plus the time Spice needs to read the changes made while it was down.

### Message Retention

A Debezium topic holds changes, not the table. Spice needs every change since the offset it stored, or, for a dataset with no stored data, enough of the topic to rebuild the table.

Set the topic's retention to longer than the longest time Spice can be down, plus the time it needs to catch up.

:::warning

If changes expire before Spice reads them, the dataset is wrong and does not say so. It continues at the oldest change the topic still holds and reports `Ready`. Rows inserted or updated by the expired changes are missing or out of date, and rows they deleted are still there. The only sign is a line in the log that contains `offset reset` and `Offset out of range`. Alert on it, and [rebuild the dataset](#rebuilding-a-dataset).

:::

### Compacted Topics

:::warning

On a topic with `cleanup.policy=compact`, a dataset that was behind can keep rows that the source table deleted, with no error and nothing in the log. Compaction removes the event of a delete and leaves its tombstone. An instance that had already stored the row, and reads the topic after that, skips the tombstone, so the row stays.

:::

Set the topic's `min.compaction.lag.ms` to longer than the longest time Spice can be down, plus the time it needs to catch up. Kafka then keeps each delete event for at least that long. If Spice was down for longer, [rebuild the dataset](#rebuilding-a-dataset).

## Outages and Recovery

| Situation | What Spice does |
| --------- | --------------- |
| The brokers are unreachable when Spice restarts with stored rows | `/v1/ready` returns `503`. Spice retries, and becomes ready with the current rows once the brokers are back, without a restart. |
| The brokers are unreachable after the dataset has loaded | Queries keep returning the rows already loaded, `/v1/ready` returns `200`, and the dataset stays `Ready`. Spice logs `All Kafka brokers are down for dataset '<name>'` and retries. |
| The brokers come back | Spice resumes after the last change it stored and catches up, without a restart. |
| Partitions are added to the topic | Spice finds them within about 5 minutes and reads each from its first change. Changes can then be applied in the wrong order. See the warning below. |

:::warning[Do not add partitions to a topic that holds changes]

Kafka keeps the order of messages only within a partition, and [adding partitions](https://kafka.apache.org/documentation/#basic_ops_modify_topic) can move a row's later changes to another partition than its earlier ones. Spice applies changes in the order it reads them, so an older change can replace a newer one, or bring back a deleted row. To get more partitions, create a new topic with the number you need, and [rebuild the dataset](#rebuilding-a-dataset) from it.

:::

While the broker is down, Debezium cannot publish either. It keeps its place in the source database's log and continues from there once it runs again, if the database still has that part of the log. Keep the log, such as the MySQL binlog, for longer than the longest outage. If Debezium loses its place, a new snapshot into the same topic is not enough, because it does not report the rows deleted in between: [rebuild the dataset](#rebuilding-a-dataset). Debezium Server can stop when a broker is away for long, so run it under a supervisor that restarts it, with its offsets on storage that survives the restart.

### Changes Spice Cannot Read

Spice skips a change event it cannot decode and applies the ones around it. The dataset's status becomes `Error` with the cause, and queries keep working without that change. See [Change Events That Fail to Decode](./index.md#change-events-that-fail-to-decode).

- **When the dataset had already loaded**, `/v1/ready` keeps returning `200`. After a restart the dataset reports `Ready` again, although the change is still missing, so record the error before you restart.
- **When the event is read during the first load**, or while a dataset is rebuilt, `/v1/ready` returns `503`.

Correct the cause first, such as a column declared with the wrong type, then [rebuild the dataset](#rebuilding-a-dataset).

### Rebuilding a Dataset

Rebuild a dataset when it has missed a change. Load it from a new topic that holds a complete snapshot of the source table. The old topic can repeat the problem: it still holds the event that Spice could not read, and if that event was a delete, the deleted row comes back.

These steps are for a dataset without [acceleration snapshots](../../../features/data-acceleration/snapshots.md). With snapshots enabled, Spice can restore the old rows and the old topic's position from a snapshot. In that case, use steps 1 and 2 to load a dataset under a new name, and keep that one instead of the original.

1. Set up a second Debezium connector for the table that takes a full snapshot into a new topic. It must share nothing with the first one: give it its own name, `topic.prefix` and stored offsets. On PostgreSQL, also give it its own `slot.name` and `publication.name`. With a shared publication, the second connector can stop the first one from receiving its other tables. On MySQL, give it its own `database.server.id`. See Debezium's documentation for your database, such as [several PostgreSQL connectors](https://debezium.io/documentation/reference/stable/connectors/postgresql.html#postgresql-connector-configuring-multiple-connectors).
2. Add a second dataset with another name that reads the new topic, and set no `kafka_consumer_group_id`. Check that its status is `Ready` and that its rows match the source table, then remove it.
3. In the original dataset, set `from` to the new topic, remove or change `kafka_consumer_group_id`, and set [`mode: file_create`](../../../reference/spicepod/datasets.md#accelerationmode). Restart Spice. It deletes the stored rows and loads the new topic from its first message.
4. When the dataset is `Ready`, set `mode: file` again. With `file_create`, every restart rebuilds the dataset.

Leave the first connector running while anything still reads one of its topics. One connector often serves several tables, and their datasets stay `Ready` when it stops.

## Monitoring

Enable the [component metrics](../../../features/observability/component_metrics.md) as shown in [Spicepod](#spicepod).

| Signal | Alert when |
| ------ | ---------- |
| `records_lag` | It keeps rising. Spice is reading more slowly than Debezium writes. |
| `records_consumed_total` | It stops rising while the source table changes. |
| `dataset_acceleration_cdc_decode_errors` | It rises. A change was skipped. |
| Dataset `status` from `GET /v1/datasets?status=true` | It is `Error`. |
| `All Kafka brokers are down for dataset` in the log | It repeats for longer than a broker restart takes. |
| `offset reset` in the log | It appears. Changes expired before Spice read them. |

Monitor Debezium too. When it stops, the topic goes quiet and Spice has nothing to report: the dataset stays `Ready` with rows that no longer change.

## Troubleshooting

| Symptom | Likely cause | Resolution |
| ------- | ------------ | ---------- |
| `GroupAuthorizationFailed` | The account cannot use the consumer group. | Grant `Read` on the group. See [Kafka Permissions](#kafka-permissions). |
| `No message received from Kafka topic`, although the topic holds messages | The account cannot read the topic. The message does not say so. | Grant `Read` on the topic. See [Kafka Permissions](#kafka-permissions). |
| `No message received from Kafka topic`, and the topic is empty or does not exist | Debezium has not written to the topic yet, and the dataset declares no `columns`. | Start Debezium first, or declare `columns` with types and `acceleration.primary_key`. |
| `carry no Kafka message key` | The source table has no primary key. | See [Kafka message keys](./index.md#kafka-message-keys). |
| Rows are missing with no error | Another dataset or instance uses the same `kafka_consumer_group_id`. | Give each one its own group. See [Topology](#topology), then [rebuild the dataset](#rebuilding-a-dataset). |
| `belongs to a different Kafka consumer group` | `kafka_consumer_group_id` changed after the dataset was first loaded. | Set the earlier group again, or [rebuild the dataset](#rebuilding-a-dataset). |
| `The topic has changed from` | `from` names another topic than the one the stored rows came from. | Rename the dataset, or [rebuild it](#rebuilding-a-dataset). |
