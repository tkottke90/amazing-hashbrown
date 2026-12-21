import { Router } from 'express';
import { firstOf } from '../handlers/forms.js';
import { compareView, reportExport, reportList, reportView } from '../handlers/reports.js';
import type { Store } from '../domain/store.js';
import { wrap } from './async.js';

export function reportRoutes(store: Store): Router {
  const router = Router();

  router.get(
    '/reports',
    wrap(async (_req, res) => {
      res.render('reports/index', {
        title: 'Reports',
        section: 'reports',
        rows: await reportList(store),
      });
    }),
  );

  router.get(
    '/reports/compare',
    wrap(async (req, res) => {
      const a = firstOf(req.query['a'] as string | undefined);
      const b = firstOf(req.query['b'] as string | undefined);
      const result = await compareView(store, a, b);
      res.render('reports/compare', {
        title: 'Compare runs',
        section: 'reports',
        result,
        picked: { a, b },
        asked: Boolean(a || b),
      });
    }),
  );

  // Registered before /reports/:runId so ".yaml" is never read as part of a run id.
  router.get(
    '/reports/:runId/export.yaml',
    wrap(async (req, res) => {
      const out = await reportExport(store, firstOf(req.params['runId']));
      if (!out) {
        res.status(404).type('text/plain').send('There is no report with that id.');
        return;
      }
      res
        .type('text/yaml; charset=utf-8')
        .set('Content-Disposition', `attachment; filename="${out.filename}"`)
        .send(out.yaml);
    }),
  );

  router.get(
    '/reports/:runId',
    wrap(async (req, res) => {
      const view = await reportView(store, firstOf(req.params['runId']));
      if (!view) {
        res.status(404).render('error', {
          title: 'Not found',
          section: 'reports',
          message: 'There is no report with that id.',
        });
        return;
      }
      res.render('reports/show', { title: view.report.runId, section: 'reports', view });
    }),
  );

  return router;
}
