---
title: Embeddings
order: 4
updated: 2026-12-14
---

Embeddings turn text into vectors so the app can search the wiki by meaning, not only by keyword. **Settings → Embeddings** chooses the embedding model and where it runs. It is separate from your chat providers.

![The Embeddings settings page with embeddings enabled, using Ollama and the nomic-embed-text model](/img/docs/settings-embeddings-light.png 'Settings → Embeddings. The type, endpoint and model for search by meaning. Test connection checks them before you save.')

## Set up embeddings

The defaults use a local Ollama server and the `nomic-embed-text` model, so nothing leaves your machine. Pull the model in Ollama first.

#### In the app

1. Open **Settings → Embeddings**.
2. Turn on **Enable embeddings**. The other fields appear.
3. Choose **Type**: `ollama` or `openai`.
4. Set **Base URL**. For Ollama the default is `http://localhost:11434/v1`.
5. If the endpoint needs a key, enter it in **API key**. Leave it blank to keep the saved key.
6. Select **Refresh model list**, then choose a **Model**.
7. Select **Test connection**. A good result shows the vector size and how long the call took.
8. Select **Save changes**.

#### In config.yaml

```yaml
embeddings:
  enabled: true
  type: ollama
  model: nomic-embed-text
  baseUrl: http://localhost:11434/v1
```

For a hosted endpoint, keep the key out of the file by referencing an environment variable:

```yaml
embeddings:
  enabled: true
  type: openai
  model: text-embedding-3-small
  baseUrl: https://api.openai.com/v1
  apiKey: ${OPENAI_API_KEY}
```

With a hosted endpoint, the text being embedded is sent to that service. See [Your data](/docs/concepts/your-data/).

## Turn embeddings off

Turn off **Enable embeddings** and select **Save changes**, or set `enabled: false`. The app then falls back to non-vector search.
