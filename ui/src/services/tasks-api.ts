import { request } from '@/utils/fetch.utils';

export type TaskStatus =
  | 'pending'
  | 'scheduled'
  | 'ready'
  | 'running'
  | 'waiting_on_user'
  | 'blocked'
  | 'done'
  | 'failed'
  | 'cancelled';

export type TriggerType = 'manual' | 'chat' | 'cron_once' | 'cron_repeat' | 'webhook';

// What started one run of a task.
export type TriggerSource = 'manual' | 'webhook' | 'schedule' | 'catch_up' | 'chat' | 'agent';

export interface PlanStep {
  step: string;
  done: boolean;
}

// Server-computed state of a cron task's schedule (see the API's
// describeTaskSchedule): the UI never parses cron expressions itself.
export type ScheduleInactiveReason =
  'disabled' | 'failures' | 'completed' | 'exhausted' | 'expired' | 'fired';

export interface TaskSchedule {
  nextFireAt: string | null;
  iterationCount: number;
  active: boolean;
  inactiveReason: ScheduleInactiveReason | null;
  lastRunOutcome: 'done' | 'failed' | 'cancelled' | 'handed_off' | null;
}

// trigger_config for the cron trigger types, as stored. The fields after
// the schedule itself are server-owned bookkeeping.
export interface CronOnceConfig {
  fireAt: string;
  timezone: string;
  enabled: boolean;
  enabledAt?: string;
  lastFiredAt?: string | null;
}

export interface CronRepeatConfig {
  expression: string;
  timezone: string;
  enabled: boolean;
  maxIterations: number | null;
  stopAfter: string | null;
  maxConsecutiveFailures: number | null;
  enabledAt?: string;
  lastFiredAt?: string | null;
  consecutiveFailures?: number;
  pausedReason?: 'consecutive_failures' | 'no_further_runs_needed' | null;
}

export interface CronPreview {
  valid: boolean;
  error?: string;
  description: string;
  nextFireTimes: string[];
}

export type CronPreviewRequest =
  { expression: string; timezone: string } | { fireAt: string; timezone: string };

// The Kanban board projection the API computes for every task — the server
// owns which lane a task is in and where it may be dropped (see the API's
// board-rules.ts). The UI renders it and never re-derives it from status.
export type Lane = 'backlog' | 'scheduled' | 'queue' | 'attention' | 'done';

export type MoveNeeds = 'none' | 'start_time' | 'reply' | 'reassign';

export interface Move {
  to: Lane;
  needs: MoveNeeds;
}

export interface TaskRef {
  id: string;
  title: string;
  trackerId: string | null;
}

export interface ReplyChoice {
  label: string;
  value: string;
}

export type BoardReason =
  | {
      kind: 'waiting_on_user';
      question: string | null;
      choices: ReplyChoice[];
      allowFreeText: boolean;
    }
  | { kind: 'failed'; summary: string | null; attempts: number }
  | { kind: 'paused' }
  | { kind: 'dependency_failed'; dependency: TaskRef | null }
  | { kind: 'schedule_paused'; failures: number }
  | { kind: 'waiting_on_dependency'; dependencies: TaskRef[] }
  | { kind: 'assigned_to_user' }
  | { kind: 'awaiting_children'; settled: number; total: number }
  | { kind: 'awaiting_user_action' };

export interface Board {
  lane: Lane;
  moves: Move[];
  reason?: BoardReason;
}

export interface MoveRequest {
  to: Lane;
  position?: number;
  startAt?: string;
  timezone?: string;
  reply?: string;
  assignTo?: 'agent';
}

