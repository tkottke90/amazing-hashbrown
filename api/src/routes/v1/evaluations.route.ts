import { Router } from 'express';
import type { Request, Response } from 'express';
import { evaluationEvents } from '../../services/evaluations/evaluation-service.js';
import {
  deleteCustomCaseHandler,
  listCustomCasesHandler,
  upsertCustomCaseHandler,
} from './evaluation-custom-cases.handlers.js';
import {
  deleteCalibrationHandler,
  getCalibrationHandler,
  startCalibrationHandler,
  stopCalibrationHandler,
} from './evaluation-calibrations.handlers.js';
import { getJudgeCheckHandler, runJudgeCheckHandler } from './evaluation-judge-checks.handlers.js';
import {
  compareHandler,
  deleteCandidateHandler,
  deleteReportHandler,
  exportReportHandler,
  getReportHandler,
  getTrialDetailsHandler,
  leaderboardHandler,
  listReportsHandler,
} from './evaluation-reports.handlers.js';
import {
  batchSnapshot,
  estimateHandler,
  getActiveBatchHandler,
  getBatchHandler,
  listEvaluationsHandler,
  startBatchHandler,
  stopBatchHandler,
  type EvaluationFailure,
  type EvaluationResult,
} from './evaluations.handlers.js';
import {
  calibrationDeps,
  customCaseDeps,
  evaluationDeps,
  judgeCheckDeps,
  reportDeps,
} from './evaluations.deps.js';
import { startSseKeepalive } from './sse-keepalive.js';

// Thin wiring for user-facing Evaluations (spec 10): every route hands its input
// to a handler and maps the result onto HTTP. Logic and tests live in the
// *.handlers.ts files.

function sendFailure(res: Response, failure: EvaluationFailure): void {
  res.status(failure.status).json({
    error: failure.error,
    ...(failure.code ? { code: failure.code } : {}),
    ...(failure.fieldErrors ? { fieldErrors: failure.fieldErrors } : {}),
    ...(failure.extra ?? {}),
  });
}

function reply<T>(res: Response, result: EvaluationResult<T>, status = 200): void {
  if (!result.ok) return sendFailure(res, result);
  res.status(status).json(result.data);
}

const param = (req: Request, name: string): string => req.params[name] as string;
const query = (req: Request, name: string): string | undefined => {
  const value = req.query[name];
  return typeof value === 'string' ? value : undefined;
};

// GET /evaluations
export const evaluationsRouter = Router();
evaluationsRouter.get('/', (_req, res) => reply(res, listEvaluationsHandler(evaluationDeps())));

// POST /evaluation-estimates
export const evaluationEstimatesRouter = Router();
evaluationEstimatesRouter.post('/', async (req, res) =>
  reply(res, await estimateHandler(evaluationDeps(), req.body)),
);

// /evaluation-batches
export const evaluationBatchesRouter = Router();

evaluationBatchesRouter.post('/', async (req, res) =>
  reply(res, await startBatchHandler(evaluationDeps(), req.body), 202),
);

// Registered before /:id so "active" is not read as a Batch id.
evaluationBatchesRouter.get('/active', (_req, res) =>
  reply(res, getActiveBatchHandler(evaluationDeps())),
);

evaluationBatchesRouter.get('/:id', (req, res) =>
  reply(res, getBatchHandler(evaluationDeps(), param(req, 'id'))),
);

evaluationBatchesRouter.post('/:id/stop', (req, res) =>
  reply(res, stopBatchHandler(evaluationDeps(), param(req, 'id'))),
);

