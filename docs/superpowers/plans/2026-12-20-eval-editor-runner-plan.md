# Plan — Eval editor sub-project 3: runner, reports, compatibility view

## Context

Spec (approved): `docs/superpowers/specs/2026-12-20-eval-editor-runner-design.md` (`dbea97c`). Sub-projects 1 and 2 are
committed. This one makes evals runnable against a provider, writes `data/reports/<run-id>.yaml`, and renders the
verdict, per-capability results and run comparison. Branch `claude/trusting-heisenberg-a75e8c`; no PR until asked.

## Findings that change the spec (fix the spec in task R0)

1. **The spec says "calls `runEval`". It cannot.** `runEval` (`lib/evaluations/src/runner.ts:1609`) loads a suite _by id
   from disk_, runs scenarios sequentially with only a console progress board (no callback, no abort), and writes
   legacy YAML/HTML (and SQLite). Instead `bin/eval-run.ts` calls the **exported `executeScenario`**
   (`runner.ts:857`) once per scenario with a hand-built `Suite` and the same `RunConfig` `bin/eval.ts` builds
   (`evalTools`, `buildEvalSystemPrompt`, `filterHarnessSections`, `extractRequestedToolIds`,
   `buildRequiredToolBlocks`, the three skill middlewares). Same per-scenario code path as the app and the legacy CLI,
   with per-trial progress, cancel between trials, and no legacy output. `lib/evaluations` stays untouched.
2. **Single-turn "should not call" is not expressible in the legacy schemas.** `!tool` negation exists only for
   `tool-sequence`, whose `turns` schema requires ≥2 entries (`orderedTurns(…, 2)`, `schemas.ts:85`). The executors
   themselves accept one turn (`executors/tool-sequence.ts:95`, runner branch at `runner.ts:1263`), and the adapter
   builds `Scenario` objects directly without calling the zod parse, so a one-turn `tool-sequence` with `tool: '!x'`
   runs. Spec text to change: adapter maps should-not-call to `tool-sequence` regardless of turn count.
3. The legacy runner requires a judge model; tool-call/tool-sequence scoring is deterministic and does not use it, so
   the model under test is passed as the placeholder (report records `judge: none`).
4. Providers are resolved by name from `config.yaml` via `resolveProviderConfig` (`api/src/services/provider-factory.ts:536`);
   `env.providers` has `name` and `defaultModel`. `--list-providers` prints only those two fields.
5. Existing reuse: `findUnknownExpectedTools` (`lib/evaluations/src/unregistered-tool-call.ts:31`), `getFailureCategory`
   (`failure-category.ts`: `malformed_tool_call | prose_question | unregistered_tool_call`), `applyEvalDeterminism`,
   `createProviderFromConfig`, `resolveEffectiveSampling` (as in `bin/eval.ts:114-160`), `contentHash`
   (`tools/eval-editor/src/domain/hash.ts`), `createStore`, `ReportSchema` (`domain/schemas.ts:101`), the existing two
   fixture reports in `tools/eval-editor/fixtures/data/reports/`, `resultsForEval` / `validationStatus`
   (`domain/reports.ts`), `capabilityHealth` and `coverage` (`domain/capabilities.ts`).
6. Boundary rule: the tool package must not import `lib/evaluations` main (pulls better-sqlite3) or `api/`. All logic
   in `tools/eval-editor/src/runner/` and `src/domain/` is pure and takes plain data; only `bin/eval-run.ts` (outside the
   tool, like `bin/eval.ts`) imports api and lib, and imports the tool's pure modules by relative path.

## Tasks (TDD; tests first; commit points marked)

**R0. Spec fix + plan copy.** Edit the spec: replace "calls `runEval`" with "calls `executeScenario` per scenario" (and
why, per findings 1–2), should-not-call always `tool-sequence`, add `--run-id`. Copy this plan to
`docs/superpowers/plans/2026-12-20-eval-editor-runner-plan.md`.

