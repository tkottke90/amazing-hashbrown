---
title: Add an HTTP server
order: 2
updated: 2026-12-28
---

An HTTP server is a remote MCP endpoint. The app connects to its URL. Tool calls and their arguments are sent to that service, so see [Your data](/docs/concepts/your-data/) before adding one you do not run yourself.

## Steps

#### In the app

1. Open **Settings → MCP Servers** and select **Add server**.
2. Enter a **Name**.
3. Set **Transport** to `http`, or `sse` for a server that uses server-sent events.
4. Enter the **URL**, for example `https://example.com/mcp`.
5. If the server needs a bearer token, select **Add Authorization** and paste the token. The app adds `Bearer ` for you. For any other key, select **Add header**.
6. Turn on **Reconnect on failure** if the app should reconnect after a dropped connection.
7. Select **Test connection** to see its tools.
8. Select **Add server**.

The server's tools appear in the Tool list as soon as you save; no restart is needed. If the app cannot reach the server within 15 seconds, it is saved anyway and you can retry with **Refresh** under **Settings → Tools**.

#### By hand

In `mcp.json`, the `reconnect` options are `enabled`, `maxAttempts` and `delayMs`. The `transport` is `http` or `sse`.

```json
{
  "mcpServers": {
    "docs-search": {
      "transport": "http",
      "enabled": true,
      "url": "https://example.com/mcp",
      "headers": { "Authorization": "Bearer <your-key>" },
      "reconnect": { "enabled": true, "maxAttempts": 3, "delayMs": 1000 }
    }
  }
}
```

Headers are stored in `mcp.json` as plain text. Keep that file out of source control.