export interface Task {
  id: string;
  workspaceId: string | null;
  title: string;
  description: string | null;
  outcome: string | null;
  status: TaskStatus;
  assignedTo: 'user' | 'agent' | null;
  dueAt: string | null;
  expiresAt: string | null;
  triggerType: TriggerType;
  triggerConfig: unknown | null;
  trackerType: string | null;
  trackerId: string | null;
  plan: PlanStep[] | null;
  // Set when status is 'blocked' because a required dependency failed —
  // distinct from a plain user-initiated pause, which leaves this null.
  blockedReason: 'dependency_failed' | 'awaiting_children' | null;
  // The provider/model this task is pinned to, or null to run on the
  // system default. Editable from the Task Details drawer while the task
  // isn't running or in a terminal status.
  provider: string | null;
  model: string | null;
  // Set once this task has been explicitly Archived — rejects reopen/rerun/
  // reschedule board-moves until Unarchived (see GLOSSARY.md "Task
  // Archiving & Done Lane Retention").
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  // Present on cron tasks only.
  schedule?: TaskSchedule;
  // Present on every task the tasks API returns; absent on the loose task
  // copies embedded in queue broadcasts.
  board?: Board;
  // The task's single most recent run, present on GET /tasks/:id (never on
  // the board/list response) — lets the drawer tell a Handed-Off Run apart
  // from an ordinary manual pause. See GLOSSARY.md § Hand-Off Note, Hand-Off
  // Cause, ADR-0057.
  latestRun?: {
    status: TaskQueueEntry['status'];
    handoffReason: 'agent_requested' | 'exhaustion_cap' | 'awaiting_user_action' | null;
    summary: string | null;
  } | null;
}

export interface TaskDependency {
  id: number;
  taskId: string;
  dependsOnTaskId: string;
  requireSuccess: boolean;
  whileBlocked: boolean;
  createdAt: string;
}

export interface TaskQueueEntry {
  id: string;
  taskId: string;
  status: 'pending' | 'running' | 'paused' | 'done' | 'failed' | 'cancelled' | 'handed_off';
  position: number;
  enqueuedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  recoveryAttempts: number;
  // Each queue row is one run with its own thread (null until it first
  // starts, or for a run recorded before per-run threads existed).
  threadId: string | null;
  summary: string | null;
  triggerSource: TriggerSource;
  scheduledFor: string | null;
  // Set only on a 'handed_off' run: which of three things produced it — the
  // agent itself ('agent_requested'), the system, after a Narrowed Retry
  // also hit a hard limit with unchanged scope ('exhaustion_cap'), or the
  // agent declaring an Externally-Blocked Hand-Off ('awaiting_user_action').
  // See GLOSSARY.md § Hand-Off Cause, ADR-0059.
  handoffReason: 'agent_requested' | 'exhaustion_cap' | 'awaiting_user_action' | null;
}

// One run of a task, as the drawer's run history lists it.
export interface TaskRun extends TaskQueueEntry {
  runNumber: number;
}

export interface QueueState {
  queue: (TaskQueueEntry & { task: Task | null })[];
  running: (TaskQueueEntry & { task: Task })[];
}

export interface CreateTaskInput {
  title: string;
  workspaceId?: string | null;
  description?: string | null;
  outcome?: string | null;
  assignedTo?: 'user' | 'agent' | null;
  dueAt?: string | null;
  expiresAt?: string | null;
  triggerType?: TriggerType;
  triggerConfig?: unknown | null;
  trackerType?: string | null;
  trackerId?: string | null;
  plan?: PlanStep[] | null;
}

export interface TaskFilters {
  workspace_id?: string | null;
  status?: TaskStatus;
  // The "Show Archived" toggle — reveals both Archived and Aged-Out
  // Done-lane tasks. Omitted/false keeps the normal, decluttered view.
  showArchived?: boolean;
}

export async function fetchTasks(filters: TaskFilters = {}): Promise<Task[]> {
  const params = new URLSearchParams();
  if (filters.workspace_id !== undefined) {
    params.set('workspace_id', filters.workspace_id === null ? 'null' : filters.workspace_id);
  }
  if (filters.status !== undefined) {
    params.set('status', filters.status);
  }
  if (filters.showArchived) {
    params.set('exclude_hidden_done', 'false');
  }
  const qs = params.toString();
  return request<Task[]>(`/api/v1/tasks${qs ? `?${qs}` : ''}`);
}

// A row of the Inbox: a Task plus the server's verdict on whether it is a
// Needs-You Item (see GLOSSARY.md § Inbox). The badge and the page both read
// `needsYou` — the rule lives only on the server.
export type InboxTask = Task & { needsYou: boolean };

export async function fetchInbox(opts: { showArchived?: boolean } = {}): Promise<InboxTask[]> {
  const qs = opts.showArchived ? '?exclude_hidden_done=false' : '';
  return request<InboxTask[]>(`/api/v1/tasks/inbox${qs}`);
}

