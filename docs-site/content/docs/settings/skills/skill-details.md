---
title: Skill details
order: 2
updated: 2026-12-14
---

The **Details** tab of a skill holds its main fields. Open it from **Settings → Skills** by selecting **Edit** on a skill.

| Field in the app                   | In `SKILL.md`             | What it does                                                       |
| ---------------------------------- | ------------------------- | ------------------------------------------------------------------ |
| **Name**                           | `name`                    | The slash command. Set when the skill is created.                  |
| **Description**                    | `description`             | What the agent and the slash menu show. Say when to use the skill. |
| **License**                        | `license`                 | Optional. The license the skill is shared under.                   |
| **Tools this skill has access to** | `tools`                   | Tools offered to the model only while the skill is active.         |
| **Body**                           | the text after the header | The instructions the agent follows.                                |

## Give a skill tools

Some tools are not always available to the model. A skill can list tools that are offered only while the skill is active. See [Skills and skill-gated tools](/docs/concepts/skills/).

#### In the app

1. On the **Details** tab, find **Tools this skill has access to**.
2. Use **Search tools** to find a tool, then select it.
3. Select **Save**.

A tool id that is no longer in the tool list is marked as missing, because it may have been removed or renamed.

#### By hand

```markdown
tools: wiki_create_domain
```

List several tools separated by commas, in the frontmatter at the top of the file.

## Delete a skill

Select **Delete** on the **Details** tab and confirm. This cannot be undone. A skill that other tools depend on for gating cannot be deleted, and its **Delete** button is disabled.
