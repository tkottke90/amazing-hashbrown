import {
  CAPABILITY_IDS,
  CAPABILITY_WEIGHTS,
  MAX_ERRORED_SHARE,
  ROLE_FLOORS,
  VERDICT_BANDS,
  type CapabilityId,
  type Recommendation,
  type RoleFloors,
  type Verdict,
} from './catalog-values.js';

// Trial counts for one Evaluation, pooled over the Runs of one Setup Key.
export interface EvaluationTally {
  evaluationId: string;
  passed: number;
  failed: number;
  /** Excluded from the Pass Rate (spec 5). */
  errored: number;
  /** Could not be scored, e.g. a Statement with no Judge. */
  unscored: number;
}

export type NotAssessedReason =
  'missing_run' | 'unscored' | 'no_scored_trials' | 'too_many_errored';

export type CapabilityVerdict = Verdict | 'not_assessed';

export interface CapabilityAssessment {
  verdict: CapabilityVerdict;
  /** Pooled Pass Rate 0 to 1, or null when there are no scored Trials. */
  passRate: number | null;
  errored: number;
  trials: number;
  notAssessedReason?: NotAssessedReason;
}

const VERDICT_RANK: Record<Verdict, number> = { doesnt_work: 0, unreliable: 1, works_well: 2 };

export function verdictRank(verdict: Verdict): number {
  return VERDICT_RANK[verdict];
}

export function verdictForPassRate(passRate: number): Verdict {
  if (passRate >= VERDICT_BANDS.worksWellAtLeast) return 'works_well';
  if (passRate >= VERDICT_BANDS.unreliableAtLeast) return 'unreliable';
  return 'doesnt_work';
}

// Spec 4: a Capability is Not assessed unless every Built-In Evaluation serving
// it has a Run, no judge-scored Trial went unscored, and no more than 20% of
// its Trials errored. Otherwise its Verdict comes from the pooled Pass Rate.
export function assessCapability(input: {
  expectedEvaluationIds: readonly string[];
  tallies: readonly EvaluationTally[];
}): CapabilityAssessment {
  const present = new Map(input.tallies.map((t) => [t.evaluationId, t]));
  const relevant = input.expectedEvaluationIds
    .map((id) => present.get(id))
    .filter((t): t is EvaluationTally => t !== undefined);

  const passed = sum(relevant, (t) => t.passed);
  const failed = sum(relevant, (t) => t.failed);
  const errored = sum(relevant, (t) => t.errored);
  const unscored = sum(relevant, (t) => t.unscored);
  const trials = passed + failed + errored + unscored;
  const scored = passed + failed;
  const passRate = scored > 0 ? passed / scored : null;
  const base = { passRate, errored, trials };

  if (input.expectedEvaluationIds.some((id) => !present.has(id))) {
    return { ...base, verdict: 'not_assessed', notAssessedReason: 'missing_run' };
  }
  if (unscored > 0) {
    return { ...base, verdict: 'not_assessed', notAssessedReason: 'unscored' };
  }
  if (passRate === null) {
    return { ...base, verdict: 'not_assessed', notAssessedReason: 'no_scored_trials' };
  }
  if (trials > 0 && errored / trials > MAX_ERRORED_SHARE) {
    return { ...base, verdict: 'not_assessed', notAssessedReason: 'too_many_errored' };
  }
  return { ...base, verdict: verdictForPassRate(passRate) };
}

function sum<T>(items: readonly T[], pick: (item: T) => number): number {
  return items.reduce((total, item) => total + pick(item), 0);
}

export type CapabilityAssessments = Record<CapabilityId, CapabilityAssessment>;

function allAssessed(assessments: CapabilityAssessments): boolean {
  return CAPABILITY_IDS.every((id) => assessments[id].verdict !== 'not_assessed');
}

// Spec 4: the Capability-Weight-weighted sum, on a 0 to 100 scale. Given only
// when every Capability has a Verdict; cost never feeds it.
export function fitScore(
  assessments: CapabilityAssessments,
  weights: Record<CapabilityId, number> = CAPABILITY_WEIGHTS,
): number | null {
  if (!allAssessed(assessments)) return null;
  return CAPABILITY_IDS.reduce(
    (total, id) => total + weights[id] * (assessments[id].passRate ?? 0) * 100,
    0,
  );
}

function meetsFloors(assessments: CapabilityAssessments, floors: RoleFloors): boolean {
  return CAPABILITY_IDS.every((id) => {
    const floor = floors[id];
    if (!floor) return true;
    const verdict = assessments[id].verdict;
    return verdict !== 'not_assessed' && verdictRank(verdict) >= verdictRank(floor);
  });
}

// Spec 4: given only when every Capability has a Verdict. Full Agent implies
// Sub-Agent, so a Full Agent must also clear the Sub-Agent floors; a floor
// table that would let it skip them cannot produce an inconsistent answer.
export function recommend(
  assessments: CapabilityAssessments,
  floors: { fullAgent: RoleFloors; subAgent: RoleFloors } = ROLE_FLOORS,
): Recommendation | null {
  if (!allAssessed(assessments)) return null;
  const sub = meetsFloors(assessments, floors.subAgent);
  if (sub && meetsFloors(assessments, floors.fullAgent)) return 'full_agent';
  if (sub) return 'sub_agent';
  return 'not_recommended';
}
