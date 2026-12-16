# e2e/AGENTS.md

Instructions for agents (and humans) working in the `e2e/` workspace.

## What this is

The `e2e/` package is a Playwright end-to-end test suite that runs against a
live instance of the application (API on port 3000, UI on port 5173). It is an
npm workspace sibling of `api/`, `ui/`, and `lib/*`.

Before writing or modifying tests here, read the **Testing** section of the
root [`AGENTS.md`](../AGENTS.md) for the project-wide testing philosophy and
conventions. The canonical guidance lives there and at the blog post referenced
in that file: https://tdkottke.com/blog/002-testing/

## How to run

```sh
# From the repo root:
npm run test:e2e      # full suite — requires Ollama running locally
npm run test:e2e:ci   # CI-safe subset — excludes @llm tests, no Ollama needed
```

Playwright starts both servers automatically via `webServer` in
`playwright.config.ts` — you do not need to start the API or UI manually
(unless you want to reuse already-running servers locally, which is the
default when `CI` is not set).

After a run, open `e2e/playwright-report/index.html` for the HTML report with
traces and screenshots.

### The task scheduler is a no-op under Playwright's own API server

`playwright.config.ts`'s `webServer` entry for the API sets
`E2E_NOOP_TASK_EXECUTOR=true` (see `api/src/index.ts`), which swaps in a task
executor that dequeues a task and then never resolves — on purpose, so
`task-queue-widget.spec.ts` can hold a task at `status: running` for the
length of a test without needing a real LLM.

This env var only applies to a server Playwright itself spawns. Locally,
`reuseExistingServer: !process.env['CI']` means Playwright attaches to an
already-running server on `:3000` instead of spawning its own — but if none
is up yet, it launches one with the no-op executor baked in. If you're
manually testing (or running a suite like `CreateTasks.ts` below) and expect
a task to actually run to completion — start `npm run dev:api` yourself
first, in its own terminal, before running the Playwright suite. Otherwise
every task you create will dequeue, log `Task scheduler: starting task`, and
then simply sit at `running` forever, with no further activity of any kind —
easy to mistake for a real backend hang (see git history on this file's
neighbor `task-execution.ts` for a full postmortem of exactly that).

## Tag conventions

Two independent tag axes are used in this package. Both are applied to
`test.describe` block titles so Playwright's `--grep` / `--grep-invert` can
filter on either axis independently.

### Test-type tags (from root AGENTS.md)

| Tag              | When to use                                                                                         |
| ---------------- | --------------------------------------------------------------------------------------------------- |
| `@smoke`         | Fast check of core functionality; runs frequently and against production. DOES NOT MAKE ANY CHANGES |
| `@user-workflow` | Simulates a user completing a task in the UI                                                        |
| `@functional`    | Non-user-facing flow: health checks, webhooks, system integrations                                  |
| `@comprehensive` | Full feature verification run to completion; used after deployments                                 |

Every test describe block must carry exactly one type tag.

### Runtime-requirement tag

| Tag    | Meaning                                                                          |
| ------ | -------------------------------------------------------------------------------- |
| `@llm` | Requires a live Ollama/LLM endpoint; excluded from CI via `--grep-invert "@llm"` |

A test that sends a chat message and awaits a real LLM response carries both
tags, e.g. `test.describe('@user-workflow @llm', () => { ... })`.

### Suites gated on other external credentials

`@llm` is excluded from CI by tag (`--grep-invert`). A suite gated on a
_different_ external dependency — one that should still attempt to run in CI
whenever the credentials happen to be configured, rather than always being
excluded — uses a dynamic `skip` instead: `002-GitHubTrackerWorkflow.spec.ts`
hits the real GitHub API and skips itself with a descriptive reason when
`E2E_GITHUB_TOKEN`/`E2E_GITHUB_TEST_REPO` aren't set, via the new library's
`skip: () => condition ? 'reason' : false` (see below). Locally this means
the suite just no-ops without those env vars; in CI, adding the
corresponding secrets is what turns it on.

### Manual test suites (`@llm @local`)

A suite tagged with both `@llm` and `@local` (`CUSTOM_TAGS.LLM` +
`CUSTOM_TAGS.LOCAL` from `e2e/lib/tags.ts`) is never run in CI or
unattended — it drives a real LLM against a real running dev server and
pauses for a human to click Send, so provider/model can be swapped in the UI
mid-run. Reach for this pattern instead of a one-off manual click-through
whenever a feature is hard to fully exercise through `page.route()` mocking
(e.g. the actual, non-deterministic tool-calling/reasoning behavior of a real
model) — a checked-in suite means the next person (or agent) investigating a
report against this feature can reproduce the exact same scenario instead of
re-improvising it, and gets the CDP/log-capture tooling below for free.

`e2e/tests/workspace/CreateTasks.ts` (the `CreateTask` suite, built with
`@tkottke90/playwrite-test-runner` — see below) is the canonical example:
worth reading end to end before writing a new one. Notable pieces:

