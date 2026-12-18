import { describe, it, beforeEach, afterEach } from 'mocha';
import { expect } from 'chai';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase, type SqliteDatabase } from '@tkottke90/llm-common-types/db';
import {
  CAPABILITY_IDS,
  UserEvaluationsStore,
  candidateKey,
  type BuiltInCatalog,
  type CandidateIdentity,
  type TrialResult,
} from '@tkottke90/evaluations';
import { parse } from 'yaml';
import {
  EXPORT_FORMAT,
  EXPORT_FORMAT_VERSION,
  compareHandler,
  deleteCandidateHandler,
  deleteReportHandler,
  exportReportHandler,
  getReportHandler,
  getTrialDetailsHandler,
  leaderboardHandler,
  listReportsHandler,
  type ReportHandlerDeps,
} from './evaluation-reports.handlers.js';

let dir: string;
let db: SqliteDatabase;
let store: UserEvaluationsStore;
let currentSkillHash: string | null;

const catalog = {
  version: '4',
  evaluations: CAPABILITY_IDS.map((capability) => ({
    id: `ev-${capability}`,
    name: capability,
    purpose: 'p',
    capability,
    scenarios: [],
  })),
} as unknown as BuiltInCatalog;

const candidate = (model = 'm'): CandidateIdentity => ({
  provider: 'local',
  model,
  temperature: null,
  topP: null,
  topK: null,
  repeatPenalty: null,
  numCtx: null,
});

const deps = (): ReportHandlerDeps => ({
  store,
  getCatalog: () => catalog,
  currentSkillContentHash: async () => currentSkillHash,
});

let counter = 0;
// One complete Built-In Report: a Run per Capability with the given Trials.
function seedReport(
  setupKey: string,
  results: TrialResult[],
  o: { model?: string; startedAt?: string; details?: unknown } = {},
): void {
  const batchId = `batch-${setupKey}`;
  store.createBatch({ batchId, createdAt: o.startedAt ?? '2026-12-01T00:00:00Z' });
  CAPABILITY_IDS.forEach((capability, position) => {
    const runId = `run-${setupKey}-${capability}`;
    store.createRun({
      runId,
      batchId,
      position,
      evaluationId: `ev-${capability}`,
      capability,
      candidate: candidate(o.model),
      judge: null,
      evaluationContentHash: 'h',
      setupKey,
      skillContentHash: null,
      catalogVersion: '4',
      trialsPerScenario: results.length,
      startedAt: o.startedAt ?? '2026-12-01T00:00:00Z',
    });
    results.forEach((result, i) =>
      store.appendTrial(runId, {
        trialId: `t-${++counter}`,
        scenarioId: 's1',
        trialNumber: i + 1,
        result,
        ...(result === 'failed' && o.details !== undefined ? { details: o.details } : {}),
      }),
    );
    store.setRunStatus(
      runId,
      'complete',
      (o.startedAt ?? '2026-12-01T00:00:00Z').replace('T00:00', 'T00:10'),
    );
  });
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'eval-reports-'));
  db = openDatabase(join(dir, 'test.db'));
  store = new UserEvaluationsStore(db);
  currentSkillHash = null;
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('leaderboardHandler', () => {
  it('has one row per Candidate [unit]', () => {
    seedReport('a', ['passed', 'passed']);
    seedReport('b', ['passed', 'failed'], { model: 'other' });
    const out = leaderboardHandler(deps());
    expect(out.ok && out.data.map((r) => r.candidate.model).sort()).to.deep.equal(['m', 'other']);
  });

  it('is empty when nothing has run [unit]', () => {
    expect(leaderboardHandler(deps())).to.deep.equal({ ok: true, data: [] });
  });
});

describe('listReportsHandler', () => {
  it('lists Reports newest first [unit]', () => {
    seedReport('old', ['passed'], { startedAt: '2026-12-01T00:00:00Z' });
    seedReport('new', ['passed'], { startedAt: '2026-12-05T00:00:00Z', model: 'x' });
    const out = listReportsHandler(deps());
    expect(out.ok && out.data.map((r) => r.setupKey)).to.deep.equal(['new', 'old']);
  });
});

