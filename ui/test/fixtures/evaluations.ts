import type {
  CandidateIdentity,
  CapabilityAssessments,
  Report,
  BatchSnapshot,
} from '@/services/evaluations-types';

export const candidate = (model = 'qwen3'): CandidateIdentity => ({
  provider: 'local',
  model,
  temperature: 0,
  topP: null,
  topK: null,
  repeatPenalty: null,
  numCtx: null,
});

export const assessments = (
  overrides: Partial<CapabilityAssessments> = {},
): CapabilityAssessments => ({
  calls_tools: { verdict: 'works_well', passRate: 0.95, errored: 0, trials: 20 },
  chains_tools: { verdict: 'unreliable', passRate: 0.7, errored: 1, trials: 20 },
  follows_instructions: { verdict: 'works_well', passRate: 0.92, errored: 0, trials: 20 },
  writes_well: { verdict: 'doesnt_work', passRate: 0.3, errored: 0, trials: 20 },
  ...overrides,
});

export const report = (o: Partial<Report> = {}): Report => ({
  setupKey: 'sk-1',
  candidateKey: 'ck-1',
  candidate: candidate(),
  judge: { provider: 'cloud', model: 'judge-1' },
  skillContentHash: null,
  catalogVersion: '1',
  trialsPerScenario: 3,
  startedAt: '2026-12-17T10:00:00Z',
  endedAt: '2026-12-17T10:20:00Z',
  durationMs: null,
  durationApproximate: false,
  durationIncomplete: false,
  evaluations: [],
  capabilities: assessments(),
  fitScore: 72,
  recommendation: 'sub_agent',
  complete: true,
  partialReasons: [],
  totalCostUsd: 0,
  costIncomplete: false,
  ...o,
});

export const batch = (o: Partial<BatchSnapshot> = {}): BatchSnapshot => ({
  batchId: 'b1',
  createdAt: '2026-12-17T10:00:00Z',
  endedAt: null,
  stopReason: null,
  runningAt: null,
  durationMs: null,
  durationApproximate: false,
  finished: false,
  candidate: { provider: 'lemonade', model: 'qwen' },
  judge: null,
  warming: null,
  current: null,
  runs: [
    {
      runId: 'r1',
      evaluationId: 'ev-a',
      capability: 'calls_tools',
      setupKey: 'sk-1',
      status: 'queued',
      runningAt: null,
      durationMs: null,
      durationApproximate: false,
      evaluationName: 'Calls tools (core)',
      plannedTrials: 4,
      trials: { passed: 0, failed: 0, errored: 0, unscored: 0 },
    },
    {
      runId: 'r2',
      evaluationId: 'ev-b',
      capability: 'writes_well',
      setupKey: 'sk-1',
      status: 'queued',
      runningAt: null,
      durationMs: null,
      durationApproximate: false,
      evaluationName: 'Writes well',
      plannedTrials: 2,
      trials: { passed: 0, failed: 0, errored: 0, unscored: 0 },
    },
  ],
  ...o,
});
