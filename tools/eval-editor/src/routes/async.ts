import type { NextFunction, Request, RequestHandler, Response } from 'express';

// Express 4 does not forward rejected promises, so each async route is wrapped.
export const wrap =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<void>): RequestHandler =>
  (req, res, next) => {
    fn(req, res, next).catch(next);
  };

const FLASH: Record<string, (n: string) => string> = {
  saved: () => 'Saved.',
  deleted: () => 'Deleted.',
  renamed: (n) => `Saved. The new id was written to ${n} eval file(s).`,
  assigned: (n) => `Moved ${n} eval(s) into this capability.`,
  unassigned: () => 'Eval unassigned.',
  synced: (n) => `Synced. ${n} thread(s) fetched or refreshed.`,
  dismissed: () => 'Thread dismissed. Undo is available below.',
  undone: () => 'Undone.',
  labeled: () => 'Label saved.',
  'blind-on': () => 'Blind mode on: models and flag reasons are hidden.',
  'blind-off': () => 'Blind mode off.',
  'nothing-to-undo': () => 'Nothing to undo.',
  accepted: (n) => `Assigned ${n} eval(s) from suggestions.`,
};

/** Maps ?flash=code[:n] to fixed text, so arbitrary text can never be injected through a link. */
export function flashFrom(query: Request['query']): string | null {
  const raw = typeof query['flash'] === 'string' ? query['flash'] : '';
  const [code, n = ''] = raw.split(':');
  const text = FLASH[code ?? ''];
  return text ? text(n.replace(/\D/g, '')) : null;
}
