import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'mocha';
import { expect } from 'chai';
import { UserEvaluationsStore, type CandidateIdentity } from '@tkottke90/evaluations';
import { openDatabase, type SqliteDatabase } from '@tkottke90/llm-common-types/db';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { EvaluationEvents, type EvaluationEvent } from './evaluation-events.js';
import {
  EvaluationOrchestrator,
  type BatchPlan,
  type OrchestratorDeps,
  type PlannedScenario,
  type ScenarioExecutor,
} from './evaluation-orchestrator.js';

const candidate: CandidateIdentity = {
  provider: 'local',
  model: 'm',
  temperature: 0,
  topP: null,
  topK: null,
  repeatPenalty: null,
  numCtx: null,
};

const scenario = (id: string, judgeScored = false): PlannedScenario => ({
  scenarioId: id,
  judgeScored,
  spec: id,
});

function plan(o: Partial<BatchPlan> = {}): BatchPlan {
  return {
    candidate,
    judge: null,
    trialsPerScenario: 2,
    baseSeed: 100,
    catalogVersion: '1',
    evaluationContentHash: 'h',
    skillContentHash: null,
    estimate: { kind: 'free' },
    candidatePricing: { hosted: false },
    judgePricing: null,
    evaluations: [
      {
        evaluationId: 'ev-a',
        name: 'A',
        capability: 'calls_tools',
        scenarios: [scenario('s1'), scenario('s2')],
      },
      { evaluationId: 'ev-b', name: 'B', capability: 'writes_well', scenarios: [scenario('s3')] },
    ],
    ...o,
  };
}

let dir: string;
let db: SqliteDatabase;
let store: UserEvaluationsStore;
let slotLog: Array<{ provider: string }>;
let events: EvaluationEvents;
let seen: EvaluationEvent[];
let seeds: number[];
let warmUps: number;

function build(execute: ScenarioExecutor, over: Partial<OrchestratorDeps> = {}) {
  let n = 0;
  const model = { invoke: async () => void warmUps++ } as unknown as BaseChatModel;
  return new EvaluationOrchestrator({
    store,
    events,
    execute,
    buildCandidate: (_i, seed) => {
      seeds.push(seed);
      return model;
    },
    buildJudge: () => ({ model, usage: () => undefined, reset: () => undefined }),
    withSlot: async (provider, fn) => {
      slotLog.push({ provider });
      return fn();
    },
    timeoutFor: () => 1000,
    newId: () => `id-${++n}`,
    now: () => '2026-12-17T00:00:00Z',
    ...over,
  });
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'orch-'));
  db = openDatabase(join(dir, 't.db'));
  store = new UserEvaluationsStore(db);
  events = new EvaluationEvents();
  seen = [];
  events.subscribe('id-1', (e) => seen.push(e));
  slotLog = [];
  seeds = [];
  warmUps = 0;
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const pass: ScenarioExecutor = async () => ({ passed: true });

