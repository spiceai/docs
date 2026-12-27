---
title: 'Oracle Data Connector Deployment Guide'
sidebar_label: 'Deployment Guide'
description: 'Operating guide for the Oracle data connector in production: the Oracle client library, authentication and wallets, TLS, connection pooling and timeouts, sizing, observability, and known limitations.'
sidebar_position: 10
pagination_prev: null
pagination_next: null
tags:
  - data-connectors
  - oracle
  - observability
---

Production operating guide for the [Oracle data connector](./index.md) covering the Oracle client library, authentication and wallets, TLS, connection pooling and timeouts, sizing, observability, and known limitations. For the full parameter list, see [`params`](./index.md#params).

## Oracle Client Library

The connector talks to Oracle through [ODPI-C](https://oracle.github.io/odpi/), which loads the Oracle client library (`libclntsh`) when the first Oracle dataset connects. The Oracle Instant Client or a full Oracle Database Client must be installed on every host or image that runs Spice. Without it, the dataset fails to load with an ODPI-C `DPI-1047` error that says the 64-bit Oracle Client library cannot be located.

For a container image, install the [Oracle Instant Client](https://www.oracle.com/database/technologies/instant-client.html) Basic or Basic Light package and put its directory on the library path. The `Dockerfile` in the `spiceai/spiceai` repository installs Instant Client Basic Light 23.8 into the image when it is built with `--build-arg INSTALL_ORACLE_ODPIC=true`.

## Authentication and Secrets

The connector authenticates with a database username and password. `oracle_username` and `oracle_password` are required for every dataset, including datasets that connect with a wallet.

A dataset names the database in one of two ways:

- `oracle_connection_string`: a TNS alias from the wallet's `tnsnames.ora`, or an [Easy Connect](https://download.oracle.com/ocomdocs/global/Oracle-Net-Easy-Connect-Plus.pdf) string.
- `oracle_host`, with optional `oracle_port` (default `1521`) and `oracle_service_name` (default `XEPDB1`). The connector builds the Easy Connect string `//<host>:<port>/<service_name>` from them.

When `oracle_connection_string` is set, `oracle_host`, `oracle_port`, and `oracle_service_name` are ignored, and each one that is set logs `'oracle_<param>' parameter is not supported together with 'oracle_connection_string' and will be ignored.` at `WARN`.

`oracle_username`, `oracle_password`, `oracle_connection_string`, and `oracle_wallet_sso_cert` are secret parameters. Resolve them from a [secret store](../../secret-stores/) with `${secrets:...}` rather than writing them into `spicepod.yaml`:

```yaml
datasets:
  - from: oracle:"SALES"."ORDERS"
    name: orders
    params:
      oracle_username: ${secrets:oracle_username}
      oracle_password: ${secrets:oracle_password}
      oracle_connection_string: ${secrets:oracle_connection_string}
```

### Database Privileges

The connector reads a dataset's schema from `ALL_TAB_COLUMNS` when the dataset loads, and then runs `SELECT` statements against the table. The database user needs `CREATE SESSION` and `SELECT` on each table, or on a view in front of it. A table the user cannot see in `ALL_TAB_COLUMNS` fails to load with `Failed to retrieve schema: table '<table>' does not exist`, whether the table is missing or the grant is.

When `from` names only a table, the connector reads it from the user's current schema. Table and schema names are matched exactly as Oracle stores them, which is upper case for unquoted names, so write `oracle:"SALES"."ORDERS"` rather than `oracle:"sales"."orders"`.

## TLS and Wallets

The connector has no TLS parameters of its own: TLS is configured through the connect string and, for mutual TLS (mTLS), an Oracle wallet.

- **TLS without a wallet**: use a `tcps://` Easy Connect string in `oracle_connection_string`. The server certificate is validated by the Oracle client library. See [Connecting with Easy Connect string](./index.md#connecting-with-easy-connect-string-tls-only-no-wallet-required).
- **mTLS with a wallet directory**: set `oracle_wallet` to a directory that holds the wallet (`cwallet.sso` and `tnsnames.ora`), and `oracle_connection_string` to a TNS alias from it.
- **mTLS with a wallet secret**: set `oracle_wallet_sso_cert` to the base64-encoded `cwallet.sso`. The connector decodes it and writes `cwallet.sso` to the `oracle_wallet` directory, or to `.oracle` under the working directory of `spiced` when `oracle_wallet` is not set. That directory must be writable; on a read-only root filesystem, point `oracle_wallet` at a writable volume such as an `emptyDir`. `cwallet.sso` is an auto-login wallet that opens without a password, and the connector writes it with the process's default file permissions, so mount the wallet directory where only the user that runs `spiced` can read it.

The Oracle client library takes its wallet directory once per `spiced` process, from the first dataset that sets `oracle_wallet` or `oracle_wallet_sso_cert`. Datasets that load later use that same directory, even when they name a different one, and the connector logs only `Oracle client library was already initialized, using existing configuration` at `DEBUG`. Likewise, `cwallet.sso` is written once per process: if that write fails, every later dataset that sets `oracle_wallet_sso_cert` fails with `Failed to initialize Oracle wallet: A previous initialization attempt failed: <error>` until `spiced` restarts. Keep the datasets of one Spicepod on one wallet.

## Connection Pooling and Timeouts

Each dataset opens its own connection pool, built on [bb8](https://docs.rs/bb8/0.9.1/bb8/struct.Builder.html). The connector exposes no pool parameters, so every dataset uses these settings:

| Setting                  | Value      | Behavior                                                                                         |
| ------------------------ | ---------- | ------------------------------------------------------------------------------------------------ |
| Maximum connections      | `10`       | The most connections one dataset holds open.                                                     |
| Minimum idle connections | None       | Connections are opened on demand; none are held open in advance.                                 |
| Idle timeout             | 10 minutes | An idle connection is closed after this long.                                                    |
| Maximum lifetime         | 30 minutes | A connection is closed and replaced after this long.                                             |
| Checkout validation      | Ping       | Each connection is pinged before it is handed to a query, and a connection that fails is replaced. |
| Pool wait timeout        | 30 seconds | How long a query waits for a connection before it fails.                                         |

Each new connection runs `ALTER SESSION SET TIME_ZONE = 'UTC'` before it is used, so `TIMESTAMP WITH LOCAL TIME ZONE` values are read as UTC.

When a dataset loads, the connector opens one connection to check the configuration. If that fails, the dataset fails to load with `Failed to connect to the Oracle Server. Verify your connection configuration, and try again. Failed to establish connection: <error>`, which carries the Oracle error (for example, `ORA-01017` for a rejected login).

After the dataset has loaded, a connection attempt that fails is retried until the 30-second pool wait timeout expires. The failed attempts are not logged, and the query then fails with a pool timeout rather than the Oracle error. To see the cause, connect with the same settings from SQL\*Plus or another client on the same host.

The connector sets no connect timeout of its own. To bound how long one connection attempt can take against an unreachable host, set it in the connect string, for example with the Easy Connect `connect_timeout` parameter (`tcps://db.example.com:1522/sales_high?connect_timeout=10`), or in the `tnsnames.ora` entry. See Oracle's [Easy Connect Plus syntax](https://download.oracle.com/ocomdocs/global/Oracle-Net-Easy-Connect-Plus.pdf).

## Query Execution and Sizing

Each scan of an Oracle dataset sends one `SELECT` statement over one pooled connection, and is not split into parallel reads. The connector pushes down the column projection, `LIMIT` (as `FETCH FIRST n ROWS ONLY`), `ORDER BY` on plain columns, and comparison filters (`=`, `<`, `<=`, `>`, `>=`) on columns that are not dates or timestamps. Joins, aggregates, and other filters run in Spice after the rows arrive.

Rows are fetched from Oracle 100,000 at a time and handed to the query engine in batches of 4,000 rows. A scan therefore holds up to 100,000 rows of the selected columns in client memory per fetch. The fetch size is fixed ([spiceai/spiceai#6447](https://github.com/spiceai/spiceai/issues/6447)); select only the columns a query needs to keep that memory down.

Because every dataset has its own pool of up to 10 connections, the sessions Spice can open to one database are up to 10 times the number of datasets that point at it. Plan the database's `SESSIONS` and `PROCESSES` limits, and any per-user session limit in the user's profile, with that total plus other clients. To reduce load on the database, [accelerate](../../../features/data-acceleration/index.md) frequently queried tables so that queries run against the local copy. An acceleration refresh reads the source through the same pool.

## Metrics

The connector does not register component metrics. If a dataset enables metrics in its `metrics` section, the runtime logs `Dataset <name> does not support metrics. Skipping metric registration for <metrics>.` at `WARN` and continues. See [Component Metrics](../../../features/observability/component_metrics.md) for the connectors that do.

## Observability and Task History

Queries and acceleration refreshes against Oracle datasets are recorded in [task history](../../../reference/task_history.md) as their enclosing query and refresh tasks. The connector does not add spans of its own.

The connector writes these log lines:

| Level   | Message                                                                                               | Meaning                                                                                      |
| ------- | ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `INFO`  | `Using wallet directory for Oracle data connector: <path>`                                            | The Oracle client library was initialized with this wallet directory.                        |
| `WARN`  | `'oracle_<param>' parameter is not supported together with 'oracle_connection_string' and will be ignored.` | A host, port, or service name is set alongside a connection string.                   |
| `WARN`  | `Column '<column>' of dataset <table> has unsupported data type '<type>' and will be ignored`         | The dataset's schema omits a column whose Oracle type the connector cannot map.              |
| `DEBUG` | `Oracle client library was already initialized, using existing configuration`                         | A dataset named a wallet after the client library was already initialized; it is not used. |
| `DEBUG` | `OracleExecPlan sql: <sql>`                                                                           | The SQL statement sent to Oracle for a scan, with the pushed-down filters, order, and limit. |

To see the SQL that reaches Oracle, run [`EXPLAIN`](../../../reference/sql/explain.md) on the query and read the `OracleExec sql=...` node, or run `spiced` with `--verbose` to log each statement.

## Known Limitations

- Pool size, lifetimes, and timeouts are fixed and cannot be changed per dataset, and the fetch size is fixed at 100,000 rows ([spiceai/spiceai#6447](https://github.com/spiceai/spiceai/issues/6447)).
- Only one wallet directory is used per `spiced` process, taken from the first dataset that sets one.
- Filters on date and timestamp columns are not pushed down and are applied in Spice after the rows are read ([spiceai/spiceai#6325](https://github.com/spiceai/spiceai/issues/6325)).
- Names that Oracle stores in lower case (created as quoted names, such as `"at"`) are read as upper case ([spiceai/spiceai#15097](https://github.com/spiceai/spiceai/issues/15097)). Selecting such a column fails with `ORA-00904: invalid identifier`. **If the table also has an upper-case column of the same name, such as `"id"` and `"ID"`, a query for `"id"` returns the values of `"ID"` without an error.** In the same way, a dataset for a table named `"orders"` reads `"ORDERS"` when both exist. Read such a table through a view whose name and columns are upper case.
- **Some filters return wrong rows without an error**: those that compare a calculated value or an empty string. Oracle evaluates them, but it divides integers without dropping the fraction and reads `''` as `NULL`. For example, `"N" / 2 = 1` misses a row where `N` is 3, and `"S" > ''` returns no rows. Casts to an integer, `to_char`, and `greatest` can also select the wrong rows. Other calculated filters, such as `"N" + 1 = 4`, fail with an `ORA-` error. To get the right rows, [accelerate](../../../features/data-acceleration/index.md) the dataset and filter the accelerated copy.
- **Some `NUMBER` columns return wrong digits without an error**: those declared without a precision and scale, with a scale above 10, or with a negative scale. For example, `1` in a plain `NUMBER` column reads as `1.00000002004087734272`, so an equality filter or a join that Spice evaluates on the column misses the row. Read such a column through a view that casts it to a scale from 0 to 10, such as `CAST("ID" AS NUMBER(18, 0))`.
- Reading `TIMESTAMP WITH TIME ZONE` values stored with a time zone region name (such as `UTC` rather than `+00:00`) fails with `ORA-01805` ([spiceai/spiceai#15098](https://github.com/spiceai/spiceai/issues/15098)).
- `INTERVAL YEAR TO MONTH`, `INTERVAL DAY TO SECOND`, `UROWID`, `BFILE`, and `JSON` columns are skipped ([spiceai/spiceai#6502](https://github.com/spiceai/spiceai/issues/6502)).

## Troubleshooting

| Symptom                                                                      | Likely cause                                                                         | Resolution                                                                                                                       |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| `DPI-1047: Cannot locate a 64-bit Oracle Client library`                     | The Oracle client library is not installed, or not on the library path.             | Install the Oracle Instant Client. See [Oracle Client Library](#oracle-client-library).                                         |
| `ORA-01017: invalid username/password`                                       | Wrong credentials, or a secret that did not resolve.                                 | Check the `oracle_username` and `oracle_password` secrets.                                                                       |
| `ORA-12154` or `ORA-12514` when the dataset loads                            | The TNS alias is not in the wallet's `tnsnames.ora`, or the service name is wrong.   | Check the alias against `tnsnames.ora` in the wallet directory, or the `oracle_service_name`.                                  |
| A dataset ignores its own wallet                                             | Another dataset initialized the client library with a different wallet first.       | Use one wallet for all Oracle datasets in the Spicepod. See [TLS and Wallets](#tls-and-wallets).                                |
| `Failed to retrieve schema: table '<table>' does not exist`                  | The table name does not match the stored case, or the user cannot see the table.    | Write the names in upper case, and grant `SELECT` on the table.                                                                  |
| Queries fail with a pool timeout after the dataset loaded                    | The database became unreachable, or rejected new logins.                             | Connect with the same settings from another client on the host to read the Oracle error.                                       |
| `ORA-00904: invalid identifier` on a column that exists                      | The column name is stored in lower case.                                             | Read the table through a view that renames the column in upper case. See [Known Limitations](#known-limitations).                |
| `ORA-01805: possible error in date/time operation`                           | `TIMESTAMP WITH TIME ZONE` values stored with a region name.                         | Read the table through a view that converts the column to a numeric offset with `FROM_TZ(SYS_EXTRACT_UTC(<col>), '+00:00')`. |
