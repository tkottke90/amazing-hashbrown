import type { Task } from '@/services/tasks-api';

// Why a row is in the Inbox, in the user's words — from the board's own
// reason, so the Inbox and the board never disagree. Empty for a row that is
// listed only because it has no workspace.
export function inboxReasonLabel(task: Pick<Task, 'board'>): string {
  switch (task.board?.reason?.kind) {
    case 'waiting_on_user':
      return 'Waiting on your answer';
    case 'failed':
      return 'Failed';
    case 'paused':
      return 'Paused';
    case 'dependency_failed':
      return 'Dependency failed';
    case 'schedule_paused':
      return 'Schedule paused';
    case 'awaiting_user_action':
      return 'Externally blocked';
    case 'assigned_to_user':
      return 'Assigned to you';
    default:
      return '';
  }
}
