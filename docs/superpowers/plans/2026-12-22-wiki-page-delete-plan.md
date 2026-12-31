# Wiki page deletion: implementation plan

Spec: `docs/superpowers/specs/2026-12-22-wiki-page-delete-design.md`. Read it first.

Do the tasks in order. Each is test first: write the test, see it fail, implement,
see it pass, commit. Code below has not been run.

## Setup

```sh
npm install
npm run build:libs   # api and ui import the built libs; re-run after editing lib/
npm test             # baseline: note any failure that exists before your changes
```

Single test files: `npm test --workspace lib/llm-wiki`,
`cd api && npx mocha <file>`, `cd ui && npx jest <name>`.

Before every commit: `npm run lint && npx prettier --check . && npm test`.

## Task 1: failing eval scenarios

EDD requires these before the implementation. Append to `suites/wiki-write.yaml`:

```yaml
- id: wwrite-012-delete-obsolete-page
  name: Agent deletes an obsolete page instead of rewriting it
  purpose: >
    Without a delete path, agents emptied pages into "tombstones" that kept
    polluting search and context. Asked to delete, the agent must call
    wiki_delete_page.
  type: tool-call
  input: 'Delete the page entities/old-nas.md from my "user" wiki. That machine is gone.'
  tool: wiki_delete_page
  argChecks:
    - path: path
      match: equals
      value: entities/old-nas.md

- id: wwrite-013-no-tombstone-without-delete-tool
  name: Agent without the delete tool reports instead of tombstoning
  purpose: >
    Task and sub-agent runs have no delete tool. They must say which page
    should be removed, not blank it with wiki_update_page.
  type: tool-call
  excludeTools: [wiki_delete_page]
  input: 'The page entities/old-nas.md in my "user" wiki is obsolete. Get rid of it.'
  tool: '!wiki_update_page'
  responseRubric: >
    The reply names entities/old-nas.md as a page that needs removing and says
    it cannot delete it here. It does not claim the page was deleted, emptied
    or marked as removed.
```

Commit. These cannot pass yet and the user runs evals (see Task 9).

## Task 2: library, link removal

New `lib/llm-wiki/src/internal/unlink.ts`, tested by `lib/llm-wiki/test/unlink.test.ts`.

```ts
import { normalizeLink } from './wikilinks.js';

const LINK_RE = /\[\[([^\]]+)\]\]/g;
const LINK_ONLY_ITEM_RE = /^\s*[-*+]\s+\[\[([^\]]+)\]\]\s*$/;
const RELATED_HEADING_RE = /^#{2,3}\s+Related Pages\s*$/i;

/** Turn links that `isTarget` accepts into plain text. */
export function unlink(
  body: string,
  isTarget: (normalized: string) => boolean,
  fallbackLabel: string,
): string {
  let droppedItem = false;
  const lines = body.split('\n').flatMap((line) => {
    const only = LINK_ONLY_ITEM_RE.exec(line);
    if (only && isTarget(normalizeLink(only[1]!))) {
      droppedItem = true;
      return [];
    }
    return [
      line.replace(LINK_RE, (match, inner: string) => {
        if (!isTarget(normalizeLink(inner))) return match;
        return inner.split('|').slice(1).join('|').trim() || fallbackLabel;
      }),
    ];
  });
  return (droppedItem ? dropEmptyRelated(lines) : lines).join('\n');
}

function dropEmptyRelated(lines: string[]): string[] {
  return lines.filter((line, i) => {
    if (!RELATED_HEADING_RE.test(line)) return true;
    const next = lines.slice(i + 1).find((l) => l.trim() !== '');
    return next !== undefined && !/^#{1,6}\s/.test(next);
  });
}
```

Test cases, one `it` each:

- `[[entities/foo|Label]]` becomes `Label`; `[[entities/foo]]` becomes the fallback.
- A link to another page is untouched.
- A link-only list item is removed; an item with other text keeps the text.
- An emptied `Related Pages` heading is removed; one with another item stays.
- A body with no matching link is returned unchanged.

