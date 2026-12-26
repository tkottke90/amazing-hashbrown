import { useEffect } from 'preact/hooks';
import { forwardRef } from 'preact/compat';
import { useComputed } from '@preact/signals';
import { Archive, ArchiveRestore, Plus, Inbox as InboxIcon } from 'lucide-preact';

import { Layout } from '@/components/layout';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { CardBadge } from '@/components/card-badge';
import { TaskDrawer } from '@/components/task-drawer';
import { archiveTask, unarchiveTask } from '@/hooks/use-tasks';
import { inboxTasks, inboxShowArchived, refreshInbox } from '@/hooks/use-inbox';
import { workspaces, refreshWorkspaces } from '@/hooks/use-workspaces';
import { inboxReasonLabel } from '@/lib/inbox-reason';
import type { InboxTask as Task } from '@/services/tasks-api';
import { useTitle } from '@/hooks/use-title';
import { CurationRow } from '@/pages/inbox/curation-row';
import { triggerTypeLabel } from '@/lib/task-runs';
import { formatFireTime } from '@/lib/cron-drafts';

// forwardRef required so Dialog.tsx can attach its click→showModal ref to the
// row element (preactjs/preact#3297 silently drops refs on plain functions).
const TaskRow = forwardRef<HTMLTableRowElement, { task: Task }>(function TaskRow({ task }, ref) {
  return (
    <tr
      ref={ref}
      data-testid="inbox-task-row"
      data-task-id={task.id}
      class="border-b border-border last:border-0 hover:bg-muted/30 transition-colors cursor-pointer"
    >
      <td class="px-4 py-3">
        <p class="font-medium text-sm flex items-center gap-2">
          {task.title}
          {task.archivedAt && <CardBadge variant="violet">Archived</CardBadge>}
        </p>
        {task.outcome && (
          <p class="text-xs text-muted-foreground mt-0.5 truncate max-w-sm">{task.outcome}</p>
        )}
      </td>
      <td class="px-4 py-3" data-testid="inbox-task-workspace">
        <span class="text-xs text-muted-foreground">
          {workspaces.value.find((w) => w.id === task.workspaceId)?.name ?? '—'}
        </span>
      </td>
      <td class="px-4 py-3" data-testid="inbox-task-reason">
        {inboxReasonLabel(task) ? (
          <span class="inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium bg-amber-500/15 text-amber-700 dark:text-amber-400">
            {inboxReasonLabel(task)}
          </span>
        ) : (
          <span class="text-xs text-muted-foreground">—</span>
        )}
      </td>
      <td class="px-4 py-3">
        {task.assignedTo ? (
          <span class="inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium bg-muted text-muted-foreground capitalize">
            {task.assignedTo}
          </span>
        ) : (
          <span class="text-xs text-muted-foreground">—</span>
        )}
      </td>
      <td class="px-4 py-3">
        <span class="text-xs text-muted-foreground" data-testid="inbox-task-trigger">
          {triggerTypeLabel(task.triggerType)}
        </span>
        {task.schedule?.nextFireAt && (
          <p class="text-[10px] text-muted-foreground">
            next: {formatFireTime(task.schedule.nextFireAt)}
          </p>
        )}
      </td>
      <td class="px-4 py-3">
        <span class="text-xs text-muted-foreground capitalize">{task.status}</span>
      </td>
      <td class="px-4 py-3">
        {task.dueAt ? (
          <span class="text-xs text-muted-foreground">
            {new Date(task.dueAt).toLocaleDateString()}
          </span>
        ) : (
          <span class="text-xs text-muted-foreground">—</span>
        )}
      </td>
      <td class="px-4 py-3">
        {task.board?.lane === 'done' && (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            title={task.archivedAt ? 'Unarchive' : 'Archive'}
            data-testid="inbox-task-archive-toggle"
            onClick={(e: MouseEvent) => {
              e.stopPropagation();
              void (task.archivedAt ? unarchiveTask(task.id) : archiveTask(task.id));
            }}
          >
            {task.archivedAt ? <ArchiveRestore class="size-3.5" /> : <Archive class="size-3.5" />}
          </Button>
        )}
      </td>
    </tr>
  );
});

