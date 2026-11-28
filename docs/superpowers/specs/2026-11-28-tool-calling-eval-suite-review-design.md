# Tool-calling eval suite review — design

Issue: [#454](https://github.com/tkottke90/amazing-hashbrown/issues/454)
Suite: `suites/tool-calling.yaml`

## Problem

The `tool-calling` suite cannot currently give a clean pass/fail signal:

- `search_harness_docs` is in `STATIC_CHAT_TOOLS` but missing from the eval tool list (`bin/eval-setup.ts` `evalTools`), so `tools-006` asks the model to call a tool it was never given.
- An unregistered tool call is recorded only as an `unregistered_tool_call` warning. `local` passed `tools-006` while calling an unbound tool.
- `tools-002` is flaky on Ornith: the model mis-copies a seeded base64 string by one character.
- `eval-baselines.yaml` records 4 scenarios for `tool-calling`; the suite now has 8.
- `ToolTurnSchema.result` is a `z.record`, so a seeded result cannot be a bare array like the real `search_skills` returns.

## Decisions

### D1 — Register `search_harness_docs` and audit the catalog

- Add `searchHarnessDocsTool` (global singleton, `api/src/agents/tools/search-harness-docs.tool.ts`) to `evalTools`, with a comment mirroring the one next to `searchSkillsTool` / `useSkillTool` (the runner only inspects `response.tool_calls`; nothing is executed).
- Audit every tool in `STATIC_CHAT_TOOLS`, `WAKEUP_TOOLS` and the gated-tool builders against `evalTools`. Register any other missing tool in the same change, each with a one-line reason. If a tool is deliberately excluded, say so in a comment.
- A unit test asserts that every tool in `STATIC_CHAT_TOOLS` appears in `evalTools`, so the drift can't recur silently.

### D2 — Unregistered-tool-call policy

Three rules:

1. **Expected tool not in the catalog → suite misconfiguration.** Validate at suite load time that every `tool-call` / `tool-sequence` scenario's `tool` (ignoring a leading `!`) exists in the full catalog (`config.tools` ∪ tools bound for the call). Fail loudly before any model runs. It never passes.
2. **Hallucinated call instead of the expected one → fail.** If the model calls a tool outside the catalog and does not make the expected call, the scenario fails with failure category `unregistered_tool_call`.
3. **Hallucinated call alongside the correct call → pass with warning**, as today. `unregisteredToolCalls` stays recorded in the details.

Touch points: `lib/evaluations/src/runner.ts` (tool-call and tool-sequence branches), `lib/evaluations/src/unregistered-tool-call.ts`, and the suite loader for rule 1. The CLI and HTML reports already surface `unregistered_tool_call` via `failure-category.ts`; confirm a failing scenario renders the category.

### D3 — `tools-002` flakiness

- Shrink the seeded `generate_image` `imageBase64` to a short, easy-to-copy value. Update the matching `argChecks` `equals` value.
- Keep the `equals` check: it is the only thing proving the model handed off the real bytes rather than inventing new ones.
- Fallback if Ornith still flakes after re-run: relax to a prefix `regex` match, and state the reason in the scenario `purpose`.

### D4 — Non-object seeded tool results

- Widen `ToolTurnSchema.result` from `z.record` to any JSON value (object, array, string, number, boolean, null).
- `runner.ts` already serialises with `JSON.stringify(turn.result)`, so arrays reach the `ToolMessage` in the same form as the real tool's output. A unit test confirms an array result round-trips.
- Change `tools-010-use-skill-after-search` to seed the bare array.
- `trace-scenario-source.ts` currently forces args/result to be plain objects when scaffolding from a trace. Check whether it should now preserve non-object results; if so, update it and its test, otherwise leave a comment.
- `args` stays a record (tool arguments are always an object).

### D5 — Scenario ids and baseline

- Keep existing ids; they appear in past results, baselines and issues. Ids are unique today.
- Add a comment at the top of `suites/tool-calling.yaml` listing `tools-005` and `tools-008` as retired and not to be reused.
- Re-record the `tool-calling` baseline in `eval-baselines.yaml` last, after D1–D4 land, on all four models (`local`, Lemonade, Ornith, Digital Ocean; judge `anthropic`) using the `auto-update-baseline` skill.

## Testing

- Unit: D2 rules 1–3 (load-time validation, hallucinated-call failure, extra-call warning only).
- Unit: D1 catalog-parity test; D4 schema accepts array/primitive results and the runner serialises them correctly.
- Eval (run by the user — agent sessions have no path to the model providers):
  `npm run eval -- --suite tool-calling --model <provider> --judge-model anthropic`
  Re-run `tools-006` (D1) and `tools-002` (D3) on all four models. Then re-record the baseline with `auto-update-baseline`.
- No agent session reports a scenario as passing without seeing a real run's output.

## Out of scope

- Changing the scenarios' prompts or adding new scenarios.
- Changing how other suites handle unregistered calls beyond the shared runner behaviour in D2.
- Renumbering scenario ids.

## Implementation notes

Findings from implementing against the code; these refine the decisions above.

- **D2 rules 2 and 3 already held.** A hallucinated tool name is never the scenario's expected `tool`, so the runner already fails the scenario when the expected call is missing, and already passes with `unregisteredToolCalls` recorded when a bogus call accompanies the right one. No pass/fail logic changed; regression tests now lock both behaviours in.
- **D2 rule 1 is enforced at run time, not load time.** The loader has no access to the tool catalog, so `executeScenario` (tool-call and tool-sequence branches) throws before the model call; the runner reports it as a failed scenario naming the missing tool. Expected tools include `steps[].assert.tool`. The catalog is `config.tools` ∪ tools bound for the call ∪ the scenario's own `gatedMcpTools` (an admin-disabled MCP tool, as in `mtd-004`, exists but is unbound). Names starting with `__` are exempt (`loop-guard.yaml` uses `__never_called__`). Negated tools are validated too, so `!x` cannot pass vacuously.
- **Registering the real tools was required.** Rule 1 would otherwise fail `rlm.yaml` (`rlm_query`) and `task-hand-off.yaml` (`hand_off_task`, `block_on_user_action`). `evalTools` now also offers `search_harness_docs`, `search_threads` and `update_dashboard_widget_content`. `disable_recurrence` is left out (no suite references it). All 46 bundled suites were checked against the new rule with zero offenders.
- **Catalog parity test** lives at `api/src/agents/eval-catalog-parity.test.ts` (the `api` mocha config picks it up; `bin/` has no test runner). It covers `STATIC_CHAT_TOOLS` and `WAKEUP_TOOLS` and rejects duplicate names.
- **No CLI category-count change.** The `⚠` category line in `bin/eval.ts` is intentionally a warning count across passing and failing scenarios (see the `unregisteredToolCalls` schema comment), so it was left as is.
- **D3:** the seeded payload became `ZHJhZ29u` and the `equals` check was kept.
- **D4:** `ToolTurnSchema.result` is now `z.json()`. `trace-scenario-source.ts` stops wrapping non-object results in `{ value }` (args are still wrapped). `userTurn`'s `mocks` stay object-only; out of scope.
