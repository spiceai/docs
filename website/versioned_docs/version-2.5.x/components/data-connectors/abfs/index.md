---
title: 'Azure BlobFS Data Connector'
sidebar_label: 'Azure BlobFS Data Connector'
description: 'Azure BlobFS Data Connector Documentation'
tags:
  - data-connectors
  - azure
  - blob-storage
---

The Azure BlobFS (ABFS) Data Connector enables federated SQL queries on files stored in Azure Blob-compatible endpoints. This includes Azure Data Lake Storage Gen2 endpoints accessed via the `abfs://` and `abfss://` schemes.

When a folder path is provided, all the contained files will be loaded.

File formats are specified using the `file_format` parameter, as described in [File Formats](../index.md#file-formats).

```yaml
datasets:
  - from: abfs://foocontainer/taxi_sample.csv
    name: azure_test
    params:
      abfs_account: spiceadls
      abfs_access_key: ${ secrets:access_key }
      file_format: csv
```

## Configuration

### `from`

Defines the ABFS-compatible URI to a folder or object:

- `from: abfs://<container>/<path>` with the account name configured using `abfs_account` parameter, or
- `from: abfs://<container>@<account_name>.dfs.core.windows.net/<path>`, with `abfs_account` set to the same account

Use the first form when several datasets read different containers of one account. See [Known Limitations](./deployment.md#known-limitations).

Azure container names hold only lowercase letters, digits and hyphens.

### `name`

Defines the dataset name, which is used as the table name within Spice.

Example:

```yaml
datasets:
  - from: abfs://foocontainer/taxi_sample.csv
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

#### Basic parameters

| Parameter name              | Description                                                                                                                                         |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `file_format`               | Specifies the data format. Required if not inferrable from `from`. Options: `parquet`, `orc`, `csv`, `json`. Refer to [File Formats](../index.md#file-formats) for details. |
| `abfs_account`              | Azure storage account name. Required unless `abfs_use_emulator` is `true`                                                                                                                          |
| `abfs_container_name`       | Azure container name                                                                                                                                |
| `abfs_sas_string`           | SAS (Shared Access Signature) Token to use for authorization                                                                                        |
| `abfs_endpoint`             | Storage endpoint, default: `https://{account}.blob.core.windows.net`                                                                                |
| `abfs_use_emulator`         | Use `true` or `false` to connect to a local emulator. Default: `false`                                                                              |
| `abfs_use_fabric_endpoint`  | Use Microsoft Fabric endpoint. Default: `false`                                                                                                     |
| `abfs_authority_host`       | Alternative authority host, default: `https://login.microsoftonline.com`                                                                            |
| `abfs_proxy_url`            | Proxy URL                                                                                                                                           |
| `abfs_proxy_ca_certificate` | CA certificate for the proxy                                                                                                                        |
| `abfs_proxy_excludes`       | A list of hosts to exclude from proxy connections                                                                                                   |
| `abfs_disable_tagging`      | Disable tagging objects. Use this if your backing store doesn't support tags                                                                        |
| `allow_http`                | Allow insecure HTTP connections                                                                                                                     |
| `client_timeout`            | Accepted but not applied: each Azure request times out after 30 seconds whatever this value is. See [Limitations](#limitations).                    |
| `abfs_versioning`           | Enable Azure blob versioning. Default: `disabled`                                                                                                   |
| `hive_partitioning_enabled` | Enable partitioning using hive-style partitioning from the folder structure. Defaults to `false`                                                    |
| `schema_source_path`        | Specifies the URL used to infer the dataset schema. Default to the most recently modified file                                                      |

#### Authentication parameters

The following authentication methods are mutually exclusive — only one can be used at a time:

- `abfs_access_key`
- `abfs_bearer_token`
- `abfs_sas_string`
- Client credentials (`abfs_client_id` + `abfs_client_secret` + `abfs_tenant_id`)
- `abfs_use_cli`
- `abfs_msi_endpoint`
- `abfs_federated_token_file`
- `abfs_skip_signature`

If none of these are set, the connector uses Azure credentials from its environment, such as an AKS workload identity, and otherwise a [managed identity](https://learn.microsoft.com/en-us/entra/identity/managed-identities-azure-resources/overview)

| Parameter name              | Description                                                                                                                                                      |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `abfs_access_key`           | Secret access key                                                                                                                                                |
| `abfs_bearer_token`         | `BEARER` access token for user authentication. The token can be obtained from the OAuth2 flow (see [access token authentication](#access-token-authentication)). |
| `abfs_client_id`            | Client ID for client authentication flow                                                                                                                         |
| `abfs_client_secret`        | Client Secret to use for client authentication flow                                                                                                              |
| `abfs_tenant_id`            | Tenant ID to use for client authentication flow                                                                                                                  |
| `abfs_skip_signature`       | Skip credentials and request signing for public containers                                                                                                       |
| `abfs_msi_endpoint`         | Endpoint for managed identity tokens                                                                                                                             |
| `abfs_federated_token_file` | File path for federated identity token in Kubernetes                                                                                                             |
| `abfs_use_cli`              | Set to `true` to use the Azure CLI to acquire access tokens                                                                                                      |

#### Retry parameters

| Parameter name                  | Description                                  |
| ------------------------------- | -------------------------------------------- |
| `abfs_max_retries`              | Maximum retries. Default: `3`                |
| `abfs_retry_timeout`            | Total timeout for retries (e.g., `5s`, `1m`) |
| `abfs_backoff_initial_duration` | Initial retry delay (e.g., `5s`)             |
| `abfs_backoff_max_duration`     | Maximum retry delay (e.g., `1m`)             |
| `abfs_backoff_base`             | Exponential backoff base (e.g., `0.1`)       |

## Authentication

The ABFS connector supports three types of authentication, as detailed in the [authentication parameters](#authentication-parameters)

### Service principal authentication

Configure service principal authentication by setting the `abfs_client_secret` parameter.

1. Create a new Azure AD application in the [Azure portal](https://portal.azure.com/#view/Microsoft_AAD_IAM/ActiveDirectoryMenuBlade/~/Overview) and generate a `client secret` under `Certificates & secrets`.
2. Grant the Azure AD application read access to the storage account under `Access Control (IAM)`, this can typically be done using the `Storage Blob Data Reader` built-in role.

### Access key authentication

Configure service principal authentication by setting the `abfs_access_key` parameter to [Azure Storage Account Access Key](https://learn.microsoft.com/en-us/azure/storage/common/storage-account-keys-manage?tabs=azure-portal)

### Access token authentication

Configure access token authentication by setting the `abfs_bearer_token` parameter, typically obtained through the following the OAuth2 flow with `spice login abfs`.

1. Create a new Azure AD application in the [Azure portal](https://portal.azure.com/#view/Microsoft_AAD_IAM/ActiveDirectoryMenuBlade/~/Overview).
2. Under the application's `API permissions`, add the permission: `Azure Storage - user_impersonation`.
3. Under the applications's `Authentication`, add `http://localhost` as Mobile and desktop applications redirect URI.
4. Grant the user read access to the storage account under `Access Control (IAM)`, this can typically be done using the `Storage Blob Data Reader` built-in role.
5. Obtain the `abfs_bearer_token` using the following command. The `abfs_bearer_token`, `abfs_client_id`, `abfs_tenant_id` will be automatically filled in environment secret after login. Refere to [`spice login`](../../../cli/reference/login.md) documentation for more details.

```shell
spice login abfs --tenant-id $TENANT_ID --client-id $CLIENT_ID
```

## Supported file formats

Specify the file format using `file_format` parameter. More details in [File Formats](../index.md#file-formats).

## Examples

### Reading a CSV file with an Access Key

```yaml
datasets:
  - from: abfs://foocontainer/taxi_sample.csv
    name: azure_test
    params:
      abfs_account: spiceadls
      abfs_access_key: ${ secrets:ACCESS_KEY }
      file_format: csv
```

### Using Public Containers

```yaml
datasets:
  - from: abfs://pubcontainer/taxi_sample.csv
    name: pub_data
    params:
      abfs_account: spiceadls
      abfs_skip_signature: true
      file_format: csv
```

### Connecting to the Storage Emulator

```yaml
datasets:
  - from: abfs://test-container/test_csv.csv
    name: test_data
    params:
      abfs_use_emulator: true
      file_format: csv
```

### Using secrets for Account name

```yaml
datasets:
  - from: abfs://my-container/my_csv.csv
    name: prod_data
    params:
      abfs_account: ${ secrets:PROD_ACCOUNT }
      file_format: csv
```

### Authenticating using Client Authentication

```yaml
datasets:
  - from: abfs://my-data/input.parquet
    name: my_data
    params:
      abfs_tenant_id: ${ secrets:MY_TENANT_ID }
      abfs_client_id: ${ secrets:MY_CLIENT_ID }
      abfs_client_secret: ${ secrets:MY_CLIENT_SECRET }
```

## Deployment

For authentication choices, retries, sizing and troubleshooting in production, see the [Deployment Guide](./deployment.md).

## Limitations

- **Read-only.** Spice reads files from the container. It never writes, overwrites, or deletes blobs.
- **No `refresh_mode: changes`.** ABFS datasets have no change feed. An accelerated dataset picks up new or changed files only when it refreshes, by listing the path again.
- **Unchanged single files are read again.** An accelerated dataset whose `from` is a single file reads the whole file on every refresh, even when it has not changed. The S3 connector's [`refresh_skip`](../s3/deployment.md) has no ABFS equivalent.
- **`client_timeout` has no effect.** Each Azure request times out after 30 seconds, whatever `client_timeout` is set to. `abfs_max_retries` and `abfs_retry_timeout` still apply, and limit how many times a timed-out request is retried and for how long.
- **Azure environment variables apply to every dataset.** Spice reads `AZURE_*` environment variables, such as `AZURE_STORAGE_ENDPOINT` or `AZURE_STORAGE_ACCOUNT_KEY`, from its own environment and applies them to every ABFS dataset that does not set the matching parameter. A parameter in `params` takes precedence over the environment variable of the same setting, but a different kind of credential in the environment can still replace the one the dataset sets. See [Authentication](./deployment.md#authentication--secrets). Unset Azure variables that are meant for other tools before starting Spice.
- **Unknown `abfs_versioning` values.** A value other than `enabled` or `disabled` logs a warning and falls back to `disabled`.

## Secrets

Spice integrates with multiple secret stores to help manage sensitive data securely. For detailed information on supported secret stores, refer to the [secret stores documentation](../../secret-stores/index.md). Additionally, learn how to use referenced secrets in component parameters by visiting the [using referenced secrets guide](../../secret-stores/index.md#using-secrets).
