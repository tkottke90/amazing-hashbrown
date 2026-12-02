# Run Budget — Design

Date: 2026-12-01
Status: Draft for review

Terms are defined in `GLOSSARY.md` (§ Loop Guard: **Run Budget**, **Check-In**, **Auto-Continue**, **Backstop**, **Reflection**, **Converging**, **Loop-Guard Escalation**; § Task Runs: **Exhausted Run**, **Handed-Off Run**, **Exhaustion Cap**). The central decision is recorded in [ADR-0080](../../adr/0080-loop-guard-enforces-the-run-budget-and-the-framework-limit-is-a-loose-backstop.md). This spec builds on [ADR-0056](../../adr/0056-exhausted-run-retries-get-one-narrowed-attempt-then-escalate.md) and does not change it.

## 1. Problem

Task Runs routinely end as Exhausted Runs long before they should, and the user spends their time restarting them. A real example: the "§1.6 degradation matrix" task took 6 Runs across 3 task titles; "Extend n8n weather stage" took 5 Runs (failed, handed off by the Exhaustion Cap, failed, handed off by the agent, done).

The cause is an accounting mismatch, not a lack of retry:

- The Loop Guard counts **LLM calls** against `recursionLimit` (default 100) and checks in at 75% of it.
- The same number is handed to LangGraph as its own limit. LangGraph counts **supersteps**, and each middleware `beforeModel` hook is its own graph node, so one LLM call costs several supersteps.
- Measured: with a task-style middleware stack at production defaults the Run dies with `GraphRecursionError` after **16 LLM calls**; the Check-In at 75 can never fire (`recursion-limit-accounting.integration.test.ts`).

Evidence from the real database (40 Runs, export of 2026-12-01):

- No Run exceeded 25 assistant turns, and the longest (25) succeeded. Every `out_of_steps` Run died at 13–23 turns.
- Supersteps per LLM call, estimated from the exhausted Runs, ranged from about 4.5 to 7.7, so the real ceiling moves with the tool-call mix.
- No `recursion_limit_warning` prompt appears in any of the eleven threads dumped. The only Loop-Guard prompts seen were stagnation Reflections.
- Sub-agents (`subAgentRecursionLimit` 25) got about 1–4 LLM calls. Run `1acc85a4` died after 1 assistant turn and 6 tool calls.

## 2. Settled decisions

| #   | Question                | Decision                                                                                                                                                                                                                          |
| --- | ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | Who enforces the budget | The Loop Guard is the sole enforcer of the Run Budget. LangGraph's limit becomes a Backstop sized at 10 supersteps per LLM call of the longest unattended stretch, which is 2250 at the defaults (ADR-0080).                      |
| D2  | Scope of the fix        | One shared helper returns both numbers; every agent that pairs the guard with a LangGraph limit uses it: task, chat, workspace chat, wiki, and sub-agent runs.                                                                    |
| D3  | Default budget          | `recursionLimit` stays 100 LLM calls (Check-In at 75). `subAgentRecursionLimit` stays 25 LLM calls.                                                                                                                               |
| D4  | Board Task Check-In     | Runs Reflection. A Converging verdict is an Auto-Continue; any other verdict raises the existing `recursion_limit_warning` HITL.                                                                                                  |
| D5  | Auto-Continue cap       | At most 2 per Run, fixed and not configurable. The third Check-In (call 225) raises the HITL whatever Reflection says. The HITL is an **escalation**, not a Handed-Off Run: the Run stays resumable and dependents are untouched. |
| D6  | Interactive Check-In    | Unchanged: a person is present, so the Check-In raises the HITL directly. It now actually fires where configured.                                                                                                                 |
| D7  | Retry policy            | ADR-0056 is not changed by this issue.                                                                                                                                                                                            |
| D8  | Reflection reuse        | The Check-In reuses `evaluateLoopProgress` with its existing prompt. New eval scenarios are written first; the prompt changes only if they fail.                                                                                  |
| D9  | Issue structure         | One parent "Run Budget" issue (this spec in full) and three sub-issues A–C (§ 5). Follow-ups are listed separately (§ 6).                                                                                                         |

