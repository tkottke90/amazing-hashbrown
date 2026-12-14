---
title: Provider options
order: 9
updated: 2026-12-14
---

Every option a provider entry in `config.yaml` accepts, with where to set it in the app. Sections below group them by who they apply to.

## Options every provider type accepts

| Option    | In the app                    | What it does                                                                                                                                |
| --------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`    | **Name**                      | The provider's unique name. Other settings refer to it by this name, so it cannot be changed in the app once created.                       |
| `type`    | **Type**                      | One of `ollama`, `openai`, `anthropic`, `azure-openai`, `openai-compatible`.                                                                |
| `headers` | **Custom headers**            | Extra HTTP headers sent with every request this provider makes. An explicit header here wins over one the provider's own sign-in would set. |
| `models`  | **Settings → Model settings** | Per-model overrides for pricing and sampling. A model entry is matched on the exact model id, with no prefix matching.                      |

## Connection options

| Option           | In the app                  | What it does                                                                                                                                      |
| ---------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `baseUrl`        | **Base URL**                | Where the provider is. In the app, the model list needs it for every type except `anthropic`. Not used by `azure-openai`.                         |
| `apiKey`         | **API key**                 | The key for `ollama`, `openai`, `anthropic` and `openai-compatible` (in `apiKey` mode). Use `${ENV_VAR}` to read it from an environment variable. |
| `defaultModel`   | **Default model**           | The model used when a request does not choose one.                                                                                                |
| `maxConcurrency` | **Max concurrent requests** | How many requests may run against the provider at once. Default 1; `-1` is unlimited. Not shown in the app for `azure-openai`.                    |
| `timeoutMs`      | not in the app              | Bounds one outbound call to the model, not a whole multi-step turn.                                                                               |

## Sampling defaults

These are the defaults every model on the provider falls back to when it has no override of its own. They are set in `config.yaml`; per-model values are under **Settings → Model settings**. They do nothing unless you set them.

| Option        | What it does                                                                                 |
| ------------- | -------------------------------------------------------------------------------------------- |
| `temperature` | Sampling temperature.                                                                        |
| `topP`        | Nucleus sampling cutoff.                                                                     |
| `seed`        | Fixed seed. Sent only to `ollama` and `openai`-style providers; Anthropic's API has no seed. |

## Ollama-only options

| Option          | What it does                                                                                    |
| --------------- | ----------------------------------------------------------------------------------------------- |
| `numCtx`        | Context window in tokens. Ollama picks a default from GPU memory, which may not suit the model. |
| `topK`          | Top-K sampling.                                                                                 |
| `repeatPenalty` | Penalty applied to repeated tokens.                                                             |

## OAuth2 options

For `azure-openai`, and for `openai-compatible` when `authMode` is `oidc`:

| Option     | In the app                             | What it does                                                                                                                                  |
| ---------- | -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `authMode` | **Auth mode** (OpenAI-compatible only) | `apiKey` or `oidc`.                                                                                                                           |
| `auth`     | **Client Credentials**                 | A block with `tokenUrl`, `clientId`, `clientSecret`, `scope` and `grantType`. `grantType` defaults to `client_credentials` and is sent as is. |

## Azure OpenAI options

| Option           | In the app          | What it does                                               |
| ---------------- | ------------------- | ---------------------------------------------------------- |
| `endpoint`       | **Endpoint**        | The URL of your Azure resource.                            |
| `deploymentName` | **Deployment name** | The deployment to call. It is this provider's one "model". |
| `apiVersion`     | **API version**     | The Azure API version string.                              |
