---
title: 'Iceberg Catalog Connector Deployment Guide'
sidebar_label: 'Deployment Guide'
description: 'Operating guide for the Iceberg catalog connector in production: credentials, token renewal, request load, outage behavior, and monitoring.'
sidebar_position: 10
pagination_prev: null
pagination_next: null
tags:
  - catalogs
  - iceberg
  - observability
---

This guide covers running the [Iceberg Catalog Connector](./index.md) in production with an Iceberg REST catalog: the credentials it needs, how many requests it sends to the catalog service, what happens when the catalog service or the object store is unavailable, and what to monitor.

For AWS Glue, use the [AWS Glue Catalog Connector](../glue.md). Hadoop-style catalogs are [not recommended for most new deployments](./index.md).

## Topology

Spice depends on two services at query time:

- **The catalog service** answers which tables exist and which snapshot of a table is current. Spice asks it for the table again each time it runs a query.
- **The object store** holds the manifests and data files, which Spice reads directly.

Every Spice instance discovers the catalog itself, and instances share no state, so several can serve the same catalog behind a load balancer. Rows and tables become visible on different schedules:

- **Rows committed through another instance, or by another engine**, are visible to the next query that Spice runs, because it asks for the current snapshot. A result that an instance has [cached](../../../features/caching/index.md) is returned without asking, until it expires, which is after 1 second by default. When a read must see the latest commit, send it with `Cache-Control: no-cache`, or turn the cache off with `runtime.caching.sql_results.enabled: false`.
- **New and dropped tables** are found by each instance at its own refresh, which runs every 60 seconds.

## Authentication & Secrets

### Catalog Service

| Method                                    | Renewal                                                                                                                                 |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `iceberg_oauth2_credential` (recommended) | Spice requests a new token when the current one expires, as long as the token endpoint returns `expires_in` with each token.            |
| `iceberg_token`                           | None. Spice uses the token it had when the catalog loaded.                                                                               |

