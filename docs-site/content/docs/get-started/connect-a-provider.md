---
title: Connect a model provider
order: 4
updated: 2026-12-13
redirectFrom:
  - /docs/start-here/connect-a-provider/
---

A **provider** is a model backend the app sends your prompts to. A fresh install has none, so connect one before you chat. The quickest way to start on your own hardware is [Ollama](https://ollama.com).

## Ollama on the same machine

1. Install Ollama and pull a model, for example `ollama pull llama3`.
2. Open `config.yaml` in your data folder and add a provider:

```yaml
providers:
  - name: local
    type: ollama
    baseUrl: http://host.docker.internal:11434
    defaultModel: llama3
defaultProvider: local
```

3. Restart the container.

If the app runs in Docker and Ollama runs on the host, `localhost` inside the container is the container itself, not your machine. Use `host.docker.internal` (on Linux you may need to add `--add-host=host.docker.internal:host-gateway` to `docker run`), or the host's address on your network.

You can also manage providers in the app under **Settings → Model providers**, which writes the same `config.yaml` for you.

## Embeddings for wiki search

Wiki search ranks results with an embedding model when one is available, and falls back to keyword matching when it is not. By default the app expects an Ollama embedding model named `nomic-embed-text` at `http://localhost:11434/v1`. Pull it with `ollama pull nomic-embed-text`, and change `embeddings.baseUrl` in `config.yaml` if Ollama is not at that address from where the app runs. See [Configuration](/docs/reference/configuration/).

## Other providers

OpenAI, Anthropic, Azure OpenAI and OpenAI-compatible gateways are also supported. See [Model providers](/docs/settings/model-providers/). Read the data note there first if you are choosing a remote provider: your prompts go to that service.
