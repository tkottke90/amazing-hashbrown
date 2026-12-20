# AGENTS.md — tools/eval-editor

Developer tool for authoring compatibility evals: capabilities (what the harness needs a model to do) and the evals that cover them. Server-rendered Express + Nunjucks, small vanilla TS page scripts, Tailwind, dark mode only. **Not an SPA** and not part of the shipped app.

Design: `docs/superpowers/specs/2026-12-20-eval-editor-tool-foundation-design.md`. Visual reference: `docs/Design/eval-editor-mockups/`.

## Run

```sh
npm run tool:eval          # from the repo root; builds assets, serves http://127.0.0.1:4310
```

| Env var                | Default                  | Purpose                       |
| ---------------------- | ------------------------ | ----------------------------- |
| `EVAL_EDITOR_PORT`     | `4310`                   | Port (always binds 127.0.0.1) |
| `EVAL_EDITOR_DATA_DIR` | `tools/eval-editor/data` | Where the YAML files live     |

`fixtures/data/` is a realistic sample set: `EVAL_EDITOR_DATA_DIR=tools/eval-editor/fixtures/data npm run tool:eval`.

## Layout

- `src/domain/` — pure rules (schemas, serialization, lint, capability rules, draft conversion) and the YAML store. **Shared with the browser**: anything the client bundle imports must not import node builtins. `hash.ts`, `fs.ts` and `store.ts` are server-only. `npm run typecheck` (part of `npm test`) enforces this with `tsconfig.client.json`.
- `src/handlers/` — plain functions, typed in and out, no Express types. Test these, not routes.
- `src/routes/` — thin untested adapters from a handler result to a response.
- `src/views/` — Nunjucks templates (autoescape on). `src/client/*.page.ts` — DOM glue only, bundled to `public/` (gitignored) by `scripts/build-assets.ts`.
- `data/` — the real evals, capabilities, reports (`capabilities.yaml`, `evals/<id>.yaml`, `reports/`, `validation.yaml`). Reports and validation are read-only here.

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
