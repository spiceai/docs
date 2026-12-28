---
title: 'ADBC Catalog Connector Deployment Guide'
sidebar_label: 'Deployment Guide'
description: 'Operating guide for the ADBC catalog connector in production: driver installation, credentials, connection limits, refresh load, outage behavior, and monitoring.'
sidebar_position: 10
pagination_prev: null
pagination_next: null
tags:
  - catalogs
  - adbc
  - observability
---

This guide covers running the [ADBC Catalog Connector](./index.md) in production: the driver it loads, the credentials it needs, how many connections and requests it sends to the database, what an outage does to queries, and what to monitor.

ADBC drivers differ. Where this guide describes what the database or the driver does, check it with the driver you deploy.

## Topology

Every Spice instance loads the driver, discovers the catalog, and holds its own connections to the database. Instances share no state, so several can serve the same catalog behind a load balancer. Each instance refreshes on its own schedule, so for up to about a minute after a schema change one instance can list a new table that another does not.

A catalog covers the one database that `adbc_uri` and `adbc_driver_options` select. Add a catalog for each further database.

## Driver

Spice loads the driver, a native library, into its own process. A driver runs with everything Spice can reach, so install it from a source you trust, in a directory that only an administrator can write to.

- Put the driver in the container image or on the host before Spice starts. Spice does not download drivers.
- Set `adbc_driver_path` to the library's absolute path, so that an upgrade of the image cannot make Spice load another copy by name.
- Pin the driver version, and use the same one on every instance.

If the library is missing, the catalog fails to load with `Failed to load ADBC driver`, and Spice keeps retrying.

## Authentication & Secrets

Create a database account for Spice that can read only what the catalog should expose. `include` and `exclude` choose which tables Spice lists. They do not limit what the account can read.

```yaml
catalogs:
  - from: adbc
    name: warehouse
    include:
      - 'sales.*'
    params:
      adbc_driver: redshift
      adbc_driver_path: /opt/adbc/libadbc_driver_redshift.so
      adbc_uri: redshift://my-cluster.region.redshift.amazonaws.com:5439/dev
      adbc_username: ${secrets:ADBC_USERNAME}
      adbc_password: ${secrets:ADBC_PASSWORD}
```

Keep credentials in a [secret store](../../secret-stores/index.md), including a URI that contains one. Spice replaces the configured credentials with `***` in the error when a catalog cannot connect.

Encryption is a setting of the driver, not of Spice. Set it in `adbc_uri` or `adbc_driver_options`, and check the driver's default.

Spice uses the credentials it had when the catalog loaded. To rotate them while the old ones still work:

1. Update the secret, and restart one Spice instance.
2. Wait until its `catalog_load_state{catalog="<name>"}` is `1` (Ready), and run a query on a table of the catalog.
3. Repeat for each instance, one at a time.
4. Revoke the old credentials.

Do not rely on `/v1/ready` alone. With [`runtime.ready_state: on_registration`](../../../reference/spicepod/runtime.md), it returns `200` before the catalog has loaded.

## Capacity & Sizing

### Connections

Each catalog opens up to `connection_pool_size` connections per Spice instance, **5** by default, which its queries and its refresh share. A query uses one connection for each part of it that the database runs, so a join of two catalog tables uses up to two.

When all of them are busy, a query waits up to 30 seconds for one and then fails with `timed out waiting for connection`. Raise `connection_pool_size` if queries fail this way while the database is healthy.

Plan for `connection_pool_size` × catalogs × Spice instances, and in a rolling update count the old and the new instances.

### Slow Queries

By default, Spice sets no time limit on a query that the database is running. Five queries that the database does not answer hold every connection of a default pool, and then queries on the catalog's other tables, and its refresh, fail after 30 seconds. To limit this:

- Set a statement timeout for the account in the database, if it has one.
- Put tables with long queries in a catalog of their own. Each catalog has its own connections.
- Set [`runtime.query.timeout`](../../../reference/spicepod/runtime.md). It ends a query that is waiting for a connection, and cancels one that is returning rows. Do not rely on it for a database that has stopped answering: before a query starts, Spice asks the driver for the columns of its result, and that step cannot be cancelled. With the Flight SQL driver and a frozen database, queries held their connections long past a timeout of 5 seconds.

To send fewer queries to the database, [accelerate](../../../features/data-acceleration/index.md) the tables that are queried most.

