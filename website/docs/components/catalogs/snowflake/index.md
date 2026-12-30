---
title: 'Snowflake Catalog Connector'
sidebar_label: 'Snowflake'
description: 'Connect to a Snowflake database as a catalog provider for federated SQL query.'
sidebar_position: 7
pagination_prev: null
pagination_next: null
tags:
  - catalogs
  - snowflake
  - data-connectors
---

Connect to a [Snowflake](https://www.snowflake.com/) database as a catalog provider for federated SQL query. The Snowflake Catalog Connector automatically discovers schemas and tables within a Snowflake database and makes them available for querying in Spice.

For connecting to individual Snowflake tables, see the [Snowflake Data Connector documentation](../../data-connectors/snowflake/index.md).

To run the catalog in production, see the [Deployment Guide](./deployment.md). Its refresh uses the warehouse about once a minute: see [Warehouse Cost](./deployment.md#warehouse-cost).

## Configuration

```yaml
catalogs:
  - from: snowflake:MY_DATABASE
    name: my_snowflake
    include:
      - 'MY_SCHEMA.*' # include all tables from MY_SCHEMA
    params:
      snowflake_account: myaccount
      snowflake_username: ${secrets:SNOWFLAKE_USERNAME}
      snowflake_password: ${secrets:SNOWFLAKE_PASSWORD}
      snowflake_warehouse: COMPUTE_WH
      snowflake_role: SPICE_READER
```

## `from`

The `from` field specifies the Snowflake database to use as a catalog. Use `snowflake:<database_name>`, where `database_name` is the name of the Snowflake database.

:::info[Hint]
Unquoted identifiers in Snowflake are stored as uppercase. Use uppercase database names in the `from` field. See [Snowflake Identifier Resolution](https://docs.snowflake.com/en/sql-reference/identifiers-syntax#label-identifier-casing).
:::

## `name`

The `name` field specifies the name of the catalog in Spice. Tables from the Snowflake database will be available under this catalog name. The schema hierarchy of the Snowflake database is preserved in Spice.

## `include`

Use the `include` field to specify which tables to include from the catalog. The `include` field supports glob patterns to match multiple tables. For example, `*.my_table_name` would include all tables with the name `my_table_name` from any schema. Multiple `include` patterns are OR'ed together.

## `exclude`

Optional. Use the `exclude` field to omit tables that would otherwise be included. It is matched against the same table name as `include`, using the same glob syntax, and multiple `exclude` patterns are OR'ed together. `exclude` takes precedence over `include`: a table is registered only when it matches `include` (or no `include` is set) **and** matches no `exclude` pattern.

## `params`

| Parameter Name                     | Description                                                                                              |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `snowflake_account`                | The Snowflake [account identifier](https://docs.snowflake.com/en/user-guide/admin-account-identifier).   |
| `snowflake_username`               | The Snowflake username for authentication.                                                               |
| `snowflake_password`               | The Snowflake password for authentication. Use the [secret replacement syntax](../../secret-stores/index.md).        |
| `snowflake_warehouse`              | The Snowflake [warehouse](https://docs.snowflake.com/en/user-guide/warehouses-tasks) to use for queries. |
| `snowflake_role`                   | The Snowflake [role](https://docs.snowflake.com/en/user-guide/security-access-control-overview) to use.  |
| `snowflake_auth_type`              | Authentication type. Accepts `password` (or `snowflake`) and `keypair` (or `snowflake_jwt`); matched case-insensitively. Defaults to password authentication unless only key-pair credentials (`snowflake_private_key` or `snowflake_private_key_path`) are provided, in which case key-pair is selected automatically. |
| `snowflake_private_key`            | The private key content for key pair authentication. Used when `auth_type` is `keypair`.                 |
| `snowflake_private_key_path`       | Path to a private key file for key pair authentication. Used when `auth_type` is `keypair`.              |
| `snowflake_private_key_passphrase` | Passphrase for the private key file, if encrypted.                                                       |

## Authentication

### Password authentication (default)

```yaml
catalogs:
  - from: snowflake:MY_DATABASE
    name: my_snowflake
    params:
      snowflake_account: myaccount
      snowflake_username: ${secrets:SNOWFLAKE_USERNAME}
      snowflake_password: ${secrets:SNOWFLAKE_PASSWORD}
```

### Key pair authentication

```yaml
catalogs:
  - from: snowflake:MY_DATABASE
    name: my_snowflake
    params:
      snowflake_account: myaccount
      snowflake_username: ${secrets:SNOWFLAKE_USERNAME}
      snowflake_auth_type: keypair
      snowflake_private_key_path: /path/to/rsa_key.p8
      snowflake_private_key_passphrase: ${secrets:SNOWFLAKE_KEY_PASSPHRASE}
```

## Limitations

- Every schema in the database except `INFORMATION_SCHEMA` is discovered. Spice lists the tables of each schema with its own query against the database's `INFORMATION_SCHEMA`, whether or not `include` selects any of them, and filters the results afterwards. If the tables of any schema cannot be listed, the catalog fails to load.
- Schema, table, and column names keep the case Snowflake stores them in, which is upper case for names created without quotes. `include` patterns are case-sensitive, so `MY_SCHEMA.*` matches the `MY_SCHEMA` schema and `my_schema.*` matches nothing. Names in Spice SQL are case-sensitive too, so write them in the stored case, for example `SELECT "L_ORDERKEY" FROM my_snowflake.TPCH_SF1.LINEITEM`.
- Only base tables and views are registered: the objects whose `TABLE_TYPE` in `INFORMATION_SCHEMA.TABLES` is `BASE TABLE` or `VIEW`. Materialized views, external tables, and other table types are not registered.
- A table whose schema Spice cannot read is skipped, and a warning that names the database, schema, and table is logged. The catalog's other tables still register.
- Column types are mapped as the [Snowflake Data Connector](../../data-connectors/snowflake/index.md) maps them, and its limitations apply to catalog tables too.

## Secrets

Spice integrates with multiple secret stores to help manage sensitive data securely. For detailed information on supported secret stores, refer to the [secret stores documentation](../../secret-stores/index.md). Additionally, learn how to use referenced secrets in component parameters by visiting the [using referenced secrets guide](../../secret-stores/index.md#using-secrets).
