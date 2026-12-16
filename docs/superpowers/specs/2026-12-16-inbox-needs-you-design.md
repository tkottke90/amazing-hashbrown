# Inbox: the place the agent needs you — Design

Terms in **bold** are defined in `GLOSSARY.md` (§ Inbox, § Task Archiving & Done Lane Retention, § User-Assigned Task, § Hand-Off Cause). This spec does not restate them.

## Problem

The **Inbox** lists only tasks with no Workspace. A task assigned to the user, or stuck waiting on them, inside a Workspace is invisible until the user opens that Workspace's board. The user has to check every Workspace to find the work that is theirs.

## Goal

One page where the user finds everything that needs them, across all Workspaces, and can act on it there. The Inbox keeps its existing role as the agent-aware to-do list for workspaceless tasks.

## Decisions

1. **Membership.** A task is in the Inbox if either holds:
   - it belongs to no Workspace (any status, as today); or
   - it belongs to a Workspace and is a **Needs-You Item**: not Done and either `assignedTo: 'user'` or in the board's Attention lane (`blocked`, `failed`, `waiting_on_user`, including paused schedules and failed dependencies).
2. **Derived, no state.** No membership flag, dismiss, snooze or "mark read". A row leaves when its rule stops matching.
3. **Done workspace tasks leave.** Done/Cancelled tasks in a Workspace never appear. Workspaceless tasks keep today's Done behavior unchanged: Archive/Unarchive, Show Archived, and the Done Lane Retention Window.
4. **Layout.** One list, grouped by due date as today ("Due soon", "No due date"). New **Workspace** column (workspaceless rows show a dash). New **Reason** column, taken from the existing `board.reason` (Waiting on your answer, Failed, Paused, Dependency failed, Schedule paused, Externally blocked, Assigned to you). Rows with no reason show nothing.
5. **Actions.** A row opens the existing Task Drawer. `BoardCallout` is the only place to act (answer the prompt, Retry, Mark unblocked, Move to…, Hand-Off Guidance, mark a to-do Done). No Inbox-specific action set, so the Inbox and the board cannot disagree about what a task allows.
6. **Sidebar badge.** The Inbox sidebar entry shows a count of Needs-You Items, workspaceless ones included, each counted once. Rows that are only agent-aware (running, scheduled, recently Done) are listed but not counted, so the badge can reach zero.
7. **Unchanged.** The "New task" button. The `'inbox'` serialization scope key (`COALESCE(workspace_id, 'inbox')`) in `workspace-store.ts` and `tasks.handlers.ts`; it is code-only naming for workspaceless tasks' shared running slot, and renaming it is churn with no behavior gain.
8. **No ADR.** None of the above is hard to reverse.

## Design

### API

One server-side Inbox query, next to `board-rules.ts`, owns the rule so it is unit-testable in one place. It returns, for each row, the task with its `board` projection (lane, moves, reason) so the UI needs no second fetch. It applies the existing Archived/Aged-Out filtering (`filterHiddenDone`) to workspaceless tasks only, and honors the existing Show Archived switch. It also returns the Needs-You count, or the UI derives it from the same response; the badge must use the same predicate as the list, never a second copy.

Exact route shape is left to the implementation plan; prefer extending the existing tasks routes over a new top-level router.

### UI

- `ui/src/pages/inbox/index.tsx`: switch from the client-side workspaceless filter to the new query; add Workspace and Reason columns; keep the due-date grouping, archive toggle (workspaceless Done rows only) and row-opens-drawer behavior.
- Sidebar (`thread-sidebar.tsx`): Inbox entry gains a count badge, hidden at zero.
- The page title copy "Tasks not assigned to any workspace" is replaced.

### Edge cases

- A workspaceless task that is also failed or assigned to the user appears once, and is counted once.
- A workspace task assigned to the user that is `pending` in Backlog is a Needs-You Item.
- Moving a workspace task out of Attention (retry, answer) removes it from the Inbox and the count on the next refresh; the page must refresh on the same events the board already uses.
- A workspaceless row that is Done and archived is hidden by default; a workspace task that is Done is never shown, even with Show Archived on.
- `blocked` with `awaiting_children` sits in the Scheduled lane and is not a Needs-You Item.

## Testing

Per `AGENTS.md`:

- **Unit (Mocha):** the Inbox rule: workspace/assigned-user, workspace/each Attention status, workspace/Done excluded, workspace/running excluded, workspaceless in every status, workspaceless Done retention and archive, dedupe of the double-match case, `awaiting_children` excluded, count equals the Needs-You predicate.
- **UI (Jest):** Reason label mapping from `board.reason`; badge hidden at zero.
- **E2E (Playwright, `@user-workflow`):** a workspace task in Attention and a user-assigned workspace task both appear with their Workspace and Reason; answering or completing one from the drawer removes it; the badge count tracks it. Update existing Inbox specs and `e2e/screenshots` for the new columns.
- **No eval:** this is not LLM-facing.

## Documentation

Rewrite `docs-site/content/docs/activity-and-reports/inbox.md` (purpose, new columns, badge, which rows appear and why) and fix the one-line Inbox mentions in `workspaces/the-workspaces-page.md` and `workspaces/workspaces-and-tasks.md`. Regenerate the Inbox screenshot with `npm run docs:screenshots`. Run `docs-recommendations` before the PR.

## Out of scope

Inline answering of HITL prompts on the Inbox row; per-item dismiss or snooze; a separate "not in a workspace" browsing view; renaming the `'inbox'` scope key.
