// A stand-in for bin/eval-run.ts that speaks the same protocol and writes a report through the
// same store, with no model. Which evals pass depends on the provider, so two runs differ:
//   stub-good passes every trial; stub-weak fails every eval that expects a tool call.
// STUB_TRIAL_MS sets how long each trial takes (default 300) so a test can cancel mid-run.
import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import { createStore } from '../../tools/eval-editor/src/domain/store.js';
import { nodeFileSystem } from '../../tools/eval-editor/src/domain/fs.js';
import { contentHash } from '../../tools/eval-editor/src/domain/hash.js';
import { toScenarios, trialsFor } from '../../tools/eval-editor/src/runner/adapter.js';
import { runTrials } from '../../tools/eval-editor/src/runner/run-loop.js';
import { buildReport, computeDataHash } from '../../tools/eval-editor/src/runner/report.js';

const PROVIDERS = [
  {
    name: 'stub-good',
    defaultModel: 'stub-model-good',
    models: ['stub-model-good', 'stub-model-good-mini'],
  },
  { name: 'stub-weak', defaultModel: 'stub-model-weak', models: ['stub-model-weak'] },
];
const send = (message: object) => process.stdout.write(`${JSON.stringify(message)}\n`);

const { values } = parseArgs({
  args: process.argv.slice(2),
  options: {
    provider: { type: 'string' },
    model: { type: 'string' },
    capability: { type: 'string' },
    'data-dir': { type: 'string' },
    'run-id': { type: 'string' },
    'list-providers': { type: 'boolean' },
  },
  strict: false,
});

if (values['list-providers']) {
  send(PROVIDERS);
  process.exit(0);
}

const provider = PROVIDERS.find((p) => p.name === values.provider);
if (!provider) {
  send({ type: 'error', message: `Provider "${String(values.provider)}" is not configured.` });
  process.exit(2);
}
const modelName = typeof values.model === 'string' ? values.model : provider.defaultModel;
const runId = String(values['run-id']);
const store = createStore(nodeFileSystem, resolve(String(values['data-dir'])));
const capabilities = await store.loadCapabilities();
const all = (await store.listEvals()).flatMap((e) => (e.state === 'ok' ? [e.eval] : []));
const evals = values.capability ? all.filter((e) => e.capability === values.capability) : all;

const scenarios = [];
const expected = new Map<string, number>();
const evalHashes = new Map<string, string>();
for (const ev of evals) {
  const trials = trialsFor(ev, capabilities);
  const adapted = toScenarios(ev, trials);
  if (!adapted.ok) {
    send({ type: 'error', message: adapted.message });
    process.exit(2);
  }
  scenarios.push(...adapted.scenarios);
  expected.set(ev.id, trials);
  evalHashes.set(ev.id, contentHash(ev));
}

const abort = new AbortController();
process.on('SIGTERM', () => abort.abort());
const trialMs = Number(process.env['STUB_TRIAL_MS'] ?? 300);
const shouldCallByEval = new Map(evals.map((e) => [e.id, e.expect.shouldCall]));

const startedAt = new Date().toISOString();
const { trials, cancelled } = await runTrials({
  runId,
  scenarios,
  signal: abort.signal,
  onEvent: send,
  execute: async (scenario) => {
    await new Promise((r) => setTimeout(r, trialMs));
    const evalId = scenario.id.slice(0, scenario.id.lastIndexOf('#'));
    const passed = provider.name === 'stub-good' || !shouldCallByEval.get(evalId);
    return passed
      ? { passed }
      : {
          passed,
          failureCategory: 'prose_question',
          transcript: 'Expected: a tool call\nCalled: no tool call\n\nWhich note do you mean?',
        };
  },
});

const status = cancelled ? 'cancelled' : 'complete';
await store.writeReport(
  buildReport({
    runId,
    provider: provider.name,
    model: modelName,
    startedAt,
    finishedAt: new Date().toISOString(),
    status,
    dataHash: computeDataHash(all, capabilities),
    expected,
    evalHashes,
    trials,
  }),
);
send({ type: 'finish', runId, status });
