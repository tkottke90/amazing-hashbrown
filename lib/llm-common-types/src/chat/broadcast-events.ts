import { z } from 'zod';
import { DashboardWidgetSchema } from '@tkottke90/amazing-hashbrown-widgets/types';

// Out-of-band events pushed over the standing app-level SSE channel
// (GET /api/v1/events) — deliberately kept separate from ChatSSEEventSchema
// (sse-events.ts), which is turn-scoped (carries messageId/seq, opened only
// for the duration of one POSTed turn). These events have no turn, no
// message, and no ordering guarantee beyond "eventually delivered while
// connected" — a client reacts to them by patching local state or
// refetching from the existing REST endpoints, never by rendering the
// payload directly. See
// docs/superpowers/specs/2026-09-23-live-event-broadcast-design.md.

export const TaskQueueEntrySchema = z.object({
  id: z.string(),
  taskId: z.string(),
  status: z.enum(['pending', 'running', 'paused', 'done', 'failed', 'cancelled']),
  position: z.number(),
  enqueuedAt: z.string(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
  recoveryAttempts: z.number(),
  pauseReason: z.enum(['chat', 'user']).nullable(),
  pausedAt: z.string().nullable(),
});
export type TaskQueueEntry = z.infer<typeof TaskQueueEntrySchema>;

// `task` is loosely typed (no shared Task Zod schema exists in this package
// yet) rather than omitted — the frontend's QueueState type
// (ui/src/services/tasks-api.ts) requires every queue/running entry to carry
// its task record (nullable on `queue`, non-nullable on `running`, mirroring
// getQueueHandler's REST shape); leaving it out would silently blank the
// sidebar/Kanban queue widgets that already read `entry.task` directly the
// moment a broadcast replaced their last polled/fetched value.
const TaskQueueUpdateSchema = z.object({
  type: z.literal('task_queue_update'),
  queue: z.array(
    TaskQueueEntrySchema.extend({ task: z.record(z.string(), z.unknown()).nullable() }),
  ),
  running: z.array(TaskQueueEntrySchema.extend({ task: z.record(z.string(), z.unknown()) })),
});

const HitlPromptBroadcastSchema = z.object({
  type: z.literal('hitl_prompt'),
  threadId: z.string(),
  taskId: z.string(),
});

// Fired right after task-execution.ts durably writes the 'start'
// task_run_marker row — the only signal that a task has begun running,
// letting a client with that thread already open (global chat or a
// workspace Chat tab) hydrate it live instead of only on next reload. Not
// fired for the dependency-blocked pending -> blocked transition, which
// never reaches executeTask() at all.
const TaskStartedSchema = z.object({
  type: z.literal('task_started'),
  threadId: z.string(),
  taskId: z.string(),
});

const TaskCompletedSchema = z.object({
  type: z.literal('task_completed'),
  threadId: z.string(),
  taskId: z.string(),
  outcome: z.enum(['done', 'failed', 'cancelled']),
});

// Fired by the task agent's update_plan tool after it persists a plan
// change, carrying the whole updated plan so the Kanban board and an open
// Task Drawer can patch their copy without a refetch. Not fired for the
// human PATCH /tasks/:id path — the only viewer of that change is the
// drawer that made it. See
// docs/superpowers/specs/2026-09-25-task-plan-progress-design.md §5.
const TaskPlanUpdatedSchema = z.object({
  type: z.literal('task_plan_updated'),
  taskId: z.string(),
  plan: z.array(z.object({ step: z.string(), done: z.boolean() })),
});

// Fired when a system-initiated (headless) turn claims a thread — a timed
// wake-up firing or a sub-agent completion notification — so an open
// client can show the thread as busy and offer Stop even though no request
// of its own is streaming. See
// docs/superpowers/specs/2026-09-27-agent-wait-design.md §3.
const ThreadTurnStartedSchema = z.object({
  type: z.literal('thread_turn_started'),
  threadId: z.string(),
  source: z.enum(['wakeup', 'sub_agent']),
});

// Fired whenever any turn (interactive, headless or task) releases a
// thread. A client re-hydrates that thread if it has it loaded — the only
// way it learns the outcome of a headless turn, or of an interactive turn
// whose live connection it lost.
const ThreadTurnCompletedSchema = z.object({
  type: z.literal('thread_turn_completed'),
  threadId: z.string(),
});

// Live status of the fire-and-forget AfterAgent background pipeline
// (api/src/agents/after-agent.ts) for one thread. Shared so the API's
// in-memory status map, the thread-list REST payload, and the broadcast
// below all speak the same shape as the UI's indicator.
export const AfterAgentStateSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('idle') }),
  z.object({ status: z.literal('running') }),
  z.object({
    status: z.literal('done'),
    outcome: z.enum(['identified', 'no-op', 'error']),
    finishedAt: z.string(),
    // Only meaningful when outcome is 'identified': whether the knowledge
    // was written immediately (Write Band) or handed to a Placement Review
    // Task for a human decision (Review Band) — see GLOSSARY.md's
    // "AfterAgent & Wiki Write Scope" section.
    disposition: z.enum(['written', 'review']).optional(),
  }),
]);
export type AfterAgentState = z.infer<typeof AfterAgentStateSchema>;

