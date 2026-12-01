---
status: accepted
---

# The Loop Guard enforces the Run Budget; the framework's graph limit is a loose Backstop

The Loop Guard counts LLM calls against `recursionLimit` and checks in at 75% of it, but the same number was also handed to LangGraph, which counts every node execution. Each middleware `beforeModel` hook is its own node, so a task-style stack burns about six supersteps per LLM call: a measured run died after 16 LLM calls at the default limit of 100, and the Check-In at 75 could never fire. We decided the Loop Guard is the sole enforcer of the **Run Budget** (in LLM calls), and the framework limit is set to a fixed multiple of it (10×) as a **Backstop** that only a broken guard would ever reach.

## Considered Options

- Make the guard count supersteps like LangGraph does — rejected: a middleware can't reliably read the framework's counter, and the per-call cost changes whenever a middleware is added or removed.
- Scale the framework limit by the number of middleware nodes — rejected: the same silent drift, just moved into a computed constant.
- Raise `recursionLimit` in config — rejected: moves the numbers without fixing the mismatch, and the next added middleware shrinks the budget again.

## Consequences

The effective budget for task runs rises from roughly 16–22 LLM calls to the configured 100, so per-run token cost and wall-clock time rise to match. Interactive chat, workspace chat, wiki and sub-agent runs share the same fix, so their Check-Ins also start firing where configured.
