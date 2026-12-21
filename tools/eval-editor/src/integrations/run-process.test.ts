import { EventEmitter } from 'node:events';
import { expect } from 'chai';
import { TestTypes } from '../test-support/tags.js';
import {
  createRunManager,
  parseProtocolLine,
  type RunChild,
  type RunEvent,
  type SpawnSpec,
} from './run-process.js';

class FakeChild extends EventEmitter {
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  killed: string[] = [];
  kill(signal?: NodeJS.Signals) {
    this.killed.push(signal ?? 'SIGTERM');
    return true;
  }
  say(message: unknown) {
    this.stdout.emit('data', `${JSON.stringify(message)}\n`);
  }
}

function setup() {
  const children: FakeChild[] = [];
  const specs: SpawnSpec[] = [];
  let n = 0;
  const manager = createRunManager({
    spawn: (spec) => {
      specs.push(spec);
      const child = new FakeChild();
      children.push(child);
      return child as unknown as RunChild;
    },
    now: () => new Date('2026-12-20T10:00:00Z'),
    newId: () => `run-${++n}`,
  });
  const begin = (provider = 'p') => {
    const runId = manager.newRunId();
    const result = manager.start({ runId, provider, spec: { command: 'x', args: [runId] } });
    return { runId, result, child: children[children.length - 1] as FakeChild };
  };
  return { manager, children, specs, begin };
}

describe('parseProtocolLine', () => {
  it(`parses a progress line ${TestTypes.UNIT}`, () => {
    const line = JSON.stringify({
      type: 'progress',
      done: 1,
      total: 4,
      evalId: 'a',
      trial: 1,
      passed: true,
    });
    expect(parseProtocolLine(line)).to.deep.include({ type: 'progress', done: 1 });
  });

  it(`ignores garbled, unknown and blank lines instead of throwing ${TestTypes.UNIT}`, () => {
    for (const line of ['', '  ', 'not json', '{"type":"nope"}', '{"type":"progress"}', '[]']) {
      expect(parseProtocolLine(line), line).to.equal(null);
    }
  });
});

