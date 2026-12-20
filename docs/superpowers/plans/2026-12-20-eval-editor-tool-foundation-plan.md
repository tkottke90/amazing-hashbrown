# Plan — Eval editor tool: foundation

## Context

The approved spec is `docs/superpowers/specs/2026-12-20-eval-editor-tool-foundation-design.md`
(commit `1cc10bb`). It adds a `tools/*` npm workspace holding `eval-editor`: an Express +
Nunjucks + Tailwind server-rendered app, started with `npm run tool:eval`, for authoring
capabilities and evals stored as YAML under `data/`. Sub-projects 2 (thread import) and 3
(runner) are out of scope.

Branch: `claude/trusting-heisenberg-a75e8c`. No PR until asked.

This repo has no `writing-plans` skill, so on approval this file is copied to
`docs/superpowers/plans/2026-12-20-eval-editor-tool-foundation-plan.md` (the format used by the
existing plans there) and committed with the first task.

## Findings that shape the plan

- `npm test` at the root runs `npm run test --workspaces --if-present`, so a `test` script in
  the new workspace joins CI automatically. Root `npm run build` is an explicit list and is
  left alone.
- API tests are Mocha + Chai, adjacent to source (`api/.mocharc.json`: `spec: src/**/*.test.ts`,
  `import=tsx/esm`). The tool copies that config.
- Prettier ignores `*.njk` and `docs/Design/`. ESLint covers `.ts` everywhere under the root config.
- `docs-site` shows the Tailwind v4 CLI pattern (`@tailwindcss/cli` + `tailwindcss` 4.3.3, exact pins).
- Pinned versions elsewhere: `express` 4.19.0, `yaml` 2.9.0, `zod` 4.4.3, `mocha` 10.7.0,
  `chai` 5.1.0, `tsx` 4.16.0. Use the same pins (`save-exact`).
- E2E: `e2e/playwright.config.ts` has per-app `webServer` entries and a dedicated `docs-site`
  project with its own `baseURL`, excluded from the other projects through `testIgnore`.
  Specs use the `suiteAnnotations` / `TestSuite` helpers in `e2e/lib/` (see
  `e2e/tests/eval-export.spec.ts`).
- The mockups are only in a session scratchpad. They must be copied into the repo so the
  implementation has a visual reference: `docs/Design/` already holds mockup HTML and is
  Prettier-ignored.
- Installing needs the private registry. Use a userconfig npmrc that reads `${NPM_TOKEN}` from
  the environment (never write the token to disk).

## Additions beyond the spec (flag at approval)

1. **Local-request guard.** The tool writes files and has no auth. Binding to 127.0.0.1 does not
   stop DNS rebinding or a cross-site form POST from a web page the developer has open. A small
   middleware rejects requests whose `Host` is not `localhost` / `127.0.0.1` / `[::1]` (with the
   configured port), and rejects `POST` requests whose `Origin` header is present and does not
   match. Logic is a plain tested function; the middleware is a thin wrapper.
2. **Id-as-path safety.** Ids become file names. Every store function validates the id against
   `^[a-z0-9][a-z0-9-]*$` before building a path, so `../` cannot escape `data/evals/`. Tested.
3. **Injectable filesystem.** The store takes a small `FileSystem` interface so unit tests use an
   in-memory fake, as AGENTS.md requires for unit tests. Real-disk behaviour is covered by the
   e2e spec.

## Tasks (TDD order; commit points marked)

### 0. Prep

- Copy the four mockups from the scratchpad into `docs/Design/eval-editor-mockups/`
  (`eval-report-mockup.html`, `eval-editor-mockup.html`, `eval-import-mockup.html`,
  `eval-capabilities-mockup.html`). Only capabilities and editor are built now; the others are
  kept as the reference for later sub-projects.
- Edit the spec's "Pages" intro to name that directory.
- Copy this plan into `docs/superpowers/plans/`.