A token that is not renewed keeps being used after it expires, and queries fail with `HTTP 401` until Spice restarts. That includes an OAuth2 token from an endpoint that leaves out [`expires_in`](https://www.rfc-editor.org/rfc/rfc6749#section-5.1), which the standard recommends but does not require. Check the token endpoint's response before relying on renewal.

Use OAuth2 client credentials when the catalog service supports them. To replace an `iceberg_token` without failed queries, issue the new token while the old one is still valid, update the secret, restart the Spice instances one at a time, waiting for each to return `200` from `/v1/ready`, and then revoke the old token.

### Object Store

On AWS, prefer an IAM role over static keys. Scope it as shown in [Required IAM Permissions](./index.md#required-iam-permissions), and attach the write policy only to a role that runs a Spicepod with `access: read_write`.

### Spicepod

```yaml
catalogs:
  - from: iceberg:https://iceberg-catalog.example.com/v1/namespaces
    name: ice
    include:
      - 'sales.*'
    params:
      iceberg_oauth2_credential: ${secrets:ICEBERG_CLIENT_ID}:${secrets:ICEBERG_CLIENT_SECRET}
      iceberg_oauth2_server_url: https://auth.example.com/oauth2/token
      iceberg_s3_region: us-east-1
```

Keep credentials in a [secret store](../../secret-stores/index.md).

A catalog is read-only by default. With `access: read_write`, any client that can reach the Spice API can change its tables, so configure [`runtime.auth`](../../../api/auth/index.md) too.

## Capacity & Sizing

At startup and at each refresh, every Spice instance sends the catalog service:

- 1 request that lists namespaces
- 1 request per namespace that lists its tables
- 2 requests per table that `include` and `exclude` select

Up to 10 tables load at a time. For example, a catalog with 4 namespaces of 10 tables each receives 85 requests a minute from each instance. With `include: ['n0.*']`, which selects one of those namespaces, it receives 25: every namespace is still listed, and only the selected tables are loaded.

Each query that is not answered from the results cache adds 1 request to the catalog service per table scanned, before any data is read. For a dashboard or an application that repeats queries, [accelerate](../../../features/data-acceleration/index.md) the tables it uses as [datasets](../../data-connectors/iceberg.md), so that its queries need neither service.

When the catalog service limits request rates, multiply the refresh requests by the number of instances, and narrow `include` before raising the limit.

## Outages and Recovery

| Situation                                      | What Spice does                                                                                                                                                       |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The catalog service refuses connections, or rejects the credential, at startup | Logs an error and retries until the catalog loads. Each failed attempt sets `catalog_load_state` to `3` (Error) and adds one to `catalog_load_errors`. `/v1/ready` returns `503` until the catalog loads, `/v1/ready?allow_unhealthy=true` does not wait for it, and `/health` returns `200`. |
| The catalog service refuses connections later  | Queries on the catalog's tables fail at once with `Failed to execute http request`. The tables stay listed, and each refresh logs an error that starts with `Failed to refresh catalog`. |
| The object store refuses connections later     | A query retries its reads, then fails after about 7 seconds.                                                                                                          |
| The service comes back                         | Queries work again without restarting Spice. Tables added or dropped during the outage are picked up at the next refresh.                                           |

After the catalog has loaded, an outage changes neither `/v1/ready` nor `catalog_load_state`: both keep reporting that the catalog is ready. Detect an outage from query failures and the refresh error, as described in [Monitoring](#monitoring).

In v2.5.0-rc.1 and earlier, a catalog that cannot reach the catalog service at startup keeps `catalog_load_state` at `0` (Initializing) and `catalog_load_errors` at `0` while it retries, and `/v1/ready?allow_unhealthy=true` returns `503` until it loads.

### When the Catalog Service Stops Answering

Spice sets no time limit on a request to the catalog service. When the service, or a proxy in front of it, accepts a request and never answers:

- a query waits until its client gives up
- an instance that is starting stays at `503` on `/v1/ready`
- a refresh that is waiting stops every later refresh of that catalog. Tables added or dropped after that are not picked up, even once the service answers again. Queries on known tables do recover.

Spice logs no error in any of these cases. To bound the wait, put a proxy or load balancer between Spice and the catalog service, with a response timeout that closes the connection or returns an error such as `504`. To recover an instance that is already affected, restart it.

## Monitoring

| Signal                                 | Where                                                        | Alert when                                                                      |
| -------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| `catalog_load_state{catalog="<name>"}` | [Metrics endpoint](../../../features/observability/index.md) | Not `1` (Ready) after startup.                                                  |
| `query_failures`                       | Metrics endpoint                                             | The rate rises.                                                                 |
| `query_duration_ms`                    | Metrics endpoint                                             | The slowest queries take much longer than usual, a sign that a service is slow to answer. |
| `Failed to refresh catalog '<name>'`   | Spice logs, level `ERROR`                                    | It repeats for more than one refresh.                                           |
| Requests that list namespaces          | Access log of the catalog service                            | An instance has sent none for several minutes. Its refresh has stopped.         |

## Troubleshooting

| Symptom                                                              | Likely cause                                                                       | Resolution                                                                                                        |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `The Iceberg catalog did not accept the credentials (HTTP 401)`, at startup | The catalog service rejected `iceberg_token` or `iceberg_oauth2_credential`. The message quotes the reason the service gave. | Check the credential. Spice keeps retrying, and loads the catalog once the service accepts it. |
| `The Iceberg catalog denied access (HTTP 403)` | The service knows the identity, but the identity may not list or read the catalog's namespaces and tables. | Grant it access in the catalog service, or use another credential. |
| A query fails with `Failed to read the Iceberg table '<table>'` and `HTTP 401`                                | An `iceberg_token` expired or was revoked, or the OAuth2 token endpoint does not return `expires_in`. | Restart Spice, with a new secret if the credential changed. To stop it recurring, use `iceberg_oauth2_credential` with an endpoint that returns `expires_in`. |
| A query fails with `The object store denied access to the table's files` | The store rejected `iceberg_s3_access_key_id` and `iceberg_s3_secret_access_key` (`SignatureDoesNotMatch`, `InvalidAccessKeyId`), or they may not read the files (`AccessDenied`). | Check both parameters and the permissions they carry. If the catalog service supplies the storage credentials, grant the access there. |
| `Failed to connect to the Iceberg catalog or object store`           | The URL in `from` is wrong, or the service is not reachable from the Spice host.   | Request the URL's `/v1/config` path with `curl` from the Spice host.                                              |
| A new table does not appear                                          | The next refresh has not run, `include` does not match it, or refresh has stopped. | Wait a minute, then check the patterns, then see [When the catalog service stops answering](#when-the-catalog-service-stops-answering). |
| `INSERT operations are not allowed on read-only dataset`             | The catalog does not set `access: read_write`.                                     | Set it if Spice should write to these tables.                                                                      |

For tables that are left out because they fail to load, see [Tables That Fail to Load](./index.md#tables-that-fail-to-load).
