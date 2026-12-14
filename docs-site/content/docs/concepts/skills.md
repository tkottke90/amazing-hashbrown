---
title: Skills and skill-gated tools
order: 4
updated: 2026-12-13
---

A **skill** is a short set of written instructions the agent follows for a specific job. It is a folder with a `SKILL.md` file, and optionally scripts and reference documents. Skills are how the harness teaches the agent a procedure without putting that procedure in every prompt.

## Using a skill

Type `/` in the chat input to see the skills available. Pick one, and its instructions are loaded for that turn. The app ships with a few: `/create-workspace`, `/create-project`, `/create-skill`, `/ingest-document` and `/resolve-file-conflict`. You can add your own. See [Write a skill](/docs/settings/skills/create-a-skill/).

The agent can also load a skill itself when a job calls for one. That is how tasks and sub-agents, which have no human typing slash commands, use them.

Only one skill is active at a time. Invoking a second one replaces the first.

## Skill-gated tools

Every tool the model can call costs context: its name, description and parameters sit in the prompt. A skill can declare in its `SKILL.md` that it needs certain tools. Those tools are only offered to the model **while that skill is the active one**. When it is not, the tools take up no room.

This is the main way the harness keeps its tool list short on a small model, and it is why a tool you expect might not be visible in a plain conversation.

## Scripts and references

A skill can carry scripts and reference documents. While it is active, the agent can read a reference file or run one of its scripts. The list of what a skill carries is generated fresh from disk each time the skill is used, so it cannot drift out of date.

Scripts run as separate processes under a time limit. Only enable skills whose scripts you have read, because they run on the machine where the app runs, which in the Docker setup is inside the container.

## Where skills live

Skills are stored under the `skillsRoot` directory (default `./skills` in the config directory). A workspace can also carry its own skills in its `.agents/skills` folder, which appear in the slash menu while you are in that workspace.

![The Skills page in Settings listing four skills, each with an Edit button and an Enabled or Disabled toggle](/img/docs/skills-list-light.png 'The Skills page in Settings. Each skill can be edited, enabled or disabled.')
