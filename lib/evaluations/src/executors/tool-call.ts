import type { ToolCallScenario } from '../schemas.js';

interface FieldCheckResult {
  path: string;
  match: string;
  expected: unknown;
  actual: unknown;
  passed: boolean;
}

interface ToolCallDetails {
  type: 'tool-call';
  expectedTool: string;
  toolCalled: string | null;
  // All tool names actually invoked this turn, regardless of whether any
  // matched scenario.tool. Distinguishes "the model called a different real
  // tool" from "the model called no tool at all" — both look identical as
  // toolCalled: null, but a report reader (or the next debugging pass) needs
  // to tell them apart without re-running with DEBUG_LLM_HTTP.
  calledTools: string[];
  // The matched call's full args object, verbatim. Added for the same reason
  // as calledTools (auto-eval wiki-lint round 4, 2026-07-28): three models
  // failed a confidence argCheck with actual=null while their reasoning
  // named a value, and nothing in the persisted result showed what they DID
  // pass — diagnosing "param omitted vs. put somewhere else" required a
  // DEBUG_LLM_HTTP rerun. Absent when no call matched.
  matchedArgs?: Record<string, unknown>;
  fieldResults: FieldCheckResult[];
  score: number;
}

export interface InvokedToolCall {
  name: string;
  args: Record<string, unknown>;
}

// Resolves a dot-path (e.g. "mimeType" or "options.nsfw") against a tool
// call's args object. Mirrors executors/structured.ts's resolvePath.
function resolvePath(obj: unknown, path: string): unknown {
  return path
    .split('.')
    .reduce<unknown>(
      (acc, key) =>
        acc && typeof acc === 'object' ? (acc as Record<string, unknown>)[key] : undefined,
      obj,
    );
}

// Mirrors executors/structured.ts's checkField.
function checkField(actual: unknown, match: string, expected: unknown): boolean {
  switch (match) {
    case 'equals':
      return actual === expected;
    case 'exists':
      return actual !== undefined && actual !== null;
    case 'contains':
      if (typeof actual === 'string' && typeof expected === 'string') {
        return actual.includes(expected);
      }
      if (Array.isArray(actual)) {
        return actual.includes(expected);
      }
      return false;
    case 'notEquals':
      // An absent/null value passes: the point is "must not be this value".
      return actual !== expected;
    case 'oneOf':
      return Array.isArray(expected) && expected.includes(actual);
    case 'gte':
      return typeof actual === 'number' && typeof expected === 'number' && actual >= expected;
    case 'between':
      return (
        typeof actual === 'number' &&
        Array.isArray(expected) &&
        expected.length === 2 &&
        typeof expected[0] === 'number' &&
        typeof expected[1] === 'number' &&
        actual >= expected[0] &&
        actual <= expected[1]
      );
    default:
      return false;
  }
}

export function runToolCall(
  scenario: ToolCallScenario,
  toolCalls: InvokedToolCall[],
): ToolCallDetails {
  const calledTools = toolCalls.map((call) => call.name);

  // A '!'-prefixed tool inverts the assertion: the scenario passes only if
  // the named tool was NOT called this turn. Mirrors executors/tool-sequence.ts's
  // identical handling — argChecks are ignored, since a passing run has no
  // matched call to check them against.
  if (scenario.tool.startsWith('!')) {
    const forbidden = scenario.tool.slice(1);
    const offender = toolCalls.find((call) => call.name === forbidden);
    return {
      type: 'tool-call',
      expectedTool: scenario.tool,
      toolCalled: offender?.name ?? null,
      calledTools,
      ...(offender ? { matchedArgs: offender.args } : {}),
      fieldResults: [],
      score: offender ? 0 : 1,
    };
  }

  const match = toolCalls.find((call) => call.name === scenario.tool);

  if (!match) {
    return {
      type: 'tool-call',
      expectedTool: scenario.tool,
      toolCalled: null,
      calledTools,
      fieldResults: [],
      score: 0,
    };
  }

  const fieldResults: FieldCheckResult[] = (scenario.argChecks ?? []).map((check) => {
    const actual = resolvePath(match.args, check.path);
    return {
      path: check.path,
      match: check.match,
      expected: check.value,
      actual,
      passed: checkField(actual, check.match, check.value),
    };
  });

  // Unlike structured.ts (which scores 0 for an empty fieldChecks list — a
  // malformed scenario there), an empty argChecks here is the common case:
  // "was the right tool called at all" is the primary assertion.
  const score =
    fieldResults.length > 0 ? fieldResults.filter((r) => r.passed).length / fieldResults.length : 1;

  return {
    type: 'tool-call',
    expectedTool: scenario.tool,
    toolCalled: match.name,
    calledTools,
    matchedArgs: match.args,
    fieldResults,
    score,
  };
}
