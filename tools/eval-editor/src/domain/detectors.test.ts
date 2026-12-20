import { expect } from 'chai';
import {
  applyRandomSample,
  detectFlags,
  DETECTOR_LABELS,
  LOOP_REPEAT_THRESHOLD,
} from './detectors.js';
import type { ThreadDetail } from './thread-types.js';
import type { IndexEntry } from './threads.js';
import { TestTypes } from '../test-support/tags.js';

const thread = (messages: ThreadDetail['messages']): ThreadDetail => ({
  id: 't',
  title: 'T',
  messages,
});
const user = { id: 'u', kind: 'user', seq: 1, content: 'hi' };
const call = (seq: number, args: Record<string, unknown> = { url: 'x' }) => ({
  id: `c${seq}`,
  kind: 'tool_call',
  seq,
  toolName: 'web_fetch',
  inputs: args,
  outputs: 'ok',
});

describe('detectFlags', () => {
  it(`flags a reply the user retried over ${TestTypes.UNIT}`, () => {
    const flags = detectFlags(
      thread([
        user,
        { id: 'a1', kind: 'assistant', seq: 2, status: 'error', superseded: true },
        { id: 'a2', kind: 'assistant', seq: 3, status: 'done', retryOf: 'a1' },
      ]),
    );
    expect(flags).to.include('retried-reply');
  });

  it(`flags an assistant reply that ended in error ${TestTypes.UNIT}`, () => {
    expect(
      detectFlags(thread([user, { id: 'a', kind: 'assistant', seq: 2, status: 'error' }])),
    ).to.deep.equal(['model-error']);
  });

  it(`does not flag a clean thread ${TestTypes.UNIT}`, () => {
    expect(
      detectFlags(thread([user, { id: 'a', kind: 'assistant', seq: 2, status: 'done' }])),
    ).to.deep.equal([]);
  });

  it(`flags the loop guard's continue-or-stop prompt ${TestTypes.UNIT}`, () => {
    const flags = detectFlags(
      thread([
        user,
        {
          id: 'h',
          kind: 'hitl_prompt',
          seq: 2,
          choices: ['Continue working', 'Stop and summarize what you have done so far'],
        },
      ]),
    );
    expect(flags).to.deep.equal(['loop-guard']);
  });

  it(`ignores an ordinary question prompt ${TestTypes.UNIT}`, () => {
    expect(
      detectFlags(thread([user, { id: 'h', kind: 'hitl_prompt', seq: 2, choices: ['Yes', 'No'] }])),
    ).to.deep.equal([]);
  });

  it(`flags the same tool call repeated back to back ${TestTypes.UNIT}`, () => {
    const calls = Array.from({ length: LOOP_REPEAT_THRESHOLD }, (_, i) => call(i + 2));
    expect(detectFlags(thread([user, ...calls]))).to.deep.equal(['loop-guard']);
  });

  it(`does not flag repeated calls with different arguments ${TestTypes.UNIT}`, () => {
    const calls = Array.from({ length: LOOP_REPEAT_THRESHOLD }, (_, i) =>
      call(i + 2, { url: `u${i}` }),
    );
    expect(detectFlags(thread([user, ...calls]))).to.deep.equal([]);
  });

  it(`does not flag identical calls separated by another call ${TestTypes.UNIT}`, () => {
    const calls = [call(2), call(3), call(4, { url: 'other' }), call(5), call(6)];
    expect(detectFlags(thread([user, ...calls]))).to.deep.equal([]);
  });

  it(`has a human label for every flag it can raise ${TestTypes.UNIT}`, () => {
    for (const kind of ['retried-reply', 'model-error', 'loop-guard', 'random-sample'] as const)
      expect(DETECTOR_LABELS[kind]).to.be.a('string').and.not.equal('');
  });
});

const entry = (id: string, model: string | null, flags: IndexEntry['flags'] = []): IndexEntry => ({
  id,
  source: 's',
  title: id,
  updatedAt: 'u',
  fetchedAt: 'f',
  provider: null,
  model,
  review: { status: 'pending' },
  flags,
});

describe('applyRandomSample', () => {
  const many = (model: string, n: number) =>
    Array.from({ length: n }, (_, i) => entry(`${model}-${i}`, model));

  it(`picks the requested number per model ${TestTypes.UNIT}`, () => {
    const out = applyRandomSample([...many('a', 10), ...many('b', 10)], { perModel: 2, seed: 'x' });
    const picked = (m: string) =>
      out.filter((e) => e.model === m && e.flags.includes('random-sample')).length;
    expect([picked('a'), picked('b')]).to.deep.equal([2, 2]);
  });

  it(`picks the same threads every time for the same seed ${TestTypes.UNIT}`, () => {
    const input = many('a', 20);
    const ids = (seed: string) =>
      applyRandomSample(input, { perModel: 3, seed })
        .filter((e) => e.flags.includes('random-sample'))
        .map((e) => e.id);
    expect(ids('x')).to.deep.equal(ids('x'));
  });

  it(`picks different threads for a different seed ${TestTypes.UNIT}`, () => {
    const input = many('a', 30);
    const ids = (seed: string) =>
      applyRandomSample(input, { perModel: 3, seed })
        .filter((e) => e.flags.includes('random-sample'))
        .map((e) => e.id);
    expect(ids('x')).to.not.deep.equal(ids('y'));
  });

  it(`clears an earlier sample flag that is no longer picked ${TestTypes.UNIT}`, () => {
    const input = many('a', 10).map((e) => ({ ...e, flags: ['random-sample' as const] }));
    const out = applyRandomSample(input, { perModel: 1, seed: 'x' });
    expect(out.filter((e) => e.flags.includes('random-sample'))).to.have.length(1);
  });

  it(`keeps other flags and puts threads with no model in one stratum ${TestTypes.UNIT}`, () => {
    const out = applyRandomSample([entry('x', null, ['model-error']), entry('y', null)], {
      perModel: 5,
      seed: 's',
    });
    expect(out[0]?.flags).to.have.members(['model-error', 'random-sample']);
  });
});
