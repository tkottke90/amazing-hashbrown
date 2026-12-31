# Plan: MCP configuration fixes, resources and prompts

Specs:

- `../specs/2026-12-28-mcp-config-fixes-design.md` (tasks 1–5)
- `../specs/2026-12-28-mcp-resources-prompts-design.md` (tasks 6–10)

One PR. Each task: failing tests first, then code, then `npm run build`, `npm run lint`,
`npx prettier --check .`, `npm test`, commit. Build comes first because workspace tests
import each other's `dist/`.

## 1. Tool manager: safe refetch

`lib/tools-manager/src/tools-manager.ts`, `internal/mcp-client.ts`.

- `fetchAllMcpTools` fetches servers in parallel, each raced against a 15 s timeout
  (injectable for tests). A timeout means `unreachable`. Close the timed-out client so a
  late connection doesn't linger.
- `_ensureMcpInitialized` keeps the in-flight promise and a generation number.
  `_resetMcpClient` bumps the generation and clears tools and statuses. A fetch from an
  older generation discards its result.

Tests: timeout; parallel fetch; concurrent callers fetch once; stale fetch discarded;
statuses empty after reset; removing the last server leaves nothing.

Commit: `fix(tools-manager): bound and serialize MCP fetches`

## 2. Reconciliation

- `api/src/services/tool-settings-store.ts`: `McpToolStatus` gains `disabled`. Replace
  `recordMcpDiscoveryResult` with `reconcileMcpTools(tools, statuses, configured)`,
  one transaction, following the spec's table. Skip the orphan sweep when `configured`
  is empty.
- `api/src/agents/mcp-tool-status.ts`: pass `manager.listMcpServers()` through.
- `api/src/agents/tool-config.ts`: `listResolvedToolSettings` drops `disabled` rows.
- `ui/src/services/tool-settings-api.ts`: add `disabled` to `ToolStatus`.

Tests: one per table row; empty config keeps rows; thread selections survive
unreachable and disabled, and cascade on delete.

Commit: `fix(api): reconcile MCP tool rows with configured servers`

## 3. `applyMcpChanges`

- New `api/src/services/apply-mcp-changes.ts`: refetch, reconcile, clear agent caches.
  Dependencies are injected. A fetch failure is logged, not thrown.
- `api/src/agents/chat-agent.ts`: add `invalidateAllWorkspaceChatAgents`, and a cache
  generation so a build that started before an invalidation is returned but not cached.
- `mcp-servers.handlers.ts`: create, patch and delete await it. Delete also calls
  `deleteMcpServerRows`, which covers removing the last server.
- `tool-settings.handlers.ts`: `refreshToolSettingsHandler` uses it.

Tests: each handler calls it; save succeeds when the fetch fails; stale build not cached.

Commit: `fix(api): apply MCP changes without a restart`

## 4. Authorization header

- `mcp-servers.handlers.ts`: list, create and patch responses add `bearerHeaders`.
- `ui/src/services/mcp-servers-api.ts`: the field.
- `ui/src/components/key-value-list.tsx`: `extraActions` slot beside the add button.
- New `ui/src/pages/settings/mcp-header-list.tsx`: owns the bearer row, merges it into
  the record, strips a pasted `Bearer `, reports a validation message.
- `mcp-server-drawer.tsx`: use it; block Save and Test on a validation message.

Tests: `bearerHeaders` never leaks a value; untouched token sends the mask; changed
token; paste; lower-case `authorization`; `Basic` stays generic; button disabled;
empty and duplicate blocked.

Commit: `feat(settings): add a bearer authorization row for MCP headers`

## 5. End to end and docs for the fixes

- `e2e/tests/settings-mcp-servers.spec.ts`: tools appear after save without reload,
  disappear after removal; bearer row survives save and reopen.
- `docs-site/content/docs/settings/mcp-servers/add-an-http-server.md`.

Commit: `test(mcp): cover refresh and bearer header; update docs`

## 6. Evals, written first

New `suites/mcp-resources-prompts.yaml`: finds then reads a resource; finds then gets a
prompt; an unrelated request calls neither. Add the four tool fixtures to
`bin/eval-setup.ts`. They must fail before task 8. The user runs them:

```sh
npm run eval -- --suite mcp-resources-prompts --model <provider> --judge-model <provider>
```

Commit: `test(evals): add MCP resource and prompt scenarios`

## 7. Tool manager: resources and prompts

- `internal/mcp-client.ts`: collect resources, templates and prompts per server. Prompts
  come from `client.getClient(server)`. A missing capability yields an empty list.
- `ToolsManager`: `listResources`, `readResource`, `listPrompts`, `getPrompt`.
- `testMcpConnection` and `McpCapabilities` include prompts.

Tests: capability-less server stays connected; disabled server excluded; unknown server.

Commit: `feat(tools-manager): expose MCP resources and prompts`

## 8. Agent tools

- New files under `api/src/agents/tools/`, one per tool, with injected manager.
- New `api/src/agents/mcp-prompt-render.ts`: messages to text, shared with task 9.
- `tool-catalog.ts`: four `built-in` entries, `alwaysOn: false`. Check that chat,
  sub-agent and autonomous defaults come out enabled; set them if not.
- `chat-agent.ts`: bind in chat, workspace chat, task and sub-agent candidate lists.
- Reuse the `mcpToolToLangChain` offload for large results, extracted into a helper.
- `system-prompt.ts`: a short section, only if the evals need it.

Tests: success and error per tool; binary; offload; catalog defaults; bound in each
builder that has a test seam.

Commit: `feat(agents): give agents MCP resources and prompts`

## 9. Prompt slash commands

- New `api/src/agents/mcp-prompt-expansion.ts`: parse arguments, fetch, render.
- `skill-expansion.middleware.ts`: take an optional prompt resolver for commands
  containing `:`. Pass it in chat and workspace chat only.
- Confirm the thread still shows the typed command after a reload.
- New route `GET /api/v1/mcp-prompts?q=`, with the logic in a plain handler.
- `ui/src/components/chat-input.tsx`: merge prompts into the `/` menu with argument
  names; a failed prompt fetch still shows skills.

Tests: every argument rule in the spec; each error notice; routing; `activeSkill` null;
menu merge and fetch failure.

Commit: `feat(chat): run MCP prompts as slash commands`

## 10. Drawer, end to end, docs

- `mcp-server-drawer.tsx`: list prompts in the Test connection panel.
- E2E: prompts appear in the `/` menu with the API mocked.
- Docs: `settings/mcp-servers/index.md`, `chats/slash-commands.md`, `concepts/tools.md`.
  Run the `docs-recommendations` skill, then `npm run docs:screenshots` if needed.

Commit: `feat(mcp): show prompts in settings; document resources and prompts`

## Local setup notes

- If `~/.npmrc` is missing, `npm ci` fails with 401. Point npm at the private registry
  with a temporary `--userconfig` that references `${NPM_TOKEN}`.
- `recursion-limit-accounting.integration.test.ts` can exceed the 2 s default on a slow
  machine. Re-run it with `--timeout 30000` before treating it as a regression.
