import { describe, it } from 'mocha';
import { expect } from 'chai';
import type { JudgeIdentity, StoredJudgeCheck } from '@tkottke90/evaluations';
import type { AnyProviderConfig } from '../../config/env.js';
import {
  getJudgeCheckHandler,
  runJudgeCheckHandler,
  type JudgeCheckHandlerDeps,
} from './evaluation-judge-checks.handlers.js';

const result: StoredJudgeCheck = {
  provider: 'cloud',
  model: 'j',
  agreed: 6,
  total: 6,
  warn: false,
  disagreed: [],
  checkedAt: '2026-12-17T00:00:00Z',
};

function makeDeps(calls: Array<{ identity: JudgeIdentity; force?: boolean }> = []) {
  const deps: JudgeCheckHandlerDeps = {
    store: { getJudgeCheck: () => null },
    providerConfig: (name) => (name === 'cloud' ? ({ name } as AnyProviderConfig) : undefined),
    checkJudge: async (identity, options) => {
      calls.push({ identity, force: options.force });
      return result;
    },
  };
  return deps;
}

describe('runJudgeCheckHandler', () => {
  it('runs the check for a known provider and passes force through [unit]', async () => {
    const calls: Array<{ identity: JudgeIdentity; force?: boolean }> = [];
    const out = await runJudgeCheckHandler(makeDeps(calls), {
      judge: { provider: 'cloud', model: 'j' },
      force: true,
    });
    expect(out).to.deep.equal({ ok: true, data: result });
    expect(calls).to.deep.equal([{ identity: { provider: 'cloud', model: 'j' }, force: true }]);
  });

  it('rejects an unknown provider before calling any model [unit]', async () => {
    const calls: Array<{ identity: JudgeIdentity; force?: boolean }> = [];
    const out = await runJudgeCheckHandler(makeDeps(calls), {
      judge: { provider: 'nope', model: 'j' },
    });
    expect(out).to.deep.include({ ok: false, status: 400 });
    expect(calls).to.have.length(0);
  });

  it('rejects a malformed body [unit]', async () => {
    for (const bad of [
      {},
      { judge: { provider: 'cloud' } },
      { judge: { provider: 'cloud', model: 'j' }, x: 1 },
    ]) {
      expect(await runJudgeCheckHandler(makeDeps(), bad)).to.deep.include({
        ok: false,
        status: 400,
      });
    }
  });
});

describe('getJudgeCheckHandler', () => {
  it('returns null for a Judge never checked, without running anything [unit]', () => {
    expect(getJudgeCheckHandler(makeDeps(), 'cloud', 'j')).to.deep.equal({
      ok: true,
      data: { check: null },
    });
  });

  it('requires both provider and model [unit]', () => {
    expect(getJudgeCheckHandler(makeDeps(), 'cloud', undefined)).to.deep.include({
      ok: false,
      status: 400,
    });
  });
});