### 1. Workspace scaffold

- `tools/eval-editor/package.json`: name `@tkottke90/tool-eval-editor`, private, `type: module`.
  Scripts: `build:assets`, `start`, `test` (`mocha`), `typecheck` (`tsc --noEmit` for server and
  client configs). Dependencies: `express` 4.19.0, `nunjucks`, `yaml` 2.9.0, `zod` 4.4.3.
  Dev: `esbuild`, `@tailwindcss/cli` + `tailwindcss` 4.3.3, `tsx`, `mocha`, `chai`, the
  `@types/*` set used by `lib/thread-reports`, `@types/express`.
- `tsconfig.json` (extends `tsconfig.base.json`, `NodeNext`, `types: ["node"]`) for server code
  and `tsconfig.client.json` (`lib: ["ES2022","DOM"]`, bundler resolution) covering `src/client`
  and `src/domain`. `test` runs `npm run typecheck` first so a node import leaking into the
  client graph fails CI, not just the build.
- `.mocharc.json` copied from `api/`.
- Root `package.json`: add `"tools/*"` to `workspaces`; add
  `"tool:eval": "npm run start --workspace @tkottke90/tool-eval-editor"`.
- Root `.gitignore`: `tools/eval-editor/public/`. (`.cache/` is already ignored.)
- Install with the userconfig npmrc, committing the lockfile change.
- Verify: `npm ls -w @tkottke90/tool-eval-editor` resolves; `npm run lint` unchanged.

### 2. Schemas and serialization (`src/domain/schemas.ts`, `serialize.ts`)

Tests first (`serialize.test.ts`, `schemas.test.ts`), all `[unit]`:

- capability and eval YAML round-trip to equal objects
- output key order is fixed (stable diffs); absent optional fields are omitted, not `null`
- ids with `/`, `..`, spaces, uppercase or empty are rejected
- `required: true` with `threshold < 100` parses but is reported by lint, not schema (keeps the
  editor able to open the file)
- `expect.type` other than `tool-call` is rejected with a message naming the supported types
- unassigned eval (no `capability`) is valid

Implement:

- zod schemas per spec: `Capability`, `CapabilitiesFile`, `Eval` with `expect` as
  `z.discriminatedUnion('type', [ToolCallExpect])`, `Origin`, minimal `Report` (run id, model,
  per-eval results with trials and failure category), `ValidationFile` (eval id → status, content
  hash).
- `parseEval` / `parseCapabilities` returning a result type with field-keyed messages the forms
  can show.
- `toYaml(eval)` used by both the preview and the store, so the preview is exactly what is saved.
- `contentHash(eval)` for the validation ledger.

### 3. Store (`src/domain/store.ts`, `fs.ts`)

Tests first with an in-memory `FileSystem` fake (`test-support/memory-fs.ts`):

- first start creates `data/` and an empty `capabilities.yaml`
- save then load capabilities round-trips
- `listEvals` returns valid evals plus an error entry (file name, message) for a malformed file
  and keeps going
- writing an eval is atomic: a failed rename leaves the previous file intact and no temp file
- a path-escaping id throws before any filesystem call
- deleting a missing eval is a no-op
- `listReports` skips unreadable reports; `readValidation` returns empty when the file is absent

Implement `createStore(fs, dataDir)` with `loadCapabilities`, `saveCapabilities`, `listEvals`,
`readEval`, `writeEval`, `deleteEval`, `listReports`, `readValidation`. A Node `FileSystem`
adapter wraps `node:fs/promises` (untested wiring).

**Commit point** after tasks 0 to 3 (lint, `prettier --check .`, `npm test` green).

### 4. Capability rules (`src/domain/capabilities.ts`)

Pure functions; tests first, one behaviour per test:

- `wouldCreateCycle`: self-dependency, two-node and three-node cycles, diamond (no cycle)
- `renameCapability`: rewrites `capability` on every referencing eval and every `dependsOn`;
  rejects a duplicate or invalid new id; leaves unrelated evals untouched
