import { Router } from 'express';
import { firstOf, type RawBody } from '../handlers/forms.js';
import { runForm, startRun, type ListProviders } from '../handlers/run.js';
import { isValidId } from '../domain/schemas.js';
import type { Store } from '../domain/store.js';
import type { RunManager, SpawnSpec } from '../integrations/run-process.js';
import { wrap } from './async.js';

export interface RunRouteDeps {
  store: Store;
  runs: RunManager;
  listProviders: ListProviders;
  runner: SpawnSpec;
  dataDir: string;
}

export function runRoutes(deps: RunRouteDeps): Router {
  const router = Router();

  async function page(
    runId: string,
    res: import('express').Response,
    extra: {
      error?: string;
      status?: number;
      provider?: string;
      model?: string;
      capability?: string;
    } = {},
  ) {
    const view = await runForm(deps.store, deps.runs, deps.listProviders);
    const selected = (isValidId(runId) ? deps.runs.get(runId) : null) ?? view.active;
    const reportReady = selected
      ? (await deps.store.listReports()).some((r) => r.runId === selected.runId)
      : false;
    res.status(extra.status ?? 200).render('run/index', {
      title: 'Run',
      section: 'run',
      view,
      selected,
      reportReady,
      error: extra.error ?? null,
      form: {
        provider: extra.provider ?? '',
        model: extra.model ?? '',
        capability: extra.capability ?? '',
      },
    });
  }

  router.get(
    '/run',
    wrap((req, res) => page(firstOf(req.query['run'] as string | undefined), res)),
  );

  router.post(
    '/run',
    wrap(async (req, res) => {
      const body = req.body as RawBody;
      const form = {
        provider: firstOf(body?.['provider']),
        model: firstOf(body?.['model']),
        capability: firstOf(body?.['capability']),
      };
      const result = await startRun({ ...deps, manager: deps.runs }, form);
      if (result.ok) return res.redirect(303, `/run?run=${encodeURIComponent(result.runId)}`);
      return page('', res, { error: result.error, status: 400, ...form });
    }),
  );

  // Server-sent events: replays what already happened, then streams until the run ends.
  router.get('/run/:id/events', (req, res) => {
    const id = req.params['id'] ?? '';
    if (!isValidId(id) || !deps.runs.get(id)) {
      res.status(404).type('text/plain').send('No such run.');
      return;
    }
    res.set({
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    res.flushHeaders();
    const off = deps.runs.subscribe(id, (event) => {
      res.write(`data: ${JSON.stringify(event)}\n\n`);
      if (event.type === 'end') res.end();
    });
    req.on('close', () => off?.());
  });

  router.post('/run/:id/cancel', (req, res) => {
    const id = req.params['id'] ?? '';
    if (isValidId(id)) deps.runs.cancel(id);
    res.redirect(303, `/run?run=${encodeURIComponent(id)}`);
  });

  return router;
}
