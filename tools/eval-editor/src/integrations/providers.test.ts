import { expect } from 'chai';
import { TestTypes } from '../test-support/tags.js';
import { createProviderLister, parseProviderList, parseRunnerCommand } from './providers.js';

const fallback = { command: 'npx', args: ['tsx', 'bin/eval-run.ts'] };

describe('parseRunnerCommand', () => {
  it(`splits a command line into a command and its arguments ${TestTypes.UNIT}`, () => {
    expect(parseRunnerCommand('npx tsx e2e/lib/stub.ts', fallback)).to.deep.equal({
      command: 'npx',
      args: ['tsx', 'e2e/lib/stub.ts'],
    });
  });

  it(`uses the default when the variable is unset or blank ${TestTypes.UNIT}`, () => {
    expect(parseRunnerCommand(undefined, fallback)).to.deep.equal(fallback);
    expect(parseRunnerCommand('   ', fallback)).to.deep.equal(fallback);
  });
});

describe('parseProviderList', () => {
  it(`reads the last line, ignoring anything printed before it ${TestTypes.UNIT}`, () => {
    const out = `warming up\n${JSON.stringify([{ name: 'ollama', defaultModel: 'qwen3' }])}\n`;
    expect(parseProviderList(out)).to.deep.equal([
      { name: 'ollama', defaultModel: 'qwen3', models: ['qwen3'] },
    ]);
  });

  it(`keeps the listed models and always offers the default first ${TestTypes.UNIT}`, () => {
    const out = JSON.stringify([{ name: 'p', defaultModel: 'b', models: ['a', 'b', 'c'] }]);
    expect(parseProviderList(out)[0]?.models).to.deep.equal(['a', 'b', 'c']);
    const missing = JSON.stringify([{ name: 'p', defaultModel: 'z', models: ['a'] }]);
    expect(parseProviderList(missing)[0]?.models).to.deep.equal(['z', 'a']);
  });

  it(`rejects a models field that is not a list of names ${TestTypes.UNIT}`, () => {
    const out = JSON.stringify([{ name: 'p', defaultModel: 'a', models: [1] }]);
    expect(() => parseProviderList(out)).to.throw('provider list');
  });

  it(`rejects empty output, non-JSON and the wrong shape with a plain message ${TestTypes.UNIT}`, () => {
    for (const out of ['', 'oops', '{"name":"x"}', '[{"name":""}]']) {
      expect(() => parseProviderList(out), out).to.throw('provider list');
    }
  });
});

describe('createProviderLister', () => {
  const answer = JSON.stringify([{ name: 'a', defaultModel: 'm' }]);

  it(`asks the runner with --list-providers appended ${TestTypes.ORCHESTRATION}`, async () => {
    const seen: string[][] = [];
    const list = createProviderLister({
      runner: fallback,
      exec: async (spec) => (seen.push(spec.args), answer),
      now: () => 0,
    });
    await list();
    expect(seen[0]).to.deep.equal(['tsx', 'bin/eval-run.ts', '--list-providers']);
  });

  it(`reuses a good answer within the cache window, then asks again ${TestTypes.UNIT}`, async () => {
    let calls = 0;
    let now = 0;
    const list = createProviderLister({
      runner: fallback,
      exec: async () => (calls++, answer),
      now: () => now,
      ttlMs: 1000,
    });
    await list();
    now = 500;
    await list();
    expect(calls).to.equal(1);
    now = 1500;
    await list();
    expect(calls).to.equal(2);
  });

  it(`does not cache a failure ${TestTypes.UNIT}`, async () => {
    let calls = 0;
    const list = createProviderLister({
      runner: fallback,
      exec: async () => {
        calls++;
        if (calls === 1) throw new Error('boom');
        return answer;
      },
      now: () => 0,
    });
    let first: unknown;
    await list().catch((e) => (first = e));
    expect(first).to.be.instanceOf(Error);
    expect(await list()).to.have.length(1);
  });
});
