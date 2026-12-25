---
title: 'PostgreSQL Catalog Connector Deployment Guide'
sidebar_label: 'Deployment Guide'
description: 'Operating guide for the PostgreSQL catalog connector in production: database role and grants, TLS, connection limits, refresh load, outage behavior, and monitoring.'
sidebar_position: 10
pagination_prev: null
pagination_next: null
tags:
  - catalogs
  - postgres
  - observability
---

This guide covers running the [PostgreSQL Catalog Connector](./index.md) in production: the database role it needs, how many connections and queries it sends to PostgreSQL, what happens when the database is unavailable, and what to monitor.

It describes a catalog that queries PostgreSQL directly. For a catalog with an `acceleration` block, also read [Catalog-Level CDC Acceleration](./index.md#catalog-level-cdc-acceleration), which adds requirements for replication slots and limits each accelerated catalog to one Spice instance.

## Topology

Every Spice instance discovers the catalog itself and holds its own connections to PostgreSQL. Instances share no state, so several can serve the same catalog behind a load balancer. Each instance refreshes on its own schedule, so for up to about a minute after a schema change one instance can list a new table that another does not.

To keep analytical queries away from a primary database, point `pg_host` at a read replica. A new table then appears in Spice after it has replicated and the next refresh has run.

## Authentication & Secrets

### Database Role

Create a login role for Spice that can read only what the catalog should expose. The catalog registers a table only when the role holds `SELECT` on the whole table and `USAGE` on its schema. A table where the role holds `SELECT` on some columns only is not registered.

```sql
CREATE ROLE spice_reader LOGIN PASSWORD '<password>' CONNECTION LIMIT 25;
GRANT CONNECT ON DATABASE app TO spice_reader;
GRANT USAGE ON SCHEMA sales TO spice_reader;
GRANT SELECT ON ALL TABLES IN SCHEMA sales TO spice_reader;
ALTER DEFAULT PRIVILEGES IN SCHEMA sales GRANT SELECT ON TABLES TO spice_reader;
```

The last statement covers tables created later, but only those created by the role that ran it. Run it as each role that creates tables, or add [`FOR ROLE`](https://www.postgresql.org/docs/current/sql-alterdefaultprivileges.html). Without it, a new table stays out of the catalog until `SELECT` is granted.

When a grant is revoked, PostgreSQL refuses the next query on that table, and the table leaves the catalog at the next refresh. A result that Spice has already [cached](../../../features/caching/index.md) is still returned until it expires, which is after 1 second by default. With a longer `item_ttl`, restart Spice when access must end at once.

### Spicepod

```yaml
catalogs:
  - from: pg
    name: pg
    include:
      - 'sales.*'
    params:
      pg_host: db.example.com
      pg_port: '5432'
      pg_db: app
      pg_user: ${secrets:PG_USER}
      pg_pass: ${secrets:PG_PASS}
      pg_sslmode: verify-full
      pg_sslrootcert: /etc/spice/certs/pg-ca.crt
```

Keep the user name and password in a [secret store](../../secret-stores/index.md).

### Password Rotation

Spice uses the user name and password it had when the catalog loaded. After the password changes in PostgreSQL, connections that are already open keep working, and new ones are refused.

To rotate without failed queries:

1. Create a second role with the same grants, connection limit, and settings.
2. Update both secrets, `PG_USER` and `PG_PASS`, to the new role.
3. Restart the Spice instances one at a time, waiting for each to return `200` from `/v1/ready`.
4. Remove the old role once no instance uses it.

### TLS

| `pg_sslmode`  | Behavior                                                                                                      |
| ------------- | ------------------------------------------------------------------------------------------------------------- |
| `verify-full` | Default. Requires TLS, a trusted certificate, and a certificate name that matches `pg_host`.                   |
| `verify-ca`   | Requires TLS and a trusted certificate. The name is not checked.                                               |
| `require`     | Requires TLS. The certificate is not checked.                                                                  |
| `prefer`      | Uses TLS when the server offers it, and an unencrypted connection when it does not. Not for production.         |
| `disable`     | Never uses TLS.                                                                                                |

Use `verify-full` in production, with `pg_sslrootcert` set to the CA certificate when the server's certificate is not signed by a CA the host trusts.

## Capacity & Sizing

### Connections

Each catalog opens up to **10** connections per Spice instance, shared by its queries and its refresh. The limit is not configurable: a `connection_pool_size` parameter on a `pg` catalog is ignored with a warning.

A query that finds all 10 connections busy waits up to 30 seconds for one, and then fails with `Timed out in bb8`. To run more queries against PostgreSQL at once, add Spice instances, or [accelerate](../../../features/data-acceleration/index.md) the tables that are queried most.

Plan for 10 × catalogs × Spice instances connections, and keep the total below both the role's `CONNECTION LIMIT` and the server's [`max_connections`](https://www.postgresql.org/docs/current/runtime-config-connection.html). In a rolling update, count the old and the new instances. The role in the example has room for two instances of one catalog.

### Refresh Load

Each instance reads the catalog again 60 seconds after the previous refresh finishes. A refresh sends one query to list schemas, and four more for each schema that `include` can match. A catalog that includes one schema sends 5 queries per refresh, and one that includes 100 schemas sends 401. The number of tables in a schema does not change the count, though it does change how many rows the queries return.

Set `include` to the schemas that are needed. See [Source metadata load](./index.md#source-metadata-load).

### Long Queries

Spice does not limit how long a query runs in PostgreSQL, and a long query holds one of the 10 connections. Set a limit on the role:

```sql
ALTER ROLE spice_reader SET statement_timeout = '60s';
```

A query over the limit fails with `canceling statement due to statement timeout`. The setting applies to new connections only, so set it before Spice connects, or restart the Spice instances afterwards.

## Outages and Recovery

| Situation                                | What Spice does                                                                                                                                  |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| PostgreSQL is unreachable at startup     | Retries until the catalog loads. Each failed attempt sets `catalog_load_state` to `3` (Error) and adds one to `catalog_load_errors`. `/v1/ready` returns `503` until the catalog loads, `/v1/ready?allow_unhealthy=true` does not wait for it, and `/health` returns `200`. |
| PostgreSQL stops while a query is running | The query fails with `connection closed`. Spice does not retry it.                                                                               |
| PostgreSQL stays down                    | The catalog keeps the tables it knows. A query on them fails after up to 30 seconds. Each refresh logs an error that starts with `Failed to refresh catalog`. |
| PostgreSQL comes back                    | Queries work again without restarting Spice. Schema changes made during the outage appear at the next refresh.                                   |

After the catalog has loaded, an outage changes neither `/v1/ready` nor `catalog_load_state`: both keep reporting that the catalog is ready. Detect an outage from query failures and the refresh error, as described next.

In v2.5.0-rc.1 and earlier, a catalog that cannot reach PostgreSQL at startup keeps `catalog_load_state` at `0` (Initializing) and `catalog_load_errors` at `0` while it retries, and `/v1/ready?allow_unhealthy=true` returns `503` until it loads.

## Monitoring

| Signal                                      | Where                                                   | Alert when                                                      |
| ------------------------------------------- | ------------------------------------------------------- | --------------------------------------------------------------- |
| `catalog_load_state{catalog="<name>"}`      | [Metrics endpoint](../../../features/observability/index.md) | Not `1` (Ready) after startup. `3` is Error.                    |
| `query_failures`                            | Metrics endpoint                                        | The rate rises.                                                 |
| `query_duration_ms`                         | Metrics endpoint                                        | The slowest queries approach 30 seconds, a sign that they are waiting for a connection. |
| `Failed to refresh catalog '<name>'`        | Spice logs, level `ERROR`                               | It repeats for more than one refresh.                           |
| `registered no tables`                      | Spice logs, level `WARN`                                | It appears. See [When no tables are selected](./index.md#when-no-tables-are-selected). |

Queries are recorded as `sql_query` in [task history](../../../reference/task_history.md). Catalog refreshes are not recorded there.

In PostgreSQL, a catalog's connections have an empty `application_name`, so use the role to find them:

```sql
SELECT state, count(*) FROM pg_stat_activity WHERE usename = 'spice_reader' GROUP BY state;
```

## Troubleshooting

| Symptom                                                       | Likely cause                                                                                   | Resolution                                                                                              |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `Timed out in bb8`                                             | All 10 connections are busy, or PostgreSQL is unreachable, or it refuses new connections, for example after a password change. | Check that `psql` connects with the same settings from the Spice host. If it does, look for long queries in `pg_stat_activity`. |
| `server does not support TLS`                                  | `pg_sslmode` is unset, so it is `verify-full`, and the server has TLS off.                     | Turn on TLS in PostgreSQL. On a trusted local network only, set `pg_sslmode: disable`.                    |
| `A host name mismatch has occurred`                            | `pg_host` is not a name in the server's certificate, for example an IP address.                | Set `pg_host` to a name in the certificate.                                                             |
| A table is missing                                             | The role lacks `SELECT` on the table or `USAGE` on the schema, `include` does not match it, or the next refresh has not run. | Check `SELECT has_table_privilege('spice_reader', 'sales.orders', 'SELECT');`, then the patterns, then wait a minute. |
| `permission denied for table`                                  | `SELECT` was revoked after the last refresh.                                                    | Grant `SELECT` again, or stop querying the table.                                                       |

For other limits, see [Limitations](./index.md#limitations).
