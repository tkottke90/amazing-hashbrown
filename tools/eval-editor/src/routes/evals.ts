import { Router } from 'express';
import type { Store } from '../domain/store.js';
import {
  deleteEvalById,
  emptyFilters,
  evalEditor,
  listEvals,
  saveEval,
} from '../handlers/evals.js';
import { bodyEntries, firstOf, type RawBody } from '../handlers/forms.js';
import type { ImportService } from '../handlers/import.js';
import { flashFrom, wrap } from './async.js';

export function evalRoutes(store: Store, imports?: ImportService): Router {
  const router = Router();

  router.get(
    '/evals',
    wrap(async (req, res) => {
      const q = req.query as Record<string, string | string[] | undefined>;
      const filters = {
        ...emptyFilters(),
        capability: firstOf(q['capability']),
        level: firstOf(q['level']),
        polarity: firstOf(q['polarity']),
        origin: firstOf(q['origin']),
        q: firstOf(q['q']),
      };
      const list = await listEvals(store, filters);
      res.render('evals/index', {
        title: 'Evals',
        section: 'evals',
        list,
        flash: flashFrom(req.query),
      });
    }),
  );

  router.get(
    '/evals/new',
    wrap(async (req, res) => {
      // An imported thread arrives as a one-time token (the draft can be large and holds text).
      const token = firstOf(req.query['from'] as string | string[] | undefined);
      const held = token && imports ? imports.consumeDraft(token) : null;
      const editor = await evalEditor(store, null, held ?? {});
      res.render('evals/editor', {
        title: 'New eval',
        section: 'evals',
        editor,
        flash:
          token && !held
            ? 'That import link expired. Start again from Import.'
            : flashFrom(req.query),
      });
    }),
  );

  // Save, and the add/remove-row buttons, are all submits of the same form. `_action` says which.
  const submit = (originalId: (id: string) => string | null) =>
    wrap(async (req, res) => {
      const id = originalId(String(req.params['id'] ?? ''));
      const body = req.body as RawBody;
      const entries = bodyEntries(body).filter(([key]) => !key.startsWith('_'));
      const action = firstOf(body?.['_action']);
      if (action && action !== 'save') {
        const editor = await evalEditor(store, id, { entries, action });
        if (editor.state === 'missing')
          return void res.status(404).render('error', {
            title: 'Not found',
            section: 'evals',
            message: 'That eval no longer exists.',
          });
        return void res.render('evals/editor', {
          title: editor.draft.id || 'Eval',
          section: 'evals',
          editor,
          flash: null,
        });
      }
      const result = await saveEval(store, id, entries);
      if (result.ok) {
        const origin = entries.find(([key]) => key === 'originRef')?.[1] ?? '';
        const kind = entries.find(([key]) => key === 'originKind')?.[1];
        if (imports && kind === 'thread-export')
          await imports.markAcceptedFromOrigin(origin, result.id);
        return void res.redirect(`/evals/${result.id}?flash=saved`);
      }
      if (result.view.state === 'missing')
        return void res.status(404).render('error', {
          title: 'Not found',
          section: 'evals',
          message: 'That eval no longer exists.',
        });
      res.status(422).render('evals/editor', {
        title: result.view.draft.id || 'Eval',
        section: 'evals',
        editor: result.view,
        flash: null,
      });
    });

  router.post(
    '/evals',
    submit(() => null),
  );

  router.get(
    '/evals/:id',
    wrap(async (req, res) => {
      const id = String(req.params['id']);
      const editor = await evalEditor(store, id);
      if (editor.state === 'missing')
        return void res
          .status(404)
          .render('error', { title: 'Not found', section: 'evals', message: `No eval "${id}".` });
      res.render('evals/editor', {
        title: id,
        section: 'evals',
        editor,
        flash: flashFrom(req.query),
      });
    }),
  );

  router.post(
    '/evals/:id',
    submit((id) => id),
  );

  router.post(
    '/evals/:id/delete',
    wrap(async (req, res) => {
      await deleteEvalById(store, String(req.params['id']));
      res.redirect('/evals?flash=deleted');
    }),
  );

  return router;
}
