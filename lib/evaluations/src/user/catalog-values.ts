// PLACEHOLDER VALUES. Every number in this file needs real runs against real
// models to calibrate, and only the repo owner can do that (root AGENTS.md,
// EDD rule 5; spec section 13). Nothing here may be reported as validated.
// They live in one file so calibration is a one-file change.

export const CAPABILITY_IDS = [
  'calls_tools',
  'chains_tools',
  'follows_instructions',
  'writes_well',
] as const;

export type CapabilityId = (typeof CAPABILITY_IDS)[number];

export const CAPABILITY_LABELS: Record<CapabilityId, string> = {
  calls_tools: 'Calls tools correctly',
  chains_tools: 'Chains tools to finish a task',
  follows_instructions: 'Follows instructions and skills',
  writes_well: 'Writes and summarizes well',
};

export type Verdict = 'works_well' | 'unreliable' | 'doesnt_work';

// Pooled Pass Rate (0 to 1): at or above `worksWellAtLeast` is Works well, at
// or above `unreliableAtLeast` is Unreliable, below that Doesn't work.
export const VERDICT_BANDS = {
  worksWellAtLeast: 0.9,
  unreliableAtLeast: 0.5,
} as const;

// A Capability is Not assessed when more than this share of its Trials errored.
export const MAX_ERRORED_SHARE = 0.2;

// Capability Weights for the Fit Score. Must sum to 1.
export const CAPABILITY_WEIGHTS: Record<CapabilityId, number> = {
  calls_tools: 0.35,
  chains_tools: 0.25,
  follows_instructions: 0.25,
  writes_well: 0.15,
};

export type Recommendation = 'full_agent' | 'sub_agent' | 'not_recommended';

// Role Floors: the minimum Verdict a Capability must reach for a role.
// A Capability absent from a role has no floor for it.
export type RoleFloors = Partial<Record<CapabilityId, Verdict>>;

export const ROLE_FLOORS: { fullAgent: RoleFloors; subAgent: RoleFloors } = {
  fullAgent: {
    calls_tools: 'works_well',
    chains_tools: 'works_well',
    follows_instructions: 'works_well',
    writes_well: 'unreliable',
  },
  subAgent: {
    calls_tools: 'works_well',
    follows_instructions: 'unreliable',
  },
};

// A Capability's Pass Rate falling by more than this many points between two
// comparable Reports is flagged by the regression callout.
export const REGRESSION_POINTS = 10;

// The Judge Check warns when a Judge agreed with fewer than this many of its
// known answers. Informational only; it never blocks a Run.
export const JUDGE_CHECK_WARN_BELOW = 5;

// Confirmation threshold in US dollars (also an `evaluations` config value).
export const CONFIRMATION_THRESHOLD_USD = 1.0;

// The Cost Estimate's low end assumes the model writes this share of its
// output ceiling; the high end assumes it writes all of it.
export const LOW_OUTPUT_FRACTION = 0.1;

// The spend guard stops a Batch once spend exceeds this multiple of the top of
// its Cost Estimate.
export const SPEND_GUARD_MULTIPLIER = 2;

// Largest text file inlined into a skill Scenario's prompt, in bytes.
export const MAX_INLINE_FILE_BYTES = 64 * 1024;

// Timeout Calibration: the derived limit is the larger of the normal call times
// CALIBRATION_NORMAL_FACTOR and the large call times CALIBRATION_LARGE_FACTOR,
// rounded up to CALIBRATION_ROUND_MS and clamped. Placeholders until calibrated
// against real machines.
export const CALIBRATION_NORMAL_FACTOR = 4;
export const CALIBRATION_LARGE_FACTOR = 1.5;
export const CALIBRATION_ROUND_MS = 30_000;
export const CALIBRATION_MIN_MS = 60_000;
export const CALIBRATION_MAX_MS = 30 * 60_000;

// The large call aims at this many prompt tokens, but never more than
// CALIBRATION_CONTEXT_SHARE of the model's context window.
export const CALIBRATION_LARGE_TOKENS = 40_000;
export const CALIBRATION_CONTEXT_SHARE = 0.8;
