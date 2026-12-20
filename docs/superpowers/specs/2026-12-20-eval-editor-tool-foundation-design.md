# Eval editor tool: foundation

## Problem

Users have no way to measure how well a specific model works with the harness.
The existing eval system (`lib/evaluations`, `bin/eval*.ts`, `suites/*.yaml`)
is a developer harness: scenarios are flat YAML with no grouping by what they
prove, no record of where a scenario came from, and no view of coverage.
Calibration ends up subjective.

The design discussion settled on organizing evals by **capability** (a thing a
model must be able to do), with each capability marked **Required** or
**Recommended**, and each eval assigned to exactly one capability. That needs
an authoring tool.

## Scope

This is sub-project 1 of 3. It is the foundation only.

| #   | Sub-project                                                                              | Status        |
| --- | ---------------------------------------------------------------------------------------- | ------------- |
| 1   | Tool foundation: workspace, server shell, data layer, capability and eval pages          | **this spec** |
| 2   | Thread import: async-generator fetch from an API, `.cache`, review UI, accept as a draft | later spec    |
| 3   | Runner and launch: runner for the new format, Run button, progress, `data/reports`       | later spec    |
| -   | Importer for the legacy `suites/*.yaml` into the new format                              | after 1 and 3 |

Out of scope here: thread import, `.cache`, the runner and Run button, the
compatibility report page, the legacy importer, authentication.

The legacy `suites/` directory and `bin/eval*.ts` are untouched. The new tool
owns its own data and eventually replaces them; legacy evals are brought in by
a one-way import later, not exported to `suites/`.

## Workspace and layout

A new npm workspace glob `tools/*` sits at the repo root beside `lib/*`. It is
where development tools are built from now on. The first tool is `eval-editor`.

```
tools/eval-editor/
  package.json     "@tkottke90/tool-eval-editor"
  src/
    server.ts      Express app factory and listen
    routes/        thin adapters from HTTP to handlers
    handlers/      plain functions, typed args in, view model out; no Express types
    domain/        zod schemas, YAML store, lint, capability health, YAML serialization
    views/         Nunjucks: layout, pages, shared partials
    client/        one small TypeScript entry per page; imports rules from domain/
  public/          build output (gitignored): Tailwind CSS and client bundles
  data/            committed; the tool's source of truth
    capabilities.yaml
    evals/<id>.yaml
    reports/<run-id>.yaml     read-only here
    validation.yaml           read-only here
```

Root `package.json`:

- add `"tools/*"` to `workspaces`
- add `"tool:eval"`: builds Tailwind and the client bundles, then starts the
  server with `tsx`

Stack: TypeScript, Express 4 (as `api/`), Nunjucks, Tailwind v4 CLI (as
`docs-site/`), esbuild for client bundles, `yaml`, zod 4. Dark theme only; no
theme toggle. Not an SPA: every page is server-rendered Nunjucks.

Runtime settings:

| Variable               | Default       | Purpose                                         |
| ---------------------- | ------------- | ----------------------------------------------- |
| `EVAL_EDITOR_PORT`     | `4310`        | listen port                                     |
| `EVAL_EDITOR_DATA_DIR` | `<tool>/data` | data root; the e2e spec points it at a temp dir |

The server binds to `127.0.0.1`, not `0.0.0.0`. The tool writes files and has
no authentication, so it must not be reachable from the LAN.

## Data model

Everything is YAML on disk, validated by zod on read and on write. The schemas
are new and live in `domain/`, independent of `lib/evaluations`. The legacy
importer maps old scenarios into them.

### `data/capabilities.yaml`

One file holding a list. Each capability:

| Field              | Type     | Notes                                                  |
| ------------------ | -------- | ------------------------------------------------------ |
| `id`               | string   | unique, filename-safe, kebab-case                      |
| `name`             | string   |                                                        |
| `required`         | boolean  | Required (true) or Recommended (false)                 |
| `description`      | string   | for developers                                         |
| `meaning`          | string   | what failing this means for a user, in plain language  |
| `trials`           | integer  | k, trials per eval                                     |
| `threshold`        | integer  | all-trials percentage needed to pass; 100 for Required |
| `minScenarios`     | integer  | minimum evals for a healthy capability                 |
| `minShouldNotCall` | integer  | minimum should-not-call evals                          |
| `dependsOn`        | string[] | capability ids; no cycles                              |

### `data/evals/<id>.yaml`

One file per eval, so diffs and review stay small.

| Field        | Notes                                                                            |
| ------------ | -------------------------------------------------------------------------------- |
| `id`         | unique, filename-safe; equals the file name                                      |
| `name`       |                                                                                  |
| `purpose`    | required: why this eval matters, per the EDD rule in AGENTS.md                   |
| `capability` | capability id; absent means unassigned                                           |
| `origin`     | `{ kind: thread-export \| hand-written \| legacy-suite, ref }`                   |
| `input`      | the conversation turns                                                           |
| `expect`     | discriminated union on `type`; each type has its own typed fields, no `meta` bag |

Only one `expect` type ships in this sub-project: `tool-call` with `tool`,
`shouldCall` (false marks a should-not-call eval) and optional `args` checks.
Tool-call evals are code-graded, which is the priority for compatibility. The
union is built so `tool-sequence`, `llm-judge` and others can be added later
without breaking existing files. Each type is added together with its grader in
sub-project 3, so the editor never offers a form with no runner behind it.

An eval carries no Required/Recommended flag. Level comes from its capability.

### Read-only in this sub-project

- `data/reports/<run-id>.yaml`: run results, written by sub-project 3. The Past
  runs tab renders whatever exists. Until the runner exists, fixture reports
  cover development and tests.
- `data/validation.yaml`: reference-validation status per eval, keyed by a
  content hash so editing an eval makes its validation stale. Until the runner
  exists everything reads "not validated".

