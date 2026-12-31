---
title: 'Microsoft SQL Server Catalog Connector Deployment Guide'
sidebar_label: 'Deployment Guide'
description: 'Operating guide for the Microsoft SQL Server catalog connector in production: login and grants, encryption, connection limits, refresh load, locks, outage behavior, and monitoring.'
sidebar_position: 10
pagination_prev: null
pagination_next: null
tags:
  - catalogs
  - mssql
  - observability
---

This guide covers running the [Microsoft SQL Server Catalog Connector](./index.md) in production: the login it needs, how many connections and statements it sends to SQL Server, what a lock or an outage does to queries, and what to monitor.

It describes a catalog that queries SQL Server directly.

## Topology

Every Spice instance discovers the catalog itself and holds its own connections to SQL Server. Instances share no state, so several can serve the same catalog behind a load balancer. Each instance refreshes on its own schedule, so for up to about a minute after a schema change one instance can list a new table that another does not.

A catalog covers one database. Add a catalog for each further database.

## Authentication & Secrets

### Login and Grants

Create a login for Spice that can read only what the catalog should expose:

```sql
CREATE LOGIN spice_reader WITH PASSWORD = '<password>';
USE sales;
CREATE USER spice_reader FOR LOGIN spice_reader;
GRANT SELECT ON SCHEMA::dbo TO spice_reader;
```

A grant on a schema covers tables created in it later. To expose only some tables, grant each one instead, for example `GRANT SELECT ON dbo.orders TO spice_reader`: the catalog lists only the tables the login can see, and needs no other permission.

After `REVOKE` or `DENY`, SQL Server refuses the next query on the table, and the table leaves the catalog at the next refresh. A result that Spice has already [cached](../../../features/caching/index.md) is returned until it expires, which is after 1 second by default.

### Spicepod

```yaml
catalogs:
  - from: mssql
    name: ms
    include:
      - 'dbo.*'
    params:
      mssql_host: sql.example.com
      mssql_port: '1433'
      mssql_database: sales
      mssql_username: ${secrets:MSSQL_USERNAME}
      mssql_password: ${secrets:MSSQL_PASSWORD}
```

Keep the user name and password in a [secret store](../../secret-stores/index.md). These parameters encrypt the connection and check the server's certificate by default. A `mssql_connection_string` does not encrypt unless it contains `Encrypt=true`. See [TLS](../../data-connectors/mssql/deployment.md#tls).

### Password Rotation

Spice uses the password it had when the catalog loaded. After the password changes, connections that are already open keep working, and new ones are refused. Update the secret and restart the Spice instances one at a time, waiting for each to return `200` from `/v1/ready`. To rotate without refused queries, create a second login with the same grants, move Spice to it, and then drop the first.

## Capacity & Sizing

### Connections

Each catalog opens up to **10** connections per Spice instance, which its queries and its refresh share. The number cannot be changed. A query uses one connection for each SQL Server table it reads. When all 10 are busy, a query waits up to 30 seconds for one and then fails.

Plan for 10 × catalogs × Spice instances, and in a rolling update count the old and the new instances.

To send fewer queries to SQL Server, [accelerate](../../../features/data-acceleration/index.md) the tables that are queried most.

### Locks and Long Queries

Spice does not limit how long a query runs in SQL Server, or how long it waits there for a lock. Under SQL Server's default isolation level, a read waits for a transaction that is changing the same rows, and any read waits for an `ALTER TABLE` on the table.

A locked table can therefore stop the whole catalog. Ten queries that wait on it hold all 10 connections, and queries on the other tables, and the refresh, then fail after 30 seconds. They recover when the lock is released. To avoid this:

