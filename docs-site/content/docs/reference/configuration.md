---
title: Configuration
order: 2
updated: 2026-12-14
---

Every `config.yaml` key, with its default. Most keys are optional: leave one out and the default applies. Many can also be changed in the app; the **In the app** column says where.

## The file

- **Created for you.** If `config.yaml` does not exist on first start, it is written from the defaults.
- **Kept current.** When an upgrade adds an option, the app fills in its default and writes it back. You do not merge new options by hand.
- **Format.** YAML, or JSON if the file's extension is `.json`.
- **Location.** The config directory. Set it with [`CONFIG_DIR`](/docs/reference/environment-variables/).
- **Relative paths** in a path key are resolved from the config directory.
- **Secrets.** Any string value can hold `${UPPER_CASE}` to read an [environment variable](/docs/reference/environment-variables/) instead of storing the secret in the file.

## Top-level keys

| Key                         | Type   | Default   | What it does                                                                                         | In the app                                                                              |
| --------------------------- | ------ | --------- | ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `host`                      | string | `0.0.0.0` | Address the server binds to. Not written to the default file.                                        | config.yaml only                                                                        |
| `port`                      | number | `3000`    | Port the server listens on.                                                                          | config.yaml only                                                                        |
| `logLevel`                  | string | `info`    | `debug`, `info`, `warn` or `error`.                                                                  | [General](/docs/settings/general/)                                                      |
| `timezone`                  | string | `UTC`     | IANA zone name, for example `Europe/Berlin`. Used for the current time the agent is told.            | config.yaml only                                                                        |
| `webhookRateLimitPerMinute` | number | `60`      | Per-IP cap on requests to the task webhook endpoint.                                                 | [Webhooks](/docs/settings/notifications/webhooks/)                                      |
| `defaultProvider`           | string | empty     | Name of the provider used when none is chosen.                                                       | [Default provider](/docs/settings/model-providers/default-provider-and-context-budget/) |
| `providers`                 | list   | empty     | Model providers. Fields are on [Provider options](/docs/settings/model-providers/provider-options/). | [Model providers](/docs/settings/model-providers/)                                      |
| `favoriteModels`            | list   | empty     | Provider and model pairs pinned to the top of the chat model menu.                                   | [Favorite models](/docs/settings/model-providers/favorite-models/)                      |

An invalid `timezone` logs a warning and falls back to `UTC`.

## Folder keys

Where the app keeps its files. Relative paths are resolved from the config directory.

| Key                | Type   | Default                      | What it does                                    | In the app                         |
| ------------------ | ------ | ---------------------------- | ----------------------------------------------- | ---------------------------------- |
| `wikiRoot`         | string | `./wiki`                     | Where wiki domains are stored.                  | [Storage](/docs/settings/storage/) |
| `dashboardRoot`    | string | `./dashboard`                | Where dashboards are stored.                    | config.yaml only                   |
| `mcpConfigDir`     | string | `./mcp`                      | Where MCP server definitions live.              | [Storage](/docs/settings/storage/) |
| `artifactRoot`     | string | `./artifacts`                | Where uploaded and generated files are stored.  | [Storage](/docs/settings/storage/) |
| `skillsRoot`       | string | `./skills`                   | Where skills are stored.                        | [Storage](/docs/settings/storage/) |
| `projectsRoot`     | string | `./projects`                 | Where workspace projects are cloned or created. | config.yaml only                   |
| `tempProjectsRoot` | string | OS temp folder + `/projects` | Where temporary projects are created.           | config.yaml only                   |

## `database`

| Key             | Type   | Default    | What it does                                                                                 | In the app                         |
| --------------- | ------ | ---------- | -------------------------------------------------------------------------------------------- | ---------------------------------- |
| `database.path` | string | `./app.db` | The SQLite file holding threads, tasks, traces and usage. Do not delete it between restarts. | [Storage](/docs/settings/storage/) |

## `observability`

Records traces of model and tool calls to the database. Local only.

| Key                                    | Type    | Default | What it does                                                                                  | In the app                                       |
| -------------------------------------- | ------- | ------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| `observability.enabled`                | boolean | `true`  | Whether to record traces.                                                                     | [Agent behavior](/docs/settings/agent-behavior/) |
| `observability.spanOutputPreviewChars` | number  | `500`   | Characters of each model reply or tool result to keep. `-1` keeps everything, `0` keeps none. | [Agent behavior](/docs/settings/agent-behavior/) |

