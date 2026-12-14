---
title: Skill evals
order: 4
updated: 2026-12-14
---

An eval is a test case for a skill: a prompt, what a good answer looks like and checks the answer should pass. Evals let you change a skill's instructions and see whether it still behaves.

## Add an eval case

#### In the app

1. Open the skill and select the **Evals** tab.
2. Select **+ Add case**.
3. Enter the **Prompt** the user would send.
4. Enter the **Expected output**: a description of a good answer.
5. Enter **Assertions (one per line)**: statements about the answer that must be true.
6. Select **Save**. Select **Remove** on a case to delete it.

#### By hand

Cases live in `evals/evals.json` inside the skill folder.

```json
{
  "skill_name": "my-skill",
  "evals": [
    {
      "id": 1,
      "prompt": "Summarize this transcript: ...",
      "expected_output": "A list of decisions and a list of action items.",
      "assertions": ["Lists every decision on its own line"]
    }
  ]
}
```

Each case has an `id`, a `prompt` and an `expected_output`. `assertions` and `files` are optional.
