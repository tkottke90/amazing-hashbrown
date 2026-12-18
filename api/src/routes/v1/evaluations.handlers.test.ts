import { describe, it, beforeEach, afterEach } from 'mocha';
import { expect } from 'chai';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase, type SqliteDatabase } from '@tkottke90/llm-common-types/db';
import {
  UserEvaluationsStore,
  type BuiltInCatalog,
  type StoredEvalCase,
} from '@tkottke90/evaluations';
import type { AnyProviderConfig, EvaluationsConfig } from '../../config/env.js';
import type { BatchPlan, LiveStatus } from '../../services/evaluations/evaluation-orchestrator.js';
import type { SkillPlanInputResult } from '../../services/evaluations/skill-plan-input.js';
import {
  batchSnapshot,
  estimateHandler,
  getActiveBatchHandler,
  getBatchHandler,
  listEvaluationsHandler,
  startBatchHandler,
  stopBatchHandler,
  type EvaluationHandlerDeps,
} from './evaluations.handlers.js';

let dir: string;
let db: SqliteDatabase;
let store: UserEvaluationsStore;
let started: BatchPlan[];
let stopResult: boolean;

const local = { name: 'local', type: 'ollama' } as AnyProviderConfig;
const hostedUnpriced = {
  name: 'cloud',
  type: 'anthropic',
  models: [{ id: 'm' }],
} as unknown as AnyProviderConfig;
const hostedPriced = {
  name: 'priced',
  type: 'anthropic',
  models: [{ id: 'm', inputPricePerM: 100, outputPricePerM: 500 }],
} as unknown as AnyProviderConfig;
const providers: Record<string, AnyProviderConfig> = {
  local,
  cloud: hostedUnpriced,
  priced: hostedPriced,
};

const config: EvaluationsConfig = {
  confirmationThresholdUsd: 1,
  defaultTrials: 3,
  hostedTimeoutMs: 120_000,
  localTimeoutMs: 300_000,
};

const catalog = {
  version: '4',
  evaluations: [
    {
      id: 'ev-a',
      name: 'A',
      purpose: 'why',
      capability: 'calls_tools',
      scenarios: [
        {
          id: 's1',
          name: 's1',
          purpose: 'p',
          type: 'deterministic',
          input: 'hi',
          match: 'contains',
          expected: 'hi',
        },
      ],
    },
  ],
} as unknown as BuiltInCatalog;

const skillCase: StoredEvalCase = { id: 1, prompt: 'p', expected_output: 'e' };

let live: LiveStatus | null = null;
let activeId: string | null = null;

function makeDeps(o: Partial<EvaluationHandlerDeps> = {}): EvaluationHandlerDeps {
  return {
    store,
    orchestrator: {
      startBatch: (plan) => {
        started.push(plan);
        return { batchId: 'b-new', runIds: ['r1'], done: Promise.resolve() };
      },
      stopBatch: () => stopResult,
      liveStatus: () => live,
      activeBatchId: () => activeId,
    },
    getCatalog: () => catalog,
    loadSkill: async (scope): Promise<SkillPlanInputResult> =>
      scope.skill === 'ghost'
        ? { ok: false, reason: 'skill_not_found' }
        : scope.skill === 'empty'
          ? { ok: false, reason: 'no_cases' }
          : {
              ok: true,
              usesCustomCases: false,
              input: {
                skillName: scope.skill,
                evaluationId: `skill:${scope.skill}`,
                evaluationName: scope.skill,
                expandedSkillText: 'text',
                gatedToolNames: [],
                cases: [skillCase],
                resolveFile: () => ({ kind: 'missing' }),
                catalogVersion: '4',
              },
            },
    providerConfig: (name) => providers[name],
    config,
    ...o,
  };
}

