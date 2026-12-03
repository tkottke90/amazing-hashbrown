# Recoverable Exhausted Run must not permanently block dependents — Design

Issue: #476 (sub-issue A of the Run Budget work, `2026-12-01-run-budget-design.md` § 5A). Terms are defined in `GLOSSARY.md` (Exhausted Run, Recoverable Exhausted Run, Broken Dependency, Handed-Off Run, Narrowed Retry, Exhaustion Cap); the rationale is ADR-0081. This file does not restate them.

## Decisions

| #   | Decision                                       | Choice                                                                                                                                                                                                                                  |
| --- | ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | What counts as recoverable                     | Only a Recoverable Exhausted Run. Stalled Runs, crashes and every other `failed` Run still produce a Broken Dependency.                                                                                                                 |
| D2  | Dependents of a Recoverable Exhausted Run      | Stay `pending`, no new blocked reason, matching Handed-Off Run dependents. The parent's Attention card is the signal.                                                                                                                   |
| D3  | Dependents already `blocked/dependency_failed` | Return to `pending` when the dependency reaches `done` and are then released through the normal path (including cron dependents going back on their schedule). Applies to every failure cause and to blocks created before this change. |
| D4  | Dependency re-queued                           | Dependents `blocked/dependency_failed` revert to `pending` as soon as the dependency is re-queued. A later non-recoverable failure re-blocks them.                                                                                      |
| D5  | Dragging a blocked dependent to `queue`        | Still rejected (409) while the dependency is still `failed`/`cancelled` and not re-queued.                                                                                                                                              |

## Behavior

1. `hasBrokenDependency` ignores a `requireSuccess` edge whose target is `failed` with a latest finished Run that is an Exhausted Run (`failure_reason` of `out_of_steps` or `turn_overflow`). Because the Exhaustion Cap converts a streak's second Exhausted Run into a Handed-Off Run, no streak lookup is required (ADR-0081, Consequences). An unsatisfied-but-not-broken edge leaves the dependent `pending`: `isTaskReady` is still false for it, since `requireSuccess` needs `done`.
2. `releaseEligibleDependents(taskId)` also visits dependents with `status = 'blocked'` and `blockedReason = 'dependency_failed'`: it re-evaluates them and, if no edge is broken any more, clears the block and sets `pending` before running the existing ready/schedule logic. A dependent blocked for any other reason (`awaiting_children`, a human pause) is untouched.
3. When a failed dependency is re-queued (any path through `enqueueTask`, or a cron re-fire), its `blocked/dependency_failed` dependents revert to `pending` (D4). The existing hook for this belongs next to the point that sets the target to `ready`.
4. `tasks.handlers.ts` (409) and `board-rules.ts` (`blocked_dependency_failed`) keep their rules; their messages stay accurate because they only fire while a dependency is still broken.

## Edge cases to cover

- First Exhausted Run: dependents stay `pending`; retry succeeds: dependents are released.
- First Exhausted Run, retry becomes `exhaustion_cap` hand-off: dependents stay `pending` (already the Handed-Off Run behavior), nothing regresses.
- Stalled Run parent: dependents still `blocked/dependency_failed`; user requeues parent: they revert to `pending`; parent `done`: they are released.
- Parent `cancelled`: dependents stay blocked and are not reverted by anything except removing the dependency or taking over (unchanged).
- Dependent with two `requireSuccess` edges, one recovered, one still broken: remains blocked.
- Cron-triggered dependent is released onto its schedule, not enqueued.
- Dependent blocked `awaiting_children` is not touched by the release.

## Testing

Developer tests (Mocha + Chai) in `workspace-store.test.ts` for the store behavior above (unit, in-memory DB), and in `board-rules.test.ts`/`tasks.handlers.test.ts` only if their behavior changes (not expected). Per AGENTS.md, UI behavior is unchanged, so no new E2E is planned; revisit if the board gains a visible state. Not LLM-facing, so no eval scenario is required.

## Out of scope

Automatic retry of an Exhausted Run and the "Resume …" new-task bypass (sub-issue B), and the engagement surface for tasks needing the user (sub-issue C).
