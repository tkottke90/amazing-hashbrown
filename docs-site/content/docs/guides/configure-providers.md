---
title: Configure providers
section: Guides
order: 1
---

Providers live in the `providers` list in `config.yaml`, and you can also edit them under **Settings → Model providers**. Each entry needs a unique `name`. `defaultProvider` names the one used when a request does not choose one; if you leave it out, the first entry is used.

**Before you pick a remote provider:** your prompts, and any wiki content or tool results in them, are sent to that service. See [Your data stays yours](/docs/concepts/your-data/).

## Ollama

Self-hosted. No API key for a default install.

```yaml
providers:
  - name: local
    type: ollama
    baseUrl: http://localhost:11434
    defaultModel: llama3
```

Ollama also accepts `numCtx` (context window in tokens), `topK` and `repeatPenalty`. Ollama picks a default context size from your GPU memory, which may not suit the model, so set `numCtx` yourself when it matters.

## OpenAI

```yaml
- name: openai
  type: openai
  apiKey: ${OPENAI_API_KEY}
  defaultModel: gpt-4.1-mini
```

## Anthropic

```yaml
- name: anthropic
  type: anthropic
  apiKey: ${ANTHROPIC_API_KEY}
  defaultModel: claude-sonnet-4-6
```

Use `${ENV_VAR}` so the key is not stored in the file, and pass the variable to the container with `-e`.

## OpenAI-compatible gateways

For a service that speaks the OpenAI request format, such as an in-house gateway:

```yaml
- name: gateway
  type: openai-compatible
  baseUrl: https://llm.example.internal/v1
  defaultModel: my-model
  authMode: apiKey
  apiKey: ${GATEWAY_KEY}
```

Set `authMode: oidc` and supply an `auth` block instead of `apiKey` when the gateway authenticates with OAuth2 client credentials. The `auth` block takes `tokenUrl`, `clientId`, `clientSecret`, `scope` and `grantType`. Access tokens are held in memory only and refreshed before they expire.

## Azure OpenAI

Azure is addressed by deployment, not by model name, and authenticates with OIDC client credentials:

```yaml
- name: azure
  type: azure-openai
  endpoint: https://my-resource.openai.azure.com
  deploymentName: my-deployment
  apiVersion: 2024-10-21
  auth:
    tokenUrl: https://login.microsoftonline.com/TENANT/oauth2/v2.0/token
    clientId: ${AZURE_CLIENT_ID}
    clientSecret: ${AZURE_CLIENT_SECRET}
    scope: https://cognitiveservices.azure.com/.default
```

Replace `TENANT` and the other values with your own. Check `apiVersion` against what your Azure resource supports.

## Per-model settings

A provider can list `models` to override sampling settings or set prices per model. A model entry is matched on the exact model id, with no prefix matching.

```yaml
models:
  - id: gpt-oss:20b
    temperature: 1
    numCtx: 16384
```

A bad value on one model entry drops only that entry, not the whole provider.

## Concurrency and timeouts

`maxConcurrency` limits simultaneous requests to a provider (default 1, `-1` for unlimited), which matters for a single local GPU. `timeoutMs` bounds one outbound call.

## Favorites

Pin the provider and model pairs you use most to the top of the chat input's provider menu with `favoriteModels`, or under **Settings → Model providers → Favorites**.

Full field reference: [Configuration](/docs/reference/configuration/).
