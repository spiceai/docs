---
title: 'Embeddings'
sidebar_label: 'Embeddings'
description: 'Embeddings YAML reference'
---

Embeddings convert text or other data into vector representations for machine learning and natural language processing tasks.

## `embeddings`

The `embeddings` section in your configuration specifies one or more embedding models for your datasets.

Example:

```yaml
embeddings:
  - from: huggingface:huggingface.co/sentence-transformers/all-MiniLM-L6-v2:latest
    name: text_embedder
    params:
      max_length: '128'
    datasets:
      - my_text_dataset
```

### `from`

The `from` field specifies the source of the embedding model. It supports the following prefixes:

- `huggingface:huggingface.co` - Models from Hugging Face
- `file:` - Local file paths
- `openai` - OpenAI (or OpenAI-compatible) models
- `azure` - Azure OpenAI models
- `databricks` - Databricks-hosted models
- `bedrock` - Amazon Bedrock models
- `google` - Google Vertex AI models
- `model2vec` - Model2Vec static embedding models
- `spiceai` (or `spice.ai`) - Models served by the Spice.ai Cloud Platform or by another Spice runtime ([details](../../components/embeddings/spiceai.md))

Follows the same convention as [`models.from`](./models#from).

### `route`

Defines the embedding model as a route over other embedding models of the Spicepod, in place of `from`. It takes the same fields as a [model route](./models.md#route); its targets name entries of the `embeddings` section.

The targets of an embeddings route must be the same model, because vectors from different models are not comparable. The route loads once its first target loads. Before another target serves, the route checks that its vectors match those of the first target, and passes over a target whose vectors do not. See [Embeddings routes](../../features/large-language-models/model-routing.md#embeddings-routes).

```yaml
embeddings:
  - name: embed
    route:
      targets:
        - model: openai_embed
        - model: azure_embed
```

An embedding model sets `from` or `route`, not both.

### `name`

A unique identifier for this embedding component.

### `files`

Optional. A list of files associated with this model. Each file has:

- `path`: The path to the file
- `name`: Optional. A name for the file
- `type`: Optional. The type of the file (automatically determined if not specified)

Follows the same convention as [`models.files`](./models#files).

### `params`

Optional. A map of key-value pairs for additional parameters specific to the embedding model.

### `dependsOn`

Optional. A list of dependencies that must be loaded and available before this embedding model.
