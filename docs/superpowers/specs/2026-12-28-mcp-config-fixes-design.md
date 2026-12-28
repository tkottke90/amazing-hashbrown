# MCP configuration fixes

Ships in one PR with the MCP resources and prompts spec.

## Problems

1. A newly configured MCP server's tools don't appear until a restart.
   - Saving only resets the client (`ToolsManager._resetMcpClient`). The `tool_settings` table is written only when a chat agent is built or on manual Refresh.
   - Chat and workspace agents are cached with their tools bound, and MCP changes never clear either cache.
   - `deleteMcpServerRows` is never called, and tools a server stops offering are never removed.
2. A bearer token requires typing `Bearer ` into a masked field.

## MCP refresh

One service function, `applyMcpChanges`, runs after create, patch (including enable/disable), delete and the Tool list's Refresh. It runs before the request returns:

1. Fetch every enabled server's tools (`refreshMcpTools`).
2. Reconcile `tool_settings` (below).
3. Clear the chat agent cache and every workspace agent cache.

A failed fetch never fails the save. The server is stored and shows as unreachable.

`ToolsManager` changes:

- Fetch servers in parallel, each with a 15 second timeout.
- Concurrent callers share one in-flight fetch. A fetch that started before a config change must not overwrite the newer result.
- `_resetMcpClient` clears server statuses as well as tools.

An agent build that started before the caches were cleared must not be cached.

### Reconciliation

| Server state                   | Its `tool_settings` rows                      |
| ------------------------------ | --------------------------------------------- |
| Connected                      | Insert new, delete ones no longer offered     |
| Unreachable                    | Keep, mark `unreachable`                      |
| Disabled                       | Keep, mark `disabled`                         |
| Removed through the app        | Delete                                        |
| Absent from a non-empty config | Delete (cleans up rows left by past removals) |

- `disabled` rows are left out of `listResolvedToolSettings`, so neither the Tool list nor agents see them.
- The "non-empty" guard matters: an unreadable `mcp.json` loads as an empty config and must not wipe every row.
- Deleting a row also deletes its per-thread selections (cascade). `config.yaml` settings are untouched.

## Authorization header

- `McpHeaderList` composes `KeyValueList`, which stays generic and gains only a slot for extra buttons.
- "+ Add Authorization" sits beside "+ Add header" and adds one `Authorization: Bearer [token]` row. It is disabled while an `Authorization` header exists (any case).
- Stored format is unchanged: `Authorization: "Bearer <token>"`.
- The list response still masks the whole value and adds `bearerHeaders: string[]`, naming headers whose stored value starts with `Bearer `. Those render in the Authorization row. Other schemes render as generic rows.
- An untouched token is sent as the mask, which restores the stored value. A changed token is sent as `Bearer <token>`.
- A pasted leading `Bearer ` is stripped, ignoring case.
- An empty token, or a generic `Authorization` row beside the bearer row, blocks Save and Test connection with an inline message.

## Limits

- Saving during a running turn can fail that turn's MCP calls because old connections close. This is existing behaviour.
- Threads with a customised tool selection don't enable new tools automatically.

## Testing

- Unit: each reconciliation row, the timeout, the stale-fetch and stale-agent races, `bearerHeaders`, mask round-trip, header validation.
- E2E (`e2e/settings-mcp-servers.spec.ts`): a saved server's tools appear without reload; removal clears them; the Authorization row survives save and reopen.
- No eval scenarios: nothing changes what the model is told.

## Docs

Update `docs-site/content/docs/settings/mcp-servers/add-an-http-server.md`, and re-run `npm run docs:screenshots` if a captured screen changes.
