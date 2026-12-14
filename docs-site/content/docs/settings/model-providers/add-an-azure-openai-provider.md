---
title: Add an Azure OpenAI provider
order: 5
updated: 2026-12-14
---

Azure OpenAI is addressed by deployment, not by model name, and the app signs in with OAuth2 client credentials rather than an API key. The provider's single "model" is its deployment name, so there is no model list to fetch. Your prompts go to your Azure resource. See [Your data stays yours](/docs/concepts/your-data/).

## Add the provider

#### In the app

1. Open **Settings → Model providers**.
2. In the **Providers** card, select **Add provider**.
3. Enter a **Name**, which must be unique.
4. Set **Type** to `Azure OpenAI`.
5. Enter the **Endpoint** of your resource, for example `https://my-resource.openai.azure.com`.
6. Enter the **Deployment name** and the **API version**. Check the API version against what your Azure resource supports.
7. Under **Client Credentials**, enter the **Token URL**, **Client ID**, **Client secret** and **Scope**.
8. Select **Get/refresh token** to check the credentials against your identity provider before you save. The result appears beside the button.
9. Select **Add provider**, then **Save changes**.

#### In config.yaml

```yaml
providers:
  - name: azure
    type: azure-openai
    endpoint: https://my-resource.openai.azure.com
    deploymentName: my-deployment
    apiVersion: '2024-10-21'
    auth:
      tokenUrl: https://login.microsoftonline.com/TENANT/oauth2/v2.0/token
      clientId: ${AZURE_CLIENT_ID}
      clientSecret: ${AZURE_CLIENT_SECRET}
      scope: https://cognitiveservices.azure.com/.default
```

Replace `TENANT` and the other values with your own.

## How tokens are handled

The access token is kept in memory only and refreshed before it expires. It is never written to disk. **Revoke token** on the provider's row in Settings discards it, and the provider signs in again on its next use.

## Options this type does not show

The form has no **Max concurrent requests** field for this type. The other options in [Provider options](/docs/settings/model-providers/provider-options/) can still be set in `config.yaml`.
