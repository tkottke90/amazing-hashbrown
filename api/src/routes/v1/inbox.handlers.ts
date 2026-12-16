// The Inbox's one rule: which tasks it lists and which of them are
// Needs-You Items. See GLOSSARY.md § Inbox and
// docs/superpowers/specs/2026-12-16-inbox-needs-you-design.md. The sidebar
// badge and the page both read `needsYou` from here — never a second copy of
// the predicate.

import type { ThreadStore } from '../../services/thread-store.js';
import type { WorkspaceStore } from '../../services/workspace-store.js';
import { filterHiddenDone, withBoards, type BoardTaskResponse } from './tasks-board.handlers.js';

export type InboxTask = BoardTaskResponse & { needsYou: boolean };

// Assigned to the user or in the Attention lane, and not Done.
export function isNeedsYou(task: BoardTaskResponse): boolean {
  if (task.board.lane === 'done') return false;
  return task.assignedTo === 'user' || task.board.lane === 'attention';
}

export interface InboxOptions {
  doneRetentionDays: number;
  // Reveals Archived and Aged-Out Done tasks — workspaceless only; a Done
  // workspace task is never an Inbox row.
  showArchived: boolean;
}

export function selectInboxTasks(tasks: BoardTaskResponse[], opts: InboxOptions): InboxTask[] {
  const workspaceless = tasks.filter((t) => !t.workspaceId);
  const visibleWorkspaceless = opts.showArchived
    ? workspaceless
    : filterHiddenDone(workspaceless, opts.doneRetentionDays);
  const visibleIds = new Set(visibleWorkspaceless.map((t) => t.id));

  return tasks
    .filter((t) => (t.workspaceId ? isNeedsYou(t) : visibleIds.has(t.id)))
    .map((t) => ({ ...t, needsYou: isNeedsYou(t) }));
}

export function listInboxHandler(
  store: WorkspaceStore,
  threadStore: ThreadStore | null,
  opts: InboxOptions,
): InboxTask[] {
  return selectInboxTasks(withBoards(store, threadStore, store.listTasks()), opts);
}
