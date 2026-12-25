---
title: 'HuggingFace'
description: 'Instructions for using machine learning models hosted on HuggingFace with Spice.'
sidebar_label: 'HuggingFace'
sidebar_position: 4
---

To use a model hosted on HuggingFace, specify the `huggingface.co` path in the `from` field and, when needed, the files to include.

## Configuration

### `from`

The `from` key takes the form of `huggingface:model_path`. Below shows 2 common example of `from` key configuration.

- `huggingface:username/modelname`: Implies the latest version of `modelname` hosted by `username`.
- `huggingface:huggingface.co/username/modelname:revision`: Specifies a particular `revision` of `modelname` by `username`, including the optional domain.

The `from` key follows the following regex format.

```regex
\A(huggingface:)(huggingface\.co\/)?(?<org>[\w\-]+)\/(?<model>[\w\-]+)(:(?<revision>[\w\d\-\.]+))?\z
```

The `from` key consists of five components:

1. **Prefix:** The value must start with `huggingface:`.
2. **Domain (Optional):** Optionally includes `huggingface.co/` immediately after the prefix. To read through a mirror or proxy of the Hub, set [`hf_endpoint`](#endpoint).
3. **Organization/User:** The HuggingFace organization (`org`).
4. **Model Name:** After a `/`, the model name (`model`).
5. **Revision (Optional):** A colon (`:`) followed by the git-like revision identifier (`revision`).

### `name`

The model name. This will be used as the model ID within Spice and Spice's endpoints (i.e. `http://localhost:8090/v1/models`). This can be set to the same value as the model ID in the `from` field.

### `params`

| Param           | Description                                                                                                                                                                               | Default |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| `hf_token`      | The Huggingface access token. `huggingface_token` is accepted as an alias. See [access tokens](#access-tokens).                                                                            | -       |
| `hf_endpoint`   | The Hugging Face Hub endpoint to download the model from, to read through a mirror or proxy of the Hub. See [endpoint](#endpoint).                                                         | `HF_ENDPOINT`, then `https://huggingface.co` |
| `model_type`    | The architecture to load the model as. Not used for a GGUF model, whose architecture is read from the file (see [GGUF architectures](../index.md#gguf-architectures)). Supported text architectures: `mistral`, `gemma`, `mixtral`, `llama`, `phi2`, `phi3`, `qwen2`, `gemma2`, `starcoder2`, `phi3.5moe`, `deepseekv2`, `deepseekv3`, `qwen3`, `glm4`, `glm4moelite`, `glm4moe`, `qwen3moe`, `smollm3`, `granitemoehybrid`, `gpt_oss`, `qwen3next`. Supported multimodal architectures: `phi3v`, `idefics2`, `llava_next`, `llava`, `vllama`, `qwen2vl`, `idefics3`, `minicpmo`, `phi4mm`, `qwen2_5vl`, `gemma3`, `mistral3`, `llama4`, `gemma3n`, `gemma4`, `qwen3vl`, `qwen3vlmoe`, `qwen3_5`, `qwen3_5moe`, `voxtral`. | -       |
| `tools`         | Which [tools] should be made available to the model. Set to `auto` to use all available tools.                                                                                            | -       |
| `system_prompt` | An additional system prompt used for all chat completions to this model.                                                                                                                  | -       |
| `hf_reasoning_effort` | The default `reasoning_effort` for every chat completion to this model. See [Reasoning effort for local models](../index.md#reasoning-effort-for-local-models). | - |

### `files`

The files of the repository to load. Safetensors models are inferred from the repository and need no `files`.

A GGUF model is served by llama.cpp; see [Local GGUF Models](../index.md#local-gguf-models). A GGUF repository usually offers several quantizations of one model, each a single `.gguf` file or a series of shards (`Model-Q4_K_M-00001-of-00003.gguf`, ...), often one folder each. Spice resolves a GGUF model's `files` against the repository's file listing, without downloading weights to decide:

- **An exact `.gguf` path** loads that file. A path that names one shard of a series also loads the series' other shards. No draft head is added.
- **A quantization name or folder**, such as `Q4_K_M` or `UD-Q3_K_XL`, loads every shard of that quantization, plus the repository's multi-token prediction (MTP) draft head, if it has one: the `Q8_0` head when the repository offers it, otherwise the head with the quantization's own tag. Heads whose file name contains `-shared` are not chosen.
- **No `files`**: when the repository has no top-level safetensors weights (`model.safetensors.index.json`, `model.safetensors`, `model-NNNNN-of-NNNNN.safetensors`, or `consolidated.safetensors`) and no sharded PyTorch weights (`pytorch_model-NNNNN-of-NNNNN.bin`, `.pt`, or `.pth`), Spice loads the quantization that llama.cpp's `-hf` option loads: `Q4_K_M`, else `Q8_0`, else the first quantization by path. A quantization has a tag when the path of its first file has the tag as a whole part followed by `.` or `-`, as llama.cpp matches it. So `Model-UD-Q4_K_M.gguf` and `Q4_K_M/Model-Q4_K_M-00001-of-00002.gguf` have the `Q4_K_M` tag. `Q4_K_M/model-00001-of-00002.gguf` does not have it, because only its folder bears the tag. `Model-BF16.gguf` does not have the `F16` tag. When the memory free for the model cannot hold the weights of that quantization, keeping 10% of that memory and a further 4 GiB for the context and compute buffers, Spice loads the largest complete quantization that fits instead. Spice does not load a quantization that is larger than this default. It adds the quantization's draft head the same way as for a named quantization. The free memory is the GPUs' free memory, or without a GPU, the memory the process can still use.

A quantization is one GGUF file or one complete series of shards. MTP draft heads, whose file names start with `mtp-`, vision projectors, whose file names contain `mmproj`, importance matrices, whose file names contain `imatrix`, and DFlash, EAGLE-3 and DSpark drafters, whose file names contain `dflash-`, `eagle3-` or `dspark-`, are not quantizations. Each quantization has a name that is unique in the repository: its folder, when the folder holds no other quantization, otherwise its quantization tag, otherwise its path. A name that matches several quantizations fails to load with an error that names them, and a name that matches none fails with an error that lists the repository's quantizations. A name that matches only importance matrices or drafters fails to load too; to load such a file as the model's weights, name its path. A model loads one set of weights, so `files` that name two quantizations, by name or by path, or both the merged file and the shards of one, fail to load with an error that names them. A projector or a drafter can be named beside the weights. A DFlash drafter is told by its header as well as by its name, so one whose file name does not say it is a drafter can be named beside the weights too. A file named beside the weights whose header says it is a DFlash or DSpark drafter is what the model drafts with, in place of the MTP draft head a quantization's name would bring; a name alone does not make a file a drafter.

An entry is resolved this way when it has `type: weights` or no `type`, and is not a safetensors, GGML, or `.bin` file. Other entries load as listed. The files go into the same Hugging Face cache, with the same revision (`repo:revision`), `hf_token` and offline behavior as the rest of the model.

When Spice picks a quantization, or resolves a name, the load log names what it loads. A machine that holds a share of a model split across machines, which another machine loads, logs what it resolved at debug level only. The default quantization is logged with the other quantizations of the repository, in this form:

```text
Model '<name>' loads quantization <quantization> (<n> files, <size> GB) from Hugging Face repo '<repo>', the quantization a model with no `files` loads: <reason>. To load another of its <count> complete GGUF quantizations, name it in the model's `files`: <quantization> (<size> GB), <quantization> (<size> GB), ...
```

`<reason>` is `its Q4_K_M, as llama.cpp loads it`, `its Q8_0, as llama.cpp loads it when a repository has no Q4_K_M`, or `its first by path, as llama.cpp loads it when a repository has neither Q4_K_M nor Q8_0`. The list names the quantizations largest first, and at most 40 of them. A repository that offers more ends the list with `and <n> more`. A repository that offers one complete quantization ends the line with `It is the only complete GGUF quantization the repo offers.` in place of the list, and a cache that holds one with `The cache holds no other complete GGUF quantization of the repo.`

When Spice cannot read the Hub's listing, because `HF_HUB_OFFLINE` or `TRANSFORMERS_OFFLINE` is set or the Hub is out of reach, it chooses among the quantizations the cache holds, which can be another quantization than it loads with the Hub. The line then says so, before the list of the quantizations in the cache. The list names each by its first file's path, since a name read from the cache can name another quantization, or several, once the Hub's listing is read:

```text
`HF_HUB_OFFLINE` is set, so Spice chose among what the Hugging Face cache holds, and a load that reads the Hub may choose another. To load another of the <count> complete GGUF quantizations in the cache, name it in the model's `files`: <path> (<size> GB), ...
```

A smaller quantization that Spice picks because the default does not fit is logged with the `files:` entry that pins it, in this form:

```text
Model '<name>' loads quantization <quantization> (<n> files, <size> GB) from Hugging Face repo '<repo>', the largest of its <count> complete GGUF quantizations whose weights fit the <memory> GiB of memory free for it with room for the context; <default> (<size> GB), which a model with no `files` loads, does not. Pin it with `files: [{path: <quantization>}]`.
```

The entry can be pasted into the Spicepod as it is. A name YAML would read as something else, such as one with a space, a character outside ASCII, or the word `true`, is double-quoted, with the characters outside printable ASCII escaped. When only the cache was read, the entry names the quantization's file by its path, since a name read from one machine's cache can name another quantization in another machine's cache.

When no quantization fits, the model fails to load with an error that names the smallest quantization; name one in `files` to load it anyway. A model split across machines with `nodes` loads the default quantization and does not compare it with the memory of a machine, so that the choice depends on the repository's listing alone. With the Hub not read, each machine chooses from its own cache. A model llama.cpp splits loads the quantization the machine with `node_rank: 0` chose, which sends every other machine its share. A model that mistral.rs's ring serves, where every machine loads the weights itself, fails to load instead, since another machine's cache need not hold the same quantization. The error names the `files` entry that loads it, and in an outage, Spice retries the load until it reads the Hub's listing. Give every machine the same files in its cache, for example with `hf download` on each while online. `files` fixes the quantization, not the commit: a commit hash as the revision in `from` keeps every machine on the same commit.

The choice compares only the size of the weights with the free memory. A quantization that fits only by placing some of its weights in system memory is not picked, but naming it in `files` loads it. Fitting a model to its hardware with the engine's own estimate is tracked in [spiceai/spiceai#15577](https://github.com/spiceai/spiceai/issues/15577).

In v2.4.1 and earlier, a GGUF model lists every `.gguf` file to load in `files`, including each shard and the draft head, and a GGUF repository with no `files` fails to load.

#### Example: Load the Default Quantization

This model loads `Qwen3-0.6B-Q4_K_M.gguf`.

```yaml
models:
  - from: huggingface:huggingface.co/unsloth/Qwen3-0.6B-GGUF
    name: qwen
```

#### Example: Name a Quantization

```yaml
models:
  - from: huggingface:huggingface.co/unsloth/Qwen3-0.6B-GGUF
    name: qwen
    files:
      - path: Q4_K_M
```

#### Example: Name a File

```yaml
models:
  - from: huggingface:huggingface.co/lmstudio-community/Qwen2.5-Coder-3B-Instruct-GGUF
    name: sloth-gguf
    files:
      - path: Qwen2.5-Coder-3B-Instruct-Q3_K_L.gguf
```

#### Example: GGUF with an MTP Draft Head

The `mtp-` file is a draft head that proposes tokens for the model to verify. See [Multi-Token Prediction Draft Heads](../index.md#multi-token-prediction-draft-heads).

```yaml
models:
  - name: qwen3.8-flash-next
    from: huggingface:huggingface.co/mradermacher/Qwen3.8-Flash-Next-GGUF
    files:
      - path: Qwen3.8-Flash-Next.Q2_K.gguf
      - path: mtp-Qwen3.8-Flash-Next-Q8_0.gguf # optional: an MTP draft head
```

A GGUF that carries its own NextN layer, such as GLM-5.3-Flash, drafts for itself; list only the model's files.

## Hugging Face Hub

Spice reads from the Hugging Face Hub the way the `hf` CLI does, so a token, mirror, cache or offline mode set up for the `hf` CLI works for Spice too. The [access token](#access-tokens) and [endpoint](#endpoint) settings apply to every Hugging Face component: models, [embedding models](../embeddings/huggingface), [Model2Vec models](../embeddings/model2vec), [rerankers](../rerankers/huggingface), tokenizer `files:`, and [datasets](../data-connectors/huggingface). The [cache](#cache), [offline](#offline-use-and-outages) and [download](#downloads) settings apply to the components that Spice downloads: models, embedding models, Model2Vec models, rerankers and tokenizer `files:`. A dataset reads its files from the Hub and not from the cache, so `HF_HUB_OFFLINE` and the fallback to the cache during an outage do not apply to it. A tokenizer in `files:` reads `hf_token` from the `params` of its own file entry, not from the model's, and downloads from `HF_ENDPOINT` or the public Hub, because `hf_endpoint` does not apply to it.

### Access Tokens

A private or gated repository needs a [User Access Token](https://huggingface.co/settings/tokens) of an account that can read it. For a gated repository, first accept its access conditions on the repository's page with that account. Spice uses the first token it finds:

1. `hf_token` in the component's [params](#params).
1. For an embedding model, a Model2Vec model, a reranker or a dataset that does not set `hf_token`: a secret named `hf_token` in the configured [secret stores](../secret-stores). A model used for chat does not read this secret.
1. The `HF_TOKEN` environment variable, then `HUGGING_FACE_HUB_TOKEN`.
1. The token `hf auth login` saves, in the file at `HF_TOKEN_PATH` (by default `$HF_HOME/token`, that is `~/.cache/huggingface/token`).

```yaml
models:
  - name: llama_3.2_1B
    from: huggingface:huggingface.co/meta-llama/Llama-3.2-1B
    params:
      hf_token: ${ secrets:HF_TOKEN }
```

A token from the environment, the token file, or a secret store that the Spicepod does not name is sent only to the public Hub or to `HF_ENDPOINT`, never to an `hf_endpoint` set in the Spicepod. To read a private repository through a mirror, set `hf_token` in the component's `params`.

`HF_HUB_TOKEN`, which earlier releases read for models, is still read after `HUGGING_FACE_HUB_TOKEN`, with a warning. It is deprecated: use `HF_TOKEN`.

### Endpoint

Spice downloads from `hf_endpoint` when a component sets it, else from `HF_ENDPOINT`, else from `https://huggingface.co`. The endpoint must be an `https://` URL; `http://` is accepted only for a loopback address.

A download follows a redirect on the endpoint's own host, on any port. A redirect to another host on a private, loopback, or link-local address, or to a host name that resolves to one, is not followed, and the download fails with an error that names the file and the refused origin, such as `the download of 'model.gguf' redirected to http://10.0.0.5, a private, loopback, or link-local address, which was not followed`. Through an HTTP proxy, which resolves the host itself, Spice refuses only a redirect to an internal IP address or a well-known internal host name such as `localhost`, so configure the proxy to refuse internal destinations. When the Hub or a mirror serves files from an internal host on purpose, set the `SPICE_URL_TABLE_ALLOW_PRIVATE_HOSTS` environment variable to `true`, which turns the check off for the whole runtime (see [URL tables](../../../features/query-federation/url-tables.md)). Spice v2.4.3 and earlier followed such a redirect.

### Cache

Downloads go to the standard Hugging Face cache: `HF_HUB_CACHE`, else `HUGGINGFACE_HUB_CACHE`, else `$HF_HOME/hub`. `HF_HOME` defaults to `$XDG_CACHE_HOME/huggingface` when `XDG_CACHE_HOME` is set, else to `~/.cache/huggingface`. A model downloaded with `hf download` is not downloaded again, and the `hf` CLI reads what Spice downloads.

On Linux and macOS, every directory Spice creates under the cache root is `0755`, and every file it writes there, including lock files, is `0644`, whatever the process umask. The cache root, and any directory above it that Spice creates, such as `HF_HOME`, is `0755` narrowed by the umask, so the root's mode decides which other accounts can read the cache. A cache root created `0755` for several accounts is readable by all of them. A directory or lock file that another process created keeps the mode that process gave it. To keep private or gated model files from other accounts on the host, find the cache root Spice uses, from `HF_HUB_CACHE`, `HUGGINGFACE_HUB_CACHE`, or `HF_HOME` as described above, and create it, or a directory that contains it, with mode `0700`, owned by the account that runs Spice, before the first download. Restricting `HF_HOME` protects the cache only when the cache root is inside it.

Each load resolves the revision (`main` by default) to a commit, and downloads only the files of that commit the cache lacks. A commit hash as the revision pins the files.

### Offline Use and Outages

With `HF_HUB_OFFLINE=1` (or `TRANSFORMERS_OFFLINE=1`), Spice never contacts the Hub, and loads each repository from the cache. A repository the cache lacks fails to load, with an error that names the cache and the `hf download` command that fills it. The error names the variable that is set, and says to unset that one.

When the Hub cannot be reached, or fails for any reason but a missing repository, revision or file, Spice loads the revision from the cache and logs a warning. Changes to the revision are not seen until the Hub is reachable again. A rejected token, a gated repository or a rate limit falls back the same way. The warning then says the Hub refused the request, and a file the cache lacks fails to load with the fix for the token, the access conditions or the limit, not with advice about the network.

Offline or in an outage, a model whose files the cache lacks, or holds only part of, fails to load with an error that says only the cache was read, and how to fill it, and Spice retries the load. With `HF_HUB_OFFLINE` or `TRANSFORMERS_OFFLINE` set, the retries still read only the cache, so the model loads once the cache holds its files, for example after `hf download` fills it while online, or after Spice restarts without the setting. In an outage, the model also loads once the Hub is reachable again. A name in `files` that several quantizations in the cache match fails and is retried the same way, and the error says to name one of them. With only the cache read, the errors list quantizations by their first file's path, as the load line does. A `model.safetensors.index.json` in the cache that is not valid JSON or names no weight files also fails with an error that says only the cache was read, since a crash can leave a copy cut short. In an outage Spice retries the load, and once the Hub is reachable, a copy whose size differs from the Hub's is downloaded again. Offline, Spice does not retry, and the error says to unset the setting so that Spice compares the copy with the Hub.

### Downloads

Up to 8 files of a repository download at once. Each file is checked against the Hub's checksum before it is used, and an interrupted download resumes where it stopped. Processes that share a cache wait for each other rather than download a file twice. A long download logs its progress every 30 seconds:

```text
INFO Downloading 10 files (16.4 GB) for model 'qwen' from Hugging Face repo 'Qwen/Qwen3-8B' at commit b968826 (revision 'main').
INFO Downloading model 'qwen': 6.1 of 16.4 GB (37%) at 52 MB/s, about 3 min left.
INFO Downloaded model 'qwen' from Hugging Face repo 'Qwen/Qwen3-8B' in 5 min 12 s.
```

## Examples

### Load a LLM model to generate text

```yaml
models:
  - from: huggingface:huggingface.co/microsoft/Phi-3.5-mini-instruct
    name: phi
```

### Load a private model

```yaml
models:
  - name: llama_3.2_1B
    from: huggingface:huggingface.co/meta-llama/Llama-3.2-1B
    params:
      hf_token: ${ secrets:HF_TOKEN }
```

For more details on authentication, see [access tokens](#access-tokens).

:::warning[Limitations]

- The throughput, concurrency & latency of a locally hosted model will vary based on the underlying hardware and model size. Spice supports Apple Metal and CUDA for accelerated inference. See [CONTRIBUTING.md](https://github.com/spiceai/spiceai/blob/trunk/CONTRIBUTING.md) for build instructions.

:::

## Cookbook

- Use the Llama family of models locally from HuggingFace using Spice. [Running Llama3 Locally](https://github.com/spiceai/cookbook/blob/trunk/llama/README.md)
