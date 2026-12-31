# Wiki Curation: implementation plan

Spec: `docs/superpowers/specs/2026-12-23-wiki-curation-design.md`. Read it first.

Four slices, one PR each, in order. Slice 1 is broken down to the test. Slices
2 to 4 fix the files, interfaces and tests; expand each into steps when you reach
it, because it will depend on how the slice before it came out. No code below has
been run.

Every task is test first. Before every commit:
`npm run lint && npx prettier --check . && npm test`. After editing `lib/`, run
`npm run build:libs`.

## Slice 1: lint rules

Ships alone: `wiki_lint` gets better with no curation code.

Tests go in `lib/llm-wiki/test/llm-wiki.test.ts`. Code is in
`lib/llm-wiki/src/internal/lint/checks.ts` unless noted.

### 1.1 Structured detail on findings

Curation has to act on a finding without parsing its message. In `types.ts`:

```ts
export type LintDetail =
  | { kind: 'link'; link: string } // broken_links, cross_wiki_links, superseded (warn)
  | { kind: 'tag'; tag: string } // tag_audit
  | { kind: 'contested' } // quality, to tell it from low confidence
  | { kind: 'page'; page: string } // duplicate
  | { kind: 'wiki'; wikiId: string }; // registry_sync

export interface LintFinding {
  // existing fields
  detail?: LintDetail;
}
```

Test: each check above returns the matching `detail`.

### 1.2 `tombstone`

`body.trim() === ''`, or `tags` contains `tombstone` (any case). Severity `warn`.
`checkTagAudit` must skip the `tombstone` tag, or every tombstone is also an
unknown tag.

Tests: empty body; tagged; tagged page produces no `tag_audit`; normal page.

### 1.3 `stale_episode`

Episodes only. Superseded (reuse `successorsByPage`), or older than 90 days by
`as_of`, else `created`, with no inbound links. Severity `warn`. Extract the
inbound map from `checkOrphans` so both use it. Leave `checkStale` alone.

Tests: old and unlinked; old but linked; recent; superseded and recent; non-episode.

### 1.4 Orphans across Wiki Domains

Add `externalInbound?: Set<string>` (paths in this wiki) to `LintContext` and
`wiki.lint()`'s argument. `WikiRegistry.lint()` fills it by calling the existing
`findExternalReferences`-style scan over every other wiki: in one pass, collect
each `[[<id>:<path>]]` link, resolved with `resolveLinkTarget`. Reuse the wiki
loads in `externalPages()`; do not load every wiki twice.

Tests in the registry tests: a page linked only from another wiki is not an
orphan; a link to a third wiki does not count.

### 1.5 `duplicate`

Lint checks are synchronous, so compute pairs in `buildLintContext` and pass
`duplicates: [string, string][]` in the context. For each non-episode page, call
the existing private `findSimilarPages(title, [], body)`, drop the page itself,
and keep each pair once. Severity `warn`, reported on the first path, the other
in `detail`.

This makes one similarity search per page, and an embedding call per candidate
when embeddings are on. `after-agent.ts` only logs counts: add
`{ duplicates: false }` there. The upload route shows the report to the user, so
it keeps the check.

Tests: two same-title pages; distinct pages; a pair appears once; the option
turns it off. Time it on a 500-page fixture and write the number in the PR. If
it is over a few seconds, stop and preload page text before going on.

### 1.6 Tool output and docs

`wiki-lint.tool.ts`: check the three new ids print. Update its description.
Run `docs-recommendations` and update the pages it names.

## Slice 2: runs, apply engine, review by hand

No model calls. At the end you can start a run, decide every non-split item, and
apply.

### 2.1 Library operations (`lib/llm-wiki`)

New `LlmWiki` methods. Each validates paths the way `deleteContext` does and goes
through `writeFileRel`, so archived wikis stay protected.

| Method                                   | Note                                                                                    |
| ---------------------------------------- | --------------------------------------------------------------------------------------- |
| `pageHash(path)`                         | For the stale-page check                                                                |
| `backupPage(path, runId)`                | Copy to `.trash/curation-<runId>/`                                                      |
| `updatePage(path, { body?, metadata? })` | Keeps unknown frontmatter keys. Do not use `commitPage`                                 |
| `movePage(from, to)`                     | For a type change. Rewrites inbound links, index                                        |
| `retargetLink(path, link, to \| null)`   | `null` uses `internal/unlink.ts`                                                        |
| `addCrossLink`                           | Reject a missing target. Write `[[wikiId:path]]` across wikis                           |
| `addToIndex(path)`                       | Wraps `nav.upsertIndexEntry`                                                            |
| `editTaxonomy(change)`                   | Add, rename, remove in `SCHEMA.md`; rename and remove update pages, then reload the set |
| `deletePage(path, { replacement? })`     | Move inbound links, including those in other wikis                                      |

`rebaselineRawSource` and `WikiRegistry.register` already exist. Also guard
`wiki_read_page` against path traversal.

### 2.2 Storage (`api/src/services/curation-store.ts`)

`BaseStore` on the shared database. Migration version **49** (48 is the highest
today; check again). Add the store to `db-migrations.test.ts`.

- `curation_runs`: id, thread_id, status, provider, model, error, timestamps. A
  unique index on a constant `WHERE status IN ('collecting','ready','applying')`
  allows one open run.
- `curation_items`: id, run_id, wiki_id, target_kind (`page` | `source` |
  `wiki`), path, content_hash, findings, recommendation, decision, apply_result,
  timestamps. Unique on `(run_id, wiki_id, path)`.

