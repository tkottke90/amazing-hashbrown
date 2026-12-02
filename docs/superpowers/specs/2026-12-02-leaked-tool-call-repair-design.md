# Leaked Tool Call Repair — Design

Date: 2026-12-02
Status: Implemented (#479)

Terms are defined in `GLOSSARY.md` (§ Task Runs: **Leaked Tool Call**, **Malformed-Tool-Call Run**, **Stalled Run**, **Exhausted Run**). Issue: #479. Follows the Run Budget work ([2026-12-01-run-budget-design.md](2026-12-01-run-budget-design.md), ADR-0080).

## 1. Problem

Some models (seen: `glm-5.3-flash` via an OpenAI-compatible provider) write their next tool call into the message text in their native markup, for example `use_mcp_tools<arg_key>toolIds</arg_key><arg_value>["…"]</arg_value></tool_call>`, and the provider does not parse it into a real tool call. With no tool call to execute, the agent graph ends the turn. For a board Task Run that means a Stalled Run (`failed`, `failure_reason: other`, summary is the last message): in the real data a Run stopped at step 9 of 100 with no recorded failure, and it counted as a failed attempt. The same markup appears in a workspace chat thread, so the failure is not task-specific.

Nothing in the harness detects it. `tool-syntax.ts` is about user `#tool` tokens and is unrelated; the stall branch (`task-execution.ts`) treats the text as an ordinary final message.

## 2. Settled decisions

| #   | Question    | Decision                                                                                                                                                                                                                                                                               |
| --- | ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | Strategy    | Re-prompt the model once and use the retried response. Do not parse and execute the leaked text.                                                                                                                                                                                       |
| D2  | Scope       | Every agent loop (task, chat, workspace chat, sub-agent) through one shared middleware.                                                                                                                                                                                                |
| D3  | Detection   | A turn is a Leaked Tool Call only if it has no real `tool_calls` **and** its text contains a recognized call shape that names a tool currently bound to the agent. Recognized shapes: `<arg_key>`/`<arg_value>` markup and `<tool_call>…</tool_call>`. Others are added when observed. |
| D4  | Bound       | One repair per turn. If the retry also leaks, the Run ends with `failure_reason: 'malformed_tool_call'` and a summary that says why. Not counted toward an Exhaustion Streak.                                                                                                          |
| D5  | Testing     | Unit tests for the detector, orchestration tests for the wrapper with a scripted model. No eval scenario. A repair is logged; telemetry only if it is a few lines.                                                                                                                     |
| D6  | Mixed turns | A turn that has real tool calls **and** leaked markup is not repaired, only logged. Repairing it would discard a real call to retry, and the observed case recovered by itself. The log shows how often it happens.                                                                    |

## 3. Behavior

### 3.1 Where it lives

A new middleware, `leaked-tool-call.middleware.ts`, implemented as `wrapModelCall`. That hook wraps the model invocation without adding a graph node, so it costs no superstep and does not affect the Backstop sizing in ADR-0080. It is added to every middleware array that currently carries the Recursion Guard: `buildChatAgent`, `buildWorkspaceChatAgent`, `buildTaskAgent`, and `buildSubAgentMiddleware`. It is placed immediately after `createSkillGatedMcpToolsMiddleware`: the first-listed middleware is the outermost, so only a middleware listed after the tool-filtering ones sees the final bound tool set in `request.tools`.

### 3.2 Detection

A pure function takes the model's response and the names of the tools bound for this call (`request.tools`) and returns whether it is a Leaked Tool Call. All must hold:

- the response has no real tool calls (neither `tool_calls` nor `invalid_tool_calls`);
- its text (string content, or the text blocks of array content) contains a recognized call shape;
- that shape names a bound tool.

Requiring a bound tool name keeps messages that merely discuss tool syntax from triggering a repair.

### 3.3 Repair

On a Leaked Tool Call, the wrapper invokes the model again with the original request plus two extra messages for that call only: the model's own response, and a human message (tagged `loopGuardKind: 'tool-call-repair'` so it never counts as a genuine human message for the Run Budget window) telling it that its last message wrote a tool call as text and it must issue it as a real tool call. The retried response replaces the original. Neither the leaked response nor the nudge is written to graph state, so the thread and the Run Budget count never see them.

If the retry also leaks, the wrapper throws `MalformedToolCallError`. Each loop already has a catch chain for this kind of error:

- board Task Run: `failure_reason: 'malformed_tool_call'`, `failed`, the summary says the model repeatedly wrote a tool call as text; the existing failed-run path (dependents, notifications, Task File) runs unchanged;
- sub-agent: delivered to the parent as a failed completion with the same summary;
- chat and workspace chat: the user sees an error message naming the cause.

### 3.4 Observability

Each repair attempt and each give-up is logged with the tool name, thread id and model. Telemetry is out of scope unless it is a few lines on the existing task-run collector.

## 4. Consequences and risks

- A repair costs one extra model call (tokens and latency) each time it fires. A model that leaks every turn would double its cost; the one-per-turn bound caps it at that.
- Models with a different leaked format are not repaired until that shape is added. The detector is intentionally narrow.
- A leaked call to a tool that is not bound at that moment (for example an MCP tool not yet discovered) is not detected and still ends the turn. This is the main gap; see § 6.
- `FailureReason` gains a value, `malformed_tool_call` (`workspace-store.ts`). `failure_reason` is a plain text column, so no migration is needed. Code that switches over the values (task-run reports, telemetry queries that list reasons) must be checked.

## 5. Testing

- Detector unit tests: each recognized shape; a bound versus an unbound tool name; a response that also has real tool calls; text that discusses tool syntax without naming a bound tool; array content with text blocks.
- Wrapper orchestration tests with a scripted model: a leaked response is retried once and the retried response is returned; a clean response is untouched; two leaks in a row throw `MalformedToolCallError`; the injected messages never reach graph state; the repair nudge does not restart the Run Budget window.
- Task execution: a `MalformedToolCallError` ends the Run `failed` with `failure_reason: 'malformed_tool_call'`, and the Run is not an Exhausted Run (no Exhaustion Streak effect).

## 6. Findings that shaped this design

- **Unbound-tool gap: not observed.** MCP tools are hidden from `request.tools` until discovered with `use_mcp_tools` (`mcp-tool-discovery.middleware.ts`). In the real chat thread, `n8n:update_workflow` had been discovered twice and called twice before the leak, so it was bound. Both observed leaks (`use_mcp_tools`, `n8n__update_workflow`) name tools D3's bound-tool rule matches. A leak naming a hidden MCP tool is not detected and would still end the turn. The nudge cannot help there: detection requires a bound tool, so any tool the nudge names is already callable.
- **Mixed turns exist.** In the chat thread the leaked `n8n__update_workflow` markup shared a turn with a real `update_plan` call. The real call ran, the leaked one never executed, and the thread carried on. This is the basis for D6.
- **`failure_reason` consumers.** Only `task-execution.ts`, `sub-agent-notification.ts` (special wording for `loop_guard_exhausted` only) and `workspace-store.ts` (the type, plus an Exhaustion Streak query that lists `out_of_steps` and `turn_overflow` only). `malformed_tool_call` needs no extra label and correctly stays out of the streak.
