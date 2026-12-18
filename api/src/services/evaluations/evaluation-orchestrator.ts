import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import {
  setupKey,
  type BatchStopReason,
  type CandidateIdentity,
  type CapabilityId,
  type JudgeIdentity,
  type ModelPricing,
  type TokenUsage,
  type TotalCost,
  type UserEvaluationsStore,
} from '@tkottke90/evaluations';
import type { CallerIdentity } from '../caller-identity.js';
import { formatCallerLabel } from '../caller-identity.js';
import {
  guardDecision,
  initialGuardState,
  nextGuardState,
  type GuardState,
} from './batch-guard.js';
import { costOf } from './estimate.js';
import { EvaluationEvents } from './evaluation-events.js';
import { runTrial, type TrialExecution } from './trial-runner.js';
import { withSignal } from './abortable-model.js';
import { warmUp } from './warm-up.js';

// One Scenario of an Evaluation, ready to run. `spec` is opaque here: the
// ScenarioExecutor that built the plan knows how to run it.
export interface PlannedScenario {
  scenarioId: string;
  /** Needs a Judge to be scored. Without one the Trial is "unscored" and no call is made. */
  judgeScored: boolean;
  spec: unknown;
}

export interface PlannedEvaluation {
  evaluationId: string;
  name: string;
  /** null for a Custom Evaluation. */
  capability: CapabilityId | null;
  scenarios: PlannedScenario[];
}

export interface BatchPlan {
  candidate: CandidateIdentity;
  judge: JudgeIdentity | null;
  trialsPerScenario: number;
  baseSeed: number;
  catalogVersion: string;
  /** One hash for the whole Batch, so its Runs pool into one Report (spec 9). */
  evaluationContentHash: string;
  skillContentHash: string | null;
  evaluations: PlannedEvaluation[];
  /** The Cost Estimate shown to the user; the spend guard stops at 2x its top. */
  estimate: TotalCost;
  candidatePricing: ModelPricing;
  judgePricing: ModelPricing | null;
}

export interface TrialContext {
  candidate: BaseChatModel;
  judge: BaseChatModel | null;
  signal: AbortSignal;
  /** Judge tokens used since the last call to this function's reset. */
  judgeUsage: () => TokenUsage | undefined;
}

// Runs one Scenario once. Supplied by the caller so the orchestrator never
// needs to know how a Built-In or a skill Scenario is scored.
export type ScenarioExecutor = (
  scenario: PlannedScenario,
  context: TrialContext,
) => Promise<TrialExecution>;

export interface OrchestratorDeps {
  store: UserEvaluationsStore;
  events: EvaluationEvents;
  execute: ScenarioExecutor;
  buildCandidate: (identity: CandidateIdentity, seed: number) => BaseChatModel;
  buildJudge: (identity: JudgeIdentity) => {
    model: BaseChatModel;
    usage: () => TokenUsage | undefined;
    reset: () => void;
  };
  /** Holds one provider slot on the async lane for the duration of `fn`. */
  withSlot: <T>(
    provider: string,
    fn: () => Promise<T>,
    opts: { signal: AbortSignal; caller: CallerIdentity; onWaitChange: (waiting: boolean) => void },
  ) => Promise<T>;
  /** The longest one call may take: the model's calibrated limit, else the Settings default. */
  timeoutFor: (provider: string, model: string) => number;
  /** Whether that limit came from a Timeout Calibration (for the timeout message). */
  isCalibrated?: (provider: string, model: string) => boolean;
  newId: () => string;
  now: () => string;
}

interface QueuedBatch {
  batchId: string;
  plan: BatchPlan;
  runIds: string[];
  controller: AbortController;
  /** The model being warmed up right now, if any. */
  warming: string | null;
  /** The Trial whose call is in flight, if any. */
  current: LiveTrial | null;
}

export interface LiveTrial {
  runId: string;
  evaluationName: string;
  scenarioId: string;
  trialNumber: number;
  startedAt: string;
  timeoutMs: number;
}

// What a Batch is doing right now. Not persisted: it only exists while the
// Batch is queued or running, so a finished Batch answers from the store alone.
export interface LiveStatus {
  batchId: string;
  candidate: { provider: string; model: string };
  judge: { provider: string; model: string } | null;
  warming: string | null;
  current: LiveTrial | null;
  runs: Record<string, { evaluationName: string; plannedTrials: number }>;
}

