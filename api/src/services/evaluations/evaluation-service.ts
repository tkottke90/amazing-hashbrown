import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  loadBuiltInCatalog,
  getUserEvaluationsStore,
  type BuiltInCatalog,
} from '@tkottke90/evaluations';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { getProviderQueue } from '../provider-queue.js';
import { resolveProviderConfig } from '../provider-factory.js';
import {
  buildCandidateModel,
  buildJudgeModel,
  JUDGE_SEED,
  ownSamplingFor,
} from './candidate-models.js';
import { buildSystemPrompt } from '../../agents/system-prompt.js';
import { CalibrationRunner } from './calibration-runner.js';
import { EvaluationEvents } from './evaluation-events.js';
import { EvaluationOrchestrator, type ScenarioExecutor } from './evaluation-orchestrator.js';
import { timeoutFor } from './timeouts.js';
import { attachUsageCounter } from './usage-counter.js';
import { runJudgeCheck, type JudgeCheckDeps } from './judge-check-runner.js';

// Same depth from both api/src/services/evaluations and api/dist/services/evaluations,
// so the one path works in development and in the Docker image.
const CATALOG_DIR = resolve(
  fileURLToPath(new URL('.', import.meta.url)),
  '../../../../evaluations/builtin',
);

let catalog: BuiltInCatalog | null = null;
let orchestrator: EvaluationOrchestrator | null = null;
let executor: ScenarioExecutor | null = null;
export const evaluationEvents = new EvaluationEvents();

// Boot-time work (spec 6): a Run left queued or running by a restart becomes
// interrupted with its Trials kept (no auto-resume), then the Built-In catalog
// loads. A broken catalog is logged loudly but does not stop the API: chat and
// everything else must still start.
export async function bootEvaluationService(): Promise<void> {
  const interrupted = getUserEvaluationsStore().markInterrupted(new Date().toISOString());
  if (interrupted > 0)
    logger.info('Marked evaluation runs interrupted by restart', { interrupted });
  try {
    catalog = await loadBuiltInCatalog(CATALOG_DIR);
    logger.info('Built-In evaluation catalog loaded', {
      version: catalog.version,
      evaluations: catalog.evaluations.length,
    });
  } catch (err) {
    catalog = null;
    logger.error('Built-In evaluation catalog failed to load', { err });
  }
}

export function getBuiltInCatalog(): BuiltInCatalog {
  if (!catalog) throw new Error('The Built-In evaluation catalog is not available');
  return catalog;
}

// The async lane: chat's sync lane drains first, so a Batch never slows a chat turn.
const withAsyncSlot: JudgeCheckDeps['withSlot'] = (provider, fn, signal) =>
  getProviderQueue().withSlot(provider, 'async', fn, { signal });

export function getOrchestrator(): EvaluationOrchestrator {
  orchestrator ??= new EvaluationOrchestrator({
    store: getUserEvaluationsStore(),
    events: evaluationEvents,
    // Imported on first use: it pulls in the whole tool set, which boot does not need.
    execute: async (scenario, context) => {
      executor ??= (await import('./default-executor.js')).createDefaultScenarioExecutor();
      return executor(scenario, context);
    },
    buildCandidate: (identity, seed) => buildCandidateModel(identity, seed),
    buildJudge: (identity) => {
      const model = buildJudgeModel(identity);
      const counter = attachUsageCounter(model);
      return { model, usage: counter.read, reset: counter.reset };
    },
    withSlot: (provider, fn, opts) => getProviderQueue().withSlot(provider, 'async', fn, opts),
    timeoutFor: (provider, model) =>
      getUserEvaluationsStore().getCalibration(provider, model)?.timeoutMs ??
      timeoutFor(resolveProviderConfig(provider), env.evaluations),
    isCalibrated: (provider, model) =>
      getUserEvaluationsStore().getCalibration(provider, model) !== null,
    newId: () => crypto.randomUUID(),
    now: () => new Date().toISOString(),
  });
  return orchestrator;
}

export function checkJudge(
  identity: Parameters<typeof runJudgeCheck>[0],
  options?: Parameters<typeof runJudgeCheck>[2],
) {
  return runJudgeCheck(
    identity,
    {
      store: getUserEvaluationsStore(),
      buildJudge: (j) => buildJudgeModel(j),
      withSlot: withAsyncSlot,
      now: () => new Date().toISOString(),
    },
    options,
  );
}

let calibrationRunner: CalibrationRunner | null = null;

// One Timeout Calibration at a time, app-wide. It uses the model as chat runs it
// (its own sampling), and the harness system prompt for the "normal" call.
export function getCalibrationRunner(): CalibrationRunner {
  calibrationRunner ??= new CalibrationRunner({
    store: getUserEvaluationsStore(),
    buildModel: (provider, model) =>
      buildCandidateModel(
        { provider, model, ...ownSamplingFor(resolveProviderConfig(provider), model) },
        JUDGE_SEED,
      ),
    numCtx: (provider, model) =>
      ownSamplingFor(resolveProviderConfig(provider), model).numCtx ?? null,
    systemPrompt: () => buildSystemPrompt(),
    withSlot: withAsyncSlot,
    now: () => new Date().toISOString(),
    clock: () => performance.now(),
  });
  return calibrationRunner;
}
