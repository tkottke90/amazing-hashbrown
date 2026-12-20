import { Router, type Request, type Response } from 'express';
import { firstOf, type RawBody } from '../handlers/forms.js';
import type { ImportQuery, ImportService } from '../handlers/import.js';
import { SyncError } from '../integrations/threads-client.js';
import { flashFrom, wrap } from './async.js';

const queryOf = (req: Request): ImportQuery => {
  const q = req.query as Record<string, string | string[] | undefined>;
  return {
    status: firstOf(q['status']),
    model: firstOf(q['model']),
    provider: firstOf(q['provider']),
    detector: firstOf(q['detector']),
    q: firstOf(q['q']),
    selected: firstOf(q['selected']),
  };
};

const back = (query: Partial<ImportQuery>, flash?: string): string => {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) if (value) params.set(key, value);
  if (flash) params.set('flash', flash);
  const text = params.toString();
  return text ? `/import?${text}` : '/import';
};

export function importRoutes(service: ImportService): Router {
  const router = Router();

  async function renderPage(
    req: Request,
    res: Response,
    extra: { error?: string; status?: number } = {},
  ): Promise<void> {
    const query = queryOf(req);
    const view = await service.view(query);
    const reader = view.selected ? await service.reader(view.selected.key) : null;
    res.status(extra.status ?? 200).render('import/index', {
      title: 'Import',
      section: 'import',
      view,
      reader,
      error: extra.error ?? null,
      flash: flashFrom(req.query),
      baseUrl: view.sources[0]?.baseUrl ?? '',
    });
  }

  router.get(
    '/import',
    wrap((req, res) => renderPage(req, res)),
  );

  // With the page script, progress streams as NDJSON (one SyncBatch per line). Without it, the form
  // just posts: the whole sync runs, then the browser is redirected back.
  router.post(
    '/import/sync',
    wrap(async (req, res) => {
      const baseUrl = firstOf((req.body as RawBody)?.['baseUrl']);
      const streaming = req.headers['x-requested-with'] === 'fetch';
      const controller = new AbortController();
      res.on('close', () => {
        if (!res.writableEnded) controller.abort();
      });
      let fetched = 0;
      try {
        if (streaming) res.type('application/x-ndjson');
        for await (const batch of service.sync(baseUrl, controller.signal)) {
          fetched += batch.entries.length;
          if (streaming) res.write(`${JSON.stringify(batch)}\n`);
        }
      } catch (error) {
        const message =
          error instanceof SyncError ? error.message : 'The sync failed unexpectedly.';
        if (streaming) {
          res.write(`${JSON.stringify({ error: message })}\n`);
          return void res.end();
        }
        return void (await renderPage(req, res, { error: message, status: 502 }));
      }
      if (streaming) return void res.end();
      res.redirect(`/import?flash=synced:${fetched}`);
    }),
  );

  router.post(
    '/import/thread/:key/accept',
    wrap(async (req, res) => {
      const key = String(req.params['key']);
      const seq = Number(firstOf((req.body as RawBody)?.['seq']));
      const result = await service.accept(key, seq);
      if (!result.ok) {
        req.query['selected'] = key;
        return void (await renderPage(req, res, { error: result.message, status: 422 }));
      }
      res.redirect(`/evals/new?from=${encodeURIComponent(result.token)}`);
    }),
  );

  router.post(
    '/import/thread/:key/dismiss',
    wrap(async (req, res) => {
      const reason = firstOf((req.body as RawBody)?.['reason']);
      await service.dismiss(String(req.params['key']), reason);
      res.redirect(back({}, 'dismissed'));
    }),
  );

  // Saved with the selected thread kept open, so the next label follows without re-finding it.
  router.post(
    '/import/thread/:key/label',
    wrap(async (req, res) => {
      const body = req.body as RawBody;
      const key = String(req.params['key']);
      await service.label(key, {
        verdict: firstOf(body?.['verdict']),
        note: firstOf(body?.['note']),
        seconds: Number(firstOf(body?.['seconds'])),
      });
      res.redirect(back({ selected: key, status: firstOf(body?.['status']) }, 'labeled'));
    }),
  );

  router.post(
    '/import/blind',
    wrap(async (req, res) => {
      const on = firstOf((req.body as RawBody)?.['on']) === '1';
      await service.blind(on);
      res.redirect(back({}, on ? 'blind-on' : 'blind-off'));
    }),
  );

  router.post(
    '/import/undo',
    wrap(async (_req, res) => {
      const undone = await service.undo();
      res.redirect(back({}, undone ? 'undone' : 'nothing-to-undo'));
    }),
  );

  return router;
}
