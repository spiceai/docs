---
title: 'Hugging Face Data Connector Deployment Guide'
sidebar_label: 'Deployment Guide'
description: 'Operating guide for the Hugging Face data connector in production: tokens, pinning, retries and rate limits, sizing, observability, and known limitations.'
sidebar_position: 10
pagination_prev: null
pagination_next: null
tags:
  - data-connectors
  - huggingface
  - observability
---

Production operating guide for the [Hugging Face data connector](./index.md) covering tokens, pinning, retries and rate limits, sizing, observability, and known limitations. For the full parameter list, see [Parameters](./index.md#parameters).

## Authentication and Secrets

A public dataset needs no token. A private or gated dataset needs a [User Access Token](https://huggingface.co/settings/tokens):

- Create a fine-grained token with read access to only the datasets Spice reads, on an account that belongs to the deployment rather than to a person.
- For a gated dataset, accept its access conditions on the dataset's page with that account.
- Keep the token in a [secret store](../../secret-stores/index.md):

```yaml
datasets:
  - from: hf://datasets/my-org/my-private-dataset/data/
    name: private_data
    params:
      hf_token: ${secrets:HF_TOKEN}
```

Without `hf_token`, Spice also looks for a token in its environment and in the file `hf auth login` saves, in the order [Private and gated datasets](./index.md#private-and-gated-datasets) lists. The token is sent only to the Hub endpoint, never to the CDN that serves the files.

When the Hub refuses a dataset at startup, because the token is rejected or the dataset is gated, the dataset stays in `Error`, and Spice does not try it again. Replace the token or get access, then restart Spice.

## Pin the Revision

A dataset on a branch, including the default `main`, changes when its owner pushes a commit. In production, name a commit after `@`, so every query and refresh reads the same files:

```yaml
datasets:
  - from: hf://datasets/stanfordnlp/imdb@e6281661ce1c48d982bc483cf8a173c1bbeb5d31/plain_text/
    name: imdb
```

To move to a newer version, change the commit in the Spicepod and restart Spice. An acceleration that keeps its data on disk (`mode: file`) also needs a refresh: by default, Spice serves the rows it saved from the old commit. Set `refresh_on_startup: always`, so each start loads the pinned commit:

```yaml
datasets:
  - from: hf://datasets/stanfordnlp/imdb@e6281661ce1c48d982bc483cf8a173c1bbeb5d31/plain_text/
    name: imdb
    acceleration:
      enabled: true
      mode: file
      refresh_on_startup: always
```

Until that refresh succeeds, for example while the Hub does not answer, queries return the old commit's rows, even though `/v1/ready` answers 200. Before you send traffic to the new version, check that a query returns rows of the new commit.

[Consistency](./index.md#consistency) describes what happens on a branch that moves.

## Resilience Controls

### Retries and Timeouts

Spice sends each request up to five times when the connection fails or the Hub answers with a server error. The wait starts at 250 ms and doubles each time, so a request the Hub keeps refusing right away fails after about four seconds. Opening a connection times out after 10 seconds, and a response that sends no data after 60 seconds. A download that breaks off continues from the last byte received. None of these limits can be configured.

### Rate Limits

The Hub [limits requests](https://huggingface.co/docs/hub/rate-limits) per account, or per IP address without a token. On HTTP 429, Spice waits as long as the Hub asks, up to 30 seconds, and tries again within the same five attempts. When the Hub asks for a longer wait, the query fails at once and the error gives the time left.

To stay under the limit, set a token, which raises the limit, and [accelerate](../../data-accelerators/index.md) datasets that are queried often. The number of concurrent requests cannot be limited.

### Hub Outages

| Dataset | While the Hub does not answer |
| ------- | ----------------------------- |
| Accelerated and loaded | Queries keep answering from the accelerated copy. |
| Not accelerated | Queries fail with the Hub's status. They answer again once the Hub does. |
| Not loaded yet | Spice keeps trying, and the dataset loads once the Hub answers, without a restart. A CSV or TSV dataset has [one exception](#known-limitations). |

## Capacity and Sizing

- **Refreshes read every file again**, even when the dataset's commit has not changed. For a pinned commit, leave out `refresh_check_interval`: the data cannot change.
- **File format.** Parquet lets a query read only the columns and row groups it needs. CSV and JSON files are read whole. `@~parquet` reads the Hub's Parquet conversion of a public dataset.
- **File selection.** Point `from` at the folder, split, or file the queries need, not at the whole repository.
- **CSV and TSV.** Spice reads the header of every selected file when the dataset loads, and again for each new commit.

## Network

Allow outbound HTTPS to `huggingface.co` and to the CDN hosts the Hub redirects downloads to. Where Spice has no route to the Hub, set `hf_endpoint` to a mirror you trust: a token set in the dataset's `params` is sent to it. [Parameters](./index.md#parameters) describes which redirects Spice refuses.

## Metrics

The connector registers no metrics of its own. Monitor:

- Refresh metrics for accelerated datasets, and Spice's query metrics. See [Component Metrics](../../../features/observability/component_metrics.md).
- Dataset status, with `GET /v1/datasets?status=true`.

## Known Limitations

- **A glob can read the wrong files.** See the warning under [Location](./index.md#location).
- **An outage can stop a CSV or TSV dataset for good.** When the Hub stops answering while Spice checks the files' headers at startup, the dataset reports `Failed to read the header of` as an invalid configuration, and Spice does not try it again. Restart Spice once the Hub answers.
- A file whose name holds a `%` followed by two hexadecimal digits, such as `part%41.parquet`, cannot be named in `from`. Read its folder instead.

The connector's page lists its other [limitations](./index.md#limitations).

## Troubleshooting

| Symptom | Likely cause | Resolution |
| ------- | ------------ | ---------- |
| `rejected ... (HTTP 401)` or `(HTTP 403)` | The token is wrong, has expired, or cannot read the dataset. | Replace the token and restart Spice. |
| `Failed to read the header of` | The Hub did not answer while Spice checked a CSV or TSV file, or the file has no readable header. | If the error gives an HTTP status or a connection failure, restart Spice once the Hub answers. Otherwise, correct the file. |
| `is gated` | The account has not accepted the dataset's access conditions, or its request is under review. | Accept the conditions on the dataset's page with the token's account, wait for the authors' approval where the dataset asks for it, then restart Spice. |
| `was not found` | The owner or name is wrong. Without a token, a private dataset gives this error too. | Check `from`, and set `hf_token` for a private dataset. |
| `kept rate-limiting requests` | The Hub's request limit is used up. | Set a token, and accelerate the dataset. |
| `holds files of more than one format` | The folder mixes data formats. | Narrow `from`, or set `file_format`. |
| `No data files are yet available` | A glob selects no file, or matches a folder whose name holds `=`. | Check the glob against the warning under [Location](./index.md#location). |
