import type { Scenario } from '../schemas.js';

// True when a Built-In Scenario cannot be scored without a Judge: an llm-judge
// Scenario, or a tool Scenario that also asks the Judge to score its reply text.
// Without a Judge such a Scenario is "not scored" (spec 4), and the orchestrator
// skips the model call entirely rather than spend it on an answer it cannot grade.
export function isJudgeScored(scenario: Scenario): boolean {
  if (scenario.type === 'llm-judge') return true;
  if (scenario.type === 'tool-call' || scenario.type === 'tool-sequence') {
    return Boolean(scenario.responseRubric);
  }
  return false;
}
