---
title: Create a skill
order: 1
updated: 2026-12-14
redirectFrom:
  - /docs/guides/write-a-skill/
---

The quickest way to make a skill is to run `/create-skill` in chat and describe what you want. You can also make one in **Settings → Skills**, or write the file by hand.

## Create a skill

#### In the app

1. Open **Settings → Skills** and select **+ New skill**.
2. Enter a **Name**, such as `my-new-skill`. This becomes the slash command, `/my-new-skill`.
3. Enter a **Description**. The agent and the slash menu show it, so say when the skill should be used.
4. Write the **Body**: the instructions the agent follows once the skill is invoked.
5. Select **Create skill**.

The new skill opens in its drawer, where you can add [scripts and references](/docs/settings/skills/skill-files/) and [evals](/docs/settings/skills/skill-evals/).

#### By hand

Create `skills/my-skill/SKILL.md` inside your config directory, or wherever `skillsRoot` points:

```markdown
---
name: my-skill
description: Summarize a pasted meeting transcript into decisions and action items.
---

When the user pastes a meeting transcript:

1. List every decision, one per line.
2. List every action item with an owner if one is named.
3. Ask which wiki domain to file the summary in before writing anything.
```

- `name` is the slash command: this skill is `/my-skill`.
- `description` is what the agent and the slash menu show.
- The body is the instructions. Keep it short, since it takes context.

## Try it

Type `/` in chat, pick your skill, and send a message. If the agent ignores the instructions, shorten them: a small model follows a short list better than a long essay.
