import { createHash } from 'node:crypto';

// Deterministic JSON: object keys sorted recursively, `undefined` object
// members dropped (as JSON.stringify does), arrays kept in order. Two values
// that mean the same thing always serialise to the same string, which is what
// a fingerprint needs.
export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalise(value));
}

function canonicalise(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalise);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      const member = (value as Record<string, unknown>)[key];
      if (member !== undefined) out[key] = canonicalise(member);
    }
    return out;
  }
  return value;
}

export function contentHash(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value)).digest('hex');
}

// Evaluation Content Hash (GLOSSARY.md: Content Hash). Covers what the
// Evaluation measures: its Scenarios. Order-insensitive, so reordering cases
// does not split pooling; editing any case does.
export function evaluationContentHash(scenarios: readonly unknown[]): string {
  const sorted = scenarios.map(canonicalJson).sort();
  return contentHash({ scenarios: sorted });
}

export interface SkillContentHashInput {
  /** The exact expanded skill text the Candidate receives. */
  expandedSkillText: string;
  /** Tool names the skill makes visible. Order does not matter. */
  gatedToolNames: readonly string[];
}

// Skill Content Hash. Deliberately excludes evals.json: editing a skill's
// cases changes the Evaluation Content Hash, not the skill itself.
export function skillContentHash(input: SkillContentHashInput): string {
  return contentHash({
    text: input.expandedSkillText,
    tools: [...new Set(input.gatedToolNames)].sort(),
  });
}
