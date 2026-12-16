# Implementation plan: user-facing evaluations

## Context

The approved spec (`docs/superpowers/specs/2026-12-16-user-evaluations-design.md`) turns the developer eval harness into a user feature: check a model against the harness (Capabilities, Verdicts, Recommendation, Leaderboard, Compare) and author, run and read a skill's evals from the UI. This plan sequences the build into short-lived trunk-flow PRs, each independently mergeable and green on `npm run lint`, `npx prettier --check .`, `npm test`. Spec section numbers are cited as §n.

Ground rules that apply to every phase:

- Tests ship with the code, adjacent to the source, tagged `[unit]` / `[orchestration]` / `[external-orchestration]`. Routes stay thin: all logic is in Express-agnostic handler functions (root `AGENTS.md`).
- UI changes ship with Playwright coverage (`e2e/`, mocked via `page.route()` including SSE) and use `@preact/signals`, per `ui/AGENTS.md`.
- Composition over customization: each rule below is its own small unit; no config-driven generic.
- LLM-facing behaviour (Built-In Evaluations, the Judge Rubric, skill expansion) needs eval scenarios. Agents cannot run them (EDD rule 5): the plan hands the user exact `npm run eval` commands and never reports a pass unseen.
- Before picking a migration number, check every `MIGRATIONS` array in the repo (comment in `lib/evaluations/src/store.ts`; latest used there is v39).

## What already exists (reuse, do not rebuild)

- Scoring: `executeScenario(scenario, suite, runId, config, humanIndex)` in `lib/evaluations/src/runner.ts:857` and the executors in `lib/evaluations/src/executors/`. `RunConfig` (runner.ts:112) carries model, judge model, tools, system prompt and the injected skill middlewares.
- Skill wiring: `bin/eval.ts` builds the real `createSkillExpansionMiddleware`, `createSkillGatedToolsMiddleware`, `createToolSyntaxMiddleware` against a throwaway `SkillsManager`. The API must build the same three against the real singleton `skillsManager` (`api/src/services/skills-manager.ts`).
- Sampling: `resolveEffectiveSampling`, `createProviderFromConfig`, `applyEvalDeterminism`, `createProvider(name, model)` in `api/src/services/provider-factory.ts`.
- Capacity: `getProviderQueue().withSlot(provider, 'async', fn, { signal, caller })` (`api/src/services/provider-queue.ts`). Chat uses `'sync'`, which already drains first. Caller identity for the Monitoring page: `api/src/services/caller-identity.ts`.
- Store: `EvaluationsStore` in `lib/evaluations/src/store.ts` (migrations array, `RawEvalRunSchema` pattern), booted via `api/src/services/evaluations.ts`.
- Pricing: `inputPricePerM` / `outputPricePerM` per model (`api/src/config/env.ts:19`), seeded to `CostStore` in `api/src/services/usage.ts`.
- Live events: `api/src/routes/v1/events.route.ts` + `services/broadcast.ts` (app-level SSE), and the keepalive helper `routes/v1/sse-keepalive.ts`. The new Batch SSE route follows the same header/keepalive pattern.
- Skill evals API: `GET/PUT /skills/:name/evals` in `routes/v1/skills.route.ts` + `EvalCaseSchema` in `skills.handlers.ts:~95-104`; library type `EvalCase` in `lib/skills-manager/src/types.ts:101`.
- UI: sidebar items in `ui/src/components/thread-sidebar.tsx` (~line 339-430), routes in `ui/src/app.tsx`, skill drawer `ui/src/pages/settings/skill-evals-tab.tsx`, Eval Export dialog `ui/src/components/eval-export-dialog.tsx` and `ExportEvalAction` in chat messages, `use-provider-activity.ts` for a live-hook pattern.

## Phase 1: library changes (lib/evaluations, lib/skills-manager)

1. **Typed checks in `EvalCase`** (`lib/skills-manager/src/types.ts`): add optional `checks` as a discriminated union on `kind` (`contains`, `not_contains`, `calls_tool` with optional argument condition, `not_calls_tool`, `matches`). `assertions` unchanged (Statements). Mirror in `EvalCaseSchema` (`skills.handlers.ts`). Tests: old files still parse; unknown kind rejected.
2. **`runScenario` single-Scenario entry** in `lib/evaluations/src/runner.ts`: a thin exported function that wraps `executeScenario` for one Scenario, one model, one Judge, taking sampling-bound models and returning the typed result plus tool calls, tokens and latency. `runEval` is refactored to call it, so there is one scoring path (§12). Existing runner tests must stay green untouched.
3. **Rubric judging for user Evaluations:** extend the `llm-judge` executor with a rubric-list mode (yes/no per criterion with reason, pass when all pass) selected by a scenario field, leaving dev 0-10 scoring as is. New eval scenarios cover it (hand-off to user).
4. **Check scoring** for `contains` / `not_contains` / `matches` (deterministic executor reuse) and tool checks (tool-call executor reuse), combined into one Scenario result with per-Check detail.

