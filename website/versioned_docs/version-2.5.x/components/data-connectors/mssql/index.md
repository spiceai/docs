---
title: 'Microsoft SQL Server Data Connector'
sidebar_label: 'Microsoft SQL Server'
description: 'Microsoft SQL Server Data Connector'
---

[Microsoft SQL Server](https://www.microsoft.com/en-us/sql-server) is a relational database management system developed by Microsoft.

The Microsoft SQL Server Data Connector enables federated/accelerated SQL queries on data stored in MSSQL databases.

:::warning[Limitations]

1. The connector supports SQL Server authentication (SQL Login and Password) only.
1. Columns of a type not listed in [Types](#types), such as `GEOGRAPHY`, `GEOMETRY`, `HIERARCHYID`, and `SQL_VARIANT`, are left out of the dataset. Spice logs a warning that names each column.
1. Connect a dataset to the database that holds its table: set `mssql_database`, or `Database` when the dataset uses `mssql_connection_string`. When `from` names another database, Spice reads the rows from that database but looks up the columns in the connected one. The dataset fails to load when the connected database has no table with that schema and name, and otherwise takes that table's columns.
1. `DATETIME2` and `DATETIMEOFFSET` columns are mapped to Arrow `Timestamp(Nanosecond)`. Timestamps outside the nanosecond range (approximately years 1677–2262) will return an error. This is an inherent limitation of Arrow's nanosecond timestamp representation.
1. A query that uses no column of one of its SQL Server tables can return wrong rows without an error. In `SELECT sum(b.amount) FROM a CROSS JOIN b`, no column of `a` is used, and Spice can sum a column of `a` instead. Use at least one column of every table, for example by adding `count(a.id)` to the query, or [accelerate](../../../features/data-acceleration/index.md) the tables. Counting the rows of one table is not affected.

:::

```yaml
datasets:
  - from: mssql:path.to.my_dataset
    name: my_dataset
    params:
      mssql_connection_string: ${secrets:mssql_connection_string}
```

## Configuration

### `from`

The `from` field takes the form `mssql:schema.table`, or `mssql:database.schema.table` with the database the dataset connects to. Always name the schema, such as `mssql:dbo.orders`. Without one, Spice looks up the columns in `dbo`, but SQL Server reads the rows from the [default schema](https://learn.microsoft.com/en-us/sql/t-sql/statements/alter-user-transact-sql) of the login when that schema has a table with the same name.

:::info
Unquoted identifiers are normalized to lowercase. To reference a table, schema, or database with mixed-case characters, wrap each case-sensitive part in double quotes: `mssql:my_database."MySchema"."MyTable"`. See [Identifier Case Sensitivity](../index.md#identifier-case-sensitivity-and-quoting).
:::

### `name`

The dataset name. This will be used as the table name within Spice.

Example:

```yaml
datasets:
  - from: mssql:path.to.my_dataset
    name: cool_dataset
    params: ...
```

```sql
SELECT COUNT(*) FROM cool_dataset;
```

```shell
+----------+
| count(*) |
+----------+
| 6001215  |
+----------+
```

The dataset name cannot be a [reserved keyword](../../reference/spicepod/keywords) or any of the following keywords that are reserved by Microsoft SQL Server:

- `OUTER`
- `SET`
- `QUALIFY`
- `WINDOW`
- `END`
- `FOR`

### `params`

The data connector supports the following `params`. Use the [secret replacement syntax](../secret-stores/) to load the secret from a secret store, e.g. `${secrets:my_mssql_conn_string}`.

| Parameter Name                   | Description                                                                                                                                                                                                                                                                                                                                                                 |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mssql_connection_string`        | The ADO connection string to use to connect to the server. This can be used instead of providing individual connection parameters, and is the only way to set `ApplicationIntent` — see [Availability groups and read-only routing](#availability-groups-and-read-only-routing).                                                                                             |
| `mssql_host`                     | The hostname or IP address of the Microsoft SQL Server instance.                                                                                                                                                                                                                                                                                                            |
| `mssql_port`                     | (Optional) The port of the Microsoft SQL Server instance. Default value is 1433.                                                                                                                                                                                                                                                                                            |
| `mssql_database`                 | (Optional) The name of the database to connect to. The default database (`master`) will be used if not specified.                                                                                                                                                                                                                                                           |
| `mssql_username`                 | The username for the SQL Server authentication.                                                                                                                                                                                                                                                                                                                             |
| `mssql_password`                 | The password for the SQL Server authentication.                                                                                                                                                                                                                                                                                                                             |
| `mssql_encrypt`                  | (Optional) Specifies whether encryption is required for the connection.<br /> <ul><li>`true` or `require`: (default) This mode requires an SSL connection. If a secure connection cannot be established, server will not connect.</li><li>`false` or `disable`: This mode will not attempt to use an SSL connection, even if the server supports it. Only the login procedure is encrypted.</li></ul> |
| `mssql_trust_server_certificate` | (Optional) Specifies whether the server certificate should be trusted without validation when encryption is enabled.<br /> <ul><li>`true`: The server certificate will not be validated and it is accepted as-is.</li><li>`false`: (default) Server certificate will be validated against system's certificate storage.</li></ul>                                           |

### Example

```yaml
datasets:
  - from: mssql:SalesLT.Customer
    name: customer
    params:
      mssql_host: mssql-host.database.windows.net
      mssql_database: my_catalog
      mssql_username: my_user
      mssql_password: ${secrets:mssql_pass}
      mssql_encrypt: true
      mssql_trust_server_certificate: true
```

## Types

The table below shows the SQL Server data types supported, along with the type mapping to Apache Arrow types in Spice. See Microsoft's [data types reference](https://learn.microsoft.com/en-us/sql/t-sql/data-types/data-types-transact-sql) for the range of each type.

| SQL Server Type                                            | Arrow Type                                  |
| ---------------------------------------------------------- | ------------------------------------------- |
| `BIT`                                                      | `Boolean`                                   |
| `TINYINT`                                                  | `UInt8`                                     |
| `SMALLINT`                                                 | `Int16`                                     |
| `INT`                                                      | `Int32`                                     |
| `BIGINT`                                                   | `Int64`                                     |
| `REAL`                                                     | `Float32`                                   |
| `FLOAT`                                                    | `Float64`                                   |
| `DECIMAL(p, s)`, `NUMERIC(p, s)`                           | `Decimal128(p, s)`                          |
| `MONEY`, `SMALLMONEY`                                      | `Float64`                                   |
| `CHAR`, `VARCHAR`, `TEXT`, `NCHAR`, `NVARCHAR`, `NTEXT`    | `Utf8`                                      |
| `UNIQUEIDENTIFIER`                                         | `Utf8`, in lowercase                        |
| `XML`                                                      | `Utf8`                                      |
| `BINARY`, `VARBINARY`, `IMAGE`, `ROWVERSION` (`TIMESTAMP`) | `Binary`                                    |
| `DATE`                                                     | `Date32`                                    |
| `TIME`                                                     | `Time64(Nanosecond)`                        |
| `DATETIME`, `SMALLDATETIME`                                | `Timestamp(Millisecond)`                    |
| `DATETIME2`                                                | `Timestamp(Nanosecond)`                     |
| `DATETIMEOFFSET`                                           | `Timestamp(Nanosecond, UTC)`                |

:::note

- `MONEY` has 19 digits, and `Float64` holds about 15 to 17, so a large `MONEY` value is read approximately: `922337203685477.5807` is read as `922337203685477.6`. For exact values, query a SQL Server view that casts the column to `DECIMAL(19, 4)`.
- SQL Server stores `DATETIME` in units of 1/300 of a second and [rounds it to `.000`, `.003`, or `.007` seconds](https://learn.microsoft.com/en-us/sql/t-sql/data-types/datetime-transact-sql). Spice cuts the value to the millisecond instead, so `12:34:56.007` is read as `12:34:56.006`.
- Trailing white space is removed from `CHAR` and `NCHAR` values. A `CHAR` column with a [UTF-8 collation](https://learn.microsoft.com/en-us/sql/relational-databases/collations/collation-and-unicode-support#utf8) keeps its space padding, so `WHERE col = 'value'` returns no rows for a value shorter than the column. Compare `rtrim(col)` instead.
- A query on a federated dataset fails when it compares a `TEXT`, `NTEXT`, or `XML` column with a string by `=` or `IN`, or a `UNIQUEIDENTIFIER` column with a string that is not a GUID. SQL Server rejects these comparisons.

:::

## Availability groups and read-only routing

When a dataset connects to an [Always On availability group](https://learn.microsoft.com/en-us/sql/database-engine/availability-groups/windows/always-on-availability-groups-sql-server) listener with read intent, the listener answers the login by naming the secondary replica the session belongs on instead of completing it. Spice follows that redirect automatically and re-dials the named replica, so a read-intent dataset lands on a readable secondary rather than the primary.

Read intent is requested through the connection string, so it requires `mssql_connection_string` — the individual connection parameters (`mssql_host`, `mssql_username`, and so on) have no equivalent:

```yaml
datasets:
  - from: mssql:SalesLT.Customer
    name: customer
    params:
      mssql_connection_string: ${secrets:mssql_connection_string}
```

With a connection string of the form:

```text
Server=tcp:ag-listener.example.com,1433;Database=Sales;User ID=my_user;Password=my_password;ApplicationIntent=ReadOnly;Encrypt=true
```

`ApplicationIntent` is the only value that enables routing, and `ReadOnly` is matched exactly — other spellings are treated as read-write intent and are not routed.

The redirect carries the settings the dataset supplied: only the host and port are replaced, so the routed replica is reached with the same credentials, database, encryption level and certificate-trust configuration.

:::info
Spice follows up to **3** redirects (4 connection attempts) before reporting the chain as broken. A routing list that points back at the listener redirects indefinitely, so exceeding the limit fails the connection with an error naming the last address it was routed to — check the availability group's read-only routing list when this happens.
:::

## Performance

See the dedicated **[Performance](./performance.md)** page for query-pushdown tuning — TopK / `ORDER BY ... LIMIT` pushdown and its NULL-ordering rules.

## Deployment

See the [Deployment Guide](./deployment.md) for TLS defaults, connection pool limits and timeouts, observability, and known limitations in production.

## Secrets

Spice integrates with multiple secret stores to help manage sensitive data securely. For detailed information on supported secret stores, refer to the [secret stores documentation](../secret-stores/). Additionally, learn how to use referenced secrets in component parameters by visiting the [using referenced secrets guide](../secret-stores/#using-secrets).

## Cookbook

- A cookbook recipe to configure Microsoft SQL Server as a data connector in Spice. [MSSQL (Microsoft SQL Server) Connector](https://github.com/spiceai/cookbook/tree/trunk/mssql#readme)
