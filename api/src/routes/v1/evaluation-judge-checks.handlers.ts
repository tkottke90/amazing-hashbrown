import { z } from 'zod';
import {
  JUDGE_CHECK_WARN_BELOW,
  judgeKey,
  type JudgeIdentity,
  type StoredJudgeCheck,
  type UserEvaluationsStore,
} from '@tkottke90/evaluations';
import type { AnyProviderConfig } from '../../config/env.js';
import { invalid, ok, type EvaluationResult } from './evaluations.handlers.js';

export interface JudgeCheckHandlerDeps {
  store: Pick<UserEvaluationsStore, 'getJudgeCheck'>;
  providerConfig: (name: string) => AnyProviderConfig | undefined;
  /** Runs (or returns the cached) Judge Check; supplied by the evaluation service. */
  checkJudge: (identity: JudgeIdentity, options: { force?: boolean }) => Promise<StoredJudgeCheck>;
}

const RunJudgeCheckSchema = z
  .object({
    judge: z.object({ provider: z.string().min(1), model: z.string().min(1) }).strict(),
    force: z.boolean().optional(),
  })
  .strict();

// The Judge Check calls a real model, so an unknown provider is a 400 up front
// rather than a failure halfway through.
export async function runJudgeCheckHandler(
  deps: JudgeCheckHandlerDeps,
  body: unknown,
): Promise<EvaluationResult<StoredJudgeCheck>> {
  const parsed = RunJudgeCheckSchema.safeParse(body);
  if (!parsed.success) {
    return invalid(
      'Invalid Judge Check request',
      parsed.error.flatten().fieldErrors as Record<string, string[]>,
    );
  }
  const { judge, force } = parsed.data;
  if (!deps.providerConfig(judge.provider)) {
    return invalid(`Unknown provider "${judge.provider}"`, {
      'judge.provider': ['Unknown provider'],
    });
  }
  return ok(await deps.checkJudge(judge, { force }));
}

// What is already known about a Judge, without running anything.
export function getJudgeCheckHandler(
  deps: Pick<JudgeCheckHandlerDeps, 'store'>,
  provider: string | undefined,
  model: string | undefined,
): EvaluationResult<{ check: StoredJudgeCheck | null }> {
  if (!provider || !model) return invalid('provider and model are required');
  return ok({
    check: deps.store.getJudgeCheck(judgeKey({ provider, model }), JUDGE_CHECK_WARN_BELOW),
  });
}
