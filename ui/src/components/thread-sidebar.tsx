import { useEffect, useRef } from 'preact/hooks';
import { useSignal } from '@preact/signals';
import {
  Plus,
  MoreHorizontal,
  Pencil,
  Sparkles,
  Copy,
  Archive,
  Trash2,
  Loader2,
  BookOpen,
  Cog,
  Inbox,
  Folder,
  Circle,
  MessagesSquare,
  LayoutDashboard,
  Activity,
  FlaskConical,
} from 'lucide-preact';
import { useLocation } from 'preact-iso';

import { cn } from '@/lib/utils';
import { runPath } from '@/lib/task-runs';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { AfterAgentIndicator } from '@/components/after-agent-indicator';
import { ThreadReportButton } from '@/components/thread-report-button';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from '@/components/ui/dropdown-menu';
import {
  threads,
  activeThreadId,
  refreshThreadList,
  newThread,
  renameThread,
  archiveThread,
  deleteThread,
  regenerateTitle,
  showErrorMessages,
  setShowErrorMessages,
  type ThreadSummary,
} from '@/hooks/use-thread';
import { queueState, refreshQueue } from '@/hooks/use-tasks';
import { fetchTasks } from '@/services/tasks-api';
import { confirmNavigateAway } from '@/hooks/use-settings-guard';
import { useActiveEvaluation } from '@/hooks/use-active-evaluation';
import { useIsMobileViewport } from '@/hooks/use-is-mobile-viewport';
import { formatRelativeTime } from '@/lib/format-relative-time';

interface ThreadRowProps {
  thread: ThreadSummary;
  isActive: boolean;
}

