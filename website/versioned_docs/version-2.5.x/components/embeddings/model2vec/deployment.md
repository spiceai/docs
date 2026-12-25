---
title: 'Model2Vec Embedding Deployment Guide'
sidebar_label: 'Deployment Guide'
description: 'Operating guide for Model2Vec embeddings in production: the model cache, private models, CPU sizing, observability, and troubleshooting.'
sidebar_position: 10
pagination_prev: null
pagination_next: null
tags:
  - embeddings
  - observability
---

This guide covers running [Model2Vec embedding models](./index.md) in production: where the model files come from, private repositories, CPU sizing, observability, and troubleshooting. For the full parameter list, see [Parameters](./index.md#parameters).

A Model2Vec model is a static embedding model: each token maps to a fixed vector, and a text's embedding is computed from the vectors of its tokens. Inference runs on the CPU inside the Spice process, with no GPU and no call to an external service, so a deployment needs only the model's files and enough CPU for the embedding work.

## Model Files and the Cache

`from: model2vec:<org>/<model>` downloads the model from the Hugging Face Hub when it loads. Spice downloads `tokenizer.json` and `model.safetensors`, and `config.json` when the repository has one, into the standard Hugging Face cache. The cache location, the endpoint, offline mode, and what happens when the Hub cannot be reached are the same as for every other Hugging Face component: see [Hugging Face Hub](../../models/huggingface/index.md#hugging-face-hub).

In production, choose one of these so that a restart does not depend on the Hub:

- **A persistent cache.** Point `HF_HUB_CACHE` (or `HF_HOME`) at a volume that survives restarts. The first start downloads the model, and later starts load it from the cache. See [Cache](../../models/huggingface/index.md#cache).
- **A pre-filled cache with offline mode.** Fill the cache when you build the image, with `hf download <org>/<model>`, and set `HF_HUB_OFFLINE=1` so that Spice never contacts the Hub. See [Offline Use and Outages](../../models/huggingface/index.md#offline-use-and-outages).
- **A local directory.** Copy the model's files into the image and reference the directory as a [local model](./index.md#local-models), such as `from: model2vec:/models/potion-base-8M`. A local path is read from disk and never sent to the Hub.

`model2vec:` cannot pin a revision: it loads the repository's default revision, so the files can change when the repository changes. To keep the same embeddings across deployments, use a pre-filled cache or a local directory. See [Revision Pinning Is Not Supported](./index.md#revision-pinning-is-not-supported).

Embeddings computed by different models, or by different revisions of the same model, are not comparable. When you change the model a dataset column embeds with, refresh the dataset so that every row is embedded again with the new model.

## Authentication and Secrets

A private or gated repository needs a Hugging Face access token, set with `hf_token`. Load it from a [secret store](../../secret-stores/index.md) instead of writing it in the Spicepod:

```yaml
embeddings:
  - from: model2vec:your-organization/private-model
    name: private_embeddings
    params:
      hf_token: ${ secrets:HF_TOKEN }
```

When `hf_token` is not set, Spice reads a token from a secret named `hf_token`, then from the `HF_TOKEN` environment variable, then from the token file that `hf auth login` writes. See [Access Tokens](../../models/huggingface/index.md#access-tokens) for the full order. A public model, such as [`minishlab/potion-base-8M`](https://huggingface.co/minishlab/potion-base-8M), needs no token.

## Loading and Readiness

Each embedding model loads when Spice starts. Once loaded, the log says `Embedding Model <name> ready`. A model that fails to load logs a warning that names it and gives the cause, and `/v1/embeddings` requests to it return `404` with that cause.

Starting with v2.5, a model whose first load fails, for example because the Hub cannot be reached, is retried in the background with backoff and starts serving once a load succeeds, without a restart. A configuration error, such as an invalid parameter, is not retried. In v2.4.x and earlier, a model that fails its first load stays failed until Spice restarts.

## Capacity and Sizing

### CPU

Embedding work runs on a dedicated thread pool. By default the pool has one thread per core of the runtime's CPU budget, which comes from [`runtime.cpu`](../../../reference/spicepod/runtime.md#runtimecpu), the cgroup CPU limit, or the CPUs available to the process. Set `parallelism` to give a model fewer threads, for example to keep embedding work during a dataset refresh from competing with queries:

```yaml
embeddings:
  - from: model2vec:minishlab/potion-base-8M
    name: potion
    params:
      parallelism: 4
```

### Memory and Disk

The model's weights are loaded into memory once per model, so plan for at least the size of `model.safetensors` for each Model2Vec model in the Spicepod, plus the vectors of the rows being embedded. The pre-distilled models are small: `minishlab/potion-base-8M` takes 30 MB in the Hugging Face cache and produces 256-dimension vectors.

The vectors themselves are stored with the dataset's acceleration. Each row's vector takes 4 bytes per dimension, so 1 million rows embedded with a 256-dimension model add about 1 GB to the acceleration before compression.

### Request Limits

A `/v1/embeddings` request may carry at most 2,048 inputs, the same limit as the OpenAI embeddings API. A larger request returns `400`. `embed_custom_batch_size` sets how many inputs are encoded together, and `embed_max_token_length` truncates each input to that many tokens before it is embedded.

## Metrics

Embedding models report the shared embedding [component metrics](../../../features/observability/component_metrics.md):

| Metric                                    | Type      | Description                                                    |
| ----------------------------------------- | --------- | -------------------------------------------------------------- |
| `embeddings_requests`                     | Counter   | Embedding requests, labeled by `model` and `encoding_format`.  |
| `embeddings_failures`                     | Counter   | Embedding requests that failed, with the same labels.          |
| `embeddings_internal_request_duration_ms` | Histogram | Time to compute the embeddings of a request.                   |
| `embeddings_active_count`                 | Gauge     | Loaded embedding models, labeled by `embeddings` and `source`. |

`embeddings_active_count` reports a loaded Model2Vec model with `source="model2vec"`.

These metrics count `/v1/embeddings` requests and the embedding of search text by [vector search](../../../features/search/vector-search.md). They do not count the embeddings Model2Vec computes while a dataset loads or refreshes, or for the SQL `embed()` function. See [Limitations](./index.md#limitations).

## Task History

`/v1/embeddings` requests and the embedding of search text are recorded in [task history](../../../reference/task_history.md) as `text_embed` tasks, with the input (truncated), the model, the encoding format, and the number of vectors returned. The `text_embed` task of a search is a child of the search's query, so its `parent_span_id` links it to that query.

As with metrics, the embeddings Model2Vec computes while a dataset loads or refreshes, and for the SQL `embed()` function, have no `text_embed` task. The dataset's `acceleration_refresh` task and the query's `sql_query` task record that work instead.

## Troubleshooting

| Symptom                                                                                     | Likely cause                                                                                                                         | Resolution                                                                                                                                          |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `status code 401` for `.../resolve/main/tokenizer.json` when the model loads                | The repository does not exist, is private, or is gated. The Hub answers a repository it does not find with `401`.                    | Check the repository name in `from`. For a private or gated repository, set `hf_token` and accept the repository's access conditions on the Hub.   |
| `The specified local model path '<path>' does not exist`                                    | A local path in `from` that is not on disk.                                                                                          | Check the path, and that the volume holding it is mounted in the container.                                                                          |
| `pins revision '<revision>', but source 'model2vec' cannot load a pinned revision`          | `from` has a `:<revision>` suffix.                                                                                                   | Remove the suffix, or download that revision and reference it as a [local model](./index.md#local-models).                                          |
| `Model2Vec models only support strings or vectors of strings` from `/v1/embeddings`         | The request's `input` is an array of token IDs.                                                                                      | Send the text as a string, or as an array of strings.                                                                                               |
| `/v1/embeddings` returns `404` with `failed to load, so it cannot serve requests`           | The model did not load. The message gives the cause.                                                                                 | Fix the cause in the message. From v2.5, the model loads once a retry succeeds; in v2.4.x, restart Spice.                                           |
| A dataset refresh that embeds a column is slow, and queries slow down while it runs         | Embedding uses every core of the CPU budget by default.                                                                              | Set `parallelism` on the model to a lower number, or schedule refreshes for a quieter time.                                                         |
| The first start takes longer than later ones                                                | The model is downloaded on the first start.                                                                                          | Keep the cache on a persistent volume, or fill it when you build the image. See [Model Files and the Cache](#model-files-and-the-cache).            |
