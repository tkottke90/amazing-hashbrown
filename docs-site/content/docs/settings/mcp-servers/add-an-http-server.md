---
title: Add an HTTP server
order: 2
updated: 2026-12-14
---

An HTTP server is a remote MCP endpoint. The app connects to its URL. Tool calls and their arguments are sent to that service, so see [Your data](/docs/concepts/your-data/) before adding one you do not run yourself.

## Steps

#### In the app

1. Open **Settings → MCP Servers** and select **Add server**.
2. Enter a **Name**.
3. Set **Transport** to `http`, or `sse` for a server that uses server-sent events.
4. Enter the **URL**, for example `https://example.com/mcp`.
5. Add **Headers** (**Add header**) if the server needs a key, such as an `Authorization` header.
6. Turn on **Reconnect on failure** if the app should reconnect after a dropped connection.
7. Select **Test connection** to see its tools.
8. Select **Add server**.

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
