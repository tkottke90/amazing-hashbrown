# Tool node: running timer and shell reason label

## Problem

In chat, a `tool_call` node shows only the tool name and a status pill. Ten consecutive
`shell_exec` calls all read `shell_exec`; the user must expand each to learn what ran.
A long-running tool shows a spinner/"running" pill with no indication of elapsed time.

## Changes

1. A running tool shows elapsed time in its status pill.
2. `shell_exec` nodes show the call's `reason` as the header label instead of the tool name.

No API change: `shell_exec` already requires a non-empty `reason`
(`api/src/agents/tools/shell-exec.tool.ts`) and `tool_call_start` already carries full `inputs`.

## Design

### Timing data (client-side)

- Add optional `startedAt?: number` and `endedAt?: number` (epoch ms) to the `tool_call`
  variant of `ThreadMessage` (`ui/src/types/thread-message.ts`).
- `use-thread.ts`: stamp `startedAt = Date.now()` in the `tool_call_start` case; stamp
  `endedAt` in `tool_call_end`. (`interrupted` is only ever set server-side and arrives via
  history, so nothing live needs stamping for it.)
- Messages loaded from history have neither field and show no timer. After a reload
  mid-run the timer is therefore absent, not wrong.

### Timer display (`ui/src/components/tool-call-message.tsx`)

- Pending + `startedAt`: pill reads `running · 0s`, updating every second.
- Done / interrupted + both timestamps: pill reads e.g. `done · 12s` (frozen duration).
- No `startedAt`: pill unchanged (`done`, `interrupted`).
- Format helper `formatElapsed(ms)`: `Ns` under 1m, `Nm NNs` under 1h, `Nh NNm` beyond.
  Pure function, own unit tests.
- One shared 1s ticker (a module-level signal driven by a single interval that runs only
  while at least one pending tool node is mounted), so N running tools do not create N
  intervals. Only the elapsed text re-renders. Interval stops when nothing is pending.

### Header label

- A small registry in the UI: `toolLabelResolvers: Record<string, (inputs) => string | undefined>`,
  with one entry, `shell_exec`, returning `inputs.reason` when it is a non-empty string.
- Header shows `resolver(inputs) ?? toolName`. Empty/missing/non-string `reason` falls back
  to `shell_exec`.
- Label is a single truncated line (`truncate`), full text in `title` attribute.
- Wrench icon and expand behaviour unchanged. Expanded view still shows full Inputs
  (command, reason) and Output; the tool name remains discoverable via the expanded view
  (add it as a small `Tool` line if not already visible).
- Other tools are unchanged. Adding a tool later = one registry entry.

## Testing

- Jest (`ui/test`): `formatElapsed` boundaries; node shows reason for `shell_exec`;
  falls back for missing/empty/non-string reason; other tools keep their name; pending node
  shows ticking elapsed (fake timers); done node shows frozen duration; no timer without
  `startedAt`; ticker stops when no node is pending.
- `use-thread` test: `tool_call_start` stamps `startedAt`; end/interrupt stamp `endedAt`.
- E2E (Playwright, mocked SSE per `e2e/AGENTS.md`, `@user-workflow`, CI-safe): a
  `shell_exec` tool call renders its reason as the header; a pending tool shows a
  running timer that advances.
- No LLM-facing behaviour changes, so no eval scenario is required.

## Out of scope

Server-provided timestamps, persisting durations to history, timers on non-tool nodes,
per-tool labels other than `shell_exec`.
