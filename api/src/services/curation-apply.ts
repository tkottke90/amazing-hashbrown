// Applies the accepted decisions of a curation run. Not atomic: every touched
// wiki is backed up first, a failed change does not stop the rest, and there is
// no rollback.
import { pagePathFor, type LlmWiki, type WikiRegistry } from '@tkottke90/llm-wiki';
import type { CurationAction, PageRef } from './curation-actions.js';
import type { ApplyResult, CurationItem } from './curation-store.js';

type Accepted = CurationItem & { actions: CurationAction[] };

export interface ApplyDeps {
  registry: WikiRegistry;
  isArchived: (wikiId: string) => boolean;
}

const PHASES: CurationAction['type'][] = [
  'register_domain',
  'taxonomy',
  'replace_content',
  // After content and before links, so a new link lands on the kept part.
  'split',
  'add_link',
  'retarget_link',
  'set_metadata',
  'accept_source',
  'delete',
  'move',
  'add_to_index',
];

const keyOf = (ref: PageRef) => `${ref.wikiId}:${ref.path}`;

export function acceptedItems(items: CurationItem[]): Accepted[] {
  // An item with nothing but deferrals is left alone, the same as a kept one.
  return items.flatMap((item) =>
    item.decision?.kind === 'accept' && item.decision.actions.length
      ? [{ ...item, actions: item.decision.actions }]
      : [],
  );
}

/** Decisions that cannot all be carried out. Nothing is written while any remain. */
export function findConflicts(items: Accepted[]): string[] {
  const conflicts = new Set<string>();
  const deleted = new Set(
    items.filter((i) => i.actions.some((a) => a.type === 'delete')).map(keyOf),
  );
  const tagChanges = new Map<string, string>();
  const leaving = new Set<string>();
  const arriving = new Set<string>();
  for (const item of items) {
    for (const action of item.actions) {
      if (action.type !== 'move') continue;
      leaving.add(keyOf(item));
      const landing = keyOf({ wikiId: action.to, path: item.path });
      if (arriving.has(landing)) conflicts.add(`Two pages are being moved to ${landing}.`);
      arriving.add(landing);
    }
  }

  for (const item of items) {
    const name = keyOf(item);
    if (deleted.has(name) && item.actions.length > 1) {
      conflicts.add(`${name} is being deleted and also changed.`);
    }
    // A split is decided against line numbers, and moves links off the page.
    const moved = ['replace_content', 'retarget_link'];
    if (
      item.actions.some((a) => a.type === 'split') &&
      item.actions.some((a) => moved.includes(a.type))
    ) {
      conflicts.add(`${name} is being split and its text or links also changed.`);
    }
    const fields = new Map<string, string>();
    for (const action of item.actions) {
      const refs: PageRef[] = [];
      if (action.type === 'add_link') refs.push(action.from, action.to);
      if (action.type === 'retarget_link' && action.to) refs.push(action.to);
      if (action.type === 'delete' && action.replacement) refs.push(action.replacement);
      for (const ref of refs) {
        if (deleted.has(keyOf(ref))) {
          conflicts.add(`${name} links to ${keyOf(ref)}, which is being deleted.`);
        }
        if (leaving.has(keyOf(ref))) {
          conflicts.add(`${name} links to ${keyOf(ref)}, which is being moved.`);
        }
      }
      if (action.type === 'set_metadata') {
        for (const [field, value] of Object.entries(action.metadata)) {
          const next = JSON.stringify(value);
          if ((fields.get(field) ?? next) !== next) {
            conflicts.add(`${name} has two values for "${field}".`);
          }
          fields.set(field, next);
        }
      }
      if (action.type === 'taxonomy') {
        const { change } = action;
        const tag = (change.op === 'rename' ? change.from : change.tag).toLowerCase();
        const key = `${item.wikiId}:${tag}`;
        const next = JSON.stringify(change);
        if ((tagChanges.get(key) ?? next) !== next) {
          conflicts.add(`Tag "${tag}" in ${item.wikiId} has two different changes.`);
        }
        tagChanges.set(key, next);
      }
    }
  }
  return [...conflicts];
}

async function requirePage(deps: ApplyDeps, ref: PageRef): Promise<LlmWiki> {
  const wiki = await deps.registry.load(ref.wikiId);
  if ((await wiki.pageHash(ref.path)) === null) {
    throw new Error(`Page not found: ${keyOf(ref)}`);
  }
  return wiki;
}

/** Repoint references to a page in every writable wiki, the page's own included. */
async function rewriteEverywhere(
  deps: ApplyDeps,
  target: PageRef,
  replacement: PageRef | null,
): Promise<void> {
  const home = await deps.registry.load(target.wikiId);
  const pages = (await home.listPages()).map((p) => p.filename);
  for (const { id } of deps.registry.list()) {
    if (deps.isArchived(id)) continue;
    // A deletion without replacement leaves this wiki's own links to deletePage().
    if (id === target.wikiId && replacement === null) continue;
    const wiki = await deps.registry.load(id);
    await wiki.rewriteLinks({ ...target, pages }, replacement);
  }
}