- **`waitForManualSend()`** fills the chat input, then waits for the Send
  button to flip to Stop — driven by an actual human clicking Send in the
  browser, not by the test — so a person can switch provider/model in the UI
  first. `MANUAL_SEND_TIMEOUT_MS` (10 minutes) bounds that wait.
- **The `beforeEach` CDP hook** opens a `Network.enable` CDP session and logs
  every frame the browser actually receives on the standing SSE channel
  (`GET /api/v1/events`), via `Network.eventSourceMessageReceived`. This was
  built specifically because regular Network-tab inspection doesn't show
  individual SSE frames well, and `use-live-events.ts` silently drops any
  frame that fails schema validation with no console output — so "no
  console errors" never rules that out as a cause. Copy this hook wholesale
  into a new suite any time you need to see exactly what arrived over that
  channel, with exact content and timing. Chromium-only (CDP).
- Requires a real dev server already running (see the no-op task executor
  note above) — `npm run dev:api` and `npm run dev:ui` in their own
  terminals — since Playwright's own spawned API server can't drive a real
  agent turn at all (no LLM provider is configured for it in CI-safe runs)
  and, separately, won't ever let a dequeued task actually execute.
- Run it directly with Playwright's CLI, filtering by name (its registered
  test title is `[100] Auto Task Generation @user-workflow @llm @local` —
  the tags are embedded in the title itself, per the tag convention above)
  rather than via `npm run test:e2e*`, which both exclude `@llm`/`@local` by
  design:
  `npx playwright test -g "Auto Task Generation" --project=chromium-user-workflow`
  from `e2e/`.

## The newer `@tkottke90/playwrite-test-runner` pattern

`001-ChatInterface.spec.ts` and `002-GitHubTrackerWorkflow.spec.ts` use
`lib/playwrite-test-runner` (see its own `AGENTS.md`/`docs/`) instead of the
`TestSuite`/`suiteAnnotations` pattern documented below — one `suiteRunner()`
call per file, with each step's `test` function actually executed (no
separate hand-written `test.describe()` block). New numbered spec files
(`NNN-PascalCase.spec.ts`) should follow that library's docs, not the
pattern below, which the rest of `e2e/tests/*.spec.ts` still uses.

## TestSuite pattern

Every spec file must declare a `TestSuite` object above the `test.describe`
block, capturing intent in plain language. This is the same interface defined
in the root AGENTS.md:

```ts
import { test, expect } from '@playwright/test';

const suite = {
  id: 1,
  name: 'Page Load',
  description: 'Verifies the application renders correctly on first load',
  purpose: 'Catch regressions in the initial render path before they reach users',
  tags: ['@smoke', '@user-workflow'],
  steps: [
    {
      tags: ['@smoke'],
      action: 'Navigate to /',
      expectedOutcome: 'Textarea is visible and send button is disabled',
      test: () => {},
    },
  ],
};

test.describe('@smoke @user-workflow', () => {
  // tests here
});
```

The `TestSuite` object is documentation — it is not imported by any runner.
Keep it accurate as the tests evolve.

## Mocking API responses with page.route()

Use `page.route()` to coordinate the app into a specific state when reaching
that state through the real backend would be slow, flaky, or impossible in
this environment (no live LLM configured for non-`@llm` runs, a rare error
branch, a state that only exists mid-way through a multi-step backend
process). This is standard for `@smoke` tests (see the tag table above —
"mocking APIs is acceptable") and legitimate in `@user-workflow` tests too
when the alternative is skipping real coverage of a reachable UI branch.

**SSE endpoints are not a special case.** The chat endpoints stream
`text/event-stream` responses, but that's still just an HTTP response body to
Playwright — `route.fulfill()` can return one or more `data: {...}\n\n` frames
as a single static string, and the client's stream parser handles it exactly
like a real (if instant) stream. There is nothing to "unstream" — write the
SSE event(s) your test needs and fulfill the route with them.

**Two established patterns**, both real examples worth copying rather than
reinventing:

1. **Mock hydration, not the live turn.** `hitl-shell-approval.spec.ts` mocks
   `GET /api/v1/threads` and `GET /api/v1/threads/:id` so a pending HITL
   prompt already exists when the page loads — no agent turn needs to run to
   produce it. This is almost always the easier lever: fake the _state the
   page reads on load_, not the live interaction that would normally produce
   it.

2. **Mock only enough to reach the UI state — leave the endpoint under test
   real.** `task-queue-widget.spec.ts`'s HITL pause/resume test uses the same
   hydration mock to render a pending prompt, but deliberately leaves
   `POST /api/v1/chat/:threadId/hitl` unmocked. Clicking "Yes" fires a real
   request at the real (locally-running) server, so the test both shows a
   real click driving the UI in its recorded video _and_ verifies real
   server-side behavior (the task scheduler actually pausing/resuming). If
   you mock the endpoint whose behavior is the thing under test, you've
   stopped testing your app and started testing your mock — only mock the
   parts that gate reaching the state, not the part you're verifying.

