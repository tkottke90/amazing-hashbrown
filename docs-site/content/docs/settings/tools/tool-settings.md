---
title: Tool settings
order: 1
updated: 2026-12-14
---

Select a tool's row in **Settings → Tools** to open its drawer. Every tool has the same general fields. A few tools add their own. Select **Save** to apply the drawer, or **Reset Defaults** to remove your overrides for that tool.

## Fields every tool has

| Field in the app       | `config.yaml` key | What it does                                                                                         |
| ---------------------- | ----------------- | ---------------------------------------------------------------------------------------------------- |
| **Description**        | `description`     | What the model is told the tool does. Rewrite it to steer when the tool is used.                     |
| **Instructions**       | `instructions`    | Extra guidance added to the system prompt when the tool is active.                                   |
| **Include by default** | `defaultInclude`  | Whether the tool is offered in **Chat** and to **Sub-Agent**s. **Autonomous** is marked coming soon. |
| **Enabled**            | `enabled`         | Whether the tool can be used at all.                                                                 |

## MCP tools

An MCP tool can cache its results. Switch **Cache results** on to reuse a previous result. **Cache TTL (ms)** sets how long a result is reused; leave it on **Use default** to follow the global setting.

**Reset Defaults** on an MCP tool also drops its **Enabled** choice, so the tool follows its server's **New tools** setting again. If you disabled all of a server's tools and then switched this one on, resetting it turns it back off. See [Enable or disable all of a server's tools](/docs/settings/mcp-servers/#enable-or-disable-all-of-a-servers-tools).

#### In the app

1. Open the tool's drawer and switch **Cache results** on.
2. Set **Cache TTL (ms)**, or leave it on **Use default**.
3. Select **Save**.

#### In config.yaml

```yaml
tools:
  my_mcp_tool:
    cacheable: true
    cacheTtlMs: 60000
```

## Web fetch

| Field in the app       | `config.yaml` key  | Default | What it does                               |
| ---------------------- | ------------------ | ------- | ------------------------------------------ |
| **Timeout (ms)**       | `timeoutMs`        | 10000   | How long a fetch may take.                 |
| **Respect robots.txt** | `respectRobotsTxt` | on      | Skips pages a site's robots.txt disallows. |

#### In the app

1. Open the **web_fetch** drawer.
2. Set **Timeout (ms)** and switch **Respect robots.txt**.
3. Select **Save**.

#### In config.yaml

```yaml
tools:
  web_fetch:
    timeoutMs: 10000
    respectRobotsTxt: true
```

## RLM query

| Field in the app       | `config.yaml` key   | Default        | What it does                                                  |
| ---------------------- | ------------------- | -------------- | ------------------------------------------------------------- |
| **Provider / Model**   | `provider`, `model` | system default | The model the tool uses. **Use default** clears the override. |
| **Max iterations**     | `maxIterations`     | 10             | Upper bound on its working loop.                              |
| **Truncate threshold** | `truncateThreshold` | 6000           | Where long content is cut.                                    |

#### In the app

1. Open the **rlm_query** drawer.
2. Choose a **Provider / Model**, or select **Use default**. Set **Max iterations** and **Truncate threshold**.
3. Select **Save**.

#### In config.yaml

```yaml
tools:
  rlm_query:
    maxIterations: 10
    truncateThreshold: 6000
```

## Shell

The shell tool runs commands on your machine. Treat its settings as a safety control.

| Field in the app                  | `config.yaml` key | What it does                                                          |
| --------------------------------- | ----------------- | --------------------------------------------------------------------- |
| **Allowlist (one glob per line)** | `allowlist`       | Glob patterns for commands the tool may run.                          |
| **Denylist (one glob per line)**  | `denylist`        | Glob patterns for commands the tool must not run.                     |
| **Environment variables**         | `env`             | Variables the command sees. `PATH`, `HOME` and `USER` are always set. |

Use `${VAR}` in a value to read it from the API's environment instead of storing it. A literal value is saved to `config.yaml` as plain text, so keep tokens as `${VAR}` references.

#### In the app

1. Open the **shell_exec** drawer.
2. Fill in **Allowlist (one glob per line)**, **Denylist (one glob per line)** and **Environment variables**.
3. Select **Save**.

#### In config.yaml

```yaml
tools:
  shell_exec:
    allowlist:
      - 'git *'
    denylist:
      - 'rm *'
    env:
      GH_TOKEN: ${GH_TOKEN}
```
