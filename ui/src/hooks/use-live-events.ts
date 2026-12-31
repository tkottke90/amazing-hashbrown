import { AppBroadcastEventSchema, type AppBroadcastEvent } from '@tkottke90/llm-common-types/chat';
import { refreshCuration } from './use-curation';
import { tasks, queueState, refreshQueue, refreshTask, refreshTasks } from './use-tasks';
import { hasThreadInstance, refreshThreadList, threads, useThreadInstance } from './use-thread';
import { patchDashboardWidget, patchDashboardWidgets } from './use-dashboard-widgets';
import { providerActivityState, fetchProviderActivity } from './use-provider-activity';
import type { QueueState, TaskStatus } from '../services/tasks-api';

// Opens the standing app-level SSE channel (GET /api/v1/events) — unlike
// every other SSE connection in this app (per-turn, opened only while a
// message is actively streaming), this one is opened exactly once, on app
// mount (see ui/src/app.tsx), and stays open for the tab's whole lifetime.
// It's what lets a background task's HITL prompt or completion — and queue
// changes generally — reach the UI without the browser needing to already
// have a live connection on the affected thread. See
// docs/superpowers/specs/2026-09-23-live-event-broadcast-design.md.
export function connectLiveEvents(): EventSource {
  const es = new EventSource('/api/v1/events');

  es.onopen = () => {
    // Reconciliation fetch — covers whatever might have changed while this
    // connection was down (including on first connect), so a missed event
    // during a brief reconnect never leaves stale state stranded.
    void refreshQueue();
    void refreshTasks();
    // Also the AfterAgent indicators — an after_agent_state 'done' missed
    // while disconnected would otherwise leave a thread showing 'running'.
    void refreshThreadList();
    void fetchProviderActivity();
  };

  es.onmessage = (msg) => {
    let raw: unknown;
    try {
      raw = JSON.parse(msg.data as string);
    } catch {
      return;
    }
    const parsed = AppBroadcastEventSchema.safeParse(raw);
    if (!parsed.success) return;
    handleEvent(parsed.data);
  };

  // No manual reconnect logic — EventSource retries on its own with
  // built-in backoff.

  return es;
}

function handleEvent(event: AppBroadcastEvent): void {
  switch (event.type) {
    case 'task_queue_update':
      // Payload already matches QueueState's shape — no fetch needed. This
      // is what replaces thread-sidebar.tsx's 10s poll. The cast is because
      // AppBroadcastEventSchema types each entry's `task` as a loose
      // Record<string, unknown> (no shared Task Zod schema exists in
      // lib/llm-common-types yet) — Zod already validated the envelope
      // shape (queue/running arrays, entry fields, task presence/nullability)
      // at the wire boundary; the specific Task sub-shape is trusted the
      // same way any other same-origin API response's body is.
      queueState.value = { queue: event.queue, running: event.running } as unknown as QueueState;
      // Also covers brand-new tasks (e.g. from create_tasks): patchTaskStatus
      // below can only patch an id already in `tasks.value`, never insert
      // one, and task_queue_update fires on essentially every task lifecycle
      // transition app-wide — including right after new tasks are created
      // and enqueued — so this is the cheap, general "Tasks(N) count" fix.
      void refreshTasks();
      return;
    case 'task_completed':
      patchTaskStatus(event.taskId, event.outcome, event.threadId);
      return;
    case 'hitl_prompt':
      patchTaskStatus(event.taskId, 'waiting_on_user', event.threadId);
      return;
    case 'task_plan_updated':
      // The task agent's update_plan tool checked (or unchecked) plan steps.
      // Local patch, no refetch — the event carries the whole updated plan.
      // An open Task Drawer watches this task's entry and picks it up (see
      // task-drawer.tsx's storedPlan effect).
      tasks.value = tasks.value.map((t) =>
        t.id === event.taskId ? { ...t, plan: event.plan } : t,
      );
      return;
    case 'thread_turn_completed': {
      // Any turn released this thread — a headless wake-up/sub-agent turn,
      // another tab's turn, or this tab's own turn whose live stream
      // dropped (connection_lost). Re-hydrate a loaded thread to show the
      // result — unless this tab is still reading its own live stream for
      // it, which already carries everything the turn produced.
      if (hasThreadInstance(event.threadId)) {
        const thread = useThreadInstance(event.threadId);
        thread.markBackgroundTurn(false);
        if (!thread.isStreaming.value) void thread.hydrate();
      }
      // Also patch the sidebar list directly — covers a thread never opened
      // in this tab, which has no ThreadInstance to carry a
      // backgroundTurnActive signal of its own.
      threads.value = threads.value.map((t) =>
        t.id === event.threadId ? { ...t, activeTurn: false } : t,
      );
      return;
    }
    case 'thread_turn_started':
      // A headless turn (wake-up, sub-agent notification) claimed a thread
      // this tab has loaded — show it busy, with Stop, until it completes.
      if (hasThreadInstance(event.threadId)) {
        useThreadInstance(event.threadId).markBackgroundTurn(true);
      }
      threads.value = threads.value.map((t) =>
        t.id === event.threadId ? { ...t, activeTurn: true } : t,
      );
      return;
    case 'after_agent_state':
      // Replaces the old 3.5s thread-list poll after each chat turn. Patch
      // only — a thread not in the list yet (e.g. a brand-new one whose
      // list refresh hasn't landed) picks its state up from that fetch.
      threads.value = threads.value.map((t) =>
        t.id === event.threadId ? { ...t, afterAgentState: event.state } : t,
      );
      return;
    case 'task_started':
      // No task-list status change here (still 'running', same as before) —
      // just rehydrate an already-open thread so the "Automated task
      // started" marker appears live instead of only on next reload.
      if (hasThreadInstance(event.threadId)) {
        void useThreadInstance(event.threadId).hydrate();
      }
      return;
    case 'widget_updated':
      // Carries the full updated widget (D16) — patch in place, no refetch.
      // A no-op if this dashboard hasn't been loaded in this tab yet.
      patchDashboardWidget(event.dashboardId, event.widget);
      return;
    case 'dashboard_reordered':
      // A Reorder can change every widget's order between the old and new
      // slot (ADR-0008) — patch every listed widget in one go, no refetch.
      patchDashboardWidgets(event.dashboardId, event.widgets);
      return;
    case 'provider_activity_update':
      // Full snapshot, same "no fetch needed" shape as task_queue_update —
      // fired on every ProviderQueue acquire/release/abort.
      providerActivityState.value = event.providers;
      return;
    case 'curation_updated':
      void refreshCuration();
      return;
  }
}

// Patches the status locally so badges update at once, then re-fetches just
// this task: its Kanban lane and legal moves are computed by the server from
// more than the status (the agent's question, the failure streak, …), so a
// local status patch alone would leave the card in a stale lane.
function patchTaskStatus(taskId: string, status: TaskStatus, threadId: string): void {
  tasks.value = tasks.value.map((t) => (t.id === taskId ? { ...t, status } : t));
  if (tasks.value.some((t) => t.id === taskId)) void refreshTask(taskId);

  // hasThreadInstance(), not "is this the active thread" — the workspace
  // Chat tab (workspace-chat-tab.tsx) calls useThreadInstance() directly and
  // never touches activeThreadId (that signal is only ever set by the
  // global /chat page), so gating on it left every workspace-scoped thread
  // — the primary task-execution surface — unable to rehydrate live.
  if (hasThreadInstance(threadId)) {
    // Safe to call outside any component/hook context — switchThread()
    // already does exactly this (use-thread.ts).
    void useThreadInstance(threadId).hydrate();
  }
}