## Phase 2: pure domain units (new `lib/evaluations/src/user/` or `api/src/services/evaluations/`)

Small, separately tested, no I/O:

- `setup-key.ts`: Candidate identity + Judge + Evaluation Content Hash + Skill Content Hash to a stable key; Candidate-only key for Leaderboard rows (§9).
- `content-hash.ts`: Evaluation Content Hash (canonical JSON of Scenarios); Skill Content Hash over the exact `expandSkill` output plus gated tool names (§11).
- `evals-json-to-scenarios.ts`: deterministic conversion, ids to strings, generated purpose, text-file inlining with size cap, errored on missing/binary/oversized file (§11).
- `verdict.ts`: pooled Pass Rate to Verdict bands, Not assessed rules (missing Run, unscored judge Scenarios, over 20% errored), Fit Score, Role Floors, Recommendation, Full-implies-Sub-Agent (§4). Bands, weights, floors are constants in one `catalog-values.ts` marked placeholder.
- `cost-estimate.ts`: call counts, low/high range per role from prices, "unknown" handling, confirmation decision (threshold, unknown-on-hosted) (§7).
- `report.ts`: derive a Report from Runs/Trials: pooling by Setup Key, Leaderboard rows, regression callout, Compare with setup-differences (§8).
- `rule-sentence.ts`: rule-generated headline and lever sentence (no LLM).

## Phase 3: storage and config (api, lib/evaluations store)

1. One new migration in `EvaluationsStore`: tables `evaluation_batches`, `evaluation_runs`, `evaluation_trials` (columns per §9, sampling values nullable, typed stop reason enum, indexed Setup Key and Candidate key). Dev tables untouched. Zod raw-row schemas in the existing style.
2. Store methods: create Batch/Run, append Trial, update status, find by Setup Key / Candidate key, list for Leaderboard, delete by key (blocked while queued/running), mark `running`/`queued` as `interrupted` on boot.
3. Custom-cases table for built-in skills, keyed by skill name, validated by the same case schema (§9, §11).
4. `evaluations` config section in `api/src/config/env.ts` (threshold $1.00, default Trials 3, timeout 120s, default Judge preference) and its Settings UI card in a later phase.
5. Built-In catalog loader: `evaluations/builtin/*.yaml` + Catalog Version file, validated at boot, plus a loader test and a schema test that every file declares exactly one Capability (§9).

## Phase 4: orchestrator (api/src/services/evaluation-orchestrator.ts)

Composes Phase 1-3 units; owns:

- Queue: a one-at-a-time executor over Batches (Runs in sequence), each model/Judge call inside `withSlot(provider, 'async', ...)` with an abort signal; a new evaluation `CallerIdentity` kind so the Provider Activity Monitor can show it (read `caller-identity.ts` first).
- Candidate/Judge model construction from the Candidate's sent sampling (reusing `createProviderFromConfig` / `resolveEffectiveSampling`), seed varied per Trial, Judge pinned to temperature 0.
- Trial loop with 120s timeout, one retry then errored, three consecutive provider failures auto-stop, spend guard at 2x estimate top, usage-less Runs skip the guard (§6a, §7).
- Skill Scenarios: build the three real middlewares against the live skills manager, run via `runScenario` (§11).
- Persist-then-emit progress: events `run_started`, `trial_finished`, `waiting`, `run_finished`, `batch_finished` via a per-Batch writer registry; a snapshot on connect.
- Stop (abort in-flight, keep Trials) and boot recovery marking interrupted Runs, called from `api/src/index.ts` next to the other boot recoveries.

Tests: orchestration with stub models and a stub store (stop mid-Run, restart recovery, queue lane choice, spend guard, consecutive failures); external-orchestration tests for provider error mapping.

## Phase 5: API routes (api/src/routes/v1)

New `evaluations.route.ts` / `evaluation-batches.route.ts` etc. registered in `routes/v1/index.ts`, with `*.handlers.ts` functions (typed args in, result out) for the §10 table: `GET /evaluations`, `POST /evaluation-estimates`, `POST /evaluation-batches` (409 `confirmation_required`), `GET /evaluation-batches/:id`, SSE `/events`, `POST /stop`, `GET /evaluation-leaderboard`, `GET /evaluation-reports[/:setupKey]`, `GET /evaluation-compare`, `DELETE /evaluation-reports/:setupKey`, `DELETE /evaluation-candidates/:candidateKey`. Extend the skills evals routes for `checks` and for the built-in-skill Custom cases. Add an API doc page under `docs/App-Docs/`. Playwright functional coverage runs against a mocked provider.