## 3. Behavior

### 3.1 Counting

The Run Budget counts LLM calls (AI messages in graph state), as the guard does today. The framework's superstep count is never consulted.

### 3.2 Limits handed to the framework

A single helper returns, for a given Run Budget, the number of LLM calls the guard enforces and the LangGraph `recursionLimit` (the Backstop: 10 supersteps per call of the longest unattended stretch, i.e. the Check-In interval × (Auto-Continue cap + 1), so a Backstop can never fire before the third Check-In). All call sites currently reading `env.agent.recursionLimit` or `subAgentRecursionLimit` for the LangGraph config (`chat-agent.ts`, `stream-handler.ts`, `workspace-chat-stream-handler.ts`, `wiki-stream-handler.ts`, `wiki-ingestion-agent.ts`, `headless-turn.ts`, `task-execution.ts`) go through it. A Backstop hit is a bug in the guard. Reporting it as a distinct failure was considered and dropped: it only matters if the guard is broken, so it is not worth a new failure reason.

### 3.3 Check-In by run type

| Run type                     | At a Check-In (every 75 calls)                                                                          | Third Check-In / not Converging     |
| ---------------------------- | ------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| Board Task Run               | Reflection. Converging → Auto-Continue (guidance injected, Run continues).                              | `recursion_limit_warning` HITL (D5) |
| Interactive chat / workspace | `recursion_limit_warning` HITL (unchanged)                                                              | n/a                                 |
| Sub-Agent Task Run (`throw`) | First crossing: Delivery Nudge (unchanged, at 18 of 25). Second: stop and report to parent (unchanged). | unchanged                           |

The Auto-Continue count is derived from graph state by tagging the injected guidance message, the same stateless technique the guard already uses for nudges, so it survives resume. Cost: one extra LLM call per Board Task Check-In.

### 3.4 What users see

- `hitl-prompt-message.tsx` already shows "N LLM calls completed (limit: M)"; the numbers are now consistent with the budget.
- Board Task Runs can run up to 225 LLM calls unattended, then pause as `waiting_on_user` with a prompt, instead of dying at roughly 20.

## 4. Consequences and risks

- **Cost and time.** The effective budget for task Runs rises from roughly 16–22 LLM calls to 100 (and to 225 with Auto-Continues). Token cost and wall-clock per Run rise accordingly.
- **Sub-agents get a 6–25× larger real budget** (about 1–4 calls before, 25 after). The Delivery Nudge now fires at 18 calls.
- **Interactive threads gain a Check-In** they effectively never had.
- **Exhausted Runs become much rarer**, so the ADR-0056 machinery will be exercised less. That is expected, not a regression.
- **Behavior depends on Reflection quality** at a new decision point. See § 7.

## 5. Sub-issues (problem statements only)

Tracked as #475 (parent), with sub-issues A #476, B #477, C #478. Follow-ups: #479, #480, #481.

Each gets its own grilling and spec when picked up. They depend on measuring Run behavior after the parent ships.

**A. A recoverable Exhausted Run must not permanently block dependents.** An Exhausted Run that does not hand off settles as `failed`, and `releaseEligibleDependents` marks `requireSuccess` dependents `blocked` with `dependency_failed` (`workspace-store.ts:2164`). Nothing clears this automatically; dragging to queue is rejected (`tasks.handlers.ts:318-330`, `board-rules.ts:409-415`), leaving take-over or removing the dependency. A Handed-Off Run, by contrast, releases nothing and dependents stay `pending`. Open: how dependents should treat an Exhausted Run that will be retried.

**B. Automatic retry of an Exhausted Run.** The ADR-0056 Narrowed Retry is recognized when a new Run starts (`task-execution.ts:405-412`) but never enqueued automatically; a user retry or a cron re-fire starts it. Observed: workspace agents bypass the Exhaustion Cap by creating new "Resume …" tasks, which have no streak. Open: auto-enqueue policy, and closing the new-task bypass.

**C. Engagement surface for tasks needing the user.** Hand-off and escalation text is the agent's last message, unstructured. Open: a structured summary of what was done, what blocks, the question and the effect of each answer.

