---
title: 'Unity Catalog Catalog Connector'
sidebar_label: 'Unity Catalog'
description: 'Connect to a Unity Catalog provider.'
sidebar_position: 2
pagination_prev: null
pagination_next: null
tags:
  - catalogs
  - unity-catalog
  - data-connectors
---

Connect to a [Unity Catalog](https://www.unitycatalog.io/) as a catalog provider for federated SQL query against [Delta Lake](https://delta.io/) tables.

## Configuration

```yaml
catalogs:
  - from: unity_catalog:https://my_unity_catalog_host.com/api/2.1/unity-catalog/catalogs/my_catalog
    name: uc
    include:
      - "*.my_table"
    dataset_params:
      # delta_lake S3 parameters
      unity_catalog_aws_region: us-west-2
      unity_catalog_aws_access_key_id: ${secrets:aws_access_key_id}
      unity_catalog_aws_secret_access_key: ${secrets:aws_secret_access_key}
      unity_catalog_aws_endpoint: s3.us-west-2.amazonaws.com
```

## `from`

The `from` field is used to specify the catalog provider. For Unity Catalog, use `unity_catalog:<catalog_path>`. The `catalog_path` is the URL to the [`getCatalog`](https://github.com/unitycatalog/unitycatalog/blob/main/api/Apis/CatalogsApi) endpoint of the Unity Catalog API. It should be formatted as `https://<unity_catalog_host>/api/2.1/unity-catalog/catalogs/<catalog_name>`.

## `name`

The `name` field is used to specify the name of the catalog in Spice. The schema hierarchy of the external catalog is preserved in Spice.

## `include`

Use the `include` field to specify which tables to include from the catalog. The `include` field supports glob patterns to match multiple tables. For example, `*.my_table_name` would include all tables with the name `my_table_name` in the catalog from any schema. Multiple `include` patterns are OR'ed together and can be specified to include multiple tables.

## `exclude`

Optional. Use the `exclude` field to omit tables that would otherwise be included. It is matched against the same table name as `include`, using the same glob syntax, and multiple `exclude` patterns are OR'ed together. `exclude` takes precedence over `include`: a table is registered only when it matches `include` (or no `include` is set) **and** matches no `exclude` pattern.

## `params`

The `params` field is used to configure the connection to the Unity Catalog. The following parameters are supported:

- `unity_catalog_token`: The [personal access token](https://docs.unitycatalog.io/server/auth/#use-admin-token-to-verify-admin-user-is-in-local-database) used to authenticate against the Unity Catalog API.
- `unity_catalog_credential_vending`: When set to `enabled`, short-lived storage credentials for each table are fetched from the Unity Catalog [credential vending](https://docs.databricks.com/api/workspace/temporarytablecredentials) API instead of using the static storage credentials in `dataset_params`. Defaults to `disabled`. Works with both Databricks Unity Catalog and OSS Unity Catalog.

When credential vending is enabled, the static object-store credentials below (`unity_catalog_aws_*`, `unity_catalog_azure_*`, `unity_catalog_google_*`) are not required:

```yaml
catalogs:
  - from: unity_catalog:https://<host>/api/2.1/unity-catalog/catalogs/my_catalog
    name: uc
    params:
      unity_catalog_token: ${secrets:UC_TOKEN}
      unity_catalog_credential_vending: enabled
```

## `dataset_params`

The `dataset_params` field is used to configure the dataset-specific parameters for the catalog.

### Unity catalog object store parameters

#### AWS S3

- `unity_catalog_aws_region`: The AWS region for the S3 object store. E.g. `us-west-2`.
- `unity_catalog_aws_access_key_id`: The access key ID for the S3 object store.
- `unity_catalog_aws_secret_access_key`: The secret access key for the S3 object store.
- `unity_catalog_aws_session_token`: Optional. The AWS session token for the S3 object store. Required with temporary (STS) credentials.
- `unity_catalog_aws_endpoint`: The endpoint for the S3 object store. E.g. `s3.us-west-2.amazonaws.com`.
- `unity_catalog_aws_allow_http`: Enables insecure HTTP connections to the AWS endpoint, useful for S3-compatible servers (e.g. MinIO). Defaults to `false`.

#### Azure Blob

:::info Note
One of the following auth values must be provided for Azure Blob:

- `unity_catalog_azure_storage_account_key`, 
- `unity_catalog_azure_storage_client_id` and `unity_catalog_azure_storage_client_secret`, or 
- `unity_catalog_azure_storage_sas_key`.
:::

- `unity_catalog_azure_storage_account_name`: The Azure Storage account name.
- `unity_catalog_azure_storage_account_key`: The Azure Storage master key for accessing the storage account.
- `unity_catalog_azure_storage_client_id`: The service principal client id for accessing the storage account.
- `unity_catalog_azure_storage_client_secret`: The service principal client secret for accessing the storage account.
- `unity_catalog_azure_storage_sas_key`: The shared access signature key for accessing the storage account.
- `unity_catalog_azure_storage_endpoint`: The endpoint for the Azure Blob storage account.

#### Google Storage (GCS)

- `unity_catalog_google_service_account`: Filesystem path to the Google service account JSON key file.

## Limitations

- The catalog registers only the first page of schemas, and of tables in each schema, that the Unity Catalog server returns. An open-source Unity Catalog server returns at most 100 a page, so schemas and tables after the hundredth, in name order, are missing, and the log has no warning. A query on one fails with `table '<name>' not found`. A Databricks workspace returns them all today, but has announced that it will [reject requests](https://docs.databricks.com/aws/en/data-governance/unity-catalog/paginate-legacy-list-apis) such as the ones this version sends. To read a missing table, use the [Delta Lake Data Connector](../../data-connectors/delta-lake/index.md) with the table's storage location.

- Unity Catalog does not support reading Delta tables with the `V2Checkpoint` feature enabled. To use the Unity Catalog connector with such tables, drop the `V2Checkpoint` feature by executing the following command:

  ```sql
  ALTER TABLE <table-name> DROP FEATURE v2Checkpoint [TRUNCATE HISTORY];
  ```
  
  For more details on dropping Delta table features, refer to the official documentation: [Drop Delta table features](https://docs.delta.io/latest/delta-drop-feature.html)

- With `unity_catalog_credential_vending: enabled`, the catalog does not register a [catalog-managed Delta table](https://github.com/delta-io/delta/blob/master/PROTOCOL.md#catalog-managed-tables), a table with a `delta.feature.catalogManaged` or `delta.feature.catalogOwned` property, and logs a warning that contains `is a catalog-managed Delta table and is not registered`. Queries against the table do not resolve.

- The catalog reads a table only when Unity Catalog stores it in object storage: its storage location must use one of the schemes `s3`, `s3a`, `abfss`, `abfs`, `az`, `azure`, `wasbs`, `wasb`, or `gs`. The catalog does not register a table at any other location, such as a `file://` URL or a bare path on the Unity Catalog server's disk, with or without `unity_catalog_credential_vending`. It logs a warning that names the table and contains `catalog tables are only read from object storage`, and queries against the table do not resolve. The storage location comes from the catalog, not from the Spicepod. In v2.4.3 and earlier, the catalog read a table at a local location from the Spice host's filesystem.

## Cookbook

- A cookbook recipe to configure an open-source Unity Catalog as a catalog connector in Spice. [Unity Catalog Connector](https://github.com/spiceai/cookbook/tree/trunk/catalogs/unity_catalog#readme)
