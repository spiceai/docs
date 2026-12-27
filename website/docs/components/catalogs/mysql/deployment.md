---
title: 'MySQL Catalog Connector Deployment Guide'
sidebar_label: 'Deployment Guide'
description: 'Operating guide for the MySQL catalog connector in production: database account and grants, password rotation, connection limits, refresh load, outage behavior, and monitoring.'
sidebar_position: 10
pagination_prev: null
pagination_next: null
tags:
  - catalogs
  - mysql
  - observability
---

This guide covers running the [MySQL Catalog Connector](./index.md) in production: the account it needs, how many connections and statements it sends to MySQL, what happens when the server is unavailable, and what to monitor.

It describes a catalog that queries MySQL directly.

## Topology

Every Spice instance discovers the catalog itself and holds its own connections to MySQL. Instances share no state, so several can serve the same catalog behind a load balancer. Each instance refreshes on its own schedule, so for up to about a minute after a schema change one instance can list a new table that another does not.

To keep analytical queries away from a primary server, point `mysql_host` at a read replica. A new table then appears in Spice after it has replicated and the next refresh has run.

## Authentication & Secrets

### Database Account

Create an account for Spice that can read only what the catalog should expose:

```sql
CREATE USER 'spice_reader'@'%' IDENTIFIED BY '<password>';
GRANT SELECT ON sales.* TO 'spice_reader'@'%';
```

A grant on `sales.*` covers tables created later. To expose only some tables, grant each one instead, for example `GRANT SELECT ON sales.orders TO 'spice_reader'@'%'`: the catalog lists only the tables the account can see.

Replace `'%'` with the hosts or address range that Spice connects from.

### Revoking Access

After revoking a grant, restart every Spice instance. A revoked grant does not always take effect at once:

