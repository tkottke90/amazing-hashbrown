import { describe, it } from 'mocha';
import { expect } from 'chai';
import type { Lane } from '../../services/board-rules.js';
import { isNeedsYou, selectInboxTasks } from './inbox.handlers.js';
import type { BoardTaskResponse } from './tasks-board.handlers.js';

enum TestTypes {
  UNIT = '[unit]',
}

const DAY = 24 * 60 * 60 * 1000;

let n = 0;
function task(
  lane: Lane,
  over: Partial<
    Pick<BoardTaskResponse, 'workspaceId' | 'assignedTo' | 'archivedAt' | 'updatedAt'>
  > = {},
): BoardTaskResponse {
  n += 1;
  return {
    id: `t${n}`,
    workspaceId: null,
    assignedTo: 'agent',
    archivedAt: null,
    updatedAt: new Date().toISOString(),
    board: { lane, moves: [] },
    ...over,
  } as unknown as BoardTaskResponse;
}

const opts = { doneRetentionDays: 5, showArchived: false };
const ids = (tasks: { id: string }[]) => tasks.map((t) => t.id);

describe('routes/v1/inbox.handlers', () => {
  describe('isNeedsYou', () => {
    it(`is true for an Attention-lane task ${TestTypes.UNIT}`, () => {
      expect(isNeedsYou(task('attention'))).to.equal(true);
    });

    it(`is true for a user-assigned task in Backlog ${TestTypes.UNIT}`, () => {
      expect(isNeedsYou(task('backlog', { assignedTo: 'user' }))).to.equal(true);
    });

    it(`is false for a running agent task ${TestTypes.UNIT}`, () => {
      expect(isNeedsYou(task('queue'))).to.equal(false);
    });

    it(`is false for a Done task even when assigned to the user, so the badge can reach zero ${TestTypes.UNIT}`, () => {
      expect(isNeedsYou(task('done', { assignedTo: 'user' }))).to.equal(false);
    });

    it(`is false for a Scheduled-lane task such as one awaiting its sub-agents ${TestTypes.UNIT}`, () => {
      expect(isNeedsYou(task('scheduled'))).to.equal(false);
    });
  });

  describe('selectInboxTasks', () => {
    it(`lists a workspace task that is in Attention ${TestTypes.UNIT}`, () => {
      const t = task('attention', { workspaceId: 'w1' });
      expect(ids(selectInboxTasks([t], opts))).to.deep.equal([t.id]);
    });

    it(`lists a workspace task assigned to the user ${TestTypes.UNIT}`, () => {
      const t = task('backlog', { workspaceId: 'w1', assignedTo: 'user' });
      expect(ids(selectInboxTasks([t], opts))).to.deep.equal([t.id]);
    });

    it(`omits workspace tasks that do not need the user (queue, scheduled, backlog for the agent) ${TestTypes.UNIT}`, () => {
      const tasks = (['queue', 'scheduled', 'backlog'] as Lane[]).map((l) =>
        task(l, { workspaceId: 'w1' }),
      );
      expect(selectInboxTasks(tasks, opts)).to.deep.equal([]);
    });

    it(`omits a Done workspace task even with showArchived on ${TestTypes.UNIT}`, () => {
      const t = task('done', { workspaceId: 'w1', assignedTo: 'user', archivedAt: 'x' });
      expect(selectInboxTasks([t], { ...opts, showArchived: true })).to.deep.equal([]);
    });

    it(`keeps a workspaceless task in every lane ${TestTypes.UNIT}`, () => {
      const lanes: Lane[] = ['backlog', 'scheduled', 'queue', 'attention', 'done'];
      const tasks = lanes.map((l) => task(l));
      expect(ids(selectInboxTasks(tasks, opts))).to.deep.equal(ids(tasks));
    });

    it(`hides an archived workspaceless Done task until showArchived ${TestTypes.UNIT}`, () => {
      const t = task('done', { archivedAt: new Date().toISOString() });
      expect(selectInboxTasks([t], opts)).to.deep.equal([]);
      expect(ids(selectInboxTasks([t], { ...opts, showArchived: true }))).to.deep.equal([t.id]);
    });

    it(`hides an aged-out workspaceless Done task until showArchived ${TestTypes.UNIT}`, () => {
      const t = task('done', { updatedAt: new Date(Date.now() - 6 * DAY).toISOString() });
      expect(selectInboxTasks([t], opts)).to.deep.equal([]);
      expect(ids(selectInboxTasks([t], { ...opts, showArchived: true }))).to.deep.equal([t.id]);
    });

    it(`lists a Done user-assigned workspaceless task but does not count it ${TestTypes.UNIT}`, () => {
      const [row] = selectInboxTasks([task('done', { assignedTo: 'user' })], opts);
      expect(row?.needsYou).to.equal(false);
    });

    it(`lists a failed workspaceless task once, flagged as needing the user ${TestTypes.UNIT}`, () => {
      const t = task('attention');
      const rows = selectInboxTasks([t], opts);
      expect(rows).to.have.length(1);
      expect(rows[0]?.needsYou).to.equal(true);
    });

    it(`leaves a running workspaceless agent task listed but not counted ${TestTypes.UNIT}`, () => {
      const [row] = selectInboxTasks([task('queue')], opts);
      expect(row?.needsYou).to.equal(false);
    });
  });
});
