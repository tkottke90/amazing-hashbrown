import { inboxReasonLabel } from '@/lib/inbox-reason';
import type { BoardReason } from '@/services/tasks-api';

const task = (reason?: BoardReason) => ({
  board: { lane: 'attention' as const, moves: [], reason },
});

describe('inboxReasonLabel', () => {
  it.each([
    [
      { kind: 'waiting_on_user', question: null, choices: [], allowFreeText: true },
      'Waiting on your answer',
    ],
    [{ kind: 'failed', summary: null, attempts: 1 }, 'Failed'],
    [{ kind: 'paused' }, 'Paused'],
    [{ kind: 'dependency_failed', dependency: null }, 'Dependency failed'],
    [{ kind: 'schedule_paused', failures: 3 }, 'Schedule paused'],
    [{ kind: 'awaiting_user_action' }, 'Externally blocked'],
    [{ kind: 'assigned_to_user' }, 'Assigned to you'],
  ] as [BoardReason, string][])('labels %j as "%s" [unit]', (reason, label) => {
    expect(inboxReasonLabel(task(reason))).toBe(label);
  });

  it('is empty for a row with no board reason, such as a running workspaceless task [unit]', () => {
    expect(inboxReasonLabel(task())).toBe('');
  });

  it('is empty for a task with no board projection at all [unit]', () => {
    expect(inboxReasonLabel({})).toBe('');
  });
});
