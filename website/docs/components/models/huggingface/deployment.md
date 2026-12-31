---
title: 'Hugging Face Model Deployment Guide'
sidebar_label: 'Deployment Guide'
description: 'Operating guide for the Hugging Face model in production: tokens, download cache, device selection, local inference footprint, and observability.'
sidebar_position: 10
pagination_prev: null
pagination_next: null
tags:
  - models
  - huggingface
  - observability
---

Production operating guide for loading models from the Hugging Face Hub and running local inference.

## Authentication & Secrets

| Parameter    | Description                                                                                           |
| ------------ | ----------------------------------------------------------------------------------------------------- |
| `hf_token`   | Hugging Face access token. Required for private or gated repos.                                       |
| `huggingface_token` | Alias for `hf_token`, kept so a Spicepod written against v2.2.x keeps loading. |

Tokens must be sourced from a [secret store](../../secret-stores/) in production. For public, non-gated models the token is optional; for private / gated repos (Llama, most Mistral checkpoints), the token is required.

### Token Discovery Fallback

When `hf_token` is unset, the loader falls back to the `HF_TOKEN` environment variable, then `HUGGING_FACE_HUB_TOKEN`, then the deprecated `HF_HUB_TOKEN`, then the token file that `hf auth login` writes (`HF_TOKEN_PATH`, by default `$HF_HOME/token`, that is `~/.cache/huggingface/token`). This makes local development portable but should be explicitly set in production via the secret store to avoid surprise auth behavior across environments.

## Resilience Controls

### Download & Cache

Models are downloaded on first use into the standard Hugging Face Hub cache, resolved in this order: `HF_HUB_CACHE`, then `HUGGINGFACE_HUB_CACHE`, then `$HF_HOME/hub`, then `~/.cache/huggingface/hub`. Blobs already present in that cache are reused on subsequent starts. Download requests use bearer auth when a token is configured. Set `HF_HUB_CACHE` (or `HF_HOME`) to place the cache on a volume with enough space and to share it between restarts or replicas.

### Revision Pinning

