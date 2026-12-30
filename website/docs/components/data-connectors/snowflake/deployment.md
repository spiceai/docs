---
title: 'Snowflake Data Connector Deployment Guide'
sidebar_label: 'Deployment Guide'
description: 'Operating guide for the Snowflake data connector in production: authentication, sessions, query execution, sizing, writes, and troubleshooting.'
sidebar_position: 10
pagination_prev: null
pagination_next: null
tags:
  - data-connectors
  - snowflake
  - observability
---

Production operating guide for the [Snowflake data connector](./index.md), covering deployment topology, authentication and secrets, sessions, query execution, sizing, writes, observability, and troubleshooting. The [Snowflake catalog connector](../../catalogs/snowflake/index.md) uses the same connection code, so the authentication, session, and sizing sections apply to it too.

## Deployment Topology

Spice connects to Snowflake over HTTPS through the Snowflake SQL REST interface. No Snowflake driver or client library needs to be installed in the Spice image or on the host.

- **Network:** Spice must reach `https://<account>.snowflakecomputing.com` on port 443, plus the cloud storage URLs Snowflake returns for large result sets (result chunks are downloaded directly from Snowflake's stage storage). Open both in egress firewalls and proxies.
- **PrivateLink and China regions are not supported.** Account identifiers that resolve to a `privatelink` host, a `.snowflakecomputing.cn` host, or the `cn-northwest-1` region are rejected at startup.
- **Compute:** every federated query runs on the Snowflake warehouse named by `snowflake_warehouse`. When the warehouse is suspended and auto-resume is off, queries fail. Size and configure the warehouse (auto-resume, auto-suspend, multi-cluster) for the query load Spice sends.
- **Federated or accelerated:** with no acceleration, every Spice query becomes a Snowflake query and consumes warehouse credits. For dashboards and applications that issue many repeated queries, enable [data acceleration](../../../features/data-acceleration/index.md) so Snowflake is queried only on refresh, and Spice answers queries locally.

## Authentication & Secrets

The connector supports password and [key-pair](https://docs.snowflake.com/en/user-guide/key-pair-auth) authentication. OAuth, programmatic access tokens, and workload identity federation are not supported.

| Parameter                          | Secret | Notes                                                                                                   |
| ---------------------------------- | ------ | ------------------------------------------------------------------------------------------------------- |
| `snowflake_account`                | Yes    | Required. Any [account identifier format](https://docs.snowflake.com/en/user-guide/admin-account-identifier) listed on the [connector page](./index.md#params). |
| `snowflake_username`               | Yes    | Required.                                                                                               |
| `snowflake_password`               | Yes    | Password authentication.                                                                                |
| `snowflake_private_key`            | Yes    | Key-pair authentication: the PEM content. Mutually exclusive with `snowflake_private_key_path`.          |
| `snowflake_private_key_path`       | Yes    | Key-pair authentication: a path to the PEM file, read once when the dataset loads.                       |
| `snowflake_private_key_passphrase` | Yes    | Required when the key is an encrypted PKCS#8 key (`BEGIN ENCRYPTED PRIVATE KEY`).                        |
| `snowflake_auth_type`              | No     | `password` (or `snowflake`) or `keypair` (or `snowflake_jwt`). Inferred when omitted.                    |
| `snowflake_warehouse`              | Yes    | Optional. The warehouse for every query from this dataset.                                               |
| `snowflake_role`                   | Yes    | Optional. When omitted, the user's default role applies.                                                 |

Production recommendations:

- **Use key-pair authentication with a service user.** Snowflake is retiring single-factor password sign-in for users, and a service user (`TYPE = SERVICE`) cannot sign in with a password. Generate an RSA key in PKCS#8 format (`openssl genrsa 2048 | openssl pkcs8 -topk8 -v2 des3 -inform PEM -out rsa_key.p8`), and register its public key on the user with `ALTER USER ... SET RSA_PUBLIC_KEY = '...'`. See [Snowflake key-pair authentication](https://docs.snowflake.com/en/user-guide/key-pair-auth).
- **Load every credential from a [secret store](../../secret-stores/index.md)**, such as Kubernetes secrets or AWS Secrets Manager, rather than writing it in `spicepod.yaml`. With `snowflake_private_key`, the key content is held in the secret store. With `snowflake_private_key_path`, mount the key file read-only into the container.
- **Rotate keys without downtime** by using Snowflake's second key slot: set `RSA_PUBLIC_KEY_2` to the new public key, update the secret, restart or reload Spice, and then unset the old key. Spice reads the key when a dataset loads, so a running instance keeps its session until it restarts.
- **Do not mix credential types.** Supplying a password together with a private key, or both key parameters, fails the dataset at load time with an error that names the conflicting parameters.

### Least-Privilege Role

Create a dedicated role for Spice rather than using `ACCOUNTADMIN`. The connector issues these statements:

| Statement                                                                          | When                               | Privilege needed                       |
| ---------------------------------------------------------------------------------- | ---------------------------------- | -------------------------------------- |
| `SELECT 1`, `ALTER SESSION SET TIMEZONE = 'UTC'`                                   | Each dataset load                  | `USAGE` on the warehouse               |
| `SELECT ... FROM "<db>".information_schema.columns ... JOIN ... tables`, `SHOW COLUMNS IN <table>` | Schema inference at load | `USAGE` on the database and schema, and a privilege on the table |
| `SELECT ...` (federated queries and acceleration refreshes)                        | Queries and refreshes              | `SELECT` on each table or view         |
| `SELECT ... FROM <db>.INFORMATION_SCHEMA.SCHEMATA` and `.TABLES`                   | Catalog discovery                  | `USAGE` on the database and schemas    |
| `INSERT`, `UPDATE`, `DELETE` inside `BEGIN` ... `COMMIT`                           | Writes with `access: read_write`   | `INSERT`, `UPDATE`, `DELETE` on the table |

A minimal read-only role:

```sql
CREATE ROLE spice_reader;
GRANT USAGE ON WAREHOUSE compute_wh TO ROLE spice_reader;
GRANT USAGE ON DATABASE analytics TO ROLE spice_reader;
GRANT USAGE ON SCHEMA analytics.public TO ROLE spice_reader;
GRANT SELECT ON ALL TABLES IN SCHEMA analytics.public TO ROLE spice_reader;
GRANT SELECT ON ALL VIEWS IN SCHEMA analytics.public TO ROLE spice_reader;
GRANT SELECT ON FUTURE TABLES IN SCHEMA analytics.public TO ROLE spice_reader;
GRANT ROLE spice_reader TO USER spice_service;
```

Then set `snowflake_role: SPICE_READER` on each dataset.

## Sessions and Connections

- **One Snowflake session per dataset.** Each dataset signs in when it loads and runs all of its queries on that single session. A [catalog](../../catalogs/snowflake/index.md) uses one session for all of its tables. There is no pool of sessions to size.
- **Load-time check.** When a dataset loads, the connector runs `SELECT 1` and then `ALTER SESSION SET TIMEZONE = 'UTC'`. If either fails, the dataset fails to load. Wrong account, warehouse, or credential values produce the error "Verify your credentials and warehouse parameters using the SnowSQL tool".
- **Session renewal.** The session token is renewed with the master token when it expires, and a new session is started when the master token expires, so long-running instances need no restart to keep their sessions.
- **Federation across datasets.** Joins between Snowflake datasets are pushed down to Snowflake as one query only when the datasets share the same `snowflake_username`, `snowflake_account`, `snowflake_warehouse`, and `snowflake_role`. Datasets with different values are joined in Spice. Keep these parameters identical across datasets that are queried together.

## Resilience

- **Retries.** HTTP requests to Snowflake, including query submissions, are retried up to 3 times with exponential backoff on transient errors: connection failures, timeouts, and HTTP 5xx, 408, and 429 responses.
- **No request timeout.** The connector sets no HTTP request timeout. A long-running query is polled until Snowflake returns a result or an error, with a polling delay that grows from 1 to 5 seconds. Bound query duration on the Snowflake side with the [`STATEMENT_TIMEOUT_IN_SECONDS`](https://docs.snowflake.com/en/sql-reference/parameters#statement-timeout-in-seconds) parameter on the warehouse, user, or account.
- **Suspended or unavailable warehouse.** No special handling: queries return the Snowflake error until the warehouse is available again. Enable auto-resume on the warehouse Spice uses (see [Snowflake warehouses](https://docs.snowflake.com/en/user-guide/warehouses-overview)).
- **Unreachable at startup.** A dataset that cannot reach Snowflake fails to load. After a dataset loads, a failed query or refresh returns the Snowflake error, and the next query or refresh tries again.

The generic connection resilience parameters (`max_concurrent_requests`, `requests_per_second_limit`, and the others on the Databricks connector) are not implemented for Snowflake.

## Query Execution and Sizing

- **Arrow results, streamed by chunk.** Query results are fetched in Snowflake's Arrow format. The first rows arrive inline, and larger results are downloaded as chunks, 10 at a time, and returned to the query as they decode. Memory per query scales with the chunk size Snowflake chooses multiplied by those 10 concurrent downloads, not with the full result size.
- **Pushdown.** Filters, projections, limits, sorts, aggregates, and joins between datasets on the same connection (see above) are sent to Snowflake. Use [`EXPLAIN`](../../../reference/sql/explain.md) to see the SQL that Spice sends.
- **Timestamps.** Spice sets its session to the UTC time zone when a dataset loads, but not when it has to sign in again later. Set the time zone of the Snowflake user to UTC as well, or [filters on `TIMESTAMP_LTZ` columns can return wrong rows](./index.md#types). `TIMESTAMP_NTZ` and `TIMESTAMP_LTZ` map to Arrow `Timestamp(ns)` without a time zone, and `TIMESTAMP_TZ` maps to `Timestamp(ns, "UTC")` with the original offset dropped.
- **Sizing Spice.** For federated queries, Spice's CPU and memory needs are driven by the work done after the data arrives (joins with other sources, aggregations Snowflake did not run) rather than by Snowflake itself. For accelerated datasets, size memory or disk for the accelerated data, and remember that each refresh is a full Snowflake query unless a refresh SQL or time column narrows it.
- **Sizing Snowflake.** Each dataset holds one session, and Snowflake queues statements beyond a warehouse's concurrency. For high query concurrency, use a multi-cluster warehouse or acceleration.

## Writes

With `access: read_write`, `INSERT INTO` sends multi-row `INSERT ... VALUES` statements of up to 1,000 rows each, all inside one `BEGIN` ... `COMMIT` transaction that is rolled back on error. `INSERT OVERWRITE` runs `DELETE FROM <table>` and the inserts in one transaction. Writes to the same dataset run one at a time.

Writes are SQL statements, not bulk loads: there is no `PUT` or `COPY INTO` path. For high-volume ingestion, load data into Snowflake with Snowpipe or `COPY INTO`, and use Spice writes for low-to-moderate volume changes.

## Observability

- **Metrics:** the Snowflake connector emits no connector-specific metrics. Use Spice's generic query and acceleration refresh metrics, and Snowflake's [`QUERY_HISTORY`](https://docs.snowflake.com/en/sql-reference/account-usage/query_history) for warehouse-side timing and credits.
- **Task history:** queries and refreshes appear in [`runtime.task_history`](../../../reference/task_history.md) like those of any connector.
- **Log lines to watch:**
  - `Snowflake connectivity validation failed` (`WARN`): the load-time `SELECT 1` failed. The dataset fails to load.
  - `Snowflake connection pool created` (`INFO`): the dataset signed in and set its session time zone.
  - `Unrecognized Snowflake data type '<type>', defaulting to Utf8` (`WARN`): a column of an unknown type is read as a string.
  - `Snowflake catalog '<catalog>' failed to load table '<schema>.<table>'` (`WARN`, catalogs): the table is absent from the catalog until a later refresh loads it. The line gives the cause.

## Troubleshooting

| Symptom                                                                                | Cause and fix                                                                                                                                                                      |
| -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Missing required Snowflake parameter `snowflake_username`" or "... must not be empty" | The secret did not resolve. Check the secret store name and key in the `${ ... }` reference, and that the secret exists in the environment Spice runs in.                           |
| "Verify your credentials and warehouse parameters using the SnowSQL tool"              | The account, user, credential, or warehouse is wrong. Sign in with [SnowSQL](https://docs.snowflake.com/en/user-guide/snowsql) using the same values to see Snowflake's own error. |
| Login error 390913                                                                     | Snowflake rejected the sign-in because the account's warehouses are suspended for billing. Resolve it in the Snowflake account.                                                     |
| Key-pair authentication fails with a valid key                                         | The key must be an RSA key in PKCS#8 format (`BEGIN PRIVATE KEY` or `BEGIN ENCRYPTED PRIVATE KEY`). Convert a PKCS#1 key (`BEGIN RSA PRIVATE KEY`) with `openssl pkcs8 -topk8`.     |
| A table is not found, or "does not exist or not authorized"                            | Unquoted identifiers in `from` must be upper case, and the role needs `USAGE` on the database and schema and `SELECT` on the table. See [Least-Privilege Role](#least-privilege-role). |
| Setting `unsupported_type_action` fails the dataset                                    | The Snowflake connector does not support this parameter. Every Snowflake type maps to an Arrow type (unknown types to `Utf8`).                                                      |
| Queries are slow or queue                                                              | Check the warehouse size and its queue in Snowflake's query history. Push more work down by keeping datasets on one connection, or accelerate the dataset.                          |

## Known Limitations

- OAuth, programmatic access tokens, and workload identity federation are not supported ([spiceai/spiceai#16051](https://github.com/spiceai/spiceai/issues/16051)).
- PrivateLink endpoints and Snowflake accounts in China regions are not supported.
- There are no `database` or `schema` session parameters: each dataset's `from` must name the fully qualified `DATABASE.SCHEMA.TABLE`.
- The connector-level resilience parameters (`max_concurrent_requests`, `requests_per_second_limit`) are not implemented.
- `unsupported_type_action` is not supported.
- Timestamps outside the years 1677 to 2262 (approximately) are read as `NULL`, without an error when the column is nullable. See [Types](./index.md#types).