- `canDelete`: blocked while evals reference the capability, and lists them; blocked while another
  capability depends on it
- `capabilityHealth`: counts vs `minScenarios`, should-not-call vs `minShouldNotCall`,
  unvalidated evals, missing `meaning`; Required with `threshold < 100` warns
- `coverage`: per-capability totals, unassigned count
- `suggestCapability`: picks the capability whose assigned evals use the same tool most often;
  returns `null` when no match (labeled a suggestion in the UI)

### 5. Eval lint (`src/domain/lint.ts`)

Tests first:

- name, purpose and expected tool missing each give a critical finding
- id format; secret-like tokens and email addresses in turns give a critical finding
- a capability's should-call eval with no should-not-call sibling gives a warning, not for
  should-not-call evals themselves
- a clean eval returns only good findings and `blocksSave === false`

### 6. Reports and validation views (`src/domain/reports.ts`)

Tests first: `resultsForEval(reports, evalId)` returns newest-first rows with trials passed and
failure category; empty when no report mentions the eval; `validationStatus(eval, ledger)` is
`valid`, `stale` (hash differs) or `not-validated`.

### 7. Handlers (`src/handlers/`)

Plain functions, `(store, typedInput) -> viewModel | {ok:false, errors, form}`. Tests first with
the in-memory store:

- `forms.ts`: parse urlencoded bodies (turn arrays, checkboxes, numbers) into candidate objects;
  bad numbers become field errors, not exceptions
- capability handlers: list (grouped Required/Recommended with health), editor view model
  (cycle-disabled options), save create/update/rename, delete refusal message, assign picker
  search, unassigned inbox with suggestions, accept suggestions
- eval handlers: list with each filter (capability, level, polarity, origin, unassigned, text),
  error rows included, editor view model (preview YAML, lint, sibling balance), save (critical
  lint blocks, warnings do not, typed input is preserved on failure), delete, past-runs and
  validation tab data
- `local-guard.ts`: host and origin cases from "Additions" item 1

**Commit point** after tasks 4 to 7.

### 8. Server shell

- `src/server.ts`: `createApp({ store })` and a `main` that reads `EVAL_EDITOR_PORT` (default 4310) and `EVAL_EDITOR_DATA_DIR` (default `<tool>/data`), listens on `127.0.0.1`.
- Nunjucks env with `autoescape: true`; `express.urlencoded({ extended: true })`; static
  `public/`; local guard middleware; 404 page; error page for unexpected throws (message only,
  no stack).
- `src/routes/`: one file per area, each route calls a handler then `res.render` or `res.redirect`
  (POST then redirect). Untested thin wiring, per AGENTS.md.

### 9. Styles and asset build

- `src/styles.css`: `@import 'tailwindcss'; @source` over `src/views` and `src/client`; `@theme`
  tokens from the mockups' dark values (`page #0b0b0b`, `surface #191919`, `ink #efefef`,
  `ink-2 #9c9c9c`, `grid #303030`, `axis #474747`, `accent #338ced`, `sel #14283f`,
  `code-bg #101010`, plus the good/warn/crit status colors from the mockup `:root` block). Dark
  only, no toggle.
- `scripts/build-assets.ts`: runs the Tailwind CLI to `public/css/app.css` and bundles each
  `src/client/*.ts` entry with esbuild (`platform: 'browser'`, ESM) to `public/js/`.
- `start`: build assets, then `tsx src/server.ts`.

### 10. Views and client scripts, page by page

Views in `src/views/` (`layout.njk`, `partials/` for health badge, level chip, scenario row, flash
message). Each page is checked against its mockup in a browser screenshot before moving on.

a. Capabilities: list and coverage; editor (definition, scoring, depends-on, assigned table);
assign picker page; unassigned inbox. Client `capability-editor.ts`: live health, report-row
preview, impact panel, cycle-disabled checklist, imports `domain/capabilities.ts`.

