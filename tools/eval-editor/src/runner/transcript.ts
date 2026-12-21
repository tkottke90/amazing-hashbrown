// What a failed trial writes down so a person (or a coding agent) can see what the model did.
// Pure and structural: it reads the few fields it needs from the harness's result details rather
// than importing the harness's types, so it is testable without a model.

export interface TrialDetails {
  type: string;
  expectedTool?: string;
  /** Every tool the model called this turn. */
  calledTools?: string[];
  /** The arguments of the call that matched the expected tool, verbatim. */
  matchedArgs?: Record<string, unknown>;
  fieldResults?: {
    path: string;
    match: string;
    expected?: unknown;
    actual?: unknown;
    passed: boolean;
  }[];
}

export function describeTrial(details: TrialDetails, actualOutput: string): string {
  const lines: string[] = [];
  if (details.type === 'tool-call' || details.type === 'tool-sequence') {
    const called = details.calledTools?.length ? details.calledTools.join(', ') : 'no tool call';
    lines.push(`Expected: ${details.expectedTool}`, `Called: ${called}`);
    // Without the arguments a failed check ("got undefined") cannot be told apart from a model
    // that put the value somewhere else.
    if (details.matchedArgs) lines.push(`Arguments: ${JSON.stringify(details.matchedArgs)}`);
    for (const f of details.fieldResults ?? [])
      if (!f.passed)
        lines.push(
          `Check failed: ${f.path} ${f.match} ${JSON.stringify(f.expected)} (got ${JSON.stringify(f.actual)})`,
        );
  }
  if (actualOutput) lines.push('', actualOutput);
  return lines.join('\n').trim();
}

/**
 * The harness only names a few failure kinds. When the model made no call at all but the eval
 * wanted one, say so: that is the commonest local-model failure and otherwise reads as "unknown".
 */
export function categoryFor(
  harnessCategory: string | null,
  details: TrialDetails,
  expectedToCall: boolean,
): string | null {
  if (harnessCategory) return harnessCategory;
  const isToolEval = details.type === 'tool-call' || details.type === 'tool-sequence';
  if (isToolEval && expectedToCall && !details.calledTools?.length) return 'no_tool_call';
  return null;
}
