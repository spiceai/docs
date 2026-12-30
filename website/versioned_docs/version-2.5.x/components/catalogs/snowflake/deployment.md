---
title: 'Snowflake Catalog Connector Deployment Guide'
sidebar_label: 'Deployment Guide'
description: 'Operating guide for the Snowflake catalog connector in production: the role it needs, what its refresh costs in warehouse time, outage behavior, and monitoring.'
sidebar_position: 7
pagination_prev: null
pagination_next: null
tags:
  - catalogs
  - snowflake
  - observability
---

This guide covers running the [Snowflake Catalog Connector](./index.md) in production: the role it needs, how much warehouse time its refresh uses, what an outage does to queries, and what to monitor.

It describes a catalog that queries Snowflake directly. For network access, sessions, retries, query execution and writes, which a catalog shares with datasets, see the [Snowflake Data Connector Deployment Guide](../../data-connectors/snowflake/deployment.md).

## Topology

Every Spice instance discovers the catalog itself, with a Snowflake session of its own. Instances share no state, so several can serve the same catalog behind a load balancer. Each instance refreshes on its own schedule, so for a minute or more after a change in Snowflake one instance can list a table that another does not.

A catalog covers one Snowflake database. Add an entry under `catalogs` for each further one.

## Authentication & Secrets

### Role and Grants

Create a role for Spice that can read only what the catalog should expose, rather than using `ACCOUNTADMIN`:

```sql
CREATE ROLE spice_reader;
GRANT USAGE ON WAREHOUSE spice_wh TO ROLE spice_reader;
GRANT USAGE ON DATABASE analytics TO ROLE spice_reader;
GRANT USAGE ON SCHEMA analytics.public TO ROLE spice_reader;
GRANT SELECT ON ALL TABLES IN SCHEMA analytics.public TO ROLE spice_reader;
GRANT SELECT ON ALL VIEWS IN SCHEMA analytics.public TO ROLE spice_reader;
GRANT ROLE spice_reader TO USER spice_service;
```

Snowflake's `INFORMATION_SCHEMA` [lists only the objects that the current role has a privilege on](https://docs.snowflake.com/en/sql-reference/info-schema), so these grants also decide which schemas and tables the catalog discovers. To include tables created later, add `GRANT SELECT ON FUTURE TABLES IN SCHEMA analytics.public TO ROLE spice_reader`.

