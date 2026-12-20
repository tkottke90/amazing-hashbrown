import { expect } from 'chai';
import { runTrials, splitScenarioId, type RunEvent } from './run-loop.js';
import type { AdaptedScenario } from './adapter.js';
import { TestTypes } from '../test-support/tags.js';

const scenario = (id: string): AdaptedScenario => ({
  id,
  name: 'n',
  purpose: 'p',
  type: 'tool-call',
  input: 'hi',
  tool: 't',
  minScore: 1,
});

describe('splitScenarioId', () => {
  it(`reads the eval id and trial number from an adapted id ${TestTypes.UNIT}`, () => {
    expect(splitScenarioId('my-eval#3')).to.deep.equal({ evalId: 'my-eval', trial: 3 });
  });
});

describe('runTrials', () => {
  const ids = ['a#1', 'a#2', 'b#1'];

  it(`runs every scenario in order and returns one result per trial ${TestTypes.UNIT}`, async () => {
    const seen: string[] = [];
    const out = await runTrials({
      runId: 'r',
      scenarios: ids.map(scenario),
      execute: async (s) => {
        seen.push(s.id);
        return { passed: true };
      },
    });
    expect(seen).to.deep.equal(ids);
    expect(out.cancelled).to.equal(false);
    expect(out.trials.map((t) => [t.evalId, t.trial, t.passed])).to.deep.equal([
      ['a', 1, true],
      ['a', 2, true],
      ['b', 1, true],
    ]);
  });

  it(`announces the total up front and counts progress after each trial ${TestTypes.UNIT}`, async () => {
    const events: RunEvent[] = [];
    await runTrials({
      runId: 'r',
      scenarios: ids.map(scenario),
      execute: async (s) => ({ passed: s.id !== 'a#2' }),
      onEvent: (e) => events.push(e),
    });
    expect(events[0]).to.deep.equal({ type: 'start', runId: 'r', total: 3, evals: 2 });
    expect(
      events.slice(1).map((e) => e.type === 'progress' && [e.done, e.evalId, e.trial, e.passed]),
    ).to.deep.equal([
      [1, 'a', 1, true],
      [2, 'a', 2, false],
      [3, 'b', 1, true],
    ]);
  });

  it(`records a thrown error as a failed model-error trial and carries on ${TestTypes.UNIT}`, async () => {
    const out = await runTrials({
      runId: 'r',
      scenarios: ids.map(scenario),
      execute: async (s) => {
        if (s.id === 'a#2') throw new Error('connection reset');
        return { passed: true };
      },
    });
    expect(out.trials).to.have.length(3);
    expect(out.trials[1]).to.deep.include({
      passed: false,
      failureCategory: 'model-error',
      transcript: 'connection reset',
    });
  });

  it(`stops between trials when aborted and reports the run as cancelled ${TestTypes.UNIT}`, async () => {
    const controller = new AbortController();
    const out = await runTrials({
      runId: 'r',
      scenarios: ids.map(scenario),
      signal: controller.signal,
      execute: async () => {
        controller.abort();
        return { passed: true };
      },
    });
    expect(out.cancelled).to.equal(true);
    expect(out.trials).to.have.length(1);
  });

  it(`does not run anything when already aborted ${TestTypes.UNIT}`, async () => {
    const controller = new AbortController();
    controller.abort();
    let calls = 0;
    const out = await runTrials({
      runId: 'r',
      scenarios: ids.map(scenario),
      signal: controller.signal,
      execute: async () => {
        calls += 1;
        return { passed: true };
      },
    });
    expect(calls).to.equal(0);
    expect(out.cancelled).to.equal(true);
  });

  it(`keeps the failure category and transcript the executor reports ${TestTypes.UNIT}`, async () => {
    const out = await runTrials({
      runId: 'r',
      scenarios: [scenario('a#1')],
      execute: async () => ({
        passed: false,
        failureCategory: 'prose_question',
        transcript: 'Which wiki?',
      }),
    });
    expect(out.trials[0]).to.deep.include({
      failureCategory: 'prose_question',
      transcript: 'Which wiki?',
    });
  });
});