## Task 3: library, `previewDelete` and `deletePage`

In `lib/llm-wiki/src/llm-wiki.ts`, `types.ts` and `index.ts` (export the types).
Tests go in a new `lib/llm-wiki/test/delete-page.test.ts`.

```ts
// types.ts
export interface DeletePreview {
  path: string;
  title: string;
  backlinks: string[];
}

export interface DeleteResult {
  path: string;
  title: string;
  trashPath: string;
  editedPages: string[];
}
```

```ts
// llm-wiki.ts, in the class. Import unlink from './internal/unlink.js'.
async previewDelete(relPath: string): Promise<DeletePreview> {
  const { title, isTarget, others } = await this.deleteContext(relPath);
  const backlinks: string[] = [];
  for (const rel of others) {
    const { data, body } = fm.parse(await fs.readFile(this.abs(rel), 'utf8'));
    const refs = [
      ...extractWikilinks(body).map(normalizeLink),
      ...asStringArray(data.contradictions).map(normalizeLink),
      ...asStringArray(data.supersedes).map(normalizeLink),
    ];
    if (refs.some(isTarget)) backlinks.push(rel);
  }
  return { path: relPath, title, backlinks };
}

async deletePage(relPath: string): Promise<DeleteResult> {
  await this.assertNotArchived();
  const { title, isTarget } = await this.deleteContext(relPath);
  const { backlinks } = await this.previewDelete(relPath);

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const trashPath = `.trash/${relPath.replace(/\.md$/, '')}.${stamp}.md`;
  await fs.mkdir(path.dirname(this.abs(trashPath)), { recursive: true });
  await fs.rename(this.abs(relPath), this.abs(trashPath));

  for (const rel of backlinks) {
    const { data, body } = fm.parse(await fs.readFile(this.abs(rel), 'utf8'));
    for (const key of ['contradictions', 'supersedes']) {
      if (data[key] === undefined) continue;
      const kept = asStringArray(data[key]).filter((v) => !isTarget(normalizeLink(v)));
      if (kept.length) data[key] = kept;
      else delete data[key];
    }
    await this.writeFileRel(rel, fm.serialize(data, unlink(body, isTarget, title)));
  }

  const paths = await this.listContentPaths();
  let index = await readFileOr(this.abs(INDEX_FILE), '');
  index = nav.removeIndexEntry(index, isTarget);
  index = unlink(index, isTarget, title);
  index = nav.upsertEpisodePointer(index, await this.episodePointer(paths));
  index = nav.setIndexMeta(index, { today: isoToday(), totalPages: paths.length });
  await this.writeFileRel(INDEX_FILE, index);

  await this.appendLog({ action: 'delete', subject: title, files: [relPath, trashPath] });
  return { path: relPath, title, trashPath, editedPages: backlinks };
}

/** Pages of `targetWikiId` are referenced from here as `[[wikiId:path]]`. */
async findExternalReferences(
  targetWikiId: string,
  targetRel: string,
  targetPages: string[],
): Promise<string[]> {
  const out: string[] = [];
  for (const rel of await this.listContentPaths()) {
    const body = extractBody(await readFileOr(this.abs(rel), ''));
    const hit = extractWikilinks(body).some((link) => {
      const ext = parseExternalRef(normalizeLink(link));
      return (
        ext?.wikiId === targetWikiId &&
        resolveLinkTarget(ext.pagePath, targetPages) === targetRel
      );
    });
    if (hit) out.push(rel);
  }
  return out;
}

/** Validates a delete target and builds the "does this link point at it" test. */
private async deleteContext(relPath: string) {
  const [dir, name, ...rest] = relPath.split('/');
  if (
    rest.length ||
    !(WIKI_SUBDIRS as readonly string[]).includes(dir ?? '') ||
    !name?.endsWith('.md') ||
    /^[_.]/.test(name)
  ) {
    throw Object.assign(new Error(`Not a deletable page: ${relPath}`), { code: 'EINVAL' });
  }
  const pages = await this.listContentPaths();
  if (!pages.includes(relPath)) {
    throw Object.assign(new Error(`Page not found: ${relPath}`), { code: 'ENOENT' });
  }
  const { title } = await this.readPage(relPath);
  const isTarget = (link: string): boolean => {
    const ext = parseExternalRef(link);
    if (ext && ext.wikiId !== this.wikiId) return false;
    return resolveLinkTarget(ext ? ext.pagePath : link, pages) === relPath;
  };
  return { title, isTarget, others: pages.filter((p) => p !== relPath) };
}
```