To withdraw access to a table, remove every grant that gives it to the user's session: a role granted to the Spice role, or an [active secondary role](https://docs.snowflake.com/en/user-guide/security-access-control-overview), can still hold `SELECT`. Revoke the views that show the table's rows too, because [a view does not need its reader to have access to the table](https://docs.snowflake.com/en/user-guide/views-introduction). Whether the table is still listed in the catalog proves nothing, because Snowflake shows a table's metadata to a role with any privilege on it.

Spice can still answer from its [results cache](../../../features/caching/index.md) after Snowflake refuses the table, until the cached result expires. That is 1 second by default, and longer with a longer `item_ttl` or a `stale_while_revalidate_ttl`. To clear cached results at once, restart every Spice instance after the `REVOKE`.

### Spicepod

```yaml
catalogs:
  - from: snowflake:ANALYTICS
    name: analytics
    include:
      - 'PUBLIC.*'
    params:
      snowflake_account: myorg-myaccount
      snowflake_username: SPICE_SERVICE
      snowflake_private_key: ${secrets:SNOWFLAKE_PRIVATE_KEY}
      snowflake_warehouse: SPICE_WH
      snowflake_role: SPICE_READER
```

Use [key-pair authentication](https://docs.snowflake.com/en/user-guide/key-pair-auth) with a service user, and keep the key in a [secret store](../../secret-stores/index.md).

### Key Rotation

Spice uses the key it had when the catalog loaded. A Snowflake user can have two public keys, so a rotation needs no outage:

1. Register the new public key in the free slot: `ALTER USER spice_service SET RSA_PUBLIC_KEY_2 = '<new public key>'`.
2. Put the new private key in the secret store.
3. Restart the Spice instances one at a time. Wait for `200` from `/v1/ready` on each, then query a catalog table on it.
4. Remove the old key: `ALTER USER spice_service UNSET RSA_PUBLIC_KEY`.

At the next rotation the slots swap: set `RSA_PUBLIC_KEY`, and unset `RSA_PUBLIC_KEY_2`.

With a password, a wrong value can lock the user. Spice tries a failed load again until it succeeds, and Snowflake [locks a user after repeated failed logins](https://docs.snowflake.com/en/user-guide/admin-user-management), five in a row unless a [password policy](https://docs.snowflake.com/en/sql-reference/sql/create-password-policy) sets another number. The lock applies to every client that signs in with that user and a password.

## Capacity & Sizing

### Refresh Load

Each instance reads the catalog again 60 seconds after the previous refresh finishes. The interval cannot be changed. A refresh runs these statements:

| Statement | How many | Needs a running warehouse |
| --- | --- | --- |
| List the schemas, from `INFORMATION_SCHEMA.SCHEMATA` | 1 | Yes |
| List the tables of a schema, from `INFORMATION_SCHEMA.TABLES` | One for each schema the role can see except `INFORMATION_SCHEMA`, whether or not `include` selects any of its tables | Yes |
| Read a table's columns, from `INFORMATION_SCHEMA.COLUMNS` | One for each table that `include` and `exclude` select | Yes |
| `SHOW COLUMNS IN <table>` | One for each selected table | No |

A catalog with 20 such schemas and 100 selected tables runs 221 statements per refresh. Up to 10 schemas are read at once, and up to 10 tables in each, so on a large catalog these statements can queue on the warehouse together with queries.

To shorten a refresh, grant the role `USAGE` only on the schemas the catalog should expose, and set `include`.

### Warehouse Cost

:::warning
A Snowflake catalog can keep its warehouse running all the time, even when nobody queries it. Snowflake [needs a running warehouse to read `INFORMATION_SCHEMA`](https://docs.snowflake.com/en/sql-reference/info-schema), and every Spice instance reads it about once a minute.
:::

Snowflake suspends a warehouse after [`AUTO_SUSPEND`](https://docs.snowflake.com/en/sql-reference/sql/create-warehouse) seconds without activity, 600 by default. A refresh every minute never leaves a gap that long. A shorter `AUTO_SUSPEND` does not help much, because each start is [billed for at least 60 seconds](https://docs.snowflake.com/en/user-guide/warehouses-overview).

To limit the cost:

- Give the catalog a warehouse of its own, of the smallest size that serves its queries.
- When you need only a few known tables, register them as [Snowflake datasets](../../data-connectors/snowflake/index.md) instead. Spice reads a dataset's columns when the dataset loads, not every minute. Restart Spice after you remove the catalog from the Spicepod: a catalog that has loaded keeps refreshing until then.
- Assign the warehouse a [resource monitor](https://docs.snowflake.com/en/user-guide/resource-monitors) with a suspend action. A monitor that only notifies does not stop the warehouse, and one that suspends it can still pass its quota, so set the quota below your budget. While the warehouse is suspended by a monitor, queries and refreshes that need it fail.

## Outages and Recovery

| Situation | What Spice does |
| --- | --- |
| Snowflake cannot be reached at startup, or refuses the login | Tries again until the catalog loads. Each failed attempt logs the error. `catalog_load_state` stays at `0` (Initializing), and `catalog_load_errors` does not count these attempts. With the default `runtime.ready_state: on_load`, `/v1/ready` returns `503` until the catalog loads. |
| The tables of one schema cannot be listed at startup | The whole catalog does not load, even if `include` selects nothing in that schema. Spice tries again until every schema can be listed. |
| Snowflake cannot be reached, or the warehouse cannot run, after the catalog loaded | The catalog keeps the tables it knows. A query that has to read from Snowflake fails, and one that the [results cache](../../../features/caching/index.md) can answer still succeeds. A refresh that gets an error logs `Failed to refresh catalog`, and the next one starts a minute later. |
| Snowflake accepts a request and never answers | The query or refresh waits, because the connector sets no time limit on a request. [`runtime.query.timeout`](../../../reference/spicepod/runtime.md#runtimequerytimeout) limits how long a query waits, but not a refresh. A waiting refresh logs nothing, and no other refresh starts until it ends. |
| Snowflake becomes unreachable partway through a refresh | If a schema's tables could not be listed, the catalog stays as it was. If only a table's columns could not be read, that table leaves the catalog, with a warning that names it. It returns at the next refresh that reads it. |
| Snowflake comes back | Queries work again without restarting Spice. Schema changes made during the outage appear at the next refresh, except in [repeated queries](#schema-changes). |

`/v1/ready` reports that the catalog has loaded, not that Snowflake can be queried now.

### Schema Changes

When a table's columns change, a query that Spice ran before the change can keep its earlier plan for up to an hour after the refresh. `SELECT *` then leaves out a new column without an error, and fails if a column was renamed or dropped. A query with different text sees the change. Restart Spice after a schema change that repeated queries must see at once.

## Monitoring

| Signal | Where | Alert when |
| --- | --- | --- |
| `catalog_load_state{catalog="<name>"}` | [Metrics endpoint](../../../features/observability/index.md) | Not `1` (Ready) after startup. |
| `query_failures` | Metrics endpoint | The rate rises. |
| `Failed to refresh catalog '<name>'` | Spice logs, level `ERROR` | It repeats for more than one refresh. |
| `Failed to create table provider for Snowflake table, skipping` | Spice logs, level `WARN` | The table was in the catalog before. |
| `Snowflake: catalog refresh complete` | Spice logs, level `INFO` | It is missing for several minutes, which can mean a refresh that waits for an answer, or its `duration_ms` keeps growing. |

Queries are recorded as `sql_query` in [task history](../../../reference/task_history.md). Catalog refreshes are not recorded there.

To estimate what the refresh costs, give the catalog a warehouse of its own and read the credits it used from [`WAREHOUSE_METERING_HISTORY`](https://docs.snowflake.com/en/sql-reference/account-usage/warehouse_metering_history), as a role that can read it:

```sql
SELECT start_time, credits_used_compute, credits_used_cloud_services
FROM SNOWFLAKE.ACCOUNT_USAGE.WAREHOUSE_METERING_HISTORY
WHERE warehouse_name = 'SPICE_WH'
ORDER BY start_time DESC
LIMIT 48;
```

The compute credits of an hour without queries are the refresh's share. These are credits used, not billed: Snowflake adjusts cloud services credits for each day, as [`METERING_DAILY_HISTORY`](https://docs.snowflake.com/en/sql-reference/account-usage/metering_daily_history) shows.

## Troubleshooting

| Symptom | Likely cause | Resolution |
| --- | --- | --- |
| The warehouse never suspends | The catalog refresh uses it every minute. | See [Warehouse Cost](#warehouse-cost). |
| The catalog does not load, and the log says `Failed to authenticate with Snowflake` | The account, user or credential is wrong, or the user is locked. | Sign in with the same values in [SnowSQL](https://docs.snowflake.com/en/user-guide/snowsql) to read Snowflake's own error. |
| A table is missing | The role has no privilege on it, the patterns do not select it (they are case-sensitive), it is not a base table or a view, its columns could not be read, or the next refresh has not run. | Check the grants, then the patterns, then the log for a warning that names the table, then wait a minute. |
| Queries wait while a refresh runs | The refresh and the queries share the warehouse. | Set `include`, or use a larger or multi-cluster warehouse. |

For other limits, see [Limitations](./index.md#limitations) and the data connector's [Known Limitations](../../data-connectors/snowflake/deployment.md#known-limitations).
