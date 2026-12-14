---
title: Model settings
order: 5
updated: 2026-12-14
---

**Settings → Model settings** holds per-model overrides: what a model costs and how it samples. Use it when one model on a provider needs different pricing or sampling from the rest. Each entry belongs to a provider you have already added. See [Model providers](/docs/settings/model-providers/) first.

![The Model settings page listing a model entry for Ollama and one for Anthropic](/img/docs/settings-model-settings-light.png 'Settings → Model settings. Each entry overrides pricing or sampling for one model.')

## What an entry sets

| Field in the app                | `config.yaml` key                   | What it does                                                                                                                                 |
| ------------------------------- | ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| **Model**                       | `id`                                | The exact model id. Matched exactly, with no prefix matching.                                                                                |
| **Input cost**, **Output cost** | `inputPricePerM`, `outputPricePerM` | Price per million tokens, used for cost estimates. The unit toggle switches the field between `1k` and `1M` tokens; it is saved per million. |
| **Temperature**, **Top P**      | `temperature`, `topP`               | Sampling. Empty means the provider default.                                                                                                  |
| **Seed**                        | `seed`                              | Fixed seed. Sent to `ollama` and `openai`-style providers only; Anthropic has no seed.                                                       |
| **Context size**                | `numCtx`                            | Ollama only. Context window in tokens.                                                                                                       |
| **Top K**, **Repeat penalty**   | `topK`, `repeatPenalty`             | Ollama only.                                                                                                                                 |

## Add a model entry

#### In the app

1. Open **Settings → Model settings**.
2. In the **Model settings** card, select **Add model**. The button is disabled until you have a provider.
3. Under **Model**, choose **Select provider/model…** and pick a provider and model.
4. Fill in only the fields you want to override. Leave the rest empty.
5. Save the dialog, then select **Save changes**.

#### In config.yaml

Entries live under the provider, in its `models` list.

```yaml
providers:
  - name: local
    type: ollama
    baseUrl: http://localhost:11434/v1
    models:
      - id: llama3.1:8b
        temperature: 0.2
        numCtx: 16384
```

## Edit or remove an entry

#### In the app

1. In the **Model settings** card, select **Edit** on a row. The model cannot be changed, only its values.
2. To remove an entry, select **Delete** on its row.
3. Select **Save changes**.

#### In config.yaml

Edit or delete the item in the provider's `models` list.

## Legacy cost entries

If an older `costs` section is in your `config.yaml`, the page shows **Legacy cost entries no longer used for pricing** and lists the names. Costs are no longer read from there. Copy the prices into a model entry above to keep cost estimates accurate.
