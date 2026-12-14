---
title: Model providers
order: 1
updated: 2026-12-14
redirectFrom:
  - /docs/guides/configure-providers/
---

A provider is a model backend the app sends your prompts to. You manage them under **Settings → Model providers**, or in the `providers` list in `config.yaml`. A fresh install has none, so connect one before you chat.

**Before you pick a remote provider:** your prompts, and any wiki content or tool results in them, are sent to that service. See [Your data stays yours](/docs/concepts/your-data/).

## The Model providers screen

The screen has three cards. **Providers** lists each provider with its type, a **Default** badge on the default one, and its default model (for Azure OpenAI, its deployment name). **Favorites** pins provider and model pairs. **Default provider** sets which provider a request uses when it does not choose one, and the context budget.

![The Model providers settings page with an Ollama and an Anthropic provider, one favorite and the default provider](/img/docs/settings-model-providers-light.png 'Settings → Model providers. Providers, favorites and the default provider are edited here and saved together.')

Edits are not applied as you type. A bar at the bottom of the screen shows **Discard** and **Save changes**; nothing is saved until you choose **Save changes**.

## Provider types

The **Type** field offers five types. Each has its own page.

- [Ollama](/docs/settings/model-providers/add-an-ollama-provider/): self-hosted, no API key for a default install.
- [OpenAI](/docs/settings/model-providers/add-an-openai-provider/)
- [Anthropic](/docs/settings/model-providers/add-an-anthropic-provider/)
- [Azure OpenAI](/docs/settings/model-providers/add-an-azure-openai-provider/): addressed by deployment, signs in with OAuth2 client credentials.
- [OpenAI-compatible](/docs/settings/model-providers/add-an-openai-compatible-provider/): any service that speaks the OpenAI request format, such as an in-house gateway.

## Edit or change a provider

Select **Edit** on a provider's row. The **Name** is fixed once the provider exists, because other settings refer to it by name. The API key field is blank when you reopen the form; leave it blank to keep the saved key.

A provider that signs in with OAuth2 (Azure OpenAI, or an OpenAI-compatible provider in OIDC mode) also has a **Revoke token** button on its row. It discards the cached access token, and the provider signs in again on its next use.

## Related pages

- [Default provider and context budget](/docs/settings/model-providers/default-provider-and-context-budget/)
- [Favorite models](/docs/settings/model-providers/favorite-models/)
- [Provider options](/docs/settings/model-providers/provider-options/): every option a provider accepts.
- [Configuration](/docs/reference/configuration/): the whole `config.yaml` at a glance.
