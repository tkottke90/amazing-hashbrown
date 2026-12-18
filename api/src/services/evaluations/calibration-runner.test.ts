import { describe, it } from 'mocha';
import { expect } from 'chai';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { AIMessage } from '@langchain/core/messages';
import type { Calibration } from '@tkottke90/evaluations';
import { CalibrationRunner, type CalibrationDeps } from './calibration-runner.js';

// A clock that advances by the duration each call is told to take.
function fixture(
  over: {
    durations?: number[];
    failAt?: number;
    usage?: boolean;
    numCtx?: number | null;
    hang?: boolean;
  } = {},
) {
  const calls: Array<{ input: unknown; aborted: () => boolean }> = [];
  const saved: Calibration[] = [];
  let t = 0;
  const durations = over.durations ?? [100_000, 2_000, 40_000, 130_000];
  const model = {
    invoke: (input: unknown, options?: { signal?: AbortSignal }) => {
      const index = calls.length;
      calls.push({ input, aborted: () => options?.signal?.aborted === true });
      if (over.hang) {
        return new Promise((_res, rej) =>
          options?.signal?.addEventListener('abort', () => rej(new Error('aborted'))),
        );
      }
      if (index === over.failAt) return Promise.reject(new Error('boom'));
      t += durations[index] ?? 0;
      const reply = new AIMessage({ content: 'ok' });
      if (over.usage)
        reply.usage_metadata = { input_tokens: 31_000, output_tokens: 5, total_tokens: 31_005 };
      return Promise.resolve(reply);
    },
  } as unknown as BaseChatModel;
  const deps: CalibrationDeps = {
    store: { saveCalibration: (c) => void saved.push(c) },
    buildModel: () => model,
    numCtx: () => over.numCtx ?? null,
    systemPrompt: () => 'harness prompt',
    withSlot: (_p, fn) => fn(),
    now: () => '2026-12-18T00:00:00Z',
    clock: () => t,
  };
  return { runner: new CalibrationRunner(deps), calls, saved };
}

describe('CalibrationRunner', () => {
  it('warms up, then times a tiny, a normal and a large call in that order [orchestration]', async () => {
    const { runner, calls } = fixture();
    const started = runner.start('lemonade', 'qwen');
    if (!started.started) throw new Error('should start');
    await started.done;
    expect(calls).to.have.length(4);
    expect(calls[1]!.input, 'the second call is the tiny prompt').to.equal(
      'Reply with the single word: ready',
    );
    expect(Array.isArray(calls[2]!.input), 'the third is the normal conversation').to.equal(true);
    expect(
      (calls[3]!.input as unknown[]).length,
      'the fourth is a long conversation',
    ).to.be.greaterThan(20);
  });

  it('stores each timing and a limit derived from normal and large, not the cold load [orchestration]', async () => {
    const { runner, saved } = fixture();
    const started = runner.start('lemonade', 'qwen');
    if (!started.started) throw new Error('should start');
    const out = await started.done;
    expect(out.ok).to.equal(true);
    expect(saved[0]).to.include({
      tinyMs: 2_000,
      normalMs: 40_000,
      largeMs: 130_000,
      coldLoadMs: 100_000,
      timeoutMs: 210_000, // max(40s x 4, 130s x 1.5) = 195 s, rounded up to 30 s
    });
  });

  it('reports the provider token count for the large call, else marks it estimated [orchestration]', async () => {
    const a = fixture({ usage: true });
    const sa = a.runner.start('p', 'm');
    if (sa.started) await sa.done;
    expect(a.saved[0]).to.include({ largeTokens: 31_000, largeTokensEstimated: false });
    const b = fixture();
    const sb = b.runner.start('p', 'm');
    if (sb.started) await sb.done;
    expect(b.saved[0]!.largeTokensEstimated).to.equal(true);
  });

  it('stores nothing and names the step when a call fails [orchestration]', async () => {
    const { runner, saved } = fixture({ failAt: 3 });
    const started = runner.start('lemonade', 'qwen');
    if (!started.started) throw new Error('should start');
    const out = await started.done;
    expect(out).to.include({ ok: false, step: 'large', stopped: false });
    expect(saved).to.have.length(0);
    expect(runner.lastFailure('lemonade', 'qwen')?.step).to.equal('large');
    expect(runner.running()).to.equal(null);
  });

  it('refuses a second calibration while one is running [orchestration]', async () => {
    const { runner } = fixture({ hang: true });
    const first = runner.start('p', 'm');
    expect(runner.start('p', 'other')).to.deep.equal({ started: false });
    runner.stop();
    if (first.started) await first.done;
  });

  it('Stop cancels the call in flight and is not recorded as a failure [orchestration]', async () => {
    const { runner, calls } = fixture({ hang: true });
    const started = runner.start('p', 'm');
    if (!started.started) throw new Error('should start');
    await new Promise((r) => setTimeout(r, 5));
    expect(runner.running()?.step).to.equal('warming_up');
    expect(runner.stop()).to.equal(true);
    const out = await started.done;
    expect(out).to.include({ ok: false, stopped: true });
    expect(calls[0]!.aborted(), 'the model request itself was cancelled').to.equal(true);
    expect(runner.lastFailure('p', 'm')).to.equal(null);
    expect(runner.stop()).to.equal(false);
  });
});
