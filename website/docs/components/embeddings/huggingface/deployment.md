---
title: 'Hugging Face Embedding Deployment Guide'
sidebar_label: 'Deployment Guide'
description: 'Operating guide for Hugging Face embeddings in production: tokens, download cache, pooling, device selection, and observability.'
sidebar_position: 10
pagination_prev: null
pagination_next: null
tags:
  - embeddings
  - huggingface
  - observability
---

Production operating guide for Hugging Face embeddings — loading an embedding model from the Hub and running local inference via the Text Embeddings Inference (TEI) pipeline.

## Authentication & Secrets

| Parameter   | Description                                                                              |
| ----------- | ---------------------------------------------------------------------------------------- |
| `hf_token`  | Hugging Face access token. Required for private or gated repos.                           |

Tokens must be sourced from a [secret store](../../secret-stores/) in production. For public models (e.g., `sentence-transformers/all-MiniLM-L6-v2`), the token is optional; for gated models, the token is required.

### Cache Directory

The cache location honors the `HF_HUB_CACHE` environment variable. In containers, set `HF_HUB_CACHE` to a persistent volume to avoid re-downloading on every restart.

## Resilience Controls

### Download & Cache

Model weights are downloaded on first use into the HF Hub cache and reused on subsequent starts. Download retries follow the shared HTTP client's retry policy on transient failures.

### Revision Pinning

Append `:<revision>` to the repository id in `from:` to pin a branch, tag, or commit SHA — the same convention the `huggingface:` model source uses. The revision cannot contain a `/`, so a reference such as `refs/pr/21` is not supported; use its commit SHA. The revision is split off the repository id and passed to the loader, so the pinned revision is what gets downloaded:

```yaml
embeddings:
  - from: huggingface:huggingface.co/sentence-transformers/all-MiniLM-L6-v2:1110a243fdf4706b3f48f1d95db1a4f5529b4d41
    name: pinned_minilm
```

With no `:<revision>` suffix, the repository's default revision (`main`) is used. A trailing `:` with nothing after it is treated as no revision rather than as part of the repository name.

### TEI Queue Configuration

The TEI pipeline has fixed queue parameters in the current release:

- `max_concurrent_requests`: **512**
- `max_batch_tokens`: **16384**

These are not currently exposed as user-tunable parameters. An input cannot be longer than one batch, so the longest input is 16,384 tokens, even when the model or `max_seq_length` allows more.

### Long Inputs

An input longer than the model's maximum sequence length fails by default:

```text
Failed to create embedding: Input validation error: `inputs` must have less than 512 tokens. Given: 2002
```

Set `truncate` in the model's `params` to embed part of the input instead. `END` discards the end of the input, and `START` discards the start. `max_seq_length` sets a different limit; on its own it does not truncate.

A very long input is cut before it is tokenized, at 250 characters per token of the limit, or 64,000 characters for a limit of 256 tokens. The cut is on the side being discarded. If it leaves only blank text, the request is rejected. In v2.5 and earlier, it always discarded the end, so with `START` a longer input lost the end that it should keep.

```yaml
embeddings:
  - from: huggingface:huggingface.co/sentence-transformers/all-MiniLM-L6-v2
    name: all_minilm_l6_v2
    params:
      truncate: END
```

