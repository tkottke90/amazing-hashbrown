// The harness tool set and system prompt moved to api/src/agents/eval-harness.ts so the
// API's user-facing Evaluations can use them; this re-export keeps the dev CLI imports stable.
export { evalTools, buildEvalSystemPrompt } from '../api/src/agents/eval-harness.js';