## Phase 6: UI (ui/src/pages/evaluations + shared components)

Following the prototype `docs/Design/2026-12-13-user-evaluations-v1-prototype.html` and the dark tokens in `ui/src/style.css`:

1. Sidebar item and route (`/evaluations`), landing page with Leaderboard plus recent Reports (screens 1, 1b).
2. First-check flow with collapsed Customize, pre-run Cost Estimate card, confirmation button, Judge picker with the self-judging warning (screens 1, 2).
3. Running view over SSE (new `use-evaluation-batch` hook, pattern from `use-provider-activity.ts`), Stop, interrupted banner.
4. Report with Recommendation headline, KPI card, heat-cell matrix, Evaluation detail, Judge detail with Rubric, Compare, delete with confirm (screens 3, 4, 4b, 5).
5. Providers entry point ("Check this model") and the "Use these settings in Providers" pre-filled link (no silent write).
6. Skill Evals tab rewrite (`skill-evals-tab.tsx`): Statement-first editor, "+ Add another kind of check" menu, Advanced, legacy-string files, Built-In read-only beside Custom, Run card and per-check results, "skill changed" marker (screens 6, 6b, 6c, 6e).
7. Chat "Add to a skill's evals" action next to `ExportEvalAction`, dialog with masked secrets and a "Suggest statements" Judge call (screen 6d).
8. Settings: `evaluations` section card.
   Shared presentational pieces (Verdict pill, heat cell, Trial dots, check row) go in `ui/src/components/`, used by 2+ screens.

## Phase 7: catalog content, calibration, docs

1. Author the four Capabilities' Built-In Evaluations by copying Scenarios from `suites/*.yaml` (excluding `human`), one Capability per Evaluation. Each Scenario needs a `purpose`.
2. **Calibration (the user runs this):** run the catalog against known-good and known-poor models; set Verdict bands, Capability Weights, Role Floors, thresholds in `catalog-values.ts` so Recommendations match the user's judgment. The agent will hand over the exact commands per suite (`npm run eval -- --suite <id> --model <provider> --judge-model <provider>`) and will not report results it has not seen.
3. User docs page (`docs/App-Docs/Evaluations.md` rewrite or new page; the old one is history) and in-context help text; update `docs-site` if it mirrors App-Docs.
4. One ADR if wanted: "user evaluations use new tables beside the dev tables" (hard to reverse, surprising, a real trade-off).

## Suggested PR slicing (trunk flow, short-lived branches)

1. Phase 1 (library). 2. Phase 2 (pure units). 3. Phase 3 (storage + config + catalog loader, with a stub catalog). 4. Phase 4 (orchestrator). 5. Phase 5 (routes). 6. Phase 6a (landing, first-check flow, running, Report, Compare, Providers entry). 7. Phase 6b (skill Evals tab, chat promote, settings card). 8. Phase 7 (catalog content, calibration, docs).
   Phases 1-2 can proceed in parallel; 3 depends on 2; 4 on 1-3; 5 on 4; 6 on 5.

## Verification

- Per PR: `npm run lint`, `npx prettier --check .`, `npm test`; UI PRs also `npm run test:e2e:ci`.
- Phase 4: orchestration tests prove lane choice, stop keeps Trials, restart marks interrupted, spend guard and consecutive-failure auto-stop.
- After Phase 5: against a running API with a local Ollama model, `POST /evaluation-estimates`, start a Batch, watch `/events`, Stop it, restart the API and confirm `interrupted`, then fetch the Report and Leaderboard. Confirm chat latency is unaffected while a Batch runs (sync lane).
- After Phase 6: `npm run dev:api` and `npm run dev:ui`; walk the manual flow in a browser: first check, confirm over-threshold, stop, Compare two Reports, delete a Report, edit and run a skill's evals including an old string-only `evals.json`, add a case from a chat response. The same steps are the Playwright specs.
- Phase 7: the user's calibration runs; no calibrated claim until their output is seen.

## Open risks

- `CallerIdentity` is keyed by `threadId`; an evaluation caller needs a clean variant (verify in `caller-identity.ts` before Phase 4).
- Provider usage reporting varies; the spend guard and cost display must degrade (spec §7) and need external-orchestration tests per provider type.
- Judge Rubric mode and skill expansion are LLM-facing: scenarios must be written and run by the user before those behaviours are called verified.
