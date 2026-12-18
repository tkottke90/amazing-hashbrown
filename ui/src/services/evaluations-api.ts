import { RequestError, request } from '@/utils/fetch.utils';
import type { EvalCase } from './skills-manage-api';
import type {
  BatchRequest,
  BatchSnapshot,
  CalibrationStatus,
  Comparison,
  EstimateResponse,
  JudgeIdentity,
  LeaderboardRow,
  Report,
  ReportDetail,
  StoredJudgeCheck,
  TrialDetailRow,
} from './evaluations-types';

const json = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

export const estimateBatch = (req: BatchRequest): Promise<EstimateResponse> =>
  request('/api/v1/evaluation-estimates', json(req));

export const startBatch = (req: BatchRequest): Promise<{ batchId: string; runIds: string[] }> =>
  request('/api/v1/evaluation-batches', json(req));

export const getBatch = (id: string): Promise<BatchSnapshot> =>
  request(`/api/v1/evaluation-batches/${encodeURIComponent(id)}`);

export const getActiveBatch = (): Promise<{ batch: BatchSnapshot | null }> =>
  request('/api/v1/evaluation-batches/active');

export const stopBatch = (id: string): Promise<{ stopped: true }> =>
  request(`/api/v1/evaluation-batches/${encodeURIComponent(id)}/stop`, { method: 'POST' });

export const batchEventsUrl = (id: string): string =>
  `/api/v1/evaluation-batches/${encodeURIComponent(id)}/events`;

export const getLeaderboard = (): Promise<LeaderboardRow[]> =>
  request('/api/v1/evaluation-leaderboard');

export const listReports = (): Promise<Report[]> => request('/api/v1/evaluation-reports');

export const getReport = (setupKey: string): Promise<ReportDetail> =>
  request(`/api/v1/evaluation-reports/${encodeURIComponent(setupKey)}`);

export const getTrialDetails = (setupKey: string, scenario: string): Promise<TrialDetailRow[]> =>
  request(
    `/api/v1/evaluation-reports/${encodeURIComponent(setupKey)}/trials?scenario=${encodeURIComponent(scenario)}`,
  );

export const deleteReport = (setupKey: string): Promise<{ deleted: number }> =>
  request(`/api/v1/evaluation-reports/${encodeURIComponent(setupKey)}`, { method: 'DELETE' });

export const deleteCandidate = (candidateKey: string): Promise<{ deleted: number }> =>
  request(`/api/v1/evaluation-candidates/${encodeURIComponent(candidateKey)}`, {
    method: 'DELETE',
  });

export const compareReports = (a: string, b: string): Promise<Comparison> =>
  request(`/api/v1/evaluation-compare?a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}`);

export const runJudgeCheck = (judge: JudgeIdentity, force = false): Promise<StoredJudgeCheck> =>
  request('/api/v1/evaluation-judge-checks', json({ judge, force }));

// A built-in skill's own cases are read-only; a user's Custom Evaluation lives here.
// 409 not_builtin_skill means the skill keeps its cases in its own evals.json.
export const listCustomCases = (skill: string): Promise<EvalCase[]> =>
  request(`/api/v1/evaluation-custom-cases/${encodeURIComponent(skill)}`);

export const saveCustomCase = (skill: string, evalCase: EvalCase): Promise<EvalCase> =>
  request(`/api/v1/evaluation-custom-cases/${encodeURIComponent(skill)}`, {
    ...json(evalCase),
    method: 'PUT',
  });

export const deleteCustomCase = (skill: string, caseId: string): Promise<{ deleted: true }> =>
  request(
    `/api/v1/evaluation-custom-cases/${encodeURIComponent(skill)}/${encodeURIComponent(caseId)}`,
    { method: 'DELETE' },
  );

const calibrationQuery = (provider: string, model: string): string =>
  `provider=${encodeURIComponent(provider)}&model=${encodeURIComponent(model)}`;

export const getCalibration = (provider: string, model: string): Promise<CalibrationStatus> =>
  request(`/api/v1/evaluation-calibrations?${calibrationQuery(provider, model)}`);

export const startCalibration = (provider: string, model: string): Promise<{ started: true }> =>
  request('/api/v1/evaluation-calibrations', json({ provider, model }));

export const stopCalibration = (): Promise<{ stopped: true }> =>
  request('/api/v1/evaluation-calibrations/stop', { method: 'POST' });

export const deleteCalibration = (provider: string, model: string): Promise<{ deleted: true }> =>
  request(`/api/v1/evaluation-calibrations?${calibrationQuery(provider, model)}`, {
    method: 'DELETE',
  });

// The Report as one YAML file (summary plus every Trial's stored details).
export async function exportReportYaml(
  setupKey: string,
): Promise<{ filename: string; yaml: string }> {
  const res = await fetch(`/api/v1/evaluation-reports/${encodeURIComponent(setupKey)}/export`);
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new RequestError(body.error ?? `Request failed: ${res.status}`, res.status);
  }
  const disposition = res.headers.get('Content-Disposition') ?? '';
  const filename = /filename="([^"]+)"/.exec(disposition)?.[1] ?? 'evaluation-report.yaml';
  return { filename, yaml: await res.text() };
}
