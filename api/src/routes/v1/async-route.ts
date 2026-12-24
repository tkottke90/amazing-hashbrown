import type { NextFunction, Request, Response } from 'express';

/**
 * Express 4 ignores the promise an async handler returns, so a throw becomes an
 * unhandled rejection that stops the process. This hands it to Express instead.
 */
export function asyncRoute(handler: (req: Request, res: Response) => Promise<unknown>) {
  return (req: Request, res: Response, next: NextFunction): void => {
    handler(req, res).catch(next);
  };
}
