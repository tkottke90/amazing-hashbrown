import { Router } from 'express';
import type { Request, Response } from 'express';
import { asyncRoute } from './async-route.js';
import { getCurationDeps } from '../../services/curation.js';
import {
  addPageHandler,
  applyHandler,
  directHandler,
  bulkDecideHandler,
  decideHandler,
  discardHandler,
  draftHandler,
  getOpenRunHandler,
  itemDetailHandler,
  listPagesHandler,
  startRunHandler,
  type HandlerResult,
} from './curation.handlers.js';

export const curationRouter = Router();

function send<T>(res: Response, result: HandlerResult<T>, status = 200): void {
  if (result.ok) {
    res.status(status).json(result.data);
    return;
  }
  res.status(result.status).json({ error: result.error, conflicts: result.conflicts });
}

curationRouter.post(
  '/runs',
  asyncRoute(async (req: Request, res: Response) => {
    const result = startRunHandler(await getCurationDeps(), req.body);
    // Collection carries on after the response; it records its own failures.
    send(res, result.ok ? { ok: true, data: result.data.run } : result, 201);
  }),
);

curationRouter.get(
  '/runs/open',
  asyncRoute(async (_req: Request, res: Response) => {
    send(res, getOpenRunHandler(await getCurationDeps()));
  }),
);

curationRouter.put(
  '/items/:itemId/decision',
  asyncRoute(async (req: Request, res: Response) => {
    const { itemId } = req.params as { itemId: string };
    send(res, decideHandler(await getCurationDeps(), itemId, req.body));
  }),
);

curationRouter.post(
  '/items',
  asyncRoute(async (req: Request, res: Response) => {
    send(res, await addPageHandler(await getCurationDeps(), req.body), 201);
  }),
);

curationRouter.post(
  '/items/:itemId/direction',
  asyncRoute(async (req: Request, res: Response) => {
    const { itemId } = req.params as { itemId: string };
    send(res, await directHandler(await getCurationDeps(), itemId, req.body));
  }),
);

curationRouter.post(
  '/decisions',
  asyncRoute(async (req: Request, res: Response) => {
    send(res, bulkDecideHandler(await getCurationDeps(), req.body));
  }),
);

curationRouter.post(
  '/draft',
  asyncRoute(async (_req: Request, res: Response) => {
    const result = draftHandler(await getCurationDeps());
    // Drafting carries on after the response; it records its own failures.
    send(res, result.ok ? { ok: true, data: result.data.view } : result, 202);
  }),
);

curationRouter.post(
  '/apply',
  asyncRoute(async (_req: Request, res: Response) => {
    send(res, await applyHandler(await getCurationDeps()));
  }),
);

curationRouter.post(
  '/discard',
  asyncRoute(async (_req: Request, res: Response) => {
    send(res, discardHandler(await getCurationDeps()));
  }),
);

curationRouter.get(
  '/items/:itemId',
  asyncRoute(async (req: Request, res: Response) => {
    const { itemId } = req.params as { itemId: string };
    send(res, await itemDetailHandler(await getCurationDeps(), itemId));
  }),
);

curationRouter.get(
  '/pages',
  asyncRoute(async (_req: Request, res: Response) => {
    send(res, await listPagesHandler(await getCurationDeps()));
  }),
);
