---
title: MCP servers
order: 8
updated: 2026-12-14
---

An MCP server gives the agent extra tools and resources, such as a code host, a database or a browser. **Settings → MCP Servers** lists the servers you have added. Each server is either a program the app starts ([stdio](/docs/settings/mcp-servers/add-a-stdio-server/)) or a remote endpoint it connects to ([HTTP](/docs/settings/mcp-servers/add-an-http-server/)).

An MCP server is code you choose to run, or a service you choose to send tool calls to. Add only servers you trust. An HTTP server receives whatever the agent passes to its tools.

![The MCP Servers settings page with a local stdio server and a remote HTTP server](/img/docs/settings-mcp-servers-light.png 'Settings → MCP Servers. Each row has an Enable switch, Edit and Remove.')

## The server list

The **MCP Servers** card has one row per server, with its transport, an **Enable** switch, **Check**, **Edit** and **Remove**. A row reads **Not checked** until you select **Check**, which tries the connection and shows how many tools the server offers, or the error.

1. Open **Settings → MCP Servers**.
2. Use the switch on a row to enable or disable a server.
3. Select **Edit** to open the server's drawer, **Add server** to add one.
4. Select **Remove** to delete a server. You are asked to confirm, and it cannot be undone.

These changes apply straight away. They do not use the page's **Save changes**.

## Where servers are stored

Server definitions are kept in a file, `mcp.json`, in the MCP config directory (`mcpConfigDir`, default `./mcp`; see [Storage](/docs/settings/storage/)). The app edits it for you. You can also edit it by hand.

## Test a server

In the server's drawer, select **Test connection**. It lists the **Tools** and **Resources** the server exposes, or shows the error. Once a server is saved and enabled, its tools appear in [Settings → Tools](/docs/settings/tools/) with an **MCP** source.
