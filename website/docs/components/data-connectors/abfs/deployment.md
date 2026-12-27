---
title: 'Azure BlobFS Data Connector Deployment Guide'
sidebar_label: 'Deployment Guide'
description: 'Operating guide for the Azure BlobFS data connector in production: authentication, retries and timeouts, sizing, observability, and known limitations.'
sidebar_position: 10
pagination_prev: null
pagination_next: null
tags:
  - data-connectors
  - azure
  - observability
---

Production operating guide for the [Azure BlobFS data connector](./index.md) covering authentication, retries and timeouts, sizing, observability, and known limitations. For the full parameter list, see [`params`](./index.md#params).

## Authentication & Secrets

Set at most one authentication method per dataset. A dataset whose `params` hold two of them does not load.

| Method | Parameters | Use it when |
| ------ | ---------- | ----------- |
| Managed identity | none | Spice runs on an Azure VM or another host with a managed identity. |
| Workload identity | none | Spice runs on AKS. The AKS webhook sets `AZURE_CLIENT_ID`, `AZURE_TENANT_ID` and `AZURE_FEDERATED_TOKEN_FILE`, which Spice reads. |
| Service principal | `abfs_client_id`, `abfs_client_secret`, `abfs_tenant_id` | Spice runs outside Azure. |
| SAS | `abfs_sas_string` | Access is limited to one container or to a period. The SAS needs the read and list permissions. |
| Account key | `abfs_access_key` | Development. The key grants full access to the storage account. |
| None | `abfs_skip_signature: true` | The container allows public access. |

An identity or service principal needs the `Storage Blob Data Reader` role, on the container where possible or else on the storage account. A management role such as `Reader` does not give access to blobs.

Keep keys, secrets and SAS strings in a [secret store](../../secret-stores/index.md):

```yaml
datasets:
  - from: abfs://sales/orders/
    name: orders
    params:
      file_format: parquet
      abfs_account: contosodata
      abfs_tenant_id: ${secrets:AZURE_TENANT}
      abfs_client_id: ${secrets:AZURE_CLIENT}
      abfs_client_secret: ${secrets:AZURE_SECRET}
```

:::warning

Spice also reads `AZURE_*` environment variables for every ABFS dataset, and a credential found there can be used instead of the one the dataset sets. For example, with `AZURE_STORAGE_ACCOUNT_KEY` in the environment, a dataset that sets `abfs_sas_string` signs its requests with the account key, which has full access. No warning is logged. Remove Azure credentials that Spice should not use from its environment.

:::

## Resilience Controls

### Retries

Spice retries a request that fails to connect, times out, or gets a 429 or 5xx answer, with exponential backoff:

| Parameter | Default | Description |
| --------- | ------- | ----------- |
| `abfs_max_retries` | `3` | Retries for each request. |
| `abfs_retry_timeout` | `3m` | Once this much time has passed since the first attempt, a failed request is not retried again. A wait that has already begun still ends in one more attempt. |
| `abfs_backoff_initial_duration` | `100ms` | Wait before the first retry. |
| `abfs_backoff_max_duration` | `15s` | Longest wait between retries. |
| `abfs_backoff_base` | `2` | Factor by which the wait grows. |

The waits between the default three retries add up to less than a second. When Azure answers with an error right away, a request therefore fails within a second or so. When it does not answer at all, each of the four attempts can take the full 30-second timeout, so a request can take about two minutes to fail. Allow for this in startup probes and query deadlines.

For a storage account that throttles requests, raise `abfs_max_retries`:

```yaml
params:
  abfs_max_retries: 10
  abfs_retry_timeout: 2m
```

`Retry-After` headers are not read.

### Timeouts

By default, opening a connection times out after 5 seconds, and a request after 30 seconds.

### Datasets That Fail to Load

Spice keeps trying to load a dataset whose container cannot be listed, for example because the credentials are refused, the container does not exist, or the endpoint does not answer. The dataset loads once the cause is fixed, without a restart. [Known Limitations](#known-limitations) has one exception.

## Capacity & Sizing

- **Listing.** Every query on a dataset that is not accelerated lists the files under `from` again. Keep few, large files under it, or point `from` at a narrower folder.
- **Partitioning.** Set `hive_partitioning_enabled: true` for a `key=value/` folder layout, so a filter on a partition column skips whole folders.
- **File format.** Parquet lets a query read only the columns and row groups it needs. CSV and JSON files are read whole.
- **Acceleration.** Use [data acceleration](../../../features/data-acceleration/index.md) for repeated queries. A refresh lists the path again, and an accelerated single file is read whole on every refresh.
- **Region.** Run Spice in the storage account's region to avoid data transfer charges and latency.

## Metrics

The connector registers no metrics of its own. Monitor:

- The storage account in Azure Monitor: `Transactions` by response type, `SuccessServerLatency`, and `Availability`.
- Spice's query metrics, and refresh metrics for accelerated datasets. See [Component Metrics](../../../features/observability/component_metrics.md).
- Dataset status, with `GET /v1/datasets?status=true`.

## Known Limitations

- **Two datasets can return each other's rows.** Datasets that read the same container name in two storage accounts share one connection, and a query that joins them, or two queries at the same time, can read both from the same account. After a query that filters one of them by `_location`, the other returns its rows until Spice restarts. No error is returned. Load such datasets in separate Spice instances. See [spiceai/spiceai#18441](https://github.com/spiceai/spiceai/issues/18441).
- **Two containers of one account need the short `from`.** Two datasets written as `abfs://<container>@<account>.dfs.core.windows.net/`, for different containers of one account, can both read the first container. Write `abfs://<container>/<path>` with `abfs_account` instead.
- **A failure while the schema is read can be permanent.** When Azure answers with an error, such as `503 Server Busy`, or drops the connection while Spice reads a file's schema at startup, a dataset that sets `abfs_sas_string`, `abfs_client_id`, `abfs_msi_endpoint` or `abfs_use_cli` reports an authentication failure and does not load until Spice restarts. The credentials may be valid. Raise `abfs_max_retries` to make this less likely, and check the status code in the error before you replace the credentials.
- **`client_timeout` has no effect.** Each request times out after 30 seconds, whatever its value.

The connector's page lists its other [limitations](./index.md#limitations).

## Troubleshooting

| Symptom | Likely cause | Resolution |
| ------- | ------------ | ---------- |
| `403 Forbidden` with `AuthenticationFailed` | The key or SAS is wrong or has expired, or the clock of the host is off. | Check the value and its expiry, and the system clock. |
| `403 Forbidden` with `AuthorizationPermissionMismatch` | The identity has no data role. | Assign `Storage Blob Data Reader`. A new role assignment can take minutes to apply. |
| `403 Forbidden` with `AuthorizationFailure` | The storage account's firewall blocks the network Spice runs in. | Allow the network, or use a private endpoint. |
| `404 Not Found` with `ContainerNotFound` | The container in `from` does not exist in the account. | Check the container and `abfs_account`. |
| `error sending request` | The host does not resolve or does not answer. | Check `abfs_account`, `abfs_endpoint`, DNS and the network. |
| `The 'abfs_account' parameter is required` | `abfs_account` is not set. It is required even when `from` names the account. | Set `abfs_account`. |