b. Evals: list with GET filters and error rows; editor with classification, turns (add/remove via
plain submit buttons so no-JS works), expectation, sibling-balance panel, YAML preview and
lint, Past runs and Validation tabs. Client `eval-editor.ts`: live preview and lint via
`domain/serialize.ts` and `domain/lint.ts`.

Client scripts are DOM glue only; behaviour lives in `domain/` and is already tested.

### 11. Fixtures and seed

- `tools/eval-editor/fixtures/data/`: a small realistic set (5 Required and 2 Recommended
  capabilities from the mockup, about 12 evals including should-not-call, two fixture reports,
  a validation ledger). Used by unit tests where convenient and for local runs via
  `EVAL_EDITOR_DATA_DIR`.
- `data/` itself stays empty (just `capabilities.yaml` with an empty list), per "start fresh".

### 12. E2E

- `e2e/playwright.config.ts`: new `eval-editor` webServer (`npm run tool:eval` with
  `EVAL_EDITOR_PORT=4311`, `EVAL_EDITOR_DATA_DIR=tools/eval-editor/.cache/e2e-data`, url
  `http://127.0.0.1:4311/capabilities`) and an `eval-editor` project with its own `baseURL`; add
  its spec to the `testIgnore` lists of the other projects, as is done for `docs-site`.
- `e2e/tests/eval-editor.spec.ts`, `@user-workflow`: create a capability, create an eval, assign
  it, confirm the capability's eval count goes from 0 to 1, confirm renaming the capability moves
  the assignment, confirm delete is refused while assigned, then clean up the created files.
  Selectors use roles and labels.
- Add one smoke step: `/evals` lists an invalid YAML file as an error row (seed it in the temp dir
  from the spec), then remove it.

**Commit point** after tasks 8 to 12.

### 13. Docs

- `tools/eval-editor/AGENTS.md`: layout, how to run, env vars, "rules live in `domain/` and are
  shared with the client", "client graph must stay free of node imports".
- Root `AGENTS.md`: add `npm run tool:eval` to the commands block and one line on `tools/*`.
- No `docs-site` change (internal tool). Run the `docs-recommendations` skill to confirm.

### 14. Final verification and commit

See Verification. Commit with the repo's attribution lines; push to the feature branch.

## Verification

Run from the repo root:

```sh
npm run lint
npx prettier --check .
npm test                 # includes the new workspace's typecheck + Mocha
npm run test:e2e:ci -- --project eval-editor
```

Manual, in this environment (Chromium is preinstalled):

1. `EVAL_EDITOR_DATA_DIR=tools/eval-editor/fixtures/data npm run tool:eval`, open it with
   Playwright, screenshot Capabilities list, capability editor, unassigned inbox, Evals list,
   eval editor (all tabs), and compare each against the matching mockup.
2. Disable JS in one Playwright context and confirm saving a capability and an eval still works.
3. Confirm `curl -H 'Host: evil.example' http://127.0.0.1:4310/` is rejected and a cross-origin
   POST is rejected.
4. Confirm the server is not reachable on the machine's non-loopback address.

Not verifiable here: nothing in this sub-project calls a model provider, so there is no eval run
to hand off.

## Critical files

- New: `tools/eval-editor/**`, `docs/Design/eval-editor-mockups/*`, `e2e/tests/eval-editor.spec.ts`
- Modified: `package.json` (workspaces, script), `package-lock.json`, `.gitignore`,
  `e2e/playwright.config.ts`, `AGENTS.md`, the spec (mockup path)
- Reused for patterns: `api/.mocharc.json`, `lib/thread-reports/package.json` (nunjucks +
  Mocha deps), `docs-site/package.json` (Tailwind CLI), `e2e/tests/eval-export.spec.ts`
  (`suiteAnnotations`)