- **A grant on one table**: MySQL refuses the next query on that table with `ERROR 1142`, and the table leaves the catalog at the next refresh.
- **A grant on the database that `mysql_db` names**: connections that are already open can keep reading it until Spice replaces them, by default within about 6 minutes. The refresh fails in the meantime, so the tables stay listed. MySQL describes this in [When Privilege Changes Take Effect](https://dev.mysql.com/doc/refman/8.4/en/privilege-changes.html).

A result that Spice has already [cached](../../../features/caching/index.md) is also returned until it expires, which is after 1 second by default. A restart closes the connections and clears the cached results.

### Spicepod

```yaml
catalogs:
  - from: mysql
    name: my
    include:
      - 'sales.*'
    params:
      mysql_host: db.example.com
      mysql_tcp_port: '3306'
      mysql_db: sales
      mysql_user: ${secrets:MYSQL_USER}
      mysql_pass: ${secrets:MYSQL_PASS}
      mysql_sslmode: required
      mysql_sslrootcert: /etc/spice/certs/mysql-ca.pem
```

Keep the user name and password in a [secret store](../../secret-stores/index.md). For what each `mysql_sslmode` checks, see [TLS](../../data-connectors/mysql/deployment.md#tls). Use `required`, the default, in production.

### Password Rotation

Spice uses the password it had when the catalog loaded. MySQL 8.0.14 and later can accept the old and the new password at the same time, which rotates it without failed queries:

1. Add the new password and keep the old one: `ALTER USER 'spice_reader'@'%' IDENTIFIED BY '<new>' RETAIN CURRENT PASSWORD;`
2. Update the `MYSQL_PASS` secret.
3. Restart the Spice instances one at a time, waiting for each to return `200` from `/v1/ready`.
4. Remove the old password: `ALTER USER 'spice_reader'@'%' DISCARD OLD PASSWORD;`

Without `RETAIN CURRENT PASSWORD`, connections that are already open keep working until Spice replaces them, which by default is within about 6 minutes. Every new connection fails with `ERROR 1045`, including the one the next refresh opens.

## Capacity & Sizing

### Connections

By default, each catalog opens up to **101** connections per Spice instance: 100 for queries, and one for the refresh. After a burst, up to 10 query connections stay open while idle. The [dataset parameters](../../data-connectors/mysql/deployment.md#connection-pool-sizing) `mysql_pool_min` and `mysql_pool_max` do not apply to a catalog, which ignores them with a warning. A `mysql_connection_string` can set its own `pool_min` and `pool_max`, which replace the 10 and the 100; the numbers here are for the individual parameters this guide uses.

A query that finds all 100 connections busy waits for one, with no time limit.

MySQL accepts [151 connections](https://dev.mysql.com/doc/refman/8.4/en/server-system-variables.html#sysvar_max_connections) by default, so two busy catalogs or two busy Spice instances can use them all. Plan for 101 × catalogs × Spice instances, and in a rolling update count the old and the new instances. To protect other users of the server, limit the account:

```sql
ALTER USER 'spice_reader'@'%' WITH MAX_USER_CONNECTIONS 110;
```

At this limit, MySQL refuses further connections and the queries that need them fail with `ERROR 1226`. Spice does not queue them. Leave room for the refresh as well: idle query connections count toward the limit, so an account limited to 10 connections or fewer can have none left for the refresh.

To send fewer queries to MySQL, [accelerate](../../../features/data-acceleration/index.md) the tables that are queried most.

### Refresh Load

Each instance reads the catalog again 60 seconds after the previous refresh finishes. A refresh reads the metadata with these statements, one after another:

- one to list databases,
- two for each database the account can see, whether or not `include` matches it, and
- one `SHOW COLUMNS` for each table and view that `include` and `exclude` select.

A catalog on one database with 100 tables runs 103 of these statements per refresh. The system databases `information_schema`, `mysql`, `performance_schema`, and `sys` add none.

Spice also opens a new connection for each of the first two kinds, and sends short session statements, such as `SET time_zone`, each time it opens or reuses a connection. Count them when sizing by statement rate: when a catalog with two databases and four selected tables loaded, MySQL logged 9 metadata statements, 27 session statements, and 5 connections opened and closed.

`include` lowers the number of `SHOW COLUMNS` statements. To avoid the statements for databases the catalog does not need, do not grant the account access to them.

When a table's columns change, a query that Spice ran before the change can keep its earlier plan for up to an hour after the refresh, so `SELECT *` leaves out a new column without an error. A query with different text sees the change. Restart Spice after a schema change that repeated queries must see at once.

### Long Queries

Spice does not limit how long a query runs in MySQL. MySQL can, with [`max_execution_time`](https://dev.mysql.com/doc/refman/8.4/en/server-system-variables.html#sysvar_max_execution_time) in milliseconds:

```sql
SET PERSIST max_execution_time = 60000;
```

A query over the limit fails with `ERROR 3024`. The setting applies to read-only `SELECT` statements from every client that connects to the server after the change, so set it on a replica that only serves analytical queries. Spice's open connections take it up as they are replaced, by default within about 6 minutes.

## Outages and Recovery

| Situation                                              | What Spice does |
| ------------------------------------------------------ | --------------- |
| MySQL is unreachable at startup                        | Retries until the catalog loads. Each failed attempt sets `catalog_load_state` to `3` (Error) and adds one to `catalog_load_errors`. `/v1/ready` returns `503` until the catalog loads, `/v1/ready?allow_unhealthy=true` does not wait for it, and `/health` returns `200`. |
| MySQL shuts down while a query is running              | The query fails, for example with `Server shutdown in progress`. Spice does not retry it. |
| MySQL refuses connections                              | The catalog keeps the tables it knows. A query on them fails at once with `MySQL connection failed`. Each refresh logs an error that starts with `Failed to refresh catalog`. |
| MySQL stops answering, but its connections stay open   | Queries wait until MySQL answers, with no time limit. The refresh waits too, and logs nothing. |
| MySQL comes back                                       | Queries work again without restarting Spice. Schema changes made during the outage appear at the next refresh. |

After the catalog has loaded, an outage changes neither `/v1/ready` nor `catalog_load_state`: both keep reporting that the catalog is ready. Detect an outage from query failures, slow queries, and the refresh error, as described next. Set a timeout in the client as well, so that a server that stops answering does not hold its requests.

In v2.5.0-rc.1 and earlier, a catalog that cannot reach MySQL at startup keeps `catalog_load_state` at `0` (Initializing) and `catalog_load_errors` at `0` while it retries, and `/v1/ready?allow_unhealthy=true` returns `503` until it loads.

## Monitoring

| Signal                                  | Where                                                        | Alert when |
| --------------------------------------- | ------------------------------------------------------------ | ---------- |
| `catalog_load_state{catalog="<name>"}`  | [Metrics endpoint](../../../features/observability/index.md) | Not `1` (Ready) after startup. |
| `query_failures`                        | Metrics endpoint                                             | The rate rises. |
| `query_duration_ms`                     | Metrics endpoint                                             | The slowest queries take much longer than usual, a sign that they are waiting for a connection or for a server that has stopped answering. |
| `Failed to refresh catalog '<name>'`    | Spice logs, level `ERROR`                                    | It repeats for more than one refresh. |

Queries are recorded as `sql_query` in [task history](../../../reference/task_history.md). Catalog refreshes are not recorded there.

In MySQL, find a catalog's connections by account, as a user with the `PROCESS` privilege:

```sql
SELECT command, COUNT(*) FROM information_schema.processlist WHERE user = 'spice_reader' GROUP BY command;
```

## Troubleshooting

| Symptom | Likely cause | Resolution |
| ------- | ------------ | ---------- |
| `ERROR 1226`, `max_user_connections` | The account is at its connection limit. | Raise `MAX_USER_CONNECTIONS`, or run fewer queries at once. |
| `ERROR 1045`, `Access denied for user` | The password changed after Spice started, or is wrong. | Update the secret and restart Spice. See [Password Rotation](#password-rotation). |
| `ERROR 1142`, `SELECT command denied` | The grant was revoked after the last refresh. | Grant `SELECT` again, or stop querying the table. See [Revoking Access](#revoking-access). |
| `ERROR 3024`, `maximum statement execution time exceeded` | The query ran longer than `max_execution_time`. | Filter the query, accelerate the table, or raise the limit. |
| A table is missing | The account cannot see it, the patterns do not select it, Spice could not read its columns, or the next refresh has not run. | Check `SHOW GRANTS FOR 'spice_reader'@'%';`, then the patterns, then the log for `failed to load table '<database>.<table>'`, which gives the cause, then wait a minute. |

For other limits, see [Limitations](./index.md#limitations).