**R1. Report schema.** `domain/schemas.ts`: extend `ReportSchema` with optional `finishedAt`, `status`
(`complete|cancelled|failed`, default `complete`), `sampling {temperature?, seed?}`, `harness {sha}`, `dataHash`,
`judge`. Per result add optional `startedAt`. `domain/serialize.ts`: `reportToYaml` (fixed key order, like `evalToYaml`).
`domain/store.ts`: `writeReport(report)` (atomic, `.tmp` + rename, id validated). Tests: old fixture reports still parse;
round trip; key order; cancelled status; path-escaping run id rejected; failed rename leaves no temp file.

**R2. Adapter** `src/runner/adapter.ts`: `toScenarios(ev, trials)` → `Scenario[]` (typed with a local structural
type, no lib import). Ids `<evalId>#1…#k`; one user turn → `tool-call` (`input`, `tool`, `argChecks`), seeded tool
turns → `tool-sequence` (`turns` mapped `{user}` / `{tool,args,result}`), `shouldCall:false` → `tool-sequence` with
`'!tool'` and one-or-more turns; arg checks map 1:1; `trialsFor(ev, capabilities)` (capability `trials`, 3 if
unassigned); `buildSuite(scenarios)` returns the minimal `Suite` shape (`suite.id 'eval-editor'`,
`appliesHarnessSystemPrompt: true`). Tests: each mapping, trial expansion and ids, unassigned default, args-as-JSON
parse failure reported, negative single-turn builds a valid tool-sequence.

**R3. Run loop and report builder** `src/runner/run-loop.ts`: `runTrials({ trials, execute, signal, onEvent })`
runs trials in order, emits `start`/`progress`, stops between trials on abort, returns finished trials and whether it
was cancelled; a thrown error from `execute` becomes a failed trial with category `model-error` (run continues).
`src/runner/report.ts`: `buildReport({ runMeta, trials, evals })` groups trials by eval into `results`, sets `status`,
`dataHash` (hash of all eval hashes + capabilities), keeps the last failing trial's transcript. Tests: ordering,
progress counts, abort mid-run gives `cancelled` with partial results, thrown error is `model-error`, unfinished evals
omitted, transcript only for last failing trial, deterministic `dataHash`.

**R4. Verdict and compare** `domain/verdict.ts`: `evalPasses` (all trials), `capabilityScore`, `capabilityResults`,
`modelVerdict` (Not compatible / Compatible, with gaps / Compatible), uncovered capabilities, unassigned bucket,
`changedSinceRun(report, evals)` via `contentHash`, suspect exclusion from `validation.yaml`, cancelled runs exclude
unfinished evals. `domain/compare.ts`: per-capability score delta, changed evals (pass→fail, fail→pass), evals only in
one run counted separately. Tests: every verdict branch; threshold edges (score exactly at, one below); zero-eval
capability; `dependsOn` has no effect on the verdict; suspect excluded; compare only shared evals.
**Commit point** (R0–R4; all pure, all unit tests).

**R5. Run process and handlers.**
`src/integrations/run-process.ts`: `parseProtocolLine(line)` (zod, rejects unknown/garbled lines without throwing),
`createRunManager({ spawn, now, newId })`: single active run (second start returns `{ok:false, active}`), buffers
events and stderr tail, `subscribe(runId, listener)` replays buffered events, `cancel(runId)` signals the child,
child exit without `finish` ⇒ failed with stderr tail, `killAll()` on server exit. `spawn` is injected.
`src/handlers/run.ts`: `runForm` (providers via injected `listProviders`, capabilities, totals = evals × trials),
`startRun` (provider must be in the listed names; capability id passes `isValidId` and exists; nothing to run ⇒ refused;
returns argv array, never a shell string), `recentRuns`. `src/handlers/reports.ts`: `reportList`, `reportView`
(verdict, per-capability rows, per-eval rows, changed flags), `compareView`. Tests with fake child processes
(EventEmitter + PassThrough streams): start → progress → finish; bad JSON line ignored; exit without finish; cancel;
second start refused; stderr tail truncated; provider not listed refused; handlers against the memory store and the
fixture reports.

