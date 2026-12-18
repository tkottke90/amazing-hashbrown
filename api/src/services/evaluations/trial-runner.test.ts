import { describe, it } from 'mocha';
import { expect } from 'chai';
import { runTrial, ScenarioInvalid } from './trial-runner.js';

const never = new AbortController().signal;

describe('runTrial', () => {
  it('maps a pass, a fail and an unscorable result [unit]', async () => {
    const run = (passed: boolean | null) =>
      runTrial({ execute: async () => ({ passed }), timeoutMs: 1000, signal: never });
    expect((await run(true)).result).to.equal('passed');
    expect((await run(false)).result).to.equal('failed');
    expect((await run(null)).result).to.equal('unscored');
  });

  it('passes usage and details through [unit]', async () => {
    const out = await runTrial({
      execute: async () => ({
        passed: true,
        usage: { inputTokens: 3, outputTokens: 4 },
        details: { a: 1 },
      }),
      timeoutMs: 1000,
      signal: never,
    });
    expect(out.usage).to.deep.equal({ inputTokens: 3, outputTokens: 4 });
    expect(out.details).to.deep.equal({ a: 1 });
  });

  it('retries once after a provider error and returns the second result [unit]', async () => {
    let calls = 0;
    const out = await runTrial({
      execute: async () => {
        calls++;
        if (calls === 1) throw new Error('boom');
        return { passed: true };
      },
      timeoutMs: 1000,
      signal: never,
    });
    expect(calls).to.equal(2);
    expect(out.result).to.equal('passed');
  });

  it('records errored/provider_error after the retry also throws [unit]', async () => {
    let calls = 0;
    const out = await runTrial({
      execute: async () => {
        calls++;
        throw new Error('429');
      },
      timeoutMs: 1000,
      signal: never,
    });
    expect(calls).to.equal(2);
    expect(out).to.include({ result: 'errored', errorKind: 'provider_error' });
  });

  it('records an invalid Scenario as errored/other without retrying [unit]', async () => {
    let calls = 0;
    const out = await runTrial({
      execute: async () => {
        calls++;
        throw new ScenarioInvalid('attached file is missing');
      },
      timeoutMs: 1000,
      signal: never,
    });
    expect(calls, 'a broken case will not heal on a retry').to.equal(1);
    expect(out).to.include({
      result: 'errored',
      errorKind: 'other',
      errorMessage: 'attached file is missing',
    });
  });

  it('records errored/timed_out when the call never settles in time [unit]', async () => {
    const out = await runTrial({
      execute: () => new Promise(() => undefined),
      timeoutMs: 20,
      signal: never,
    });
    expect(out).to.include({ result: 'errored', errorKind: 'timed_out' });
    expect(out.errorMessage, 'the message should say how long and where to change it').to.match(
      /No answer within .*Settings > Evaluations/,
    );
  });

  it('reports aborted without retrying when the Batch is stopped mid-call [unit]', async () => {
    const stop = new AbortController();
    let calls = 0;
    const pending = runTrial({
      execute: () => {
        calls++;
        return new Promise(() => undefined);
      },
      timeoutMs: 5000,
      signal: stop.signal,
    });
    setTimeout(() => stop.abort(), 10);
    const out = await pending;
    expect(out.aborted).to.equal(true);
    expect(calls).to.equal(1);
  });

  it('does not start work when already stopped [unit]', async () => {
    const stop = new AbortController();
    stop.abort();
    let calls = 0;
    const out = await runTrial({
      execute: async () => {
        calls++;
        return { passed: true };
      },
      timeoutMs: 1000,
      signal: stop.signal,
    });
    expect(out.aborted).to.equal(true);
    expect(calls).to.equal(0);
  });

  it('measures latency with the injected clock [unit]', async () => {
    let t = 1000;
    const out = await runTrial({
      execute: async () => {
        t += 250;
        return { passed: true };
      },
      timeoutMs: 1000,
      signal: never,
      now: () => t,
    });
    expect(out.latencyMs).to.equal(250);
  });
});
