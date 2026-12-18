import { Router } from 'express';
import { healthRouter } from './health.route.js';
import { chatRouter } from './chat.route.js';
import { artifactsRouter } from './artifacts.route.js';
import { settingsRouter } from './settings.route.js';
import { providersRouter } from './providers.route.js';
import { tracesRouter } from './traces.route.js';
import { usageRouter } from './usage.route.js';
import { threadsRouter } from './threads.route.js';
import { wikiRouter } from './wiki.route.js';
import { skillsRouter } from './skills.route.js';
import { workspacesRouter } from './workspaces.route.js';
import { projectsRouter } from './projects.route.js';
import { tasksRouter } from './tasks.route.js';
import { trackersRouter } from './trackers.route.js';
import { triggersRouter } from './triggers.route.js';
import { mcpServersRouter } from './mcp-servers.route.js';
import { dashboardsRouter } from './dashboards.route.js';
import { widgetsRouter } from './widgets.route.js';
import { metricsRouter } from './metrics.route.js';
import { toolSettingsRouter } from './tool-settings.route.js';
import { eventsRouter } from './events.route.js';
import { webhooksRouter } from './webhooks.route.js';
import { apiKeysRouter } from './api-keys.route.js';
import { rolesRouter } from './roles.route.js';
import { providerActivityRouter } from './provider-activity.route.js';
import {
  evaluationBatchesRouter,
  evaluationCandidatesRouter,
  evaluationCompareRouter,
  evaluationCustomCasesRouter,
  evaluationEstimatesRouter,
  evaluationCalibrationsRouter,
  evaluationJudgeChecksRouter,
  evaluationLeaderboardRouter,
  evaluationReportsRouter,
  evaluationsRouter,
} from './evaluations.route.js';

export const v1Router = Router();

v1Router.use('/health', healthRouter);
v1Router.use('/chat', chatRouter);
v1Router.use('/artifacts', artifactsRouter);
v1Router.use('/settings', settingsRouter);
v1Router.use('/providers', providersRouter);
v1Router.use('/traces', tracesRouter);
v1Router.use('/usage', usageRouter);
v1Router.use('/threads', threadsRouter);
v1Router.use('/wiki', wikiRouter);
v1Router.use('/skills', skillsRouter);
v1Router.use('/workspaces', workspacesRouter);
v1Router.use('/projects', projectsRouter);
v1Router.use('/tasks', tasksRouter);
v1Router.use('/events', eventsRouter);
v1Router.use('/trackers', trackersRouter);
v1Router.use('/triggers', triggersRouter);
v1Router.use('/mcp-servers', mcpServersRouter);
v1Router.use('/dashboards', dashboardsRouter);
v1Router.use('/widgets', widgetsRouter);
v1Router.use('/metrics', metricsRouter);
v1Router.use('/tool-settings', toolSettingsRouter);
v1Router.use('/webhooks', webhooksRouter);
v1Router.use('/api-keys', apiKeysRouter);
v1Router.use('/roles', rolesRouter);
v1Router.use('/provider-activity', providerActivityRouter);
v1Router.use('/evaluations', evaluationsRouter);
v1Router.use('/evaluation-estimates', evaluationEstimatesRouter);
v1Router.use('/evaluation-batches', evaluationBatchesRouter);
v1Router.use('/evaluation-leaderboard', evaluationLeaderboardRouter);
v1Router.use('/evaluation-reports', evaluationReportsRouter);
v1Router.use('/evaluation-compare', evaluationCompareRouter);
v1Router.use('/evaluation-candidates', evaluationCandidatesRouter);
v1Router.use('/evaluation-calibrations', evaluationCalibrationsRouter);
v1Router.use('/evaluation-judge-checks', evaluationJudgeChecksRouter);
v1Router.use('/evaluation-custom-cases', evaluationCustomCasesRouter);

v1Router.get('/', (_req, res) => {
  res.json({
    version: process.env.APP_VERSION,
    sha: process.env.APP_SHA,
  });
});
