# Eval Export from a Thread — Design

Issue: [#481](https://github.com/tkottke90/amazing-hashbrown/issues/481). Vocabulary: **Eval Export**, **Thread Report** (see `GLOSSARY.md`). Delivery pattern: ADR-0080.

## Goal

Let a user turn one assistant response in a thread into an eval scenario in the evaluation harness's format, without querying the database or rewriting the conversation by hand.

## Non-goals

- Thumbs up/down feedback. There is no feedback mechanism in the UI today; it is a separate feature that can later reuse this dialog.
- An import helper script. The developer moves the downloaded file into `suites/` by hand (ADR-0080).
- Any write into `suites/` by the app.
- Scenario types `semantic`, `structured` and `human` (they need data a thread does not carry).

## User flow

1. The user triggers an Eval Export from one assistant response, via either entry point below.
2. A dialog opens, scoped to that response (the cut point). It shows the redaction preview, any incomplete-source warning, and a form.
3. The user picks a scenario type, fills in the expected outcome, `purpose` and `id`, and downloads the file.

### Entry points

Both open the same Preact dialog; there is one implementation.

- **Assistant message action:** an "Export as eval case" icon button beside the fork button in `assistant-message.tsx`, shown under the same gate as fork (`status === 'done'` and `seq` defined). Wired through `thread-message.tsx` the way `onFork` is.
- **Thread Report:** each assistant response in the report gets an "Export as eval case" link to `/chat/<threadId>?exportEval=<seq>` (the SPA has no `/threads/:id` route; `ChatRoot` resolves chat, task-run and archived threads). The UI opens the dialog on load when that param is present. The report stays static, server-rendered HTML with no form or script.

## Dialog

| Field            | Behaviour                                                                                                                                                                                                                                                                                                                                                                                                               |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Scenario type    | `tool-call`, `tool-sequence`, `llm-judge`, `deterministic`. `tool-call` is offered only when exactly one user message is seeded and nothing else (it takes a single `input`); `tool-sequence` only when there is more history than that. Default: `tool-sequence` if the history has tool turns, else `llm-judge`. Prior assistant text is not seeded (turn schemas hold only user and tool turns); the dialog says so. |
| Expected outcome | Switches with type (below).                                                                                                                                                                                                                                                                                                                                                                                             |
| `purpose`        | Required. Pre-filled stub `Regression: captured from thread <id>`; if the source is incomplete, the incomplete note is appended.                                                                                                                                                                                                                                                                                        |
| `id`             | Editable; default `thread-<threadId8>-<seq>`.                                                                                                                                                                                                                                                                                                                                                                           |
| `name`           | Required, editable; default derived from the opening user message.                                                                                                                                                                                                                                                                                                                                                      |

Expected outcome by type:

- `tool-call` / `tool-sequence`: expected tool name (a `!name` entry asserts the tool is _not_ called) and optional arg checks. The expected tool is **suggested** from the tool calls the response actually made (the `tool_call` messages following it in the same turn) but never presented as the correct answer — the real run may be the bug.
- `llm-judge`: rubric and `minScore`.
- `deterministic`: match mode (`contains` / `exact` / `regex`) and expected text.

Download is disabled while `purpose`, `name`, `id` or the expected outcome is blank, so no `TODO` placeholder can reach a file. If the source is incomplete, the dialog shows a warning with `incompleteReason`; export is still allowed.

## API

Both endpoints are thread-keyed (the Thread Report and message actions know threads, not traces). Logic lives in plain, Express-agnostic handlers in `threads.handlers.ts`; the routes are thin wiring.

- `GET /api/v1/threads/:id/eval-export?seq=<n>` — builds the source from the thread's full, uncapped messages with `seq` below the chosen response (as `getScenarioSourceHandler` loads them) — no trace is involved, so task-run, wiki and headless threads work — redacts it, and returns the source plus the redaction list (`kind`, location, replaced-count — never the secret value) and `incomplete` / `incompleteReason`.
- `POST /api/v1/threads/:id/eval-export` — body: `seq`, `type`, expected outcome fields, `purpose`, `name`, `id`. Builds the scenario from the redacted source, validates it with `ScenarioSchema.parse` (plus `validateScenarioTurns`), wraps it in a Suite, and returns the YAML. Validation failures return a 400 with the schema message.

Errors: unknown thread → 404; `seq` that is not a `done` assistant message → 422 with a reason the dialog can show.

## Output format

A complete one-scenario Suite parseable by `SuiteSchema`: a `suite:` header (`id` = the scenario `id`, `name`, `purpose`) and `scenarios:` holding the single scenario. Filename: `<scenario-id>.yaml`. It runs as its own suite when dropped into `suites/`, or its scenario can be copied into an existing suite.

## Redaction

A pure function (in `lib/evaluations`, alongside `trace-scenario-source.ts`) that walks every string in the source — user turns, tool args, tool results — and replaces credential-like matches with `[REDACTED:<kind>]`. Kinds cover at least: bearer/authorization header values, common API-key prefixes (`sk-`, `ghp_`, `AKIA…`, etc.), JWTs, PEM private-key blocks, and `key=value` pairs whose key name looks secret (`password`, `secret`, `token`, `api_key`). It also redacts values under object keys with those names. Runs server-side, before YAML is produced; the raw text never leaves the API in an export.

The preview lists every redaction so the user can confirm, and is labelled **best-effort** — pattern matching will miss things, and the user is responsible for the final review.

## Testing

- **Unit (Mocha, `lib/evaluations`):** redaction — each kind, nested objects/arrays, no-op on clean text, value-by-key redaction, redaction list never contains the secret.
- **Unit (Mocha, `api`):** `GET`/`POST` handlers — 404 on unknown thread, 422 on a non-assistant `seq`, `incomplete` propagation, blank `purpose` rejected, output parses with `SuiteSchema`, per type: `tool-call`, `tool-sequence`, `llm-judge`, `deterministic`. A seeded secret in a tool result does not appear in the returned YAML.
- **Unit (Jest, `ui`):** dialog field switching by type, download disabled until required fields are filled, incomplete warning shown, button gating mirrors fork's.
- **E2E (Playwright, `@user-workflow`, API mocked via `page.route()`):** click the icon on a response → dialog opens → fill fields → download produces a file. Deep link `?exportEval=<seq>` opens the dialog. No Ollama required.
- **Evals:** none. This feature produces scenarios; it is not itself LLM-facing.

## Open risks

- Redaction is heuristic; secrets in free text can slip past. Mitigated by the preview and the best-effort label, not eliminated.
- Threads store no trace link and one trace spans a whole turn, so the export deliberately builds from thread messages rather than joining to a trace.
