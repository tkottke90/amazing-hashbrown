# MCP server tool defaults — enable/disable all

## Problem

Tool enablement is per tool: `config.yaml` `tools.<serverSlug>:<toolName>.enabled`,
defaulting to `true`. A user who wants only a few tools from an MCP server
must disable every other tool by hand, and any tool the server adds later
arrives enabled again. This is tedious and has to be repeated.

## Goals

- One action to enable or disable every tool of an MCP server.
- A standing per-server default so tools discovered later follow it.
- Explicit per-tool overrides keep working and keep winning over the default.

## Non-goals

- Resources and resource templates. They have no enable/disable concept
  today; making them toggleable is a separate feature.
- Changing `@tkottke90/tools-manager` or the `McpServerConfig` type (external
  package).
- Changing built-in, wiki or skill tool behaviour.
- Any change to LLM-facing behaviour (no eval scenario needed — only which
  tools are bound changes, already covered by enabled-tool filtering).

## Model

One mechanism: a per-server default plus per-tool exceptions.

**Storage.** New `config.yaml` section:

```yaml
mcpToolDefaults:
  <serverSlug>:
    enabled: false # fallback for tools with no explicit tools.<id>.enabled
```

Schema lives next to `ToolsConfigSchema` in `api/src/config/env.ts`
(`McpToolDefaultsSchema`, record of slug to `{ enabled: boolean }`), exposed as
`env.mcpToolDefaults`. Absent section or slug means "enabled", so existing
installs behave exactly as before.

**Resolution.** In `resolveToolSettings` (`api/src/agents/tool-config.ts`), for
`category === 'mcp'` tools only:

1. explicit `tools.<id>.enabled`
2. else `mcpToolDefaults.<mcpServerSlug>.enabled`
3. else `true`

`alwaysOn` and non-MCP categories are untouched. The server slug comes from
the tool row's `mcpServer`, using the same slugging the display id already
uses (`<serverSlug>:<toolName>`). Callers pass the defaults map as an optional
parameter alongside `toolsConfig`, defaulting to `env.mcpToolDefaults`, matching
the existing testability pattern.

MCP discovery (`recordMcpDiscoveryResult`) is unchanged: it never touches
`enabled`, so a newly discovered tool simply resolves through the new fallback.

**Bulk actions.** "Enable all" / "Disable all" set the server default and clear
the `enabled` key from every `tools.<serverSlug>:*` entry. They do not write
one override per tool (no `config.yaml` bloat). Other fields on those entries
(`instructions`, `cacheable`, `cacheTtlMs`, `description`, `defaultInclude`)
are preserved; an entry left empty after clearing is removed.

The standing-default switch ("New tools on/off") changes only
`mcpToolDefaults`, never existing overrides.

## API

`PATCH /api/v1/mcp-servers/:name/tool-defaults`

```ts
{ enabled: boolean; resetOverrides?: boolean }
```

- `resetOverrides: true` is the bulk action; omitted/false is the standing
  switch.
- Returns `{ enabled: boolean; resetCount: number }` where `resetCount` is how
  many explicit `enabled` overrides were cleared.
- `:name` is the configured server name; the handler converts it to the slug
  (`slugifyServerName`, from `@tkottke90/tools-manager`) for the
  `mcpToolDefaults` key and the `tools.<slug>:*` prefix match.
- 404 if the server name is not configured; 400 on a malformed body.
- Does not require the server to be reachable — it only edits config.

Implemented as a plain Express-agnostic handler
`setMcpToolDefaultsHandler(manager, name, body, configDir, reload)` in
`api/src/routes/v1/mcp-servers.handlers.ts` returning `HandlerResult<T>`
(per `api/AGENTS.md`); the route stays thin wiring. The resolver derives the
slug from the display-id prefix (`<slug>:<tool>`), not from the raw server name. Writes via the existing
`readConfigYaml` / `mergeConfigYaml` + `reload()` path used by
`tool-settings.handlers.ts`.

The MCP server list response gains `toolDefault: { enabled: boolean }` only.
The counts the status line needs are derived client-side from the existing
tool-settings list (`GET /api/v1/tool-settings`, which reads the SQLite cache
and never connects to servers), filtered by each item's `mcpServer`.

## UI

All in `ui/src/pages/settings/mcp-servers-panel.tsx` (the Tool Access table has
no per-server grouping, so a bulk action there would be ambiguous).

- Inline controls on each server row (no menu, so they are visible and
  testable without a popover): **Enable all**, **Disable all**, and a
  **New tools** on/off switch.
- Enable all / Disable all show a confirm dialog stating how many tools will
  change state and that individual tool choices will be reset (the UI cannot
  tell an explicit override from an inherited value, so it counts tools whose
  resolved `enabled` differs from the target).
- Status line: "Connected — N tools, M enabled"; when new tools are off it also
  shows "New tools off", so a server with zero enabled tools does not look
  broken.
- `tool-access-table.tsx`: the Source column shows the server name for MCP
  tools (e.g. `MCP · playwright`) so the effect of a bulk action is visible.
- Failed writes show an error toast and leave the prior UI state.

## Testing

Developer tests (Mocha, per `AGENTS.md`):

- Resolver precedence: explicit override beats server default beats `true`;
  built-in and `alwaysOn` tools ignore `mcpToolDefaults`. `[unit]`
- A tool discovered on a "new tools off" server resolves as disabled. `[orchestration]`
- Handler: standing switch writes only `mcpToolDefaults`; bulk action also
  clears only `enabled` on that server's entries, preserving other fields and
  other servers' entries; 404 for an unknown server; 400 for a bad body;
  `resetCount` is accurate. `[unit]`

UI (Jest): the confirm dialog shows the reset count; status line text for
enabled/total and "New tools off".

E2E (Playwright, `@user-workflow`, `page.route()` mocking): Disable all on a
server, then verify the row status line and that its tools show as disabled in
the Tool Access table.

## Docs

User-visible config and behaviour change, so in the same PR:

- Update the MCP page in `docs-site/content/docs` (read `docs-site/AGENTS.md`
  first) and run the `docs-recommendations` skill on the branch.
- Add `mcpToolDefaults` to the config reference snippets
  (`api/src/docs/docs-yaml-snippets.ts`) so
  `api/src/docs/docs-config-reference.test.ts` covers it.
- Re-run `npm run docs:screenshots` if the MCP Servers screen is captured.

## Risks

- Bulk actions discard earlier individual choices; mitigated by the confirm
  dialog with the count.
- A new server set to "new tools off" shows zero usable tools until the user
  opts some in; mitigated by the explicit status line.
