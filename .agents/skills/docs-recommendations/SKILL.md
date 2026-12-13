---
name: docs-recommendations
description: >
  Reviews the current branch's diff against main and recommends which user
  documentation pages (docs-site/content/docs) to update or add, without
  editing anything. Use before opening a PR, or when asked "do the docs need
  updating for this?", "what docs does this change affect?", or "check docs
  coverage for this branch". Not for writing the docs themselves.
---

Recommend documentation changes for the current branch. **Change nothing**: the output is a list the user reviews. Edit a Docs Page only after the user approves specific items.

Read `docs-site/AGENTS.md` first for what a Docs Page is, the Docs Sections, and the data-control wording rule.

## Steps

1. **Get the diff.** Run `git fetch origin main` if the remote is reachable, then `git diff --stat origin/main...HEAD` (fall back to `main...HEAD`). Read the diff of every changed file that is not a test, lockfile or generated output. Done when you can state, in one line each, what the branch changes for a person using the app.

2. **Pick out the user-visible changes.** A change is user-visible if a person would see it, set it, or be affected by it:
   - UI pages, controls, labels, flows (`ui/src/pages/**`, `ui/src/components/**`)
   - `config.yaml` options, defaults or validation (`api/src/config/env.ts`, `api/config.yaml.example`)
   - environment variables, ports, Docker or install steps (`Dockerfile`, `docker-compose.yml`, `bin/release.sh`, `.github/workflows/release.yml`)
   - providers and authentication (`lib/inference-adapter`, provider schemas)
   - skills, built-in skills, tools the agent can call (`api/src/services/default-skills.ts`, `api/src/agents/tools/**`)
   - what is stored where, or anything that leaves the machine (new outbound calls, new stored data)
   - terms in `GLOSSARY.md` that a user would meet

   Ignore refactors, tests, and internals with no observable effect. If nothing is user-visible, say so and stop.

3. **Find the pages each change touches.** List `docs-site/content/docs/**/*.md` and read the pages whose subject matches. For each user-visible change, decide one of: a page states something that is now wrong; a page is now incomplete; no page covers it. Search the pages for the old names, defaults and option keys rather than relying on titles. Done when every user-visible change maps to a page or to "no page covers this".

4. **Check the screenshots.** If the branch changes a screen that appears in `e2e/screenshots/shots.ts` (match the route and components), say the screenshots need regenerating with `npm run docs:screenshots`, and flag any Docs Page whose caption or alt text describes UI that changed. If a changed screen has no screenshot but a Docs Page describes it at length, suggest adding one.

5. **Check the data-control claims.** If the branch adds an outbound network call, a new place data is written, or telemetry of any kind, flag `concepts/your-data.md` and the home page's "You control your data" card as must-update, and check the wording rules in `docs-site/AGENTS.md`.

6. **Check the agent corpus.** Docs Pages are indexed into the Harness Docs behind `search_harness_docs`. If a recommended edit adds or renames a heading, note that the index rebuilds on the next build, and that a changed agent-facing answer is an LLM-facing change that needs an eval scenario per the root `AGENTS.md`.

7. **Report.** Present a ranked list, most important first. For each item give: the page (or the new page and its Docs Section), what is wrong or missing, and the branch change that caused it (file path). Mark each **must update** (page is now wrong) or **should add** (gap). Finish by asking which items the user wants applied. Do not edit any file until they answer.

## Output shape

```
1. [must update] docs-site/content/docs/reference/configuration.md
   `chat.contextWindow.maxTokens` default changed 32000 → 16000
   (api/src/config/env.ts:365)

2. [should add] Guides → "Connect a tracker": no page covers the new Todoist integration
   (api/src/adapters/tracker-todoist.ts)
```

If there are no items, say "No docs changes needed" and name the user-visible changes you checked.