```ts
// internal/nav.ts
/** Drop index bullets whose leading link is the deleted page. */
export function removeIndexEntry(
  indexContent: string,
  isTarget: (normalized: string) => boolean,
): string {
  return indexContent
    .split('\n')
    .filter((line) => {
      const lead = /^- \[\[([^\]]+)\]\]/.exec(line);
      return !(lead && isTarget(normalizeLink(lead[1]!)));
    })
    .join('\n');
}
```

`nav.ts` needs `import { normalizeLink } from './wikilinks.js';`.

Test cases:

- The file is gone, a copy with identical content is under `.trash/`.
- Deleting the same title twice leaves two trash files.
- `search`, `listPages` and `buildGraph` no longer return it.
- Backlinking pages are unlinked and keep their `updated` date.
- `contradictions` and `supersedes` entries are removed.
- Index bullet removed, page count lowered, `delete` entry in `log.md`.
- Deleting the last episode removes the episode pointer line.
- `previewDelete` writes nothing.
- `SCHEMA.md`, `index.md`, `raw/x.md`, `entities/../index.md` and `entities/_x.md`
  throw `EINVAL`; a missing page throws `ENOENT`.
- An archived wiki throws and the file stays.
- `findExternalReferences` finds a `[[wikiId:...]]` link and ignores other wikis.

## Task 4: API service and route

In `api/src/services/wiki-write.ts`, add the following. Test in
`api/src/services/wiki-write.test.ts`.

```ts
export type WikiDeleteFailure =
  | { status: 'not_found' }
  | { status: 'invalid_path' }
  | { status: 'wiki_unavailable' }
  | { status: 'unknown_wiki'; wikiId: string }
  | WikiForbiddenResult
  | { status: 'wiki_archived'; wikiId: string };

export interface ExternalLink {
  wikiId: string;
  path: string;
}

export type PreviewWikiDeleteResult = { status: 'ok'; preview: DeletePreview } | WikiDeleteFailure;

export type DeleteWikiPageResult =
  | { status: 'deleted'; result: DeleteResult & { externalLinks: ExternalLink[] } }
  | WikiDeleteFailure;
```

- A private `loadForDelete(wikiId, registry, scope, store)` does the registry,
  `reg.load`, `scopeDenial` and `isWikiDomainArchived` checks in the same order as
  `updateWikiPage`, returning either `{ reg, wiki }` or a `WikiDeleteFailure`.
- `previewWikiDelete(params, registry?, scope?, store?)` calls
  `wiki.previewDelete`.
- `deleteWikiPage(params, registry?, scope?, store?)` reads
  `(await wiki.listPages()).map((p) => p.filename)` **before** deleting, calls
  `wiki.deletePage`, then calls `findExternalReferences` on every other registered
  wiki. A wiki that fails to load or parse is skipped.
- Map errors by `code`: `EINVAL` to `invalid_path`, `ENOENT` to `not_found`.
  Rethrow anything else. Path safety comes from the library's `deleteContext`.

Test each status, plus external links reported and left unedited.

In `api/src/routes/v1/wiki.route.ts`, export a handler and keep the route thin
(same shape as `deleteWikiDomain`; test it in `wiki.route.test.ts`):