describe('EvaluationOrchestrator', () => {
  it('runs every Scenario for every Trial and completes each Run [orchestration]', async () => {
    const { done } = build(pass).startBatch(plan());
    await done;
    const runs = store.findRuns();
    expect(runs.map((r) => r.status)).to.deep.equal(['complete', 'complete']);
    expect(runs[0]!.trials).to.have.length(4);
    expect(runs[1]!.trials).to.have.length(2);
    expect(store.getBatch('id-1')?.stopReason).to.equal(null);
    expect(store.getBatch('id-1')?.endedAt).to.not.equal(null);
  });

  it('gives all Runs of a Batch one Setup Key so they pool into one Report [orchestration]', async () => {
    await build(pass).startBatch(plan()).done;
    expect(new Set(store.findRuns().map((r) => r.setupKey)).size).to.equal(1);
  });

  it('gives identical setups the same Setup Key and a changed one a different key [orchestration]', async () => {
    const o = build(pass);
    await o.startBatch(plan()).done;
    await o.startBatch(plan()).done;
    await o.startBatch(plan({ candidate: { ...candidate, temperature: 1 } })).done;
    const keys = store.findRuns().map((r) => r.setupKey);
    expect(new Set(keys).size).to.equal(2);
  });

  it('uses the async-lane slot wrapper for every call, including warm-up [orchestration]', async () => {
    await build(pass).startBatch(plan()).done;
    // 1 warm-up + 6 trials
    expect(slotLog).to.have.length(7);
    expect(slotLog.every((s) => s.provider === 'local')).to.equal(true);
  });

  it('warms the Candidate once and does not store it as a Trial [orchestration]', async () => {
    await build(pass).startBatch(plan()).done;
    expect(warmUps).to.equal(1);
    expect(store.findRuns().flatMap((r) => r.trials)).to.have.length(6);
  });

  it('warms up the Judge as well when there is one [orchestration]', async () => {
    await build(pass).startBatch(plan({ judge: { provider: 'jp', model: 'j' } })).done;
    expect(warmUps).to.equal(2);
  });

  it('varies the seed per Trial from the base seed [orchestration]', async () => {
    await build(pass).startBatch(plan({ evaluations: [plan().evaluations[1]!] })).done;
    // seeds[0] is the warm-up model, then one per Trial
    expect(seeds.slice(1)).to.deep.equal([100, 101]);
  });

  it('cancels the model request when a Trial times out, before the retry starts [orchestration]', async () => {
    const aborted: boolean[] = [];
    // Hangs until its call is aborted, like a request to a busy local server.
    const hanging = {
      invoke: (input: unknown, options?: { signal?: AbortSignal }) =>
        new Promise((resolve, reject) => {
          if (Array.isArray(input)) return resolve('ready'); // the warm-up call
          options?.signal?.addEventListener('abort', () => {
            aborted.push(true);
            reject(new Error('aborted'));
          });
        }),
    } as unknown as BaseChatModel;
    const execute: ScenarioExecutor = async (_scenario, ctx) => {
      if (aborted.length === 0) await ctx.candidate.invoke('q');
      return { passed: true };
    };
    const o = build(execute, { buildCandidate: () => hanging, timeoutFor: () => 20 });
    const onlyOne = plan({ evaluations: [plan().evaluations[1]!], trialsPerScenario: 1 });
    await o.startBatch({
      ...onlyOne,
      evaluations: [
        { ...onlyOne.evaluations[0]!, scenarios: [onlyOne.evaluations[0]!.scenarios[0]!] },
      ],
    }).done;
    expect(
      aborted,
      'the timed-out request should have been aborted, not left running',
    ).to.have.length(1);
    expect(store.findRuns()[0]!.trials[0]!.result, 'the retry should then succeed').to.equal(
      'passed',
    );
  });

  it('gives each model its own limit and names a calibrated one in the timeout message [orchestration]', async () => {
    const asked: string[] = [];
    const hang: ScenarioExecutor = () => new Promise(() => undefined);
    const o = build(hang, {
      timeoutFor: (provider, model) => {
        asked.push(`${provider}/${model}`);
        return 15;
      },
      isCalibrated: () => true,
    });
    const one = plan({ trialsPerScenario: 1 });
    await o.startBatch({
      ...one,
      evaluations: [{ ...one.evaluations[0]!, scenarios: [one.evaluations[0]!.scenarios[0]!] }],
    }).done;
    expect(asked, 'the limit is looked up per provider and model').to.include('local/m');
    const trial = store.findTrialDetails(store.findRuns()[0]!.runId)[0]!;
    expect(trial.errorKind).to.equal('timed_out');
    expect(JSON.stringify(trial.details)).to.include('calibrated limit');
  });

  it('records when a Batch and its Runs began work, after any queue wait [orchestration]', async () => {
    let tick = 0;
    const o = build(pass, { now: () => `2026-12-18T10:00:${String(++tick).padStart(2, '0')}Z` });
    const { batchId, done } = o.startBatch(plan());
    const queuedAt = store.getBatch(batchId)!.createdAt;
    await done;
    const batch = store.getBatch(batchId)!;
    expect(batch.runningAt, 'it began after it was queued').to.be.a('string');
    expect(batch.runningAt! > queuedAt).to.equal(true);
    const runs = store.findRuns({ batchId });
    expect(runs.every((r) => r.runningAt !== null && r.runningAt >= batch.runningAt!)).to.equal(
      true,
    );
    const started = seen.find((e) => e.type === 'batch_started');
    expect(started && 'startedAt' in started && started.startedAt).to.equal(batch.runningAt);
  });

  it('runs a second Batch only after the first finishes [orchestration]', async () => {
    const order: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const exec: ScenarioExecutor = async (s) => {
      order.push(`start:${s.scenarioId}`);
      if (s.scenarioId === 's1') await gate;
      order.push(`end:${s.scenarioId}`);
      return { passed: true };
    };
    const o = build(exec);
    const first = o.startBatch(
      plan({ trialsPerScenario: 1, evaluations: [plan().evaluations[0]!] }),
    );
    const second = o.startBatch(
      plan({ trialsPerScenario: 1, evaluations: [plan().evaluations[1]!] }),
    );
    await new Promise((r) => setTimeout(r, 30));
    expect(order).to.not.include('start:s3');
    release();
    await Promise.all([first.done, second.done]);
    expect(order.indexOf('end:s2')).to.be.lessThan(order.indexOf('start:s3'));
  });

  it('records a judge-scored Scenario as unscored without any call when there is no Judge [orchestration]', async () => {
    let calls = 0;
    const exec: ScenarioExecutor = async () => {
      calls++;
      return { passed: true };
    };
    await build(exec).startBatch(
      plan({
        evaluations: [
          {
            evaluationId: 'e',
            name: 'E',
            capability: 'writes_well',
            scenarios: [scenario('j', true)],
          },
        ],
      }),
    ).done;
    expect(calls).to.equal(0);
    expect(store.findRuns()[0]!.trials.map((t) => t.result)).to.deep.equal([
      'unscored',
      'unscored',
    ]);
  });

  it('takes the Candidate and Judge slots in name order, one slot when they share a provider [orchestration]', async () => {
    const exec = pass;
    await build(exec).startBatch(
      plan({
        judge: { provider: 'local', model: 'j' },
        evaluations: [
          {
            evaluationId: 'e',
            name: 'E',
            capability: 'writes_well',
            scenarios: [scenario('j', true)],
          },
        ],
        trialsPerScenario: 1,
      }),
    ).done;
    // warm-up candidate, warm-up judge, then a single shared slot for the Trial
    expect(slotLog.map((s) => s.provider)).to.deep.equal(['local', 'local', 'local']);
  });

  it('holds two slots, in name order, for a judged Trial on different providers [orchestration]', async () => {
    await build(pass).startBatch(
      plan({
        judge: { provider: 'anthropic', model: 'j' },
        evaluations: [
          {
            evaluationId: 'e',
            name: 'E',
            capability: 'writes_well',
            scenarios: [scenario('j', true)],
          },
        ],
        trialsPerScenario: 1,
      }),
    ).done;
    expect(slotLog.slice(2).map((s) => s.provider)).to.deep.equal(['anthropic', 'local']);
  });

  it('stops after three provider failures in a row and keeps the Trials so far [orchestration]', async () => {
    const exec: ScenarioExecutor = async () => {
      throw new Error('503');
    };
    const { done } = build(exec).startBatch(plan({ trialsPerScenario: 5 }));
    await done;
    expect(store.getBatch('id-1')?.stopReason).to.equal('provider_failures');
    const runs = store.findRuns();
    expect(runs[0]!.status).to.equal('stopped');
    expect(runs[1]!.status).to.equal('stopped');
    expect(runs[0]!.trials).to.have.length(3);
    expect(runs[0]!.trials[0]!.errorKind).to.equal('provider_error');
  });

  it('stops for spend above twice the estimate and says so [orchestration]', async () => {
    const exec: ScenarioExecutor = async () => ({
      passed: true,
      usage: { inputTokens: 1_000_000, outputTokens: 0 },
    });
    await build(exec).startBatch(
      plan({
        estimate: { kind: 'priced', lowUsd: 0, highUsd: 1 },
        candidatePricing: { hosted: true, inputPricePerM: 1.5, outputPricePerM: 1 },
      }),
    ).done;
    expect(store.getBatch('id-1')?.stopReason).to.equal('spend_guard');
    expect(store.findRuns()[0]!.trials).to.have.length(2);
    expect(store.findRuns()[0]!.trials[0]!.costUsd).to.equal(1.5);
  });

  it('Stop aborts the call in flight, keeps finished Trials and marks the rest stopped [orchestration]', async () => {
    let count = 0;
    const o = build(async (_s, ctx) => {
      count++;
      if (count === 3) {
        return new Promise((_res, rej) =>
          ctx.signal.addEventListener('abort', () => rej(new Error('stopped'))),
        );
      }
      return { passed: true };
    });
    const { batchId, done } = o.startBatch(plan());
    await new Promise((r) => setTimeout(r, 50));
    expect(o.stopBatch(batchId)).to.equal(true);
    await done;
    const runs = store.findRuns();
    expect(runs[0]!.trials).to.have.length(2);
    expect(runs.map((r) => r.status)).to.deep.equal(['stopped', 'stopped']);
    expect(store.getBatch(batchId)?.stopReason).to.equal('user');
  });

  it('Stop on a Batch still waiting in the queue stops it without running anything [orchestration]', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let ran = 0;
    const o = build(async (s) => {
      ran++;
      if (s.scenarioId === 's1') await gate;
      return { passed: true };
    });
    const first = o.startBatch(
      plan({ trialsPerScenario: 1, evaluations: [plan().evaluations[0]!] }),
    );
    const second = o.startBatch(
      plan({ trialsPerScenario: 1, evaluations: [plan().evaluations[1]!] }),
    );
    expect(o.stopBatch(second.batchId)).to.equal(true);
    release();
    await Promise.all([first.done, second.done]);
    expect(ran).to.equal(2); // s1, s2 of the first Batch only
    expect(store.findRuns({ batchId: second.batchId })[0]!.status).to.equal('stopped');
  });

  it('returns false when stopping a Batch that is not active [orchestration]', async () => {
    const o = build(pass);
    const { batchId, done } = o.startBatch(plan());
    await done;
    expect(o.stopBatch(batchId)).to.equal(false);
  });

  it('persists a Trial before emitting its event [orchestration]', async () => {
    const stored: number[] = [];
    events.subscribe('id-1', (e) => {
      if (e.type === 'trial_finished') stored.push(store.findRuns()[0]!.trials.length);
    });
    await build(pass).startBatch(
      plan({ trialsPerScenario: 1, evaluations: [plan().evaluations[0]!] }),
    ).done;
    expect(stored).to.deep.equal([1, 2]);
  });

  it('emits batch_started, warming_up, run_started, then trial_started before each trial_finished [orchestration]', async () => {
    await build(pass).startBatch(
      plan({ trialsPerScenario: 1, evaluations: [plan().evaluations[1]!] }),
    ).done;
    expect(seen.map((e) => e.type)).to.deep.equal([
      'batch_started',
      'warming_up',
      'run_started',
      'trial_started',
      'trial_finished',
      'run_finished',
      'batch_finished',
    ]);
  });

  it('reports what a running Batch is doing right now through liveStatus [orchestration]', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const execute: ScenarioExecutor = async () => {
      await gate;
      return { passed: true };
    };
    const o = build(execute);
    const { batchId, done } = o.startBatch(plan());
    await new Promise((r) => setTimeout(r, 10));
    const live = o.liveStatus(batchId);
    expect(o.activeBatchId()).to.equal(batchId);
    expect(live?.current, 'a Trial is in flight, so the UI can say which one').to.include({
      evaluationName: plan().evaluations[0]!.name,
      trialNumber: 1,
      timeoutMs: 1000,
    });
    const first = Object.values(live!.runs)[0]!;
    expect(first.plannedTrials, 'scenarios x trials, for the progress bar').to.equal(
      plan().evaluations[0]!.scenarios.length * 2,
    );
    release();
    await done;
    expect(o.liveStatus(batchId), 'nothing is live once the Batch ended').to.equal(null);
    expect(o.activeBatchId()).to.equal(null);
  });

  it('keeps running later Batches after one throws unexpectedly [orchestration]', async () => {
    let first = true;
    const o = build(pass, {
      buildCandidate: () => {
        if (first) {
          first = false;
          throw new Error('bad config');
        }
        return { invoke: async () => undefined } as unknown as BaseChatModel;
      },
    });
    const a = o.startBatch(plan());
    await a.done.catch(() => undefined);
    const b = o.startBatch(plan());
    await b.done;
    expect(store.findRuns({ batchId: a.batchId }).every((r) => r.status === 'stopped')).to.equal(
      true,
    );
    expect(store.findRuns({ batchId: b.batchId }).every((r) => r.status === 'complete')).to.equal(
      true,
    );
  });
});
