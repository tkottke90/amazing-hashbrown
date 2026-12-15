# User-Assigned Tasks via `create_tasks` — Design

## Problem

The agent can create tasks only for itself. `create_tasks` hardcodes
`assignedTo: 'agent'` and enqueues every non-scheduled task for autonomous
execution (`createTasks` in `workspace-store.ts`). There is no way for an
automation to hand the _user_ work — e.g. a daily homelab-review cron task that
finds pending OS updates and should leave "Upgrade pve-01" on the user's board
for the user to do by hand.

The data model already supports this: `Task.assignedTo` is
`'user' | 'agent' | null`, and a `pending` task assigned to `'user'` renders in
the Backlog lane as `pending_user` (`board-rules.ts`). The user can already
close it by dragging it to Done. The only gap is creation.

## Goals

- An agent can create a task assigned to the user, from chat, workspace chat, or
  a scheduled task's own run.
- A user-assigned task stays open until the **user** closes it. No agent tool
  can close it.
- A recurring automation does not pile up duplicates of a still-open
  user-assigned task.
- A briefing agent can list the user's open tasks.

## Non-goals (v1)

- Updating an open user task with fresh data (e.g. new pending-update count).
- Dependencies between user-assigned and agent-assigned tasks.
- Schedules (`trigger`) on user-assigned tasks.
- Notifications beyond what the board already shows.
- Any UI change — the board already renders `pending_user`.

## Design

### 1. `create_tasks` contract

Add an optional per-task field `assignee: 'agent' | 'user'`, default `'agent'`.
Omitting it behaves exactly as today. One typed field on the existing tool; no
separate `create_user_task` tool (composition over customization — dedup,
validation, tracker linking and batch semantics stay shared).

A task with `assignee: 'user'`:

- Is created `pending` with `assignedTo: 'user'`. It is never set `ready`, never
  enqueued, and does not wake the scheduler. `createTasks` gains a
  user-assigned branch next to the existing cron and agent branches; today the
  final `else` forces `assignedTo: 'agent'` and enqueues.
- Is rejected (whole batch, nothing created, clear message) if it carries a
  `trigger`.
- Is rejected if it carries `dependsOnIndexes`, or if any other task in the
  batch lists it in `dependsOnIndexes`. Dependency release assumes an agent run
  finishes the dependency.
- Is rejected when the call sets `asCohort: true`. A cohort holds the calling
  cron task's reschedule until every child settles; a child only the user can
  close would hold the automation indefinitely.
- Still honours `trackerUrl` linking (the Assignee Label sync already handles
  `assignedTo: 'user'`).

`origin` stays `'user'`, as for every task created through this tool today.

### 2. Dedup (Reused Task)

In `WorkspaceStore.createTask`, before inserting a user-assigned task, look for
an existing task in the same workspace that is:

- `assignedTo === 'user'`,
- status not `done` and not `cancelled`,
- same title (trimmed, case-insensitive).

If found, return it with `reused: true` — the existing Reused Task shape. The
existing tool response and `createTasks` already skip patching/enqueuing a
reused task. Once the user closes a task, the next run creates a fresh one.
Agent-assigned tasks never match, and matches never cross workspaces.

Note: this is a separate check from the existing cron-task duplicate signature
(`findDuplicateTask`), which only applies to cron-triggered tasks. Keep them as
two small independent rules rather than widening the cron one.

### 3. Agents can't close them

`complete_task` binds per run to that run's own task id; a user-assigned task
never has a run. No new agent-facing path to `done` is added. A regression test
pins this.

### 4. `list_tasks`

Print the assignee on each line (`user` / `agent` / unassigned) and accept an
optional `assignee` filter, so a briefing agent can request exactly the user's
open tasks (`status: 'pending'`, `assignee: 'user'`).

### 5. Agent-facing wording

- `create_tasks` tool description: one sentence — `assignee: 'user'` creates a
  to-do for the human; the agent never runs it and only the user can close it;
  use it for steps a person must do physically (e.g. upgrading a server).
- `CREATE_TASKS_SECTION` in `system-prompt.ts`: a short paragraph plus one worked
  example for the homelab case (concrete worked calls move models more than
  abstract rules — see that file's history). It also says: do not create a user
  task for something the agent can do itself; a `reused` result means the task
  is still open — report it as still open, do not announce a new one.

### 6. Error handling

All rejections return a plain string before any insert, matching the tool's
existing "no tasks were created" style. Dedup is not an error.

## Testing

Developer tests (Mocha, adjacent files, tagged per AGENTS.md):

- `create-tasks.tool.test.ts` — user-assigned task is `pending`, `assignedTo:
'user'`, not enqueued; rejections for `trigger`, `dependsOnIndexes` (both
  directions), `asCohort`; omitted `assignee` unchanged.
- `workspace-store.test.ts` — dedup reuses an open same-title user task; does
  not reuse after `done`/`cancelled`, for an agent-assigned same-title task, or
  across workspaces; title match is trim/case-insensitive.
- `list-tasks.tool.test.ts` — assignee printed; filter works.
- Regression: no agent-facing path moves a `pending_user` task to `done`.

Evals (EDD rule 1 — written before the prompt change):

- Scenario: "after reviewing server update counts, make me a task to upgrade
  pve-01" → `create_tasks` called with `assignee: 'user'`.
- Scenario: a purely agent-doable request does **not** set `assignee: 'user'`.
- Both need a `purpose`. Agent sessions cannot run evals; the implementer hands
  the user the exact `npm run eval -- --suite <id> --model <provider>
--judge-model <provider>` command and does not claim a pass unseen. Open
  risk: weaker local models may not reliably choose `assignee: 'user'`; the
  eval is what answers that.

Docs: update `docs-site/content/docs/concepts/workspaces-and-tasks.md` with a
short section on tasks assigned to you vs. agent tasks; run the
`docs-recommendations` skill before the PR; add a `GLOSSARY.md` entry for
"User-Assigned Task" next to Reused Task / Assignee Label.

## Decisions log

- Agent may not close user-assigned tasks (user decision): closing is how the
  user signals the work is done.
- Duplicates are skipped, not updated (user chose option 1).
- Rejecting dependencies/triggers/cohort in v1 rather than defining semantics
  for mixed assignee graphs.