To embed all of a long text, [chunk the column](../index.md#chunking) instead.

### Token IDs

The `input` of a `/v1/embeddings` request can be token IDs instead of text. They must be IDs from this model's own tokenizer, not from another tokenizer such as OpenAI's `cl100k_base`. They are embedded as given, so include the special tokens that the model adds to text, such as `[CLS]` and `[SEP]` for a BERT model; without them, the vector differs from the text's. A request with an ID outside the model's vocabulary, or with IDs that do not read back as the same tokens, such as a word fragment on its own, is rejected. So is a request whose token IDs stand for more than 250 bytes of text per token of the limit. Send the text instead.

## Pooling

| Value         | Description                                                          |
| ------------- | -------------------------------------------------------------------- |
| `cls`         | Use the `[CLS]` token's embedding.                                   |
| `mean`        | Mean-pool across tokens.                                              |

When `pooling` is unset, the loader reads the pooling the model repository selects in its Sentence Transformers [`1_Pooling/config.json`](https://sbert.net/docs/package_reference/sentence_transformer/models.html), as [Text Embeddings Inference](https://huggingface.co/docs/text-embeddings-inference/en/cli_arguments) does: `cls` when `pooling_mode_cls_token` is `true`, otherwise `mean` when `pooling_mode_mean_tokens` is `true`, otherwise last-token pooling when `pooling_mode_lasttoken` is `true`. When the repository has no such file, or the file selects none of these, the loader defaults to `mean` and logs a warning. A `pooling` value that is set always takes precedence over the file.

Last-token pooling can be selected only by that file. `pooling: last_token` is not a valid value, and the model fails to load with `must be one of: cls, mean, splade`.

`pooling: splade` passes validation, but the model does not load: its startup check fails with `` `normalize` is not available for SPLADE models ``.

In v2.4.5 and earlier, the loader ignored `1_Pooling/config.json` and used `mean` whenever `pooling` was unset, so a model trained with `cls` or last-token pooling produced different embeddings. Set `pooling` explicitly to keep the same embeddings across Spice versions.

## Capacity & Sizing

### Required Files

The repository must contain:

- Model weights: `model.safetensors`, sharded safetensors with `model.safetensors.index.json`, or `pytorch_model.bin`. GGUF and GGML embedding models are not supported.
- `config.json`
- `tokenizer.json`

If any are missing, load fails with a descriptive error.

### Device Selection

Device selection follows the local-model pattern: CUDA → Metal → CPU (see the [Hugging Face Model Deployment Guide](../../models/huggingface/deployment#device-selection) for details).

### Memory Footprint

Embedding models are typically smaller than LLMs (tens to hundreds of MB). A 384-dim MiniLM consumes ~100 MB on disk and ~200 MB in RAM. Plan for the base model + ~30% for batch buffers.

### Throughput

Batched embedding is the dominant throughput driver. With default TEI settings (`max_batch_tokens=16384`), a MiniLM-class model on CPU can process hundreds of inputs per second; on a modern GPU, thousands per second.

## Metrics

Shared embedding metrics (see the [OpenAI Embedding Deployment Guide](../openai/deployment#metrics)):

- `embeddings_requests`
- `embeddings_failures`
- `embeddings_internal_request_duration_ms`
- `embeddings_load_errors`, `embeddings_active_count`, `embeddings_load_state`

See [Component Metrics](../../../features/observability/component_metrics) for enabling and exporting metrics.

## Task History

Embedding requests emit `text_embed` spans in [task history](../../../reference/task_history) with input (truncated), labels, `outputs_produced`, and errors.

## Known Limitations

- **TEI queue limits hardcoded**: `max_concurrent_requests` (512) and `max_batch_tokens` (16384) are not user-tunable in the current release.
- **Long inputs fail by default**: Set `truncate` to `END` or `START` to embed part of the input. See [Long Inputs](#long-inputs).
- **No GGUF or GGML**: Embedding models load from safetensors or PyTorch weights only.
- **Single process loading**: Models load into the Spice process; no shared inference server across instances.

## Troubleshooting

| Symptom                                              | Likely cause                                            | Resolution                                                                                                         |
| ---------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `the Hub rejected the token from ...` | The token is invalid, expired, or has no access to the repository. | Set `hf_token` to a token with `read` access to the repository. |
| `the repo is gated` | The account the token belongs to has no access to a gated repository yet, and the Hub did not say that an access request is waiting for review or was rejected. | Accept the access conditions on the repository's page with that account. Some repositories also need approval from their authors: until they approve, the model cannot load, and the repository's page shows the state of the request. In v2.5.0-rc.1, every gated refusal gives this message. |
| `the repo is gated, and its authors have not yet reviewed the access request` | The repository needs approval from its authors, and they have not yet approved the account the token belongs to. | Wait for the approval, and check the state of the request on the repository's page. |
| `the repo is gated, and its authors rejected the access request` | The authors of the repository rejected the account the token belongs to. | Use a token of an account with access to the repository. |
| `Missing tokenizer.json` at load                     | Model repo does not ship a fast tokenizer.              | Use a model that ships `tokenizer.json`, or convert via `AutoTokenizer.save_pretrained`.                            |
| `` `inputs` must have less than <N> tokens `` | The input is longer than the model's maximum sequence length. | Set `truncate: END` or `truncate: START`, or [chunk the column](../index.md#chunking). |
| `params.pooling` not provided and no `1_Pooling/config.json` found warning | `pooling` not set, and the repository selects no pooling. | Set pooling explicitly to silence the warning and lock in behavior.                                                 |
| Model slow to become ready at startup | The model is downloading, or its weights are `pytorch_model.bin`. | Pre-warm: `huggingface-cli download <repo>` into `HF_HUB_CACHE`. Prefer a repository with safetensors weights. |
| OOM during batched embedding                         | Batch size × sequence length exceeds device memory.     | Reduce caller batch size; use a smaller model; upgrade device memory.                                               |
