import type { FailedTrialEvidence } from '@tkottke90/evaluations';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function names(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

// Reads the stored details of a failed Trial into the facts classifyFailure
// needs. Details are stored as opaque JSON and their shape varies by Scenario
// type, so this is deliberately forgiving: anything unrecognised reads as "no
// evidence" (classified `other`) and never throws.
export function failureEvidenceFrom(details: unknown): FailedTrialEvidence {
  if (!isRecord(details)) return { expectedTool: null, toolCallNames: [], proseQuestion: false };

  const expectedTool = typeof details.expectedTool === 'string' ? details.expectedTool : null;
  const called = names(details.calledTools);
  // Older results carry only the matched call's name.
  if (called.length === 0 && typeof details.toolCalled === 'string') {
    called.push(details.toolCalled);
  }
  // A skill Scenario records its calls as { name } objects.
  if (called.length === 0 && Array.isArray(details.toolCalls)) {
    for (const call of details.toolCalls) {
      if (isRecord(call) && typeof call.name === 'string') called.push(call.name);
    }
  }
  return {
    expectedTool,
    toolCallNames: called,
    proseQuestion: isRecord(details.proseQuestion),
  };
}