Model IDs support explicit revision pinning by appending a **colon** and the revision to the `from` value — `from: huggingface:huggingface.co/<org>/<model>:<revision>` (see [`from` format](./index.md#from)). The revision is passed to the Hub verbatim, so it must name a real branch, tag or commit SHA on the repo; `latest` is *not* translated to `main` and fails unless the repo actually has a `latest` ref. An `@` is not a valid separator: `org/model@revision` fails the `from` pattern and the model does not load. Pin revisions to a commit SHA in production to guarantee reproducibility — the default branch is a moving target.

### Retry Behavior

A request to the Hub that fails to connect, or is answered with a transient error, is tried up to 5 times. The wait starts at 250 ms and doubles each time, up to 8 seconds. A rate-limited request waits for the limit to reset, when that is within 30 seconds. Models are downloaded and instantiated during startup, so a slow or large download delays the model reaching `Ready` rather than slowing the first request. For very large models over slow networks, pre-download into the cache directory with the Hugging Face CLI (passing `--revision` when the `from` pins one).

## Capacity & Sizing

### Device Selection

Local inference uses the first available backend in order:

1. **CUDA** (if compiled with CUDA support and a device is present)
2. **Metal** (if compiled with Metal support — macOS / Apple Silicon)
3. **CPU** fallback

Install the CUDA-enabled Spice build on GPU hosts; the standard build uses CPU-only inference which is significantly slower for models over a few billion parameters.

### Memory Footprint

Model size on disk is close to RAM/VRAM footprint at load. Quantized GGUF models (Q4, Q5, Q8) reduce footprint roughly proportional to their bit-width. For a 7B parameter model:

- `f16`: ~14 GB
- `Q8`: ~7.5 GB
- `Q5`: ~5 GB
- `Q4`: ~4 GB

Add ~20–30% headroom for KV cache and working memory during inference.

### Concurrency

`max_concurrency` limits the requests that the [`ai` SQL function](../../../reference/sql/ai.md), the [SQL decision functions](../../../features/large-language-models/decisions.md#sql-decision-functions), and the `POST /v1/decisions` endpoint send to the model. It defaults to **1** for local models. `requests_per_minute_limit` limits the same requests and has no default for local models. Neither parameter limits requests to the chat endpoints. A GGUF model served by llama.cpp decodes up to 8 requests at once; see [Local GGUF Models](../index.md#local-gguf-models). Raise `max_concurrency` to let these paths send more requests at once.

### Securing a Runtime That Serves Local Models

A request to a local model uses the host's CPU, GPU and memory, and one request with a long prompt can keep them busy. A prompt that fits the context can also keep generating after the client disconnects, until the engine's token cap is reached. Before exposing a runtime that serves a local model:

- Set [`runtime.auth`](../../../reference/spicepod/runtime.md#runtimeauth). Without it, any caller that can reach the HTTP endpoint can run inference.
- Restrict the network bind. The HTTP server binds to `127.0.0.1:8090` by default. If you change the bind (`spiced --http <BIND_ADDRESS>`, or `--http-endpoint` with `spice run`), allow only trusted clients through a firewall, security group or private network.
- Set the [`context_length`](../index.md#local-gguf-models) parameter to the context the host can serve, and set a request timeout on the reverse proxy or load balancer in front of the runtime.

## Metrics

Shared LLM metrics apply (see the [OpenAI Model Deployment Guide](../openai/deployment#metrics) for the full metric list): `llm_requests`, `llm_failures`, `llm_internal_request_duration_ms`, `llm_prompt_tokens_total`, `llm_completion_tokens_total`.

See [Component Metrics](../../../features/observability/component_metrics) for enabling and exporting metrics.

## Task History

Local inference operations emit `ai_completion` spans (and `health` spans for probes) in [task history](../../../reference/task_history), mirroring the OpenAI-path spans. `captured_output` and token usage fields are logged.

## Known Limitations

- **Several tool calls in one streamed reply**: When a model that mistral.rs serves, such as a safetensors model, calls several tools in one streamed reply, each call in a choice carries its own `index`. In v2.5.0-rc.1 and earlier, every call carries the index of its choice, `0` for a single choice, so Spice's own tool loop, and any client that joins streamed calls by `index`, joins the calls of a choice into one call whose arguments fail to parse; set `stream: false` on those releases. A GGUF model that llama.cpp serves is not affected.
- **Single-process loading**: A model is loaded into the Spice process — it cannot be shared across process instances without a dedicated inference server.
- **No hot reload**: Switching model revisions requires a spicepod reload.
- **Responses API by translation**: A Hugging Face model serves `/v1/responses` by translating each request into a chat completion. Requests that use `previous_response_id`, `conversation`, `background: true`, or `input_file` content are refused with a `400`. In v2.4.1 and earlier, a Hugging Face model does not serve the Responses API.
- **Quantized formats**: A GGUF model on a single node is served by llama.cpp; verify that its architecture is listed in [GGUF architectures](../index.md#gguf-architectures) before production deployment. Other formats are served by mistral.rs.
- **Disk-space requirements**: First-run downloads can be multi-GB; ensure the Hub cache directory (`HF_HUB_CACHE`, `$HF_HOME/hub`, or `~/.cache/huggingface/hub`) has adequate space.

## Troubleshooting

| Symptom                                                         | Likely cause                                               | Resolution                                                                                                                    |
| --------------------------------------------------------------- | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `the Hub rejected the token from ...` | The token is invalid, expired, or has no access to the repository. | Set `hf_token` to a token with `read` access to the repository. |
| `the repo is gated` | The account the token belongs to has no access to a gated repository yet, and the Hub did not say that an access request is waiting for review or was rejected. | Accept the access conditions on the repository's page with that account. Some repositories also need approval from their authors: until they approve, the model cannot load, and the repository's page shows the state of the request. In v2.5.0-rc.1, every gated refusal gives this message. |
| `the repo is gated, and its authors have not yet reviewed the access request` | The repository needs approval from its authors, and they have not yet approved the account the token belongs to. | Wait for the approval, and check the state of the request on the repository's page. |
| `the repo is gated, and its authors rejected the access request` | The authors of the repository rejected the account the token belongs to. | Use a token of an account with access to the repository. |
| `The model needs more memory than is available` | A safetensors model needs more memory than its devices have free. Spice keeps retrying the load, because memory can become free. | Free memory, run Spice on a machine with more, or use a smaller model, such as a GGUF quantization of this one. In v2.5.0-rc.1, the message lists the devices and asks for a bug report instead; the cause and the resolution are the same. On a Mac, v2.5.0-rc.1 and earlier subtract the memory that macOS holds compressed from the memory they count as available, so with much compressed memory a model on the CPU can be refused however small it is; in v2.5.0-rc.1 the reason reads `within 0 MB of usable capacity`. Builds from `trunk` that include [spiceai/spiceai#18280](https://github.com/spiceai/spiceai/pull/18280) no longer subtract it; no release includes the change yet ([spiceai/spiceai#18250](https://github.com/spiceai/spiceai/issues/18250)). |
| OOM on model load                                               | Model size exceeds device memory.                          | Choose a smaller quantized variant; switch to CPU + larger system RAM; use multi-GPU if supported.                             |
| Inference falls back to CPU unexpectedly                        | CUDA / Metal unavailable or not detected.                  | Use a CUDA-enabled Spice build on GPU hosts; verify `nvidia-smi` shows devices; for macOS, use Apple Silicon build.            |
| Model output changes between restarts                           | Revision unpinned (default branch).                        | Pin the revision with a colon: `from: huggingface:huggingface.co/org/model:<commit_sha>`.                                       |
| Model stays `Initializing` for a long time after startup       | First-run download. Models are fetched and instantiated during startup (`load_models`), not lazily on the first inference request, so the model is unavailable until the download completes. | Pre-warm the Hub cache with `huggingface-cli download <org>/<model> --revision <revision>` — passing the same revision the `from` pins — and point `HF_HOME` / `HF_HUB_CACHE` at the directory Spice uses. |
| Model fails to load with an invalid-`from` error                | `from` does not match the HuggingFace pattern — most often an `@` used as the revision separator, or a character outside `[A-Za-z0-9_.-]` in the revision. | Use `from: huggingface:huggingface.co/<org>/<model>:<revision>`; the revision accepts word characters, digits, dashes and dots, so commit SHAs are safe. |