const body = (o: Record<string, unknown> = {}) => ({
  scope: { kind: 'builtin' },
  candidate: { provider: 'local', model: 'm' },
  judge: null,
  ...o,
});

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'eval-handlers-'));
  db = openDatabase(join(dir, 'test.db'));
  store = new UserEvaluationsStore(db);
  started = [];
  live = null;
  activeId = null;
  stopResult = true;
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('estimateHandler', () => {
  it('estimates without starting anything [unit]', async () => {
    const out = await estimateHandler(makeDeps(), body());
    expect(out.ok && out.data.scenarioCount).to.equal(1);
    expect(out.ok && out.data.estimate.total.kind).to.equal('free');
    expect(started).to.have.length(0);
  });

  it('applies the configured default Trials when none are given [unit]', async () => {
    const out = await estimateHandler(makeDeps(), body());
    expect(out.ok && out.data.estimate.candidate.calls).to.equal(3);
    const five = await estimateHandler(makeDeps(), body({ trials: 5 }));
    expect(five.ok && five.data.estimate.candidate.calls).to.equal(5);
  });

  it('uses the configured default Judge when the request omits one, and none when it says null [unit]', async () => {
    const withDefault = makeDeps({
      config: { ...config, defaultJudge: { provider: 'cloud', model: 'm' } },
    });
    const { judge: _omitted, ...noJudgeKey } = body();
    void _omitted;
    const defaulted = await estimateHandler(withDefault, noJudgeKey);
    expect(defaulted.ok && defaulted.data.judge).to.deep.equal({ provider: 'cloud', model: 'm' });
    const explicitNone = await estimateHandler(withDefault, body({ judge: null }));
    expect(explicitNone.ok && explicitNone.data.judge).to.equal(null);
  });

  it('flags a Judge that is the model under test [unit]', async () => {
    const out = await estimateHandler(
      makeDeps(),
      body({ judge: { provider: 'local', model: 'm' } }),
    );
    expect(out.ok && out.data.selfJudging).to.equal(true);
  });

  it('rejects an unknown candidate provider with a field error [unit]', async () => {
    const out = await estimateHandler(
      makeDeps(),
      body({ candidate: { provider: 'nope', model: 'm' } }),
    );
    expect(out).to.deep.include({ ok: false, status: 400 });
    expect(!out.ok && out.fieldErrors).to.have.property('candidate.provider');
  });

  it('rejects an unknown Judge provider [unit]', async () => {
    const out = await estimateHandler(
      makeDeps(),
      body({ judge: { provider: 'nope', model: 'j' } }),
    );
    expect(!out.ok && out.fieldErrors).to.have.property('judge.provider');
  });

  it('rejects malformed requests, extra fields and out-of-range Trials [unit]', async () => {
    for (const bad of [
      {},
      body({ trials: 0 }),
      body({ trials: 11 }),
      body({ extra: 1 }),
      body({ scope: { kind: 'skill' } }),
    ]) {
      const out = await estimateHandler(makeDeps(), bad);
      expect(out).to.deep.include({ ok: false, status: 400 });
    }
  });

  it('answers 409 catalog_empty when the Built-In catalog has no Evaluations [unit]', async () => {
    const empty = makeDeps({ getCatalog: () => ({ version: '1', evaluations: [] }) });
    const out = await estimateHandler(empty, body());
    expect(out).to.deep.include({ ok: false, status: 409, code: 'catalog_empty' });
  });

  it('answers 409 catalog_unavailable when the catalog failed to load [unit]', async () => {
    const out = await estimateHandler(makeDeps({ getCatalog: () => null }), body());
    expect(out).to.deep.include({ ok: false, status: 409, code: 'catalog_unavailable' });
  });

  it('answers 404 for an unknown skill and 409 for a skill with no cases [unit]', async () => {
    const skill = (name: string) => body({ scope: { kind: 'skill', skill: name } });
    expect(await estimateHandler(makeDeps(), skill('ghost'))).to.deep.include({
      status: 404,
      code: 'skill_not_found',
    });
    expect(await estimateHandler(makeDeps(), skill('empty'))).to.deep.include({
      status: 409,
      code: 'no_cases',
    });
  });

  it('plans a skill Evaluation from its cases [unit]', async () => {
    const out = await estimateHandler(
      makeDeps(),
      body({ scope: { kind: 'skill', skill: 'mine' } }),
    );
    expect(out.ok && out.data.evaluations.map((e) => e.evaluationId)).to.deep.equal(['skill:mine']);
  });

  it('reports a cached Judge Check and its warning, and null when never checked [unit]', async () => {
    const withJudge = body({ judge: { provider: 'cloud', model: 'j' } });
    const never = await estimateHandler(makeDeps(), withJudge);
    expect(never.ok && never.data.judgeCheck).to.equal(null);

    const { judgeKey } = await import('@tkottke90/evaluations');
    store.saveJudgeCheck(
      judgeKey({ provider: 'cloud', model: 'j' }),
      { provider: 'cloud', model: 'j' },
      { agreed: 3, total: 6, warn: true, disagreed: ['x'] },
      '2026-12-17T00:00:00Z',
    );
    const checked = await estimateHandler(makeDeps(), withJudge);
    expect(checked.ok && checked.data.judgeCheck?.agreed).to.equal(3);
    expect(checked.ok && checked.data.judgeCheckWarning).to.equal(true);
  });
});