function ThreadRow({ thread, isActive }: ThreadRowProps) {
  const { route } = useLocation();
  const isEditing = useSignal(false);
  const isConfirmingDelete = useSignal(false);
  const isRegenerating = useSignal(false);
  const editValue = useSignal(thread.title);

  const sourceThread = thread.forkedFromThreadId
    ? threads.value.find((t) => t.id === thread.forkedFromThreadId)
    : undefined;

  async function commitRename() {
    const title = editValue.value.trim();
    isEditing.value = false;
    if (!title || title === thread.title) return;
    await renameThread(thread.id, title);
  }

  async function handleRegenerateTitle() {
    isRegenerating.value = true;
    try {
      await regenerateTitle(thread.id);
    } finally {
      isRegenerating.value = false;
    }
  }

  function handleCopyThreadId() {
    navigator.clipboard.writeText(thread.id).catch(() => {});
  }

  if (isEditing.value) {
    return (
      <div className="flex items-center gap-1 px-2 py-1">
        <Input
          autoFocus
          value={editValue.value}
          onInput={(e) => {
            editValue.value = (e.target as HTMLInputElement).value;
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commitRename();
            if (e.key === 'Escape') {
              editValue.value = thread.title;
              isEditing.value = false;
            }
          }}
          onBlur={commitRename}
          className="h-7 text-sm"
        />
      </div>
    );
  }

  if (isConfirmingDelete.value) {
    return (
      <div className="flex items-center gap-1 rounded-md px-3 py-2 text-sm">
        <span className="flex-1 truncate text-muted-foreground">Delete this thread?</span>
        <Button
          size="xs"
          variant="destructive"
          onClick={() => deleteThread(thread.id)}
          aria-label="Confirm delete"
        >
          Delete
        </Button>
        <Button
          size="xs"
          variant="ghost"
          onClick={() => {
            isConfirmingDelete.value = false;
          }}
          aria-label="Cancel delete"
        >
          Cancel
        </Button>
      </div>
    );
  }

  return (
    <div
      data-slot="thread-row"
      data-active={isActive || undefined}
      className={cn(
        'group/thread-row flex items-center gap-1 rounded-md px-1 py-1 text-sm hover:bg-sidebar-accent',
        isActive && 'bg-sidebar-accent font-medium',
      )}
    >
      <button
        type="button"
        onClick={() => {
          if (!confirmNavigateAway()) return;
          route(`/chat/${thread.id}`);
        }}
        className="flex min-w-0 flex-1 flex-col items-start gap-0.5 rounded-md px-2 py-1 text-left"
      >
        <span className="w-full truncate">{thread.title}</span>
        <span className="text-xs text-muted-foreground">
          {sourceThread
            ? `Forked from ${sourceThread.title}`
            : formatRelativeTime(thread.updatedAt)}
        </span>
      </button>

      {isRegenerating.value ? (
        <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" />
      ) : thread.activeTurn ? (
        <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" />
      ) : thread.afterAgentState.status !== 'idle' ? (
        <AfterAgentIndicator state={thread.afterAgentState} className="shrink-0 px-1" />
      ) : (
        <DropdownMenu>
          <DropdownMenuTrigger
            aria-label={`Options for ${thread.title}`}
            className="shrink-0 rounded p-1 opacity-0 hover:bg-muted group-hover/thread-row:opacity-100 data-[state=open]:opacity-100"
          >
            <MoreHorizontal className="size-4" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuItem
              onSelect={() => {
                editValue.value = thread.title;
                isEditing.value = true;
              }}
            >
              <Pencil className="size-4" />
              Rename
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={handleRegenerateTitle}>
              <Sparkles className="size-4" />
              Regenerate title
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={handleCopyThreadId}>
              <Copy className="size-4" />
              Copy thread ID
            </DropdownMenuItem>
            <ThreadReportButton threadId={thread.id} variant="menu-item" />
            {/* No confirm step, unlike Delete below — Archive is reversible
                (Unarchive on the Threads page), so it stays a plain
                one-click action. */}
            <DropdownMenuItem onSelect={() => void archiveThread(thread.id)}>
              <Archive className="size-4" />
              Archive
            </DropdownMenuItem>
            <DropdownMenuItem
              variant="destructive"
              onSelect={() => {
                isConfirmingDelete.value = true;
              }}
            >
              <Trash2 className="size-4" />
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}

function QueueWidget() {
  const { running, queue } = queueState.value;
  const pending = queue.filter((e) => e.status === 'pending').length;
  const currentTask = running[0]?.task ?? queue[0]?.task ?? null;
  // The running run's own thread, once it has started — opens its live,
  // read-only transcript.
  const currentRunThread = running[0]?.threadId ?? null;
  const { route } = useLocation();

  if (!currentTask && pending === 0) return null;

  return (
    <div
      data-testid="queue-widget"
      class="border border-border rounded-[10px] p-[10px_12px] bg-card mb-1"
    >
      <div class="flex items-center gap-1.5 mb-1">
        <Circle class="size-[7px] fill-current text-primary" />
        <span class="text-[10px] font-semibold tracking-wider uppercase text-muted-foreground">
          Queue
        </span>
      </div>
      {currentRunThread ? (
        <button
          type="button"
          data-testid="queue-current-task"
          title="Open this run"
          class="block w-full text-left text-[12px] font-medium truncate hover:underline"
          onClick={() => route(runPath(currentRunThread))}
        >
          {currentTask?.title ?? '—'}
        </button>
      ) : (
        <div data-testid="queue-current-task" class="text-[12px] font-medium truncate">
          {currentTask?.title ?? '—'}
        </div>
      )}
      <div data-testid="queue-status" class="text-[11px] text-muted-foreground mt-0.5">
        {running.length > 1
          ? `${running.length} running · ${pending} pending`
          : `running · ${pending} pending`}
      </div>
    </div>
  );
}

export function clampThreads(threads: ThreadSummary[], maxCount: number) {
  if (maxCount <= 0) return threads;

  return threads.slice(0, maxCount);
}

function guardAnchorClick(e: MouseEvent) {
  if (!confirmNavigateAway()) {
    e.preventDefault();
    e.stopPropagation();
  }
}

export function ThreadSidebar() {
  const { url, route } = useLocation();
  const inboxCount = useSignal(0);
  const isMobile = useIsMobileViewport();
  const activeEvaluation = useActiveEvaluation();

  const mobileThreadCount = useSignal(4);
  const threadContainer = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!threadContainer.current) return;

    const { height } = threadContainer.current.getBoundingClientRect();

    mobileThreadCount.value = Math.floor((height - 54) / 54);
  }, [threadContainer]);

  useEffect(() => {
    refreshThreadList();
    // Initial load only — the standing live-events connection
    // (use-live-events.ts, opened once in app.tsx) pushes task_queue_update
    // events from here on, replacing what used to be a 10s poll.
    void refreshQueue();
    void Promise.all([
      fetchTasks({ workspace_id: null, status: 'pending' }),
      fetchTasks({ workspace_id: null, status: 'ready' }),
    ])
      .then(([pending, ready]) => {
        inboxCount.value = pending.length + ready.length;
      })
      .catch(() => {});
  }, []);

  return (
    <nav className="flex h-full min-h-full flex-col gap-2 p-3">
      <Button
        variant="outline"
        className="justify-start gap-2"
        onClick={() => {
          if (!confirmNavigateAway()) return;
          const id = newThread();
          route(`/chat/${id}`);
        }}
        aria-label="New conversation"
      >
        <Plus className="size-4" />
        New conversation
      </Button>

      <div className="flex flex-1 flex-col gap-0.5" ref={threadContainer}>
        {clampThreads(threads.value, isMobile ? mobileThreadCount.value : -1).map((thread) => (
          <ThreadRow
            key={thread.id}
            thread={thread}
            isActive={thread.id === activeThreadId.value}
          />
        ))}
      </div>

      <a
        href="/"
        aria-label="Dashboard"
        onClick={guardAnchorClick}
        className={cn(
          'flex items-center gap-2 rounded-md px-3 py-2 text-sm transition-colors',
          url === '/'
            ? 'bg-sidebar-accent font-medium text-foreground'
            : 'text-muted-foreground hover:bg-sidebar-accent hover:text-foreground',
        )}
      >
        <LayoutDashboard className="size-4 shrink-0" />
        Dashboard
      </a>
      <a
        href="/inbox"
        aria-label="Inbox"
        onClick={guardAnchorClick}
        className={cn(
          'flex items-center gap-2 rounded-md px-3 py-2 text-sm transition-colors',
          url === '/inbox'
            ? 'bg-sidebar-accent font-medium text-foreground'
            : 'text-muted-foreground hover:bg-sidebar-accent hover:text-foreground',
        )}
      >
        <Inbox className="size-4 shrink-0" />
        <span class="flex-1">Inbox</span>
        {inboxCount.value > 0 && (
          <span class="rounded-full bg-primary px-1.5 py-0.5 text-[10px] font-semibold text-primary-foreground">
            {inboxCount.value}
          </span>
        )}
      </a>
      <a
        href="/workspaces"
        aria-label="Workspaces"
        onClick={guardAnchorClick}
        className={cn(
          'flex items-center gap-2 rounded-md px-3 py-2 text-sm transition-colors',
          url.startsWith('/workspaces')
            ? 'bg-sidebar-accent font-medium text-foreground'
            : 'text-muted-foreground hover:bg-sidebar-accent hover:text-foreground',
        )}
      >
        <Folder className="size-4 shrink-0" />
        Workspaces
      </a>
      <a
        href="/monitoring"
        aria-label="Monitoring"
        onClick={guardAnchorClick}
        className={cn(
          'flex items-center gap-2 rounded-md px-3 py-2 text-sm transition-colors',
          url === '/monitoring'
            ? 'bg-sidebar-accent font-medium text-foreground'
            : 'text-muted-foreground hover:bg-sidebar-accent hover:text-foreground',
        )}
      >
        <Activity className="size-4 shrink-0" />
        Monitoring
      </a>
      <a
        href="/evaluations"
        aria-label="Evaluations"
        onClick={guardAnchorClick}
        className={cn(
          'flex items-center gap-2 rounded-md px-3 py-2 text-sm transition-colors',
          url.startsWith('/evaluations')
            ? 'bg-sidebar-accent font-medium text-foreground'
            : 'text-muted-foreground hover:bg-sidebar-accent hover:text-foreground',
        )}
      >
        <FlaskConical className="size-4 shrink-0" />
        Evaluations
        {activeEvaluation.value && (
          <span
            role="status"
            aria-label="An evaluation is running"
            className="ml-auto size-2 animate-pulse rounded-full bg-green-500"
          />
        )}
      </a>
      <a
        href="/threads"
        aria-label="Threads"
        onClick={guardAnchorClick}
        className={cn(
          'flex items-center gap-2 rounded-md px-3 py-2 text-sm transition-colors',
          url.startsWith('/threads')
            ? 'bg-sidebar-accent font-medium text-foreground'
            : 'text-muted-foreground hover:bg-sidebar-accent hover:text-foreground',
        )}
      >
        <MessagesSquare className="size-4 shrink-0" />
        Threads
      </a>
      <a
        href="/wiki"
        aria-label="Wiki"
        onClick={guardAnchorClick}
        className={cn(
          'flex items-center gap-2 rounded-md px-3 py-2 text-sm transition-colors',
          url === '/wiki'
            ? 'bg-sidebar-accent font-medium text-foreground'
            : 'text-muted-foreground hover:bg-sidebar-accent hover:text-foreground',
        )}
      >
        <BookOpen className="size-4 shrink-0" />
        Wiki
      </a>
      <a
        href="/settings"
        aria-label="Settings"
        onClick={guardAnchorClick}
        className={cn(
          'flex items-center gap-2 rounded-md px-3 py-2 text-sm transition-colors',
          url === '/settings'
            ? 'bg-sidebar-accent font-medium text-foreground'
            : 'text-muted-foreground hover:bg-sidebar-accent hover:text-foreground',
        )}
      >
        <Cog className="size-4 shrink-0" />
        Settings
      </a>

      <div class="border-t border-border pt-2 mt-1">
        <QueueWidget />
        <label className="flex items-center justify-between gap-2 px-2 pt-2 text-xs text-muted-foreground">
          <span>Expand failed attempts</span>
          <Switch
            size="sm"
            checked={showErrorMessages.value}
            onCheckedChange={(checked) => setShowErrorMessages(checked === true)}
          />
        </label>
      </div>
    </nav>
  );
}
