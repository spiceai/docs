---
title: 'Kafka Data Connector Deployment Guide'
sidebar_label: 'Deployment Guide'
description: 'Operating guide for the Kafka data connector in production: permissions, consumer groups, restarts, message retention, outage behavior, and monitoring.'
sidebar_position: 10
pagination_prev: null
pagination_next: null
tags:
  - data-connectors
  - kafka
  - observability
---

This guide covers running the [Kafka Data Connector](./index.md) in production: the permissions it needs, how consumer groups behave with several datasets or instances, what happens during restarts and outages, and what to monitor.

## Topology

Each Kafka dataset has its own consumer, reads every partition of its topic, and keeps its own copy of the rows. Several Spice instances can load the same topic behind a load balancer: each one then reads the whole topic, so the brokers send the data once per dataset per instance.

:::warning[Do not share a consumer group]

Kafka divides a topic's partitions among the members of a consumer group. When two datasets, or two Spice instances, use the same `kafka_consumer_group_id`, each one receives only part of the new messages. One can then report `Ready` and return incomplete results without an error, while the other never becomes ready.

Leave `kafka_consumer_group_id` unset, so that Spice generates a different group for each dataset and instance. If your brokers require fixed names, give every dataset on every instance its own.

:::

Use `mode: file` for the acceleration, on storage that survives a restart. Spice then stores the offset of the last message it applied in each partition beside the rows, and resumes from there. With `mode: memory`, every restart reads the topic again from its oldest message, and rows whose messages have expired are gone.

## Authentication & Secrets

### Kafka Permissions

Each dataset's account needs these [Kafka permissions](https://kafka.apache.org/documentation/#security_authz):

| Resource | Operation | Used for |
| -------- | --------- | -------- |
| The topic | `Read` | Listing the topic's partitions and reading its messages. |
| Groups whose name starts with `spice.ai-<dataset>-` | `Read` | Reading the topic, and its first messages to infer the schema, when `kafka_consumer_group_id` is not set. Spice names the group `spice.ai-<dataset>-<uuid>`. |
| The group in `kafka_consumer_group_id` | `Read` | Reading the topic, and its first messages to infer the schema, when it is set. |

Schema inference reads the topic's partitions directly and joins no group, but the broker still checks the account's permission on the group it names. In v2.5.0-rc.1 and earlier, schema inference names a group that starts with `spice-schema-sample-`, so the account also needs `Read` on groups with that prefix, even when `kafka_consumer_group_id` is set. Without it, the dataset does not load and reports `GroupAuthorizationFailed`.

```shell
kafka-acls.sh --bootstrap-server broker1.example.com:9093 --command-config admin.properties \
  --add --allow-principal User:spice_reader --operation Read --topic orders

kafka-acls.sh --bootstrap-server broker1.example.com:9093 --command-config admin.properties \
  --add --allow-principal User:spice_reader --operation Read \
  --group spice.ai-orders- --resource-pattern-type prefixed
```

In the second command, `orders` is the dataset name. If you set `kafka_consumer_group_id`, grant that one group instead, with `--resource-pattern-type literal`. On v2.5.0-rc.1 and earlier, also grant the `spice-schema-sample-` prefix by adding `--group spice-schema-sample-` to a command with `--resource-pattern-type prefixed`.

### Spicepod

```yaml
datasets:
  - from: kafka:orders
    name: orders
    params:
      kafka_bootstrap_servers: broker1.example.com:9093,broker2.example.com:9093
      kafka_security_protocol: sasl_ssl
      kafka_sasl_mechanism: SCRAM-SHA-512
      kafka_sasl_username: ${secrets:KAFKA_USERNAME}
      kafka_sasl_password: ${secrets:KAFKA_PASSWORD}
      kafka_ssl_ca_location: /etc/spice/certs/kafka-ca.pem
      schema_infer_max_records: '100'
    metrics:
      - name: records_lag
      - name: records_consumed_total
      - name: bytes_consumed_total
    acceleration:
      enabled: true
      engine: cayenne
      mode: file
      refresh_mode: append
```

