import { createHash } from 'node:crypto';
import { contentHash } from '../domain/hash.js';
import { capabilitiesToYaml } from '../domain/serialize.js';
import type { Capability, Eval, Report } from '../domain/schemas.js';
import type { TrialResult } from './run-loop.js';

// Server-only (node:crypto). Turns finished trials into the report the tool stores and reads.

export interface BuildReportInput {
  runId: string;
  provider: string;
  model: string;
  startedAt: string;
  finishedAt: string;
  status: NonNullable<Report['status']>;
  sampling?: Report['sampling'];
  harness?: Report['harness'];
  dataHash: string;
  /** How many trials each eval was meant to get, in run order. */
  expected: Map<string, number>;
  /** contentHash of each eval at run time. */
  evalHashes?: Map<string, string>;
  trials: TrialResult[];
}

export function buildReport(input: BuildReportInput): Report {
  const byEval = new Map<string, TrialResult[]>();
  for (const t of input.trials) byEval.set(t.evalId, [...(byEval.get(t.evalId) ?? []), t]);

  const results: Report['results'] = [];
  for (const [evalId, count] of input.expected) {
    const own = (byEval.get(evalId) ?? []).sort((a, b) => a.trial - b.trial);
    // An eval cut short by a cancel has too few trials to say anything about, so it is left out.
    if (own.length < count) continue;
    const lastFailure = [...own].reverse().find((t) => !t.passed);
    const evalHash = input.evalHashes?.get(evalId);
    results.push({
      evalId,
      trials: own.map((t) => t.passed),
      ...(evalHash ? { evalHash } : {}),
      ...(lastFailure?.failureCategory ? { failureCategory: lastFailure.failureCategory } : {}),
      ...(lastFailure?.transcript ? { transcript: lastFailure.transcript } : {}),
    });
  }

  return {
    runId: input.runId,
    model: input.model,
    provider: input.provider,
    startedAt: input.startedAt,
    finishedAt: input.finishedAt,
    status: input.status,
    ...(input.sampling ? { sampling: input.sampling } : {}),
    ...(input.harness ? { harness: input.harness } : {}),
    dataHash: input.dataHash,
    judge: 'none',
    results,
  };
}

/** Fingerprint of everything a run depends on: each eval's content, its capability, and the capabilities. */
export function computeDataHash(evals: Eval[], capabilities: Capability[]): string {
  const lines = evals
    .map((e) => `${e.id}:${e.capability ?? ''}:${contentHash(e)}`)
    .sort()
    .join('\n');
  const caps = capabilitiesToYaml([...capabilities].sort((a, b) => a.id.localeCompare(b.id)));
  return createHash('sha256')
    .update(lines)
    .update('\n--\n')
    .update(caps)
    .digest('hex')
    .slice(0, 16);
}
