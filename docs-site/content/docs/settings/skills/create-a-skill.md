---
title: Write a skill
order: 1
updated: 2026-12-13
redirectFrom:
  - /docs/guides/write-a-skill/
---

A skill is a folder with a `SKILL.md` file. The quickest way to make one is to run `/create-skill` in chat and describe what you want. To write it by hand:

## The file

Create `skills/my-skill/SKILL.md` inside your config directory (or whatever `skillsRoot` is set to):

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
- `description` is what the agent and the slash menu show, so say when to use it.
- The body is the instructions the agent follows once the skill is invoked. Keep it short, since it takes context.

## Give it tools

If the skill needs a tool that is not always available, list it in a `tools` field in the frontmatter, comma separated. Those tools are only offered to the model while your skill is active. See [Skills and skill-gated tools](/docs/concepts/skills/).

```markdown
tools: wiki_create_domain
```

## Scripts and references

Put scripts in a `scripts/` folder and reference documents in `references/`. While the skill is active the agent can read a reference or run a script, and the invocation tells it exactly what is available. Scripts run on the machine hosting the app, so write them as you would any program you were about to run on that machine.

## Try it

Type `/` in chat, pick your skill, and send a message. If the agent ignores the instructions, shorten them: a small model follows a short list better than a long essay.
