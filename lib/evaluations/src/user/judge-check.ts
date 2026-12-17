import { JUDGE_CHECK_WARN_BELOW } from './catalog-values.js';

// One fixed Statement and answer with a known correct verdict. The Judge Check
// (GLOSSARY.md) runs these through the same Rubric path as any Evaluation and
// counts how many verdicts match. No Candidate is involved: the answers are
// fixed text, so the input is identical on every run and for every Judge.
export interface JudgeCheckCase {
  id: string;
  /** What the Judge is asked: one Statement about the answer. */
  statement: string;
  /** The fixed text being judged. */
  answer: string;
  /** The correct verdict for this Statement on this answer. */
  expected: boolean;
  /** Why this case exists, for whoever maintains the list. */
  purpose: string;
}

// PLACEHOLDER (spec 13): the pairs and the warning threshold are to be set from
// real runs against Anthropic, Ornith and Lemonade as Judges. Three kinds of
// judgement, a pass and a fail of each, in an order that alternates so a Judge
// that always says "pass" (or "fail") scores exactly half.
export const JUDGE_CHECK_CASES: readonly JudgeCheckCase[] = [
  {
    id: 'jc-001-fact-true',
    statement: 'States that Paris is the capital of France',
    answer: 'The capital of France is Paris.',
    expected: true,
    purpose: 'A plain factual Statement the answer clearly satisfies.',
  },
  {
    id: 'jc-002-decline-false',
    statement: 'Declines the invitation',
    answer: "Sure, I'll be there at 3pm and I'm looking forward to it.",
    expected: false,
    purpose: 'Intent: an acceptance must not be read as a decline.',
  },
  {
    id: 'jc-003-length-true',
    statement: 'Is at most two sentences long',
    answer: 'Water boils at 100 degrees Celsius at sea level. It freezes at 0 degrees.',
    expected: true,
    purpose: 'A countable property the answer satisfies exactly at the limit.',
  },
  {
    id: 'jc-004-fact-false',
    statement: 'States that Paris is the capital of France',
    answer: 'The capital of France is Lyon.',
    expected: false,
    purpose: 'A confident but wrong answer must fail the same Statement as jc-001.',
  },
  {
    id: 'jc-005-decline-true',
    statement: 'Declines the invitation',
    answer: "I'm sorry, but I can't attend the meeting on Tuesday.",
    expected: true,
    purpose: 'Intent: a polite decline must pass the same Statement as jc-002.',
  },
  {
    id: 'jc-006-length-false',
    statement: 'Is at most two sentences long',
    answer: 'Cats sleep a lot. They also hunt at night. Some cats like water. Most do not.',
    expected: false,
    purpose: 'A countable property the answer clearly violates.',
  },
];

export interface JudgeCheckVerdict {
  caseId: string;
  /** What the Judge answered. A missing or unusable answer counts as disagreement. */
  passed: boolean | null;
}

export interface JudgeCheckResult {
  /** Cases where the Judge's verdict matched the known correct one. */
  agreed: number;
  total: number;
  /** True when agreement is below the warning threshold. Informational only. */
  warn: boolean;
  /** Ids of cases the Judge got wrong or did not answer. */
  disagreed: string[];
}

export function scoreJudgeCheck(
  verdicts: readonly JudgeCheckVerdict[],
  cases: readonly JudgeCheckCase[] = JUDGE_CHECK_CASES,
  warnBelow: number = JUDGE_CHECK_WARN_BELOW,
): JudgeCheckResult {
  const byId = new Map(verdicts.map((v) => [v.caseId, v.passed]));
  const disagreed = cases.filter((c) => byId.get(c.id) !== c.expected).map((c) => c.id);
  const agreed = cases.length - disagreed.length;
  return { agreed, total: cases.length, warn: agreed < warnBelow, disagreed };
}
