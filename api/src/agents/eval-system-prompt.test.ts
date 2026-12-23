import { describe, it, afterEach } from 'mocha';
import { expect } from 'chai';
import { mock } from 'node:test';
import { buildEvalSystemPrompt, EVAL_DEFAULT_NOW } from '../../../bin/eval-setup.js';
import type { Suite } from '../../../lib/evaluations/src/schemas.js';

const suite = (overrides: Partial<Suite['suite']> = {}) =>
  ({
    suite: { id: 's', name: 'S', purpose: 'p', appliesHarnessSystemPrompt: true, ...overrides },
    scenarios: [],
  }) as Suite;

describe('bin/eval-setup buildEvalSystemPrompt() — clock', () => {
  afterEach(() => mock.timers.reset());

  it('builds the same prompt at different wall-clock times, so seeded runs compare [unit]', () => {
    mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-01-01T08:00:00Z') });
    const first = buildEvalSystemPrompt(suite({ simulatedWorkspace: workspace }));
    mock.timers.setTime(Date.parse('2027-03-15T23:59:00Z'));
    const second = buildEvalSystemPrompt(suite({ simulatedWorkspace: workspace }));
    expect(second).to.equal(first);
    expect(first).to.include(EVAL_DEFAULT_NOW.slice(0, 10));
  });

  it("uses the suite's simulatedNow when it pins one [unit]", () => {
    const prompt = buildEvalSystemPrompt(suite({ simulatedNow: '2026-06-15T12:00:00.000Z' }));
    expect(prompt).to.include('Current date and time: 2026-06-15');
  });
});

const workspace = { name: 'Garage', location: '/tmp/garage' };
