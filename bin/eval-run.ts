#!/usr/bin/env tsx
// Runs the evals authored in tools/eval-editor against one provider and writes a report into that
// tool's data folder. Spawned by the tool's Run page; also runnable by hand:
//   npm run eval:run -- --provider <name> [--model <id>] --data-dir tools/eval-editor/data
//
// This file is wiring only. The mapping from authored evals to scenarios, the trial loop and the
// report builder live (and are tested) in tools/eval-editor/src/runner; the model call itself is the
// harness's own executeScenario, the code path every other eval uses.
//
// Protocol: JSON lines on stdout (start / progress / finish / error). Everything else goes to stderr.
import { execFileSync } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { openDatabase } from '@tkottke90/llm-common-types/db';
import { SkillsManager } from '@tkottke90/skills-manager';
import {
  executeScenario,
  getFailureCategory,
  type RunConfig,
  type Scenario,
  type Suite,
  type SkillExpansionMiddlewareLike,
  type SkillGatedToolsMiddlewareLike,
  type SkillGatedMcpToolsMiddlewareFactoryLike,
  type ToolSyntaxMiddlewareLike,
} from '../lib/evaluations/src/index.js';
import { findUnknownExpectedTools } from '../lib/evaluations/src/unregistered-tool-call.js';
import {
  applyEvalDeterminism,
  createProviderFromConfig,
  listModels,
  resolveEffectiveSampling,
  resolveProviderConfig,
} from '../api/src/services/provider-factory.js';
import { env } from '../api/src/config/env.js';
import { createSkillExpansionMiddleware } from '../api/src/agents/skill-expansion.middleware.js';
import { createSkillGatedToolsMiddleware } from '../api/src/agents/skill-gated-tools.middleware.js';
import { createSkillGatedMcpToolsMiddleware } from '../api/src/agents/skill-gated-mcp-tools.middleware.js';
import { createToolSyntaxMiddleware } from '../api/src/agents/middleware/tool-syntax.middleware.js';
import { bootToolSettingsStore } from '../api/src/services/tool-settings-store.js';
import { DEFAULT_SKILLS } from '../api/src/services/default-skills.js';
import { filterHarnessSections } from '../api/src/agents/system-prompt.js';
import { extractRequestedToolIds, buildRequiredToolBlocks } from '../api/src/agents/tool-syntax.js';
import { evalTools, buildEvalSystemPrompt } from './eval-setup.js';
import { createStore } from '../tools/eval-editor/src/domain/store.js';
import { nodeFileSystem } from '../tools/eval-editor/src/domain/fs.js';
import { contentHash } from '../tools/eval-editor/src/domain/hash.js';
import {
  buildSuite,
  describeNothingToRun,
  toScenarios,
  trialsFor,
  type AdaptedScenario,
} from '../tools/eval-editor/src/runner/adapter.js';
import {
  runTrials,
  type RunEvent,
  type TrialOutcome,
} from '../tools/eval-editor/src/runner/run-loop.js';
import { buildReport, computeDataHash } from '../tools/eval-editor/src/runner/report.js';

// Azure providers name a deployment instead of a default model.
const modelNameOf = (p: { type?: string; defaultModel?: string; deploymentName?: string }) =>
  (p.type === 'azure-openai' ? p.deploymentName : p.defaultModel) ?? '';

// The harness logs progress with console.log; keep stdout clean for the protocol.
console.log = console.error;

const send = (message: object) => process.stdout.write(`${JSON.stringify(message)}\n`);
function fail(message: string, code = 1): never {
  send({ type: 'error', message });
  process.exit(code);
}

const { values } = parseArgs({
  args: process.argv.slice(2),
  options: {
    provider: { type: 'string' },
    model: { type: 'string' },
    capability: { type: 'string' },
    'data-dir': { type: 'string' },
    'run-id': { type: 'string' },
    seed: { type: 'string' },
    temperature: { type: 'string' },
    'list-providers': { type: 'boolean', default: false },
  },
  strict: true,
});

