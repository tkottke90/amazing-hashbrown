---
title: Add an OpenAI provider
order: 3
updated: 2026-12-14
---

The `openai` type sends your prompts to OpenAI's API. Your prompts, and any wiki content or tool results in them, leave your machine. See [Your data stays yours](/docs/concepts/your-data/).

## Add the provider

#### In the app

1. Open **Settings → Model providers**.
2. In the **Providers** card, select **Add provider**.
3. Enter a **Name**, which must be unique.
4. Set **Type** to `openai`.
5. Enter the **Base URL**. The model list is read from this address, so it has to be filled in before models appear.
6. Enter your **API key**. The app saves it to `config.yaml`. When you reopen the form the field is blank; leave it blank to keep the saved key.
7. Choose a **Default model** from the list.
8. Select **Add provider**, then **Save changes**.

#### In config.yaml

```yaml
providers:
  - name: openai
    type: openai
    apiKey: ${OPENAI_API_KEY}
    defaultModel: gpt-4.1-mini
```

`${OPENAI_API_KEY}` reads the key from an environment variable, so it is not stored in the file. Pass the variable to the container with `-e OPENAI_API_KEY=...`.

## Use a different endpoint

To point the `openai` type at another address, set `baseUrl`. For a service that only imitates the OpenAI format, or that signs in with OAuth2 instead of a key, use the [OpenAI-compatible type](/docs/settings/model-providers/add-an-openai-compatible-provider/).