## `afterAgent`

The background step that files new knowledge into the wiki after a turn.

| Key                  | Type    | Default | What it does                                                        | In the app                                       |
| -------------------- | ------- | ------- | ------------------------------------------------------------------- | ------------------------------------------------ |
| `afterAgent.enabled` | boolean | `true`  | Global switch. When `false`, nothing is written back automatically. | [Agent behavior](/docs/settings/agent-behavior/) |

## `updates`

| Key                       | Type    | Default | What it does                                                                                                                   | In the app                         |
| ------------------------- | ------- | ------- | ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------- |
| `updates.checkForUpdates` | boolean | `false` | When `true`, the Version Info card asks GitHub for the latest release. See [Your data stays yours](/docs/concepts/your-data/). | [General](/docs/settings/general/) |

## `telemetry`

| Key                 | Type    | Default | What it does                                                                                                                                          | In the app       |
| ------------------- | ------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| `telemetry.enabled` | boolean | `false` | Serves a Prometheus endpoint at `/metrics` with token, cost and tool-call totals. It has no authentication, so only enable it on a network you trust. | config.yaml only |

## `embeddings`

Used for wiki search ranking. When disabled or unreachable, search falls back to keyword matching. See [Embeddings](/docs/settings/embeddings/).

| Key                  | Type    | Default                     | What it does                                            | In the app                               |
| -------------------- | ------- | --------------------------- | ------------------------------------------------------- | ---------------------------------------- |
| `embeddings.enabled` | boolean | `true`                      | Whether to use an embedding model.                      | [Embeddings](/docs/settings/embeddings/) |
| `embeddings.type`    | string  | `ollama`                    | `ollama` or `openai`, the API style of the endpoint.    | [Embeddings](/docs/settings/embeddings/) |
| `embeddings.model`   | string  | `nomic-embed-text`          | The embedding model name.                               | [Embeddings](/docs/settings/embeddings/) |
| `embeddings.baseUrl` | string  | `http://localhost:11434/v1` | The embeddings endpoint.                                | [Embeddings](/docs/settings/embeddings/) |
| `embeddings.apiKey`  | string  | none                        | Key for the endpoint, if it needs one. Prefer `${VAR}`. | [Embeddings](/docs/settings/embeddings/) |

## `taskBoard`

| Key                           | Type   | Default | What it does                                                                                                      | In the app                                       |
| ----------------------------- | ------ | ------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| `taskBoard.doneRetentionDays` | number | `5`     | Days after its last update before a Done task leaves the board's Done lane and the Inbox. `0` disables the limit. | [Agent behavior](/docs/settings/agent-behavior/) |

## `taskCreation`

| Key                                              | Type   | Default | What it does                                                                                         | In the app       |
| ------------------------------------------------ | ------ | ------- | ---------------------------------------------------------------------------------------------------- | ---------------- |
| `taskCreation.duplicateTimeSlotToleranceMinutes` | number | `10`    | How close in minutes two one-off scheduled tasks' fire times must be to count as the same time slot. | config.yaml only |

## `chat`

| Key                         | Type    | Default | What it does                                                                                         | In the app                                       |
| --------------------------- | ------- | ------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| `chat.showErrorMessages`    | boolean | `false` | When `false`, a failed turn that was later retried is hidden from history.                           | [Agent behavior](/docs/settings/agent-behavior/) |
| `chat.codeBlockWrap`        | boolean | `false` | Wrap long lines in code blocks instead of scrolling.                                                 | [Agent behavior](/docs/settings/agent-behavior/) |
| `chat.sidebarRetentionDays` | number  | `7`     | Days since a thread's last activity before it drops out of the sidebar list. `0` disables the limit. | [Agent behavior](/docs/settings/agent-behavior/) |

## `chat.contextWindow`

The conversation token budget. See [Context is scarce](/docs/concepts/context-is-scarce/).

| Key                                  | Type    | Default | What it does                                                                      | In the app                                                                            |
| ------------------------------------ | ------- | ------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `chat.contextWindow.enabled`         | boolean | `true`  | Whether history is trimmed to fit the budget.                                     | config.yaml only                                                                      |
| `chat.contextWindow.maxTokens`       | number  | `32000` | The budget. Minimum `4000`.                                                       | [Context budget](/docs/settings/model-providers/default-provider-and-context-budget/) |
| `chat.contextWindow.safetyMarginPct` | number  | `0.85`  | Fraction of the budget actually targeted, to absorb token-count estimation error. | config.yaml only                                                                      |

