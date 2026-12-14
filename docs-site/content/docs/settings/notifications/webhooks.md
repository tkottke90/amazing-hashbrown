---
title: Webhooks
order: 1
updated: 2026-12-14
---

The webhook lets another program create a task by sending a `POST` request. Use it to turn an alert, a script or a form into a task on your board. The **Webhooks** card in **Settings → Notifications** shows the URL and a **Copy** button. Requests must carry an [API key](/docs/settings/notifications/api-keys/) as a bearer token.

## Send a request

```bash
curl -X POST http://localhost:3000/api/v1/webhooks/tasks \
  -H "Authorization: Bearer $KEY" \
  -H "Content-Type: application/json" \
  -d '{"title": "Check the nightly backup"}'
```

Use the URL the card shows, which uses your own host and port. A missing or wrong key gets a `401` response.

## What the request can set

| Field or header  | Where  | What it does                                                        |
| ---------------- | ------ | ------------------------------------------------------------------- |
| `title`          | body   | Required. The task's title.                                         |
| `description`    | body   | Optional. More detail.                                              |
| `assignedTo`     | body   | `user` (default) or `agent`.                                        |
| `status`         | body   | `pending` or `ready`.                                               |
| `X-Workspace-Id` | header | The workspace to put the task in. An unknown workspace is rejected. |

## When a task runs on its own

A task runs without you only when the request names a valid workspace, sets `assignedTo` to `agent` and sets `status` to `ready`. Any other combination only creates the task. This is deliberate: a webhook cannot start the agent by accident.

## Rate limit

The webhook allows 60 requests a minute from one address by default. Change it with `webhookRateLimitPerMinute` in `config.yaml`.

```yaml skip
webhookRateLimitPerMinute: 60
```
