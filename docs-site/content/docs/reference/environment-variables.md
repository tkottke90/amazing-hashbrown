---
title: Environment variables
order: 3
updated: 2026-12-14
---

The environment variables the app reads, and the three ways a variable can reach your configuration. The keys themselves are on [Configuration](/docs/reference/configuration/).

## Variables the app reads

| Variable          | What it does                                                                                                                                                               |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CONFIG_DIR`      | The config directory. Defaults to `./config` relative to where the process starts. In the Docker image it is `/app/config`. See below.                                     |
| `APP_VERSION`     | The version shown in the app. The Docker image sets it at build time. Without it the app shows `unknown`.                                                                  |
| `COMMIT_SHA`      | The commit shown next to the version. Set the same way.                                                                                                                    |
| `DEBUG_LLM_HTTP`  | Set to `1` to log every raw chat completion response from an OpenAI-style provider at `info` level. The logs then contain full model replies, so keep this off day to day. |
| `TRACKER_PLUGINS` | Comma-separated npm package names of extra issue-tracker adapters, loaded at start. A package that fails to load is skipped with a warning.                                |

A `.env` file in the process's working directory is loaded at start, so you can keep these there instead of exporting them.

## `CONFIG_DIR`

Points at the folder holding `config.yaml` and the app's data.

- Relative paths are resolved from where the process starts.
- A value ending in `.yaml`, `.yml` or `.json` is treated as the config file itself, and the folder it sits in is the config directory.
- In Docker, mount your data folder at `/app/config` rather than setting it.

## Reference a variable from `config.yaml`

Any string value can read a variable with `${NAME}`. Use this for keys and tokens so they stay out of the file.

```yaml skip
providers:
  - name: openai
    type: openai
    apiKey: ${OPENAI_API_KEY}
```

- The name must be upper case letters, digits and underscores, and must not start with a digit. `${openai_key}` is not substituted.
- If the variable is unset, the value becomes an empty string and a warning is logged.
- This works in any string value, at any depth.

## Override a top-level key

A variable named exactly like a top-level key takes precedence over the file. The name is case sensitive, so it is lower case: `port`, not `PORT`.

```bash
docker run -p 8080:8080 -e port=8080 -e logLevel=debug -v "$PWD/data:/app/config" amazing-hashbrown:vX.Y.Z
```

This applies only to top-level single-value keys: `port`, `host`, `logLevel`, `timezone`, `defaultProvider`, `webhookRateLimitPerMinute`, `tempProjectsRoot` and the folder keys (`wikiRoot`, `dashboardRoot`, `mcpConfigDir`, `artifactRoot`, `skillsRoot`, `projectsRoot`). Nested keys such as `chat.contextWindow.maxTokens` cannot be overridden this way; edit them in the file or in the app.

## The port and address

- **`port`** is the listen port, `3000` by default. A variable named `PORT` is not read, even though the Docker image defines one. Use `port`.
- **`host`** is the bind address, `0.0.0.0` by default, so the app is reachable from outside a container without setting it.

Whichever port you choose, publish it with `-p`.
