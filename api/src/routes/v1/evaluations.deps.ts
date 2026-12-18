import { getUserEvaluationsStore } from '@tkottke90/evaluations';
import { expandSkill } from '../../agents/skill-expansion.js';
import { env } from '../../config/env.js';
import { resolveProviderConfig } from '../../services/provider-factory.js';
import { DEFAULT_SKILLS } from '../../services/default-skills.js';
import {
  checkJudge,
  getBuiltInCatalog,
  getCalibrationRunner,
  getOrchestrator,
} from '../../services/evaluations/evaluation-service.js';
import {
  currentSkillHash,
  loadSkillPlanInput,
  type SkillPlanDeps,
} from '../../services/evaluations/skill-plan-input.js';
import { skillsManager } from '../../services/skills-manager.js';
import type { CalibrationHandlerDeps } from './evaluation-calibrations.handlers.js';
import type { CustomCaseDeps } from './evaluation-custom-cases.handlers.js';
import type { JudgeCheckHandlerDeps } from './evaluation-judge-checks.handlers.js';
import type { ReportHandlerDeps } from './evaluation-reports.handlers.js';
import type { EvaluationHandlerDeps } from './evaluations.handlers.js';

// Wiring only: binds the handlers to the live singletons (store, orchestrator,
// skills manager, config). All logic lives in the handlers and is tested there.

const BUILT_IN_SKILLS = new Set(DEFAULT_SKILLS.map((s) => s.name));
const isBuiltInSkill = (name: string): boolean => BUILT_IN_SKILLS.has(name);

function catalogOrNull() {
  try {
    return getBuiltInCatalog();
  } catch {
    return null;
  }
}

function providerConfig(name: string) {
  try {
    return resolveProviderConfig(name);
  } catch {
    return undefined;
  }
}

function skillPlanDeps(): SkillPlanDeps {
  return {
    manager: skillsManager,
    expand: (name) => expandSkill(skillsManager, name),
    customCases: (name) => getUserEvaluationsStore().listCustomCases(name),
    isBuiltInSkill,
    catalogVersion: catalogOrNull()?.version ?? '',
  };
}

export function evaluationDeps(): EvaluationHandlerDeps {
  return {
    store: getUserEvaluationsStore(),
    orchestrator: getOrchestrator(),
    getCatalog: catalogOrNull,
    loadSkill: (scope) => loadSkillPlanInput(skillPlanDeps(), scope),
    providerConfig,
    config: env.evaluations,
  };
}

export function reportDeps(): ReportHandlerDeps {
  return {
    store: getUserEvaluationsStore(),
    getCatalog: catalogOrNull,
    currentSkillContentHash: (name) => currentSkillHash(skillPlanDeps(), name),
  };
}

export function judgeCheckDeps(): JudgeCheckHandlerDeps {
  return {
    store: getUserEvaluationsStore(),
    providerConfig,
    checkJudge: (identity, options) => checkJudge(identity, options),
  };
}

export function customCaseDeps(): CustomCaseDeps {
  return {
    store: getUserEvaluationsStore(),
    skillExists: (name) => skillsManager.list().some((s) => s.name === name),
    isBuiltInSkill,
    now: () => new Date().toISOString(),
  };
}

export function calibrationDeps(): CalibrationHandlerDeps {
  return {
    store: getUserEvaluationsStore(),
    runner: getCalibrationRunner(),
    providerConfig,
  };
}
