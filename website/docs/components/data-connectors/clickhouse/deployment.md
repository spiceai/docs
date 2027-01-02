---
title: 'ClickHouse Data Connector Deployment Guide'
sidebar_label: 'Deployment Guide'
description: 'Operating guide for the ClickHouse data connector in production: authentication, TLS, connection pooling and timeouts, sizing, observability, and known limitations.'
sidebar_position: 10
pagination_prev: null
pagination_next: null
tags:
  - data-connectors
  - clickhouse
  - observability
---

Production operating guide for the [ClickHouse data connector](./index.md) covering authentication, TLS, connection pooling and timeouts, sizing, observability, and known limitations. For the full parameter list, see [`params`](./index.md#params).

## Authentication and Secrets

The connector signs in with a ClickHouse username and password. Set them with `clickhouse_user` and `clickhouse_pass`, or in `clickhouse_connection_string`. With a connection string, the other connection parameters (`clickhouse_host`, `clickhouse_tcp_port`, `clickhouse_db`, `clickhouse_user` and `clickhouse_pass`) are ignored.

Keep the password, or the whole connection string, in a [secret store](../../secret-stores/index.md):

```yaml
datasets:
  - from: clickhouse:sales.orders
    name: orders
    params:
      clickhouse_host: clickhouse.example.com
      clickhouse_tcp_port: 9440
      clickhouse_db: sales
      clickhouse_user: spice_reader
      clickhouse_pass: ${secrets:CLICKHOUSE_PASS}
```

Give Spice a user of its own with read access to the tables it queries. The user must be allowed to change settings, because Spice sets [five of them](./index.md#limitations) on every query. `readonly = 2` permits that and refuses writes:

```sql
CREATE SETTINGS PROFILE spice_reader SETTINGS readonly = 2;
CREATE USER spice_reader IDENTIFIED BY '<password>' SETTINGS PROFILE 'spice_reader';
GRANT SELECT ON sales.* TO spice_reader;
```

`clickhouse_user`, `clickhouse_pass` and `clickhouse_db` are used exactly as written, so do not percent-encode them. In `clickhouse_connection_string`, percent-encode the characters that have a meaning in a URL, such as `/` (`%2F`), `#` (`%23`), `?` (`%3F`), `@` (`%40`) and `%` (`%25`).

## TLS

`clickhouse_secure` defaults to `true`: Spice connects with TLS and checks the server's certificate against the operating system's certificate store. Use the server's TLS port, `9440` by default. For a server with a certificate from a private CA, add the CA to the operating system's store on the host or in the image that runs Spice.

`clickhouse_secure: false` sends the password and the data unencrypted. Use it only on a trusted network.

`clickhouse_secure` also decides for a connection string: a `secure=` option in the string has no effect.

## Connection Pooling and Timeouts

Each dataset opens its own connection pool:

| Setting | Default | Connection string option |
| ------- | ------- | ------------------------ |
| Most connections open at once | `20` | `pool_max` |
| Idle connections kept open | `10` | `pool_min` |
| Time to connect and sign in | 10 seconds | `connection_timeout`, for example `5s`. The `connection_timeout` parameter, in milliseconds, takes precedence. |
| Check of a connection before each query | 500 milliseconds | `ping_timeout` |
| Reconnection attempts when that check fails | `3` | `send_retries` |
| Wait after a failed reconnection attempt | 5 seconds | `retry_timeout` |

There are no parameters for the options other than `connection_timeout`; set them in `clickhouse_connection_string`:

```yaml
params:
  clickhouse_connection_string: tcp://spice_reader:${secrets:CLICKHOUSE_PASS}@clickhouse.example.com:9440/sales?pool_max=50&pool_min=5&retry_timeout=1s
```

### When ClickHouse Is Unavailable

- **At startup.** The dataset reports the status `Error`, and Spice keeps trying to load it. It loads when the server answers. Spice does not have to be restarted.
- **Refused connections.** A federated query fails after the reconnection attempts. With the defaults that is about 15 seconds when Spice still held a connection, and at once when it did not.
- **A server that accepts connections and does not answer.** A query fails after about 55 seconds with the defaults: each reconnection attempt waits for `connection_timeout`, and `retry_timeout` passes between them. Several queries that wait at the same time can hang, see [Known Limitations](#known-limitations).
- **Accelerated datasets** keep answering with the rows of their last refresh.
- **Recovery.** Queries work again when the server does, without a restart.

Lower `connection_timeout` and `retry_timeout` for queries to fail sooner. There is no time limit on a query that ClickHouse is running; set `max_execution_time` in the settings profile of Spice's user.

## Capacity and Sizing

- **Connections.** Every dataset has its own pool of up to 20 connections, so Spice can open up to 20 times the number of ClickHouse datasets. Compare that with the server's `max_connections` and `max_concurrent_queries`.
- **Concurrent queries.** Each read of a dataset uses one connection while it runs, and a query that uses a dataset twice, as in a self-join, can read it twice. When more reads than `pool_max` run at the same time, the others wait for a connection. Raise `pool_max` if queries wait, or use [acceleration](../../../features/data-acceleration/index.md) for frequent queries.
- **Pushdown.** ClickHouse evaluates the parts of a query for which it returns the same answer as Spice. The rest runs in Spice on the rows ClickHouse sends. Run `EXPLAIN` on frequent queries to see the SQL that ClickHouse receives, and see [Limitations](./index.md#limitations) for what stays in Spice.
- **Memory.** Results are streamed in blocks, so a large scan is not held in memory by the connector.
- **Acceleration.** Use [data acceleration](../../../features/data-acceleration/index.md) for repeated queries and to keep answering while ClickHouse is down.

## Metrics

The connector registers no metrics of its own. Monitor:

- Spice's query metrics, and refresh metrics for accelerated datasets. See [Component Metrics](../../../features/observability/component_metrics.md).
- Dataset status, with `GET /v1/datasets?status=true`.
- ClickHouse's [`system.query_log`](https://clickhouse.com/docs/operations/system-tables/query_log), filtered by the user that Spice signs in with.

## Task History

Queries and acceleration refreshes on ClickHouse datasets are recorded in [task history](../../../reference/task_history.md) as their enclosing query and refresh tasks.

## Known Limitations

- **Queries can hang while the server does not answer.** When several queries wait for a connection to a server that accepts connections but does not answer, one of them returns an error and others can wait far longer than the settings above say. Set a timeout in the client. A query that waits alone is not affected.
- **Pool and retry settings need a connection string.** Only the connection timeout has a parameter of its own.
- **Client certificates are not supported.**

The connector's page lists its other [limitations](./index.md#limitations).

## Troubleshooting

| Symptom | Likely cause | Resolution |
| ------- | ------------ | ---------- |
| Queries on a ClickHouse dataset are slow under load | More of them run at once than `pool_max` allows, so they wait for a connection. | Raise `pool_max`. See [Capacity and Sizing](#capacity-and-sizing). |
| `Cannot connect to the dataset ... Ensure that the host and port are correctly configured` | The server is down, or the host or port is wrong. | Check the address. Use the native protocol's port, `9440` with TLS or `9000` without, not the HTTP port. |
| `invalid port number` | The username or password in `clickhouse_connection_string` has a character with a meaning in a URL. | Percent-encode it, or use `clickhouse_user` and `clickhouse_pass`. See [Authentication and Secrets](#authentication-and-secrets). |
| `Authentication failed` | The username or password is wrong, or is percent-encoded in `clickhouse_user` or `clickhouse_pass`. | Check the credentials, and see [Authentication and Secrets](#authentication-and-secrets). |
| A connection string with `secure=false` still uses TLS | The option has no effect. | Set `clickhouse_secure: false`. |
| `Unsupported Clickhouse type` | A column has a type the connector does not read. | Use a ClickHouse view without the column. See [Limitations](./index.md#limitations). |
