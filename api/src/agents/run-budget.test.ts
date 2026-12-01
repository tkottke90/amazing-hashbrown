import { describe, it } from 'mocha';
import { expect } from 'chai';
import { resolveRunBudget, BACKSTOP_SUPERSTEPS_PER_CALL } from './run-budget.js';
import { AUTO_CONTINUE_CAP } from './recursion-guard.middleware.js';

const defaults = { recursionLimit: 100, recursionWarnThreshold: 0.75, subAgentRecursionLimit: 25 };

describe('agents/run-budget', () => {
  describe('resolveRunBudget', () => {
    it(`uses the configured recursionLimit as the standard Run Budget in LLM calls ${'[unit]'}`, () => {
      expect(resolveRunBudget('standard', { ...defaults, recursionLimit: 60 }).llmCalls).to.equal(
        60,
      );
    });

    it(`uses subAgentRecursionLimit for sub-agents ${'[unit]'}`, () => {
      expect(resolveRunBudget('subAgent', defaults).llmCalls).to.equal(25);
    });

    it(`falls back to 100 and 25 when nothing is configured ${'[unit]'}`, () => {
      expect(resolveRunBudget('standard', undefined).llmCalls).to.equal(100);
      expect(resolveRunBudget('subAgent', undefined).llmCalls).to.equal(25);
    });

    it(`passes the configured warn threshold through, defaulting to 0.75 ${'[unit]'}`, () => {
      expect(
        resolveRunBudget('standard', { ...defaults, recursionWarnThreshold: 0.5 }).warnThreshold,
      ).to.equal(0.5);
      expect(resolveRunBudget('standard', undefined).warnThreshold).to.equal(0.75);
    });

    it(`sizes the Backstop to cover the longest unattended stretch, so it can never fire before the third Check-In ${'[unit]'}`, () => {
      const budget = resolveRunBudget('standard', defaults);
      const checkInInterval = Math.floor(100 * 0.75);
      const longestUnattendedCalls = checkInInterval * (AUTO_CONTINUE_CAP + 1);
      expect(budget.backstop).to.be.at.least(longestUnattendedCalls * BACKSTOP_SUPERSTEPS_PER_CALL);
    });

    it(`keeps the Backstop above the budget even for a tiny budget ${'[unit]'}`, () => {
      const budget = resolveRunBudget('standard', { ...defaults, recursionLimit: 4 });
      expect(budget.backstop).to.be.greaterThan(budget.llmCalls * BACKSTOP_SUPERSTEPS_PER_CALL - 1);
    });

    it(`gives a sub-agent a Backstop above its hard stop of 25 LLM calls ${'[unit]'}`, () => {
      const budget = resolveRunBudget('subAgent', defaults);
      expect(budget.backstop).to.be.at.least(25 * BACKSTOP_SUPERSTEPS_PER_CALL);
    });
  });
});