describe('getReportHandler', () => {
  it('answers 404 for an unknown Setup Key [unit]', async () => {
    expect(await getReportHandler(deps(), 'nope')).to.deep.include({ ok: false, status: 404 });
  });

  it('returns the Report, a headline sentence and the Trial matrix [unit]', async () => {
    seedReport('a', ['passed', 'passed', 'passed']);
    const out = await getReportHandler(deps(), 'a');
    expect(out.ok && out.data.report.complete).to.equal(true);
    expect(out.ok && out.data.headline)
      .to.be.a('string')
      .and.not.equal('');
    expect(out.ok && out.data.scenarios).to.have.length(CAPABILITY_IDS.length);
    expect(out.ok && out.data.scenarios[0]!.trials.map((t) => t.result)).to.deep.equal([
      'passed',
      'passed',
      'passed',
    ]);
  });

  it('gives no lever for a Capability that works well [unit]', async () => {
    seedReport('a', ['passed', 'passed', 'passed']);
    const out = await getReportHandler(deps(), 'a');
    expect(out.ok && out.data.levers).to.deep.equal([]);
  });

  it('names the dominant failure mode of a Capability that fails every time [unit]', async () => {
    seedReport('a', ['failed', 'failed', 'failed'], {
      details: { expectedTool: 'wiki_search', toolCalled: null, calledTools: [] },
    });
    const out = await getReportHandler(deps(), 'a');
    const lever = out.ok ? out.data.levers.find((l) => l.capability === 'calls_tools') : undefined;
    expect(lever?.failure).to.equal('no_tool_call');
    expect(lever?.sentence).to.contain('fails every time');
  });

  it('tells a prose question apart from a missing tool call [unit]', async () => {
    seedReport('a', ['failed', 'failed', 'failed'], {
      details: { expectedTool: 'ask_user', calledTools: [], proseQuestion: { raw: 'which?' } },
    });
    const out = await getReportHandler(deps(), 'a');
    expect(out.ok && out.data.levers[0]!.failure).to.equal('prose_question');
  });

  it('reads a failed Trial that stored no details as an unclassified failure, not an error [unit]', async () => {
    seedReport('a', ['failed', 'failed', 'failed']);
    const out = await getReportHandler(deps(), 'a');
    expect(out.ok && out.data.levers[0]!.failure).to.equal('other');
  });

  it('flags a regression against the previous complete Report of the same Candidate [unit]', async () => {
    seedReport('before', ['passed', 'passed', 'passed', 'passed'], {
      startedAt: '2026-12-01T00:00:00Z',
    });
    seedReport('after', ['failed', 'failed', 'failed', 'failed'], {
      startedAt: '2026-12-02T00:00:00Z',
    });
    const out = await getReportHandler(deps(), 'after');
    expect(out.ok && out.data.regression?.previous.setupKey).to.equal('before');
  });

  it('marks a skill Report as changed when the skill no longer hashes the same [unit]', async () => {
    store.createBatch({ batchId: 'b', createdAt: '2026-12-01T00:00:00Z' });
    store.createRun({
      runId: 'r',
      batchId: 'b',
      position: 0,
      evaluationId: 'skill:mine',
      capability: null,
      candidate: candidate(),
      judge: null,
      evaluationContentHash: 'h',
      setupKey: 'sk',
      skillContentHash: 'old-hash',
      catalogVersion: '4',
      trialsPerScenario: 1,
      startedAt: '2026-12-01T00:00:00Z',
    });
    currentSkillHash = 'new-hash';
    expect((await getReportHandler(deps(), 'sk')).ok && true).to.equal(true);
    const changed = await getReportHandler(deps(), 'sk');
    expect(changed.ok && changed.data.skillChanged).to.equal(true);
    currentSkillHash = 'old-hash';
    const same = await getReportHandler(deps(), 'sk');
    expect(same.ok && same.data.skillChanged).to.equal(false);
    currentSkillHash = null;
    const gone = await getReportHandler(deps(), 'sk');
    expect(gone.ok && gone.data.skillChanged, 'a deleted skill is unknown, not changed').to.equal(
      null,
    );
  });

  it('has no skillChanged for a Built-In Report [unit]', async () => {
    seedReport('a', ['passed']);
    const out = await getReportHandler(deps(), 'a');
    expect(out.ok && out.data.skillChanged).to.equal(null);
  });
});

describe('compareHandler', () => {
  it('compares two Reports [unit]', () => {
    seedReport('a', ['passed', 'passed']);
    seedReport('b', ['failed', 'failed'], { model: 'other' });
    const out = compareHandler(deps(), 'a', 'b');
    expect(out.ok && out.data.capabilities).to.have.length(CAPABILITY_IDS.length);
  });

  it('answers 404 when either Report is missing or a key is absent [unit]', () => {
    seedReport('a', ['passed']);
    expect(compareHandler(deps(), 'a', 'nope')).to.deep.include({ ok: false, status: 404 });
    expect(compareHandler(deps(), 'nope', 'a')).to.deep.include({ ok: false, status: 404 });
    expect(compareHandler(deps(), 'a', undefined)).to.deep.include({ ok: false, status: 404 });
  });
});

