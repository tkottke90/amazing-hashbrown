---
title: Configuration
order: 2
updated: 2026-12-13
---

The app is configured by one YAML file, `config.yaml`, in the config directory (the folder you mount at `/app/config` in Docker). Most of it can also be edited in the app under **Settings**.

## The file

- **Created for you.** If `config.yaml` does not exist on first start, it is written from the defaults.
- **Kept current.** When an upgrade adds an option, the app fills in its default and writes it back to your file. You do not merge new options by hand.
- **Format.** YAML, or JSON if the extension is `.json`.
- **Environment variables.** Any string value can reference one with `${UPPER_CASE}`, for example `apiKey: ${OPENAI_API_KEY}`. If the variable is unset, it becomes an empty string and a warning is logged. Use this to keep secrets out of the file.
- **Overrides.** An environment variable named like a top-level key takes precedence over the file. The Docker instructions use this for `host`.

## Top-level options

| Key               | Type   | Default        | What it does                                                                                                   |
| ----------------- | ------ | -------------- | -------------------------------------------------------------------------------------------------------------- |
| `host`            | string |                | Address the server binds to. Set it to `0.0.0.0` in Docker so the app is reachable from outside the container. |
| `port`            | number | `3000`         | Port the server listens on.                                                                                    |
| `logLevel`        | string | `info`         | `debug`, `info`, `warn` or `error`.                                                                            |
| `wikiRoot`        | string | `./wiki`       | Where wiki domains are stored.                                                                                 |
| `skillsRoot`      | string | `./skills`     | Where skills are stored.                                                                                       |
| `mcpConfigDir`    | string | `./mcp`        | Where MCP server definitions live.                                                                             |
| `artifactRoot`    | string | `./artifacts`  | Where uploaded and generated files are stored.                                                                 |
| `defaultProvider` | string | first provider | Name of the provider used when none is chosen.                                                                 |
| `providers`       | list   | empty          | Model providers. See [Model providers](/docs/settings/model-providers/).                                       |
| `favoriteModels`  | list   | empty          | Provider and model pairs pinned to the top of the chat provider menu.                                          |

Relative paths are resolved from the config directory.

## `embeddings`

Used for wiki search ranking. When disabled or unreachable, search falls back to keyword matching.

| Key       | Default                     | What it does                              |
| --------- | --------------------------- | ----------------------------------------- |
| `enabled` | `true`                      | Whether to use an embedding model.        |
| `model`   | `nomic-embed-text`          | The embedding model name.                 |
| `baseUrl` | `http://localhost:11434/v1` | An Ollama-compatible embeddings endpoint. |

## `database`

| Key    | Default  | What it does                                                                                |
| ------ | -------- | ------------------------------------------------------------------------------------------- |
| `path` | `app.db` | The SQLite file holding threads, tasks, traces and usage. Relative to the config directory. |

Do not delete this file between restarts. It holds the app's persisted state.

## `observability`

Records traces of model and tool calls to the database. This is local only.

| Key                      | Default | What it does                                                                                  |
| ------------------------ | ------- | --------------------------------------------------------------------------------------------- |
| `enabled`                | `true`  | Whether to record traces.                                                                     |
| `spanOutputPreviewChars` | `500`   | Characters of each model reply or tool result to keep. `-1` keeps everything, `0` keeps none. |

## `afterAgent`

The background step that files new knowledge into the wiki after a turn.

| Key       | Default | What it does                                                        |
| --------- | ------- | ------------------------------------------------------------------- |
| `enabled` | `true`  | Global switch. When `false`, nothing is written back automatically. |

## `chat`

| Key                       | Default                  | What it does                                                                                                                                   |
| ------------------------- | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `showErrorMessages`       | `false`                  | When `false`, a failed turn that was later retried is hidden from history.                                                                     |
| `contextWindow.maxTokens` | `32000` (minimum `4000`) | The conversation token budget. Also editable under **Settings → Model providers**. See [Context is scarce](/docs/concepts/context-is-scarce/). |

## `updates`

| Key               | Default | What it does                                                                                                                   |
| ----------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `checkForUpdates` | `false` | When `true`, the Version Info card asks GitHub for the latest release. See [Your data stays yours](/docs/concepts/your-data/). |

## `telemetry`

| Key       | Default | What it does                                                                                                                                                                                        |
| --------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `enabled` | `false` | Serves a Prometheus endpoint at `/metrics` with token and cost totals per provider and model, and tool call and failure totals. It has no authentication, so only enable it on a network you trust. |

## Environment variables

| Variable     | What it does                                                                                                                                |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `CONFIG_DIR` | Where to find the config directory. Defaults to `./config` relative to where the process starts. In the Docker image this is `/app/config`. |
| `host`       | Same as the `host` option. Set to `0.0.0.0` in Docker.                                                                                      |

A `.env` file in the process's working directory is also loaded.

## Where to look when it does not work

- The first start writes a default config with no provider. Chat will not work until you add one.
- A malformed provider entry only drops that provider and logs why at startup.
- Check the container logs: `docker logs <container>`.
