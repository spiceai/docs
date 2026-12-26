---
title: 'Local Embedding Deployment Guide'
sidebar_label: 'Deployment Guide'
description: 'Operating guide for filesystem-loaded embedding models in production: formats, pooling, device selection, and observability.'
sidebar_position: 10
pagination_prev: null
pagination_next: null
tags:
  - embeddings
  - local
  - observability
---

Production operating guide for loading an embedding model from the local filesystem and running inference via the Text Embeddings Inference (TEI) pipeline.

## Authentication & Secrets

The Local embedding provider has no authentication layer. Access control is enforced by the operating system:

- The Spice runtime process must have read permission on the model files.
- In containers and Kubernetes, the model files can be on a read-only volume. See [Model Location](#model-location).

## Model Location

The model files can be on any volume the Spice process can read, including a read-only mount. While a model loads, Spice links the weights, `config.json` and `tokenizer.json` into a new directory under the temporary directory of its process (`TMPDIR` when it is set, otherwise the system default, such as `/tmp` on Linux), and removes that directory afterwards. The temporary directory must be writable, so in a container with a read-only root filesystem, mount a small writable volume there.

In v2.5 and earlier, the links are hard links, which cannot cross filesystems, so a model on a mounted volume fails to load with `Cross-device link (os error 18)`. In those versions, keep the model files on a writable volume and set `TMPDIR` to an existing directory on the same volume.

## Resilience Controls

The Local embedding provider reads local files synchronously. There is no network layer. A model that fails to load, for example because a file is missing or unreadable, logs a warning and is unavailable; Spice keeps retrying the load in the background, and the rest of the Spicepod still loads.

### TEI Queue Configuration

Fixed queue parameters in the current release:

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
  - from: file:models/embed/model.safetensors
    name: all_minilm_l6_v2
    files:
      - path: models/embed/config.json
      - path: models/embed/tokenizer.json
    params:
      truncate: END
```

To embed all of a long text, [chunk the column](../index.md#chunking) instead.

### Token IDs

The `input` of a `/v1/embeddings` request can be token IDs instead of text. They must be IDs from this model's own tokenizer, not from another tokenizer such as OpenAI's `cl100k_base`. They are embedded as given, so include the special tokens that the model adds to text, such as `[CLS]` and `[SEP]` for a BERT model; without them, the vector differs from the text's. A request with an ID outside the model's vocabulary, or with IDs that do not read back as the same tokens, such as a word fragment on its own, is rejected. So is a request whose token IDs stand for more than 250 bytes of text per token of the limit. Send the text instead.

A local model does not read a Sentence Transformers config such as `sentence_bert_config.json`, so its limit can be higher than the limit of the same model loaded from Hugging Face. For `all-MiniLM-L6-v2` the limit is 512 tokens from local files and 256 from Hugging Face. Set `max_seq_length` to the value in that file to get the same embeddings for long inputs.

## Pooling

| Value         | Description                                                          |
| ------------- | -------------------------------------------------------------------- |
| `cls`         | Use the `[CLS]` token's embedding.                                   |
| `mean`        | Mean-pool across tokens.                                              |

When `pooling` is unset, the loader defaults to `mean` and logs a warning. A local model does not read a Sentence Transformers `1_Pooling/config.json`, because the loader uses only the weights, `config.json`, and tokenizer files, so set `pooling` to the value that file selects. Last-token pooling is not available for a local model: `pooling: last_token` is not a valid value, and the model fails to load with `must be one of: cls, mean, splade`.

`pooling: splade` passes validation, but the model does not load: its startup check fails with `` `normalize` is not available for SPLADE models ``.

## Capacity & Sizing

### Required Files

Local embedding requires all of the following, listed in `from` and `files`:

- Model weights, named `model.safetensors` or `pytorch_model.bin`. GGUF and GGML embedding models are not supported.
- `config.json`
- `tokenizer.json`

If any are missing, load fails with a descriptive error.

### Device Selection

1. **CUDA** (CUDA-enabled Spice build + available device)
2. **Metal** (Metal-enabled Spice build — macOS / Apple Silicon)
3. **CPU** fallback

### Memory Footprint

Embedding models are typically smaller than LLMs (tens to hundreds of MB). Plan for the base model size + ~30% for batch buffers.

### Throughput

Batched embedding dominates throughput. With default TEI settings (`max_batch_tokens=16384`), a MiniLM-class model on CPU can process hundreds of inputs per second; on a modern GPU, thousands per second.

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
- **Single-process loading**: Models load into the Spice process; no shared inference server across instances.
- **No hot reload**: Swapping the underlying model file requires a spicepod reload.

## Troubleshooting

| Symptom                                              | Likely cause                                           | Resolution                                                                                                        |
| ---------------------------------------------------- | ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| `Cannot read '<path>': No such file or directory` | Path typo or missing mount. | Verify the file exists in the Spice process filesystem. |
| `Cannot read '<path>': Permission denied` | Spice user lacks read on the file. | Adjust ACLs or mount with appropriate UID/GID. |
| `` `inputs` must have less than <N> tokens `` | The input is longer than the model's maximum sequence length. | Set `truncate: END` or `truncate: START`, or [chunk the column](../index.md#chunking). |
| `Cross-device link (os error 18)` at load | In v2.5 and earlier, the model files and the temporary directory are on different filesystems. | Upgrade, or set `TMPDIR` to a directory on the model's volume. See [Model Location](#model-location). |
| ``need a `config.json`, and the model has none`` (or `tokenizer.json`) | The file is not listed in the model's `files`. | Add its path to `files`. For a model with no `tokenizer.json`, convert its tokenizer with `AutoTokenizer.save_pretrained`. |
| ``Cannot load the model weights '<path>'`` | `from` does not name a `model.safetensors` or `pytorch_model.bin` file. | Rename the file, or convert the model to safetensors. |
| ``The model's `config.json` is not valid`` (or `tokenizer.json`) | The file is damaged, or is another file. | Replace it with the one published with the weights. |
| `Cannot start the model` | Among others: the weights are damaged, `config.json` lacks a field, Spice does not support the model's architecture, or the device cannot run it, such as a GPU that the CUDA build does not support. | Read the `Could not start Candle backend` error logged before it, which gives the cause. |
| `No 'config_path' parameter provided` | In v2.5 and earlier, `config.json` is not listed in the model's `files`. | Add its path to `files`. |
| `Could not start a suitable backend` | In v2.5 and earlier, a weights file with another name or format, or any cause of `Cannot start the model`. | Check the name of the weights file, then the `Could not start Candle backend` error logged before it. |
| `params.pooling` not provided and no `1_Pooling/config.json` found warning | `pooling` not set.                       | Set pooling explicitly.                                                                                             |
| Inference falls back to CPU unexpectedly             | CUDA / Metal unavailable.                              | Use a CUDA-enabled Spice build on GPU hosts; on macOS, use the Apple Silicon build.                                |
| OOM during batched embedding                         | Batch × sequence length exceeds device memory.         | Reduce caller batch size; use a smaller model; upgrade device memory.                                              |