describe('deleting Reports and Candidates', () => {
  it('deletes a Report by Setup Key and removes the Batch it leaves empty [unit]', () => {
    seedReport('a', ['passed']);
    expect(deleteReportHandler({ store }, 'a')).to.deep.equal({
      ok: true,
      data: { deleted: CAPABILITY_IDS.length },
    });
    expect(store.findRuns()).to.have.length(0);
    expect(store.getBatch('batch-a')).to.equal(null);
  });

  it('answers 404 when nothing matches [unit]', () => {
    expect(deleteReportHandler({ store }, 'nope')).to.deep.include({ ok: false, status: 404 });
    expect(deleteCandidateHandler({ store }, 'nope')).to.deep.include({ ok: false, status: 404 });
  });

  it('answers 409 while a matching Run is queued or running and deletes nothing [unit]', () => {
    seedReport('a', ['passed']);
    store.setRunStatus('run-a-calls_tools', 'running');
    expect(deleteReportHandler({ store }, 'a')).to.deep.include({
      ok: false,
      status: 409,
      code: 'run_in_progress',
    });
    expect(store.findRuns()).to.have.length(CAPABILITY_IDS.length);
  });

  it('deletes every Report of a Candidate and leaves other Candidates alone [unit]', () => {
    seedReport('a', ['passed']);
    seedReport('b', ['passed'], { model: 'other' });
    const out = deleteCandidateHandler({ store }, candidateKey(candidate()));
    expect(out.ok && out.data.deleted).to.equal(CAPABILITY_IDS.length);
    expect(store.findRuns().every((r) => r.candidate.model === 'other')).to.equal(true);
  });
});

describe('exportReportHandler', () => {
  const at = () => new Date('2026-12-18T10:00:00Z');

  it('answers 404 for an unknown Report [unit]', async () => {
    expect(await exportReportHandler(deps(), 'nope', at)).to.deep.include({ status: 404 });
  });

  it('writes YAML that parses back with the Report and its format marker [unit]', async () => {
    seedReport('a', ['passed', 'failed']);
    const out = await exportReportHandler(deps(), 'a', at);
    expect(out.ok).to.equal(true);
    if (!out.ok) return;
    const doc = parse(out.data.yaml);
    expect(doc.format).to.equal(EXPORT_FORMAT);
    expect(doc.formatVersion).to.equal(EXPORT_FORMAT_VERSION);
    expect(doc.exportedAt).to.equal('2026-12-18T10:00:00.000Z');
    expect(doc.report.setupKey).to.equal('a');
    expect(doc.headline).to.be.a('string');
  });

  it('includes what each Trial stored, only on the Trials that stored something [unit]', async () => {
    seedReport('a', ['failed', 'passed'], { details: { response: 'I will look' } });
    const out = await exportReportHandler(deps(), 'a', at);
    if (!out.ok) throw new Error('export failed');
    const trials = parse(out.data.yaml).scenarios[0].trials;
    expect(trials[0].details).to.deep.equal({ response: 'I will look' });
    expect(trials[1]).to.not.have.property('details');
  });

  it('keeps Trials of different Evaluations with the same Scenario id apart [unit]', async () => {
    seedReport('a', ['failed'], { details: { response: 'first' } });
    const out = await exportReportHandler(deps(), 'a', at);
    if (!out.ok) throw new Error('export failed');
    const rows = parse(out.data.yaml).scenarios as Array<{ evaluationId: string }>;
    expect(new Set(rows.map((r) => r.evaluationId)).size).to.equal(CAPABILITY_IDS.length);
  });

  it('names the file after the model and date, safe for any model name [unit]', async () => {
    seedReport('a', ['passed'], { model: 'Library/Qwen:7B Instruct' });
    const out = await exportReportHandler(deps(), 'a', at);
    expect(out.ok && out.data.filename).to.equal(
      'evaluation-library-qwen-7b-instruct-2026-12-18.yaml',
    );
  });

  it('warns in the file itself that responses are included [unit]', async () => {
    seedReport('a', ['passed']);
    const out = await exportReportHandler(deps(), 'a', at);
    expect(out.ok && out.data.yaml.startsWith('# ')).to.equal(true);
  });
});

describe('getTrialDetailsHandler', () => {
  it('returns each Trial of a Scenario with what it stored [unit]', () => {
    seedReport('a', ['failed', 'passed'], { details: { response: 'I will look' } });
    const out = getTrialDetailsHandler({ store }, 'a', 's1');
    expect(out.ok && out.data).to.have.length(CAPABILITY_IDS.length * 2);
    const failed = out.ok ? out.data.find((t) => t.result === 'failed') : undefined;
    expect(failed?.details).to.deep.equal({ response: 'I will look' });
    const passed = out.ok ? out.data.find((t) => t.result === 'passed') : undefined;
    expect(passed).to.not.have.property('details');
  });

  it('returns nothing for a Scenario that does not exist, and requires a Scenario id [unit]', () => {
    seedReport('a', ['passed']);
    expect(getTrialDetailsHandler({ store }, 'a', 'nope')).to.deep.equal({ ok: true, data: [] });
    expect(getTrialDetailsHandler({ store }, 'a', undefined)).to.deep.include({ status: 400 });
  });

  it('answers 404 for an unknown Report [unit]', () => {
    expect(getTrialDetailsHandler({ store }, 'nope', 's1')).to.deep.include({ status: 404 });
  });
});
