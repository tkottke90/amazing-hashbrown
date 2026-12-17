import { describe, it } from 'mocha';
import { expect } from 'chai';
import type { BuiltInCatalog, StoredEvalCase } from '@tkottke90/evaluations';
import {
  buildBuiltInPlan,
  buildSkillPlan,
  type PlanPricing,
  type PlanRequest,
  type SkillPlanInput,
} from './plan-builder.js';
import type { ScenarioSpec } from './scenario-executor.js';

const candidate = {
  provider: 'ollama',
  model: 'm',
  temperature: 0,
  topP: null,
  topK: null,
  repeatPenalty: null,
  numCtx: null,
};
const request = (o: Partial<PlanRequest> = {}): PlanRequest => ({
  candidate,
  judge: { provider: 'anthropic', model: 'j' },
  trials: 3,
  ...o,
});
const pricing: PlanPricing = {
  candidate: { hosted: false },
  judge: { hosted: true, inputPricePerM: 3, outputPricePerM: 15 },
  priorLatenciesMs: [],
  thresholdUsd: 1,
};

const scenario = (id: string, type: 'deterministic' | 'llm-judge' = 'deterministic') =>
  type === 'deterministic'
    ? { id, name: id, purpose: 'p', type, input: 'hi', match: 'contains', expected: 'hi' }
    : { id, name: id, purpose: 'p', type, input: 'hi', rubric: 'good', criteria: ['is polite'] };

const catalog = (...ids: string[]): BuiltInCatalog =>
  ({
    version: '7',
    evaluations: [
      {
        id: 'ev-a',
        name: 'A',
        purpose: 'why',
        capability: 'calls_tools',
        scenarios: ids.map((i) => scenario(i)),
      },
      {
        id: 'ev-b',
        name: 'B',
        purpose: 'why',
        capability: 'writes_well',
        scenarios: [scenario('w1', 'llm-judge')],
      },
    ],
  }) as unknown as BuiltInCatalog;

const skillInput = (cases: StoredEvalCase[], o: Partial<SkillPlanInput> = {}): SkillPlanInput => ({
  skillName: 'my-skill',
  evaluationName: 'my-skill',
  evaluationId: 'skill:my-skill',
  expandedSkillText: 'Do the thing',
  gatedToolNames: ['read_file'],
  cases,
  resolveFile: () => ({ kind: 'missing' }),
  catalogVersion: '7',
  ...o,
});

describe('buildBuiltInPlan', () => {
  it('plans one Evaluation per catalog Evaluation with its Capability [unit]', () => {
    const { plan } = buildBuiltInPlan(catalog('s1', 's2'), request(), pricing);
    expect(plan.evaluations.map((e) => [e.evaluationId, e.capability])).to.deep.equal([
      ['ev-a', 'calls_tools'],
      ['ev-b', 'writes_well'],
    ]);
    expect(plan.catalogVersion).to.equal('7');
    expect(plan.skillContentHash).to.equal(null);
  });

  it('marks only Scenarios that need a Judge as judge-scored and counts them [unit]', () => {
    const built = buildBuiltInPlan(catalog('s1'), request(), pricing);
    expect(built.scenarioCount).to.equal(2);
    expect(built.judgeScoredCount).to.equal(1);
    expect(built.plan.evaluations[1]!.scenarios[0]!.judgeScored).to.equal(true);
  });

  it('carries one shared Evaluation Content Hash that ignores Scenario order [unit]', () => {
    const a = buildBuiltInPlan(catalog('s1', 's2'), request(), pricing).plan;
    const reordered = buildBuiltInPlan(catalog('s2', 's1'), request(), pricing).plan;
    expect(a.evaluationContentHash).to.equal(reordered.evaluationContentHash);
  });

  it('changes the Evaluation Content Hash when a Scenario is added [unit]', () => {
    const a = buildBuiltInPlan(catalog('s1'), request(), pricing).plan;
    const b = buildBuiltInPlan(catalog('s1', 's2'), request(), pricing).plan;
    expect(a.evaluationContentHash).to.not.equal(b.evaluationContentHash);
  });

  it('flags a Judge that is the model under test as self-judging [unit]', () => {
    const same = request({ judge: { provider: 'ollama', model: 'm' } });
    expect(buildBuiltInPlan(catalog('s1'), same, pricing).selfJudging).to.equal(true);
    expect(buildBuiltInPlan(catalog('s1'), request(), pricing).selfJudging).to.equal(false);
  });

  it('plans no Judge calls and no Judge pricing when there is no Judge [unit]', () => {
    const built = buildBuiltInPlan(catalog('s1'), request({ judge: null }), pricing);
    expect(built.estimate.judge).to.equal(null);
    expect(built.plan.judgePricing).to.equal(null);
  });

  it('defaults the base seed and honours an explicit one [unit]', () => {
    expect(buildBuiltInPlan(catalog('s1'), request(), pricing).plan.baseSeed).to.equal(42);
    expect(
      buildBuiltInPlan(catalog('s1'), request({ baseSeed: 7 }), pricing).plan.baseSeed,
    ).to.equal(7);
  });

  it('gives each Built-In Scenario the Suite it belongs to for the harness prompt [unit]', () => {
    const { plan } = buildBuiltInPlan(catalog('s1'), request(), pricing);
    const spec = plan.evaluations[0]!.scenarios[0]!.spec as Extract<
      ScenarioSpec,
      { kind: 'builtin' }
    >;
    expect(spec.suite.suite.id).to.equal('ev-a');
    expect(spec.suite.suite.appliesHarnessSystemPrompt).to.equal(true);
  });
});