export async function createTask(input: CreateTaskInput): Promise<Task> {
  return request<Task>('/api/v1/tasks', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
}

export async function patchTask(
  id: string,
  patch: Partial<
    CreateTaskInput & {
      status: TaskStatus;
      regenerateWebhookToken: boolean;
      provider: string | null;
      model: string | null;
    }
  >,
): Promise<Task> {
  return request<Task>(`/api/v1/tasks/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
}

export async function deleteTask(id: string): Promise<void> {
  // A 204 has no body for request() to parse, so check the status here —
  // a refused delete (409 while a run is active) must surface, not vanish.
  const res = await fetch(`/api/v1/tasks/${id}`, { method: 'DELETE' });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `Request failed: ${res.status}`);
  }
}

export async function previewCron(
  input: CronPreviewRequest,
  signal?: AbortSignal,
): Promise<CronPreview> {
  return request<CronPreview>('/api/v1/triggers/cron/preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
    signal,
  });
}

export async function fetchQueue(): Promise<QueueState> {
  return request<QueueState>('/api/v1/tasks/queue');
}

export async function fetchTaskRuns(id: string, limit = 20): Promise<TaskRun[]> {
  return request<TaskRun[]>(`/api/v1/tasks/${id}/runs?limit=${limit}`);
}

export async function enqueueTask(id: string): Promise<TaskQueueEntry> {
  return request<TaskQueueEntry>(`/api/v1/tasks/${id}/enqueue`, { method: 'POST' });
}

export async function cancelTask(id: string): Promise<Task> {
  return request<Task>(`/api/v1/tasks/${id}/cancel`, { method: 'POST' });
}

export async function pauseTask(id: string): Promise<Task> {
  return request<Task>(`/api/v1/tasks/${id}/pause`, { method: 'POST' });
}

export async function takeOverTask(id: string): Promise<Task> {
  return request<Task>(`/api/v1/tasks/${id}/take-over`, { method: 'POST' });
}

export async function archiveTask(id: string): Promise<Task> {
  return request<Task>(`/api/v1/tasks/${id}/archive`, { method: 'POST' });
}

export async function unarchiveTask(id: string): Promise<Task> {
  return request<Task>(`/api/v1/tasks/${id}/unarchive`, { method: 'POST' });
}

export async function fetchTask(id: string): Promise<Task> {
  return request<Task>(`/api/v1/tasks/${id}`);
}

// Moves a task to a Kanban lane. The server decides what that means (enqueue,
// pause, schedule, …) and answers 409 when the move is no longer legal.
export async function moveTask(id: string, move: MoveRequest): Promise<Task> {
  return request<Task>(`/api/v1/tasks/${id}/move`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(move),
  });
}

export async function resumeTask(id: string): Promise<Task> {
  return patchTask(id, { status: 'ready' });
}

// Folds a human's Hand-Off Guidance into a rewritten title/description via
// a one-shot LLM call on the server; never changes status, so the task
// stays where it is until the human drags it back to Queue themselves. See
// GLOSSARY.md § Hand-Off Guidance, ADR-0057.
export async function saveHandOffGuidance(id: string, guidance: string): Promise<Task> {
  return request<Task>(`/api/v1/tasks/${id}/hand-off-guidance`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ guidance }),
  });
}

export async function generatePlan(taskId: string): Promise<PlanStep[]> {
  return request<PlanStep[]>(`/api/v1/tasks/${taskId}/generate-plan`, { method: 'POST' });
}

export async function listTaskDependencies(taskId: string): Promise<TaskDependency[]> {
  return request<TaskDependency[]>(`/api/v1/tasks/${taskId}/dependencies`);
}

export async function addTaskDependency(
  taskId: string,
  dependsOnTaskId: string,
  opts: { requireSuccess?: boolean; whileBlocked?: boolean } = {},
): Promise<TaskDependency> {
  return request<TaskDependency>(`/api/v1/tasks/${taskId}/dependencies`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ dependsOnTaskId, ...opts }),
  });
}

export async function removeTaskDependency(taskId: string, dependencyId: number): Promise<void> {
  // A 204 No Content response has no JSON body to parse — same reason
  // deleteTask() above bypasses request() and calls fetch() directly.
  await fetch(`/api/v1/tasks/${taskId}/dependencies/${dependencyId}`, { method: 'DELETE' });
}

export async function generatePlanForNewTask(input: {
  title: string;
  description?: string | null;
  workspaceId?: string | null;
}): Promise<PlanStep[]> {
  return request<PlanStep[]>('/api/v1/tasks/generate-plan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
}