describe('startBatchHandler', () => {
  it('starts a free Batch in one click and returns 202 data [unit]', async () => {
    const out = await startBatchHandler(makeDeps(), body());
    expect(out).to.deep.equal({ ok: true, data: { batchId: 'b-new', runIds: ['r1'] } });
    expect(started).to.have.length(1);
    expect(started[0]!.trialsPerScenario).to.equal(3);
  });

  it('refuses a hosted Batch with unknown cost until it is confirmed [unit]', async () => {
    const unknown = body({ candidate: { provider: 'cloud', model: 'm' } });
    const refused = await startBatchHandler(makeDeps(), unknown);
    expect(refused).to.deep.include({ ok: false, status: 409, code: 'confirmation_required' });
    expect(!refused.ok && refused.extra).to.have.property('estimate');
    expect(started, 'nothing may start without confirmation').to.have.length(0);

    const confirmed = await startBatchHandler(makeDeps(), { ...unknown, confirmed: true });
    expect(confirmed.ok).to.equal(true);
    expect(started).to.have.length(1);
  });

  it('refuses a priced Batch whose top estimate is over the threshold, and allows one under it [unit]', async () => {
    const expensive = body({ candidate: { provider: 'priced', model: 'm' }, trials: 10 });
    expect(await startBatchHandler(makeDeps(), expensive)).to.deep.include({
      status: 409,
      code: 'confirmation_required',
    });
    const cheap = await startBatchHandler(
      makeDeps({ config: { ...config, confirmationThresholdUsd: 1_000_000 } }),
      expensive,
    );
    expect(cheap.ok).to.equal(true);
  });

  it('does not start a Batch for an invalid request [unit]', async () => {
    await startBatchHandler(makeDeps(), body({ trials: 99 }));
    expect(started).to.have.length(0);
  });

  it('does not let a rejected Batch promise escape unhandled [unit]', async () => {
    const deps = makeDeps({
      orchestrator: {
        startBatch: () => ({ batchId: 'b', runIds: [], done: Promise.reject(new Error('boom')) }),
        stopBatch: () => true,
        liveStatus: () => null,
        activeBatchId: () => null,
      },
    });
    const out = await startBatchHandler(deps, body());
    expect(out.ok).to.equal(true);
    await new Promise((r) => setImmediate(r));
  });
});

