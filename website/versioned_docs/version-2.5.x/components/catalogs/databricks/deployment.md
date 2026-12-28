---
title: 'Databricks Catalog Connector Deployment Guide'
sidebar_label: 'Deployment Guide'
description: 'Operating guide for the Databricks catalog connector in production: choosing a mode, credentials and grants, refresh load, outage behavior, and monitoring.'
sidebar_position: 10
pagination_prev: null
pagination_next: null
tags:
  - catalogs
  - databricks
  - observability
---

This guide covers running the [Databricks Catalog Connector](./index.md) in production: which mode to choose, the grants it needs, what it asks of Unity Catalog, what an outage does to queries, and what to monitor.

## Topology

Every Spice instance lists the catalog itself and shares no state with the others, so several instances can serve the same catalog behind a load balancer. Each refreshes on its own schedule, so for a minute or more after a change in Databricks one instance can list a table that another does not.

A catalog covers one Unity Catalog catalog. Add an entry under `catalogs` for each further one.

### Choosing a Mode

In every mode, Spice lists schemas and tables through the Unity Catalog API. The mode decides who reads the data:

| `mode` | Reads data through | Needs | Views and streaming tables |
| --- | --- | --- | --- |
| `sql_warehouse` | A SQL warehouse | A SQL warehouse, which Databricks bills while it runs | Yes |
| `spark_connect` (default) | A cluster | A running cluster | Yes |
| `delta_lake` | Spice, from object storage | Storage credentials, or [credential vending](./index.md#params) | No |

`delta_lake` uses no Databricks compute, and queries use the memory and CPU of the Spice instance instead. It cannot read every table: see [Limitations](./index.md#limitations).

## Authentication & Secrets

Use a [service principal](./index.md#databricks-service-principal) or [workload identity federation](./index.md#workload-identity-federation). Spice renews their tokens while it runs. A personal access token is used as it is until Spice restarts, so replace it and restart Spice before it expires.

Grant the principal only what the catalog should expose:

```sql
GRANT USE CATALOG ON CATALOG sales TO `<application-id>`;
GRANT USE SCHEMA, SELECT ON SCHEMA sales.orders TO `<application-id>`;
```

It also needs permission to use the SQL warehouse or the cluster, and `EXTERNAL USE SCHEMA` for credential vending.

Before it registers a table, except a `FOREIGN` table, Spice asks Unity Catalog for the table's effective permissions. When the answer shows no read privilege, Spice leaves the table out, with a warning that contains `no read-compatible privilege found`. If the request fails, Spice registers the table.

Do not rely on this check as access control:

- The answer can include privileges of other principals.
- A table that is already registered is not checked again, so revoking a grant does not remove it.
- In `sql_warehouse` and `spark_connect` mode, Databricks still checks each query. In `delta_lake` mode without credential vending it does not: a query reads the files with the storage credentials in the Spicepod, or those of its environment. Limit those credentials to the data the catalog should expose. After you revoke a grant, revoke the storage access too, and restart Spice.
- With credential vending, if Unity Catalog refuses to vend when a table is opened, Spice reads the table with any other storage credentials it has: those in the Spicepod, or those of its environment, such as an IAM role or a managed identity. To make a refusal final, give the Spice host no other access to the storage.

### Spicepod

```yaml
catalogs:
  - from: databricks:sales
    name: sales
    include:
      - 'orders.*'
    params:
      mode: sql_warehouse
      databricks_endpoint: dbc-a12cd3e4-56f7.cloud.databricks.com
      databricks_client_id: ${secrets:DATABRICKS_CLIENT_ID}
      databricks_client_secret: ${secrets:DATABRICKS_CLIENT_SECRET}
    dataset_params:
      databricks_sql_warehouse_id: 2b4e24cff378fb24
```

Keep the credentials in a [secret store](../../secret-stores/index.md).

## Capacity & Sizing

### Startup

Loading the catalog takes one request to list schemas, one for each schema, and at most one permission request for each table that `include` and `exclude` select. Spice loads one Unity Catalog schema after another, and reads the schema of each selected table in turn. `include` and `exclude` are the way to shorten startup.

`/v1/ready` returns `503` until the catalog loads, so set the startup probe's limit to longer than a full load takes. A catalog that signs users in with U2M is the exception: it reports ready before it loads.

### Refresh

Spice lists the catalog again 60 seconds after the previous refresh finishes. The interval cannot be changed. A refresh sends one request for the schemas and one for each schema, whether or not `include` selects it. It sends a permission request, and reads the table's schema, only for a selected table that is new, changed, or not registered yet. A table that the principal cannot read is therefore checked again at every refresh. A refresh of a catalog with 20 schemas and nothing to add or change sends 21 requests.

A catalog that signs users in with U2M is not refreshed: see [User-to-Machine (U2M) OAuth](./index.md#user-to-machine-u2m-oauth).

To limit the request rate, not counting retries, set [`requests_per_second_limit` or `requests_per_minute_limit`](./index.md#request-rate-control). For the limits on SQL warehouse requests, see [Resilience Controls](../../data-connectors/databricks/deployment.md#resilience-controls).

## Outages and Recovery

A request to Unity Catalog that gets a `408`, a `429`, a `5xx` or no answer is sent up to three more times before it fails.

| Situation | What Spice does |
| --- | --- |
| Unity Catalog cannot be reached at startup, or refuses the credentials | Tries again until the catalog loads. Each failed attempt logs `Failed to setup the catalog` with the HTTP status, or with the connection error when there was no answer. `/v1/ready` returns `503` meanwhile. |
| Unity Catalog refuses to list the tables of one schema at startup | The whole catalog does not load, even if `include` does not select that schema. Spice tries again until every schema can be listed. |
| Unity Catalog fails after the catalog loaded | The catalog keeps the tables it knows and queries on them continue, as long as the warehouse, the cluster or the storage answers. With credential vending, a query fails once a table's vended credentials need renewal, because Unity Catalog issues the new ones. Each refresh logs `Failed to refresh catalog '<name>'`. |
| Unity Catalog comes back | The next refresh brings the catalog up to date without restarting Spice. |
| A SQL warehouse refuses a statement with `401`, `403` or `404` | Spice stops sending statements to it until Spice restarts, unless `disable_on_permanent_error` is `false`. See [Permanent-Disable Behavior](../../data-connectors/databricks/deployment.md#permanent-disable-behavior). |

`/v1/ready` reports that the catalog has loaded, not that Databricks answers now.

## Monitoring

| Signal | Where | Alert when |
| --- | --- | --- |
| `catalog_load_state{catalog="<name>"}` | [Metrics endpoint](../../../features/observability/index.md) | Not `1` (Ready) after startup. |
| `query_failures` | Metrics endpoint | The rate rises. |
| `Failed to refresh catalog '<name>'` | Spice logs, level `ERROR` | It repeats for more than one refresh. |
| `Failed to setup the catalog` | Spice logs, level `ERROR` | It repeats after startup. |

[Task history](../../../reference/task_history.md) records each listing as `uc_list_schemas` and `uc_list_tables`, and each permission check as `uc_get_effective_permissions`:

```sql
SELECT task, count(*) AS operations, max(execution_duration_ms) AS slowest_ms
FROM runtime.task_history
WHERE task LIKE 'uc_%'
GROUP BY task;
```

A row covers one operation, including its retries.

## Troubleshooting

| Symptom | Likely cause | Resolution |
| --- | --- | --- |
| The catalog does not load, and the log says `403 Forbidden` | The principal cannot list the catalog, or cannot list the tables of one of its schemas. | Grant `USE CATALOG`, and `USE SCHEMA` on the schemas it can see. |
| A table is missing | The principal has no read privilege on it, `include` or `exclude` leaves it out, Spice could not read its schema, or the next refresh has not run. In `delta_lake` mode it can also be a view, a streaming table, a catalog-managed table, or a table outside object storage. | Look in the log for a warning that names the table or its storage location, such as `Couldn't get table provider`. A table that the patterns leave out, or a view in `delta_lake` mode, logs no warning. Then check the grants and the patterns. |
| `User-to-machine (U2M) authentication requires 'mode'` | The catalog signs users in, and its mode is `spark_connect`, the default. | Set `mode` to `sql_warehouse` or `delta_lake`. |
| Queries on a loaded catalog fail | The warehouse or cluster is stopped, or refused a statement. | Check its state in Databricks. After a `401`, `403` or `404`, fix the cause and restart Spice. |
