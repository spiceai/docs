---
title: 'Snowflake Data Connector'
sidebar_label: 'Snowflake Data Connector'
description: 'Snowflake Data Connector Documentation'
pagination_prev: null
tags:
  - data-connectors
  - write
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

The Snowflake Data Connector enables federated SQL queries across datasets in the [Snowflake Cloud Data Warehouse](https://www.snowflake.com/).

```yaml
datasets:
  - from: snowflake:DATABASE.SCHEMA.TABLE
    name: table
    params:
      snowflake_warehouse: COMPUTE_WH
      snowflake_role: accountadmin
```

:::info[Hint]
Unquoted identifiers are normalized to lowercase by Spice. Snowflake normalizes unquoted identifiers to uppercase, so unquoted identifiers in the `from` field should be UPPERCASED (e.g. `snowflake:MY_DATABASE.MY_SCHEMA.MY_TABLE`). To reference a table created with mixed-case in Snowflake, wrap it in double quotes: `snowflake:MY_DATABASE.MY_SCHEMA."mixedCaseTable"`. See [Snowflake identifier resolution](https://docs.snowflake.com/en/sql-reference/identifiers-syntax#label-identifier-casing) and [Identifier Case Sensitivity](../index.md#identifier-case-sensitivity-and-quoting).
:::

## Configuration

### `from`

A Snowflake fully qualified table name (database.schema.table). For instance `snowflake:SNOWFLAKE_SAMPLE_DATA.TPCH_SF1.LINEITEM` or `snowflake:TAXI_DATA."2024".TAXI_TRIPS`

### `name`

The dataset name. This will be used as the table name within Spice. The dataset name cannot be a [reserved keyword](../../reference/spicepod/keywords) or any of the following keywords that are reserved by Snowflake:

- `START`
- `CONNECT`
- `MATCH_RECOGNIZE`
- `SAMPLE`
- `TABLESAMPLE`
- `FROM`

### `params`

| Parameter Name                     | Description                                                                                                     |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `snowflake_warehouse`              | Optional, specifies the [Snowflake Warehouse](https://docs.snowflake.com/en/user-guide/warehouses-tasks) to use |
| `snowflake_role`                   | Optional, specifies the role to use for accessing Snowflake data                                                |
| `snowflake_account`                | Required, specifies the Snowflake account-identifier                                                            |
| `snowflake_username`               | Required, specifies the Snowflake username to use for accessing Snowflake data                                  |
| `snowflake_auth_type`              | Optional, specifies the authentication type. Accepts `password` (or `snowflake`) and `keypair` (or `snowflake_jwt`); matched case-insensitively. Defaults to password authentication unless only key-pair credentials (`snowflake_private_key` or `snowflake_private_key_path`) are provided, in which case key-pair is selected automatically. |
| `snowflake_password`               | Required for password authentication. Specifies the Snowflake password for authentication. |
| `snowflake_private_key`            | Required (one of) for key-pair authentication. Mutually exclusive with `snowflake_private_key_path`. Specifies the private key content as a string. |
| `snowflake_private_key_path`       | Required (one of) for key-pair authentication. Mutually exclusive with `snowflake_private_key`. Specifies the path to the private key file. |
| `snowflake_private_key_passphrase` | Required when the private key is encrypted. Specifies the passphrase to decrypt the private key.                |

## Auth

The connector supports password-based and [key-pair](https://docs.snowflake.com/en/user-guide/key-pair-auth) authentication that must be configured using `spice login snowflake` or using [Secrets Stores](../secret-stores/). Login requires the account identifier ('orgname-accountname' format) - use [Finding the organization and account name for an account](https://docs.snowflake.com/en/user-guide/admin-account-identifier#finding-the-organization-and-account-name-for-an-account) instructions.

<img width="800" src="/img/snowflake/ui-snowsight-account-identifier.png" />

<Tabs>
  <TabItem value="env" label="Env">

    ```bash
    # Password-based
    SPICE_SNOWFLAKE_ACCOUNT="<account-identifier>" \
    SPICE_SNOWFLAKE_USERNAME="<username>" \
    SPICE_SNOWFLAKE_PASSWORD="<password>" \
    spice run
    # Key-pair using private key file (the `<private-key-passphrase>` is optional, used for encrypted keys only)
    SPICE_SNOWFLAKE_ACCOUNT="<account-identifier>" \
    SPICE_SNOWFLAKE_USERNAME="<username>" \
    SPICE_SNOWFLAKE_PRIVATE_KEY_PATH="<path-to-private-key>" \
    SPICE_SNOWFLAKE_PRIVATE_KEY_PASSPHRASE="<private-key-passphrase>" \
    spice run
    # Key-pair using private key content (the `<private-key-passphrase>` is optional, used for encrypted keys only)
    SPICE_SNOWFLAKE_ACCOUNT="<account-identifier>" \
    SPICE_SNOWFLAKE_USERNAME="<username>" \
    SPICE_SNOWFLAKE_PRIVATE_KEY="<private-key-pem-content>" \
    SPICE_SNOWFLAKE_PRIVATE_KEY_PASSPHRASE="<private-key-passphrase>" \
    spice run
    ```

    or using the Spice CLI:

    ```bash
    # Password-based
    spice login snowflake -a "<account-identifier>" -u "<username>" -p "<password>"
    # Key-pair (the `<private-key-passphrase>` is an optional parameter and is used for encrypted private key only)
    spice login snowflake -a "<account-identifier>" -u "<username>" -k "<path-to-private-key>" -s "<private-key-passphrase>"
    ```

    The CLI will create or update an `.env` file that looks like:
    ```bash
    SPICE_SNOWFLAKE_ACCOUNT="account"
    SPICE_SNOWFLAKE_PASSWORD="pass"
    SPICE_SNOWFLAKE_USERNAME="user"
    ```

    Configure the spicepod to load secrets from the `env` secret store: (Note: This is the default setting)

    `spicepod.yaml`
    ```yaml
    version: v1
    kind: Spicepod
    name: spice-app

    secrets:
      - from: env
        name: env

    datasets:
      - from: snowflake:DATABASE.SCHEMA.TABLE
        name: table
        params:
          snowflake_warehouse: COMPUTE_WH
          snowflake_role: accountadmin
          snowflake_username: ${env:SPICE_SNOWFLAKE_USERNAME}
          snowflake_password: ${env:SPICE_SNOWFLAKE_PASSWORD}
          snowflake_account: ${env:SPICE_SNOWFLAKE_ACCOUNT}
    ```

    Learn more about [Env Secret Store](../secret-stores/env/).

  </TabItem>
  <TabItem value="k8s" label="Kubernetes">
  
    ```bash
    # Password-based
    kubectl create secret generic snowflake \
      --from-literal=account='<account-identifier>' \
      --from-literal=username='<username>' \
      --from-literal=password='<password>'

    # Key-pair using private key file (the `<private-key-passphrase>` is optional, used for encrypted keys only)
    kubectl create secret generic snowflake \
      --from-literal=account='<account-identifier>' \
      --from-literal=username='<username>' \
      --from-literal=private_key_path='<path-to-private-key>' \
      --from-literal=private_key_passphrase='<private-key-passphrase>'

    # Key-pair using private key content (the `<private-key-passphrase>` is optional, used for encrypted keys only)
    kubectl create secret generic snowflake \
      --from-literal=account='<account-identifier>' \
      --from-literal=username='<username>' \
      --from-file=private_key='<path-to-private-key>' \
      --from-literal=private_key_passphrase='<private-key-passphrase>'
    ```

    `spicepod.yaml` (password-based)
    ```yaml
    version: v1
    kind: Spicepod
    name: spice-app

    secrets:
      - from: kubernetes:snowflake
        name: snowflake

    datasets:
      - from: snowflake:DATABASE.SCHEMA.TABLE
        name: table
        params:
          snowflake_warehouse: COMPUTE_WH
          snowflake_role: accountadmin
          snowflake_username: ${snowflake:username}
          snowflake_password: ${snowflake:password}
          snowflake_account: ${snowflake:account}
    ```

    Learn more about [Kubernetes Secret Store](../secret-stores/kubernetes/).

  </TabItem>
  <TabItem value="keyring" label="Keyring">
    Add new keychain entries (macOS) for user and password:

    ```bash
    # Password-based
    security add-generic-password -l "Snowflake Secret" \
    -a spiced -s spice_snowflake_password\
    -w "<password>"

    # Key-pair using private key content (the `<private-key-passphrase>` is optional, used for encrypted keys only)
    security add-generic-password -l "Snowflake Secret" \
    -a spiced -s spice_snowflake_private_key\
    -w $(cat '<path-to-private-key>')
    ```

    `spicepod.yaml` (key-pair)
    ```yaml
    version: v1
    kind: Spicepod
    name: spice-app

    secrets:
      - from: keyring
        name: keyring

    datasets:
      - from: snowflake:DATABASE.SCHEMA.TABLE
        name: table
        params:
          snowflake_warehouse: COMPUTE_WH
          snowflake_role: accountadmin
          snowflake_auth_type: keypair
          snowflake_username: user_name
          snowflake_private_key: ${keyring:spice_snowflake_private_key}
          snowflake_account: account_identifier
    ```

    Learn more about [Keyring Secret Store](../secret-stores/keyring/).

  </TabItem>
</Tabs>

## Types

Spice reads column types from the database's `INFORMATION_SCHEMA` and maps them to Apache Arrow types as the table below shows.

| Snowflake Type                                                                      | Arrow Type                       |
| ----------------------------------------------------------------------------------- | -------------------------------- |
| `NUMBER`, `DECIMAL`, `NUMERIC`                                                      | `Decimal128(precision, scale)`   |
| `INT`, `INTEGER`, `BIGINT`, `SMALLINT`, `TINYINT`, `BYTEINT`                        | `Decimal128(38, 0)`              |
| `FLOAT`, `FLOAT4`, `FLOAT8`, `DOUBLE`, `DOUBLE PRECISION`, `REAL`                   | `Float64`                        |
| `DECFLOAT`                                                                          | `Utf8`                           |
| `VARCHAR`, `CHAR`, `CHARACTER`, `STRING`, `TEXT`                                    | `Utf8`                           |
| `BINARY`, `VARBINARY`                                                               | `Binary`                         |
| `BOOLEAN`                                                                           | `Boolean`                        |
| `DATE`                                                                              | `Date32`                         |
| `TIME`                                                                              | `Time64(Nanosecond)`             |
| `DATETIME`, `TIMESTAMP`, `TIMESTAMP_NTZ`, `TIMESTAMP_LTZ`                           | `Timestamp(Nanosecond)`          |
| `TIMESTAMP_TZ`                                                                      | `Timestamp(Nanosecond, UTC)`     |
| `VARIANT`, `OBJECT`, `ARRAY`, `MAP`                                                 | `Utf8`                           |
| `GEOGRAPHY`, `GEOMETRY`                                                             | `Utf8`                           |
| `UUID`, `FILE`                                                                      | `Utf8`                           |

A column whose type is not in the table is declared as `Utf8`, and Spice logs a warning that names the type.

If Spice cannot read the columns from `INFORMATION_SCHEMA`, it falls back to `SHOW COLUMNS`. On that path, a `DECFLOAT`, `UUID`, or `FILE` column, or a column whose type Spice does not recognize, fails the dataset load, and a `VECTOR` column maps to `FixedSizeList` with `Float32` or `Int32` elements.

:::note

- Snowflake stores integer types as [`NUMBER(38, 0)`](https://docs.snowflake.com/en/sql-reference/data-types-numeric), so they map to `Decimal128(38, 0)` rather than an Arrow integer. Use `CAST(column AS BIGINT)` where an integer is needed.
- Snowflake can send a low-precision `TIME` column, and a `TIMESTAMP_TZ` column with 3 or fewer fractional digits, such as `TIMESTAMP_TZ(3)`, in a compact form. Spice reads both forms, and a compact `TIMESTAMP_TZ` value whose epoch is `NULL` reads as `NULL`. In v2.5.0-rc.1 and earlier, the compact form failed the query with `TIME column is not an Int64Array` or `struct has fewer than 3 columns`.
- `Timestamp(Nanosecond)` covers approximately the years 1677 to 2262. A Snowflake timestamp outside that range, such as `9999-12-31`, is read as `NULL`: a nullable column returns the `NULL` without an error, and a `NOT NULL` column can fail the query. To keep such values, expose the column as text in a Snowflake view, for example with `TO_VARCHAR`, and point the dataset at the view.

:::

:::warning

A filter on a `TIMESTAMP_LTZ` column can return wrong rows, without an error, after Spice signs in to Snowflake again. Spice sets the time zone of its session to UTC only when the dataset or catalog loads. When that login has expired, by default after [four hours without a query](https://docs.snowflake.com/en/user-guide/session-policies), or when Snowflake refuses to renew it, the next query starts a new session in the user's own time zone, which is [`America/Los_Angeles` unless it was changed](https://docs.snowflake.com/en/sql-reference/parameters#timezone). A filter such as `updated_at >= TIMESTAMP '2026-01-02 00:00:00'` then compares with midnight in that time zone.

To prevent this, set the time zone of the Snowflake user that Spice signs in as, and then restart Spice:

```sql
ALTER USER spice_service SET TIMEZONE = 'UTC';
```

:::

## Write Support

This connector supports writing data to Snowflake tables using SQL [`INSERT INTO`](../../reference/sql/dml#insert), `UPDATE`, and `DELETE FROM` statements.

To enable writes, set `access: read_write` on the dataset:

```yaml
datasets:
  - from: snowflake:DATABASE.SCHEMA.TABLE
    name: table
    access: read_write
    params:
      snowflake_warehouse: COMPUTE_WH
      snowflake_role: accountadmin
```

```sql
-- Insert rows
INSERT INTO table (id, name, amount)
VALUES (1, 'Alice', 100.0), (2, 'Bob', 200.0);

-- Update rows
UPDATE table SET amount = 150.0 WHERE id = 1;

-- Delete rows
DELETE FROM table WHERE id = 2;
```

For more details, see [Data Ingestion](../../features/data-ingestion).

## Example

```yaml
datasets:
  - from: snowflake:SNOWFLAKE_SAMPLE_DATA.TPCH_SF1.LINEITEM
    name: lineitem
    params:
      snowflake_warehouse: COMPUTE_WH
      snowflake_role: accountadmin
```

:::info[Account Identifier Formats]

The `snowflake_account` parameter accepts any of the [Snowflake account identifier formats](https://docs.snowflake.com/en/user-guide/admin-account-identifier):

- Preferred org/account names (`myorg-myaccount`)
- SQL/data-sharing org-qualified names (`myorg.myaccount`)
- Full `snowflakecomputing.com` account URLs (`https://myorg-myaccount.snowflakecomputing.com`)
- Legacy account locators (`xy12345`, `xy12345.us-east-2.aws`)
- SnowGov locators (`xy12345.fhplus.us-gov-west-1.aws`)

Invalid identifiers fail at startup with an actionable error.

:::

## Secrets

Spice integrates with multiple secret stores to help manage sensitive data securely. For detailed information on supported secret stores, refer to the [secret stores documentation](../secret-stores/). Additionally, learn how to use referenced secrets in component parameters by visiting the [using referenced secrets guide](../secret-stores/#using-secrets).

## Cookbook

- A cookbook recipe to configure Snowflake as a data connector in Spice. [Snowflake Data Connector](https://github.com/spiceai/cookbook/tree/trunk/snowflake#readme)
- A cookbook recipe to ingest data from an HTTP API and write it to a Snowflake table with `INSERT`. [Snowflake DML — HTTP API Ingestion Pipeline](https://github.com/spiceai/cookbook/tree/trunk/snowflake/dml#readme)

## Deployment

For production deployment guidance, including authentication with a least-privilege role, sessions, resilience, sizing, writes, and troubleshooting, see the [Snowflake Deployment Guide](./deployment.md).