describe('batch state', () => {
  const seed = () => {
    store.createBatch({ batchId: 'b1', createdAt: '2026-12-01T00:00:00Z' });
    store.createRun({
      runId: 'r1',
      batchId: 'b1',
      position: 0,
      evaluationId: 'ev-a',
      capability: 'calls_tools',
      candidate: {
        provider: 'local',
        model: 'm',
        temperature: null,
        topP: null,
        topK: null,
        repeatPenalty: null,
        numCtx: null,
      },
      judge: null,
      evaluationContentHash: 'h',
      setupKey: 'sk',
      skillContentHash: null,
      catalogVersion: '4',
      trialsPerScenario: 2,
      startedAt: '2026-12-01T00:00:00Z',
    });
    store.appendTrial('r1', { trialId: 't1', scenarioId: 's1', trialNumber: 1, result: 'passed' });
    store.appendTrial('r1', { trialId: 't2', scenarioId: 's1', trialNumber: 2, result: 'errored' });
  };

  it('reports each Run with its Trial tallies and whether the Batch is finished [unit]', () => {
    seed();
    const out = getBatchHandler({ store, orchestrator: makeDeps().orchestrator }, 'b1');
    expect(out.ok && out.data.finished).to.equal(false);
    expect(out.ok && out.data.runs[0]).to.deep.include({ runId: 'r1', status: 'queued' });
    expect(out.ok && out.data.runs[0]!.trials).to.deep.equal({
      passed: 1,
      failed: 0,
      errored: 1,
      unscored: 0,
    });
  });

  it('marks a Batch finished once it has ended [unit]', () => {
    seed();
    store.finishBatch('b1', '2026-12-01T01:00:00Z', 'user');
    expect(batchSnapshot(store, 'b1')).to.deep.include({ finished: true, stopReason: 'user' });
  });

  it('adds what the running Batch is doing right now to its snapshot [unit]', () => {
    seed();
    live = {
      batchId: 'b1',
      candidate: { provider: 'lemonade', model: 'm' },
      judge: null,
      warming: null,
      current: {
        runId: 'r1',
        evaluationName: 'Calls tools (core)',
        scenarioId: 's1',
        trialNumber: 2,
        startedAt: '2026-12-01T00:00:05Z',
        timeoutMs: 300000,
      },
      runs: { r1: { evaluationName: 'Calls tools (core)', plannedTrials: 16 } },
    };
    const out = getBatchHandler({ store, orchestrator: makeDeps().orchestrator }, 'b1');
    expect(out.ok && out.data.current?.trialNumber, 'the page needs the call in flight').to.equal(
      2,
    );
    expect(out.ok && out.data.runs[0]).to.deep.include({
      evaluationName: 'Calls tools (core)',
      plannedTrials: 16,
    });
  });

  it('returns the running Batch, or null when nothing is running [unit]', () => {
    seed();
    const deps = makeDeps();
    expect(getActiveBatchHandler(deps)).to.deep.equal({ ok: true, data: { batch: null } });
    activeId = 'b1';
    const out = getActiveBatchHandler(deps);
    expect(out.ok && out.data.batch?.batchId).to.equal('b1');
  });

  it('reports work time from when the Batch began, not from when it was queued [unit]', () => {
    seed();
    store.markBatchRunning('b1', '2026-12-01T00:10:00Z');
    store.markRunRunning('r1', '2026-12-01T00:10:00Z');
    expect(batchSnapshot(store, 'b1')).to.include({
      durationMs: null,
      runningAt: '2026-12-01T00:10:00Z',
    });
    store.setRunStatus('r1', 'complete', '2026-12-01T00:13:00Z');
    store.finishBatch('b1', '2026-12-01T00:13:00Z', null);
    const done = batchSnapshot(store, 'b1')!;
    expect(done.durationMs, 'the 10 minutes spent queued are excluded').to.equal(180_000);
    expect(done.durationApproximate).to.equal(false);
    expect(done.runs[0]).to.include({ durationMs: 180_000, runningAt: '2026-12-01T00:10:00Z' });
  });

  it('has no duration for an interrupted Batch, whose end is the restart [unit]', () => {
    seed();
    store.markBatchRunning('b1', '2026-12-01T00:10:00Z');
    store.finishBatch('b1', '2026-12-02T08:00:00Z', 'interrupted');
    expect(batchSnapshot(store, 'b1')!.durationMs).to.equal(null);
  });

  it('answers 404 for an unknown Batch [unit]', () => {
    expect(
      getBatchHandler({ store, orchestrator: makeDeps().orchestrator }, 'nope'),
    ).to.deep.include({ ok: false, status: 404 });
    expect(batchSnapshot(store, 'nope')).to.equal(null);
  });

  it('stops an active Batch, 404s an unknown one and 409s one that is not running [unit]', () => {
    seed();
    const deps = { store, orchestrator: makeDeps().orchestrator };
    expect(stopBatchHandler(deps, 'b1')).to.deep.equal({ ok: true, data: { stopped: true } });
    expect(stopBatchHandler(deps, 'nope')).to.deep.include({ status: 404 });
    stopResult = false;
    expect(stopBatchHandler(deps, 'b1')).to.deep.include({ status: 409, code: 'batch_not_active' });
  });
});

describe('listEvaluationsHandler', () => {
  it('lists Built-In Evaluations with their Capability and Scenario counts [unit]', () => {
    const out = listEvaluationsHandler({ getCatalog: () => catalog });
    expect(out.ok && out.data.catalogVersion).to.equal('4');
    expect(out.ok && out.data.evaluations[0]).to.deep.include({
      evaluationId: 'ev-a',
      capability: 'calls_tools',
      scenarios: 1,
      judgeScored: 0,
    });
  });

  it('lists nothing, rather than failing, when the catalog is unavailable [unit]', () => {
    const out = listEvaluationsHandler({ getCatalog: () => null });
    expect(out.ok && out.data).to.deep.equal({ catalogVersion: null, evaluations: [] });
  });
});