/** Copy a page to another wiki, repoint every link to it, then trash the original. */
async function movePage(
  deps: ApplyDeps,
  from: PageRef,
  to: string,
  dropTags: string[],
): Promise<void> {
  if (!deps.registry.list().some((w) => w.id === to)) throw new Error(`There is no wiki "${to}".`);
  if (deps.isArchived(to)) throw new Error(`The wiki "${to}" is archived.`);
  const source = await requirePage(deps, from);
  const destination = await deps.registry.load(to);
  const page = await source.exportPage(from.path, to, dropTags);
  // Before the taxonomy changes, so a refused move writes nothing.
  const problem = await destination.importProblem(page);
  if (problem) throw new Error(problem);

  const known = new Set(destination.tags());
  for (const tag of page.tags.filter((t) => !known.has(t.toLowerCase()))) {
    await destination.editTaxonomy({ op: 'add', tag });
  }
  await destination.importPage(page);
  try {
    await rewriteEverywhere(deps, from, { wikiId: to, path: from.path });
    await source.deletePage(from.path);
  } catch (err) {
    throw new Error(`The page is now in both wikis: ${(err as Error).message}`);
  }
}

/**
 * Check every accepted item against the file it was analysed from, back up,
 * then make the changes phase by phase. Returns a result for each item id.
 */
export async function applyAccepted(
  deps: ApplyDeps,
  runId: string,
  items: Accepted[],
): Promise<Map<string, ApplyResult>> {
  const results = new Map<string, ApplyResult>();
  const live: Accepted[] = [];
  const moved = new Map<string, PageRef>();
  const resolve = (ref: PageRef): PageRef => moved.get(keyOf(ref)) ?? ref;

  // Once, before the first write: later phases change these files on purpose.
  for (const item of items) {
    if (item.targetKind === 'wiki') {
      live.push(item);
      continue;
    }
    try {
      if (deps.isArchived(item.wikiId)) throw new Error('This wiki is archived.');
      const hash = await (await deps.registry.load(item.wikiId)).pageHash(item.path);
      if (hash === item.contentHash) live.push(item);
      else results.set(item.id, { status: 'skipped', message: 'Changed since it was analysed.' });
    } catch (err) {
      results.set(item.id, { status: 'failed', message: (err as Error).message });
    }
  }

  // A delete, move or type change can edit links in any wiki, so back them all up.
  const actions = live.flatMap((i) => i.actions);
  const reachesAll = actions.some(
    (a) =>
      a.type === 'delete' || a.type === 'move' || (a.type === 'set_metadata' && a.metadata.type),
  );
  const registered = deps.registry.list().map((w) => w.id);
  const touched = reachesAll
    ? registered
    : live.flatMap((i) => [
        i.wikiId,
        ...i.actions.flatMap((a) => (a.type === 'add_link' ? [a.from.wikiId] : [])),
      ]);
  for (const id of new Set(touched)) {
    if (registered.includes(id)) await (await deps.registry.load(id)).backup(runId);
  }

  const run = async (item: Accepted, action: CurationAction): Promise<void> => {
    const self = resolve({ wikiId: item.wikiId, path: item.path });
    if (action.type === 'register_domain') {
      await deps.registry.register(item.wikiId);
      return;
    }
    const wiki = await deps.registry.load(self.wikiId);
    switch (action.type) {
      case 'taxonomy':
        await wiki.editTaxonomy(action.change);
        return;
      case 'split':
        await wiki.splitPage(self.path, action.parts);
        return;
      case 'replace_content':
        await wiki.updatePage(self.path, { body: action.body });
        return;
      case 'add_link': {
        const from = resolve(action.from);
        const to = resolve(action.to);
        const source = await requirePage(deps, from);
        await requirePage(deps, to);
        const toPage = from.wikiId === to.wikiId ? to.path : `${to.wikiId}:${to.path}`;
        await source.addCrossLink({ fromPage: from.path, toPage });
        return;
      }
      case 'retarget_link': {
        const to = action.to ? resolve(action.to) : null;
        if (to) await requirePage(deps, to);
        await wiki.retargetLink(self.path, action.link, to);
        return;
      }
      case 'set_metadata': {
        const { type } = action.metadata;
        let destination: string | null = null;
        if (type) {
          const folder = pagePathFor(type, 'x').split('/')[0]!;
          const moveTo = `${folder}/${self.path.split('/')[1]!}`;
          if (moveTo !== self.path) {
            if ((await wiki.pageHash(moveTo)) !== null) {
              throw new Error(`Cannot move: ${moveTo} already exists.`);
            }
            destination = moveTo;
          }
        }
        await wiki.updatePage(self.path, { metadata: action.metadata });
        if (destination) {
          const next = { wikiId: self.wikiId, path: destination };
          await rewriteEverywhere(deps, self, next);
          await wiki.movePage(self.path, destination);
          moved.set(keyOf(self), next);
        }
        return;
      }
      case 'accept_source':
        await wiki.rebaselineRawSource(self.path);
        return;
      case 'delete': {
        const replacement = action.replacement ? resolve(action.replacement) : null;
        if (replacement) await requirePage(deps, replacement);
        await requirePage(deps, self);
        await rewriteEverywhere(deps, self, replacement);
        await wiki.deletePage(self.path);
        return;
      }
      case 'move': {
        await movePage(deps, self, action.to, action.dropTags);
        return;
      }
      case 'add_to_index':
        await wiki.addToIndex(self.path);
        return;
    }
  };

  for (const phase of PHASES) {
    for (const item of live) {
      for (const action of item.actions.filter((a) => a.type === phase)) {
        try {
          await run(item, action);
        } catch (err) {
          results.set(item.id, {
            status: 'failed',
            message: `${action.type}: ${(err as Error).message}`,
          });
        }
      }
    }
  }
  for (const item of live) {
    if (!results.has(item.id)) results.set(item.id, { status: 'applied' });
  }
  return results;
}