export class EvaluationOrchestrator {
  private chain: Promise<void> = Promise.resolve();
  private readonly batches = new Map<string, QueuedBatch>();

  constructor(private readonly deps: OrchestratorDeps) {}

  // Creates the Batch and one queued Run per Evaluation, then queues it behind
  // any Batch already running: one Run at a time app-wide (spec 6).
  startBatch(plan: BatchPlan): { batchId: string; runIds: string[]; done: Promise<void> } {
    const { store } = this.deps;
    const batchId = this.deps.newId();
    const key = setupKey({
      candidate: plan.candidate,
      judge: plan.judge,
      evaluationContentHash: plan.evaluationContentHash,
      skillContentHash: plan.skillContentHash,
    });
    store.createBatch({ batchId, createdAt: this.deps.now() });
    const runIds = plan.evaluations.map((evaluation, position) => {
      const runId = this.deps.newId();
      store.createRun({
        runId,
        batchId,
        position,
        evaluationId: evaluation.evaluationId,
        capability: evaluation.capability,
        candidate: plan.candidate,
        judge: plan.judge,
        evaluationContentHash: plan.evaluationContentHash,
        setupKey: key,
        skillContentHash: plan.skillContentHash,
        catalogVersion: plan.catalogVersion,
        trialsPerScenario: plan.trialsPerScenario,
        startedAt: this.deps.now(),
      });
      return runId;
    });

    const batch: QueuedBatch = {
      batchId,
      plan,
      runIds,
      controller: new AbortController(),
      warming: null,
      current: null,
    };
    this.batches.set(batchId, batch);
    const done = this.chain
      .then(() => this.runBatch(batch))
      .finally(() => this.batches.delete(batchId));
    // The chain must survive one Batch failing, or every later Batch would hang.
    this.chain = done.catch(() => undefined);
    return { batchId, runIds, done };
  }

  // The Batch that is running or queued first, for "is anything running?".
  activeBatchId(): string | null {
    return this.batches.keys().next().value ?? null;
  }

  liveStatus(batchId: string): LiveStatus | null {
    const batch = this.batches.get(batchId);
    if (!batch) return null;
    const { plan } = batch;
    return {
      batchId,
      candidate: { provider: plan.candidate.provider, model: plan.candidate.model },
      judge: plan.judge ? { provider: plan.judge.provider, model: plan.judge.model } : null,
      warming: batch.warming,
      current: batch.current,
      runs: Object.fromEntries(
        plan.evaluations.map((evaluation, index) => [
          batch.runIds[index]!,
          {
            evaluationName: evaluation.name,
            plannedTrials: evaluation.scenarios.length * plan.trialsPerScenario,
          },
        ]),
      ),
    };
  }

  // Immediate: aborts the call in flight, keeps every finished Trial, and
  // marks what has not finished stopped. False if the Batch is not active.
  stopBatch(batchId: string): boolean {
    const batch = this.batches.get(batchId);
    if (!batch) return false;
    batch.controller.abort();
    return true;
  }

