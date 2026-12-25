---
title: 'HuggingFace Text Embedding Models'
sidebar_label: 'HuggingFace'
sidebar_position: 3
---

To use an embedding model from HuggingFace with Spice, specify the `huggingface` path in the `from` field of your configuration. The model and its related files will be automatically downloaded, loaded, and served locally by Spice.

The following parameters are specific to HuggingFace models:

| Parameter  | Description                                                                                                                                                                   | Default |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| `hf_token` | The Huggingface access token.                                                                                                                                                 | -       |
| `pooling` | How token embeddings are combined into one vector: `cls` or `mean`. See [Pooling](./deployment.md#pooling). | `mean` |
| `max_seq_length` | The longest input, in tokens. | The model's own limit: `max_seq_length` in the repository's Sentence Transformers config when it has one, otherwise `max_position_embeddings` in `config.json`, less the position offset of a RoBERTa, XLM-RoBERTa or CamemBERT model (`pad_token_id` + 1) |
| `truncate` | What to do with an input longer than the maximum: `NONE` rejects the request, `END` discards the end of the input, and `START` discards the start. | `NONE` |

Here is an example configuration in `spicepod.yaml`:

```yaml
embeddings:
  - from: huggingface:huggingface.co/sentence-transformers/all-MiniLM-L6-v2
    name: all_minilm_l6_v2
```

Supported models include:

- Models tagged as [text-embeddings-inference](https://huggingface.co/models?other=text-embeddings-inference) on Hugging Face whose architecture Spice can run, such as BERT models. Not every tagged model loads: Qwen2 embedding models do not.
- Any Huggingface repository with the correct files to be loaded as a [local embedding model](local).

## Model Weights

Spice downloads the repository's `safetensors` weights. When a repository publishes none, it falls back to `pytorch_model.bin` and logs a warning at startup:

```text
safetensors weights not found; falling back to `pytorch_model.bin`. Model loading is significantly slower.
```

A repository that publishes neither format fails to load. Prefer a repository with `safetensors` weights where one is available.

With the same semantics as [language models](../models/huggingface#access-tokens), `spice` can run private HuggingFace embedding models:

```yaml
embeddings:
  - from: huggingface:huggingface.co/secret-company/awesome-embedding-model
    name: top_secret
    params:
      hf_token: ${ secrets:HF_TOKEN }
```
