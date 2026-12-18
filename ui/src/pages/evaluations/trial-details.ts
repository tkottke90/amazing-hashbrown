// A stored Trial's details vary by Scenario type, so this reads the few things a
// reader needs (what the model said, how each check was judged) and falls back
// to showing the raw JSON for anything else. It never throws on odd data.

export interface CheckVerdict {
  text: string;
  passed: boolean | null;
  reason?: string;
}

export interface ReadableTrial {
  response: string | null;
  /** Why the try errored (a timeout, a provider error), when it did. */
  error: string | null;
  checks: CheckVerdict[];
  raw: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function firstString(record: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.trim() !== '') return value;
  }
  return null;
}

function readChecks(value: unknown): CheckVerdict[] {
  if (!Array.isArray(value)) return [];
  const out: CheckVerdict[] = [];
  for (const item of value) {
    if (!isRecord(item)) continue;
    const text = firstString(item, ['text', 'label']);
    if (text === null) continue;
    out.push({
      text,
      passed: typeof item.passed === 'boolean' ? item.passed : null,
      ...(typeof item.reason === 'string' ? { reason: item.reason } : {}),
    });
  }
  return out;
}

export function readTrialDetails(details: unknown): ReadableTrial {
  const raw = details === undefined ? '' : JSON.stringify(details, null, 2);
  if (!isRecord(details)) return { response: null, error: null, checks: [], raw };

  // A Judge's per-criterion reasons can sit on the Trial itself or one level down.
  const judge = isRecord(details.responseJudge) ? details.responseJudge : details;
  const checks = [...readChecks(details.checks), ...readChecks(judge.criteria)];

  return {
    response: firstString(details, ['response', 'actualOutput']),
    error: firstString(details, ['error']),
    checks,
    raw,
  };
}
