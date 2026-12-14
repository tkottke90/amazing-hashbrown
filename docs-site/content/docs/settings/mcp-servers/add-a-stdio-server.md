---
title: Add a stdio server
order: 1
updated: 2026-12-14
---

A stdio server is a program on your machine. The app starts it with a command and talks to it over standard input and output. Most community MCP servers work this way.

## Steps

#### In the app

1. Open **Settings → MCP Servers** and select **Add server**.
2. Enter a **Name**.
3. Set **Transport** to stdio.
4. Enter the **Command** to run, such as `npx`.
5. Enter **Arguments (one per line)**.
6. Optionally set a **Working directory** and **Environment variables** (**Add env var**).
7. Turn on **Restart on failure** if the app should restart the program when it exits.
8. Select **Test connection** to check it starts and see its tools.
9. Select **Add server**.

#### By hand

The same server as it appears in `mcp.json`. The `restart` options are `enabled`, `maxAttempts` and `delayMs`.

```json
{
  "mcpServers": {
    "filesystem": {
      "transport": "stdio",
      "enabled": true,
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-filesystem", "/home/me/notes"],
      "env": {},
      "restart": { "enabled": true, "maxAttempts": 3, "delayMs": 1000 }
    }
  }
}
```

The program runs with your user's permissions. Give it only the directories and secrets it needs.
