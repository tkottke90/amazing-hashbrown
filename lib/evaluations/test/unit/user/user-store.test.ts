import { strict as assert } from 'node:assert';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'mocha';
import { openDatabase, type SqliteDatabase } from '@tkottke90/llm-common-types/db';
import {
  DeleteBlockedError,
  UserEvaluationsStore,
  type NewRun,
} from '../../../src/user/user-store.js';
import { candidateKey, judgeKey, type CandidateIdentity } from '../../../src/user/setup-key.js';

const candidate: CandidateIdentity = {
  provider: 'ollama',
  model: 'm',
  temperature: 0,
  topP: null,
  topK: null,
  repeatPenalty: null,
  numCtx: 4096,
};

let dir: string;
let db: SqliteDatabase;
let store: UserEvaluationsStore;

const run = (o: Partial<NewRun> = {}): NewRun => ({
  runId: crypto.randomUUID(),
  batchId: 'b1',
  position: 0,
  evaluationId: 'ev-1',
  capability: 'calls_tools',
  candidate,
  judge: { provider: 'anthropic', model: 'j' },
  evaluationContentHash: 'h',
  setupKey: 'sk1',
  skillContentHash: null,
  catalogVersion: '1',
  trialsPerScenario: 3,
  startedAt: '2026-12-01T00:00:00Z',
  ...o,
});

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'user-evals-'));
  db = openDatabase(join(dir, 'test.db'));
  store = new UserEvaluationsStore(db);
  store.createBatch({ batchId: 'b1', createdAt: '2026-12-01T00:00:00Z' });
});

afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('UserEvaluationsStore runs and trials', () => {
  it('round-trips a Run with its Trials as a RunRecord [unit]', () => {
    const r = run();
    store.createRun(r);
    store.setRunStatus(r.runId, 'running');
    store.appendTrial(r.runId, {
      trialId: 't1',
      scenarioId: 's1',
      trialNumber: 1,
      result: 'passed',
      costUsd: 0.5,
      latencyMs: 40,
    });
    store.appendTrial(r.runId, {
      trialId: 't2',
      scenarioId: 's1',
      trialNumber: 2,
      result: 'errored',
      errorKind: 'timed_out',
    });
    store.setRunStatus(r.runId, 'complete', '2026-12-01T01:00:00Z');

    const [rec] = store.findRuns({ setupKey: 'sk1' });
    assert.equal(rec?.status, 'complete');
    assert.equal(rec?.endedAt, '2026-12-01T01:00:00Z');
    assert.deepEqual(rec?.candidate, candidate);
    assert.deepEqual(rec?.judge, { provider: 'anthropic', model: 'j' });
    assert.equal(rec?.trials.length, 2);
    assert.equal(rec?.trials[1]?.errorKind, 'timed_out');
    assert.equal(rec?.trials[0]?.costUsd, 0.5);
  });

  it('stores a Run with no Judge and no sampling values as nulls [unit]', () => {
    const r = run({ judge: null, candidate: { ...candidate, temperature: null, numCtx: null } });
    store.createRun(r);
    const [rec] = store.findRuns();
    assert.equal(rec?.judge, null);
    assert.equal(rec?.candidate.temperature, null);
  });

  it('starts every Run queued [unit]', () => {
    store.createRun(run());
    assert.equal(store.findRuns()[0]?.status, 'queued');
  });

  it('filters Runs by Candidate key and Setup Key [unit]', () => {
    store.createRun(run({ setupKey: 'a' }));
    store.createRun(run({ setupKey: 'b', candidate: { ...candidate, model: 'other' } }));
    assert.equal(store.findRuns({ setupKey: 'a' }).length, 1);
    assert.equal(store.findRuns({ candidateKey: candidateKey(candidate) }).length, 1);
  });

  it('returns past latencies for a Candidate, leaving out errored Trials [unit]', () => {
    const r = run();
    store.createRun(r);
    store.appendTrial(r.runId, {
      trialId: 'a',
      scenarioId: 's',
      trialNumber: 1,
      result: 'passed',
      latencyMs: 100,
    });
    store.appendTrial(r.runId, {
      trialId: 'b',
      scenarioId: 's',
      trialNumber: 2,
      result: 'errored',
      latencyMs: 9999,
    });
    assert.deepEqual(store.findLatencies(candidateKey(candidate)), [100]);
  });
});

