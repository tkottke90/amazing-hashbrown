import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { AIMessage, BaseMessage } from '@langchain/core/messages';
import { HumanMessage } from '@langchain/core/messages';
import {
  deriveTimeoutMs,
  largeCallTokens,
  type Calibration,
  type UserEvaluationsStore,
} from '@tkottke90/evaluations';
import { withSignal } from './abortable-model.js';
import { largeMessages, normalMessages, TINY_PROMPT } from './calibration-prompts.js';

export type CalibrationStep = 'warming_up' | 'tiny' | 'normal' | 'large';

export interface CalibrationProgress {
  provider: string;
  model: string;
  step: CalibrationStep;
  /** ISO time the current step began. */
  stepStartedAt: string;
}

export type CalibrationOutcome =
  | { ok: true; calibration: Calibration }
  | { ok: false; stopped: boolean; step: CalibrationStep; error: string };

export interface CalibrationDeps {
  store: Pick<UserEvaluationsStore, 'saveCalibration'>;
  buildModel: (provider: string, model: string) => BaseChatModel;
  /** The model's configured context window, null when not set. */
  numCtx: (provider: string, model: string) => number | null;
  systemPrompt: () => string;
  /** Holds the provider's slot (async lane) for the whole calibration. */
  withSlot: <T>(provider: string, fn: () => Promise<T>, signal: AbortSignal) => Promise<T>;
  now: () => string;
  /** Milliseconds, monotonic. */
  clock: () => number;
  /** Each call is cancelled after this long, so a hung model cannot hold the slot forever. */
  stepCeilingMs?: number;
}

const DEFAULT_CEILING_MS = 15 * 60_000;

export class CalibrationRunner {
  private current: { progress: CalibrationProgress; controller: AbortController } | null = null;
  private readonly failures = new Map<string, { step: CalibrationStep; error: string }>();

  constructor(private readonly deps: CalibrationDeps) {}

  running(): CalibrationProgress | null {
    return this.current?.progress ?? null;
  }

  // The last calibration of this model that did not finish (not one that was stopped).
  lastFailure(provider: string, model: string): { step: CalibrationStep; error: string } | null {
    return this.failures.get(`${provider}\u0000${model}`) ?? null;
  }

  stop(): boolean {
    if (!this.current) return false;
    this.current.controller.abort();
    return true;
  }

  // Returns false when one is already running; otherwise starts it. `done`
  // never rejects: every failure is an outcome.
  start(
    provider: string,
    model: string,
  ): { started: false } | { started: true; done: Promise<CalibrationOutcome> } {
    if (this.current) return { started: false };
    const controller = new AbortController();
    this.current = {
      controller,
      progress: { provider, model, step: 'warming_up', stepStartedAt: this.deps.now() },
    };
    this.failures.delete(`${provider}\u0000${model}`);
    const done = this.run(provider, model, controller)
      .catch((err): CalibrationOutcome => ({
        ok: false,
        stopped: controller.signal.aborted,
        step: this.current?.progress.step ?? 'warming_up',
        error: String(err),
      }))
      .then((outcome) => {
        if (!outcome.ok && !outcome.stopped) {
          this.failures.set(`${provider}\u0000${model}`, {
            step: outcome.step,
            error: outcome.error,
          });
        }
        this.current = null;
        return outcome;
      });
    return { started: true, done };
  }

  private async run(
    provider: string,
    model: string,
    controller: AbortController,
  ): Promise<CalibrationOutcome> {
    const { deps } = this;
    const ceiling = deps.stepCeilingMs ?? DEFAULT_CEILING_MS;
    const base = deps.buildModel(provider, model);
    const slotted = withSignal(base, controller.signal);

    const timed = async (
      step: CalibrationStep,
      input: string | BaseMessage[],
    ): Promise<{ ms: number; reply: AIMessage }> => {
      if (this.current) {
        this.current.progress = { provider, model, step, stepStartedAt: deps.now() };
      }
      const started = deps.clock();
      const reply = (await slotted.invoke(input, {
        signal: AbortSignal.timeout(ceiling),
      })) as AIMessage;
      return { ms: Math.round(deps.clock() - started), reply };
    };

    const fail = (step: CalibrationStep, err: unknown): CalibrationOutcome => ({
      ok: false,
      stopped: controller.signal.aborted,
      step,
      error: controller.signal.aborted
        ? 'Stopped'
        : `No answer within ${Math.round(ceiling / 60_000)} min, or the provider returned an error: ${
            err instanceof Error ? err.message : String(err)
          }`,
    });

    return deps.withSlot(
      provider,
      async (): Promise<CalibrationOutcome> => {
        let step: CalibrationStep = 'warming_up';
        try {
          // The first call loads the model; it is shown but never used for the limit.
          const cold = await timed('warming_up', [new HumanMessage(TINY_PROMPT)]);
          step = 'tiny';
          const tiny = await timed('tiny', TINY_PROMPT);
          step = 'normal';
          const normal = await timed('normal', normalMessages(deps.systemPrompt()));
          step = 'large';
          const target = largeCallTokens(deps.numCtx(provider, model));
          const large = largeMessages(target);
          const bigRun = await timed('large', large.messages);
          const reported = bigRun.reply.usage_metadata?.input_tokens;

          const calibration: Calibration = {
            provider,
            model,
            tinyMs: tiny.ms,
            normalMs: normal.ms,
            largeMs: bigRun.ms,
            largeTokens: reported ?? large.estimatedTokens,
            largeTokensEstimated: reported === undefined,
            coldLoadMs: cold.ms,
            timeoutMs: deriveTimeoutMs({ normalMs: normal.ms, largeMs: bigRun.ms }),
            measuredAt: deps.now(),
          };
          deps.store.saveCalibration(calibration);
          return { ok: true, calibration };
        } catch (err) {
          return fail(step, err);
        }
      },
      controller.signal,
    );
  }
}
