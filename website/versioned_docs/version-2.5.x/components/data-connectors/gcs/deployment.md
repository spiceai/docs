---
title: 'GCS Data Connector Deployment Guide'
sidebar_label: 'Deployment Guide'
description: 'Operating guide for the GCS data connector in production: authentication, retries and timeouts, sizing, observability, and known limitations.'
sidebar_position: 10
pagination_prev: null
pagination_next: null
tags:
  - data-connectors
  - blob-storage
  - observability
---

Production operating guide for the [GCS data connector](./index.md) covering authentication, retries and timeouts, sizing, observability, and known limitations. For the full parameter list, see [`params`](./index.md#params).

## Authentication & Secrets

Set at most one authentication method per dataset. A dataset whose `params` hold two of them does not load.

| Method | Parameters | Use it when |
| ------ | ---------- | ----------- |
| Attached service account | none | Spice runs on Compute Engine or GKE. On GKE, bind the pod's Kubernetes service account to a Google service account with [Workload Identity](https://cloud.google.com/kubernetes-engine/docs/how-to/workload-identity). |
| Service account key file | `gcs_service_account_path` | Spice runs outside Google Cloud and the key is mounted as a file. |
| Service account key | `gcs_service_account_key` | Spice runs outside Google Cloud and the key comes from a secret store. |
| Application Default Credentials | `gcs_application_default_credentials: true` | Development, after `gcloud auth application-default login`. |
| None | `gcs_skip_signature: true` | The bucket is public. |

The service account needs the `Storage Object Viewer` role (`roles/storage.objectViewer`) on the bucket, which includes listing its objects.

Keep keys in a [secret store](../../secret-stores/index.md):

```yaml
datasets:
  - from: gs://sales/orders/
    name: orders
    params:
      file_format: parquet
      gcs_service_account_key: ${secrets:GCS_SERVICE_ACCOUNT_JSON}
```

## Resilience Controls

### Retries

Spice retries a request that fails to connect, times out, or gets a 429 or 5xx answer, with exponential backoff:

| Parameter | Default | Description |
| --------- | ------- | ----------- |
| `gcs_max_retries` | `3` | Retries for each request. |
| `gcs_retry_timeout` | `3m` | Once this much time has passed since the first attempt, a failed request is not retried again. |
| `gcs_backoff_initial_duration` | `100ms` | Wait before the first retry. |
| `gcs_backoff_max_duration` | `15s` | Longest wait between retries. |
| `gcs_backoff_base` | `2` | Factor by which the wait grows. |

The waits between the default three retries add up to about a second at most, so a longer outage fails the query. Raise `gcs_max_retries` for a bucket that throttles requests:

```yaml
params:
  gcs_max_retries: 10
  gcs_retry_timeout: 2m
```

`Retry-After` headers are not read.

### Timeouts

By default, opening a connection times out after 5 seconds, and a request after 30 seconds. `client_timeout` replaces the 30 seconds. It covers the whole request, the download included, so raise it when large objects are read over a slow network.

### Datasets That Fail to Load

Spice keeps trying to load a dataset whose bucket cannot be listed, for example because the credentials are refused, the bucket does not exist, or the endpoint does not answer.

## Capacity & Sizing

- **Listing.** Every query on a dataset that is not accelerated lists the objects under `from` again. Keep few, large objects under it, or point `from` at a narrower folder.
- **Partitioning.** Set `hive_partitioning_enabled: true` for a `key=value/` folder layout, so a filter on a partition column skips whole folders.
- **File format.** Parquet lets a query read only the columns and row groups it needs. CSV and JSON files are read whole.
- **Acceleration.** Use [data acceleration](../../../features/data-acceleration/index.md) for repeated queries. A refresh lists the path again and reads every object under it.
- **Region.** Run Spice in the bucket's region to avoid data transfer charges and latency.

## Metrics

The connector registers no metrics of its own. Monitor:

- The bucket in Cloud Monitoring: `storage.googleapis.com/api/request_count` by response code.
- Spice's query metrics, and refresh metrics for accelerated datasets. See [Component Metrics](../../../features/observability/component_metrics.md).
- Dataset status, with `GET /v1/datasets?status=true`.

## Known Limitations

- **An object overwritten during a read can mix old and new rows.** No error is returned, and an accelerated dataset keeps the mixed rows until a refresh with `refresh_mode: full` replaces them. An `append` refresh does not. This was reproduced with Parquet. Write changed data under a new object name.
- **A service account in the environment can keep a dataset from loading.** With `GOOGLE_SERVICE_ACCOUNT` or `SERVICE_ACCOUNT` set for Spice, a dataset that sets `gcs_service_account_key` fails with `One of service account path or service account key may be provided`. The same happens with `GOOGLE_SERVICE_ACCOUNT_KEY` and `gcs_service_account_path`. Remove the variable from the environment.
- **Workload Identity Federation files are not read.** A credentials file of type `external_account` fails with ``unknown variant `external_account` ``. Outside Google Cloud, use a service account key.

The connector's page lists its other [limitations](./index.md#limitations).

## Troubleshooting

| Symptom | Likely cause | Resolution |
| ------- | ------------ | ---------- |
| `401 Unauthorized` | The key was deleted or disabled. | Create a key and update the secret. |
| `403 Forbidden` | The service account has no access to the bucket. | Grant `roles/storage.objectViewer` on the bucket. |
| `404 Not Found` | The bucket in `from` does not exist. | Check the bucket's name. |
| `error sending request` | The request timed out, or the host does not resolve or answer. | Check DNS and the network, and raise `client_timeout` for slow downloads. |
| `Multiple authentication methods were provided` | `params` sets two authentication methods. | Keep one. |
