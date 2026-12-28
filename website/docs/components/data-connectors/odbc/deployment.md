---
title: 'ODBC Data Connector Deployment Guide'
sidebar_label: 'Deployment Guide'
description: 'Operating guide for the ODBC data connector in production: drivers, credentials, connections, memory, outages, observability, and known limitations.'
sidebar_position: 10
pagination_prev: null
pagination_next: null
tags:
  - data-connectors
  - odbc
  - observability
---

Production operating guide for the [ODBC data connector](./index.md) covering drivers, credentials, connections, memory, outages, observability, and known limitations. For the full parameter list, see [`params`](./index.md#params).

Where Spice has a native connector for the database, such as [PostgreSQL](../postgres/) or [MySQL](../mysql/), use it instead: it pools connections, and its types do not depend on what an ODBC driver reports.

## Drivers

Spice loads the driver into its own process, so a driver that crashes stops Spice. Install the same driver version on every host or image that runs Spice, and test a new version before rolling it out, because the driver decides the [type of each column](./index.md#data-types).

- Name the driver as it is registered in `odbcinst.ini`. Spice refuses a [path to a library or a DSN file](./index.md#odbc-connection-string).
- Without `sql_dialect`, the connection string must contain `Driver=` at its start or directly after a `;`, with no space between them. Otherwise the dataset fails to load with `No ODBC driver was specified in the connection string`, including for a connection string that names only a `DSN`.
- Spice reads a table's columns with `SELECT * FROM <table> LIMIT 1`. A database without `LIMIT`, such as Oracle or SQL Server, cannot be used through this connector. Use the [Oracle](../oracle/) or [SQL Server](../mssql/) connector.

## Credentials and TLS

`odbc_connection_string` is a secret parameter. Resolve it, or the password in it, from a [secret store](../../secret-stores/) with `${secrets:...}`:

```yaml
datasets:
  - from: odbc:orders
    name: orders
    params:
      odbc_connection_string: Driver={PostgreSQL Unicode};Server=db.example.com;Port=5432;Database=sales;Uid=spice_reader;Pwd=${secrets:DB_PASSWORD};SSLmode=verify-full
```

TLS is configured in the connection string with the driver's own keys, such as `SSLmode` for `psqlODBC`. Spice does not add or check them. Use a database user that can only read the tables Spice needs.

## Connections

Each scan of an ODBC dataset opens its own connection and disconnects when the scan ends. Spice asks the ODBC driver manager to pool connections, and whether it keeps the database session open depends on the driver manager and its settings: with unixODBC 2.3.14 and the settings of the Ubuntu package, no session stayed open. A join that Spice sends to the database as one query uses one connection. The connector has no limit of its own, so [`runtime.query.max_concurrent_queries`](../../../reference/spicepod/runtime.md#runtimequerymax_concurrent_queries) is what bounds the load on the database. It is 4 for each CPU by default, and the queries over it wait.

In a test, 150 simultaneous queries ran against a PostgreSQL server that accepts 100 connections. With 4 CPUs, Spice opened at most 23 connections and every query succeeded. On a host with more CPUs, it opened over 100, and 54 queries failed with `too many clients already`.

- Set `max_concurrent_queries` so that it stays below the connections the database has free, with room for acceleration refreshes and for connections that are still closing. The limit applies to every query in Spice, not only to ODBC datasets.
- [Accelerate](../../../features/data-acceleration/index.md) frequently queried tables, so that queries do not open connections.
- Give every dataset of one database the same `odbc_connection_string`. Spice then sends a join between them to the database as one query.

The connector sets no login or statement timeout. Set them with the driver's connection string keys or in the database. [`runtime.query.timeout`](../../../reference/spicepod/runtime.md#runtimequerytimeout) ends a query in Spice, but does not interrupt a call that the driver is waiting on.

## Memory

Results are streamed in batches of up to `odbc_max_num_rows_per_batch` rows (default `4000`). For each batch, Spice reserves room for the longest value that the driver reports for each column, so a wide text column uses memory even when its values are short. When a single row needs more than `odbc_max_bytes_per_batch` (default `512_000_000`), the query fails. Lower `odbc_max_text_size` and `odbc_max_binary_size` to the longest value in the data.

A value longer than its limit fails the query with `too large to be written into the allocated buffer without truncation`. It is not cut off.

## Outages

- When the database refuses connections, a query fails at once with the driver's error. The connector does not retry it. A failed acceleration refresh is [retried](../../../reference/spicepod/datasets.md#accelerationrefresh_retry_enabled). When the database is back, the next query works without a restart.
- When the database ends a connection during a query, that query fails with an error that contains `SQLFreeHandle failed`. Spice and other datasets keep running.
- When the database accepts connections but does not answer, for example because its host is frozen, each query on it waits until the database answers or the driver gives up. Queries on other datasets keep running, but each waiting query counts toward [`max_concurrent_queries`](#connections), so when waiting queries reach that limit, new queries wait too. Set a connection timeout in the driver, and accelerate the tables that other work depends on. In v2.5.0-rc.1 and earlier, the waiting queries held the threads that run every query, so they could stop queries on other datasets below that limit, and `/health` could time out.
- A dataset that cannot connect while Spice starts is retried in the background, with a warning in the log for each attempt.

## Observability

Queries and acceleration refreshes are recorded in [task history](../../../reference/task_history). The connector has no metrics of its own. Watch the number of connections in the database.

| Level  | Message                                                                                   | Meaning                                                                                                              |
| ------ | ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `WARN` | `Failed to load the dataset <name> (odbc). Unable to get a DB connection from the pool`    | Spice could not connect. The lines after it carry the driver's reason, such as a refused connection or password.    |
| `WARN` | `Failed to load the dataset <name> (odbc). Unable to get schema`                           | The table does not exist, the user cannot read it, or the database refused the query for its columns.               |
| `WARN` | `Driver does not support the requested version`                                            | The driver implements an ODBC version before 3.8. The connection works, and the line repeats for each connection.   |

## Known Limitations

- Some columns [return wrong values without an error](./index.md#columns-that-return-wrong-values), depending on the driver.
- The connector has no parameters for its connections, retries, or timeouts. The runtime's query settings under [Connections](#connections) apply to all datasets.
- The connector is read-only.