describe('buildSkillPlan', () => {
  const okCase: StoredEvalCase = {
    id: 1,
    prompt: 'do it',
    expected_output: 'done',
    assertions: ['It says done'],
  };

  it('plans one custom-capability Evaluation holding every case [unit]', () => {
    const { plan } = buildSkillPlan(skillInput([okCase, { ...okCase, id: 2 }]), request(), pricing);
    expect(plan.evaluations).to.have.length(1);
    expect(plan.evaluations[0]).to.include({ evaluationId: 'skill:my-skill', capability: null });
    expect(plan.evaluations[0]!.scenarios.map((s) => s.scenarioId)).to.deep.equal(['1', '2']);
  });

  it('treats a case with Statements as judge-scored and one with only Checks as not [unit]', () => {
    const checksOnly: StoredEvalCase = {
      id: 2,
      prompt: 'p',
      expected_output: 'e',
      checks: [{ kind: 'contains', text: 'x' }],
    };
    const { plan } = buildSkillPlan(skillInput([okCase, checksOnly]), request(), pricing);
    expect(plan.evaluations[0]!.scenarios.map((s) => s.judgeScored)).to.deep.equal([true, false]);
  });

  it('turns a case whose file is missing into an invalid spec instead of dropping it [unit]', () => {
    const withFile: StoredEvalCase = { ...okCase, files: ['nope.txt'] };
    const { plan, scenarioCount } = buildSkillPlan(skillInput([withFile]), request(), pricing);
    expect(scenarioCount).to.equal(1);
    const scenarioSpec = plan.evaluations[0]!.scenarios[0]!;
    expect(scenarioSpec.spec).to.have.property('kind', 'invalid');
    expect(scenarioSpec.judgeScored).to.equal(false);
  });

  it('keeps duplicate case ids apart so the Report matrix does not merge them [unit]', () => {
    const { plan } = buildSkillPlan(skillInput([okCase, okCase]), request(), pricing);
    expect(plan.evaluations[0]!.scenarios.map((s) => s.scenarioId)).to.deep.equal(['1', '1#2']);
  });

  it('changes the Skill Content Hash with the expanded text but not with the cases [unit]', () => {
    const base = buildSkillPlan(skillInput([okCase]), request(), pricing).plan;
    const moreCases = buildSkillPlan(
      skillInput([okCase, { ...okCase, id: 2 }]),
      request(),
      pricing,
    ).plan;
    const edited = buildSkillPlan(
      skillInput([okCase], { expandedSkillText: 'Do another thing' }),
      request(),
      pricing,
    ).plan;
    expect(moreCases.skillContentHash).to.equal(base.skillContentHash);
    expect(edited.skillContentHash).to.not.equal(base.skillContentHash);
  });

  it('changes the Evaluation Content Hash when a case is edited [unit]', () => {
    const a = buildSkillPlan(skillInput([okCase]), request(), pricing).plan;
    const b = buildSkillPlan(
      skillInput([{ ...okCase, prompt: 'do something else' }]),
      request(),
      pricing,
    ).plan;
    expect(a.evaluationContentHash).to.not.equal(b.evaluationContentHash);
  });
});