// Progress stream: a snapshot first, then live events until the Batch ends. The
// snapshot is read and the listener attached in the same tick, so no event can
// fall between them, and a reconnecting client needs no replay (spec 6).
evaluationBatchesRouter.get('/:id/events', (req: Request, res: Response) => {
  const batchId = param(req, 'id');
  const { store } = evaluationDeps();
  const snapshot = batchSnapshot(store, batchId, evaluationDeps().orchestrator.liveStatus(batchId));
  if (!snapshot) {
    res.status(404).json({ error: `Batch "${batchId}" was not found` });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  const send = (data: unknown): void => {
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  };
  send({ type: 'snapshot', ...snapshot });
  if (snapshot.finished) {
    res.end();
    return;
  }

  const stopKeepalive = startSseKeepalive(res);
  let unsubscribe = (): void => undefined;
  const finish = (): void => {
    unsubscribe();
    stopKeepalive();
    if (!res.writableEnded) res.end();
  };
  unsubscribe = evaluationEvents.subscribe(batchId, (event) => {
    send(event);
    if (event.type === 'batch_finished') finish();
  });
  req.on('close', finish);
});

// GET /evaluation-leaderboard
export const evaluationLeaderboardRouter = Router();
evaluationLeaderboardRouter.get('/', (_req, res) => reply(res, leaderboardHandler(reportDeps())));

// /evaluation-reports
export const evaluationReportsRouter = Router();
evaluationReportsRouter.get('/', (_req, res) => reply(res, listReportsHandler(reportDeps())));
evaluationReportsRouter.get('/:setupKey', async (req, res) =>
  reply(res, await getReportHandler(reportDeps(), param(req, 'setupKey'))),
);
evaluationReportsRouter.get('/:setupKey/export', async (req, res) => {
  const result = await exportReportHandler(reportDeps(), param(req, 'setupKey'));
  if (!result.ok) return sendFailure(res, result);
  res
    .type('application/yaml')
    .set('Content-Disposition', `attachment; filename="${result.data.filename}"`)
    .send(result.data.yaml);
});
evaluationReportsRouter.get('/:setupKey/trials', (req, res) =>
  reply(res, getTrialDetailsHandler(reportDeps(), param(req, 'setupKey'), query(req, 'scenario'))),
);
evaluationReportsRouter.delete('/:setupKey', (req, res) =>
  reply(res, deleteReportHandler(reportDeps(), param(req, 'setupKey'))),
);

// GET /evaluation-compare?a=&b=
export const evaluationCompareRouter = Router();
evaluationCompareRouter.get('/', (req, res) =>
  reply(res, compareHandler(reportDeps(), query(req, 'a'), query(req, 'b'))),
);

// DELETE /evaluation-candidates/:candidateKey
export const evaluationCandidatesRouter = Router();
evaluationCandidatesRouter.delete('/:candidateKey', (req, res) =>
  reply(res, deleteCandidateHandler(reportDeps(), param(req, 'candidateKey'))),
);

// /evaluation-judge-checks
export const evaluationJudgeChecksRouter = Router();
evaluationJudgeChecksRouter.post('/', async (req, res) =>
  reply(res, await runJudgeCheckHandler(judgeCheckDeps(), req.body)),
);
evaluationJudgeChecksRouter.get('/', (req, res) =>
  reply(res, getJudgeCheckHandler(judgeCheckDeps(), query(req, 'provider'), query(req, 'model'))),
);

// /evaluation-calibrations  (Timeout Calibration of one model)
export const evaluationCalibrationsRouter = Router();
evaluationCalibrationsRouter.post('/', (req, res) =>
  reply(res, startCalibrationHandler(calibrationDeps(), req.body), 202),
);
evaluationCalibrationsRouter.post('/stop', (_req, res) =>
  reply(res, stopCalibrationHandler(calibrationDeps())),
);
evaluationCalibrationsRouter.get('/', (req, res) =>
  reply(res, getCalibrationHandler(calibrationDeps(), query(req, 'provider'), query(req, 'model'))),
);
evaluationCalibrationsRouter.delete('/', (req, res) =>
  reply(
    res,
    deleteCalibrationHandler(calibrationDeps(), query(req, 'provider'), query(req, 'model')),
  ),
);

// /evaluation-custom-cases/:skill  (a built-in skill's Custom Evaluation)
export const evaluationCustomCasesRouter = Router();
evaluationCustomCasesRouter.get('/:skill', (req, res) =>
  reply(res, listCustomCasesHandler(customCaseDeps(), param(req, 'skill'))),
);
evaluationCustomCasesRouter.put('/:skill', (req, res) =>
  reply(res, upsertCustomCaseHandler(customCaseDeps(), param(req, 'skill'), req.body)),
);
evaluationCustomCasesRouter.delete('/:skill/:caseId', (req, res) =>
  reply(res, deleteCustomCaseHandler(customCaseDeps(), param(req, 'skill'), param(req, 'caseId'))),
);