### Derived, never stored

Scenario counts, should-not-call counts, coverage, and health checks (too few
evals, no should-not-call eval, unvalidated evals).

### Write behavior

- Writes are atomic: write a temp file, then rename.
- Renaming a capability id rewrites the `capability` field of every eval that
  references it, and any `dependsOn` entries, in the same operation.
- Deleting a capability is blocked while evals reference it.
- Ids must be unique and filename-safe.
- Last write wins, no locking: a single-user local tool with git as the safety
  net.
- A file that fails validation appears as an error row on its list page instead
  of crashing the tool, and can be opened and fixed.
- A missing `data/` is created on first start with an empty `capabilities.yaml`.

## Pages

One shared layout with a top nav: **Capabilities** and **Evals**. Thread import
adds a third item in sub-project 2. Pages follow the HTML mockups in
`docs/Design/eval-editor-mockups/` (capabilities and editor are built here; the
report and import mockups are the reference for later sub-projects), in dark
theme only.

| Route                                            | Page                                                        |
| ------------------------------------------------ | ----------------------------------------------------------- |
| `GET /`                                          | redirect to `/capabilities`                                 |
| `GET /capabilities`                              | capability list and coverage                                |
| `GET /capabilities/new`, `GET /capabilities/:id` | capability editor                                           |
| `POST /capabilities`, `POST /capabilities/:id`   | save (create / update, including rename)                    |
| `POST /capabilities/:id/delete`                  | delete (blocked while evals are assigned)                   |
| `GET /capabilities/:id/assign`                   | assign picker (search form with checkboxes); `POST` applies |
| `GET /capabilities/unassigned`                   | unassigned inbox with suggestions; `POST` accepts them      |
| `GET /evals`                                     | eval list with filters                                      |
| `GET /evals/new`, `GET /evals/:id`               | eval editor, with Past runs and Validation tabs             |
| `POST /evals`, `POST /evals/:id`                 | save                                                        |
| `POST /evals/:id/delete`                         | delete                                                      |

### Capability list and coverage

Rows are grouped Required and Recommended, each with a health badge, eval
count, should-not-call count, k and threshold. An Unassigned item at the top
shows how many evals have no capability. Coverage is computed per request by
reading `data/`; at this scale an index is not needed.

### Capability editor

Sections as in the builder mockup: definition, scoring (Level radio, k,
threshold, minimums), depends-on, and the assigned-evals table. The depends-on
checklist disables any choice that would create a cycle, and the server rejects
cycles again on save. The assign picker is a normal page, not a modal. Unassigned
suggestions are a crude match on the tool name and are labeled as suggestions.

### Eval list

Table columns: id, name, capability, level, should-call or should-not-call,
validation status, origin. Filters (capability, level, polarity, origin,
unassigned, free text) are query-string GET forms, so filtered views are
shareable URLs. Invalid files appear as error rows.

### Eval editor (single-eval drill-down)

As in the editor mockup: classification (capability, with level shown
read-only), conversation turns, expectation, a sibling-balance panel, and a
live YAML preview with lint.

- **Past runs** tab: reads `data/reports/*.yaml` and lists results for this eval
  (run, model, trials passed, failure category, transcript link). Shows "no runs
  yet" when there are none.
- **Validation** tab: read-only from `validation.yaml`.
- Lint findings are critical or warning. Critical findings block save; warnings
  do not.
- Lint rules: name, purpose and expected tool present; id format; secret and
  email detection in turns; warning when a capability's eval has no
  should-not-call sibling.

## Interactivity

Pages are server-rendered and every form saves with a normal POST and redirect,
with or without JavaScript. Each editor page adds a small client script for
live feedback: YAML preview, lint, health checks and the impact panel.

To avoid the usual drift between client and server rules, each rule set (YAML
serialization, lint, capability health, cycle detection) lives once in
`domain/` and is imported by both the server and the client entry. `npm run
tool:eval` bundles the client entries with esbuild into `public/`.

## Errors

- Validation failures re-render the form with inline messages and keep what the
  user typed.
- Unknown routes return a plain 404 page.
- A failed write (permissions, disk) re-renders the form with the error and
  changes nothing on disk.

## Testing

Per AGENTS.md, application code ships with tests; tests sit beside the source.

- **Unit** (Mocha + Chai, matching `api/` and `lib/`):
  - `domain/`: lint rules, health checks, cycle detection, capability rename
    rewriting, delete blocking, YAML round-trip, atomic write, invalid-file
    handling, schema validation per type.
  - `handlers/`: typed args in, view model out, including error and filter
    cases.
- Routes are thin adapters and stay untested, per the orchestration-test
  guidance in AGENTS.md.
- **E2E** (one Playwright spec in `e2e/`, tagged `@user-workflow`): start the
  tool against a temp `EVAL_EDITOR_DATA_DIR`, create a capability and an eval,
  assign the eval, and check the capability's coverage count changes. Covers
  the rendered pages and the client scripts, which the unit tests do not.

## Documentation

This is an internal development tool, not a user-facing feature, so no
`docs-site` page changes. Add `tools/eval-editor/AGENTS.md` with the layout,
how to run it, and the rule that rules live in `domain/` and are shared with
the client. Add a short entry for `npm run tool:eval` and the `tools/*`
workspace to the root `AGENTS.md`.

## Decisions recorded

- New data and schemas, not an extension of `lib/evaluations`; legacy imported
  later.
- Tool launches runs eventually, but that is sub-project 3, not this spec.
- Vanilla TypeScript page scripts with shared rules and an esbuild bundle,
  instead of htmx fragments, chosen by the user; the shared `domain/` modules
  are the mitigation for rule drift.
- `tool-call` is the only eval type in the editor for now.