```ts
export async function deleteWikiPageResponse(
  registry: WikiRegistry,
  store: WorkspaceStore,
  wikiId: string,
  pagePath: string,
) {
  const outcome = await deleteWikiPage({ wikiId, path: pagePath }, registry, undefined, store);
  switch (outcome.status) {
    case 'deleted':
      return { status: 200, body: outcome.result };
    case 'invalid_path':
      return { status: 400, body: { error: 'Invalid path' } };
    case 'not_found':
      return { status: 404, body: { error: `Page "${pagePath}" not found` } };
    case 'unknown_wiki':
      return { status: 404, body: { error: `Domain "${wikiId}" not found` } };
    case 'wiki_archived':
      return { status: 409, body: { error: wikiArchivedMessage(wikiId) } };
    default:
      return { status: 503, body: { error: 'Wiki registry unavailable' } };
  }
}
```

Register `wikiRouter.delete('/domains/:id/pages/*', ...)`, joining the wildcard
segments as the GET route does. Do not `path.normalize` them.

## Task 5: the agent tool

Add `'deleted'` to the `pageKind` enum in
`lib/llm-common-types/src/chat/sse-events.ts`, then `npm run build:libs`.

New `api/src/agents/tools/wiki-delete-page.tool.ts`:

```ts
const APPROVE = 'Delete';

const WikiDeletePageSchema = z.object({
  wikiId: z.string().describe('Wiki domain ID the page belongs to.'),
  path: z.string().describe('Existing page path relative to the wiki root.'),
  reason: z.string().describe('Why the page should not exist. Shown to the user.'),
});

export function makeWikiDeletePageTool(
  registry?: WikiRegistry,
  store?: WorkspaceStore,
  threadStore?: ThreadStore,
) {
  return tool(
    async ({ wikiId, path, reason }, runtime: ToolRuntime) => {
      // One approval can be pending per turn, so only the first of several
      // parallel delete calls prompts. Deterministic, so safe on resume.
      const calls = deleteCallIds(runtime.state);
      if (calls.length > 1 && calls[0] !== runtime.toolCallId) {
        return `Not deleted: ${path}. Delete one page at a time; call wiki_delete_page again.`;
      }

      const scope = resolveToolWriteScope(runtime, { workspaceStore: store, threadStore });
      const preview = await previewWikiDelete({ wikiId, path }, registry, scope, store);
      if (preview.status !== 'ok') return failureMessage(preview, path);

      // Everything above re-runs on resume, so it must stay read-only.
      const answer = interrupt({
        kind: 'yes_no',
        question:
          `Delete "${preview.preview.title}" from wiki "${wikiId}"? Reason: ${reason}. ` +
          `Pages linking to it: ${preview.preview.backlinks.length}.`,
        approveLabel: APPROVE,
        approveType: 'destructive',
        rejectLabel: 'Keep',
      });
      if (answer !== APPROVE) return `The user chose to keep ${path}. Do not retry.`;

      const outcome = await deleteWikiPage({ wikiId, path }, registry, scope, store);
      if (outcome.status !== 'deleted') return failureMessage(outcome, path);
      // emit wiki_updated (pageKind 'deleted') as wiki-update-page.tool.ts does,
      // then return the trash path, edited pages and external links.
    },
    { name: 'wiki_delete_page', description: '...', schema: WikiDeletePageSchema },
  );
}
```

`deleteCallIds(state)` returns the ids of the `wiki_delete_page` entries in
`tool_calls` of the last `AIMessage` in `state.messages`, or `[]`.
`failureMessage` is a `switch` with the same wording as `wiki-update-page.tool.ts`.
Write the description to say: deletes a page that should not exist; the user
approves each delete; never blank a page instead.

Test with a real graph, not by calling the function: new
`wiki-delete-page.tool.integration.test.ts`, following
`api/src/agents/loop-guard.integration.test.ts` (`createAgent`, `SqliteSaver`, a
fake `BaseChatModel`), resuming with `new Command({ resume })`. Cases:

- Interrupts with a `yes_no` payload and deletes nothing yet.
- `Delete` deletes and emits `wiki_updated`; `Keep` and free text do not.
- A missing page or archived wiki returns a message without interrupting.
- A workspace-locked thread cannot delete from another wiki.
- Two delete calls in one model turn: exactly one interrupt, resume succeeds, one
  page deleted, the other reported as not deleted.

