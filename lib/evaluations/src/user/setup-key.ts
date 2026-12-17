import { contentHash } from './content-hash.js';

// Candidate identity (spec 5): provider name, model id and the sent values of
// the five sampling parameters. null means "server default". Base URL and seed
// are deliberately not part of it.
export interface CandidateIdentity {
  provider: string;
  model: string;
  temperature: number | null;
  topP: number | null;
  topK: number | null;
  repeatPenalty: number | null;
  numCtx: number | null;
}

export interface JudgeIdentity {
  provider: string;
  model: string;
}

export interface SetupKeyInput {
  candidate: CandidateIdentity;
  /** null when the Run has no Judge. */
  judge: JudgeIdentity | null;
  evaluationContentHash: string;
  /** null for a Built-In Evaluation or any Evaluation not tied to a skill. */
  skillContentHash?: string | null;
}

function candidateFields(c: CandidateIdentity): Record<string, unknown> {
  return {
    provider: c.provider,
    model: c.model,
    temperature: c.temperature ?? null,
    topP: c.topP ?? null,
    topK: c.topK ?? null,
    repeatPenalty: c.repeatPenalty ?? null,
    numCtx: c.numCtx ?? null,
  };
}

// A Leaderboard row is keyed by Candidate identity alone (spec 9).
export function candidateKey(candidate: CandidateIdentity): string {
  return contentHash({ candidate: candidateFields(candidate) });
}

// The Setup Key (spec 9): two Runs pool into one Report only when this is
// equal. Pooling, Compare, the regression callout and delete all group by it.
export function setupKey(input: SetupKeyInput): string {
  return contentHash({
    candidate: candidateFields(input.candidate),
    judge: input.judge ? { provider: input.judge.provider, model: input.judge.model } : null,
    evaluationContentHash: input.evaluationContentHash,
    skillContentHash: input.skillContentHash ?? null,
  });
}

// Identity of a Judge for caching its Judge Check. The Judge always runs at
// temperature 0, so provider and model are the whole identity.
export function judgeKey(judge: JudgeIdentity): string {
  return contentHash({ judge: { provider: judge.provider, model: judge.model } });
}