- Turn on [`READ_COMMITTED_SNAPSHOT`](https://learn.microsoft.com/en-us/sql/t-sql/statements/alter-database-transact-sql-set-options#read_committed_snapshot--on--off-) for the database, so that reads do not wait for ordinary writes. It does not help with schema changes.
- Run schema changes and bulk loads that take a table lock while the catalog is quiet.
- Put tables that are locked often in a catalog of their own, with `include` and `exclude`. Each catalog has its own connections.

### Refresh Load

Each instance reads the catalog again 60 seconds after the previous refresh finishes. A refresh runs these statements, one after another:

- one to list schemas,
- one for each schema the login can see, whether or not `include` matches it, and
- one for each table and view that `include` and `exclude` select.

A catalog on a database with two schemas and 100 selected tables runs 103 of these statements per refresh. `include` and `exclude` lower the number of the last kind. SQL Server also receives a `SELECT 1` each time Spice takes a connection, to check that it still works.

These statements read `INFORMATION_SCHEMA`, not the tables' data.

## Outages and Recovery

| Situation | What Spice does |
| --- | --- |
| SQL Server is unreachable at startup, or refuses the login | Retries until the catalog loads. A failed attempt takes 30 seconds, sets `catalog_load_state` to `3` (Error) and adds one to `catalog_load_errors`. `/v1/ready` returns `503` until the catalog loads. The other catalogs and datasets load meanwhile. |
| SQL Server refuses connections after the catalog loaded | The catalog keeps the tables it knows. A query on them fails after 30 seconds with `Failed to connect to SQL Server`. Each refresh logs an error that starts with `Failed to refresh catalog`. |
| SQL Server stops answering, but its connections stay open | Queries that need a connection fail after 30 seconds with the same error. |
| SQL Server comes back | Queries work again without restarting Spice. Schema changes made during the outage appear at the next refresh. |

`/v1/ready` reports that the catalog has loaded, not that SQL Server can be queried now: it still returns `200` while every query on a loaded catalog fails. Detect an outage from query failures and the refresh error.

## Monitoring

| Signal | Where | Alert when |
| --- | --- | --- |
| `catalog_load_state{catalog="<name>"}` | [Metrics endpoint](../../../features/observability/index.md) | Not `1` (Ready) after startup. |
| `query_failures` | Metrics endpoint | The rate rises. |
| `query_duration_ms` | Metrics endpoint | The slowest queries come close to 30 seconds, a sign that they are waiting for a connection. |
| `Failed to refresh catalog '<name>'` | Spice logs, level `ERROR` | It repeats for more than one refresh. |
| `Failed to connect to SQL Server` | Spice logs, level `WARN` | It repeats. The message gives the server's reason, such as `Login failed for user`. |

Queries are recorded as `sql_query` in [task history](../../../reference/task_history.md). Catalog refreshes are not recorded there.

In SQL Server, find a catalog's connections by login, and the session that blocks them, as a login with `VIEW SERVER STATE`:

```sql
SELECT s.session_id, s.status, r.wait_type, r.blocking_session_id
FROM sys.dm_exec_sessions s
LEFT JOIN sys.dm_exec_requests r ON r.session_id = s.session_id
WHERE s.login_name = 'spice_reader';
```

## Troubleshooting

| Symptom | Likely cause | Resolution |
| --- | --- | --- |
| `Failed to connect to SQL Server: no connection was available within 30 seconds` while the catalog lists its schemas and tables, or `Failed to connect to SQL Server: Timed out in bb8` from a query or a table's schema lookup. In v2.4.x and v2.5.0-rc.1, listing schemas and tables gives `Failed to get connection from MSSQL pool: Timed out in bb8` instead | No connection was free within 30 seconds: the server cannot be reached, the login is refused, or all 10 connections are busy. | Look for a `Failed to connect to SQL Server` warning, which gives the reason. If there is none, look for a blocked or long query with the statement above. |
| ``Invalid value 'Maybe' for `mssql_encrypt`. Specify 'true', 'false', 'require' or 'disable'.`` | A parameter holds a value it does not take. The message names the parameter as the Spicepod spells it and lists the values it takes. In v2.4.x and v2.5.0-rc.1, the message can name the parameter without its `mssql_` prefix and does not list the values. | Correct the value in the Spicepod. See [`params`](./index.md#params). |
| `Login failed for user` | The password changed after Spice started, or is wrong. | Update the secret and restart Spice. |
| `The SELECT permission was denied on the object` | The grant was revoked after the last refresh. | Grant `SELECT` again, or stop querying the table. |
| A table is missing | The login cannot see it, the patterns do not select it, its schema name starts with `db_`, Spice supports none of its column types, or the next refresh has not run. | Check the login's grants, then the patterns, then the log for a warning that names the table, then wait a minute. A table Spice cannot read any column of is named in the log with `Spice supports none of the column types of table '<table>'`, followed by its types; in v2.4.x and v2.5.0-rc.1, the log says instead that the table does not exist. |

For other limits, see [Limitations](./index.md#limitations).
