---
title: Add an Ollama provider
order: 2
updated: 2026-12-14
---

Ollama runs models on your own hardware, so a default install needs no API key and your prompts stay on your network. Install Ollama and pull a model first, for example `ollama pull llama3`.

## Add the provider

#### In the app

1. Open **Settings → Model providers**.
2. In the **Providers** card, select **Add provider**.
3. Enter a **Name**. It must be unique, and it cannot be changed later.
4. Leave **Type** as `ollama`.
5. Enter the **Base URL** of your Ollama server, for example `http://localhost:11434`. The model list is read from this address, so the field has to be filled in before models appear.
6. Choose a **Default model** from the list. If the list is empty, check the Base URL and select the refresh button next to the field (**Refresh model list**).
7. Set **Max concurrent requests** if you need to. The default is 1, and local engines such as Ollama typically handle one request at a time well.
8. Select **Add provider**, then **Save changes** in the bar at the bottom of the screen.

![The Add provider dialog with the Ollama type selected and a name and base URL filled in](/img/docs/settings-provider-add-light.png 'The Add provider dialog. Choosing a different type changes which fields it asks for.')

#### In config.yaml

```yaml
providers:
  - name: local
    type: ollama
    baseUrl: http://localhost:11434
    defaultModel: llama3
```

Restart the container after editing the file by hand.

## Reach Ollama from Docker

If the app runs in Docker and Ollama runs on the host, `localhost` inside the container is the container itself. Use `http://host.docker.internal:11434` as the Base URL. On Linux you may need to add `--add-host=host.docker.internal:host-gateway` to `docker run`, or use the host's address on your network.

## Ollama-only options

Ollama also accepts `numCtx` (context window in tokens), `topK` and `repeatPenalty`. Ollama picks a default context size from your GPU memory, which may not suit the model, so set `numCtx` yourself when it matters. They are not in the add-provider form; set them in `config.yaml`. See [Provider options](/docs/settings/model-providers/provider-options/).
