import type {
  CapabilityId,
  CapabilityVerdict,
  NotAssessedReason,
  Recommendation,
  SetupField,
} from '@/services/evaluations-types';

export const CAPABILITY_IDS: readonly CapabilityId[] = [
  'calls_tools',
  'chains_tools',
  'follows_instructions',
  'writes_well',
];

export const CAPABILITY_LABELS: Record<CapabilityId, string> = {
  calls_tools: 'Calls tools correctly',
  chains_tools: 'Chains tools to finish a task',
  follows_instructions: 'Follows instructions and skills',
  writes_well: 'Writes and summarizes well',
};

export const VERDICT_LABELS: Record<CapabilityVerdict, string> = {
  works_well: 'Works well',
  unreliable: 'Unreliable',
  doesnt_work: "Doesn't work",
  not_assessed: 'Not assessed',
};

export const RECOMMENDATION_LABELS: Record<Recommendation, string> = {
  full_agent: 'Full agent',
  sub_agent: 'Sub-agent',
  not_recommended: 'Not recommended',
};

export const NOT_ASSESSED_REASONS: Record<NotAssessedReason, string> = {
  missing_run: 'Not every evaluation for this capability has run yet.',
  unscored: 'Some checks needed a Judge and were not scored.',
  no_scored_trials: 'No trial produced a score.',
  too_many_errored: 'More than 20% of trials errored (timeouts or provider errors).',
};

export const SETUP_FIELD_LABELS: Record<SetupField, string> = {
  provider: 'Provider',
  model: 'Model',
  temperature: 'Temperature',
  topP: 'Top P',
  topK: 'Top K',
  repeatPenalty: 'Repeat penalty',
  numCtx: 'Context size',
  judge: 'Judge',
  catalogVersion: 'Catalog version',
  skillContentHash: 'Skill version',
  trialsPerScenario: 'Tries per scenario',
};

export function formatPercent(rate: number | null): string {
  return rate === null ? 'No score' : `${Math.round(rate * 100)}%`;
}

export function formatDuration(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return 'under a minute';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return `${hours} h ${minutes % 60} min`;
}

export function formatUsd(value: number): string {
  return value < 0.01 ? '<$0.01' : `$${value.toFixed(2)}`;
}
