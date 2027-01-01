---
title: 'SharePoint Data Connector Deployment Guide'
sidebar_label: 'Deployment Guide'
description: 'Operating guide for the SharePoint data connector in production: authentication, acceleration, throttling, outages, sizing, observability, and known limitations.'
sidebar_position: 10
pagination_prev: null
pagination_next: null
tags:
  - data-connectors
  - sharepoint
  - observability
---

Production operating guide for the [SharePoint data connector](./index.md) covering authentication, acceleration, throttling, outages, sizing, observability, and known limitations. For the full parameter list, see [Parameters](./index.md#parameters).

## Choose a Syntax

The two `from:` styles behave differently in production:

|                                 | `sharepoint:` (metadata listing)      | `sharepoint://` (object store)                     |
| ------------------------------- | ------------------------------------- | -------------------------------------------------- |
| One row is                      | A file or folder                      | A record inside a file                             |
| Subfolders                      | Not read; each is one row             | Read                                               |
| Acceleration                    | Supported                             | [Does not load](#known-limitations)                |
| File formats                    | Any, as text in `content`             | [Parquet and JSON only](#known-limitations)        |
| Datasets with different accounts | Each uses its own                    | [One per drive form](#one-account-per-drive-form)  |

## Authentication & Secrets

- Use the client credentials flow (`sharepoint_client_secret`). Spice requests a token when it needs one, and requests a new one after it expires.
- `sharepoint_bearer_token` is a fixed token. Spice cannot renew it, so when it expires, usually after about an hour, every query and refresh fails with `InvalidAuthenticationToken` until Spice restarts with a new one. Use it for development.
- `sharepoint_client_id` must be a GUID. With any other value, requests fail with `Error building or processing request prior to being sent` before anything is sent.
- When Microsoft Entra ID refuses the client secret, Spice keeps trying to load a dataset that needs a request at startup: seven times in the first 20 seconds of a test. Client secrets expire, so replace them before they do, and restart Spice.
- A token that Microsoft revokes before it expires is used until its expiry time. Restart Spice to get a new one sooner.
- Keep credentials in a [secret store](../../secret-stores/index.md).
- Grant only the [permissions](./index.md#required-microsoft-graph-permissions) that the workload needs. `Sites.Read.All` and `Files.Read.All` cover every site in the tenant when they are granted as application permissions.

### One Account Per Drive Form

All `sharepoint://` datasets that share a drive form (`me`, `drives`, `sites`, `users`, or `groups`) must use the same credentials and the same `sharepoint_conflict_behavior` and `sharepoint_max_put_bytes`. Spice usually refuses the second configuration with `already registered under`. When both datasets load at the same moment, it can accept both, and one of them then reads files **with the other's account**. If that account sees different files at the same path, as with `sharepoint://me/`, the query returns the wrong files' rows, without an error.

Use the `sharepoint:` syntax for datasets with different accounts, or run a separate Spice instance for each account.

## Acceleration

Accelerate `sharepoint:` datasets in production. A query on an accelerated dataset does not contact Microsoft Graph, so it keeps answering during an outage or while requests are throttled:

```yaml
datasets:
  - from: sharepoint:drive:Documents/path:/reports
    name: reports
    params:
      sharepoint_client_id: ${secrets:SPICE_SHAREPOINT_CLIENT_ID}
      sharepoint_tenant_id: ${secrets:SPICE_SHAREPOINT_TENANT_ID}
      sharepoint_client_secret: ${secrets:SPICE_SHAREPOINT_CLIENT_SECRET}
    acceleration:
      enabled: true
      engine: cayenne
      refresh_check_interval: 30m
```

Each refresh downloads every file in the folder again, one after another, also when nothing has changed. This includes `refresh_mode: append` with `time_column: last_modified_at`: only the new and changed files are stored, but all of them are downloaded. Choose `refresh_check_interval` with that in mind.

An `append` refresh adds a second row for a file that has changed, unless the acceleration sets `primary_key: id` with `on_conflict: { id: upsert }`, which replaces the row. It also keeps the rows of files that were deleted in SharePoint. A `full` refresh, the default, does neither.

## Throttling & Outages

Microsoft Graph [limits requests](https://learn.microsoft.com/en-us/graph/throttling) and answers `429` with the time to wait. The connector does not retry a request and does not read `Retry-After`, and it has no setting that limits its request rate. What happens then:

| Situation | Not accelerated | Accelerated |
| --------- | --------------- | ----------- |
| The listing is refused (`429`, `503`) | The query fails with Microsoft Graph's code, such as `TooManyRequests`. | The dataset keeps its rows, its status becomes `Error`, and a later refresh tries again. |
| A download is refused, `sharepoint:` | The query fails with `Failed to download SharePoint file`, the file's name, the HTTP status, and Microsoft Graph's message. | The refresh fails in the same way: the dataset keeps its rows, and a later refresh tries again. |
| The connection to Microsoft Graph fails | The query fails with `could not connect to Microsoft Graph` and the cause. | The dataset keeps its rows, and a later refresh tries again. |
| Microsoft Graph answers `503` when Spice starts | The dataset loads once Microsoft Graph works again. | The same. `/v1/ready` returns `503` until the first load succeeds. |
| The server accepts the request and never answers | The query waits without a time limit. Other queries and `/health` are not affected. | Queries keep answering, but the refresh waits, and no later refresh starts until the connection closes. |

v2.5.0-rc.1 and earlier store Microsoft Graph's error message as the file's content when a download is refused, and the refresh succeeds. To find such rows in a dataset that an earlier version stored:

```sql
SELECT name FROM reports WHERE regexp_like(content, '^\s*\{\s*"error"\s*:');
```

With `refresh_mode: full`, the next refresh whose downloads succeed replaces them. With `refresh_mode: append`, they stay, because the refresh skips files with an unchanged `last_modified_at`. Run a full refresh once to replace them:

```shell
spice refresh reports --refresh-mode full
```

## Capacity & Sizing

- **Select only the columns the query needs.** A query on a `sharepoint:` dataset that does not read `content` sends one request for each page of the listing and downloads nothing. A query that does downloads every file in the folder, also with a filter such as `WHERE name = 'a.md'`: filters are applied after the download. `LIMIT` without a filter or `ORDER BY` reduces the downloads.
- **Memory.** Files are downloaded one at a time, but the content of all files on one listing page is held in memory together. Microsoft Graph returns [200 items per page](https://learn.microsoft.com/en-us/graph/api/driveitem-list-children) by default. In a test with 400 files of 1 MB, a query on `content` raised the memory of Spice from 0.2 GB to 1.2 GB.
- **Time.** The same test took 21 seconds with 20 ms added to each download. Plan for the number of files multiplied by the time of one download.
- **Folders.** Point a dataset at the folder it needs, not at the root of a drive. A `sharepoint://` dataset lists every subfolder on each query, with at least one request for each.

## Network

Allow outbound HTTPS to `graph.microsoft.com`, to `login.microsoftonline.com`, and to the tenant's SharePoint hosts, such as `contoso.sharepoint.com` and `contoso-my.sharepoint.com`, to which Microsoft Graph redirects downloads. The connector uses the proxy in `HTTPS_PROXY`.

## Metrics

The connector registers no metrics of its own. Monitor:

- Refresh metrics for accelerated datasets, and Spice's query metrics. See [Component Metrics](../../../features/observability/component_metrics.md).
- The time since the last refresh, to detect one that waits on a server that does not answer.
- Dataset status, with `GET /v1/datasets?status=true`.

## Known Limitations

- **CSV files cannot be read with `sharepoint://`.** Every query fails with `changed during scan; retry`, although the file did not change. Parquet and JSON files are not affected. To read a CSV file until this is fixed, convert it to one of those formats.
- **An accelerated `sharepoint://` dataset never loads.** Each refresh fails with `No object store available for`. An accelerated view over a `sharepoint://` dataset fails in the same way. Query the dataset without acceleration.
- **Text and document files cannot be read with `sharepoint://`**, and `has_metadata_table: true` keeps any `sharepoint://` dataset from loading. Both fail with `Invalid file extension`. The `sharepoint:` syntax supports both.
- **Two accounts on one drive form** can be mixed up. See [One Account Per Drive Form](#one-account-per-drive-form).

The connector's page describes this and its other [limitations](./index.md#readwrite-examples-sharepoint).

## Troubleshooting

| Symptom | Likely cause | Resolution |
| ------- | ------------ | ---------- |
| `InvalidAuthenticationToken` | `sharepoint_bearer_token` has expired. | Restart Spice with a new token, or use client credentials. |
| `Invalid client secret provided` | The client secret is wrong or has expired. | Create a new secret, and restart Spice. |
| `Error building or processing request prior to being sent` | `sharepoint_client_id` is not a GUID. | Copy the *Application (client) ID* from the app registration. |
| `accessDenied` | A permission is missing, or an administrator has not consented to it. | See [Required Microsoft Graph permissions](./index.md#required-microsoft-graph-permissions). |
| `TooManyRequests` | Microsoft Graph is throttling the application. | Accelerate `sharepoint:` datasets, and refresh less often. |
| `changed during scan; retry` on every query | A CSV file read with `sharepoint://`. | See [Known Limitations](#known-limitations). |
| `Invalid file extension` | A text or document file, or `has_metadata_table: true`, with `sharepoint://`. | Use the `sharepoint:` syntax. |
| `No object store available for` | Acceleration of a `sharepoint://` dataset. | See [Known Limitations](#known-limitations). |
| `already registered under 'sharepoint://…'` | Two `sharepoint://` datasets on one drive form have different settings. | See [One Account Per Drive Form](#one-account-per-drive-form). |
| `Failed to download SharePoint file` | Microsoft Graph refused a download. The message holds its reason. | For `403`, grant the application access to the file. For `429`, refresh less often. |
| `could not connect to Microsoft Graph` | A firewall, a proxy or an outage. | See [Network](#network). |
| `content` holds `{"error": …}` | v2.5.0-rc.1 or earlier stored a refused download. | See [Throttling & Outages](#throttling--outages). |
