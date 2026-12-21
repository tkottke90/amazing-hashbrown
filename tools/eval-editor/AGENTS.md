# AGENTS.md — tools/eval-editor

Developer tool for authoring compatibility evals: capabilities (what the harness needs a model to do) and the evals that cover them. Server-rendered Express + Nunjucks, small vanilla TS page scripts, Tailwind, dark mode only. **Not an SPA** and not part of the shipped app.

Design: `docs/superpowers/specs/2026-12-20-eval-editor-tool-foundation-design.md`. Visual reference: `docs/Design/eval-editor-mockups/`.

## Run

```sh
npm run tool:eval          # from the repo root; builds assets, serves http://127.0.0.1:4310
```

| Env var                | Default                             | Purpose                                                                  |
| ---------------------- | ----------------------------------- | ------------------------------------------------------------------------ |
| `EVAL_EDITOR_PORT`     | `4310`                              | Port (always binds 127.0.0.1)                                            |
| `EVAL_EDITOR_DATA_DIR` | `tools/eval-editor/data`            | Where the YAML files live                                                |
| `EVAL_EDITOR_RUNNER`   | `node --import tsx bin/eval-run.ts` | Command the Run page spawns (split on spaces, no shell, cwd = repo root) |

`fixtures/data/` is a realistic sample set: `EVAL_EDITOR_DATA_DIR=tools/eval-editor/fixtures/data npm run tool:eval`.

## Layout

- `src/domain/` — pure rules (schemas, serialization, lint, capability rules, draft conversion) and the YAML store. **Shared with the browser**: anything the client bundle imports must not import node builtins. `hash.ts`, `fs.ts` and `store.ts` are server-only. `npm run typecheck` (part of `npm test`) enforces this with `tsconfig.client.json`.
- `src/handlers/` — plain functions, typed in and out, no Express types. Test these, not routes.
- `src/routes/` — thin untested adapters from a handler result to a response.
- `src/views/` — Nunjucks templates (autoescape on). `src/client/*.page.ts` — DOM glue only, bundled to `public/` (gitignored) by `scripts/build-assets.ts`.
- `src/runner/` — pure pieces of a run: `adapter.ts` (eval → harness scenarios), `run-loop.ts` (trial loop, cancel between trials), `report.ts` (report + data hash, server-only).
- `src/integrations/run-process.ts` — owns the one running subprocess and its protocol; `providers.ts` asks the runner for provider names.
- `data/` — the real evals, capabilities, reports (`capabilities.yaml`, `evals/<id>.yaml`, `reports/`, `validation.yaml`). Reports are written by the runner (`Store.writeReport`); validation is read-only here.

## Rules

- Keep behaviour in `domain/`; the browser and the server must show the same lint and YAML.
- Ids become file names: validate with `isValidId` before building any path.
- The tool writes files and has no auth. Keep the host/origin guard (`handlers/local-guard.ts`) and the 127.0.0.1 bind.
- Tests sit beside the source and use an in-memory `FileSystem` (`test-support/memory-fs.ts`). The e2e spec is `e2e/tests/eval-editor.spec.ts` (its own project, port 4311, throwaway data dir).

## Thread import (`/import`)

Pulls threads from a harness API (base URL only, plain HTTP, no credentials) so real conversations can become evals. Design: `docs/superpowers/specs/2026-12-20-eval-editor-thread-import-design.md`.

- `src/integrations/threads-client.ts` — `syncThreads` async generator (list once, details in batches of 20, skips unchanged ids). Inject `fetch`; tests never touch a network.
- `src/domain/thread-cache.ts` — `.cache/threads.js` (gitignored): an index of metadata and review state. **It must never hold message text.** Thread text is fetched on demand and kept in memory only.
- `src/domain/thread-to-draft.ts` — thread to unsaved eval draft. **Always** pass the result through `redactThreadDraft` (it uses `redactValue` from `@tkottke90/evaluations/redact`) before showing or saving it; the reader redacts too. Redaction is best-effort, so the editor lint and the developer review are the other gates.
- `src/domain/detectors.ts` — retried-reply, model-error, loop-guard, seeded random sample. They run only on fetched threads.
- `src/handlers/import.ts` — the import service (view, sync, reader, accept, dismiss, label, blind, undo). Undo and the one-time draft tokens are in memory.
- The e2e spec runs against `e2e/lib/stub-threads-api.ts` (port 4312), a stand-in for the harness API.

