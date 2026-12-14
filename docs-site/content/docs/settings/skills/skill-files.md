---
title: Scripts and references
order: 3
updated: 2026-12-14
---

A skill can carry files. **Scripts** are programs the agent can run. **References** are documents it can read. While the skill is active, the invocation tells the agent exactly which files are available.

Scripts run on the machine hosting the app, so write them as you would any program you were about to run there. A script that runs longer than `skills.scriptTimeoutMs` is stopped (see [Skills](/docs/settings/skills/)).

## Add a file

#### In the app

1. Open the skill and select the **Scripts** or **References** tab.
2. Type a file name, such as `filename.js`, in the box at the top of the file list, then select **Add**.
3. Write the contents in the editor and select **Save**.

To remove a file, select **Delete** on its row in the file list and confirm. This cannot be undone.

#### By hand

Put scripts in `scripts/` and references in `references/`, next to `SKILL.md`:

```text
skills/my-skill/
  SKILL.md
  scripts/summarize.js
  references/style-guide.md
```

In the **Skills** list, small badges on a row (**Scripts**, **Refs**, **Evals**) show what the skill has.