  private async runBatch(batch: QueuedBatch): Promise<void> {
    const { store, events } = this.deps;
    const { plan, batchId, controller } = batch;
    let stopReason: BatchStopReason | null = null;
    let finishedRuns = 0;

    try {
      // Out of the queue: from here the clock runs. Queue wait is not run time.
      const batchStartedAt = this.deps.now();
      store.markBatchRunning(batchId, batchStartedAt);
      events.emit({ type: 'batch_started', batchId, startedAt: batchStartedAt });
      if (controller.signal.aborted) {
        // Stopped while still waiting in the queue: nothing ran.
        stopReason = 'user';
        for (const runId of batch.runIds) {
          this.endRun(batchId, runId, 'stopped');
        }
      } else {
        const judge = plan.judge ? this.deps.buildJudge(plan.judge) : null;
        const warmCaller = this.caller(batch.runIds[0] ?? batchId, 'Warming up');
        await this.slotted(batch, warmCaller, [plan.candidate.provider], () => {
          this.setWarming(batch, plan.candidate.model);
          return warmUp(
            this.deps.buildCandidate(plan.candidate, plan.baseSeed),
            controller.signal,
            this.deps.timeoutFor(plan.candidate.provider, plan.candidate.model),
          );
        });
        if (judge && plan.judge && !controller.signal.aborted) {
          await this.slotted(batch, warmCaller, [plan.judge.provider], () => {
            this.setWarming(batch, plan.judge!.model);
            return warmUp(
              judge.model,
              controller.signal,
              this.deps.timeoutFor(plan.judge!.provider, plan.judge!.model),
            );
          });
        }
        batch.warming = null;

        let guard: GuardState = initialGuardState;
        for (const [index, evaluation] of plan.evaluations.entries()) {
          const runId = batch.runIds[index]!;
          if (stopReason || controller.signal.aborted) {
            stopReason ??= 'user';
            this.endRun(batchId, runId, 'stopped');
            continue;
          }
          const runStartedAt = this.deps.now();
          store.markRunRunning(runId, runStartedAt);
          events.emit({
            type: 'run_started',
            startedAt: runStartedAt,
            batchId,
            runId,
            evaluationId: evaluation.evaluationId,
            position: index,
            total: plan.evaluations.length,
          });
          const outcome = await this.runEvaluation(batch, runId, evaluation, judge, guard);
          guard = outcome.guard;
          if (outcome.stopReason) stopReason = outcome.stopReason;
          const status = outcome.stopReason ? 'stopped' : 'complete';
          this.endRun(batchId, runId, status);
          finishedRuns++;
        }
      }
    } catch (err) {
      // Neither a Stop nor an unexpected failure may leave Runs queued forever.
      stopReason = controller.signal.aborted ? 'user' : 'provider_failures';
      for (const runId of batch.runIds.slice(finishedRuns)) {
        this.endRun(batchId, runId, 'stopped');
      }
      if (!controller.signal.aborted) throw err;
    } finally {
      const endedAt = this.deps.now();
      store.finishBatch(batchId, endedAt, stopReason);
      events.emit({ type: 'batch_finished', batchId, stopReason, endedAt });
    }
  }