describe('UserEvaluationsStore recovery and deletion', () => {
  it('marks queued and running Runs interrupted at boot but leaves finished ones [unit]', () => {
    const a = run();
    const b = run();
    const c = run();
    [a, b, c].forEach((r) => store.createRun(r));
    store.setRunStatus(b.runId, 'running');
    store.setRunStatus(c.runId, 'complete', 'x');
    assert.equal(store.markInterrupted('2026-12-02T00:00:00Z'), 2);
    const status = Object.fromEntries(store.findRuns().map((r) => [r.runId, r.status]));
    assert.deepEqual(status, {
      [a.runId]: 'interrupted',
      [b.runId]: 'interrupted',
      [c.runId]: 'complete',
    });
    assert.equal(store.getBatch('b1')?.stopReason, 'interrupted');
  });

  it('keeps the Trials of an interrupted Run [unit]', () => {
    const r = run();
    store.createRun(r);
    store.appendTrial(r.runId, { trialId: 't', scenarioId: 's', trialNumber: 1, result: 'passed' });
    store.markInterrupted('x');
    assert.equal(store.findRuns()[0]?.trials.length, 1);
  });

  it('deletes a Report by Setup Key along with its Trials [unit]', () => {
    const r = run();
    store.createRun(r);
    store.setRunStatus(r.runId, 'complete');
    store.appendTrial(r.runId, { trialId: 't', scenarioId: 's', trialNumber: 1, result: 'passed' });
    assert.equal(store.deleteBySetupKey('sk1'), 1);
    assert.equal(store.findRuns().length, 0);
    const left = db.prepare('SELECT COUNT(*) AS n FROM evaluation_trials').get() as { n: number };
    assert.equal(left.n, 0);
  });

  it('refuses to delete while a matching Run is queued or running [unit]', () => {
    store.createRun(run());
    assert.throws(() => store.deleteBySetupKey('sk1'), DeleteBlockedError);
    assert.throws(() => store.deleteByCandidateKey(candidateKey(candidate)), DeleteBlockedError);
    assert.equal(store.findRuns().length, 1);
  });

  it('removes a Batch left with no Runs but keeps one that still has Runs [unit]', () => {
    store.createBatch({ batchId: 'b2', createdAt: '2026-12-01T00:00:00Z' });
    store.createRun(run({ setupKey: 'a', batchId: 'b1' }));
    store.createRun(run({ setupKey: 'b', batchId: 'b2' }));
    store.markInterrupted('x');
    store.deleteBySetupKey('a');
    assert.equal(store.getBatch('b1'), null);
    assert.ok(store.getBatch('b2'));
  });

  it("returns each Trial's stored details, and undefined when none were stored [unit]", () => {
    const r = run();
    store.createRun(r);
    store.appendTrial(r.runId, {
      trialId: 't1',
      scenarioId: 's',
      trialNumber: 1,
      result: 'failed',
      details: { proseQuestion: true },
    });
    store.appendTrial(r.runId, {
      trialId: 't2',
      scenarioId: 's',
      trialNumber: 2,
      result: 'passed',
    });
    const out = store.findTrialDetails(r.runId);
    assert.deepEqual(out[0]?.details, { proseQuestion: true });
    assert.equal(out[1]?.details, undefined);
    assert.deepEqual(store.findTrialDetails('nope'), []);
  });

  it('deletes every Report of a Candidate [unit]', () => {
    store.createRun(run({ setupKey: 'a' }));
    store.createRun(run({ setupKey: 'b' }));
    store.markInterrupted('x');
    assert.equal(store.deleteByCandidateKey(candidateKey(candidate)), 2);
  });

  it('reports whether any Run is active [unit]', () => {
    assert.equal(store.hasActiveRuns(), false);
    const r = run();
    store.createRun(r);
    assert.equal(store.hasActiveRuns(), true);
    store.setRunStatus(r.runId, 'stopped');
    assert.equal(store.hasActiveRuns(), false);
  });
});

describe('UserEvaluationsStore Judge Check cache', () => {
  const judge = { provider: 'anthropic', model: 'j' };

  it('returns null for a Judge never checked [unit]', () => {
    assert.equal(store.getJudgeCheck(judgeKey(judge), 5), null);
  });

  it('caches a result and re-derives the warning from the current threshold [unit]', () => {
    store.saveJudgeCheck(
      judgeKey(judge),
      judge,
      { agreed: 4, total: 6, warn: true, disagreed: ['jc-001'] },
      'now',
    );
    const got = store.getJudgeCheck(judgeKey(judge), 5);
    assert.deepEqual([got?.agreed, got?.warn, got?.disagreed], [4, true, ['jc-001']]);
    assert.equal(store.getJudgeCheck(judgeKey(judge), 4)?.warn, false);
  });

  it('overwrites the cached result when the Judge is checked again [unit]', () => {
    store.saveJudgeCheck(
      judgeKey(judge),
      judge,
      { agreed: 2, total: 6, warn: true, disagreed: [] },
      'a',
    );
    store.saveJudgeCheck(
      judgeKey(judge),
      judge,
      { agreed: 6, total: 6, warn: false, disagreed: [] },
      'b',
    );
    assert.equal(store.getJudgeCheck(judgeKey(judge), 5)?.agreed, 6);
  });
});

