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
