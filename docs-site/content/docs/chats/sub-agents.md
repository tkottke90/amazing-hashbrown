---
title: Sub-agents and roles
order: 3
updated: 2026-12-13
redirectFrom:
  - /docs/concepts/sub-agents/
---

An agent can hand part of its work to a **sub-agent**: a separate, background run with its own goal. This is useful when a job splits into independent pieces, or when a smaller, cheaper model can do a piece of it.

## How it works

The agent calls its `spawn_sub_agent` tool with a goal and a **role**. Each call creates a sub-agent task and returns immediately. The agent does not wait for the result. Several calls in one turn run as a group. Sub-agent tasks do not appear on your task board and are never handed off to you.

## Roles

A **role** is a named entry in your settings that fixes three things: which provider, which model and which system prompt a sub-agent uses. The calling model only chooses a role by name. It cannot pick its own provider or model, so a sub-agent can never be pointed at infrastructure you did not configure.

- If the model names a role that does not exist, or none, the **default role** is used.
- At least one role always exists. You can delete the default role as long as another remains, and you cannot delete the last one.
- Sub-agent roles fall back to the system default provider, not the parent conversation's provider.
- You manage roles under the **Sub-Agents** card in Settings.

## Behavior to know about

- A sub-agent run does not trigger the background wiki-writing step.
- If a sub-agent finishes without delivering a result, it gets one reminder before the loop guard stops it.
- Its title is generated in the background from its goal and falls back to a truncated copy of the goal if that does not finish in time.