  private async runEvaluation(
    batch: QueuedBatch,
    runId: string,
    evaluation: PlannedEvaluation,
    judge: ReturnType<OrchestratorDeps['buildJudge']> | null,
    startGuard: GuardState,
  ): Promise<{ guard: GuardState; stopReason: BatchStopReason | null }> {
    const { store, events } = this.deps;
    const { plan, batchId, controller } = batch;
    let guard = startGuard;

    for (const scenario of evaluation.scenarios) {
      for (let trial = 1; trial <= plan.trialsPerScenario; trial++) {
        if (controller.signal.aborted) return { guard, stopReason: 'user' };

        let outcome: Awaited<ReturnType<typeof runTrial>>;
        let costUsd: number | undefined;

        if (scenario.judgeScored && !judge) {
          // No Judge to score it: record it as unscored without spending a call.
          outcome = { result: 'unscored', latencyMs: 0 };
        } else {
          const needsJudge = scenario.judgeScored && judge !== null && plan.judge !== null;
          const models = needsJudge ? [plan.candidate, plan.judge!] : [plan.candidate];
          const providers = models.map((m) => m.provider);
          // The slowest model in the Trial sets the limit, and its source is named.
          const slowest = models
            .map((m) => ({ ms: this.deps.timeoutFor(m.provider, m.model), m }))
            .reduce((a, b) => (b.ms > a.ms ? b : a));
          const timeoutMs = slowest.ms;
          const limitSource = this.deps.isCalibrated?.(slowest.m.provider, slowest.m.model)
            ? ('calibrated' as const)
            : ('settings' as const);
          const seed = plan.baseSeed + trial - 1;
          judge?.reset();
          // Candidate and Judge slots are taken together for the whole Trial, in
          // a fixed order, so a Judge on the same provider never waits on a slot
          // the Candidate is already holding.
          try {
            outcome = await this.slotted(
              batch,
              this.caller(runId, evaluation.name),
              providers,
              () =>
                runTrial({
                  signal: controller.signal,
                  timeoutMs,
                  limitSource,
                  execute: (signal) => {
                    // Fires once per attempt, so a retry restarts the clock the UI shows.
                    const startedAt = this.deps.now();
                    batch.current = {
                      runId,
                      evaluationName: evaluation.name,
                      scenarioId: scenario.scenarioId,
                      trialNumber: trial,
                      startedAt,
                      timeoutMs,
                    };
                    events.emit({
                      type: 'trial_started',
                      batchId,
                      runId,
                      scenarioId: scenario.scenarioId,
                      trialNumber: trial,
                      startedAt,
                      timeoutMs,
                    });
                    return this.deps.execute(scenario, {
                      candidate: withSignal(this.deps.buildCandidate(plan.candidate, seed), signal),
                      judge: needsJudge ? withSignal(judge!.model, signal) : null,
                      signal,
                      judgeUsage: () => judge?.usage(),
                    });
                  },
                }),
              (waiting) => events.emit({ type: 'waiting', batchId, runId, waiting }),
            );
          } catch (err) {
            // Stopped while waiting for a slot: nothing ran, nothing to store.
            if (controller.signal.aborted) return { guard, stopReason: 'user' };
            throw err;
          } finally {
            batch.current = null;
          }
          if (outcome.aborted) return { guard, stopReason: 'user' };
          costUsd = this.trialCost(plan, outcome.usage, needsJudge ? judge?.usage() : undefined);
        }

        store.appendTrial(runId, {
          trialId: this.deps.newId(),
          scenarioId: scenario.scenarioId,
          trialNumber: trial,
          result: outcome.result,
          errorKind: outcome.errorKind,
          latencyMs: outcome.latencyMs,
          inputTokens: outcome.usage?.inputTokens,
          outputTokens: outcome.usage?.outputTokens,
          costUsd,
          details:
            outcome.details ?? (outcome.errorMessage ? { error: outcome.errorMessage } : undefined),
        });
        events.emit({
          type: 'trial_finished',
          batchId,
          runId,
          scenarioId: scenario.scenarioId,
          trialNumber: trial,
          result: outcome.result,
          ...(outcome.errorKind ? { errorKind: outcome.errorKind } : {}),
        });

        guard = nextGuardState(guard, {
          result: outcome.result,
          errorKind: outcome.errorKind,
          costUsd,
        });
        const decision = guardDecision(guard, plan.estimate);
        if (decision) return { guard, stopReason: decision };
      }
    }
    return { guard, stopReason: null };
  }

  // Stored before it is announced, with one timestamp for both, so the page's
  // duration matches what a later reload reads from the store.
  private endRun(batchId: string, runId: string, status: 'complete' | 'stopped'): void {
    const endedAt = this.deps.now();
    this.deps.store.setRunStatus(runId, status, endedAt);
    this.deps.events.emit({ type: 'run_finished', batchId, runId, status, endedAt });
  }

  private setWarming(batch: QueuedBatch, model: string): void {
    batch.warming = model;
    this.deps.events.emit({ type: 'warming_up', batchId: batch.batchId, model });
  }

  private trialCost(
    plan: BatchPlan,
    candidateUsage: TokenUsage | undefined,
    judgeUsage: TokenUsage | undefined,
  ): number | undefined {
    const parts = [
      costOf(candidateUsage, plan.candidatePricing),
      plan.judgePricing ? costOf(judgeUsage, plan.judgePricing) : undefined,
    ].filter((c): c is number => c !== undefined);
    return parts.length > 0 ? parts.reduce((a, b) => a + b, 0) : undefined;
  }

  private caller(runId: string, name: string): CallerIdentity {
    return { threadId: runId, kind: 'evaluation', label: formatCallerLabel('evaluation', name) };
  }

  // Holds one slot per distinct provider, acquired in name order.
  private slotted<T>(
    batch: QueuedBatch,
    caller: CallerIdentity,
    providers: string[],
    fn: () => Promise<T>,
    onWaitChange: (waiting: boolean) => void = () => undefined,
  ): Promise<T> {
    const ordered = [...new Set(providers)].sort();
    const opts = { signal: batch.controller.signal, caller, onWaitChange };
    return ordered.reduceRight<() => Promise<T>>(
      (inner, provider) => () => this.deps.withSlot(provider, inner, opts),
      fn,
    )();
  }
}