Keep the user name and password in a [secret store](../../secret-stores/index.md). Use `sasl_ssl`, the default, or `ssl` in production, and leave `kafka_enable_ssl_certificate_verification` on. Spice reads credentials when the dataset loads, so restart it after changing them.

## Schema

Spice infers the columns once, from the first `schema_infer_max_records` messages, 1 by default, and keeps them with the acceleration. The dataset stays in `Initializing` until the topic holds that many messages.

- A field that no sampled message has does not become a column. Spice ignores it in later messages, without an error.
- A field that is a whole number in every sampled message becomes an `Int64` column. A later message with a fraction in that field cannot be read, and is handled as described in [Messages Spice Cannot Read](#messages-spice-cannot-read).
- To give such a field a wider type, or to add a field that is `null` in every sampled message, declare its type in [`columns[*].type`](../../../reference/spicepod/datasets.md#columnstype), for example `Float64`. Spice ignores some declared types: see [Decimals, Dates, and Timestamps](./index.md#decimals-dates-and-timestamps).
- A field that a message leaves out, or sets to `null`, reads as `NULL`.
- If a sampled message is not valid JSON, the dataset does not load. `batch_max_size` does not change this. Lower `schema_infer_max_records` so that the sample ends before that message. If it is the oldest message on the topic, the dataset cannot load until the message expires or is deleted from the topic.

To add a column later:

1. Raise `schema_infer_max_records` so that the sample reaches a message with the new field. Spice samples from the oldest messages, so with the default of `1` the field is left out again.
2. [Recreate the acceleration](#recreating-the-acceleration).
3. Check the columns with `DESCRIBE orders`.

### Recreating the Acceleration

:::danger

Recreating deletes every row the dataset holds, then loads only the messages the topic still has. Rows whose messages have expired are lost. Do this only when the topic still holds everything you need, or after you copy the older rows elsewhere.

:::

1. Try the new settings first. Add a second dataset with another name that reads the same topic with the settings you plan to use, and no `kafka_consumer_group_id`. Check that it becomes ready with the columns and rows you expect, then remove it.
2. Set [`mode: file_create`](../../../reference/spicepod/datasets.md#accelerationmode) and restart Spice. It infers the columns again and reads the topic from its oldest message.
3. When the dataset is ready, set `mode: file` again. With `file_create`, every restart deletes the rows and loads the topic again.

## Restarts

With `mode: file`, a restarted Spice instance resumes after the last offset it stored. If Spice stops abruptly between writing rows and storing their offset, it reads those messages again and can add their rows twice. When Spice shuts down, each dataset's consumer leaves its group after the dataset's last writes are stored and their offsets committed, so the brokers give its partitions to the restarted instance without waiting for its session to time out. Spice waits at most 5 seconds for the consumers to leave, or what remains of the runtime's shutdown timeout when that is shorter, and then stops without them, for example when a broker does not answer. After an abrupt stop, or a shutdown whose consumers did not leave in time, the consumer is still in its group, and a restarted instance becomes ready about 45 seconds after it starts, because the brokers hold the topic's partitions for the stopped consumer until its session times out. `/v1/ready` returns `503` until then. A dataset with no stored data does not wait. In v2.5.0-rc.1 and earlier, a consumer does not leave its group when Spice shuts down, so every restart waits about 45 seconds.

Allow for this in deployments:

- Run at least two instances and replace them one at a time, waiting for `/v1/ready` to return `200`.
- Give startup probes more than a minute.

### Message Retention

Set the topic's retention to longer than the longest time Spice can be down, plus the time it needs to catch up.

:::warning

If messages expire before Spice reads them, their rows are missing from the dataset. Spice continues at the oldest message the topic still holds, and the dataset reports `Ready`. The only sign is a warning in the log that contains `offset reset` and `Offset out of range`.

:::

Rows whose messages have expired cannot be loaded from Kafka. Restore them from another source.

## Outages and Recovery

| Situation | What Spice does |
| --------- | --------------- |
| The brokers are unreachable at startup | The dataset does not load, and Spice retries until it does. |
| The brokers are unreachable after the dataset has loaded | Queries keep returning the rows already loaded, `/v1/ready` returns `200`, and the dataset stays `Ready`. Spice logs `All Kafka brokers are down for dataset '<name>'` and retries. |
| The brokers come back | Spice resumes at the next message without a restart. In a test with a 40 second outage, the next message appeared 46 seconds after the broker returned. |
| Partitions are added to the topic | Spice finds them within about 5 minutes and reads each from its first message. |

### Messages Spice Cannot Read

When a message is not valid JSON, or a value does not fit its column, Spice skips that message and loads the ones around it. The dataset's status becomes `Error` with the cause, the log has a line that contains `Changes stream error for <dataset>`, and `/v1/ready` keeps returning `200`.

Spice does not read the skipped message again. After a restart, the dataset reports `Ready`, although the row is still missing, so alert on the log line and record it before restarting.

A [tombstone](https://kafka.apache.org/documentation/#compaction), a message with no value, cannot be read either. A dataset whose topic starts with one does not load. Do not point the connector at a compacted topic that holds tombstones.

## Monitoring

Enable the [component metrics](../../../features/observability/component_metrics.md) as shown in [Spicepod](#spicepod). Their names carry the prefix `dataset_kafka_`.

| Signal | Alert when |
| ------ | ---------- |
| `records_lag` | It keeps rising. Spice is reading more slowly than producers write. |
| `records_consumed_total` | It stops rising while producers write. |
| Dataset `status` from `GET /v1/datasets?status=true` | It is `Error`. |
| `All Kafka brokers are down for dataset` in the log | It repeats for longer than a broker restart takes. |
| `offset reset` in the log | It appears. Messages expired before Spice read them. |

`librdkafka: Global error: PartitionEOF` is logged at level `DEBUG` under the `rdkafka::client` target each time Spice reaches the end of a partition, for Kafka and Debezium datasets. It is not a failure. In v2.5.0-rc.1 it is logged at level `ERROR`: exclude it from alerts on error lines there ([spiceai/spiceai#17552](https://github.com/spiceai/spiceai/issues/17552)). v2.4.x does not ask Kafka for end-of-partition events, so it does not log the line.

## Troubleshooting

| Symptom | Likely cause | Resolution |
| ------- | ------------ | ---------- |
| `TopicAuthorizationFailed` | The account cannot read the topic. | Grant `Read` on the topic. See [Kafka Permissions](#kafka-permissions). |
| `GroupAuthorizationFailed` | The account cannot use the consumer group, or, on v2.5.0-rc.1 and earlier, the group Spice samples with. | Add the group permissions in [Kafka Permissions](#kafka-permissions). |
| Startup takes about 45 seconds | The dataset resumes in the consumer group of an instance that stopped abruptly or whose consumer did not leave its group during shutdown, or of any stopped instance on v2.5.0-rc.1 and earlier. | Expected. See [Restarts](#restarts). |
| Rows are missing and the log contains `Offset out of range` | Messages expired while Spice was down. | Raise the topic's retention. See [Message Retention](#message-retention). |
| Rows are missing with no error | Another dataset or instance uses the same `kafka_consumer_group_id`. | Give each one its own group. See [Topology](#topology), then [Recreating the Acceleration](#recreating-the-acceleration) to load the missing rows. |
| The dataset is in `Error` after `Changes stream error` | A message could not be read. | See [Messages Spice Cannot Read](#messages-spice-cannot-read). |
| The dataset never becomes ready | The topic holds fewer messages than `schema_infer_max_records`, or another consumer shares its group. | Lower `schema_infer_max_records`, or give the dataset its own group. |
