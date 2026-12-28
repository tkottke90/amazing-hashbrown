---
title: MCP servers
order: 8
updated: 2026-12-28
---

A [tool](/docs/concepts/tools/) is an action the agent can ask the app to perform. The app ships with built-in tools, and an MCP server is how you add more. An MCP server gives the agent extra tools, resources and prompts, such as a code host, a database or a browser. **Settings → MCP Servers** lists the servers you have added. Each server is either a program the app starts ([stdio](/docs/settings/mcp-servers/add-a-stdio-server/)) or a remote endpoint it connects to ([HTTP](/docs/settings/mcp-servers/add-an-http-server/)).

An MCP server is code you choose to run, or a service you choose to send tool calls to. Add only servers you trust. An HTTP server receives whatever the agent passes to its tools.

![The MCP Servers settings page with a local stdio server and a remote HTTP server](/img/docs/settings-mcp-servers-light.png 'Settings → MCP Servers. Each row has an Enable switch, tool controls, Edit and Remove.')

## The server list

The **MCP Servers** card has one row per server, with its transport, an **Enable** switch, **Check**, **Edit** and **Remove**. A row reads **Not checked** until you select **Check**, which tries the connection and shows how many tools the server offers, or the error. Under the name, each row also shows how many of the server's tools are enabled and has the controls for [enabling or disabling all of them](#enable-or-disable-all-of-a-servers-tools).

1. Open **Settings → MCP Servers**.
2. Use the switch on a row to enable or disable a server.
3. Select **Edit** to open the server's drawer, **Add server** to add one.
4. Select **Remove** to delete a server. You are asked to confirm, and it cannot be undone.

These changes apply straight away, with no restart. Disabling a server hides its tools, resources and prompts, and keeps your settings for them. Removing it deletes its tools from the list. They do not use the page's **Save changes**.

## Enable or disable all of a server's tools

Every tool a server offers is enabled until you turn it off. To keep only a few tools from a server with many, disable them all and then switch on the ones you want, instead of switching off each one.

Each server row has three controls for this:

- **Enable all** and **Disable all** set every tool of that server. You are asked to confirm, and the question says how many tools will change. This also clears any choice you made for an individual tool on that server, so a later **Disable all** does not leave stray exceptions behind.
- **New tools** decides whether a tool the server adds later, or one the app has not seen yet, starts enabled. **Disable all** turns it off and **Enable all** turns it on. You can switch it on its own, which leaves the tools you have already set as they are.

Next to the controls the row reads, for example, `2 of 5 tools enabled`. With **New tools** off it adds `New tools off`, so a server with no enabled tools does not look broken. The count comes from the list in [Settings → Tools](/docs/settings/tools/), so it reads `No tools discovered yet` until the app has fetched the server's tools; select **Refresh** there to fetch them. **Disable all** works before that too: tools found later start disabled.

To switch on a single tool afterwards, open it in [Settings → Tools](/docs/settings/tools/tool-settings/) and use **Enabled**. That choice wins over the server's default.

#### In the app

1. Open **Settings → MCP Servers**.
2. On the server's row, select **Disable all** and confirm.
3. Open **Settings → Tools**, search for the tools you want and switch each one on.

These changes apply straight away. They do not use the page's **Save changes**.

#### In config.yaml

The default for a server is stored under `mcpToolDefaults`, keyed by the server's name in lowercase with spaces and other symbols replaced by hyphens (`Home Notes` becomes `home-notes`). A tool's own `enabled` under `tools` takes priority over it.

```yaml
mcpToolDefaults:
  home-notes:
    enabled: false # tools of this server start disabled
tools:
  'home-notes:search_notes':
    enabled: true # except this one
```

See [Configuration](/docs/reference/configuration/#mcptooldefaults) for the key.

## Resources and prompts

A **resource** is a document or piece of data the server hosts. A **prompt** is a ready-made instruction the server offers, sometimes with blanks to fill in.

The agent can use both without any setup, through four built-in tools: **List MCP Resources**, **Read MCP Resource**, **List MCP Prompts** and **Get MCP Prompt**. You can switch each one off in [Settings → Tools](/docs/settings/tools/). Chats where you have chosen the tools yourself need them switched on there too.

You can also run a prompt yourself. See [Run an MCP prompt](/docs/chats/slash-commands/#run-an-mcp-prompt).

The text of a resource or prompt comes from the server and goes to the model, so a server you do not trust could use it to give the agent instructions.

## Where servers are stored

Server definitions are kept in a file, `mcp.json`, in the MCP config directory (`mcpConfigDir`, default `./mcp`; see [Storage](/docs/settings/storage/)). The app edits it for you. You can also edit it by hand.

## Test a server

In the server's drawer, select **Test connection**. It lists the **Tools**, **Resources** and **Prompts** the server exposes, or shows the error. Once a server is saved and enabled, its tools appear in [Settings → Tools](/docs/settings/tools/) with an **MCP** source.
