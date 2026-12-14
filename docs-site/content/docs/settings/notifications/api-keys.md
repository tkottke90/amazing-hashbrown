---
title: API keys
order: 2
updated: 2026-12-14
---

An API key lets another program call the [webhook](/docs/settings/notifications/webhooks/) that creates tasks. Keys are managed in the **API Keys** card of **Settings → Notifications**. These changes apply straight away. They do not use **Save changes**.

## Create a key

1. In the **API Keys** card, type a name in **Key name**, such as the name of the program that will use it.
2. Select **New key**.
3. In the **Your new API key** dialog, copy the key. It is shown once, and you cannot see it again.

Each key is listed with its name and the date it was created.

## Rotate a key

Select **Rotate** on a key to replace it. You are asked to confirm. The old key stops working immediately, and the new one is shown once. Update whatever uses the key before you close the dialog.

## Revoke a key

Select **Revoke** on a key and confirm. The key stops working and cannot be restored. Make a new one if you need access again.

Treat a key like a password. Anyone who has one can create tasks on your instance. Because the API itself has no sign-in, keep the app off networks you do not trust. See [Your data](/docs/concepts/your-data/).
