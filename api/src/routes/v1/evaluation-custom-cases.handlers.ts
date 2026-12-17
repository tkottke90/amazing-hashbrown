import type { StoredEvalCase, UserEvaluationsStore } from '@tkottke90/evaluations';
import { EvalCaseSchema } from './skills.handlers.js';
import { conflict, invalid, notFound, ok, type EvaluationResult } from './evaluations.handlers.js';

export interface CustomCaseDeps {
  store: Pick<UserEvaluationsStore, 'listCustomCases' | 'upsertCustomCase' | 'deleteCustomCase'>;
  skillExists: (name: string) => boolean;
  /** Built-in skills re-seed their evals.json, so their own cases are read-only. */
  isBuiltInSkill: (name: string) => boolean;
  now: () => string;
}

// A user skill keeps its cases in its own evals.json (PUT /skills/:name/evals);
// only a built-in skill needs the separate Custom Evaluation store.
function checkSkill(deps: CustomCaseDeps, skill: string): EvaluationResult<true> {
  if (!deps.skillExists(skill))
    return notFound(`Skill "${skill}" was not found`, 'skill_not_found');
  if (!deps.isBuiltInSkill(skill)) {
    return conflict(
      `"${skill}" is not a built-in skill; edit its own evals with PUT /skills/${skill}/evals`,
      'not_builtin_skill',
    );
  }
  return ok(true);
}

export function listCustomCasesHandler(
  deps: CustomCaseDeps,
  skill: string,
): EvaluationResult<StoredEvalCase[]> {
  const checked = checkSkill(deps, skill);
  return checked.ok ? ok(deps.store.listCustomCases(skill)) : checked;
}

export function upsertCustomCaseHandler(
  deps: CustomCaseDeps,
  skill: string,
  body: unknown,
): EvaluationResult<StoredEvalCase> {
  const checked = checkSkill(deps, skill);
  if (!checked.ok) return checked;
  const parsed = EvalCaseSchema.safeParse(body);
  if (!parsed.success) {
    return invalid(
      'Invalid eval case',
      parsed.error.flatten().fieldErrors as Record<string, string[]>,
    );
  }
  const evalCase = parsed.data as StoredEvalCase;
  deps.store.upsertCustomCase(skill, evalCase, deps.now());
  return ok(evalCase);
}

export function deleteCustomCaseHandler(
  deps: CustomCaseDeps,
  skill: string,
  caseId: string,
): EvaluationResult<{ deleted: true }> {
  const checked = checkSkill(deps, skill);
  if (!checked.ok) return checked;
  return deps.store.deleteCustomCase(skill, caseId)
    ? ok({ deleted: true })
    : notFound(`Case "${caseId}" was not found`, 'case_not_found');
}