const TABLE_HEADER = (
  <tr class="border-b border-border bg-muted/40">
    <th class="px-4 py-2.5 text-left text-xs font-medium text-muted-foreground">Task</th>
    <th class="px-4 py-2.5 text-left text-xs font-medium text-muted-foreground">Workspace</th>
    <th class="px-4 py-2.5 text-left text-xs font-medium text-muted-foreground">Reason</th>
    <th class="px-4 py-2.5 text-left text-xs font-medium text-muted-foreground">Assigned</th>
    <th class="px-4 py-2.5 text-left text-xs font-medium text-muted-foreground">Trigger</th>
    <th class="px-4 py-2.5 text-left text-xs font-medium text-muted-foreground">Status</th>
    <th class="px-4 py-2.5 text-left text-xs font-medium text-muted-foreground">Due</th>
    <th class="px-4 py-2.5 text-left text-xs font-medium text-muted-foreground">Actions</th>
  </tr>
);

function InboxTable({ taskList, onSaved }: { taskList: Task[]; onSaved: () => void }) {
  return (
    <div class="border border-border rounded-xl overflow-hidden">
      <table class="w-full">
        <thead>{TABLE_HEADER}</thead>
        <tbody>
          {taskList.map((task) => (
            <TaskDrawer
              key={task.id}
              task={task}
              defaultWorkspaceId={null}
              onSaved={onSaved}
              trigger={<TaskRow task={task} />}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

// path prop is consumed by preact-iso's Router for route matching
export function InboxView(_props: { path?: string }) {
  useTitle('Inbox');

  // Resets to off on every load of this view (D14), never remembered
  // across sessions.
  const showArchived = inboxShowArchived;

  useEffect(() => {
    showArchived.value = false;
    void refreshInbox();
    if (workspaces.value.length === 0) void refreshWorkspaces();
  }, []);

  const rows = inboxTasks;

  const dueSoon = useComputed(() =>
    rows.value
      .filter((t) => t.dueAt)
      .sort((a, b) => new Date(a.dueAt!).getTime() - new Date(b.dueAt!).getTime()),
  );

  const noDueDate = useComputed(() => rows.value.filter((t) => !t.dueAt));

  function onSaved() {
    void refreshInbox();
  }

  return (
    <Layout>
      <div class="flex flex-col h-full overflow-y-auto">
        <div class="px-6 pt-6 pb-4">
          <div class="flex items-start justify-between gap-4 mb-6">
            <div class="flex items-center gap-2">
              <InboxIcon class="size-5 text-muted-foreground" />
              <div>
                <h1 class="text-xl font-semibold">Inbox</h1>
                <p class="text-sm text-muted-foreground mt-0.5">
                  Everything waiting on you, plus tasks outside a workspace
                </p>
              </div>
            </div>
            <div class="flex items-center gap-3">
              <div class="flex items-center gap-2">
                <Switch
                  id="inbox-show-archived"
                  size="sm"
                  checked={showArchived.value}
                  onCheckedChange={(checked) => (showArchived.value = checked)}
                  data-testid="inbox-show-archived"
                />
                <Label htmlFor="inbox-show-archived" className="text-xs text-muted-foreground">
                  Show archived
                </Label>
              </div>
              <TaskDrawer
                task={null}
                defaultWorkspaceId={null}
                onSaved={onSaved}
                trigger={
                  <Button>
                    <Plus class="size-4" />
                    New task
                  </Button>
                }
              />
            </div>
          </div>

          <CurationRow />

          {rows.value.length === 0 && (
            <div
              data-testid="inbox-empty"
              class="flex flex-col items-center justify-center py-16 text-center"
            >
              <InboxIcon class="size-10 text-muted-foreground/40 mb-3" />
              <p class="text-sm text-muted-foreground">Nothing needs you right now</p>
              <p class="text-xs text-muted-foreground/70 mt-1">
                Work that needs you will appear here
              </p>
            </div>
          )}

          {dueSoon.value.length > 0 && (
            <div data-testid="inbox-due-soon" class="mb-6">
              <h2 class="text-sm font-semibold mb-3 text-muted-foreground uppercase tracking-wider text-xs">
                Due soon
              </h2>
              <InboxTable taskList={dueSoon.value} onSaved={onSaved} />
            </div>
          )}

          {noDueDate.value.length > 0 && (
            <div data-testid="inbox-no-due-date">
              <h2 class="text-xs font-semibold mb-3 text-muted-foreground uppercase tracking-wider">
                No due date
              </h2>
              <InboxTable taskList={noDueDate.value} onSaved={onSaved} />
            </div>
          )}
        </div>
      </div>
    </Layout>
  );
}
