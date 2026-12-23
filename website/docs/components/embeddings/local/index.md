---
title: 'Local Filesystem Embedding Models'
sidebar_label: 'Local'
sidebar_position: 3
---

Embedding models can be run with files stored locally. This method is useful for using models that are not hosted on remote services.

### Example Configuration

To configure an embedding model using local files, you can specify the details in the `spicepod.yaml` file as shown below:

```yaml
embeddings:
  - name: all_minilm_l6_v2
    from: file:models/embed/model.safetensors
    files:
      - path: models/embed/config.json
      - path: models/embed/tokenizer.json
    params:
      pooling: mean
      truncate: END
```

A path can be absolute, or relative to the directory `spiced` runs in.

### Parameters

| Parameter | Description | Default |
| --- | --- | --- |
| `pooling` | How token embeddings are combined into one vector: `cls`, `mean` or `splade`. See [Pooling](./deployment.md#pooling). | `mean` |
| `max_seq_length` | The longest input, in tokens. | `max_position_embeddings` in `config.json` |
| `truncate` | What to do with an input longer than the maximum: `NONE` rejects the request, `END` discards the end of the input, and `START` discards the start. | `NONE` |

## Required Files

- Model file, named `model.safetensors` or `pytorch_model.bin`. A weights file with another name does not load, and neither does a GGUF or GGML file.
- A tokenizer file with the filename `tokenizer.json`.
- A config file with the filename `config.json`.

The files must be on the same filesystem as the temporary directory of the Spice process. See [Model Location](./deployment.md#model-location).
