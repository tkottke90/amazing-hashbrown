import { listCustomCases, saveCustomCase } from './evaluations-api';
import { fetchSkillEvals, saveSkillEvals, type EvalCase } from './skills-manage-api';
import { RequestError } from '@/utils/fetch.utils';

// Adds one case to a skill's evals: a built-in skill's goes into its Custom
// Evaluation (its shipped evals.json is re-seeded), a user skill's into evals.json.
export async function addCaseToSkill(skill: string, evalCase: EvalCase): Promise<void> {
  try {
    await listCustomCases(skill);
    await saveCustomCase(skill, evalCase);
    return;
  } catch (err) {
    if (!(err instanceof RequestError && err.code === 'not_builtin_skill')) throw err;
  }
  const suite = await fetchSkillEvals(skill);
  await saveSkillEvals(skill, { skill_name: skill, evals: [...suite.evals, evalCase] });
}
