import { describe, it } from 'mocha';
import { expect } from 'chai';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { Scenario, SkillScenarioResult, Suite } from '@tkottke90/evaluations';
import {
  createScenarioExecutor,
  skillPassed,
  type ExecutorEnvironment,
} from './scenario-executor.js';
import { ScenarioInvalid } from './trial-runner.js';

const candidate = { id: 'c' } as unknown as BaseChatModel;
const judge = { id: 'j' } as unknown as BaseChatModel;
const env: ExecutorEnvironment = {
  builtin: () => ({ tools: [] }) as never,
  skill: () => ({ tools: [] }) as never,
};
const suite = { suite: { id: 'ev' } } as unknown as Suite;
const ctx = (withJudge: boolean) => ({
  candidate,
  judge: withJudge ? judge : null,
  signal: new AbortController().signal,
  judgeUsage: () => undefined,
});
const skillResult = (o: Partial<SkillScenarioResult>): SkillScenarioResult =>
  ({
    passed: true,
    scored: true,
    response: 'r',
    toolCalls: [],
    checks: [],
    latencyMs: 1,
    biasRisk: false,
    ...o,
  }) as SkillScenarioResult;

describe('createScenarioExecutor with an invalid skill case', () => {
  it('throws ScenarioInvalid so the Trial is errored rather than failed [unit]', async () => {
    const exec = createScenarioExecutor(env);
    let caught: unknown;
    try {
      await exec(
        {
          scenarioId: '1',
          judgeScored: false,
          spec: { kind: 'invalid', message: 'file x is missing' },
        },
        ctx(false),
      );
    } catch (err) {
      caught = err;
    }
    expect(caught).to.be.instanceOf(ScenarioInvalid);
    expect((caught as Error).message).to.equal('file x is missing');
  });
});

describe('skillPassed', () => {
  it('uses the result when every Check was scored [unit]', () => {
    expect(skillPassed(skillResult({ passed: false }))).to.equal(false);
    expect(skillPassed(skillResult({ passed: true }))).to.equal(true);
  });

  it('is unscored when a Check could not be graded and nothing else failed [unit]', () => {
    expect(
      skillPassed(
        skillResult({
          scored: false,
          passed: false,
          checks: [{ kind: 'statement', label: 's', passed: null }],
        }),
      ),
    ).to.equal(null);
  });

  it('is failed when a Check failed even though another could not be graded [unit]', () => {
    const checks = [
      { kind: 'contains' as const, label: 'c', passed: false },
      { kind: 'statement' as const, label: 's', passed: null },
    ];
    expect(skillPassed(skillResult({ scored: false, passed: false, checks }))).to.equal(false);
  });
});

describe('createScenarioExecutor', () => {
  it('runs a Built-In Scenario with the Candidate and Judge and returns its pass and usage [orchestration]', async () => {
    let received: Record<string, unknown> = {};
    const exec = createScenarioExecutor(env, {
      runScenario: async (_s, _suite, config) => {
        received = config as unknown as Record<string, unknown>;
        return {
          result: { passed: true, details: { type: 'deterministic' } } as never,
          usage: { inputTokens: 1, outputTokens: 2 },
        };
      },
    });
    const out = await exec(
      {
        scenarioId: 's',
        judgeScored: false,
        spec: { kind: 'builtin', scenario: {} as Scenario, suite },
      },
      ctx(true),
    );
    expect(out).to.include({ passed: true });
    expect(out.usage).to.deep.equal({ inputTokens: 1, outputTokens: 2 });
    expect(received.model).to.equal(candidate);
    expect(received.judgeModel).to.equal(judge);
    expect(received.suiteId).to.equal('ev');
  });

  it('stands the Candidate in for the Judge when there is none, since RunConfig requires one [orchestration]', async () => {
    let received: Record<string, unknown> = {};
    const exec = createScenarioExecutor(env, {
      runScenario: async (_s, _suite, config) => {
        received = config as unknown as Record<string, unknown>;
        return { result: { passed: false, details: {} } as never };
      },
    });
    await exec(
      {
        scenarioId: 's',
        judgeScored: false,
        spec: { kind: 'builtin', scenario: {} as Scenario, suite },
      },
      ctx(false),
    );
    expect(received.judgeModel).to.equal(candidate);
  });

  it('runs a skill Scenario and passes the Judge only when there is one [orchestration]', async () => {
    const seen: Array<Record<string, unknown>> = [];
    const exec = createScenarioExecutor(env, {
      runSkillScenario: async (_s, config) => {
        seen.push(config as unknown as Record<string, unknown>);
        return skillResult({ passed: true });
      },
    });
    const planned = {
      scenarioId: 's',
      judgeScored: false,
      spec: { kind: 'skill', skillName: 'sk', scenario: {} },
    };
    await exec(planned, ctx(true));
    await exec(planned, ctx(false));
    expect(seen[0]).to.include({ skillName: 'sk', judgeModel: judge });
    expect(seen[1]).to.not.have.property('judgeModel');
  });
});