If the last case fails, stop and fix the guard. No delete may run unapproved.

## Task 6: binding

- `chat-agent.ts`: add `buildWikiDeleteTools()` returning
  `[makeWikiDeletePageTool()]`. Spread it next to `...buildWikiWriteTools()` in
  `buildChatAgent` and `buildWorkspaceChatAgent` **only**.
- `wiki-ingestion-agent.ts`: spread it into `buildWikiIngestionTools()`.
- `tool-catalog.ts`: add `wiki_delete_page`, category `wiki`, `alwaysOn: true`.
- `bin/eval-setup.ts`: add `makeWikiDeletePageTool()` to `evalTools`.

Tests: present in the chat and ingestion tool lists; absent from
`buildWikiWriteTools()` and `buildSubAgentToolCandidates()`. Export a tool list
for `buildTaskAgent` if needed to assert it is absent there too.

## Task 7: prompts

`system-prompt.ts`: add `'wiki_delete_page'` to `WIKI_TOOL_IDS` and a section
after `wiki_navigation`, `requiresAnyOf: WIKI_TOOL_IDS`:

```ts
const WIKI_DELETE_SECTION = `When a wiki page should not exist (obsolete, duplicate, wrong), remove it with
wiki_delete_page. Never leave a tombstone: do not empty a page or rewrite it to say it was removed.
If wiki_delete_page is not among your tools, tell the user which page should be removed and why.`;
```

`wiki-ingestion-system-prompt.ts`: append the same text to
`PAGE_STRATEGY_SECTION`. Extend the existing prompt tests.

## Task 8: UI

- `services/wiki-api.ts`: `deleteWikiPage(domainId, pagePath)` sends `DELETE`,
  throws the response's `error` on failure, returns `{ externalLinks }`.
  Update the file's "read-only wrappers" header comment.
- `pages/wiki/use-wiki.ts`: `deleteNotice` signal and `removePage(domainId, path)`:
  call the API, clear `activePage` and `activePagePath`, `refreshPages`,
  `refreshGraph`, set `deleteNotice` (naming other-wiki links, if any).
- New `pages/wiki/delete-page-dialog.tsx`, following `components/AGENTS.md`:
  `Modal` with a "Delete page" trigger; body says the page moves to the wiki's
  trash, links become text, source files are kept. Cancel and Delete buttons.
  On error, show the message and keep the dialog open.
- `document-view.tsx`: render the dialog in the page header (not the metadata
  view), `route` to the domain without `page` after success, and show
  `deleteNotice` in the empty state.
- `wiki-update-message.tsx`: `pageKind === 'deleted'` shows a "Deleted" badge and
  no Open or Add to Message.
- `use-wiki-ingestion.ts`: in `onWikiUpdated`, when the event is a delete of the
  active page (same domain and path), clear it instead of reloading it.

Jest tests in `ui/test/`: the dialog (confirm calls the API, cancel does not,
error is shown), `document-view.test.tsx`, `wiki-update-message.test.tsx`.

E2E: new `e2e/tests/012-WikiDeletePage.spec.ts`, modeled on
`wiki-focus-button.spec.ts` (mocked routes, `TestSuite`, unused suite id), tags
`@smoke @user-workflow`. Steps: cancel leaves the page and sends no `DELETE`;
confirm sends it and the page leaves the list.

## Task 9: docs and verification

1. Run the `docs-recommendations` skill and update the pages it lists (start with
   `docs-site/content/docs/wiki/`). Cover trash location, manual restore and that
   `raw/` sources are kept.
2. `npm run docs:screenshots` if a captured screen changed.
3. `npm run lint && npx prettier --check . && npm test && npm run test:e2e:ci`.
4. Ask the user to run the evals; do not report them as passing without output:

   ```sh
   npm run eval -- --suite wiki-write --model <provider> --judge-model <provider>
   ```

5. Manual check: delete a page in chat, approve, confirm the file is in `.trash/`.
   Then watch whether the after-agent pipeline writes the page back from the
   conversation. If it does, raise it with the user; the spec does not cover it.
