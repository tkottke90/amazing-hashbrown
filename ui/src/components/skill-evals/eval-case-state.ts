import type { EvalCase, EvalCheck } from '@/services/skills-manage-api';

// Pure helpers for editing one eval case. Statements live in `assertions` (so old
// files keep working); every other kind of check is a typed entry in `checks`.

export type CheckKind = EvalCheck['kind'];

export interface CheckKindInfo {
  kind: CheckKind;
  label: string;
  /** Scored in code, so it works with no Judge. */
  needsJudge: false;
  /** Shown only under Advanced. */
  advanced: boolean;
  field: 'text' | 'tool' | 'pattern';
  placeholder: string;
}

export const CHECK_KINDS: CheckKindInfo[] = [
  {
    kind: 'contains',
    label: 'Response contains text',
    needsJudge: false,
    advanced: false,
    field: 'text',
    placeholder: 'Text the response must contain',
  },
  {
    kind: 'not_contains',
    label: "Response doesn't contain text",
    needsJudge: false,
    advanced: false,
    field: 'text',
    placeholder: 'Text the response must not contain',
  },
  {
    kind: 'calls_tool',
    label: 'Calls a tool',
    needsJudge: false,
    advanced: false,
    field: 'tool',
    placeholder: 'Tool name',
  },
  {
    kind: 'not_calls_tool',
    label: "Doesn't call a tool",
    needsJudge: false,
    advanced: false,
    field: 'tool',
    placeholder: 'Tool name',
  },
  {
    kind: 'matches',
    label: 'Matches a pattern (regex)',
    needsJudge: false,
    advanced: true,
    field: 'pattern',
    placeholder: 'Regular expression',
  },
];

export const kindInfo = (kind: CheckKind): CheckKindInfo =>
  CHECK_KINDS.find((k) => k.kind === kind) as CheckKindInfo;

export function newCase(): EvalCase {
  return { id: crypto.randomUUID(), prompt: '', expected_output: '', assertions: [] };
}

export const statementsOf = (c: EvalCase): string[] => c.assertions ?? [];
export const checksOf = (c: EvalCase): EvalCheck[] => c.checks ?? [];

/** One Statement per line; blank lines dropped. */
export function withStatements(c: EvalCase, text: string): EvalCase {
  return {
    ...c,
    assertions: text
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean),
  };
}

export function emptyCheck(kind: CheckKind): EvalCheck {
  switch (kind) {
    case 'contains':
    case 'not_contains':
      return { kind, text: '' };
    case 'calls_tool':
    case 'not_calls_tool':
      return { kind, tool: '' };
    case 'matches':
      return { kind, pattern: '' };
  }
}

export const withCheckAdded = (c: EvalCase, kind: CheckKind): EvalCase => ({
  ...c,
  checks: [...checksOf(c), emptyCheck(kind)],
});

export function withCheckValue(c: EvalCase, index: number, value: string): EvalCase {
  return {
    ...c,
    checks: checksOf(c).map((check, i) => {
      if (i !== index) return check;
      switch (check.kind) {
        case 'contains':
        case 'not_contains':
          return { ...check, text: value };
        case 'calls_tool':
        case 'not_calls_tool':
          return { ...check, tool: value };
        case 'matches':
          return { ...check, pattern: value };
      }
    }),
  };
}

export function withCheckRemoved(c: EvalCase, index: number): EvalCase {
  const checks = checksOf(c).filter((_, i) => i !== index);
  const { checks: _old, ...rest } = c;
  return checks.length > 0 ? { ...rest, checks } : rest;
}

function checkValue(check: EvalCheck): string {
  return check.kind === 'matches' ? check.pattern : 'tool' in check ? check.tool : check.text;
}

/** Why this case cannot be saved or run yet, or null when it is fine. */
export function caseProblem(c: EvalCase): string | null {
  if (!c.prompt.trim()) return 'Write what the user says.';
  if (statementsOf(c).length === 0 && checksOf(c).length === 0) {
    return 'Add at least one thing the response should do.';
  }
  for (const check of checksOf(c)) {
    if (!checkValue(check).trim()) return 'A check is empty.';
    if (check.kind === 'matches') {
      try {
        new RegExp(check.pattern);
      } catch {
        return 'A pattern is not a valid regular expression.';
      }
    }
  }
  return null;
}

/** Does any Statement need a Judge to be scored? */
export const needsJudge = (c: EvalCase): boolean => statementsOf(c).length > 0;
