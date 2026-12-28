import { Router } from 'express';
import type { Request, Response } from 'express';
import { toolsManager } from '../../services/tools-manager.js';
import { searchMcpPromptsHandler } from './mcp-prompts.handlers.js';
import { asyncRoute } from './async-route.js';

export const mcpPromptsRouter = Router();

mcpPromptsRouter.get(
  '/',
  asyncRoute(async (req: Request, res: Response) => {
    const q = (req.query.q as string | undefined)?.trim();
    res.json(await searchMcpPromptsHandler(toolsManager, q));
  }),
);