describe('createRunManager', () => {
  it(`tracks a run from start through progress to finish ${TestTypes.ORCHESTRATION}`, () => {
    const { manager, begin } = setup();
    const { runId, child } = begin();
    child.say({ type: 'start', runId, total: 2, evals: 1 });
    child.say({ type: 'progress', done: 1, total: 2, evalId: 'a', trial: 1, passed: true });
    expect(manager.get(runId)).to.deep.include({ status: 'running', total: 2, done: 1 });
    child.say({ type: 'finish', runId, status: 'complete' });
    child.emit('exit', 0, null);
    expect(manager.get(runId)?.status).to.equal('complete');
    expect(manager.active()).to.equal(null);
  });

  it(`reassembles a line split across chunks ${TestTypes.UNIT}`, () => {
    const { manager, begin } = setup();
    const { runId, child } = begin();
    const line = JSON.stringify({ type: 'start', runId, total: 5, evals: 2 });
    child.stdout.emit('data', line.slice(0, 10));
    child.stdout.emit('data', `${line.slice(10)}\n`);
    expect(manager.get(runId)?.total).to.equal(5);
  });

  it(`skips a garbled line and keeps reading ${TestTypes.UNIT}`, () => {
    const { manager, begin } = setup();
    const { runId, child } = begin();
    child.stdout.emit('data', 'warming up...\n');
    child.say({ type: 'start', runId, total: 3, evals: 1 });
    expect(manager.get(runId)?.total).to.equal(3);
  });

  it(`refuses a second run while one is active ${TestTypes.UNIT}`, () => {
    const { manager, begin } = setup();
    const first = begin();
    const second = manager.start({
      runId: 'other',
      provider: 'p',
      spec: { command: 'x', args: [] },
    });
    expect(second.ok).to.equal(false);
    if (!second.ok) expect(second.active.runId).to.equal(first.runId);
  });

  it(`records the model a run was started with ${TestTypes.UNIT}`, () => {
    const { manager } = setup();
    const result = manager.start({
      runId: 'm',
      provider: 'p',
      model: 'small',
      spec: { command: 'x', args: [] },
    });
    expect(result.ok && result.run.model).to.equal('small');
  });

  it(`allows a new run once the last one ended ${TestTypes.UNIT}`, () => {
    const { manager, begin } = setup();
    const first = begin();
    first.child.emit('exit', 1, null);
    expect(
      manager.start({ runId: 'next', provider: 'p', spec: { command: 'x', args: [] } }).ok,
    ).to.equal(true);
  });

  it(`marks a run failed with the stderr tail when the child exits without finishing ${TestTypes.UNIT}`, () => {
    const { manager, begin } = setup();
    const { runId, child } = begin();
    child.stderr.emit('data', 'Error: provider "x" is not configured\n');
    child.emit('exit', 1, null);
    const run = manager.get(runId);
    expect(run?.status).to.equal('failed');
    expect(run?.message).to.contain('provider "x" is not configured');
  });

  it(`prefers the child's own error message to stderr ${TestTypes.UNIT}`, () => {
    const { manager, begin } = setup();
    const { runId, child } = begin();
    child.stderr.emit('data', 'noise');
    child.say({ type: 'error', message: 'No evals to run' });
    child.emit('exit', 1, null);
    expect(manager.get(runId)?.message).to.equal('No evals to run');
  });

  it(`keeps only the end of a very long stderr ${TestTypes.UNIT}`, () => {
    const { manager, begin } = setup();
    const { runId, child } = begin();
    child.stderr.emit('data', `${'x'.repeat(10_000)}THE END`);
    child.emit('exit', 1, null);
    const message = manager.get(runId)?.message ?? '';
    expect(message.length).to.be.lessThan(2100);
    expect(message.endsWith('THE END')).to.equal(true);
  });

  it(`signals the child to stop and records the run as cancelled ${TestTypes.ORCHESTRATION}`, () => {
    const { manager, begin } = setup();
    const { runId, child } = begin();
    expect(manager.cancel(runId)).to.equal(true);
    expect(child.killed).to.deep.equal(['SIGTERM']);
    child.emit('exit', null, 'SIGTERM');
    expect(manager.get(runId)?.status).to.equal('cancelled');
  });

  it(`keeps the child's reported status when it finishes after a cancel ${TestTypes.UNIT}`, () => {
    const { manager, begin } = setup();
    const { runId, child } = begin();
    manager.cancel(runId);
    child.say({ type: 'finish', runId, status: 'cancelled' });
    child.emit('exit', 0, null);
    expect(manager.get(runId)?.status).to.equal('cancelled');
  });

  it(`cannot cancel a run that is not running ${TestTypes.UNIT}`, () => {
    const { manager, begin } = setup();
    const { runId, child } = begin();
    child.emit('exit', 0, null);
    expect(manager.cancel(runId)).to.equal(false);
    expect(manager.cancel('nope')).to.equal(false);
  });

  it(`fails the run when the process cannot be spawned ${TestTypes.UNIT}`, () => {
    const manager = createRunManager({
      spawn: () => {
        throw new Error('spawn ENOENT');
      },
      now: () => new Date(),
      newId: () => 'r',
    });
    const result = manager.start({ runId: 'r', provider: 'p', spec: { command: 'x', args: [] } });
    expect(result.ok && result.run.status).to.equal('failed');
    expect(manager.active()).to.equal(null);
  });

  it(`replays earlier events to a late subscriber, then streams new ones ${TestTypes.UNIT}`, () => {
    const { manager, begin } = setup();
    const { runId, child } = begin();
    child.say({ type: 'start', runId, total: 2, evals: 1 });
    const seen: RunEvent[] = [];
    manager.subscribe(runId, (e) => seen.push(e));
    child.say({ type: 'progress', done: 1, total: 2, evalId: 'a', trial: 1, passed: false });
    child.emit('exit', 1, null);
    expect(seen.map((e) => e.type)).to.deep.equal(['start', 'progress', 'end']);
  });

  it(`stops delivering events after unsubscribe ${TestTypes.UNIT}`, () => {
    const { manager, begin } = setup();
    const { runId, child } = begin();
    const seen: RunEvent[] = [];
    const off = manager.subscribe(runId, (e) => seen.push(e));
    off?.();
    child.say({ type: 'start', runId, total: 1, evals: 1 });
    expect(seen).to.deep.equal([]);
  });

  it(`returns null when subscribing to an unknown run ${TestTypes.UNIT}`, () => {
    expect(setup().manager.subscribe('nope', () => undefined)).to.equal(null);
  });

  it(`signals every running child on killAll ${TestTypes.UNIT}`, () => {
    const { manager, begin } = setup();
    const { child } = begin();
    manager.killAll();
    expect(child.killed).to.deep.equal(['SIGTERM']);
  });
});
