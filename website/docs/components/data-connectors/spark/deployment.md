---
title: 'Apache Spark Data Connector Deployment Guide'
sidebar_label: 'Deployment Guide'
description: 'Operating guide for the Apache Spark data connector in production: authentication, TLS, sessions, outages, sizing, monitoring, and known limitations.'
sidebar_position: 10
pagination_prev: null
pagination_next: null
tags:
  - data-connectors
  - spark
  - observability
---

Production operating guide for the [Apache Spark data connector](./index.md) covering authentication, TLS, sessions, outages, sizing, monitoring, and known limitations. For the connection options, see [Configuration](./index.md#configuration).

## Authentication and Secrets

The connector signs in with a bearer token, set as `token` in `spark_remote`. A Spark Connect server checks it when it is started with the [`SPARK_CONNECT_AUTHENTICATE_TOKEN`](https://github.com/apache/spark/blob/v4.0.0/sql/connect/server/src/main/scala/org/apache/spark/sql/connect/config/Connect.scala) environment variable (Spark 4.0 and later). An [authenticating proxy](https://spark.apache.org/docs/latest/spark-connect-overview.html#client-application-authentication) in front of the server can check it instead.

Keep the token in a [secret store](../../secret-stores/index.md):

```yaml
datasets:
  - from: spark:sales.orders
    name: orders
    params:
      spark_remote: sc://spark.example.com:443/;use_ssl=true;user_id=spice;token=${secrets:SPARK_TOKEN}
```

The token is read when the dataset loads and is not renewed. Restart Spice after replacing it.

Spark Connect does not limit what a signed-in client can run. Give the server Spice connects to read access only to the storage and catalogs that Spice queries.

## TLS

Set `use_ssl=true` to connect with TLS. Spice checks the server's certificate against the operating system's certificate store. For a certificate from a private CA, add the CA to that store on the host or in the image that runs Spice.

:::warning
A `token` does not turn on TLS, as it does in [Spark's own clients](https://github.com/apache/spark/blob/master/sql/connect/docs/client-connection-string.md). Without `use_ssl=true`, Spice sends the token and the data unencrypted.
:::

The Spark Connect server does not serve TLS itself. Put a proxy that supports gRPC in front of it.

## Sessions and Outages

Each dataset opens its own connection and its own Spark session, and all queries on the dataset share them.

- **Idle sessions.** Spark closes a session that receives no requests, after 60 minutes by default. The next query opens a new session and runs again, without an error.
- **At startup.** A dataset whose server does not answer, or whose sign-in or table name is refused, is not available to queries. Spice logs the reason and keeps trying to load it. Spice does not have to be restarted.
- **A stopped server.** Spice reconnects once. If that fails, the query fails at once with `transport error`.
- **Recovery.** Queries work again when the server does, without a restart.
- **Accelerated datasets** keep answering with the rows of their last refresh while the server is down, and refresh again when it is back.
- **A server that accepts connections and does not answer.** Queries wait without a time limit, and many of them can stop other queries. See [Known Limitations](#known-limitations).

There are no parameters for timeouts or retries.

## Capacity and Sizing

- **Sessions.** Spark holds one session for each Spark dataset of each Spice instance.
- **Memory in Spice.** Spice collects the whole answer of a query before it uses the first row, so size the memory of Spice for the largest result a query or refresh reads. Select fewer columns, filter, or aggregate to keep results small.
- **Pushdown.** Spice sends filters, joins between datasets on the same server, and aggregations to Spark where it can. Run `EXPLAIN` on frequent queries to see the SQL that Spark receives. Spice keeps expressions that Spark evaluates differently, and evaluates them over the rows Spark returns, see [Limitations](./index.md#limitations).
- **Acceleration.** Spark schedules a job for each query. Use [data acceleration](../../../features/data-acceleration/index.md) for frequent or low-latency queries, and to keep answering while Spark is down.

## Monitoring

The connector registers no metrics of its own. Monitor:

- Spice's query metrics, and refresh metrics for accelerated datasets. See [Component Metrics](../../../features/observability/component_metrics.md).
- Dataset status, with `GET /v1/datasets?status=true`.
- The log message `Spark Connect session is stale or broken`. One after an idle period is expected. Repeated ones mean that Spark cannot be reached.
- The jobs that Spice starts, in the [Spark web UI](https://spark.apache.org/docs/latest/web-ui.html).

Queries and acceleration refreshes on Spark datasets are recorded in [task history](../../../reference/task_history.md) as their enclosing query and refresh tasks.

## Known Limitations

- **Answers in large messages fail.** Spice reads messages of up to 4 MiB from Spark, and a query or refresh with a larger one fails with `decoded message length too large`. Spark puts up to 10,000 rows of a partition in one message, so rows of about 420 bytes or more can be enough. To make Spark send smaller messages, start the Spark Connect server with [`spark.connect.grpc.arrow.maxBatchSize`](https://spark.apache.org/docs/latest/configuration.html#spark-connect) set to `4m`. Its default is 128 MiB since Spark 4.0. Spark only estimates the size, so some messages can still be too large, for example with large rows or many decimal columns. If queries still fail, set a smaller value. A single row larger than 4 MiB always fails.
- **Queries can hang while the server does not answer.** Many queries waiting on such a server can stop every other query, including queries on other datasets, and they may not recover when the server does. `/health` still reports success. Set a timeout in the client, and restart Spice if queries keep timing out.
- **The answer is not streamed.** See [Capacity and Sizing](#capacity-and-sizing).
- **Only bearer tokens are supported.** The connector has no client certificates and no Kerberos.

The connector's page lists its other [limitations](./index.md#limitations), including expressions that return other values in Spark.

## Troubleshooting

| Symptom | Likely cause | Resolution |
| ------- | ------------ | ---------- |
| `Cannot connect to the dataset ... transport error` when a dataset loads | The server is down, the host or port is wrong, or `use_ssl` does not match the server. | Check the address, and set `use_ssl=true` only for a server or proxy that serves TLS. |
| `No authentication token provided` | The server requires a token and `spark_remote` has none. | Add `token`. See [Authentication and Secrets](#authentication-and-secrets). |
| `[TABLE_OR_VIEW_NOT_FOUND]` | The table does not exist, or its name differs in case. | Check the name in `from`. Quote each part that has uppercase letters. |
| `table ... not found` in a query | The dataset did not load. | Read the log for the reason. Spice keeps trying. |
| `decoded message length too large` | A message from Spark is larger than 4 MiB. | Set `spark.connect.grpc.arrow.maxBatchSize` to `4m` or less on the Spark Connect server. See [Known Limitations](#known-limitations). |
| `transport error` in a query | Spark stopped, or cannot be reached. | Start Spark. Spice does not need a restart. |