**R6. `bin/eval-run.ts`** (wiring only; not unit-testable here). Flags `--provider --capability --data-dir --run-id
--seed --temperature --list-providers`. `--list-providers`: print JSON `[{name, defaultModel}]` and exit.
Run: load evals/capabilities with the tool's `createStore(nodeFileSystem, dataDir)`; `findUnknownExpectedTools` against
`evalTools` names and refuse listing eval ids; build provider like `bin/eval.ts:114-160`; `toScenarios`; loop through
`runTrials` with `execute = (s) => executeScenario(s, suite, runId, config, {count:0,total:0})`; map `ScenarioResult` to
trial (`passed`, `getFailureCategory(details)`, transcript from `actualOutput`/conversation); emit protocol lines on
stdout (everything else to stderr); on SIGTERM abort the loop and still write the partial report; write via
`store.writeReport`. Root `package.json`: `"eval:run": "tsx bin/eval-run.ts"`. Document in AGENTS.md, and hand the
exact command to the user: `npm run eval:run -- --provider <name> --data-dir tools/eval-editor/data`.
**Commit point** (R5–R6).

**R7. Routes, views, scripts.** `routes/run.ts` (`GET /run`, `POST /run`, `GET /run/:id/events` SSE with replay,
`POST /run/:id/cancel`), `routes/reports.ts` (`GET /reports`, `/reports/compare`, `/reports/:runId`). Runner command is
`EVAL_EDITOR_RUNNER` (default `tsx bin/eval-run.ts` resolved from the repo root; split into command + args, spawned
without a shell, cwd repo root). Server wiring: `createApp` takes `runs` and a `listProviders`; `main` kills the child on
exit. Views `src/views/run/index.njk` and `src/views/reports/{index,show,compare}.njk` from
`docs/Design/eval-editor-mockups/eval-report-mockup.html` (verdict tile, heat row per capability with one cell per eval,
failure categories, eval table, banner for cancelled/changed); nav items **Run** and **Reports**; new component classes
in `styles.css`; `client/run.page.ts` (EventSource progress, cancel button; page degrades to a static view without JS).

**R8. E2E.** `e2e/lib/stub-eval-run.ts`: emits the line protocol and writes a canned report through the same `writeReport`
path; `--list-providers` returns `stub-good` and `stub-weak`; results depend on provider so two runs differ. Playwright
`eval-editor` server env sets `EVAL_EDITOR_RUNNER='npx tsx e2e/lib/stub-eval-run.ts'`. `e2e/tests/eval-editor-run.spec.ts`
(suite id 114, `@user-workflow`, serial): seed a capability plus evals via the editor's data dir, run `stub-good`, watch
progress, open the report (verdict Compatible), run `stub-weak` (Not compatible), compare the two, start a second run
while one is active (refused), cancel a run (report shows cancelled banner), clean up created reports and evals.

**R9. Docs and final.** `tools/eval-editor/AGENTS.md` (Run and Reports sections, runner protocol, `EVAL_EDITOR_RUNNER`,
what `bin/eval-run.ts` reuses, the `evalTools` mirror caveat), root `AGENTS.md` (`eval:run` command line), run the
`docs-recommendations` skill (internal tool, expect no docs-site change). Full lint, Prettier, `npm test`, e2e; commit
and push.

## Verification

From the repo root: `npm run lint`, `npx prettier --check .`, `npm test`, then
`PLAYWRIGHT_CHROMIUM_PATH=/opt/pw-browsers/chromium-1243/chrome-linux64/chrome npm run test:e2e:ci -- --project eval-editor`.
Manual here: run the tool with the stub runner, screenshot Run, a report and compare against the report mockup, check
JS-off view of a finished run, check a path-traversal `capability` and an unlisted provider are refused, confirm the spawn
call receives an argv array.

**Not verifiable here, said plainly in the final report:** `bin/eval-run.ts` against a real provider (this container has
no path to Ollama or other providers, AGENTS.md rule 5), so it is type-checked and its pure parts are tested, but no real
run has been seen. The user runs `npm run eval:run -- --provider <name> --data-dir tools/eval-editor/data` and checks the
report appears. Also not verified: that the hand-built single-turn `tool-sequence` negative behaves in the real runner
beyond reading `executors/tool-sequence.ts:95`; the first real run should include one should-not-call eval.

## Risks

`evalTools` is a manual mirror of the app's tools. `executeScenario` is exported but internal to the lib; its signature
may change (the wiring in `bin/eval-run.ts` is the only caller outside the lib). A full run is evals × trials sequential
model calls on a local model.
