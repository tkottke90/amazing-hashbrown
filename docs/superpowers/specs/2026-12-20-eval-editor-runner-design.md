# Eval editor tool: runner, reports and compatibility view

## Problem

The editor can author evals and import them from real threads, but nothing can
run them against a model. Without runs there are no reports, so none of the
original questions ("does this model work with the harness, and where does it
fall short?") can be answered from the tool. This sub-project adds running,
reports, and the page that turns reports into a verdict.

## Scope

Sub-project 3 of 3 (see `2026-12-20-eval-editor-tool-foundation-design.md`).

In scope:

- a runner script that executes the new-format evals with the harness's real
  provider, tools and system prompt, and writes `data/reports/<run-id>.yaml`
- a Run page in the tool: pick a provider, run all evals or one capability,
  watch progress, cancel
- the compatibility report page (verdict per model, per-capability results,
  failure categories)
- compare two runs

Out of scope: reference-validation runs (the Validation tab stays read-only and
empty until a later spec), importing legacy `suites/*.yaml`, any `expect` type
other than `tool-call`, scheduling or CI runs, changes to `lib/evaluations`
beyond what is listed below.

Mockups: `docs/Design/eval-editor-mockups/eval-report-mockup.html` (report) and
the existing editor mockups for the Run form's look.

## Keeping evals and the app in lock-step

An eval is only worth running if it measures what the app really does. So the
runner does not reimplement anything: it calls the existing `executeScenario`
(`lib/evaluations/src/runner.ts`) once per scenario with the same provider factory, tool list
(`evalTools`) and system prompt (`buildEvalSystemPrompt`) that `bin/eval.ts`
uses. A fix to prompt or tool setup reaches the legacy CLI and the new runner
together. `runEval` itself is not used: it loads a suite by id from disk, has no
progress callback or abort, and writes legacy YAML, HTML and SQLite output.
`executeScenario` is the per-scenario core it loops over, so the runner builds
the `Suite` and `RunConfig` in memory, loops itself, and gets per-trial progress
and cancel between trials. `lib/evaluations` is not changed.

Known limit: `evalTools` in `bin/eval-setup.ts` is a hand-maintained mirror of
the app's tools, not the live registry. That is a pre-existing weakness this
spec inherits rather than fixes. The runner fails a run up front when an eval
expects a tool that is not in the list (the existing
`findUnknownExpectedTools` check), naming the eval, so a typo in the editor's
free-text tool field is caught at run time, not scored as a model failure.

## Execution: a subprocess

A new script `bin/eval-run.ts` does the work; the tool spawns it. The tool
server never imports `api/` code, and a hung or crashing run cannot take the
editor down.

```
tsx bin/eval-run.ts --provider <name> [--capability <id>] [--data-dir <dir>]
                    [--run-id <id>] [--seed <n>] [--temperature <t>]
tsx bin/eval-run.ts --list-providers
```

`--list-providers` prints JSON: provider names with their default model id and
nothing else (no URLs, no keys). The Run form's dropdown comes from this. The
tool calls it once per page load of `/run` and shows a clear message if the
script fails (for example no `config/` directory).

Provider and sampling follow `bin/eval.ts`: provider chosen by name from the
harness config, temperature pinned to 0 and a fixed seed unless overridden
(Anthropic providers cannot take either and run unpinned; the report records
that). `tool-call` evals are scored deterministically, so no judge model is
used; `RunConfig` requires one, so the model under test is passed as a
placeholder and the report records `judge: none`.

### Adapter: eval to scenario

`lib/evaluations` stays untouched. The script contains a pure adapter,
`toScenarios(eval, trials)`:

- `input` turns become the scenario's turns: one user turn maps to a
  `tool-call` scenario, anything with seeded tool turns maps to `tool-sequence`
  (the same rule the API's eval export uses, `allowedExportTypes`)
- `expect.shouldCall: false` always maps to a `tool-sequence` scenario with the
  `'!tool'` form (negation exists only there), even with a single user turn. The
  legacy zod schema requires two turns, but the adapter builds scenario objects
  directly and never parses them, and the executors accept one turn.
  `argChecks` map one to one (`exists`, `equals`, `contains`, `oneOf`)
- each eval becomes `trials` scenarios with ids `<evalId>#1 … #k`, where `k` is
  its capability's `trials` (3 when the eval is unassigned). The runner loops over them with
  `executeScenario`

The adapter lives in `tools/eval-editor/src/runner/` as plain, fully unit-tested
functions that `bin/eval-run.ts` imports, so the mapping is tested without a
model. `bin/eval-run.ts` itself is thin wiring.

### Process protocol

The script writes one JSON object per line to stdout:

```
{"type":"start","runId":"...","total":51,"evals":17}
{"type":"progress","done":12,"total":51,"evalId":"...","trial":2,"passed":true}
{"type":"finish","runId":"...","report":"data/reports/<run-id>.yaml"}
{"type":"error","message":"..."}
```

Everything else (the legacy board output, logs) goes to stderr and is kept as
the run log. The script exits non-zero on `error`.

## Reports

`data/reports/<run-id>.yaml`, written atomically by the script when the run
finishes (or is cancelled: see below). The existing `ReportSchema` grows; old
fixtures stay valid because every new field is optional:

```yaml
runId: 2026-12-21-gpt-oss-20b
provider: ollama
model: gpt-oss:20b
startedAt: ...
finishedAt: ... # new
status: complete | cancelled | failed # new, default complete
sampling: { temperature: 0, seed: 42 } # new; omitted when unpinned
harness: { sha: <git sha of this repo> } # new
dataHash: <hash of all evals and capabilities at run time> # new
results:
  - evalId: ...
    trials: [true, true, false]
    failureCategory: no-tool-call # reuses lib/evaluations failure categories
    transcript: ... # last failing trial only
```

`dataHash` lets the report page say "evals have changed since this run" per eval
(each result is compared with the eval's current `contentHash`).

A cancelled run keeps what finished and is marked `cancelled`; the report page
shows it with a banner and excludes unfinished evals from the verdict.

## Run page

New nav item **Run**. `GET /run` shows the form (provider dropdown from
`--list-providers`, scope: all evals or one capability, trial count shown from
the capabilities, optional seed/temperature under "Advanced") and a list of
recent runs. Starting a run is `POST /run`; progress is read over
server-sent events at `GET /run/:id/events` (a plain `EventSource` in a small
page script; the page also works as a poll-less static view of a finished run).

Rules:

- one run at a time. Starting a second is refused with a message naming the
  active run (local models are single-GPU in practice)
- Cancel (`POST /run/:id/cancel`) sends SIGTERM to the child; the script writes
  the partial report and exits
- the server keeps the child handle and its tail of stderr in memory;
  restarting the tool forgets an in-flight run (the child is killed on server
  exit). A run that died without a report is shown as failed with its stderr
  tail
- runs are never started from a GET and the existing local-request guard
  applies; the spawn takes only values chosen from the validated form (the
  provider must be one of the listed names, capability ids pass `isValidId`).
  Nothing from the form is interpolated into a shell string

## Compatibility report page

`GET /reports` lists reports; `GET /reports/:runId` is the page from the report
mockup. All of it is computed by pure functions in `domain/verdict.ts`:

- **eval passes** when every trial passed (pass^k)
- **capability score** is the share of its evals that pass; the capability
  **passes** when the score is at least its `threshold`. A capability with no
  evals in the run has no score and is shown as "not covered"
- **model verdict**: any failing Required capability gives **Not compatible**;
  otherwise any failing Recommended capability gives **Compatible, with
  gaps**; otherwise **Compatible**
- `dependsOn` is informational: a capability whose dependency failed is shown
  with "depends on X, which failed" but is still scored and still counts

The page shows the verdict tile, a heat row per capability with one cell per
eval (all trials, some, none), the failure-category breakdown, and the per-eval
table with trials, category and a link to the eval. Evals whose `contentHash`
differs from the run's are marked "changed since this run". Evals flagged
`suspect` in `validation.yaml` are listed but excluded from scores, per the
mockup's note; with no validation data nothing is excluded.

## Compare two runs

`GET /reports/compare?a=<runId>&b=<runId>`: per capability the score in each
run and the delta, then evals whose result changed (pass to fail, fail to
pass), grouped by capability. Only evals present in both runs are compared;
the rest are counted and listed separately. The verdicts of both runs are shown
side by side.

## Architecture

Inside `tools/eval-editor/`:

- `src/runner/adapter.ts`: eval to scenarios (pure)
- `src/runner/report.ts`: scenario results to `Report`, including failure
  categories (pure)
- `src/domain/verdict.ts`: verdict, scores, compare (pure, shared with the
  browser if a page script needs it)
- `src/integrations/run-process.ts`: spawns `bin/eval-run.ts`, parses the line
  protocol, owns the single active run. The spawn function is injected
- `src/handlers/run.ts`, `src/handlers/reports.ts`: plain functions
- `src/routes/run.ts`, `src/routes/reports.ts`: thin wiring; `src/views/run/`,
  `src/views/reports/`; page scripts `run.page.ts` (SSE progress) and the
  report heat grid needs none
- `bin/eval-run.ts`: wiring only (config, provider, tools, `executeScenario`,
  line protocol)

## Errors

| Case                                         | Behaviour                                                               |
| -------------------------------------------- | ----------------------------------------------------------------------- |
| `--list-providers` fails or lists none       | Run form disabled; shows the script's message and where `config/` lives |
| Eval expects an unknown tool                 | Run refuses to start, listing eval ids and the unknown tool names       |
| No evals in scope                            | Start refused with "nothing to run"                                     |
| An eval file is invalid                      | It is skipped and listed on the run's start line; the run continues     |
| Provider unreachable or errors on every call | Run ends `failed`; the failing evals are not scored; stderr tail shown  |
| One call errors or times out                 | That trial is a failure with category `model-error`, run continues      |
| Tool restarts mid-run                        | Child is killed; no report is written                                   |
| Second run requested                         | Refused, names the active run                                           |

## Testing

- adapter and report builder: unit tests for each mapping (single versus seeded
  turns, should-not-call, each arg check, trial expansion and ids, unassigned
  default of 3, failure categories)
- verdict and compare: unit tests for every verdict branch, threshold edges,
  uncovered capabilities, cancelled runs, changed evals, suspect exclusion
- run process: external-orchestration tests with an injected fake child
  process emitting the line protocol (start, progress, finish, error, bad JSON
  line, exit without finish, cancel)
- handlers: single active run, scope selection, provider must be listed
- e2e (Playwright): a stub `bin/eval-run` command (a small script that emits
  the protocol and writes a canned report; chosen with an env var such as
  `EVAL_EDITOR_RUNNER`) so the Run flow, the report page, and compare are
  tested without a model
- the real `bin/eval-run.ts` against a real provider is **not** testable here
  or in CI: this environment has no path to local model providers. Per
  AGENTS.md rule 5, the spec does not claim it works until the developer has
  run it. The implementation hands off with the exact command:
  `tsx bin/eval-run.ts --provider <name> --data-dir tools/eval-editor/data`

## Decisions made without asking (please confirm or change)

- No judge model; tool-call evals only.
- `dependsOn` is display-only in the verdict.
- Unassigned evals run with 3 trials and belong to no capability, so they never
  affect the verdict (shown under "Unassigned" on the report).
- One run at a time.
- Cancelled runs are kept, not discarded.

## Known risks

- `evalTools` is a manual mirror of the app's tools; evals can pass against a
  tool list that has drifted from the app.
- Single-GPU local models make a full run slow (evals times trials calls); the
  Run page shows the total up front and supports cancel, but there is no
  time estimate.
- Failure categories come from `lib/evaluations`; if its categories change the
  report page's labels need to follow.