// Fired on every AfterAgent status transition (running, then done) so the
// thread list's indicator updates live instead of polling. Not fired when
// the server lazily expires a stale 'done' back to 'idle' — the UI's own
// flash timer already hides it. See
// docs/superpowers/specs/2026-09-28-remaining-ui-polling-design.md §1.
const AfterAgentStateEventSchema = z.object({
  type: z.literal('after_agent_state'),
  threadId: z.string(),
  state: AfterAgentStateSchema,
});

// Fired whenever a widget write lands — the drawer's full-replace route, the
// agent/CLI content-merge route, or a future create/delete path — carrying
// the full updated widget so an open dashboard patches in place with no
// extra round-trip (same "full current value" shape as TaskQueueUpdateSchema
// above). See docs/superpowers/specs/2026-10-17-dashboard-widget-write-api-design.md §6.
const WidgetUpdatedSchema = z.object({
  type: z.literal('widget_updated'),
  dashboardId: z.string(),
  widget: DashboardWidgetSchema,
});

// Fired once per Reorder (see GLOSSARY.md) — a drag-and-drop splice can
// change every widget's `order` between the old and new slot in one user
// action, so this carries all of them rather than firing `widget_updated`
// once per changed widget (ADR-0008). See
// docs/superpowers/specs/2026-10-18-dashboard-widget-layout-design.md §3.
const DashboardReorderedSchema = z.object({
  type: z.literal('dashboard_reordered'),
  dashboardId: z.string(),
  widgets: z.array(DashboardWidgetSchema),
});

// One entry per configured Provider, carried on every acquire/release/abort
// mutation of ProviderQueue's in-memory gate (see Provider Activity Monitor,
// GLOSSARY.md § Monitoring) — a "full snapshot, not delta" push, same shape
// as TaskQueueUpdateSchema above. `active` holds whoever currently holds a
// slot; `waiting` is that Provider's own Provider Line inside the Green
// Room — both a Task not yet dequeued and a request genuinely blocked on
// the gate are represented the same way here, deliberately (ADR-0068).
const ProviderActivityCallerSchema = z.object({
  threadId: z.string(),
  kind: z.enum(['chat', 'wiki', 'workspace-chat', 'task', 'curation']),
  label: z.string(),
});
const ProviderActivitySnapshotSchema = z.object({
  provider: z.string(),
  maxConcurrency: z.number(),
  active: z.array(ProviderActivityCallerSchema),
  waiting: z.array(ProviderActivityCallerSchema),
});
export type ProviderActivityCaller = z.infer<typeof ProviderActivityCallerSchema>;
export type ProviderActivitySnapshot = z.infer<typeof ProviderActivitySnapshotSchema>;

const ProviderActivityUpdateSchema = z.object({
  type: z.literal('provider_activity_update'),
  providers: z.array(ProviderActivitySnapshotSchema),
});

// A curation run changed status. Carries no items: clients refetch.
const CurationUpdatedSchema = z.object({
  type: z.literal('curation_updated'),
  runId: z.string(),
  status: z.enum(['collecting', 'ready', 'applying', 'applied', 'discarded', 'failed']),
});

export const AppBroadcastEventSchema = z.discriminatedUnion('type', [
  TaskQueueUpdateSchema,
  HitlPromptBroadcastSchema,
  TaskStartedSchema,
  TaskCompletedSchema,
  TaskPlanUpdatedSchema,
  ThreadTurnStartedSchema,
  ThreadTurnCompletedSchema,
  AfterAgentStateEventSchema,
  WidgetUpdatedSchema,
  DashboardReorderedSchema,
  ProviderActivityUpdateSchema,
  CurationUpdatedSchema,
]);
export type AppBroadcastEvent = z.infer<typeof AppBroadcastEventSchema>;
