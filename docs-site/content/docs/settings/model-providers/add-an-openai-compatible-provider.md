---
title: Add an OpenAI-compatible provider
order: 6
updated: 2026-12-14
---

The `openai-compatible` type is for a service that speaks the OpenAI request format, such as an in-house LLM gateway. Unlike the plain `openai` type, it can authenticate with either an API key or OAuth2 client credentials (OIDC). Prompts go to whatever address you give it. See [Your data stays yours](/docs/concepts/your-data/).

## Add the provider with an API key

#### In the app

1. Open **Settings → Model providers**.
2. In the **Providers** card, select **Add provider**.
3. Enter a **Name**, which must be unique.
4. Set **Type** to `OpenAI-compatible`.
5. Enter the **Base URL**, for example `https://llm.example.internal/v1`.
6. Leave **Auth mode** as `API key` and enter the **API key**.
7. Choose a **Default model** from the list.
8. Select **Add provider**, then **Save changes**.

#### In config.yaml

```yaml
providers:
  - name: gateway
    type: openai-compatible
    baseUrl: https://llm.example.internal/v1
    defaultModel: my-model
    authMode: apiKey
    apiKey: ${GATEWAY_KEY}
```

## Add the provider with OIDC

Use this when the gateway authenticates with OAuth2 client credentials.

#### In the app

1. Follow the steps above up to the **Base URL**.
2. Set **Auth mode** to `OIDC Client Credentials`.
3. Under **Client Credentials**, enter the **Token URL**, **Client ID**, **Client secret** and **Scope**.
4. Select **Get/refresh token** to check the credentials before you save.
5. Choose a **Default model**, select **Add provider**, then **Save changes**.

#### In config.yaml

```yaml
providers:
  - name: gateway
    type: openai-compatible
    baseUrl: https://llm.example.internal/v1
    defaultModel: my-model
    authMode: oidc
    auth:
      tokenUrl: https://idp.example.internal/oauth2/token
      clientId: ${GATEWAY_CLIENT_ID}
      clientSecret: ${GATEWAY_CLIENT_SECRET}
      scope: llm.invoke
```

An `apiKey` is required when `authMode` is `apiKey`, and `auth` is required when it is `oidc`. The `auth` block also takes `grantType`, which defaults to `client_credentials`. Access tokens are kept in memory only and refreshed before they expire. **Revoke token** on the provider's row discards the cached token.

## Send extra headers

Every provider type accepts custom headers, sent with each request it makes. See [Provider options](/docs/settings/model-providers/provider-options/).
