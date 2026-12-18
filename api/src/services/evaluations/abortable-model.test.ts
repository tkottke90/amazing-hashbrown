import { expect } from 'chai';
import { withSignal } from './abortable-model.js';

enum TestTypes {
  UNIT = '[unit]',
}

// Records the call options it receives and hangs until that signal aborts,
// like a real request to a single-request server.
class FakeModel {
  seen: Array<{ signal?: AbortSignal; tag?: string }> = [];

  invoke(_input: unknown, options?: { signal?: AbortSignal; tag?: string }): Promise<string> {
    this.seen.push(options ?? {});
    return new Promise((resolve, reject) => {
      options?.signal?.addEventListener('abort', () => reject(new Error('aborted')), {
        once: true,
      });
      if (!options?.signal) resolve('ok');
    });
  }

  bindTools(): FakeModel {
    return this;
  }

  withStructuredOutput(): FakeModel {
    return this;
  }
}

describe('withSignal', () => {
  it(`passes the signal to invoke so aborting cancels the request ${TestTypes.UNIT}`, async () => {
    const model = new FakeModel();
    const controller = new AbortController();
    const call = withSignal(model, controller.signal).invoke('hi');
    controller.abort();
    let message = '';
    await call.catch((e: Error) => (message = e.message));
    expect(message, 'the in-flight call should have been rejected by the abort').to.equal(
      'aborted',
    );
  });

  it(`keeps the signal on a model returned by bindTools ${TestTypes.UNIT}`, async () => {
    const model = new FakeModel();
    const controller = new AbortController();
    const call = withSignal(model, controller.signal).bindTools().invoke('hi');
    controller.abort();
    let message = '';
    await call.catch((e: Error) => (message = e.message));
    expect(message).to.equal('aborted');
  });

  it(`keeps the signal on a model returned by withStructuredOutput ${TestTypes.UNIT}`, async () => {
    const model = new FakeModel();
    const controller = new AbortController();
    const call = withSignal(model, controller.signal).withStructuredOutput().invoke('hi');
    controller.abort();
    let message = '';
    await call.catch((e: Error) => (message = e.message));
    expect(message).to.equal('aborted');
  });

  it(`aborts when either the caller's signal or ours aborts ${TestTypes.UNIT}`, async () => {
    const model = new FakeModel();
    const ours = new AbortController();
    const theirs = new AbortController();
    const call = withSignal(model, ours.signal).invoke('hi', { signal: theirs.signal });
    theirs.abort();
    let message = '';
    await call.catch((e: Error) => (message = e.message));
    expect(message, 'the library runner has its own timeout signal that must still work').to.equal(
      'aborted',
    );
  });

  it(`preserves the other call options ${TestTypes.UNIT}`, async () => {
    const model = new FakeModel();
    const controller = new AbortController();
    const call = withSignal(model, controller.signal).invoke('hi', { tag: 'x' });
    controller.abort();
    await call.catch(() => undefined);
    expect(model.seen[0]?.tag).to.equal('x');
  });
});
