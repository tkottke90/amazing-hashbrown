---
title: Favorite models
order: 8
updated: 2026-12-14
---

A favorite pins a provider and model pair to the top of the model menu in the chat input, so you can switch without searching a long list.

## Add a favorite

#### In the app

1. Open **Settings → Model providers**.
2. In the **Favorites** card, select **Add favorite**. The button is disabled, and reads **No providers available**, until you have added a provider.
3. In the **Model** menu, pick a provider and model.
4. Select **Add favorite**, then **Save changes**.

#### In config.yaml

```yaml
favoriteModels:
  - provider: local
    model: llama3
  - provider: anthropic
    model: claude-sonnet-4-6
```

The order of the list is the order the favorites appear in. An entry that names a provider that does not exist is kept, not treated as an error.

## Remove a favorite

In the **Favorites** card, select the trash button on the favorite's row (its label is `Remove` followed by the provider and model), then **Save changes**.

## The Unavailable badge

A favorite shows **Unavailable** when its model is not in that provider's current model list, for example because the model was removed from the provider. The favorite is not deleted; remove it yourself if you no longer need it.