```ts
await page.route('**/api/v1/threads**', async (route) => {
  const url = new URL(route.request().url());
  const match = url.pathname.match(/^\/api\/v1\/threads(?:\/([^/]+))?$/);
  if (!match) return route.fallback(); // not a threads request — let it through

  const id = match[1];
  if (!id && route.request().method() === 'GET') {
    return route.fulfill({ json: [mockThread] });
  }
  if (id === mockThread.id && route.request().method() === 'GET') {
    return route.fulfill({ json: { ...mockThread, messages: [pendingPrompt] } });
  }
  await route.fallback();
});
// POST /api/v1/chat/:threadId/hitl is left unmocked — real request, real server.
```

## Selector strategy

Prefer selectors in this order:

1. `data-testid` — added to UI source explicitly for test targeting
2. `aria-label` — ARIA attributes already on interactive elements
3. `data-slot` — component-level slot markers used throughout the UI

Never select by CSS class, element tag alone, or DOM hierarchy. These are
implementation details that change without notice.

### Known `data-testid` attributes in UI source

| Attribute value                      | Component file                                            | Added for                                                                                                                                                                                                          |
| ------------------------------------ | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `assistant-message`                  | `ui/src/components/assistant-message.tsx`                 | Targeting assistant response bubbles in @llm tests                                                                                                                                                                 |
| `code-block`                         | `ui/src/components/markdown.tsx`                          | A rendered fenced code block's wrapper; hover it to reveal the Copy button (`button[aria-label="Copy code"]`), a sibling of `pre`                                                                                  |
| `workspace-row`                      | `ui/src/pages/workspaces/index.tsx`                       | Selecting specific workspace rows; pair with `data-workspace-id`                                                                                                                                                   |
| `win-condition`                      | `ui/src/pages/workspaces/[id].tsx`                        | Asserting project win condition card in Overview tab                                                                                                                                                               |
| `git-chip`                           | `ui/src/pages/workspaces/[id].tsx`                        | Targeting the Git metadata chip to assert its `title` (remote URL)                                                                                                                                                 |
| `task-card`                          | `ui/src/pages/workspaces/task-board/board-card.tsx`       | A task card on the board or mobile list; pair with `data-task-id` and `data-status`                                                                                                                                |
| `task-plan`                          | `ui/src/components/task-drawer.tsx`                       | Targeting the plan field section inside the task drawer                                                                                                                                                            |
| `plan-step`                          | `ui/src/components/task-drawer.tsx`                       | Individual plan step rows; pair with `data-done="true\|false"`                                                                                                                                                     |
| `plan-step-checkbox`                 | `ui/src/components/task-drawer.tsx`                       | Checkbox inside a plan step row                                                                                                                                                                                    |
| `task-status-select`                 | `ui/src/components/task-drawer.tsx`                       | Status `<select>` in the task drawer edit form                                                                                                                                                                     |
| `task-model-trigger`                 | `ui/src/components/task-drawer.tsx`                       | Model picker trigger button in the task drawer edit form; disabled while running/terminal                                                                                                                          |
| `hand-off-guidance`                  | `ui/src/components/task-drawer.tsx`                       | Container for the Hand-Off Note + Hand-Off Guidance field, shown when the task's latest run is `handed_off` (ADR-0057)                                                                                             |
| `hand-off-guidance-input`            | `ui/src/components/task-drawer.tsx`                       | The Hand-Off Guidance free-text textarea                                                                                                                                                                           |
| `task-tracker-type-select`           | `ui/src/components/task-drawer.tsx`                       | Tracker adapter `<select>` in the task drawer's Tracker section                                                                                                                                                    |
| `task-tracker-preview`               | `ui/src/components/task-drawer.tsx`                       | Linked-item preview card once a tracker link resolves                                                                                                                                                              |
| `task-tracker-preview-due`           | `ui/src/components/task-drawer.tsx`                       | Due date inside the linked-item preview, shown only when the tracker item has one                                                                                                                                  |
| `task-tracker-container-select`      | `ui/src/components/task-drawer.tsx`                       | Project/container `<select>` in the create-tracker-item form (Inbox = default)                                                                                                                                     |
| `queue-widget`                       | `ui/src/components/thread-sidebar.tsx`                    | Sidebar queue widget container                                                                                                                                                                                     |
| `queue-current-task`                 | `ui/src/components/thread-sidebar.tsx`                    | Task name text inside the queue widget                                                                                                                                                                             |
| `queue-status`                       | `ui/src/components/thread-sidebar.tsx`                    | Status line inside the queue widget                                                                                                                                                                                |
| `inbox-empty`                        | `ui/src/pages/inbox/index.tsx`                            | Empty state placeholder shown when inbox has no tasks                                                                                                                                                              |
| `inbox-due-soon`                     | `ui/src/pages/inbox/index.tsx`                            | Section wrapper for tasks with a due date                                                                                                                                                                          |
| `inbox-no-due-date`                  | `ui/src/pages/inbox/index.tsx`                            | Section wrapper for tasks with no due date                                                                                                                                                                         |
| `inbox-task-row`                     | `ui/src/pages/inbox/index.tsx`                            | Table row for an inbox task; pair with `data-task-id`                                                                                                                                                              |
| `inbox-task-workspace`               | `ui/src/pages/inbox/index.tsx`                            | Workspace cell of an inbox row; the workspace name, or a dash for a workspaceless task                                                                                                                             |
| `inbox-task-reason`                  | `ui/src/pages/inbox/index.tsx`                            | Reason cell of an inbox row; why the task needs the user (empty for a workspaceless row that merely exists)                                                                                                        |
| `resource-card`                      | `ui/src/components/resource-card-message.tsx`             | Targeting the resource card rendered after /create-workspace or /create-project                                                                                                                                    |
| `resource-card-open-link`            | `ui/src/components/resource-card-message.tsx`             | The card's Open control, navigating to `/workspaces/:id`                                                                                                                                                           |
| `task-run-marker`                    | `ui/src/components/task-run-marker-message.tsx`           | The "Automated task started/completed/…" banner bracketing a task's run in a thread                                                                                                                                |
| `task-run-marker-open`               | `ui/src/components/task-run-marker-message.tsx`           | A run marker's "Open run" link (hidden inside that run's own view)                                                                                                                                                 |
| `sub-agent-marker`                   | `ui/src/components/sub-agent-marker-message.tsx`          | A spawn_sub_agent dispatch/completion marker in the parent thread                                                                                                                                                  |
| `sub-agent-marker-open`              | `ui/src/components/sub-agent-marker-message.tsx`          | A completion-phase sub-agent marker's "Open run" link (absent on a dispatch-phase marker, which has no run thread yet)                                                                                             |
| `task-run-view`                      | `ui/src/pages/chat/task-run-view.tsx`                     | The read-only run view shown at `/chat/:id` for a `'task'` thread                                                                                                                                                  |
| `task-run-title`                     | `ui/src/pages/chat/task-run-view.tsx`                     | Run view header text ("Run #N of <task>")                                                                                                                                                                          |
| `task-run-status`                    | `ui/src/pages/chat/task-run-view.tsx`                     | Run view status badge text                                                                                                                                                                                         |
| `task-run-back`                      | `ui/src/pages/chat/task-run-view.tsx`                     | Run view's link back to the workspace or Inbox                                                                                                                                                                     |
| `task-run-readonly-note`             | `ui/src/pages/chat/task-run-view.tsx`                     | Footer note standing in for the message box on a run view                                                                                                                                                          |
| `archived-thread-view`               | `ui/src/pages/chat/archived-thread-view.tsx`              | The read-only view shown at `/chat/:id` for an Archived Thread (a `'chat'` thread with a non-null `archivedAt`)                                                                                                    |
| `archived-thread-title`              | `ui/src/pages/chat/archived-thread-view.tsx`              | Archived-thread view header text (the thread's own title)                                                                                                                                                          |
| `archived-thread-back`               | `ui/src/pages/chat/archived-thread-view.tsx`              | Archived-thread view's back-navigation button                                                                                                                                                                      |
| `archived-thread-readonly-note`      | `ui/src/pages/chat/archived-thread-view.tsx`              | Footer note standing in for the message box on an archived-thread view                                                                                                                                             |
| `task-run-history`                   | `ui/src/components/task-run-history.tsx`                  | The task drawer's Run history section                                                                                                                                                                              |
| `task-run-history-row`               | `ui/src/components/task-run-history.tsx`                  | One run in the drawer's Run history (opens the run)                                                                                                                                                                |
| `task-waiting-open-run`              | `ui/src/components/task-drawer.tsx`                       | The waiting-on-user banner's "Open run" button                                                                                                                                                                     |
| `hitl-open-run`                      | `ui/src/components/hitl-prompt-message.tsx`               | "Open run" link on a task question copied into the workspace chat                                                                                                                                                  |
| `cron-expression`                    | `ui/src/components/cron-repeat-fields.tsx`                | Scheduled (repeat) cron expression input                                                                                                                                                                           |
| `cron-timezone`                      | `ui/src/components/cron-repeat-fields.tsx`                | Scheduled (repeat) time zone input                                                                                                                                                                                 |
| `cron-max-iterations`                | `ui/src/components/cron-repeat-fields.tsx`                | Scheduled (repeat) max runs input (blank = unlimited)                                                                                                                                                              |
| `cron-stop-after`                    | `ui/src/components/cron-repeat-fields.tsx`                | Scheduled (repeat) stop-after date input                                                                                                                                                                           |
| `cron-max-failures`                  | `ui/src/components/cron-repeat-fields.tsx`                | Scheduled (repeat) auto-pause threshold (blank = never)                                                                                                                                                            |
| `cron-once-fire-at`                  | `ui/src/components/cron-once-fields.tsx`                  | Scheduled (once) date-time input                                                                                                                                                                                   |
| `cron-preview`                       | `ui/src/components/cron-preview-panel.tsx`                | Live schedule preview; `data-state` is `loading`, `valid`, `invalid` or `error`                                                                                                                                    |
| `schedule-enabled`                   | `ui/src/components/schedule-status-banner.tsx`            | The schedule's enabled checkbox                                                                                                                                                                                    |
| `schedule-next-run`                  | `ui/src/components/schedule-status-banner.tsx`            | "Next run: …" line for an active saved schedule                                                                                                                                                                    |
| `schedule-inactive-banner`           | `ui/src/components/schedule-status-banner.tsx`            | Why a saved schedule won't run again; pair with `data-reason`                                                                                                                                                      |
| `task-card-schedule`                 | `ui/src/pages/workspaces/task-board/board-card.tsx`       | A cron task card's "next: …" line                                                                                                                                                                                  |
| `task-card-last-run`                 | `ui/src/pages/workspaces/task-board/board-card.tsx`       | A cron task card's last-run outcome badge                                                                                                                                                                          |
| `task-card-status`                   | `ui/src/pages/workspaces/task-board/board-card.tsx`       | A card's exact-status badge (lanes group several statuses)                                                                                                                                                         |
| `task-card-reason`                   | `ui/src/pages/workspaces/task-board/board-card.tsx`       | The line saying why a card is in its lane (question, failure, dependency…)                                                                                                                                         |
| `task-card-plan`                     | `ui/src/pages/workspaces/task-board/board-card.tsx`       | A card's plan progress ("2/5")                                                                                                                                                                                     |
| `task-card-assignee-you`             | `ui/src/pages/workspaces/task-board/board-card.tsx`       | The "You" chip on a task assigned to the user                                                                                                                                                                      |
| `task-board`                         | `ui/src/pages/workspaces/task-board/task-board.tsx`       | The desktop five-lane board; lanes carry `data-column`, `data-drop-state` and `data-over`                                                                                                                          |
| `task-board-summary`                 | `ui/src/pages/workspaces/task-board/task-board.tsx`       | "N tasks · N running" line above the board                                                                                                                                                                         |
| `lane-count`                         | `ui/src/pages/workspaces/task-board/task-board.tsx`       | A lane header's card count                                                                                                                                                                                         |
| `task-list-mobile`                   | `ui/src/pages/workspaces/task-board/task-list-mobile.tsx` | The mobile Tasks list; sections carry `data-section`                                                                                                                                                               |
| `section-toggle`                     | `ui/src/pages/workspaces/task-board/task-list-mobile.tsx` | A mobile section header that collapses/expands it                                                                                                                                                                  |
| `card-action-*`                      | `ui/src/pages/workspaces/task-board/task-list-mobile.tsx` | A mobile card's one-tap action: `-reply`, `-retry`, `-unblock`, `-run-now`                                                                                                                                         |
| `quick-add-button`                   | `ui/src/pages/workspaces/task-board/task-list-mobile.tsx` | The mobile + button that opens quick add                                                                                                                                                                           |
| `quick-add-form`                     | `ui/src/pages/workspaces/task-board/task-list-mobile.tsx` | The quick-add sheet's form                                                                                                                                                                                         |
| `board-callout`                      | `ui/src/components/task-board/board-callout.tsx`          | The task drawer's board section                                                                                                                                                                                    |
| `board-callout-awaiting-user-action` | `ui/src/components/task-board/board-callout.tsx`          | Externally-blocked message, no one-click unblock action (ADR-0059)                                                                                                                                                 |
| `board-action-*`                     | `ui/src/components/task-board/board-callout.tsx`          | Drawer board actions: `-retry`, `-unblock`, `-run-now`, `-reschedule`, `-resume-schedule`                                                                                                                          |
| `board-move-to`                      | `ui/src/components/task-board/board-callout.tsx`          | The drawer's "Move to" lane `<select>`                                                                                                                                                                             |
| `board-reply-form`                   | `ui/src/components/task-board/reply-form.tsx`             | Answer-the-agent form (drawer and mobile reply sheet)                                                                                                                                                              |
| `board-reply-question`               | `ui/src/components/task-board/reply-form.tsx`             | The agent's question text in the reply form                                                                                                                                                                        |
| `board-reply-choice`                 | `ui/src/components/task-board/reply-form.tsx`             | A quick-reply button in the reply form                                                                                                                                                                             |
| `move-start-time-form`               | `ui/src/components/task-board/move-prompts.tsx`           | The start-time picker a move to Scheduled opens                                                                                                                                                                    |
| `move-reassign-confirm`              | `ui/src/components/task-board/move-prompts.tsx`           | The "Hand to the agent?" confirmation                                                                                                                                                                              |
| `task-add-to-queue`                  | `ui/src/components/task-drawer.tsx`                       | New-task drawer's "Add to queue" checkbox                                                                                                                                                                          |
| `inbox-task-trigger`                 | `ui/src/pages/inbox/index.tsx`                            | An Inbox row's trigger label ("Scheduled (repeat)", …)                                                                                                                                                             |
| `new-page-title-input`               | `ui/src/pages/wiki/document-view.tsx`                     | The "New Page" form's title field (issue #397 mobile-zoom fix — Input migration)                                                                                                                                   |
| `graph-edges`                        | `ui/src/pages/wiki/graph-view.tsx`                        | Wrapper `<g>` around rendered edge `<line>` elements; count children to assert edge rendering                                                                                                                      |
| `graph-nodes`                        | `ui/src/pages/wiki/graph-view.tsx`                        | Wrapper `<g>` around rendered node `<circle>` elements                                                                                                                                                             |
| `chat-scroll-container`              | `ui/src/components/chat-message-scroll-wrapper.tsx`       | Reading `scrollTop`/`scrollHeight` to assert auto-scroll behavior in `chat-scroll.spec.ts`                                                                                                                         |
| `wakeup-card`                        | `ui/src/components/wakeup-card.tsx`                       | A timed wake-up card; `data-state` is `pending`, `fired` or `cancelled`                                                                                                                                            |
| `wakeup-card-status`                 | `ui/src/components/wakeup-card.tsx`                       | The card's "in 14m · 3:42 PM" / "Fired …" / "Cancelled …" line                                                                                                                                                     |
| `wakeup-card-trigger`                | `ui/src/components/wakeup-card.tsx`                       | The card's Trigger now button (pending only)                                                                                                                                                                       |
| `wakeup-card-cancel`                 | `ui/src/components/wakeup-card.tsx`                       | The card's Cancel button (pending only)                                                                                                                                                                            |
| `wakeup-fired-marker`                | `ui/src/components/wakeup-fired-marker.tsx`               | Divider above the turn a wake-up resumed                                                                                                                                                                           |
| `background-turn-status`             | `ui/src/pages/chat/index.tsx`                             | "Working in the background" strip while a headless turn holds the thread                                                                                                                                           |
| `workspace-mobile-header`            | `ui/src/pages/workspaces/workspace-mobile-header.tsx`     | The compact (`< lg`) workspace header container                                                                                                                                                                    |
| `mobile-header-details-trigger`      | `ui/src/pages/workspaces/workspace-mobile-header.tsx`     | The header's icon cluster; opens the Details sheet                                                                                                                                                                 |
| `workspace-tab-strip`                | `ui/src/pages/workspaces/workspace-tab-strip.tsx`         | The mobile segmented tab control docked in the bottom app bar                                                                                                                                                      |
| `tab-strip-attention-dot`            | `ui/src/pages/workspaces/workspace-tab-strip.tsx`         | Amber dot on the Tasks tab when a task's `board.lane` is `attention`                                                                                                                                               |
| `details-location`                   | `ui/src/pages/workspaces/workspace-details-sheet.tsx`     | Location row in the mobile Details sheet                                                                                                                                                                           |
| `details-git`                        | `ui/src/pages/workspaces/workspace-details-sheet.tsx`     | Git row (title carries the remote URL) in the mobile Details sheet                                                                                                                                                 |
| `details-wiki-link`                  | `ui/src/pages/workspaces/workspace-details-sheet.tsx`     | Wiki link row in the mobile Details sheet                                                                                                                                                                          |
| `details-javascript`                 | `ui/src/pages/workspaces/workspace-details-sheet.tsx`     | JavaScript runtime row in the mobile Details sheet                                                                                                                                                                 |
| `details-python`                     | `ui/src/pages/workspaces/workspace-details-sheet.tsx`     | Python runtime row in the mobile Details sheet                                                                                                                                                                     |
| `details-due`                        | `ui/src/pages/workspaces/workspace-details-sheet.tsx`     | Due-date row in the mobile Details sheet                                                                                                                                                                           |
| `actions-close-project`              | `ui/src/pages/workspaces/workspace-actions-sheet.tsx`     | Close project row in the mobile Actions sheet                                                                                                                                                                      |
| `actions-abandon-project`            | `ui/src/pages/workspaces/workspace-actions-sheet.tsx`     | Abandon project row in the mobile Actions sheet                                                                                                                                                                    |
| `actions-delete-workspace`           | `ui/src/pages/workspaces/workspace-actions-sheet.tsx`     | Delete workspace row in the mobile Actions sheet                                                                                                                                                                   |
| `actions-retrospective-report`       | `ui/src/components/workspace-retrospective-button.tsx`    | Retrospective report row's Generate button in the mobile Actions sheet                                                                                                                                             |
| `create-file-name-input`             | `ui/src/pages/workspaces/file-tree.tsx`                   | New file name field in the create-entry form (issue #397 mobile-zoom fix — Input migration); `create-folder-name-input` for the folder variant                                                                     |
| `files-mobile-back`                  | `ui/src/pages/workspaces/files-tab.tsx`                   | Back-to-tree arrow in the mobile single-pane Files view                                                                                                                                                            |
| `wiki-orientation-badge`             | `ui/src/pages/wiki/orientation-badge.tsx`                 | The chat header's orientation badge; text content is the oriented wiki's domain id                                                                                                                                 |
| `webhook-url`                        | `ui/src/pages/settings/notifications-panel.tsx`           | The Notifications settings section's static webhook endpoint URL (read-only input)                                                                                                                                 |
| `webhook-copy-button`                | `ui/src/pages/settings/notifications-panel.tsx`           | Button that copies the static webhook URL to the clipboard                                                                                                                                                         |
| `thread-row`                         | `ui/src/pages/threads/index.tsx`                          | A row on the Threads list page (all thread types); pair with `data-thread-id`                                                                                                                                      |
| `auto-approve-menu-item`             | `ui/src/components/chat-input.tsx`                        | The add-menu toggle for a workspace's shell_exec auto-approve setting                                                                                                                                              |
| `auto-approve-chip`                  | `ui/src/components/chat-input.tsx`                        | The amber "Auto" chip shown next to the model chip when auto-approve is on; click to turn off                                                                                                                      |
| `dashboard-grid`                     | `ui/src/pages/dashboard/dashboard-grid.tsx`               | The dashboard landing page's widget grid — a 12-column fixed track at ≥1024px, a single-column stack below it (#314)                                                                                               |
| `widget-card`                        | `ui/src/pages/dashboard/widget-card.tsx`                  | A single dashboard widget card (any widget type)                                                                                                                                                                   |
| `dashboard-add-widget`               | `ui/src/pages/dashboard/index.tsx`                        | Header button that opens the Add Widget drawer                                                                                                                                                                     |
| `widget-edit-button`                 | `ui/src/pages/dashboard/markdown-widget.tsx`              | A Markdown or SVG widget card's edit (pencil) icon, opens the Edit drawer                                                                                                                                          |
| `widget-delete-button`               | `ui/src/pages/dashboard/markdown-widget.tsx`              | A Markdown or SVG widget card's delete (trash) icon; triggers a `confirm()` then deletes                                                                                                                           |
| `widget-error-card`                  | `ui/src/pages/dashboard/widget-error-card.tsx`            | Wraps a widget-card shell when its file failed to parse; that card also still carries `widget-card`                                                                                                                |
| `widget-edit-raw-button`             | `ui/src/pages/dashboard/widget-error-card.tsx`            | Error card's "Edit raw file" action, opens the edit drawer defaulted to the Raw tab                                                                                                                                |
| `widget-drawer-form`                 | `ui/src/pages/dashboard/widget-drawer.tsx`                | The Add/Edit widget drawer's `<form>`; Edit covers both the Form and Raw tabs                                                                                                                                      |
| `widget-drawer-tab-form`             | `ui/src/pages/dashboard/widget-drawer.tsx`                | Edit drawer's "Form" tab button                                                                                                                                                                                    |
| `widget-drawer-tab-raw`              | `ui/src/pages/dashboard/widget-drawer.tsx`                | Edit drawer's "Raw" tab button                                                                                                                                                                                     |
| `widget-drawer-validate`             | `ui/src/pages/dashboard/widget-drawer.tsx`                | Raw tab's "Validate" button                                                                                                                                                                                        |
| `widget-drawer-raw-editor`           | `ui/src/pages/dashboard/widget-drawer.tsx`                | Wrapper around the Raw tab's CodeMirror editor; select `.cm-content` inside it to interact with the editor                                                                                                         |
| `widget-drawer-raw-error`            | `ui/src/pages/dashboard/widget-drawer.tsx`                | Raw tab's inline validation-error message, shown after a failed Validate                                                                                                                                           |
| `widget-type-picker`                 | `ui/src/pages/dashboard/widget-drawer.tsx`                | Add flow's widget-type `<Select>` trigger (Markdown/SVG/Big Number/Line Graph/Pie Graph/Spacer); never shown in Edit mode (type is immutable)                                                                      |
| `widget-type-option-*`               | `ui/src/pages/dashboard/widget-drawer.tsx`                | A widget-type picker option: `-markdown`, `-svg`, `-big-number`, `-line-graph`, `-pie-graph`, `-spacer`                                                                                                            |
| `widget-drawer-color-input`          | `ui/src/pages/dashboard/widget-drawer.tsx`                | Line Graph's single `color` or Pie Graph's comma-separated `colors` override field                                                                                                                                 |
| `widget-drawer-csv-editor`           | `ui/src/pages/dashboard/widget-drawer.tsx`                | Line/Pie Graph's CSV Body CodeMirror editor; select `.cm-content` inside it to interact with the editor                                                                                                            |
| `big-number-widget`                  | `ui/src/pages/dashboard/big-number-widget.tsx`            | A rendered Big Number widget's value/unit container                                                                                                                                                                |
| `line-graph-widget`                  | `ui/src/pages/dashboard/line-graph-widget.tsx`            | A rendered Line Graph widget's wrapper around its `<svg>`                                                                                                                                                          |
| `pie-graph-widget`                   | `ui/src/pages/dashboard/pie-graph-widget.tsx`             | A rendered Pie Graph widget's wrapper around its `<svg>`                                                                                                                                                           |
| `pie-chart-legend-row`               | `ui/src/pages/dashboard/pie-chart.tsx`                    | One legend row (swatch, label, value) beside a rendered pie chart; hover shows the tooltip (linked with its slice)                                                                                                 |
| `pie-chart-tooltip`                  | `ui/src/pages/dashboard/pie-chart.tsx`                    | Floating tooltip (label, value, %) shown while hovering a pie slice or its legend row                                                                                                                              |
| `dashboard-edit-mode-toggle`         | `ui/src/pages/dashboard/index.tsx`                        | Header button that toggles Edit Mode (#314); gates the drag/resize handles below                                                                                                                                   |
| `widget-drag-handle`                 | `ui/src/pages/dashboard/widget-header.tsx`                | A widget card's Reorder drag grip, shown only in Edit Mode                                                                                                                                                         |
| `widget-resize-handle`               | `ui/src/pages/dashboard/widget-card.tsx`                  | A widget card's bottom-right Widget Size resize handle, shown only in Edit Mode                                                                                                                                    |
| `widget-content`                     | `ui/src/pages/dashboard/widget-content.tsx`               | The one scrollable region of a widget card (`flex-1 min-h-0 overflow-auto`) — wraps each widget type's substantive content                                                                                         |
| `widget-action`                      | `ui/src/pages/dashboard/widget-action.tsx`                | A widget card's pinned Edit/Delete button row, between its content and footer                                                                                                                                      |
| `widget-card-provenance`             | `ui/src/pages/dashboard/widget-footer.tsx`                | A widget card's pinned footer (Widget Source badge + relative timestamp); absent when neither is set                                                                                                               |
| `ghost-cell`                         | `ui/src/pages/dashboard/dashboard-grid.tsx`               | A decorative, non-interactive overlay over an unoccupied grid cell, shown only in Edit Mode (Ghost Cell, see GLOSSARY.md)                                                                                          |
| `monitoring-queue-row`               | `ui/src/pages/monitoring/task-queue-monitor.tsx`          | A Task Queue Monitor table row; pair with `data-task-id`                                                                                                                                                           |
| `provider-bar`                       | `ui/src/pages/monitoring/provider-activity-monitor.tsx`   | A Provider Activity Monitor provider bar; pair with `data-provider-bar` (also the drag-and-drop re-pin drop target)                                                                                                |
| `green-room-lane`                    | `ui/src/pages/monitoring/provider-activity-monitor.tsx`   | A provider's own Green Room lane; pair with `data-provider`                                                                                                                                                        |
| `green-room-chip-ready`              | `ui/src/pages/monitoring/provider-activity-monitor.tsx`   | A ready (not-yet-dequeued) task's draggable chip inside a Green Room lane                                                                                                                                          |
| `green-room-chip-live`               | `ui/src/pages/monitoring/provider-activity-monitor.tsx`   | A real ProviderQueue waiter's chip inside a Green Room lane — not draggable                                                                                                                                        |
| `mcp-server-tool-summary`            | `ui/src/pages/settings/mcp-server-tool-controls.tsx`      | A server row's "N of M tools enabled · New tools off" line on Settings → MCP Servers                                                                                                                               |
| `mcp-enable-all`                     | `ui/src/pages/settings/mcp-server-tool-controls.tsx`      | A server row's Enable all button (asks to confirm, then resets the server's tools)                                                                                                                                 |
| `mcp-disable-all`                    | `ui/src/pages/settings/mcp-server-tool-controls.tsx`      | A server row's Disable all button (asks to confirm, then resets the server's tools)                                                                                                                                |
| `mcp-new-tools-switch`               | `ui/src/pages/settings/mcp-server-tool-controls.tsx`      | A server row's "New tools" switch: whether tools it adds later start enabled                                                                                                                                       |
| `tool-status-filter-all`             | `ui/src/components/ui/tool-status-filter.tsx`             | Settings → Tools status filter's "All" segment                                                                                                                                                                     |
| `tool-status-filter-enabled`         | `ui/src/components/ui/tool-status-filter.tsx`             | Settings → Tools status filter's "Enabled" segment (default on load)                                                                                                                                               |
| `tool-status-filter-disabled`        | `ui/src/components/ui/tool-status-filter.tsx`             | Settings → Tools status filter's "Disabled" segment                                                                                                                                                                |
| `tool-call-label`                    | `ui/src/components/tool-call-message.tsx`                 | A chat tool node's header text: the `shell_exec` reason, else the tool name                                                                                                                                        |
| `tool-call-elapsed`                  | `ui/src/components/tool-call-message.tsx`                 | The elapsed-time text in a tool node's status pill (absent on history-loaded nodes)                                                                                                                                |
| `svg-sandbox`                        | `ui/src/components/svg-sandbox.tsx`                       | The Shadow-DOM host every rendered SVG mounts into (ADR-0072); `.locator('svg')` reaches it — Playwright pierces open shadow roots                                                                                 |
| `svg-widget-invalid`                 | `ui/src/pages/dashboard/svg-widget.tsx`                   | An SVG widget card's inline "Invalid SVG" state, shown when its stored SVG Source is not exactly one root `<svg>` element (never via the UI/API — writes are rejected — so only reachable from a hand-edited file) |

When you add a new `data-testid` to a UI source file, record it in the table
above so future test authors can discover it without grepping the whole
codebase.
