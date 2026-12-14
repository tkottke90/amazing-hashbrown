---
title: Add an Anthropic provider
order: 4
updated: 2026-12-14
---

The `anthropic` type sends your prompts to Anthropic's API. Your prompts, and any wiki content or tool results in them, leave your machine. See [Your data stays yours](/docs/concepts/your-data/).

## Add the provider

#### In the app

1. Open **Settings → Model providers**.
2. In the **Providers** card, select **Add provider**.
3. Enter a **Name**, which must be unique.
4. Set **Type** to `anthropic`. The **Base URL** is optional for this type.
5. Enter your **API key**. The app saves it to `config.yaml`. When you reopen the form the field is blank; leave it blank to keep the saved key.
6. Choose a **Default model** from the list.
7. Select **Add provider**, then **Save changes**.

#### In config.yaml

```yaml
providers:
  - name: anthropic
    type: anthropic
    apiKey: ${ANTHROPIC_API_KEY}
    defaultModel: claude-sonnet-4-6
```

`${ANTHROPIC_API_KEY}` reads the key from an environment variable, so it is not stored in the file. Pass the variable to the container with `-e ANTHROPIC_API_KEY=...`.

## What this type does not support

Anthropic's API has no seed parameter, so a `seed` setting is not sent to this type. The Ollama-only options (`numCtx`, `topK`, `repeatPenalty`) do not apply either. See [Provider options](/docs/settings/model-providers/provider-options/).
