---
title: Tools
order: 7
updated: 2026-12-28
---

A tool is an action the agent can ask the app to perform, such as searching the wiki, fetching a page or running a command. If that is new to you, read [Tools](/docs/concepts/tools/) first: it explains how tool calls work and how to decide which tools to give the agent.

**Settings → Tools** lists every tool the agent can call, whether built in or provided by an [MCP server](/docs/settings/mcp-servers/). Use it to see what exists, switch tools on or off, and open a tool to change how it behaves. See [Tool settings](/docs/settings/tools/tool-settings/) for what each tool's drawer holds.

![The Tools settings page listing the tools the agent can use, with a search box and a status filter](/img/docs/settings-tools-light.png 'Settings → Tools. Select a row to open that tool’s drawer. MCP tools show an MCP source.')

## Find a tool

The **Tool Access** card shows a count in its title, then one row per tool with its **Name**, **Description** and **Source**. **Source** is **Built-in**, or **MCP** followed by the server's name, for example **MCP · notes-files**. An MCP row also has a dot that shows whether the server is connected.

1. Open **Settings → Tools**.
2. Type in **Search tools** to filter by name or description.
3. Use the status filter to show enabled tools (the default), disabled tools or all.
4. Select **Refresh** to reload the list, including the tools MCP servers currently offer. This reconnects to every server, so a tool call the agent is making through one at that moment can fail.

Disabled tools show **(disabled)** next to their name and are dimmed.

## Turn a tool on or off

Open a tool's row to get its drawer, then use **Enabled**. Some tools are always on and show **Always on** instead of a switch. A tool gated by a skill is controlled by that skill and cannot be changed here.

#### In the app

1. Select the tool's row.
2. Switch **Enabled** and select **Save**. The change applies at once. It does not wait for the page's **Save changes**.

#### In config.yaml

Each tool has an optional entry under `tools`, keyed by the tool's id.

```yaml
tools:
  web_fetch:
    enabled: false
```
