import type {
  SkillExpansionMiddlewareLike,
  SkillGatedMcpToolsMiddlewareFactoryLike,
  SkillGatedToolsMiddlewareLike,
  ToolSyntaxMiddlewareLike,
} from '@tkottke90/evaluations';
import { evalTools, buildEvalSystemPrompt } from '../../agents/eval-harness.js';
import { createSkillExpansionMiddleware } from '../../agents/skill-expansion.middleware.js';
import { createSkillGatedToolsMiddleware } from '../../agents/skill-gated-tools.middleware.js';
import { createSkillGatedMcpToolsMiddleware } from '../../agents/skill-gated-mcp-tools.middleware.js';
import { createToolSyntaxMiddleware } from '../../agents/middleware/tool-syntax.middleware.js';
import { filterHarnessSections } from '../../agents/system-prompt.js';
import { extractRequestedToolIds, buildRequiredToolBlocks } from '../../agents/tool-syntax.js';
import { skillsManager } from '../skills-manager.js';
import { createScenarioExecutor, type ExecutorEnvironment } from './scenario-executor.js';

// Wiring only (no logic of its own, hence no test): the same tool set, system
// prompt and skill middleware the dev eval CLI uses, pointed at the live skills
// manager instead of a throwaway one. Cast through the narrow *Like interfaces
// lib/evaluations declares, exactly as bin/eval.ts does.
export function createDefaultScenarioExecutor() {
  const expansion = createSkillExpansionMiddleware(async () => skillsManager);
  const gated = createSkillGatedToolsMiddleware(() => skillsManager);
  const toolSyntax = createToolSyntaxMiddleware();

  const environment: ExecutorEnvironment = {
    builtin: (suite) => ({
      tools: evalTools,
      systemPrompt: buildEvalSystemPrompt(suite),
      filterHarnessSections,
      extractRequestedToolIds,
      buildRequiredToolBlocks,
      skillExpansionMiddleware: expansion as unknown as SkillExpansionMiddlewareLike,
      skillGatedToolsMiddleware: gated as unknown as SkillGatedToolsMiddlewareLike,
      toolSyntaxMiddleware: toolSyntax as unknown as ToolSyntaxMiddlewareLike,
      skillGatedMcpToolsMiddlewareFactory:
        createSkillGatedMcpToolsMiddleware as unknown as SkillGatedMcpToolsMiddlewareFactoryLike,
    }),
    skill: () => ({
      tools: evalTools,
      systemPrompt: buildEvalSystemPrompt(undefined),
      skillExpansionMiddleware: expansion as unknown as SkillExpansionMiddlewareLike,
      skillGatedToolsMiddleware: gated as unknown as SkillGatedToolsMiddlewareLike,
    }),
  };
  return createScenarioExecutor(environment);
}
