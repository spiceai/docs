---
title: 'ODBC Data Connector'
sidebar_label: 'ODBC Data Connector'
description: 'ODBC Data Connector Documentation'
---

ODBC (Open Database Connectivity) is a standard API for connecting applications to various database management systems using a common interface. To connect to any ODBC database for federated/accelerated SQL queries, specify `odbc` as the selector in the `from` value for the dataset. The `odbc_connection_string` parameter is required.

:::note[Enterprise edition]
The ODBC Data Connector is available in the Spice [Enterprise edition](https://docs.spice.ai/docs/enterprise/getting-started/distributions). It is feature-gated and not included in the default open source build; open source users can [build it from source](#building-spice-with-odbc).
:::

:::warning

In the open source edition, Spice must be [built with the `odbc` feature](#building-spice-with-odbc); [Spice.ai Enterprise](https://docs.spice.ai/docs/enterprise/getting-started/distributions) distributions ship with ODBC support built in. Either way, the host/container must have a [valid ODBC configuration](https://www.unixodbc.org/odbcinst.html).

The published open source `spiceai/spiceai` Docker images do **not** include ODBC support — they are built without the `odbc` feature and do not ship an ODBC Driver Manager. To run ODBC in a container, use an Enterprise distribution or [bake your own image](#baking-an-image-with-odbc-support) from an ODBC-enabled build.

:::

```yaml
datasets:
  - from: odbc:path.to.my_dataset
    name: my_dataset
    params:
      odbc_connection_string: Driver={Foo Driver};Host=db.foo.net;Param=Value
```

An ODBC connection requires a compatible ODBC driver and valid driver configuration. ODBC drivers are available from their respective vendors. Here are a few examples:

- [PostgreSQL](https://odbc.postgresql.org/)
- [MySQL](https://dev.mysql.com/downloads/connector/odbc/)
- [Databricks](https://www.databricks.com/spark/odbc-drivers-download)
- [AWS Athena](https://docs.aws.amazon.com/athena/latest/ug/connect-with-odbc.html)

Non-Windows systems additionally require the installation of an ODBC Driver Manager like `unixodbc`.

- Ubuntu: `sudo apt-get install unixodbc`
- MacOS: `brew install unixodbc`

:::info

For the best `JOIN` performance, ensure all ODBC datasets from the same database are configured with the exact same `odbc_connection_string` in Spice.

:::

## ODBC Connection String

The ODBC connection string requires the use of an installed and registered driver based on your system type:

- Unix systems; ODBC driver installations can be managed using [unixODBC](https://www.unixodbc.org/), or directly edited through `/etc/odbc.ini` or `/etc/odbcinst.ini`. For example, in the [Databricks DSN Connection Setup Guide](https://docs.databricks.com/en/integrations/odbc/dsn.html#linux) for Linux.
- Windows systems; ODBC driver installations are managed using the [ODBC Data Source Administrator](https://support.microsoft.com/en-au/office/administer-odbc-data-sources-b19f856b-5b9b-48c9-8b93-07484bfab5a7).

The driver must be named, not given as a file path. Spice refuses a connection string whose `Driver` value is a path to a library, such as `Driver=/opt/drivers/libpsqlodbcw.so` or `Driver={./psqlodbcw.so}`, and one that names a DSN file with `FILEDSN` or `SAVEFILE`, because the driver manager would load native code from the file. A `Driver` value counts as a path when it contains `/` or `\`, ends in `.so`, `.dylib`, or `.dll`, contains `.so.`, or names a file that exists. The dataset fails to load with:

```
Accessing an ODBC driver with a file path is not permitted. Install a driver using the system driver manager, and specify the driver name instead. For details, visit: https://spiceai.org/docs/components/data-connectors/odbc
```

The check applies to every connection string, whether or not `sql_dialect` is set. In v2.4.x and earlier, it ran only when `sql_dialect` was unset, and it refused a `Driver` path only when the path, written without braces, named an existing file.

For an example Unix system with an installed PostgreSQL driver where the contents of `/etc/odbcinst.ini` is:

```ini
[PostgreSQL Unicode]
Description=PostgreSQL ODBC driver (Unicode version)
Driver=psqlodbcw.so
Setup=libodbcpsqlS.so
Debug=0
CommLog=1
UsageCount=1
```

The Spice Runtime can use this driver installation where `Driver={PostgreSQL Unicode}` is used in the connection string, like:

```yaml
datasets:
  - from: odbc:my_table
    name: my_dataset
    params:
      odbc_connection_string: Driver={PostgreSQL Unicode};Server=localhost;Port=5432;Database=postgres;Uid=myuser;Pwd=mypass
```

## Configuration

### `from`

The `from` field takes the form `odbc:path.to.my.dataset` where `path.to.my.dataset` is the table name in the ODBC-supporting server to read from.

### `name`

The dataset name. This will be used as the table name within Spice.

Example:

```yaml
datasets:
  - from: odbc:my.cool.table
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

The dataset name cannot be a [reserved keyword](../../../reference/spicepod/keywords.md).

### `params`

| Parameter                     | Type           | Description                                                                                                                                                                                            |
| ----------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `sql_dialect`                 | string         | Override what SQL dialect is used for the ODBC connection. Supports `postgresql`, `mysql`, `sqlite`, `athena` or `databricks` values. Default is unset (auto-detected).                                |
| `odbc_max_bytes_per_batch`    | number (bytes) | Maximum number of bytes transferred in each query record batch. A lower value may improve performance on low-memory systems. Default is `512_000_000`.                                                 |
| `odbc_max_num_rows_per_batch` | number (rows)  | Maximum number of rows transferred in each query record batch. A higher value may speed up query results, but requires more memory in conjunction with `odbc_max_bytes_per_batch`. Default is `4000`. |
| `odbc_max_text_size`          | number (bytes) | A limit for the maximum size of text columns transmitted between the ODBC driver and the Runtime. Default is unset (allocates driver-reported max column size).                                        |
| `odbc_max_binary_size`        | number (bytes) | A limit for the maximum size of binary columns transmitted between the ODBC driver and the Runtime. Default is unset (allocates driver-reported max column size).                                      |
| `odbc_connection_string`      | string         | Connection string to use to connect to the ODBC server                                                                                                                                                 |

```yaml
datasets:
  - from: odbc:path.to.my_dataset
    name: my_dataset
    params:
      odbc_connection_string: Driver={Foo Driver};Host=db.foo.net;Param=Value
```

## Data Types

The ODBC driver reports a type for each column, and Spice maps that type to an Arrow type:

| ODBC type reported by the driver                            | Arrow type                                                                        |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `SQL_TINYINT`                                               | `Int8`, or `UInt8` when the column is unsigned                                    |
| `SQL_SMALLINT`                                              | `Int16`, or `Int32` when the column is unsigned                                   |
| `SQL_INTEGER`                                               | `Int32`, or `Int64` when the column is unsigned                                   |
| `SQL_BIGINT`                                                | `Int64`, or `Decimal128(20, 0)` when the column is unsigned                       |
| `SQL_REAL`                                                  | `Float32`                                                                         |
| `SQL_FLOAT`, `SQL_DOUBLE`                                   | `Float64`                                                                         |
| `SQL_DECIMAL`, `SQL_NUMERIC`                                | `Decimal128(precision, scale)`, or `Utf8` when the precision is over 38           |
| `SQL_BIT`                                                   | `Boolean`                                                                         |
| `SQL_TYPE_DATE`                                             | `Date32`                                                                          |
| `SQL_TYPE_TIME`                                             | `Time32` or `Time64`, by the number of fractional digits                          |
| `SQL_TYPE_TIMESTAMP`                                        | `Timestamp` without a time zone, in seconds, milliseconds, microseconds, or nanoseconds by the number of fractional digits |
| `SQL_BINARY`, `SQL_VARBINARY`, `SQL_LONGVARBINARY`          | `Binary`                                                                          |
| Character types, and every other type                       | `Utf8`                                                                            |

For a SQLite database, two types differ from the table, because a SQLite column can hold values that its declared type does not:

- Every integer column is `Int64`.
- `DATETIME` and `TIMESTAMP` columns are `Timestamp` in nanoseconds, without a time zone. A value outside the years 1677 to 2262, such as `9999-12-31`, fails the query. To read such values, declare the column `TEXT`.

:::note[Changed column types]

In v2.5.0-rc.1 and earlier, unsigned `SQL_SMALLINT`, `SQL_INTEGER`, and `SQL_BIGINT` columns, `SQL_FLOAT` with a precision of 24 or less, `SQL_BINARY`, and the SQLite types above were read into types that cannot hold every value, so some values were wrong or failed the query. For example, a PostgreSQL `double precision` was read as `Float32`, and `4294967295` in a MariaDB `INT UNSIGNED` as `-1`.

An [acceleration](../../../features/data-acceleration/index.md) that an earlier version stored on disk with `mode: file` keeps the old types and the wrong values after the upgrade. With the default [`on_schema_change: block`](../../../reference/spicepod/datasets.md#on_schema_change), a refresh does not correct them.

The correction below drops every stored row and loads the dataset from the database again. Rows that the database no longer holds, or that `refresh_sql` or `refresh_data_window` leaves out, are lost. Use it only when a new load returns every row to keep. Otherwise, such as for a `refresh_mode: append` dataset that keeps rows deleted from the database, export those rows and back up the acceleration first. To check, see [whether an acceleration can be rebuilt](../../data-accelerators/cayenne/migration.md#step-1-check-whether-the-acceleration-can-be-rebuilt).

For each dataset with an affected column, set [`mode: file_update`](../../../reference/spicepod/datasets.md#accelerationmode) and `refresh_mode: full`, and leave `on_schema_change` unset. The rebuild happens at the next start. Without `refresh_mode: full`, a SQLite `DATETIME` or `TIMESTAMP` column is not rebuilt.

```yaml
datasets:
  - from: odbc:orders
    name: orders
    params:
      odbc_connection_string: Driver={PostgreSQL Unicode};Server=db.example.com;Port=5432;Database=sales;Uid=spice_reader;Pwd=${secrets:DB_PASSWORD}
    acceleration:
      enabled: true
      engine: cayenne
      mode: file_update
      refresh_mode: full
```

After the load, check the new types with `arrow_typeof`. A timestamp column that is still in microseconds is in a table created before v2.2.0, which must be [recreated in an empty directory](../../data-accelerators/cayenne/index.md#automatically-converted-types) instead. Then restore `mode: file` and the previous `refresh_mode` and `on_schema_change`, and restart. With `mode: file_update` left on, a later type change in the database drops the stored rows again.

:::

A driver can report a type that differs from the one in the table definition. To see the type of a column in Spice, run `SELECT arrow_typeof(my_column) FROM my_dataset LIMIT 1`.

### Columns That Return Wrong Values

:::warning

These columns return a wrong value **without an error**. Before relying on a dataset, check its columns against this list and use the workaround. The list comes from tests with PostgreSQL 18, MariaDB 11.8, and SQLite 3.46. MySQL through the same driver, and other databases and drivers, were not tested and can differ.

:::

| Database and driver                          | Column                                                           | What Spice returns                                                                                                  | Workaround                                                                                                             |
| -------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| PostgreSQL (`psqlODBC` 17.0)                 | `numeric` without a precision and scale                          | A `Decimal128(28, 6)`. Digits after the sixth are cut off: `0.1234567891` reads as `0.123456`.                      | Add `NumericAs=12` to the connection string to read the column as text.                                                |
| MariaDB (MariaDB Connector/ODBC 3.2)         | `BIT(1)`                                                         | `NULL` for every value.                                                                                             | A view with `CAST(v AS UNSIGNED)`.                                                                                     |
| MariaDB (MariaDB Connector/ODBC 3.2)         | `TIME` of 24 hours or more                                       | `NULL`.                                                                                                             | A view with `CAST(v AS CHAR)`.                                                                                         |
| SQLite (SQLite ODBC 0.99991)                 | Text in a column declared as an integer                          | `NULL`.                                                                                                             | Declare the column `TEXT`.                                                                                             |

The database evaluates a filter that Spice sends to it on the stored value, so such a filter finds the right rows and still displays the wrong value. An [accelerated](../../../features/data-acceleration/index.md) dataset stores the wrong value.

### Columns That Need a Size Limit

A query on a column whose driver reports no maximum size, or one too large for `odbc_max_bytes_per_batch`, fails with an error. Set the size of the longest value to expect:

| Database       | Column                    | Parameter                                                       |
| -------------- | ------------------------- | --------------------------------------------------------------- |
| PostgreSQL     | `bytea`                   | `odbc_max_binary_size`                                          |
| MariaDB        | `LONGTEXT`, `JSON`        | `odbc_max_text_size`                                            |
| MariaDB        | `LONGBLOB`                | `odbc_max_binary_size`                                          |

### Other Type Limitations

- A SQLite `BLOB` value of more than 255 bytes, the size that the driver reports for every `BLOB` column, fails the query. Read the column through a view with `hex(v)`, which returns an empty string for `NULL`.
- A MariaDB `BIT` column with more than one bit is read as `Binary`.
- A PostgreSQL `money` column is read as `Float64`, which keeps about 15 digits.
- A PostgreSQL `timestamptz` value is read in the time zone of the database session and carries no time zone in Spice. To read UTC, add `ConnSettings=SET timezone TO 'UTC'` to the connection string.
- A PostgreSQL `boolean` is read as the text `1` or `0`.

## Selecting SQL Dialect

The default SQL dialect may not be supported by every ODBC connection. The `sql_dialect` parameter supports overriding the selected SQL dialect for a specified connection.

The runtime will attempt to detect the dialect to use for a connection based on the contents of `Driver=` in the `odbc_connection_string`. The runtime will detect the correct SQL dialect for the following connection types, when setup with a standard driver configuration:

- PostgreSQL
- MySQL
- SQLite
- Databricks
- AWS Athena

These connection types are also the supported values for overriding dialect in `sql_dialect`, in lowercase format: `postgresql`, `mysql`, `sqlite`, `databricks`, `athena`. For example, overriding the dialect for your connection to a `postgresql` style dialect:

```yaml
datasets:
  - from: odbc:path.to.my_dataset
    name: my_dataset
    params:
      sql_dialect: postgresql
      odbc_connection_string: Driver={Foo Driver};Host=db.foo.net;Param=Value
```

### SQLite Date, Time, and Interval Values

SQLite has no date, time, or interval types. When a connection uses the SQLite dialect, either because the `Driver=` value contains `sqlite` or because `sql_dialect` is `sqlite`, Spice keeps the following expressions out of the SQL sent to the driver and evaluates them over the rows the driver returns:

- Date, time, timestamp, duration, and interval literals, such as `TIMESTAMP '2026-01-30 23:00:00'`, `DATE '2026-01-31'`, and `INTERVAL '1 hour'`.
- A `CAST` into a date, time, timestamp, duration, or interval type.
- `TRY_CAST`, which SQLite does not have, and every other `CAST` that SQLite does not evaluate the way Spice does. Only a cast between two string types, between two binary types, of an integer into a wider integer type, into `Float64`, or into text, or of a `Float32` into `Float64` is sent to SQLite. SQLite's `CAST` never fails, so `CAST('abc' AS BIGINT)` returns `0` in SQLite and an error in Spice.

This applies to federated queries and to the filters the table scan pushes down. A filter that involves none of these expressions, such as `id >= 2`, still pushes down. Setting `sql_dialect` to a value other than `sqlite` for a SQLite database applies that dialect's handling instead.

## Building Spice with ODBC

ODBC support is built into [Spice.ai Enterprise](https://docs.spice.ai/docs/enterprise/getting-started/distributions) distributions. It is not included in the open source released binaries or in the published `spiceai/spiceai` Docker images — to use ODBC with the open source build, [checkout and compile the code](https://github.com/spiceai/spiceai/blob/trunk/CONTRIBUTING#building) with the `--features odbc` flag (`cargo build --release --features odbc`).

To build a container image, pass the feature through to the repository `Dockerfile`, which also installs the `unixodbc` Driver Manager when the feature is enabled:

```bash
docker build --build-arg CARGO_FEATURES=release,models,odbc -t spiceai-odbc:local .
```

## Baking an image with ODBC Support

There are many dozens of ODBC adapters; this recipe covers making a custom image and configuring it to work with Spice.

The base image must already contain an ODBC-enabled `spiced` build — the published `spiceai/spiceai` images do not (see [Building Spice with ODBC](#building-spice-with-odbc)).

```Dockerfile
FROM spiceai-odbc:local

RUN apt update \
    && apt install --yes libsqliteodbc --no-install-recommends \
    && rm -rf /var/lib/{apt,dpkg,cache,log}
```

Build the container:

```bash
docker build -t spice-libsqliteodbc .
```

Validate that the ODBC configuration was updated to reference the newly installed driver:

:::warning[Note]
Since `libsqliteodbc` is vendored by Debian, the package install hooks append the driver configuration to `/etc/odbcinst.ini`. When using a custom driver (e.g. [Databricks Simba](https://www.databricks.com/spark/odbc-drivers-download)), it is your responsibility to update `/etc/odbcinst.ini` to point at the location of the newly installed driver.
:::

```bash
$ docker run --entrypoint /bin/bash -it spice-libsqliteodbc

root@f8ceccc94d6a:/# odbcinst -j
unixODBC 2.3.11
DRIVERS............: /etc/odbcinst.ini
SYSTEM DATA SOURCES: /etc/odbc.ini
FILE DATA SOURCES..: /etc/ODBCDataSources
USER DATA SOURCES..: /root/.odbc.ini
SQLULEN Size.......: 8
SQLLEN Size........: 8
SQLSETPOSIROW Size.: 8

root@f8ceccc94d6a:/# cat /etc/odbcinst.ini
[SQLite]
Description=SQLite ODBC Driver
Driver=libsqliteodbc.so
Setup=libsqliteodbc.so
UsageCount=1

[SQLite3]
Description=SQLite3 ODBC Driver
Driver=libsqlite3odbc.so
Setup=libsqlite3odbc.so
UsageCount=1
```

### `test.db`

To fully test the image, make an example SQLite database (`test.db`) and spicepod on your host:

```bash
$ sqlite3 test.db
SQLite version 3.43.2 2023-10-10 13:08:14
Enter ".help" for usage hints.
sqlite> create table spice_test (name text not null);
sqlite> insert into spice_test values ("Lala");
sqlite> insert into spice_test values ("Hopper");
sqlite> insert into spice_test values ("Linus");
```

### `spicepod.yaml`

Make sure that the `DRIVER` parameter matches the name of the driver section in `odbcinst.ini`.

```yaml
version: v1
kind: Spicepod
name: sqlite
datasets:
  - from: odbc:spice_test
    name: spice_test
    mode: read
    acceleration:
      enabled: false
    params:
      odbc_connection_string: DRIVER={SQLite3};SERVER=localhost;DATABASE=test.db;Trusted_connection=yes
```

All together now:

```bash
$ docker run -p8090:8090 -p50051:50051 -v $(pwd)/spicepod.yaml:/spicepod.yaml -v $(pwd)/test.db:/test.db -it spice-libsqliteodbc --http=0.0.0.0:8090 --flight=0.0.0.0:50051
$ spice sql

Welcome to the interactive Spice.ai SQL Query Utility! Type 'help' for help.

show tables; -- list available tables
sql> show tables;
+------------+
| table_name |
+------------+
| spice_test |
+------------+

Query took: 0.059305583 seconds. 1/1 rows displayed.
sql> select * from spice_test;
+--------+
| name   |
+--------+
| Hopper |
| Lala   |
| Linus  |
+--------+

Query took: 1.8504053329999999 seconds. 3/3 rows displayed.
```

## Examples

### Connecting to an SQLite database

```yaml
version: v1
kind: Spicepod
name: sqlite
datasets:
  - from: odbc:spice_test
    name: spice_test
    mode: read
    acceleration:
      enabled: false
    params:
      odbc_connection_string: DRIVER={SQLite3};SERVER=localhost;DATABASE=test.db;Trusted_connection=yes
```

### Connecting to Postgres

Ensure that the Postgres ODBC driver is installed. On Unix systems, this will create an entry in `/etc/odbcinst.ini` similar to:

```ini
[PostgreSQL Unicode]
Description=PostgreSQL ODBC driver (Unicode version)
Driver=psqlodbcw.so
Setup=libodbcpsqlS.so
Debug=0
CommLog=1
UsageCount=1
```

Then, in your `spicepod.yaml` the `odbc_connection_string` parameter can be used for the ODBC connection string:

```yaml
version: v1
kind: Spicepod
name: odbc-demo
datasets:
  - from: odbc:taxi_trips
    name: taxi_trips
    params:
      odbc_connection_string: Driver={PostgreSQL Unicode};Server=localhost;Port=5432;Database=spice_demo;Uid=postgres
```

For a complete walkthrough that installs an ODBC driver and connects to a MySQL server, see the [ODBC Data Connector](https://github.com/spiceai/cookbook/blob/trunk/odbc/README.md) cookbook recipe.

For production guidance on drivers, connections, memory, and outages, see the [ODBC Data Connector Deployment Guide](./deployment.md).

## Secrets

Spice integrates with multiple secret stores to help manage sensitive data securely. For detailed information on supported secret stores, refer to the [secret stores documentation](../../secret-stores/index.md). Additionally, learn how to use referenced secrets in component parameters by visiting the [using referenced secrets guide](../../secret-stores/index.md#using-secrets).

## Cookbook

- A cookbook recipe to configure ODBC as a data connector in Spice. [ODBC Data Connector](https://github.com/spiceai/cookbook/tree/trunk/odbc#readme)
