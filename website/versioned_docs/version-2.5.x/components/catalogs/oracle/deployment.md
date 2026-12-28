---
title: 'Oracle Catalog Connector Deployment Guide'
sidebar_label: 'Deployment Guide'
description: 'Operating guide for the Oracle catalog connector in production: the Oracle client library, database user and grants, connection limits, refresh load, outage behavior, and monitoring.'
sidebar_position: 11
pagination_prev: null
pagination_next: null
tags:
  - catalogs
  - oracle
  - observability
---

This guide covers running the [Oracle Catalog Connector](./index.md) in production: the database user it needs, how many connections and statements it sends to Oracle, what an outage does to queries, and what to monitor.

It describes a catalog that queries Oracle directly.

## Topology

Every Spice instance discovers the catalog itself and holds its own connections to Oracle. Instances share no state, so several can serve the same catalog behind a load balancer. Each instance refreshes on its own schedule, so for up to about a minute after a schema change one instance can list a new table that another does not.

A catalog covers one database, or one pluggable database (PDB): the one its service name or connection string opens. Add a catalog for each further one.

Every host or image that runs Spice needs the Oracle client library. See [Oracle Client Library](../../data-connectors/oracle/deployment.md#oracle-client-library).

## Authentication & Secrets

### Database User and Grants

Create a user for Spice that can read only what the catalog should expose:

```sql
CREATE USER spice_reader IDENTIFIED BY "<password>";
GRANT CREATE SESSION TO spice_reader;
GRANT SELECT ON hr.employees TO spice_reader;
```

The catalog lists only the tables and views the user can see in [`ALL_TABLES`](https://docs.oracle.com/en/database/oracle/oracle-database/23/refrn/ALL_TABLES.html) and [`ALL_VIEWS`](https://docs.oracle.com/en/database/oracle/oracle-database/23/refrn/ALL_VIEWS.html), and needs no other privilege. A user with a broad privilege such as `SELECT ANY TABLE` sees the tables of every schema, so set `include` for it.

After `REVOKE`, Oracle refuses the next query on the table, and the table leaves the catalog at the next refresh. A result that Spice has already [cached](../../../features/caching/index.md) is returned until it expires, which is after 1 second by default.

### Spicepod

```yaml
catalogs:
  - from: oracle
    name: ora
    include:
      - 'HR.*'
    params:
      oracle_host: db.example.com
      oracle_port: '1521'
      oracle_service_name: SALES
      oracle_username: ${secrets:ORACLE_USERNAME}
      oracle_password: ${secrets:ORACLE_PASSWORD}
```

Keep the user name and password in a [secret store](../../secret-stores/index.md). These parameters do not encrypt the connection. To use TLS, set `oracle_connection_string` to a `tcps` address, with a wallet if the database requires one. See [TLS and Wallets](../../data-connectors/oracle/deployment.md#tls-and-wallets). All Oracle catalogs and datasets in a Spicepod share one wallet directory: the first one to load sets it.

### Password Rotation

Spice uses the user name and password it had when the catalog loaded. If the password changes while instances still use the old one, each new connection they open is a failed login, and Oracle locks the account after the number of failures that its profile's [`FAILED_LOGIN_ATTEMPTS`](https://docs.oracle.com/en/database/oracle/oracle-database/23/sqlrf/CREATE-PROFILE.html) sets. A locked account stops the updated instances too.

To rotate without an outage, switch to a second database user:

1. Create a user with a new password and the same grants, and put both in the secret store.
2. Restart one Spice instance. Wait for `200` from `/v1/ready`, then query each catalog table your application needs on it. `/v1/ready` alone is not enough: a table whose columns could not be read is left out of a catalog that is otherwise ready, and with `runtime.ready_state: on_registration` it returns `200` before the catalog has loaded.
3. Repeat for each other instance, one at a time.
4. Lock or drop the old user.

To keep the same user, stop every Spice instance before you change its password, then start them with the new one.

## Capacity & Sizing

### Connections

Each catalog opens up to **10** connections per Spice instance, which its queries and its refresh share. The number cannot be changed. A query uses one connection for each Oracle table it reads. When all 10 are busy, a query waits up to 30 seconds for one and then fails.

Plan the database's `SESSIONS` and `PROCESSES` limits for 10 × catalogs × Spice instances, plus other clients. In a rolling update, count the old and the new instances.

To send fewer queries to Oracle, [accelerate](../../../features/data-acceleration/index.md) the tables that are queried most.

### Refresh Load

Each instance reads the catalog again 60 seconds after the previous refresh finishes. A refresh runs these statements, one after another:

- one to list the database's users,
- one for each user that is not [skipped](./index.md#limitations), whether or not `include` matches it, and
- one for each table and view that `include` and `exclude` select.

A catalog on a database with 20 such users and 100 selected tables runs 121 of these statements per refresh. `include` and `exclude` lower the number of the last kind. Spice also pings a connection each time it takes one from the pool, so the time a refresh takes grows with the network distance to the database.

These statements read the data dictionary, not the tables' data.

### Schema Changes

When a table's columns change, a query that Spice ran before the change can keep its earlier plan for up to an hour after the refresh. `SELECT *` then leaves out a new column without an error, and fails if a column was renamed or dropped. A query with different text sees the change. Restart Spice after a schema change that repeated queries must see at once.

## Outages and Recovery

| Situation | What Spice does |
| --- | --- |
| Oracle is unreachable at startup, or refuses the login | Retries until the catalog loads. Each failed attempt logs Oracle's error. `catalog_load_state` stays at `0` (Initializing), and `catalog_load_errors` does not count these attempts. With the default `runtime.ready_state: on_load`, `/v1/ready` returns `503` until the catalog loads. |
| Oracle refuses connections after the catalog loaded | The catalog keeps the tables it knows. A query on them fails after 30 seconds with `Timed out in bb8`. Each refresh that cannot list the schemas and tables logs an error that starts with `Failed to refresh catalog`. |
| Oracle becomes unreachable partway through a refresh | A table whose columns could not be read leaves the catalog, with a warning that names it. It returns at the next refresh that reads it. |
| Oracle comes back | Queries work again without restarting Spice. Schema changes made during the outage appear at the next refresh, except in [repeated queries](#schema-changes). |

`/v1/ready` reports that the catalog has loaded, not that Oracle can be queried now: it still returns `200` while every query on a loaded catalog fails. Detect an outage from query failures and the refresh error.

## Monitoring

| Signal | Where | Alert when |
| --- | --- | --- |
| `catalog_load_state{catalog="<name>"}` | [Metrics endpoint](../../../features/observability/index.md) | Not `1` (Ready) after startup. |
| `query_failures` | Metrics endpoint | The rate rises. |
| `query_duration_ms` | Metrics endpoint | The slowest queries come close to 30 seconds, a sign that they are waiting for a connection. |
| `Failed to refresh catalog '<name>'` | Spice logs, level `ERROR` | It repeats for more than one refresh. |
| A warning that names a table of the catalog | Spice logs, level `WARN` | The table was in the catalog before. |

Queries are recorded as `sql_query` in [task history](../../../reference/task_history.md). Catalog refreshes are not recorded there.

In Oracle, find a catalog's connections by user name, as a user that can read [`V$SESSION`](https://docs.oracle.com/en/database/oracle/oracle-database/23/refrn/V-SESSION.html):

```sql
SELECT sid, status, event, blocking_session FROM v$session WHERE username = 'SPICE_READER';
```

## Troubleshooting

| Symptom | Likely cause | Resolution |
| --- | --- | --- |
| `DPI-1047: Cannot locate a 64-bit Oracle Client library` | The Oracle client library is not installed, or not on the library path. | See [Oracle Client Library](../../data-connectors/oracle/deployment.md#oracle-client-library). |
| `ORA-01017` when the catalog loads | The user name or password is wrong. | Update the secret and restart Spice. |
| `Timed out in bb8` | No connection was free within 30 seconds: the server cannot be reached, the login is refused, or all 10 connections are busy. | Connect with the same settings from another client on the host to read Oracle's error, then look for long queries with the statement above. |
| `ORA-00942` | The grant was revoked after the last refresh. | Grant `SELECT` again, or stop querying the table. |
| A table is missing | The user cannot see it, the patterns do not select it (they are case-sensitive), its owner is one of the [skipped accounts](./index.md#limitations), Spice supports none of its column types, or the next refresh has not run. | Check the grants, then the patterns, then the log for a warning that names the table, then wait a minute. |

For other limits, see [Limitations](./index.md#limitations).