## 6. Follow-ups (no spec yet)

- Pre-flight cost: Runs re-read about 130KB task notes and a ~21k-token system prompt before acting.
- Stall repair: a tool call emitted as plain text ends the Run as a Stalled Run with no in-run repair (`task-execution.ts:978-1016`).
- Repeated tool-schema errors are retried without detection (observed: four identical MCP schema errors in one sub-agent Run).
- Thread report "export as eval case" button, to turn real threads into eval scenarios.

## 7. Testing

Developer tests (Mocha + Chai, adjacent to source):

- Un-skip the regression test in `recursion-limit-accounting.integration.test.ts` (guard Check-In fires before the Backstop at production defaults). It is the acceptance test for D1. Un-skip the window test in `recursion-guard-window.integration.test.ts` (short turns never trigger a Check-In); it is the acceptance test for O1.
- Unit tests for the shared helper (returned numbers for each run type) and for the Auto-Continue counter (derived from state, survives resume, caps at 2).
- Check-In behavior per run type (§ 3.3), including: Converging at Check-ins 1 and 2 continues; not Converging at Check-In 1 escalates; the third Check-In escalates regardless.
- Backstop hit is reported distinctly from an Exhausted Run.
- Sub-agent path: the Delivery Nudge fires at 18 LLM calls and the Run ends via `throw` mode, not as a board-task `out_of_steps` failure.

Evaluation (EDD rule 1 and 5): add scenarios to `suites/loop-reflection.yaml` for a Run that is long but progressing, written to fail first, drawn from the real Runs `63a3670a`, `71a35f06`, `ea6f3a10` and `eca45194` (anonymized). The four existing stagnation escalations supply not-Converging examples. The user runs the suite (`npm run eval -- --suite loop-reflection --model <provider> --judge-model <provider>`); this work does not report a pass without seeing run output.

## 8. Open decisions and verification

- **O1. Counting window — decided.** The guard counts LLM calls since the last genuine human message (a guard-injected message, such as a nudge or `[User guidance]`, does not count as one), and the Auto-Continue count is derived over the same window. For a board Task Run this is the whole Run, so nothing changes there; for long-lived chat and workspace threads the budget resets each time the user sends a message. Today's behavior is cumulative: `recursion-guard-window.integration.test.ts` shows turn 2 of a conversation interrupted after 4 AI messages across two 3-call turns. The acceptance test is skipped until the fix lands. Still to check: that history compaction does not distort the count inside a window.
- **O2. Per-call superstep cost.** Confirm the 4.5–7.7 range by driving `buildTaskAgent`'s real middleware stack in a test, not an approximation. It affects only the size of the Backstop margin, not the design.
- **O3. "Step N / 100" in the thread report — resolved.** `lib/thread-reports/src/build.ts` (`attachStepIndex`) numbers each assistant message cumulatively across the whole thread, and the denominator is `recursionLimit` (default 100, `DEFAULT_RECURSION_LIMIT`). So it always showed the intended budget in LLM calls, not the real ceiling, which is why runs died at "step 19 / 100". After the Run Budget fix the two agree. One new mismatch: the guard now counts since the last human message (O1), but the report still counts the whole thread, so in a long chat thread the report's step number is larger than the guard's. Task runs are unaffected (one thread per run).
- **O4. Hand-off wording — resolved.** The text is hard-coded in `lib/task-run-reports/templates/report.njk` (line 77) and `lib/workspace-reports/templates/workspace-retrospective.njk` (line 89): "Ended cooperatively mid-conversation N time(s), at the user's request". It is fed by `handedOffRunCounts()`, which counts every `handed_off` run regardless of `handoff_reason`, so Exhaustion Cap and awaiting-user-action hand-offs get the same label as an agent-requested one. The workspace retrospective narrative prompt (`workspace-retrospective-narrative.ts`) goes further and tells the model a hand-off "is not a failure and should not be treated as one", so repeated step exhaustion settled by the Exhaustion Cap reads as benign. Belongs with sub-issue C (#478).
