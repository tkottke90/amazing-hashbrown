import { CAPABILITY_IDS, CAPABILITY_LABELS, type CapabilityId } from './catalog-values.js';
import type { Report } from './report.js';

// Rule-generated sentences for a Report (spec 4 and 8). Plain rules over typed
// facts, never an LLM: the same Report always reads the same way. They suggest
// a lever and never apply one.

export type FailureMode = 'no_tool_call' | 'wrong_tool_or_args' | 'prose_question' | 'other';

export interface FailedTrialEvidence {
  /** The tool the Scenario expected, if it was a tool Scenario. */
  expectedTool: string | null;
  /** Names of the tool calls the model actually made. */
  toolCallNames: readonly string[];
  /** The model asked its question as plain text instead of calling ask_user. The
   * dev harness already detects this (see getFailureCategory); callers pass its answer. */
  proseQuestion: boolean;
}

// Three distinct ways a tool Scenario fails, which call for different advice.
export function classifyFailure(evidence: FailedTrialEvidence): FailureMode {
  if (evidence.proseQuestion) return 'prose_question';
  if (evidence.expectedTool !== null) {
    return evidence.toolCallNames.length === 0 ? 'no_tool_call' : 'wrong_tool_or_args';
  }
  return 'other';
}

export type Consistency = 'always' | 'sometimes' | 'never';

// "Fails every time" and "fails sometimes" are different problems: the first is
// a gap, the second may be noise (Trials exist to tell them apart).
export function passConsistency(passed: number, scored: number): Consistency | null {
  if (scored <= 0) return null;
  if (passed === scored) return 'always';
  if (passed === 0) return 'never';
  return 'sometimes';
}

const MODE_PRIORITY: FailureMode[] = [
  'prose_question',
  'no_tool_call',
  'wrong_tool_or_args',
  'other',
];

export function dominantFailure(modes: readonly FailureMode[]): FailureMode | null {
  if (modes.length === 0) return null;
  const counts = new Map<FailureMode, number>();
  for (const mode of modes) counts.set(mode, (counts.get(mode) ?? 0) + 1);
  return [...counts.entries()].sort(
    (a, b) => b[1] - a[1] || MODE_PRIORITY.indexOf(a[0]) - MODE_PRIORITY.indexOf(b[0]),
  )[0]![0];
}

// The assessed Capability with the lowest Pass Rate; ties keep catalog order.
export function weakestCapability(report: Report): CapabilityId | null {
  if (!report.capabilities) return null;
  const assessments = report.capabilities;
  let weakest: CapabilityId | null = null;
  for (const id of CAPABILITY_IDS) {
    const rate = assessments[id].passRate;
    if (rate === null) continue;
    const best = weakest === null ? null : assessments[weakest].passRate;
    if (weakest === null || (best !== null && rate < best)) weakest = id;
  }
  return weakest;
}

export function headlineSentence(report: Report): string {
  if (!report.capabilities)
    return 'This Evaluation reports its own Pass Rate; it has no Recommendation.';
  const notAssessed = CAPABILITY_IDS.filter(
    (id) => report.capabilities?.[id].verdict === 'not_assessed',
  );
  if (report.recommendation === null) {
    const n = notAssessed.length;
    return `Not enough results for a Recommendation yet: ${n} of ${CAPABILITY_IDS.length} capabilities ${n === 1 ? 'is' : 'are'} not assessed.`;
  }
  const weakest = weakestCapability(report);
  const weak = weakest ? CAPABILITY_LABELS[weakest].toLowerCase() : null;
  switch (report.recommendation) {
    case 'full_agent':
      return 'Recommended as a full agent: it did well enough on every capability to run the main conversation.';
    case 'sub_agent':
      return `Recommended as a sub-agent for focused tasks, not as the main agent${weak ? `; weakest on ${weak}` : ''}.`;
    case 'not_recommended':
      return `Not recommended${weak ? `: weakest on ${weak}` : ''}.`;
  }
}

const LEVER: Record<FailureMode, string> = {
  prose_question:
    'It asks questions in plain text instead of using the ask-user tool, so a model with stronger tool-calling support may behave better.',
  no_tool_call:
    'It describes calling a tool instead of calling it, so a model with stronger tool-calling support may behave better.',
  wrong_tool_or_args:
    'It calls tools but picks the wrong one or the wrong arguments; a larger or newer model in the same family may do better.',
  other: 'Look at the failing Scenarios below to see what the responses have in common.',
};

export function leverSentence(input: {
  capability: CapabilityId;
  dominant: FailureMode | null;
  consistency: Consistency | null;
}): string {
  const label = CAPABILITY_LABELS[input.capability].toLowerCase();
  if (input.consistency === 'sometimes') {
    return `Results on ${label} vary between Trials. Try a lower temperature, or the Reproducible preset, to see whether this is noise.`;
  }
  const lever = LEVER[input.dominant ?? 'other'];
  const prefix =
    input.consistency === 'never'
      ? `${label[0]!.toUpperCase()}${label.slice(1)} fails every time. `
      : '';
  return `${prefix}${lever}`;
}