if (values['list-providers']) {
  // Names and model ids only: never keys or URLs. Configured models come first, then whatever the
  // provider itself lists. The live call is best-effort: a slow or failing provider keeps its
  // configured models and loses nothing else.
  const LIVE_LIST_TIMEOUT_MS = 5000;
  const withTimeout = (work: Promise<string[]>) =>
    Promise.race([
      work,
      new Promise<string[]>((done) => setTimeout(() => done([]), LIVE_LIST_TIMEOUT_MS).unref()),
    ]);
  const listing = await Promise.all(
    env.providers.map(async (p) => {
      const defaultModel = modelNameOf(p);
      const configured = [
        defaultModel,
        ...((p as { models?: { id: string }[] }).models ?? []).map((m) => m.id),
      ];
      const live = p.type === 'azure-openai' ? [] : await withTimeout(listModels(p));
      const models = [...new Set([...configured, ...live].filter(Boolean))];
      return { name: p.name, defaultModel, models };
    }),
  );
  send(listing);
  process.exit(0);
}

const providerName = values.provider;
if (!providerName) fail('--provider <name> is required', 2);
const dataDir = resolve(values['data-dir'] ?? 'tools/eval-editor/data');
const runId = values['run-id'] ?? `run-${new Date().toISOString().replace(/[^0-9]/g, '')}`;
if (values.seed !== undefined && !/^-?\d+$/.test(values.seed)) fail('--seed must be an integer', 2);
if (values.temperature !== undefined && !/^\d+(\.\d+)?$/.test(values.temperature))
  fail('--temperature must be a non-negative number', 2);
const seed = values.seed === undefined ? 42 : Number(values.seed);
const temperature = values.temperature === undefined ? undefined : Number(values.temperature);

const store = createStore(nodeFileSystem, dataDir);
const capabilities = await store.loadCapabilities();
const entries = await store.listEvals();
const allEvals = entries.flatMap((e) => (e.state === 'ok' ? [e.eval] : []));
const evals = values.capability
  ? allEvals.filter((e) => e.capability === values.capability)
  : allEvals;
if (evals.length === 0)
  fail(
    describeNothingToRun({
      dataDir,
      loadable: allEvals.length,
      invalid: entries.flatMap((e) => (e.state === 'invalid' ? [e.id] : [])),
      ...(values.capability ? { capability: values.capability } : {}),
    }),
    2,
  );

// An eval that expects a tool the harness never offers cannot test the model.
const catalog = evalTools.map((t) => (t as { name: string }).name);
const unknown = evals.filter((e) => findUnknownExpectedTools([e.expect.tool], catalog).length > 0);
if (unknown.length > 0)
  fail(
    `These evals expect a tool the harness does not offer: ${unknown
      .map((e) => `${e.id} (${e.expect.tool})`)
      .join(', ')}`,
    2,
  );

const scenarios: AdaptedScenario[] = [];
const expected = new Map<string, number>();
const evalHashes = new Map<string, string>();
for (const ev of evals) {
  const trials = trialsFor(ev, capabilities);
  const adapted = toScenarios(ev, trials);
  if (!adapted.ok) fail(adapted.message, 2);
  scenarios.push(...adapted.scenarios);
  expected.set(ev.id, trials);
  evalHashes.set(ev.id, contentHash(ev));
}
const suite = buildSuite(scenarios);

let model: ReturnType<typeof createProviderFromConfig>;
let modelName: string;
let sampling: { temperature?: number; seed?: number } = {};
try {
  const raw = resolveProviderConfig(providerName);
  // An Azure provider's one model is its deployment, so --model cannot name another.
  if (values.model && raw.type === 'azure-openai' && values.model !== modelNameOf(raw))
    throw new Error(
      `Azure provider "${providerName}" only serves its deployment "${modelNameOf(raw)}".`,
    );
  modelName = values.model || modelNameOf(raw) || providerName;
  const config = applyEvalDeterminism(raw, seed, { temperature });
  model = createProviderFromConfig(config, values.model || undefined);
  const effective = resolveEffectiveSampling(config, modelName);
  sampling = {
    ...(effective.temperature !== undefined ? { temperature: effective.temperature } : {}),
    ...(effective.seed !== undefined ? { seed: effective.seed } : {}),
  };
} catch (error) {
  fail(`Could not set up provider "${providerName}": ${String(error)}`, 2);
}