## `chat.conversationSearch`, `chat.workspaceSummary` and `chat.mcpToolStub`

| Key                                      | Type    | Default | What it does                                                                            |
| ---------------------------------------- | ------- | ------- | --------------------------------------------------------------------------------------- |
| `chat.conversationSearch.enabled`        | boolean | `true`  | Lets the agent search earlier messages in a long thread.                                |
| `chat.conversationSearch.threshold`      | number  | `20`    | Messages a thread needs before conversation search is offered.                          |
| `chat.workspaceSummary.enabled`          | boolean | `true`  | Summarises a workspace chat so the summary carries over.                                |
| `chat.workspaceSummary.messageThreshold` | number  | `40`    | New user and assistant messages before a workspace chat is summarised.                  |
| `chat.mcpToolStub.enabled`               | boolean | `true`  | Replaces an oversized MCP tool result with a short stub the agent can expand on demand. |

All config.yaml only.

## `chat.mcpToolCache` and `chat.toolContentStore`

| Key                                | Type    | Default  | What it does                                                                                         |
| ---------------------------------- | ------- | -------- | ---------------------------------------------------------------------------------------------------- |
| `chat.mcpToolCache.enabled`        | boolean | `true`   | Caches results of MCP tools you mark cacheable, per thread.                                          |
| `chat.mcpToolCache.ttlMs`          | number  | `300000` | How long a cached result lives, in milliseconds (5 minutes). A tool's own `cacheTtlMs` overrides it. |
| `chat.mcpToolCache.threadEntryCap` | number  | `50`     | Most cached results kept per thread.                                                                 |
| `chat.mcpToolCache.ledgerCap`      | number  | `10`     | Most entries in the per-thread list of what is cached.                                               |
| `chat.toolContentStore.maxEntries` | number  | `500`    | Most stored tool outputs kept for the agent to fetch back later; the oldest are dropped first.       |

All config.yaml only.

## `chat.historyCompaction`

Condenses older tool results during a long turn, before the context budget is hit.

| Key                                         | Type    | Default        | What it does                                                                    |
| ------------------------------------------- | ------- | -------------- | ------------------------------------------------------------------------------- |
| `chat.historyCompaction.enabled`            | boolean | `true`         | Whether to condense older tool results.                                         |
| `chat.historyCompaction.thresholdPct`       | number  | `0.6`          | Fraction of `chat.contextWindow.maxTokens` at which condensing starts (0 to 1). |
| `chat.historyCompaction.summarizerProvider` | string  | the turn's own | Provider that writes the summaries.                                             |
| `chat.historyCompaction.summarizerModel`    | string  | the turn's own | Model that writes the summaries.                                                |
| `chat.historyCompaction.maxSourceChars`     | number  | `16000`        | Most characters of source text sent to the summariser. Minimum `1000`.          |

All config.yaml only.

## `agent`

Limits on one agent run. See [Agent behavior](/docs/settings/agent-behavior/) and [Sub-agent roles](/docs/settings/agent-behavior/sub-agent-roles/).

| Key                            | Type   | Default       | What it does                                                                                  |
| ------------------------------ | ------ | ------------- | --------------------------------------------------------------------------------------------- |
| `agent.recursionLimit`         | number | `100`         | Most steps in one agent run before it is stopped.                                             |
| `agent.recursionWarnThreshold` | number | `0.75`        | Fraction of the limit at which the agent is told it is running low. Between `0.1` and `0.99`. |
| `agent.subAgentRecursionLimit` | number | `25`          | The same step limit for a sub-agent.                                                          |
| `agent.defaultRole`            | string | `default`     | Sub-agent role used when none is named.                                                       |
| `agent.roles`                  | map    | `default: {}` | Named sub-agent roles. Each takes `provider`, `model` and `systemPrompt`, all optional.       |

### `agent.loopGuard`

Detects an agent repeating itself and steps in.

