import { EventEmitter } from 'node:events';
import { expect } from 'chai';
import { runForm, startRun, type ListProviders, type StartRunDeps } from './run.js';
import { createRunManager, type RunChild, type SpawnSpec } from '../integrations/run-process.js';
import { seedStore } from '../test-support/seed.js';
import { makeCapability, makeEval, makeUnassignedEval } from '../test-support/fixtures.js';
import { TestTypes } from '../test-support/tags.js';

const providers: ListProviders = async () => [{ name: 'ollama', defaultModel: 'qwen3' }];

async function deps(
  data: Parameters<typeof seedStore>[0],
  overrides: Partial<StartRunDeps> = {},
): Promise<StartRunDeps & { spawned: SpawnSpec[] }> {
  const spawned: SpawnSpec[] = [];
  let n = 0;
  const manager = createRunManager({
    spawn: (spec) => {
      spawned.push(spec);
      const child = Object.assign(new EventEmitter(), {
        stdout: new EventEmitter(),
        stderr: new EventEmitter(),
        kill: () => true,
      });
      return child as unknown as RunChild;
    },
    now: () => new Date('2026-12-20T00:00:00Z'),
    newId: () => `run-${++n}`,
  });
  return {
    store: await seedStore(data),
    manager,
    listProviders: providers,
    runner: { command: 'npx', args: ['tsx', 'bin/eval-run.ts'] },
    dataDir: '/data',
    spawned,
    ...overrides,
  };
}

const data = {
  capabilities: [makeCapability({ id: 'c', trials: 2 }), makeCapability({ id: 'd', trials: 4 })],
  evals: [
    makeEval({ id: 'a', capability: 'c' }),
    makeEval({ id: 'b', capability: 'd' }),
    makeUnassignedEval({ id: 'free' }),
  ],
};

describe('runForm', () => {
  it(`counts the scenarios each target will run using the capability's trials ${TestTypes.UNIT}`, async () => {
    const d = await deps(data);
    const view = await runForm(d.store, d.manager, providers);
    expect(view.targets.map((t) => [t.id, t.evals, t.scenarios])).to.deep.equal([
      ['c', 1, 2],
      ['d', 1, 4],
    ]);
    // Unassigned evals run with the default trial count.
    expect(view.unassigned).to.deep.equal({ evals: 1, scenarios: 3 });
    expect(view.total).to.deep.equal({ evals: 3, scenarios: 9 });
  });

  it(`shows the provider error instead of failing the page ${TestTypes.UNIT}`, async () => {
    const d = await deps(data);
    const view = await runForm(d.store, d.manager, async () => {
      throw new Error('config.yaml is missing');
    });
    expect(view.providers).to.deep.equal([]);
    expect(view.providersError).to.equal('config.yaml is missing');
  });
});

describe('startRun', () => {
  it(`spawns the runner with an argument list and the chosen flags ${TestTypes.ORCHESTRATION}`, async () => {
    const d = await deps(data);
    const result = await startRun(d, { provider: 'ollama', capability: 'c' });
    expect(result).to.deep.equal({ ok: true, runId: 'run-1' });
    expect(d.spawned[0]).to.deep.equal({
      command: 'npx',
      args: [
        'tsx',
        'bin/eval-run.ts',
        '--provider',
        'ollama',
        '--data-dir',
        '/data',
        '--run-id',
        'run-1',
        '--capability',
        'c',
      ],
    });
  });

  it(`omits --capability when running everything ${TestTypes.UNIT}`, async () => {
    const d = await deps(data);
    await startRun(d, { provider: 'ollama', capability: '' });
    expect(d.spawned[0]?.args).to.not.include('--capability');
  });

  it(`refuses a provider the runner did not list ${TestTypes.UNIT}`, async () => {
    const d = await deps(data);
    const result = await startRun(d, { provider: 'ollama; rm -rf /', capability: '' });
    expect(result.ok).to.equal(false);
    expect(d.spawned).to.deep.equal([]);
  });

  it(`refuses a capability id that could escape or does not exist ${TestTypes.UNIT}`, async () => {
    const d = await deps(data);
    for (const capability of ['../x', 'nope', '--flag']) {
      const result = await startRun(d, { provider: 'ollama', capability });
      expect(result.ok, capability).to.equal(false);
    }
    expect(d.spawned).to.deep.equal([]);
  });

  it(`refuses when there is nothing to run ${TestTypes.UNIT}`, async () => {
    const d = await deps({ capabilities: [makeCapability({ id: 'empty' })], evals: [] });
    const result = await startRun(d, { provider: 'ollama', capability: 'empty' });
    expect(result.ok).to.equal(false);
    if (!result.ok) expect(result.error).to.contain('No evals found in /data/evals');
  });

  it(`names eval files that failed to load rather than saying there are none ${TestTypes.UNIT}`, async () => {
    const d = await deps({
      capabilities: [makeCapability({ id: 'c' })],
      files: { '/data/evals/broken.yaml': 'id: [unclosed' },
    });
    const result = await startRun(d, { provider: 'ollama', capability: '' });
    expect(result.ok).to.equal(false);
    if (!result.ok) expect(result.error).to.contain('failed to load (broken)');
  });

  it(`refuses a second run while one is active ${TestTypes.UNIT}`, async () => {
    const d = await deps(data);
    await startRun(d, { provider: 'ollama', capability: '' });
    const second = await startRun(d, { provider: 'ollama', capability: '' });
    expect(second.ok).to.equal(false);
    expect(d.spawned).to.have.length(1);
  });

  it(`refuses before running when an eval cannot be turned into scenarios ${TestTypes.UNIT}`, async () => {
    const bad = makeEval({
      id: 'bad',
      capability: 'c',
      input: [{ kind: 'tool', tool: 't', args: {}, result: null }],
    });
    const d = await deps({ capabilities: data.capabilities, evals: [bad] });
    const result = await startRun(d, { provider: 'ollama', capability: '' });
    expect(result.ok).to.equal(false);
    expect(d.spawned).to.deep.equal([]);
  });

  it(`reports a provider listing failure ${TestTypes.UNIT}`, async () => {
    const d = await deps(data, {
      listProviders: async () => {
        throw new Error('runner crashed');
      },
    });
    expect(await startRun(d, { provider: 'ollama', capability: '' })).to.deep.equal({
      ok: false,
      error: 'runner crashed',
    });
  });
});
