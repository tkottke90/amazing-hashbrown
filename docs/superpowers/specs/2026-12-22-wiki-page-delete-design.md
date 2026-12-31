# Wiki page deletion

## Problem

Neither users nor agents can delete a single wiki page; only a whole domain can be
deleted. Agents work around this by rewriting pages into "tombstones": empty pages
that describe what used to be there. Tombstones still show up in search, the index,
the graph and agent context.

## Decisions

- Deleting moves the page to a per-wiki trash folder. It is not erased.
- An agent needs the user's approval for every delete. Task and sub-agent runs
  cannot delete at all.
- Links to the deleted page within the same wiki become plain text.

## Non-goals

- Restore or empty-trash UI. Recovery is moving the file back by hand.
- Bulk delete.
- Deleting `raw/` source files. **The original source text of a deleted page stays
  on disk.** This feature does not remove sensitive content.
- Automatic cleanup of existing tombstones. They can be deleted one at a time.
- Listing episodes and runbooks in the Wiki page sidebar, which omits them today.
  They can still be deleted when opened through a link or the graph.

## Library: `lib/llm-wiki`

`previewDelete(relPath)` returns the page title and the same-wiki pages that
reference it. It writes nothing.

`deletePage(relPath)` returns the title, the trash path and the pages it edited.

Only a `.md` file directly inside a content directory (`WIKI_SUBDIRS`) can be
deleted. `SCHEMA.md`, `index.md`, `log.md`, `raw/`, `_`-prefixed files and paths
outside the wiki are rejected. Archived wikis are rejected.

In order:

1. Move the file to `.trash/<dir>/<name>.<timestamp>.md`. The timestamp stops
   repeat deletes from overwriting each other. Content listing only scans
   `WIKI_SUBDIRS`, so trashed pages disappear from search, lint and the graph.
2. Rewrite every other page that references it:
   - `[[target|Label]]` becomes `Label`; `[[target]]` becomes the deleted title.
   - A list item holding only that link is removed, as is a `Related Pages`
     heading left empty.
   - Matching `contradictions` and `supersedes` frontmatter entries are removed.
   - `updated` is not bumped: unlinking does not re-verify a page.
3. Remove the `index.md` entry, recompute the episode pointer and the page count.
4. Append a `delete` entry to `log.md`.

A link counts as a reference only if it resolves to the deleted page, using
`resolveLinkTarget` against the page list from before the delete.

No embedding index change is needed: search already ignores vectors for pages that
no longer exist.

## API: `api/src/services/wiki-write.ts`

`deleteWikiPage({ wikiId, path })` applies the same guards as `updateWikiPage`
(registry, write scope, archived domain, path escape) and returns a result union in
the same style. It also scans other wikis for `[[wikiId:page]]` links to the
deleted page and returns them. Those pages are not edited.

`DELETE /api/v1/wiki/domains/:id/pages/*` calls it with no write scope, because the
user is not limited to a workspace's wiki. It returns 200, 400 (invalid path), 404
(unknown wiki or page) or 409 (archived).

## Agent tool: `wiki_delete_page`

Parameters: `wikiId`, `path`, `reason`.

1. Check the guards and call `previewDelete`, so a doomed delete never prompts.
2. `interrupt()` with a `yes_no` prompt showing the wiki, page title, reason and
   number of referring pages. Buttons are `Delete` (destructive) and `Keep`. This
   reuses the existing `ask_user` prompt, so there is no new prompt kind.
3. Delete only if the answer is exactly `Delete`. Anything else keeps the page.
4. Report the trash path, edited pages and other-wiki links.

The code before `interrupt()` runs again on resume, so it must stay read-only.

The tool is bound in chat, workspace chat and the Wiki page chat, and kept out of
`buildWikiWriteTools()`, which tasks and sub-agents also use. It is listed in the
tool catalog as an always-on wiki tool. A headless turn on a chat thread (a
wake-up, say) can request a delete; it waits for approval like any other.

A successful delete emits `wiki_updated` with a new `pageKind: 'deleted'`.

The chat and Wiki chat system prompts say: delete a page that should not exist,
never leave a tombstone, and if the tool is not available, report which pages
should be removed.

**To verify during implementation:** what happens when one model turn calls this
tool several times. Prompt dispatch handles a single interrupt, so each delete
must either be prompted in turn or be refused with a message. None may run
unapproved.

## UI

The Wiki page's document view gets a delete button and a confirmation dialog
(`@tkottke90/preact-dialog`). After deleting, it clears the open page, refreshes
the page list and graph, and shows any other-wiki links that are now broken. A
failed delete shows the error and leaves the page open. The button does not appear
in the metadata view.

## Testing

- Library: each rejected path, the trash move, each link rewrite rule, index,
  episode pointer and log updates, archived wiki.
- Service and route handler: each result variant, other-wiki links.
- Tool: keeps the page on any answer but `Delete`; prompts nothing when a guard
  fails; absent from task and sub-agent tool lists.
- Playwright: delete from the Wiki page, and cancel the dialog.
- Evals: the agent calls `wiki_delete_page` instead of writing a tombstone; without
  the tool, it reports and does not tombstone. The user runs these.
- Update the matching `docs-site` pages in the same PR.