| Key                                             | Type    | Default | What it does                                                                                                                |
| ----------------------------------------------- | ------- | ------- | --------------------------------------------------------------------------------------------------------------------------- |
| `agent.loopGuard.enabled`                       | boolean | `true`  | Whether the guard runs.                                                                                                     |
| `agent.loopGuard.stagnationNudgeThreshold`      | number  | `3`     | Times the same tool returns the same output before the agent is nudged.                                                     |
| `agent.loopGuard.stagnationReflectionThreshold` | number  | `5`     | Times the same tool returns the same output before the agent is asked to reflect. Must be greater than the nudge threshold. |
| `agent.loopGuard.streakReflectionThreshold`     | number  | `10`    | Tool-call steps in a row, with no plain-text reply between them, before the agent is asked to reflect.                      |

## `artifactGc` and `skills`

| Key                      | Type   | Default    | What it does                                                                                                          |
| ------------------------ | ------ | ---------- | --------------------------------------------------------------------------------------------------------------------- |
| `artifactGc.graceMs`     | number | `86400000` | How old an upload that was never attached to a sent message must be before it is deleted, in milliseconds (24 hours). |
| `artifactGc.intervalMs`  | number | `3600000`  | How often that clean-up runs, in milliseconds (1 hour).                                                               |
| `skills.scriptTimeoutMs` | number | `300000`   | Longest a skill script may run, in milliseconds (5 minutes). See [Skill files](/docs/settings/skills/skill-files/).   |

## `tools`

A map from tool name to its settings. Edit it in [Tool settings](/docs/settings/tools/tool-settings/). Each entry can hold these keys:

| Key                                                            | Type    | What it does                                                               |
| -------------------------------------------------------------- | ------- | -------------------------------------------------------------------------- |
| `tools.<name>.enabled`                                         | boolean | Turns the tool on or off.                                                  |
| `tools.<name>.defaultInclude.chat`, `.subAgent`, `.autonomous` | boolean | Whether the tool is offered in chat, to sub-agents, or to autonomous runs. |
| `tools.<name>.description`, `.instructions`                    | string  | Replace the description or usage instructions the agent sees.              |
| `tools.<name>.cacheable`, `.cacheTtlMs`                        | mixed   | MCP tools only: cache results, and for how many milliseconds.              |

Two tools take extra keys:

| Key                                  | Default        | What it does                                        |
| ------------------------------------ | -------------- | --------------------------------------------------- |
| `tools.web_fetch.timeoutMs`          | `10000`        | Request timeout in milliseconds.                    |
| `tools.web_fetch.respectRobotsTxt`   | `true`         | Skip pages a site's `robots.txt` disallows.         |
| `tools.rlm_query.maxIterations`      | `10`           | Most reasoning rounds in one query.                 |
| `tools.rlm_query.truncateThreshold`  | `6000`         | Characters of a result kept before it is truncated. |
| `tools.rlm_query.provider`, `.model` | the turn's own | Provider and model the query runs on.               |

## `mcpToolDefaults`

Whether a tool from an MCP server is enabled when it has no `enabled` of its own under `tools`. Set it from [MCP servers](/docs/settings/mcp-servers/#enable-or-disable-all-of-a-servers-tools).

| Key                                | Type    | Default | What it does                                                                                                                              |
| ---------------------------------- | ------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `mcpToolDefaults.<server>.enabled` | boolean | `true`  | `false` starts every tool of that server disabled, including ones it adds later. `<server>` is the server name in lowercase with hyphens. |

## `workspaces`

Tokens for git and issue trackers. Use `${VAR}` rather than pasting the token.

| Key                                       | In the app                                                    | What it does                                    |
| ----------------------------------------- | ------------------------------------------------------------- | ----------------------------------------------- |
| `workspaces.git.github.token`             | [Git credentials](/docs/settings/workspaces/git-credentials/) | Authenticates clone, fetch and push for GitHub. |
| `workspaces.tasks.trackers.github.token`  | [Issue trackers](/docs/settings/workspaces/issue-trackers/)   | Reads GitHub issues into tasks.                 |
| `workspaces.tasks.trackers.todoist.token` | [Issue trackers](/docs/settings/workspaces/issue-trackers/)   | Reads Todoist items into tasks.                 |

## `costs`

Kept for older files. It is no longer used for pricing, so you can remove it.

## Where to look when it does not work

- The first start writes a default config with no provider. Chat will not work until you add one.
- A malformed provider entry only drops that provider and logs why at startup.
- Check the container logs: `docker logs <container>`.
