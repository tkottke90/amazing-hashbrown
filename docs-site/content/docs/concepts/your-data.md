---
title: Your data stays yours
order: 3
updated: 2026-12-13
---

This page says exactly where your data lives and when it leaves your machine. It is meant to be read literally.

## Where it lives

Everything the app stores is under one **config directory**, which is the folder you mount at `/app/config` when you run the container. By default it holds:

| What                                           | Default location (relative to the config directory) |
| ---------------------------------------------- | --------------------------------------------------- |
| Settings                                       | `config.yaml`                                       |
| Threads, tasks, traces, usage and cost records | `app.db` (a SQLite database)                        |
| The wiki                                       | `wikiRoot`, default `./wiki`                        |
| Skills                                         | `skillsRoot`, default `./skills`                    |
| Uploaded and generated files                   | `artifactRoot`, default `./artifacts`               |
| MCP server definitions                         | `mcpConfigDir`, default `./mcp`                     |

Those paths are configurable. See [Configuration](/docs/reference/configuration/). Back up or move your data by copying the folder.

## What the app does not do

- It has no accounts and no sign-in.
- It does not send telemetry to the project or anyone else.
- It makes no outbound network call of its own accord. The one exception is an opt-in update check, described below.

The app has an optional Prometheus metrics endpoint at `/metrics`. It is **off by default**. When you turn it on, it exposes provider and model names, token counts and spend to anything that can reach the app, and the app has no authentication, so only enable it on a network you trust.

## The update check

The Version Info card on the dashboard can tell you when a newer release exists. That check is **off by default**. If you turn on **Settings → General → Check for updates**, the app asks GitHub's public releases API for the latest release of this project. The request carries no data from your instance beyond what any HTTP request does, such as your IP address.

## When data does leave your machine

Your prompts, the parts of your wiki the agent reads, and tool results are sent to **whichever model provider you configure**.

- With a provider on your own hardware, such as Ollama on the same machine, nothing leaves it.
- With a remote provider (OpenAI, Anthropic, Azure OpenAI, or any OpenAI-compatible service), your prompts and the content in them go to that service and are handled under its terms.
- Links and audio in an SVG widget point at addresses the widget's author chose, which can be an agent. Your browser contacts a link's address when you click it, and an audio address when you press play. Showing the widget requests neither.
- Tools you enable can reach out too. A web fetch tool fetches URLs. An MCP server runs whatever that server does. A tracker integration talks to the tracker. Each one is something you turned on.

The app cannot see what a remote provider does with your data. If that matters, use a provider you host.

## Secrets

API keys and client secrets are read from `config.yaml`. Use `${ENV_VAR}` references in the file instead of pasting keys in, and supply the variables to the container's environment. OIDC access tokens are held in memory only and are never written to disk.
