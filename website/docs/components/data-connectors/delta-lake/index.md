---
title: 'Delta Lake Data Connector'
sidebar_label: 'Delta Lake Data Connector'
description: 'Delta Lake Data Connector Documentation'
pagination_prev: null
tags:
  - data-connectors
  - delta-lake
  - data-lake
---

Delta Lake data connector enables SQL queries from [Delta Lake](https://delta.io/) tables.

```yaml
datasets:
  - from: delta_lake:s3://my_bucket/path/to/s3/delta/table/
    name: my_delta_lake_table
    params:
      delta_lake_aws_access_key_id: ${secrets:aws_access_key_id}
      delta_lake_aws_secret_access_key: ${secrets:aws_secret_access_key}
```

## Configuration

### `from`

The `from` field for the Delta Lake connector takes the form of `delta_lake:path` where `path` is any supported path, either local or to a cloud storage location. See the [examples](#examples) section below.

### `name`

The dataset name. This will be used as the table name within Spice.

Example:

```yaml
datasets:
  - from: delta_lake:s3://my_bucket/path/to/s3/delta/table/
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

The dataset name cannot be a [reserved keyword](../../reference/spicepod/keywords).

### `params`

Use the [secret replacement syntax](../secret-stores) to reference a secret, e.g. `${secrets:aws_access_key_id}`.

| Parameter Name   | Description                                                                                                 |
| ---------------- | ----------------------------------------------------------------------------------------------------------- |
| `client_timeout` | Optional. Specifies timeout for object store operations. No default; uses the underlying HTTP client timeout when not set. E.g. `client_timeout: 60s` |

## Delta Lake object store parameters

### AWS S3

| Parameter Name                     | Description                                                                                    |
| ---------------------------------- | ---------------------------------------------------------------------------------------------- |
| `delta_lake_aws_region`            | Optional. The AWS region for the S3 object store. E.g. `us-west-2`.                            |
| `delta_lake_aws_access_key_id`     | The access key ID for the S3 object store.                                                     |
| `delta_lake_aws_secret_access_key` | The secret access key for the S3 object store.                                                 |
| `delta_lake_aws_session_token`     | Optional. The AWS session token for S3 object store.                                           |
| `delta_lake_aws_endpoint`          | Optional. The endpoint for the S3 object store. E.g. `s3.us-west-2.amazonaws.com`.             |
| `delta_lake_aws_allow_http`        | Optional. Enables insecure HTTP connections to `delta_lake_aws_endpoint`. Defaults to `false`. |

### Azure Blob

:::info Note
**One** of the following auth values must be provided for Azure Blob:

- `delta_lake_azure_storage_account_key`,
- `delta_lake_azure_storage_client_id`, `delta_lake_azure_storage_client_secret`, and `delta_lake_azure_storage_tenant_id`, or
- `delta_lake_azure_storage_sas_key`.
  :::

| Parameter Name                           | Description                                                            |
| ---------------------------------------- | ---------------------------------------------------------------------- |
| `delta_lake_azure_storage_account_name`  | The Azure Storage account name.                                        |
| `delta_lake_azure_storage_account_key`   | The Azure Storage master key for accessing the storage account.        |
| `delta_lake_azure_storage_client_id`     | The service principal client id for accessing the storage account.     |
| `delta_lake_azure_storage_client_secret` | The service principal client secret for accessing the storage account. |
| `delta_lake_azure_storage_tenant_id`     | The service principal tenant id for accessing the storage account.     |
| `delta_lake_azure_storage_sas_key`       | The shared access signature key for accessing the storage account.     |
| `delta_lake_azure_storage_endpoint`      | Optional. The endpoint for the Azure Blob storage account.             |

### Google Storage (GCS)

| Parameter Name           | Description                                                  |
| ------------------------ | ------------------------------------------------------------ |
| `delta_lake_google_service_account` | Filesystem path to the Google service account JSON key file. |

## Examples

### Delta Lake + Local

```yaml
- from: delta_lake:/path/to/local/delta/table # A local filesystem path to a Delta Lake table
  name: my_delta_lake_table
```

### Delta Lake + S3

```yaml
- from: delta_lake:s3://my_bucket/path/to/s3/delta/table/ # A reference to a table in S3
  name: my_delta_lake_table
  params:
    delta_lake_aws_region: us-west-2 # Optional
    delta_lake_aws_access_key_id: ${secrets:aws_access_key_id}
    delta_lake_aws_secret_access_key: ${secrets:aws_secret_access_key}
    delta_lake_aws_endpoint: s3.us-west-2.amazonaws.com # Optional
```

### Delta Lake + MinIO

```yaml
- from: delta_lake:s3://my_bucket/path/to/s3/delta/table/ # A reference to a table in MinIO
  name: my_delta_lake_table
  params:
    delta_lake_aws_region: us-east-1 # Best practice for MinIO
    delta_lake_aws_access_key_id: ${secrets:aws_access_key_id}
    delta_lake_aws_secret_access_key: ${secrets:aws_secret_access_key}
    delta_lake_aws_endpoint: http://localhost:9000 # MinIO Endpoint
    delta_lake_aws_allow_http: true
```

### Delta Lake + Azure Blob

```yaml
- from: delta_lake:abfss://my_container@my_account.dfs.core.windows.net/path/to/azure/delta/table/ # A reference to a table in Azure Blob
  name: my_delta_lake_table
  params:
    # Account Name + Key
    delta_lake_azure_storage_account_name: my_account
    delta_lake_azure_storage_account_key: ${secrets:my_key}

    # OR Service Principal + Secret
    delta_lake_azure_storage_client_id: my_client_id
    delta_lake_azure_storage_client_secret: ${secrets:my_secret}
    delta_lake_azure_storage_tenant_id: ${secrets:my_tenant_id}

    # OR SAS Key
    delta_lake_azure_storage_sas_key: my_sas_key
```

### Delta Lake + Google Storage

```yaml
params:
  delta_lake_google_service_account: /path/to/service-account.json
```

## Types

The table below shows the Delta Lake data types supported, along with the type mapping to Apache Arrow types in Spice.

| Delta Lake Type | Arrow Type                            |
| --------------- | ------------------------------------- |
| `String`        | `Utf8`                                |
| `Long`          | `Int64`                               |
| `Integer`       | `Int32`                               |
| `Short`         | `Int16`                               |
| `Byte`          | `Int8`                                |
| `Float`         | `Float32`                             |
| `Double`        | `Float64`                             |
| `Boolean`       | `Boolean`                             |
| `Binary`        | `Binary`                              |
| `Date`          | `Date32`                              |
| `Timestamp`     | `Timestamp(Microsecond, Some("UTC"))` |
| `TimestampNtz`  | `Timestamp(Microsecond, None)`        |
| `Decimal`       | `Decimal128`                          |
| `Array`         | `List`                                |
| `Struct`        | `Struct`                              |
| `Variant`       | `Struct`                              |
| `Map`           | `Map`                                 |

Spark and Databricks write `Timestamp` columns as Parquet `INT96` by default. Spice reads `INT96` values at microsecond precision in UTC, the precision of the Delta `Timestamp` type, so dates outside 1677–2262, such as the `9999-12-31` often used as an open end date, read correctly and filters on them return the right rows. In v2.4.3 and earlier, `INT96` values were read at nanosecond precision, and values outside 1677–2262 came back as other dates without an error, including in accelerated copies. Upgrading does not rewrite rows that an acceleration already holds; they are corrected only when the acceleration loads them from the source again. A refresh reloads only the rows its refresh mode, `refresh_sql`, and `refresh_data_window` select, so check which rows a refresh reads before relying on it. Rebuilding an acceleration discards rows that the source no longer holds, such as append history or writes kept only in the acceleration with `write_mode: acceleration`. This applies to the Delta Lake connector and to the [Databricks connector](../databricks/index.md) with `mode: delta_lake`.

A `Float` or `Double` column can hold `NaN`, which the minimum and maximum bounds in Parquet footers and in the Delta log leave out. Spice does not skip files, row groups, or pages by those bounds, so a filter on such a column, or an `ORDER BY` on it with a `LIMIT`, returns the rows that hold `NaN` when the query selects them. The cost is that a comparison on a float column that is not a partition column skips nothing by itself, even when the table is laid out by that column. Other conditions joined to it with `AND` can still skip files when the Delta log has statistics for them: in `id > 3 AND d > 4.75`, the `id > 3` part does. An `OR` whose other branch has no condition left to skip by skips nothing: `id > 3 OR d > 4.75` reads every file. `IS NULL` on a float column and filters on a float partition column can skip files as well. In v2.4.x and v2.5.0-rc.1, such a filter can leave out rows that hold `NaN`, without an error ([spiceai/spiceai#18052](https://github.com/spiceai/spiceai/issues/18052)). Upgrading does not add the rows an acceleration already left out, for example one whose `refresh_sql` filters on a float column; they are loaded only when a refresh reads them from the source again. This applies to the Delta Lake connector, to the [Databricks connector](../databricks/index.md) and the [Databricks catalog](../../catalogs/databricks/index.md) with `mode: delta_lake`, and to the [Unity Catalog](../../catalogs/unity-catalog/index.md) catalog.

## Column Mapping

Delta Lake tables that use [column mapping](https://github.com/delta-io/delta/blob/master/PROTOCOL.md#column-mapping) with `columnMapping.mode = name` or `columnMapping.mode = id` are supported. Tables in either mode store data in Parquet files under opaque physical column names (e.g., `col-b70f7585-…`) that differ from the logical names exposed by the table schema. Spice resolves logical-to-physical names at read time, including for partitions, predicate pushdown, and nested `Struct`, `List`, and `Map` field renames. A filter that combines a partition column and a data column, such as `part = 3 OR col1 = 5`, is supported. In v2.4.3 and earlier, such a filter failed on a column-mapped table.

## Schema Changes While Spice Runs

Spice plans queries with the table schema it loaded when it registered the dataset, and each scan reads the latest Delta snapshot. Before a scan, Spice checks each loaded column the query reads against the latest schema. A query that reads a column that was dropped, renamed, dropped and added again, changed to another type, or that lost its `NOT NULL` constraint fails with an error such as:

```text
The Delta Lake table '<table>' changed column '<column>' after Spice loaded it: <change>. The query is refused because Spice planned it with the column as it was loaded. Restart Spice to load the new schema.
```

The check applies to fields nested inside structs, arrays, and maps too. A dropped `NOT NULL` constraint on a loaded column fails every scan of the table, including one that does not read the column. A table with an added column, or a field added inside a struct or an array of structs, keeps serving the loaded columns, and the new ones appear after a restart. An accelerated dataset whose refresh hits the error keeps the rows it holds and logs a warning until a restart. This applies to the Delta Lake connector and to the [Databricks connector](../databricks/index.md) with `mode: delta_lake`.

A query with `WHERE c IS NULL` on a column whose `NOT NULL` constraint was dropped after Spice loaded the table returns no rows without an error, because the query planner answers it without a scan. In v2.4.3 and earlier, a column dropped and added again returned its old values, a filter on a renamed column failed, and a column that lost its `NOT NULL` constraint failed with an Arrow error.

## Shallow Clones

Spice reads [shallow clones](https://docs.databricks.com/en/delta/clone.html). A shallow clone's log refers to the source table's data files by absolute URL. Spice reads every data file through the clone's own object store, so the source table's files must be in the same object store as the clone: the same scheme and bucket, container, or host. Hadoop's alternative scheme names for the same store (`s3a` and `s3n` for `s3`, `abfs` for `abfss`) count as the same store. A data file in another store fails the scan with `Delta Lake data file '<file>' is outside the table's storage location '<table>'.` A relative data file path must stay inside the table root. In v2.4.3 and earlier, shallow clones could not be read.

## Limitations

- Delta Lake connector does not support reading Delta tables with the `V2Checkpoint` feature enabled. To use the Delta Lake connector with such tables, drop the `V2Checkpoint` feature by executing the following command:

  ```sql
  ALTER TABLE <table-name> DROP FEATURE v2Checkpoint [TRUNCATE HISTORY];
  ```

  For more details on dropping Delta table features, refer to the official documentation: [Drop Delta table features](https://docs.delta.io/latest/delta-drop-feature.html)

## Secrets

Spice integrates with multiple secret stores to help manage sensitive data securely. For detailed information on supported secret stores, refer to the [secret stores documentation](../secret-stores). Additionally, learn how to use referenced secrets in component parameters by visiting the [using referenced secrets guide](../secret-stores#using-secrets).

## Cookbook

- A cookbook recipe to configure Delta Lake as a data connector in Spice. [Delta Lake Data Connector](https://github.com/spiceai/cookbook/tree/trunk/delta-lake#readme)
