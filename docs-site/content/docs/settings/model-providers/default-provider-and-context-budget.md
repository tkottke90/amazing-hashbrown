---
title: Default provider and context budget
order: 7
updated: 2026-12-14
---

The **Default provider** card, at the bottom of **Settings → Model providers**, holds two settings: which provider a request uses when it does not choose one, and how much history the model sees at once.

## Choose the default provider

#### In the app

1. Open **Settings → Model providers**.
2. In the **Default provider** card, choose a provider from the **Default provider** list. It lists the providers you have added.
3. Select **Save changes**. The provider's row in the **Providers** card now shows a **Default** badge.

#### In config.yaml

```yaml
defaultProvider: local
```

If you leave `defaultProvider` out, the first provider in the list is used.

## Set the context budget

The **Context budget (tokens)** field sets how much of a chat turn's history the model sees at once. Lower it for a smaller local model; raise it for a larger cloud model. The smallest value accepted is 4000 and the default is 32000.

#### In the app

1. In the **Default provider** card, change **Context budget (tokens)**.
2. Select **Save changes**.

#### In config.yaml

```yaml
chat:
  contextWindow:
    maxTokens: 32000
```

For why a larger window is not always better, see [Context is scarce](/docs/concepts/context-is-scarce/).
