import { describe, it } from 'mocha';
import { expect } from 'chai';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { JUDGE_CHECK_CASES, type StoredJudgeCheck } from '@tkottke90/evaluations';
import { runJudgeCheck, type JudgeCheckDeps } from './judge-check-runner.js';

const identity = { provider: 'p', model: 'j' };

// A Judge model whose structured output answers per the statement it is asked
// about: `verdictFor(statement)` decides pass/fail.
function judgeModel(verdictFor: (prompt: string) => boolean | 'throw'): BaseChatModel {
  return {
    invoke: async () => undefined,
    withStructuredOutput: () => ({
      withRetry: () => ({
        invoke: async (prompt: unknown) => {
          const v = verdictFor(String(prompt));
          if (v === 'throw') throw new Error('malformed');
          return { criteria: [{ index: 1, passed: v, reason: 'r' }] };
        },
      }),
    }),
  } as unknown as BaseChatModel;
}

function deps(model: BaseChatModel) {
  const saved = new Map<string, StoredJudgeCheck>();
  let built = 0;
  const d: JudgeCheckDeps = {
    store: {
      getJudgeCheck: (key, warn) => {
        const hit = saved.get(key);
        return hit ? { ...hit, warn: hit.agreed < warn } : null;
      },
      saveJudgeCheck: (key, j, r, at) =>
        void saved.set(key, { ...r, provider: j.provider, model: j.model, checkedAt: at }),
    },
    buildJudge: () => {
      built++;
      return model;
    },
    withSlot: (_p, fn) => fn(),
    now: () => 'now',
  };
  return { d, saved, built: () => built };
}

// Answers correctly by matching both statement and answer (statements repeat
// across cases; the answer is what differs).
const correct = (prompt: string): boolean => {
  const c = JUDGE_CHECK_CASES.find(
    (x) => prompt.includes(x.statement) && prompt.includes(`Actual output: ${x.answer}`),
  );
  return c ? c.expected : false;
};

describe('runJudgeCheck', () => {
  it('reports full agreement and no warning for a Judge that answers correctly [orchestration]', async () => {
    const { d } = deps(judgeModel(correct));
    const r = await runJudgeCheck(identity, d);
    expect(r.agreed).to.equal(6);
    expect(r.warn).to.equal(false);
  });

  it('caches the result and does not call the Judge again [orchestration]', async () => {
    const { d, built } = deps(judgeModel(correct));
    await runJudgeCheck(identity, d);
    await runJudgeCheck(identity, d);
    expect(built()).to.equal(1);
  });

  it('re-runs when forced [orchestration]', async () => {
    const { d, built } = deps(judgeModel(correct));
    await runJudgeCheck(identity, d);
    await runJudgeCheck(identity, d, { force: true });
    expect(built()).to.equal(2);
  });

  it('warns for a Judge that always says pass, which agrees on only half [orchestration]', async () => {
    const r = await runJudgeCheck(identity, deps(judgeModel(() => true)).d);
    expect(r.agreed).to.equal(3);
    expect(r.warn).to.equal(true);
  });

  it('counts a Judge that errors as disagreeing instead of throwing [orchestration]', async () => {
    const r = await runJudgeCheck(identity, deps(judgeModel(() => 'throw')).d);
    expect(r.agreed).to.equal(0);
    expect(r.disagreed).to.have.length(6);
  });

  it('saves the result under the Judge identity [orchestration]', async () => {
    const { d, saved } = deps(judgeModel(correct));
    await runJudgeCheck(identity, d);
    expect([...saved.values()][0]).to.include({ provider: 'p', model: 'j', agreed: 6 });
  });
});