### Refresh Load

Each instance reads the catalog again 60 seconds after the previous refresh finishes. A refresh makes these driver calls:

- one to list schemas,
- one for each schema that `include` can match, to list its tables, and
- one for each selected table, to read its columns, up to 10 at a time within the pool.

With the `bigquery` driver, each selected table also costs three `INFORMATION_SCHEMA` queries, for its descriptions, partitioning and clustering. Tables in hidden datasets, whose names start with `_`, do not. A catalog of 100 tables therefore runs 300 queries per refresh on each instance.

What a call costs depends on the driver. On a database that bills or limits metadata requests, set `include` to the schemas you query.

## Outages and Recovery

| Situation | What Spice does |
| --- | --- |
| The database is unreachable at startup | Retries until the catalog loads. Each failed attempt logs an error. `/v1/ready` returns `503` until the catalog loads, unless `runtime.ready_state` is `on_registration`, and `catalog_load_state` stays at `0` (Initializing). |
| The database refuses connections after the catalog loaded | The catalog keeps the tables it knows, because it cannot list new ones. A query on them fails with the driver's error. Each refresh logs an error that starts with `Failed to refresh catalog`. |
| The database lists a table at a refresh, but its columns cannot be read | The table leaves the catalog, and queries on it fail with `not found`, until a later refresh can read it. The refresh counts as successful, so the only sign is a warning for each table: `Failed to create table provider for ADBC table, skipping`, with the table in its `table` field. This can happen when the database goes away in the middle of a refresh. |
| The database stops answering, but its connections stay open | Queries that already have a connection wait until the database answers, even past `runtime.query.timeout`. The others fail after 30 seconds, or sooner with that timeout. |
| The database comes back | Queries work again without restarting Spice, once the driver reconnects. With the Flight SQL driver this took about 10 seconds. Schema changes made during the outage, and tables that a refresh left out, appear at the next refresh. |

`/v1/ready` reports that the catalog has loaded, not that the database can be queried now: it still returns `200` while every query on a loaded catalog fails. Detect an outage from query failures and the refresh error.

Before production, stop and start the database, or the network path to it, under your own driver. Spice relies on the driver to notice that a connection is dead.

## Monitoring

| Signal | Where | Alert when |
| --- | --- | --- |
| `catalog_load_state{catalog="<name>"}` | [Metrics endpoint](../../../features/observability/index.md) | Not `1` (Ready) after startup. |
| `query_failures` | Metrics endpoint | The rate rises. |
| `query_duration_ms` | Metrics endpoint | The slowest queries come close to 30 seconds, a sign that they are waiting for a connection. |
| `Failed to refresh catalog '<name>'` | Spice logs, level `ERROR` | It repeats for more than one refresh. |
| `Failed to create table provider for ADBC table, skipping` | Spice logs, level `WARN` | It names a table you query. |

Queries are recorded as `sql_query` in [task history](../../../reference/task_history.md). Catalog refreshes are not recorded there.

## Troubleshooting

| Symptom | Likely cause | Resolution |
| --- | --- | --- |
| `Failed to load ADBC driver '<driver>'` | The library is not installed, is not at `adbc_driver_path`, or was built for another platform. | Install the driver for the platform Spice runs on, and set `adbc_driver_path`. |
| `Failed to create ADBC database` or `Failed to list schemas`, repeated at startup | The database is unreachable, or refuses the credentials. The message ends with the driver's reason. | Connect with the same URI and account from the Spice host. Spice loads the catalog once a connection succeeds. |
| `timed out waiting for connection` | Every connection of the pool is busy. | Look for long queries in the database. Raise `connection_pool_size` if it is healthy. |
| `min_idle must be no larger than max_size` | `connection_pool_min_idle` is larger than `connection_pool_size`. | Lower the first or raise the second, and restart Spice. |
| A new table does not appear | The next refresh has not run, or `include` does not match it. Patterns are case-sensitive. | Wait a minute, then check the patterns. |
| A listed table cannot be queried, and the database says that it does not exist | The database has no schemas, or the table belongs to a schema with a similar name. | See [Limitations](./index.md#limitations). |
| A join of two catalog tables is slow | Spice reads both tables and joins the rows itself. | Filter both tables, accelerate them, or define them as ADBC [datasets](../../data-connectors/adbc.md#query-pushdown). |
