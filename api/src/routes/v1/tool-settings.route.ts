import { Router } from 'express';
import type { Request, Response } from 'express';
import { toolsManager } from '../../services/tools-manager.js';
import { applyMcpChanges } from '../../services/apply-mcp-changes.js';
import { invalidateAllAgents } from '../../agents/chat-agent.js';
import { configManager, env } from '../../config/env.js';
import {
  listToolSettingsHandler,
  patchToolSettingHandler,
  deleteToolSettingHandler,
  refreshToolSettingsHandler,
  listAvailableEnvVarsHandler,
  type HandlerFailure,
} from './tool-settings.handlers.js';
import { asyncRoute } from './async-route.js';

export const toolSettingsRouter = Router();

// fieldErrors carries per-row env validation failures so the drawer can show
// each one next to its row (issue #220); absent for every other failure.
function sendFailure(res: Response, result: HandlerFailure): void {
  res.status(result.status).json({
    error: result.error,
    ...(result.fieldErrors ? { fieldErrors: result.fieldErrors } : {}),
  });
}

toolSettingsRouter.get('/', (_req: Request, res: Response) => {
  const result = listToolSettingsHandler(configManager.getConfigDir());
  if (!result.ok) {
    sendFailure(res, result);
    return;
  }
  res.json(result.data);
});

// Registered before the /:toolId routes so Express doesn't route "env-vars"
// through the toolId param path.
toolSettingsRouter.get('/shell_exec/env-vars', (_req: Request, res: Response) => {
  const result = listAvailableEnvVarsHandler();
  if (!result.ok) {
    sendFailure(res, result);
    return;
  }
  res.json(result.data);
});

toolSettingsRouter.patch('/:toolId', (req: Request, res: Response) => {
  const result = patchToolSettingHandler(
    req.params['toolId'] as string,
    req.body,
    configManager.getConfigDir(),
    () => configManager.reload(),
    env.providers.map((p) => p.name),
  );
  if (!result.ok) {
    sendFailure(res, result);
    return;
  }
  res.json(result.data);
});

toolSettingsRouter.delete('/:toolId', (req: Request, res: Response) => {
  const result = deleteToolSettingHandler(
    req.params['toolId'] as string,
    configManager.getConfigDir(),
    () => configManager.reload(),
  );
  if (!result.ok) {
    sendFailure(res, result);
    return;
  }
  res.json(result.data);
});

// Explicit user action only (the Settings > Tools "Refresh" button) — never
// triggered automatically by GET / just from loading the page, matching the
// existing MCP servers panel's "no side effects from viewing a page" rule.
toolSettingsRouter.post(
  '/refresh',
  asyncRoute(async (_req: Request, res: Response) => {
    const result = await refreshToolSettingsHandler(
      toolsManager,
      configManager.getConfigDir(),
      () => applyMcpChanges(toolsManager, { invalidateAgents: invalidateAllAgents }),
    );
    if (!result.ok) {
      sendFailure(res, result);
      return;
    }
    res.json(result.data);
  }),
);
