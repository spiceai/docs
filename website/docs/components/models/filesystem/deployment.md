---
title: 'Filesystem Model Deployment Guide'
sidebar_label: 'Deployment Guide'
description: 'Operating guide for filesystem-loaded models in production: formats, device selection, memory footprint, and observability.'
sidebar_position: 10
pagination_prev: null
pagination_next: null
tags:
  - models
  - observability
---

Production operating guide for loading local language models from the filesystem (GGUF, safetensors).

## Authentication & Secrets

The Filesystem model provider has no authentication layer. Access control is enforced by the operating system:

- The Spice runtime process must have read permission on the model files.
- For containers, mount model files as read-only volumes.
- For Kubernetes, mount via `PersistentVolumeClaim` or a model-serving sidecar.

For sensitive models (proprietary weights, fine-tunes with PII training data), restrict filesystem ACLs to the Spice process user and encrypt the volume at rest.

## Resilience Controls

The Filesystem model provider reads local files synchronously. There is no network layer, retry logic, or remote backoff. Failures surface as filesystem errors (`ENOENT`, `EACCES`, `EIO`).

Model loading happens once at startup. A missing or unreadable file fails the spicepod load; fix the underlying cause and restart.

## Capacity & Sizing

### Supported Formats

| Format         | Extension                      | Notes                                                                  |
| -------------- | ------------------------------ | ---------------------------------------------------------------------- |
| GGUF           | `.gguf`                        | Quantized / unquantized; served by llama.cpp on a single node. With `distributed_backend: ring`, split across nodes by llama.cpp when it splits the architecture by tensor, and served by mistral.rs otherwise. See [GGUF architectures](../index.md#gguf-architectures) and [GGUF models split across nodes](../index.md#gguf-models-split-across-nodes). |
| Safetensors    | `.safetensors`                 | Native tensor format; preferred over `.bin` for safety.                 |
| PyTorch        | `.bin` / `.pt` / `.pth` / `.ckpt` | Legacy pickle-based checkpoints. **Rejected by default** — these formats execute arbitrary code when loaded. Set [`trust_pickle: true`](index.md#params-optional) to load them from a fully trusted source. |

### Device Selection

Local inference uses the first available backend in order:

1. **CUDA** (if compiled with CUDA support and a device is present)
2. **Metal** (if compiled with Metal support — macOS / Apple Silicon)
3. **CPU** fallback

Install the CUDA-enabled Spice build on GPU hosts for materially better throughput on models over a few billion parameters.

### Memory Footprint

Model file size on disk is close to RAM / VRAM footprint at load. Quantized GGUF models (Q4, Q5, Q8) reduce footprint roughly proportional to their bit-width. For a 7B-parameter model:

- `f16`: ~14 GB
- `Q8`: ~7.5 GB
- `Q5`: ~5 GB
- `Q4`: ~4 GB

Add ~20–30% headroom for KV cache and working memory during inference.

### Concurrency

`max_concurrency` limits the requests that the [`ai` SQL function](../../../reference/sql/ai.md), the [SQL decision functions](../../../features/large-language-models/decisions.md#sql-decision-functions), and the `POST /v1/decisions` endpoint send to the model. It defaults to **1** for local models. `requests_per_minute_limit` limits the same requests and has no default for local models. Neither parameter limits requests to the chat endpoints. A GGUF model served by llama.cpp decodes up to 8 requests at once; see [Local GGUF Models](../index.md#local-gguf-models). Raise `max_concurrency` to let these paths send more requests at once.

## Metrics

Shared LLM metrics apply (see the [OpenAI Model Deployment Guide](../openai/deployment#metrics) for the full metric list): `llm_requests`, `llm_failures`, `llm_internal_request_duration_ms`, `llm_prompt_tokens_total`, `llm_completion_tokens_total`.

See [Component Metrics](../../../features/observability/component_metrics) for enabling and exporting metrics.

## Task History

Local inference operations emit `ai_completion` spans (and `health` spans for probes) in [task history](../../../reference/task_history), mirroring the shared model spans. `captured_output` and token usage fields are logged.

## Known Limitations

- **Legacy GGML needs a chat template**: A legacy Llama checkpoint in GGML, GGMF v1, or GGJT v1–3 format, with the `.ggml` extension, loads for chat completions. The file holds no chat template, so set `params.chat_template` or supply a `tokenizer_config.json` that has one. Spice finds a `tokenizer_config.json` or `config.json` beside the weights only when `from` names their folder; when `from` names the `.ggml` file itself, list those files in the model's `files`. Spice converts the checkpoint to a temporary GGUF file on each load, so the host needs free temporary disk space for a copy of the weights; older quantized layouts expand to 32-bit floats. Without a `config.json`, Spice uses default context length, normalization, and RoPE settings. When the model's `config.json` sets `rope_scaling`, the load fails, because Spice cannot apply it to a GGML file; use a GGUF version of the model. A `config.json` that Spice does not find is not checked, so supply the model's `config.json` to have it checked. v2.5.0-rc.1 and earlier do not load `.ggml` files, and in v2.5.0-rc.1 such a model stays `Initializing` with no error.
- **Several tool calls in one streamed reply**: When a model that mistral.rs serves, such as a safetensors model, calls several tools in one streamed reply, each call in a choice carries its own `index`. In v2.5.0-rc.1 and earlier, every call carries the index of its choice, `0` for a single choice, so Spice's own tool loop, and any client that joins streamed calls by `index`, joins the calls of a choice into one call whose arguments fail to parse; set `stream: false` on those releases. A GGUF model that llama.cpp serves is not affected.
- **Single-process loading**: A model is loaded into the Spice process — it cannot be shared across process instances without a dedicated inference server.
- **Format support depends on compile features**: CUDA and Metal support are conditional on the Spice build flavor (default, CUDA).
- **No hot reload**: Swapping the underlying model file requires a spicepod reload.
- **No integrity check**: The provider trusts the file on disk. Validate checksums out-of-band for supply-chain assurance.
- **Model_type override**: When the loader cannot auto-detect the architecture of a model served by mistral.rs, `model_type` can force a known architecture. A GGUF model served by llama.cpp takes its architecture from the file; see [GGUF architectures](../index.md#gguf-architectures).

## Troubleshooting

| Symptom                                              | Likely cause                                        | Resolution                                                                                                               |
| ---------------------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `No such file or directory`                          | Path typo or missing mount.                         | Verify the file exists in the Spice process's filesystem (`ls` inside the container).                                    |
| `Found no model weights at '<path>'`                 | Neither the folder in `from` nor the model's `files` holds a weights file. | Point `from` at a `.gguf` or `.safetensors` file, or at a folder that holds one. |
| `The model weights '<path>' need a <file>, and the model has none` | Safetensors weights need a `config.json` and a `tokenizer.json` beside them, and the folder in `from` and the model's `files` lack the file named. | Put the file beside the weights and point `from` at their folder, or list it in the model's `files`. |
| `GGML model '<path>' has no chat template` | The weights are a legacy `.ggml` file, and neither `params.chat_template` nor a `tokenizer_config.json` gives a chat template. | Set `params.chat_template`, or supply a `tokenizer_config.json` with a chat template in the model's `files`. |
| `` GGML model '<path>' requires `rope_scaling` `` | The checkpoint's `config.json` sets `rope_scaling`, which Spice cannot apply to a GGML file. | Use a GGUF version of the model that includes its scaling metadata. |
| `Permission denied`                                  | Spice user lacks read on the file.                  | Adjust ACLs or mount with appropriate UID/GID.                                                                            |
| Model fails to load with `unsupported architecture`  | Loader cannot infer architecture from filename.     | Set `model_type` explicitly.                                                                                              |
| GGUF model fails to load with `Architecture '<architecture>' in <file> is not supported by this Spice release` | The llama.cpp release that this Spice release pins does not support the GGUF's architecture. | Upgrade Spice, or use a GGUF of an architecture listed in [GGUF architectures](../index.md#gguf-architectures). |
| `The model needs more memory than is available` | A safetensors model needs more memory than its devices have free. Spice keeps retrying the load, because memory can become free. | Free memory, run Spice on a machine with more, or use a smaller model, such as a GGUF quantization of this one. In v2.5.0-rc.1, the message lists the devices and asks for a bug report instead; the cause and the resolution are the same. On a Mac, v2.5.0-rc.1 and earlier subtract the memory that macOS holds compressed from the memory they count as available, so with much compressed memory a model on the CPU can be refused however small it is; in v2.5.0-rc.1 the reason reads `within 0 MB of usable capacity`. Builds from `trunk` that include [spiceai/spiceai#18280](https://github.com/spiceai/spiceai/pull/18280) no longer subtract it; no release includes the change yet ([spiceai/spiceai#18250](https://github.com/spiceai/spiceai/issues/18250)). |
| OOM on load                                          | File size exceeds device memory.                    | Use a smaller / more quantized variant; move to CPU with more RAM; split across GPUs if supported.                        |
| Inference falls back to CPU unexpectedly             | CUDA / Metal not available.                         | Use a CUDA-enabled Spice build on GPU hosts; for macOS, use the Apple Silicon build.                                      |
| Slow first inference after startup                   | JIT / weight-quantization warmup.                   | Issue a warmup request at startup; subsequent calls are hot.                                                              |