describe('UserEvaluationsStore custom cases', () => {
  const c = (id: number | string, prompt = 'p') => ({
    id,
    prompt,
    expected_output: 'e',
    assertions: ['a'],
  });

  it("lists a skill's cases in insertion order and keeps skills separate [unit]", () => {
    store.upsertCustomCase('s1', c(2), 't');
    store.upsertCustomCase('s1', c(1), 't');
    store.upsertCustomCase('s2', c(9), 't');
    assert.deepEqual(
      store.listCustomCases('s1').map((x) => x.id),
      [2, 1],
    );
    assert.equal(store.listCustomCases('s2').length, 1);
  });

  it('replaces a case with the same id [unit]', () => {
    store.upsertCustomCase('s1', c(1, 'old'), 't');
    store.upsertCustomCase('s1', c(1, 'new'), 't');
    assert.deepEqual(
      store.listCustomCases('s1').map((x) => x.prompt),
      ['new'],
    );
  });

  it('deletes one case and says whether it existed [unit]', () => {
    store.upsertCustomCase('s1', c(1), 't');
    assert.equal(store.deleteCustomCase('s1', '1'), true);
    assert.equal(store.deleteCustomCase('s1', '1'), false);
  });

  describe('calibrations', () => {
    const cal = {
      provider: 'lemonade',
      model: 'qwen',
      tinyMs: 2000,
      normalMs: 40_000,
      largeMs: 130_000,
      largeTokens: 31_000,
      largeTokensEstimated: false,
      coldLoadMs: 120_000,
      timeoutMs: 195_000,
      measuredAt: '2026-12-18T00:00:00Z',
    };

    it('returns null for a model that was never calibrated [unit]', () => {
      assert.equal(store.getCalibration('lemonade', 'qwen'), null);
    });

    it('saves and reads back a calibration, replacing the earlier one [unit]', () => {
      store.saveCalibration(cal);
      assert.deepEqual(store.getCalibration('lemonade', 'qwen'), cal);
      store.saveCalibration({ ...cal, timeoutMs: 60_000, largeTokensEstimated: true });
      assert.equal(store.getCalibration('lemonade', 'qwen')?.timeoutMs, 60_000);
      assert.equal(store.getCalibration('lemonade', 'qwen')?.largeTokensEstimated, true);
    });

    it('keeps models of one provider apart and deletes only the one asked for [unit]', () => {
      store.saveCalibration(cal);
      store.saveCalibration({ ...cal, model: 'other' });
      assert.equal(store.deleteCalibration('lemonade', 'qwen'), true);
      assert.equal(store.deleteCalibration('lemonade', 'qwen'), false);
      assert.notEqual(store.getCalibration('lemonade', 'other'), null);
    });
  });

  describe('running_at', () => {
    it('stores when a Batch and a Run began work, separate from when they were queued [unit]', () => {
      assert.equal(store.getBatch('b1')?.runningAt, null);
      store.markBatchRunning('b1', '2026-12-18T10:05:00Z');
      store.markBatchRunning('b1', '2026-12-18T10:09:00Z');
      assert.equal(store.getBatch('b1')?.runningAt, '2026-12-18T10:05:00Z');
      assert.notEqual(store.getBatch('b1')?.createdAt, store.getBatch('b1')?.runningAt);
    });

    it('records a Run starting once and keeps it through completion [unit]', () => {
      const r = run({ batchId: 'b1', startedAt: '2026-12-18T10:00:00Z' });
      store.createRun(r);
      assert.equal(store.findRuns()[0]?.runningAt, null);
      store.markRunRunning(r.runId, '2026-12-18T10:05:00Z');
      store.setRunStatus(r.runId, 'complete', '2026-12-18T10:08:00Z');
      const [got] = store.findRuns();
      assert.equal(got?.status, 'complete');
      assert.equal(got?.runningAt, '2026-12-18T10:05:00Z');
      assert.equal(got?.startedAt, '2026-12-18T10:00:00Z');
    });
  });
});
