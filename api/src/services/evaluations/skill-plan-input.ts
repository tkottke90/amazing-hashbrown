import { readFileSync, existsSync, statSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { skillContentHash, type FileResolution, type StoredEvalCase } from '@tkottke90/evaluations';
import type { EvalSuite, Skill } from '@tkottke90/skills-manager';
import { resolveSkillGatedRegistrations } from '../../agents/skill-tool-gating.js';
import type { SkillPlanInput } from './plan-builder.js';

export interface SkillPlanScope {
  skill: string;
  /** The user's Custom Evaluation on a built-in skill. Ignored for a user skill. */
  custom?: boolean;
}

export interface SkillPlanDeps {
  manager: {
    load(name: string): Promise<Skill>;
    loadEvals(name: string): Promise<EvalSuite>;
  };
  expand: (name: string) => Promise<{ ok: true; text: string } | { ok: false }>;
  customCases: (skillName: string) => StoredEvalCase[];
  isBuiltInSkill: (name: string) => boolean;
  catalogVersion: string;
}

export type SkillPlanInputResult =
  | { ok: true; input: SkillPlanInput; usesCustomCases: boolean }
  | { ok: false; reason: 'skill_not_found' | 'no_cases' };

// Files a case attaches are read from inside the skill's own folder only: a
// path that climbs out of it is treated as missing rather than read.
export function skillFileResolver(skillDir: string): (path: string) => FileResolution {
  const root = resolve(skillDir);
  return (path) => {
    const full = resolve(root, path);
    if (full !== root && !full.startsWith(root + sep)) return { kind: 'missing' };
    if (!existsSync(full) || !statSync(full).isFile()) return { kind: 'missing' };
    return { kind: 'text', content: readFileSync(full, 'utf-8') };
  };
}

function gatedToolNamesOf(skill: Skill): string[] {
  return resolveSkillGatedRegistrations([
    { name: skill.name, tools: skill.frontmatter.tools },
  ]).flatMap((r) => r.toolNames);
}

// The Skill Content Hash the skill would have if it ran right now, so a Report
// can say "this skill changed since" (spec 11). Null when the skill is gone.
export async function currentSkillHash(
  deps: Pick<SkillPlanDeps, 'manager' | 'expand'>,
  name: string,
): Promise<string | null> {
  try {
    const skill = await deps.manager.load(name);
    const expansion = await deps.expand(name);
    if (!expansion.ok) return null;
    return skillContentHash({
      expandedSkillText: expansion.text,
      gatedToolNames: gatedToolNamesOf(skill),
    });
  } catch {
    return null;
  }
}

async function evalsJsonCases(deps: SkillPlanDeps, name: string): Promise<StoredEvalCase[]> {
  try {
    return (await deps.manager.loadEvals(name)).evals as StoredEvalCase[];
  } catch (err) {
    // No evals/evals.json yet just means no cases, as GET /skills/:name/evals treats it.
    if (err instanceof Error && err.message.includes('No evals found for skill')) return [];
    throw err;
  }
}

// Reads one skill's cases and the expanded text the Candidate will receive. A
// built-in skill's own evals.json is read-only, so its user-written cases live in
// the database and are chosen with `custom` (spec 11).
export async function loadSkillPlanInput(
  deps: SkillPlanDeps,
  scope: SkillPlanScope,
): Promise<SkillPlanInputResult> {
  let skill: Skill;
  try {
    skill = await deps.manager.load(scope.skill);
  } catch {
    return { ok: false, reason: 'skill_not_found' };
  }
  const expansion = await deps.expand(scope.skill);
  if (!expansion.ok) return { ok: false, reason: 'skill_not_found' };

  const usesCustomCases = deps.isBuiltInSkill(scope.skill) && scope.custom === true;
  const cases = usesCustomCases
    ? deps.customCases(scope.skill)
    : await evalsJsonCases(deps, scope.skill);
  if (cases.length === 0) return { ok: false, reason: 'no_cases' };

  const gatedToolNames = gatedToolNamesOf(skill);

  return {
    ok: true,
    usesCustomCases,
    input: {
      skillName: scope.skill,
      evaluationId: usesCustomCases ? `skill:${scope.skill}:custom` : `skill:${scope.skill}`,
      evaluationName: usesCustomCases ? `${scope.skill} (custom)` : scope.skill,
      expandedSkillText: expansion.text,
      gatedToolNames,
      cases,
      resolveFile: skillFileResolver(skill.path),
      catalogVersion: deps.catalogVersion,
    },
  };
}