// Fresh, disposable skills and tool-settings stores, as bin/eval.ts does, so a run reflects the
// current source and never touches the real app's settings.
const skillsRoot = await mkdtemp(resolve(tmpdir(), 'amazing-hashbrown-eval-skills-'));
const skillsManager = new SkillsManager(skillsRoot);
await skillsManager.boot();
for (const input of DEFAULT_SKILLS) await skillsManager.create(input);
const toolSettingsRoot = await mkdtemp(resolve(tmpdir(), 'amazing-hashbrown-eval-tools-'));
bootToolSettingsStore(openDatabase(resolve(toolSettingsRoot, 'tool-settings.db')));

const libSuite = suite as unknown as Suite;
const config: RunConfig = {
  suiteId: suite.suite.id,
  model,
  modelId: providerName,
  // Tool-call and tool-sequence scoring is deterministic; the judge is never consulted.
  judgeModel: model,
  judgeModelId: providerName,
  tools: evalTools,
  systemPrompt: buildEvalSystemPrompt(libSuite),
  filterHarnessSections,
  extractRequestedToolIds,
  buildRequiredToolBlocks,
  suitePaths: { bundledPath: resolve('suites') },
  resultPath: resolve('eval-results'),
  ci: true,
  noHtml: true,
  skillExpansionMiddleware: createSkillExpansionMiddleware(
    async () => skillsManager,
  ) as unknown as SkillExpansionMiddlewareLike,
  skillGatedToolsMiddleware: createSkillGatedToolsMiddleware(
    () => skillsManager,
  ) as unknown as SkillGatedToolsMiddlewareLike,
  toolSyntaxMiddleware: createToolSyntaxMiddleware() as unknown as ToolSyntaxMiddlewareLike,
  skillGatedMcpToolsMiddlewareFactory:
    createSkillGatedMcpToolsMiddleware as unknown as SkillGatedMcpToolsMiddlewareFactoryLike,
};

function transcriptOf(result: Awaited<ReturnType<typeof executeScenario>>): string {
  const d = result.details;
  const lines: string[] = [];
  if (d.type === 'tool-call' || d.type === 'tool-sequence') {
    const called = d.calledTools?.length ? d.calledTools.join(', ') : 'no tool call';
    lines.push(`Expected: ${d.expectedTool}`, `Called: ${called}`);
    for (const f of d.fieldResults ?? [])
      if (!f.passed)
        lines.push(
          `Check failed: ${f.path} ${f.match} ${JSON.stringify(f.expected)} (got ${JSON.stringify(f.actual)})`,
        );
  }
  if (result.actualOutput) lines.push('', result.actualOutput);
  return lines.join('\n').trim();
}

async function execute(scenario: AdaptedScenario): Promise<TrialOutcome> {
  const result = await executeScenario(scenario as unknown as Scenario, libSuite, runId, config, {
    count: 0,
    total: 0,
  });
  if (result.actualOutput.startsWith('[scenario error]'))
    return { passed: false, failureCategory: 'model-error', transcript: result.actualOutput };
  const category = getFailureCategory(result.details);
  return {
    passed: result.passed,
    ...(!result.passed
      ? { ...(category ? { failureCategory: category } : {}), transcript: transcriptOf(result) }
      : {}),
  };
}

let sha: string | undefined;
try {
  sha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
} catch {
  sha = undefined;
}

const abort = new AbortController();
process.on('SIGTERM', () => abort.abort());
process.on('SIGINT', () => abort.abort());

const startedAt = new Date().toISOString();
let status: 'complete' | 'cancelled' | 'failed' = 'complete';
let trials: Awaited<ReturnType<typeof runTrials>>['trials'] = [];
try {
  const outcome = await runTrials({
    runId,
    scenarios,
    execute,
    signal: abort.signal,
    onEvent: (event: RunEvent) => send(event),
  });
  trials = outcome.trials;
  if (outcome.cancelled) status = 'cancelled';
} catch (error) {
  status = 'failed';
  send({ type: 'error', message: String(error) });
}

try {
  await store.writeReport(
    buildReport({
      runId,
      provider: providerName,
      model: modelName,
      startedAt,
      finishedAt: new Date().toISOString(),
      status,
      sampling,
      ...(sha ? { harness: { sha } } : {}),
      dataHash: computeDataHash(allEvals, capabilities),
      expected,
      evalHashes,
      trials,
    }),
  );
} catch (error) {
  fail(`Could not write the report: ${String(error)}`);
}
send({ type: 'finish', runId, status });
process.exit(status === 'failed' ? 1 : 0);
