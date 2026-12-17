import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import {
  JUDGE_CHECK_CASES,
  JUDGE_CHECK_WARN_BELOW,
  judgeKey,
  runRubricJudge,
  scoreJudgeCheck,
  type JudgeCheckResult,
  type JudgeCheckVerdict,
  type JudgeIdentity,
  type StoredJudgeCheck,
  type UserEvaluationsStore,
} from '@tkottke90/evaluations';
import { warmUp } from './warm-up.js';

export interface JudgeCheckDeps {
  store: Pick<UserEvaluationsStore, 'getJudgeCheck' | 'saveJudgeCheck'>;
  buildJudge: (identity: JudgeIdentity) => BaseChatModel;
  /** Holds the Judge's provider slot (async lane) around the whole check. */
  withSlot: <T>(provider: string, fn: () => Promise<T>, signal?: AbortSignal) => Promise<T>;
  now: () => string;
}

// One Statement on one fixed answer, through the same Rubric path a real
// Evaluation uses. A Judge that errors or returns nothing usable counts as
// disagreeing, because a Judge that cannot answer a known case cannot be trusted
// on an unknown one.
async function verdictFor(
  judge: BaseChatModel,
  identity: JudgeIdentity,
  testCase: (typeof JUDGE_CHECK_CASES)[number],
): Promise<JudgeCheckVerdict> {
  try {
    const details = await runRubricJudge(
      { rubric: 'Judge the Statement on its own merits.', criteria: [testCase.statement] },
      testCase.answer,
      'judge-check',
      judge,
      identity.model,
    );
    const passed = details.criteria[0]?.passed;
    return { caseId: testCase.id, passed: typeof passed === 'boolean' ? passed : null };
  } catch {
    return { caseId: testCase.id, passed: null };
  }
}

// Returns the cached result unless `force` is set. Never throws on a bad Judge:
// the result just reports disagreement (spec 6: warns, never blocks).
export async function runJudgeCheck(
  identity: JudgeIdentity,
  deps: JudgeCheckDeps,
  options: { force?: boolean; signal?: AbortSignal; warnBelow?: number } = {},
): Promise<StoredJudgeCheck> {
  const warnBelow = options.warnBelow ?? JUDGE_CHECK_WARN_BELOW;
  const key = judgeKey(identity);
  if (!options.force) {
    const cached = deps.store.getJudgeCheck(key, warnBelow);
    if (cached) return cached;
  }

  const result: JudgeCheckResult = await deps.withSlot(
    identity.provider,
    async () => {
      const judge = deps.buildJudge(identity);
      await warmUp(judge, options.signal);
      const verdicts: JudgeCheckVerdict[] = [];
      for (const testCase of JUDGE_CHECK_CASES) {
        verdicts.push(await verdictFor(judge, identity, testCase));
      }
      return scoreJudgeCheck(verdicts, JUDGE_CHECK_CASES, warnBelow);
    },
    options.signal,
  );

  const checkedAt = deps.now();
  deps.store.saveJudgeCheck(key, identity, result, checkedAt);
  return { ...result, provider: identity.provider, model: identity.model, checkedAt };
}
