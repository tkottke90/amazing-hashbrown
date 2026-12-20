import { Router } from 'express';
import type { Store } from '../domain/store.js';
import {
  acceptSuggestions,
  assignEvals,
  assignPicker,
  capabilityEditor,
  deleteCapability,
  listCapabilities,
  saveCapability,
  unassignEval,
  unassignedInbox,
} from '../handlers/capabilities.js';
import { bodyEntries, firstOf, type RawBody } from '../handlers/forms.js';
import { flashFrom, wrap } from './async.js';

// Thin adapters: parse the request, call a handler, render or redirect. Logic lives in handlers/.
export function capabilityRoutes(store: Store): Router {
  const router = Router();

  router.get(
    '/capabilities',
    wrap(async (req, res) => {
      const list = await listCapabilities(store);
      res.render('capabilities/index', {
        title: 'Capabilities',
        section: 'capabilities',
        list,
        flash: flashFrom(req.query),
      });
    }),
  );

  router.get(
    '/capabilities/new',
    wrap(async (req, res) => {
      const [list, editor] = await Promise.all([
        listCapabilities(store),
        capabilityEditor(store, null),
      ]);
      res.render('capabilities/editor', {
        title: 'New capability',
        section: 'capabilities',
        list,
        editor,
        flash: flashFrom(req.query),
      });
    }),
  );

  router.get(
    '/capabilities/unassigned',
    wrap(async (req, res) => {
      const [list, rows] = await Promise.all([listCapabilities(store), unassignedInbox(store)]);
      res.render('capabilities/unassigned', {
        title: 'Unassigned evals',
        section: 'capabilities',
        list,
        rows,
        inbox: true,
        flash: flashFrom(req.query),
      });
    }),
  );

  router.post(
    '/capabilities/unassigned',
    wrap(async (req, res) => {
      const body = req.body as RawBody;
      const chosen = bodyEntries(body)
        .filter(([k]) => k === 'eval')
        .map(([, v]) => v);
      const accepted = await acceptSuggestions(
        store,
        firstOf(body?.['_mode']) === 'all' ? 'all' : chosen,
      );
      res.redirect(`/capabilities/unassigned?flash=accepted:${accepted}`);
    }),
  );

  router.post(
    '/capabilities',
    wrap(async (req, res) => {
      const result = await saveCapability(store, null, bodyEntries(req.body as RawBody));
      if (result.ok) return void res.redirect(`/capabilities/${result.id}?flash=saved`);
      const list = await listCapabilities(store);
      res.status(422).render('capabilities/editor', {
        title: 'New capability',
        section: 'capabilities',
        list,
        editor: result.view,
        flash: null,
      });
    }),
  );

  router.get(
    '/capabilities/:id',
    wrap(async (req, res) => {
      const id = String(req.params['id']);
      const [list, editor] = await Promise.all([
        listCapabilities(store),
        capabilityEditor(store, id),
      ]);
      if (editor.state === 'missing')
        return void res.status(404).render('error', {
          title: 'Not found',
          section: 'capabilities',
          message: `No capability "${id}".`,
        });
      res.render('capabilities/editor', {
        title: editor.draft.name || id,
        section: 'capabilities',
        list,
        editor,
        flash: flashFrom(req.query),
      });
    }),
  );

  router.post(
    '/capabilities/:id',
    wrap(async (req, res) => {
      const id = String(req.params['id']);
      const result = await saveCapability(store, id, bodyEntries(req.body as RawBody));
      if (result.ok) {
        const flash = result.renamedEvals > 0 ? `renamed:${result.renamedEvals}` : 'saved';
        return void res.redirect(`/capabilities/${result.id}?flash=${flash}`);
      }
      const list = await listCapabilities(store);
      if (result.view.state === 'missing')
        return void res.status(404).render('error', {
          title: 'Not found',
          section: 'capabilities',
          message: `No capability "${id}".`,
        });
      res.status(422).render('capabilities/editor', {
        title: id,
        section: 'capabilities',
        list,
        editor: result.view,
        flash: null,
      });
    }),
  );

  router.post(
    '/capabilities/:id/delete',
    wrap(async (req, res) => {
      const id = String(req.params['id']);
      const result = await deleteCapability(store, id);
      if (result.ok) return void res.redirect('/capabilities?flash=deleted');
      const [list, editor] = await Promise.all([
        listCapabilities(store),
        capabilityEditor(store, id, { notice: result.message }),
      ]);
      if (editor.state === 'missing')
        return void res.status(404).render('error', {
          title: 'Not found',
          section: 'capabilities',
          message: result.message,
        });
      res.status(409).render('capabilities/editor', {
        title: id,
        section: 'capabilities',
        list,
        editor,
        flash: null,
      });
    }),
  );

  router.get(
    '/capabilities/:id/assign',
    wrap(async (req, res) => {
      const id = String(req.params['id']);
      const [list, picker] = await Promise.all([
        listCapabilities(store),
        assignPicker(store, id, firstOf(req.query['q'] as string | undefined)),
      ]);
      if (!picker)
        return void res.status(404).render('error', {
          title: 'Not found',
          section: 'capabilities',
          message: `No capability "${id}".`,
        });
      res.render('capabilities/assign', {
        title: `Assign evals to ${picker.capability.name}`,
        section: 'capabilities',
        list,
        picker,
      });
    }),
  );

  router.post(
    '/capabilities/:id/assign',
    wrap(async (req, res) => {
      const id = String(req.params['id']);
      const chosen = bodyEntries(req.body as RawBody)
        .filter(([k]) => k === 'eval')
        .map(([, v]) => v);
      const moved = await assignEvals(store, id, chosen);
      res.redirect(`/capabilities/${id}?flash=assigned:${moved}`);
    }),
  );

  router.post(
    '/capabilities/:id/unassign/:evalId',
    wrap(async (req, res) => {
      const id = String(req.params['id']);
      await unassignEval(store, id, String(req.params['evalId']));
      res.redirect(`/capabilities/${id}?flash=unassigned`);
    }),
  );

  return router;
}