## Run and Reports (`/run`, `/reports`)

`/run` starts `bin/eval-run.ts` as a subprocess (one at a time) and streams progress over server-sent events; the page also works without JS (it refreshes itself). `/reports` shows the verdict per run and compares two runs. Each report page has an **Export YAML** link (`/reports/:runId/export.yaml`, `domain/report-export.ts`): one self-contained document for a coding agent (verdict, capability scores, and per eval its input, expectation, trials and last failing transcript, failing evals first). The verdict rules live in `domain/verdict.ts`: an eval passes only if every trial passed; a capability passes when its share of passing evals meets its threshold; any failing Required capability is "Not compatible"; only Recommended failing is "Compatible, with gaps". A cancelled or failed run, or an uncovered Required capability, makes the verdict provisional. Evals with no capability run (3 trials) but never affect the verdict. `dependsOn` is shown, never scored. There is no judge model: tool-call scoring is deterministic.

`bin/eval-run.ts` is wiring only. It calls the harness's own `executeScenario` once per scenario (the code path every other eval uses) with the same `RunConfig` as `bin/eval.ts`. It refuses to run if an eval expects a tool that `bin/eval-setup.ts`'s `evalTools` does not offer. That list is a manual mirror of the app's tools: when you add a tool to the app, add it there too.

```sh
npm run eval:run -- --provider <name> --model <id> --data-dir tools/eval-editor/data   # flags: --model (default: the provider's own) --capability --run-id --seed --temperature
npm run eval:run -- --list-providers                                                    # names, default model and model ids only
```

Protocol (stdout, one JSON object per line; everything else goes to stderr): `start {runId,total,evals}`, `progress {done,total,evalId,trial,passed}`, `finish {runId,status}`, `error {message}`; `--list-providers` prints one JSON array of `{name, defaultModel, models}`: configured models first, then the provider's live `/models` list (best-effort, 5s per provider; a failure leaves the configured ones). The Run page's Model dropdown filters that list by provider and the handler refuses a model the provider did not list. SIGTERM stops between trials and still writes a partial report with `status: cancelled`. The Run page spawns `node --import tsx`, not `npx tsx`, so that signal reaches the script.

A trial that errors (a dropped request, a timeout) is retried up to twice before it counts, since an error says nothing about the model; one that still errors keeps `model-error` in the report. The YAML export labels each eval `outcome: passed | flaky | failing`: flaky (mixed trials) points at prompt or sampling, failing (no trial passed) at a capability gap. A failed trial's transcript (`runner/transcript.ts`) shows what was called, the matched call's arguments and any failed check; a failure with no tool call is categorised `no_tool_call`. Seed the step an eval is not about (e.g. a `wiki_orient` result before a `wiki_create_page` eval) so one eval measures one thing.

Evals exercise the whole harness (system prompt and tool descriptions), so expect the tool the harness steers toward, not what a bare model might pick: for a notes lookup that is `wiki_locate` before `wiki_search`.

Arg-check values in an eval (`argChecks[].value`) are text. The runner reads them as: `exists` — no value; `contains` — the raw text; `equals` — a number, boolean or null if the text is that JSON, otherwise a string (a quoted JSON string forces a string); `oneOf` — a JSON array, or comma-separated items each read like `equals`.

A run needs at least one eval in the data folder whose expected tool is in `evalTools`. `fixtures/data/` is for looking at the UI: its evals use made-up tools, so the runner refuses them.

E2E: `e2e/tests/eval-editor-run.spec.ts` (project `eval-editor-run`, port 4313, its own data dir) uses `e2e/lib/stub-eval-run.ts`, a model-free stand-in that speaks the same protocol. It does not exercise `bin/eval-run.ts`; run that by hand against a real provider after changing it.