Actions are a zod discriminated union in `api/src/services/curation-actions.ts`,
one member per row of the spec's "Decisions and actions" table. No open payload
field.

### 2.3 Collect (`api/src/services/curation-collect.ts`)

For each active domain, skipping those where `isWikiDomainArchived` is true:
`registry.lint(id)`, filter to the spec's Finding table, group by target.
`registry_sync` comes back from every domain's lint, so de-duplicate it. A filter
table test covers every `LintCheckId`, so a new check cannot be silently dropped.

### 2.4 Apply (`api/src/services/curation-apply.ts`)

1. Return conflicts and write nothing: a link to a page being deleted, two
   metadata values for one field, a delete plus any other change to that page.
2. Check every item's hash **once, before the first write**. Later steps change
   pages on purpose.
3. Back up.
4. Apply in the spec's order. Keep a `from -> to` map of moved pages and resolve
   every later path through it.
5. Record a result per item and continue after a failure.

Tests: each action, the order, each conflict, stale skip, one failure among many.

### 2.5 API and thread

- Handlers in `api/src/routes/v1/curation.handlers.ts`, Express-free; thin route.
  Second start returns 409. Apply while `collecting` returns 409.
- Add `'curation'` to `ThreadType` (`thread-store.ts`, `ui/src/hooks/use-thread.ts`,
  `THREAD_TYPES`, threads page tabs and labels). In `wiki-write-scope.ts` it stays
  `unresolved`: no model tool writes during curation. Test that chat, retry and
  fork on a curation thread return 409.
- Progress: a new `AppBroadcastEvent` member through `broadcast()`.

### 2.6 UI

- `ui/src/pages/curation/`: route `/wiki/curation`, list and detail with their own
  scroll, one small component per action type, footer with Apply and Discard.
- Wiki toolbar button with its three states, in `ui/src/pages/wiki/index.tsx`.
- Inbox row while collecting only. It is not a task: return it beside the tasks
  from the inbox handler, not as a fake task, and keep it out of the badge.
- Threads view: activity log and a link to the run.
- E2E: start, decide, apply, discard, no second start. Mock the API.

### Built (2.1 to 2.5)

Where it differs from the above:

- `backup(runId)` copies a whole wiki, not single pages: a delete or a type
  change can edit any page in any wiki. Old backups are never removed.
- The missing-target check is in the apply engine, so the agent's
  `wiki_add_cross_link` behaves as before.
- A duplicate pair gets an item for each page, so one can take the merged text
  and the other be deleted.
- A failed backup returns the run to `ready`, keeping the decisions.

2.6 is built: the Wiki button, the Inbox row, the review page at
`/wiki/curation` and the Threads tab. Not yet: the activity log (the thread has
no messages), directions, added
pages and splits. Source files are listed under their wiki and unregistered
wikis in their own group. Confirmations are inline rather than dialogs.

## Slice 3: analyzer and model choice

1. **Evals first.** New `suites/wiki-curation.yaml`, `structured` scenarios:
   link suggestion, split ranges, duplicate ruling, contradiction ruling,
   direction. Hand the run command to the user; do not claim a pass.
2. `api/src/agents/curation-analyzer.ts`: one `withStructuredOutput()` call per
   item that needs judgment, returning the action union. Input is that page plus
   retrieved candidates. Reject actions naming pages that were not supplied, and
   split ranges that do not cover every line exactly once.
3. Every call takes an `async` slot from `getProviderQueue()`.
4. Model dialog on **Curate wikis** using `useProviderModelPicker`; provider and
   model on the run; shown in the page header.
5. On boot, resume a `collecting` run and analyse only items with no
   recommendation. A run left `applying` becomes `failed`, with its backups named
   in the error.
6. Discard aborts in-flight calls through an `AbortSignal`.

### Built

Where it differs from the above:

- Split suggestions and directions moved to slice 4: neither can be applied yet.
- The model answers in one flat shape (`curation-prompt.ts`), converted to the
  action union in code. Small local models cope with it far better.
- A duplicate pair costs one call.
- Three failed calls in a row stop the asking; every item stays decidable.
- `suites/wiki-curation.yaml` is generated from `curation-eval-cases.ts` and a
  test keeps the two in step. It has not been run against a model.
- The Threads activity log is still not built.

## Slice 4: splits, directions, added pages

1. `LlmWiki.splitPage(path, ranges)`: first range keeps the path and links to the
   rest. Text moves verbatim. Test that the output lines plus dropped lines equal
   the input.
2. Split editor and edit modal as in the mockups.
3. Directions and Add page endpoints and UI.
4. E2E for split and direction, a Docs Page for curation, new screenshots.

Built. Notes against the steps above:

- The model only says where each new page starts, so it cannot lose a line.
- A page with a split proposal gets no other model recommendation.
- Add page is a dropdown over the list; a direction is given on the item, not
  in an add dialog as the mockup showed.
- The curation screens are not captured in the docs screenshots.
- `wcur-007` to `wcur-009` have not been run against a model.
- The Threads activity log in the design is still not built.

## Known gaps to settle before slice 2

- The mockups have no list row for a source file or an unregistered domain.
  Proposed: source files listed under their wiki, unregistered domains as their
  own group, neither with a direction box.
- Apply is not atomic, and an agent can still write between the hash check and the
  write. Accepted for v1; the backups are the recovery path.
