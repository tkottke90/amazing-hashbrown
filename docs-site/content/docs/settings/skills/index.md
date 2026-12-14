---
title: Skills
order: 9
updated: 2026-12-14
---

A skill is a packaged set of instructions the agent can load for a particular kind of task. For what skills are and how they gate tools, see [Skills and skill-gated tools](/docs/concepts/skills/). Skills are managed in **Settings → Skills**.

The **Skills** list shows each skill's name, description and an **Enabled** or **Disabled** button that turns it on or off. Select **Edit** on a row to open the skill. Select **+ New skill** to make one. A skill is also a slash command: type `/` in chat and pick it.

The skill drawer has four tabs: **Details**, **Scripts**, **References** and **Evals**.

## Pages in this section

- [Create a skill](/docs/settings/skills/create-a-skill/): make a skill in the app or by hand.
- [Skill details](/docs/settings/skills/skill-details/): the fields, the tools a skill can reach, deleting.
- [Scripts and references](/docs/settings/skills/skill-files/): files a skill carries.
- [Skill evals](/docs/settings/skills/skill-evals/): test cases for a skill.

## Script timeout

A skill script that runs longer than `skills.scriptTimeoutMs` is stopped. The default is 300000 (five minutes). It is set in `config.yaml` only.

```yaml skip
skills:
  scriptTimeoutMs: 300000
```

Skills are stored under `skillsRoot` (default `./skills`). See [Storage](/docs/settings/storage/).
