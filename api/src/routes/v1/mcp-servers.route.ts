import { Router } from 'express';
import type { Request, Response } from 'express';
import { toolsManager } from '../../services/tools-manager.js';
import { configManager } from '../../config/env.js';
import {
  listMcpServersHandler,
  createMcpServerHandler,
  patchMcpServerHandler,
  deleteMcpServerHandler,
  testNewMcpServerHandler,
  testExistingMcpServerHandler,
  setMcpToolDefaultsHandler,
} from './mcp-servers.handlers.js';
import { asyncRoute } from './async-route.js';
import { applyMcpChanges } from '../../services/apply-mcp-changes.js';
import { invalidateAllAgents } from '../../agents/chat-agent.js';

export const mcpServersRouter = Router();

const onChange = (removedServer?: string) =>
  applyMcpChanges(toolsManager, { removedServer, invalidateAgents: invalidateAllAgents });

mcpServersRouter.get('/', (_req: Request, res: Response) => {
  const result = listMcpServersHandler(toolsManager);
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  res.json(result.data);
});

mcpServersRouter.post(
  '/',
  asyncRoute(async (req: Request, res: Response) => {
    const result = await createMcpServerHandler(toolsManager, req.body, onChange);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.status(201).json(result.data);
  }),
);

// Test-connection endpoints mirror providers.route.ts's embeddings/models
// test convention: the JSON body itself carries `ok`, not just the HTTP
// status — a failed connection is a normal 502 { ok: false, error }, not
// just a bare { error } like the CRUD routes above.
mcpServersRouter.post(
  '/test',
  asyncRoute(async (req: Request, res: Response) => {
    const result = await testNewMcpServerHandler(req.body);
    if (!result.ok) {
      res.status(result.status).json({ ok: false, error: result.error });
      return;
    }
    res.json({ ok: true, ...result.data });
  }),
);

mcpServersRouter.patch(
  '/:name',
  asyncRoute(async (req: Request, res: Response) => {
    const result = await patchMcpServerHandler(
      toolsManager,
      req.params['name'] as string,
      req.body,
      onChange,
    );
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result.data);
  }),
);

mcpServersRouter.delete(
  '/:name',
  asyncRoute(async (req: Request, res: Response) => {
    const result = await deleteMcpServerHandler(
      toolsManager,
      req.params['name'] as string,
      onChange,
    );
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.status(204).end();
  }),
);

mcpServersRouter.post(
  '/:name/test',
  asyncRoute(async (req: Request, res: Response) => {
    const result = await testExistingMcpServerHandler(
      toolsManager,
      req.params['name'] as string,
      req.body,
    );
    if (!result.ok) {
      res.status(result.status).json({ ok: false, error: result.error });
      return;
    }
    res.json({ ok: true, ...result.data });
  }),
);

// Enable/disable-all and the standing "new tools" default for one server's
// tools — edits config.yaml only, so it works while the server is unreachable.
mcpServersRouter.patch('/:name/tool-defaults', (req: Request, res: Response) => {
  const result = setMcpToolDefaultsHandler(
    toolsManager,
    req.params['name'] as string,
    req.body,
    configManager.getConfigDir(),
    () => configManager.reload(),
  );
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  res.json(result.data);
});
