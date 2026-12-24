# Plan: move a page to another wiki

Spec: `../specs/2026-12-24-curation-move-page-design.md`. Each task ships with its
tests, passes lint, prettier and `npm test`, and is committed and pushed.

## 1. Library (`lib/llm-wiki`)

In `llm-wiki.ts`, composed from two instances; no method takes another wiki.

- `exportPage(relPath, toWikiId, dropTags)` → `{ path, content, tags, sources }`.
  `content` has `dropTags` removed and links rewritten: links resolving to another
  page here gain `<thisWiki>:`, links naming `toWikiId` lose it, a self-link becomes
  local, broken links are left. Body, `contradictions`, `supersedes`. Aliases stay.
  `sources` is the cited `raw/` files that exist, as bytes.
- `importProblem(page)` → why it cannot land here (path taken, or a different file at
  a source path), or null. Identical source files are not a problem.
- `importPage(page)`: refuse on a problem or an archived wiki; write sources, then the
  page, then index and log.

The original is removed with the existing `deletePage`, which trashes it and tidies
the index.

Commit `feat(llm-wiki): export and import a page between wikis`.

## 2. API

- `curation-actions.ts`: `{ type: 'move', to, dropTags }`. `DecisionSchema` refuses
  `move` beside any other action, a deferral or instructions.
- `decideHandler`: `move` only on a page item, to another registered wiki that is not
  archived.
- `curation-apply.ts`: `findConflicts` (another decision links to or deletes a moving
  page; two moves to one path). `move` is a phase beside `delete` and backs up every
  wiki. Order: `exportPage`, `importProblem`, add kept unknown tags with
  `editTaxonomy`, `importPage`, `rewriteEverywhere(self, destination)`, `deletePage`.
  A failure after `importPage` says both copies exist.
- `GET /curation/items/:id/move` → `{ targets: [{ wikiId, unknownTags, problem }] }`,
  one per other unarchived wiki.

Commit `feat(curation): move a page to another wiki`.

## 3. UI

- `curation-api.ts`: the action and `fetchMoveTargets(id)`.
- `draft.ts`: `withAction` keeps `move` alone, as `delete`; `addInstruction` drops it;
  `describeAction` gives "Move to <wiki>".
- `cards.ts`: `dealtWith` treats `move` as `delete`.
- New `move-page.tsx`: the **Move to wiki…** picker and dialog (Keep checkboxes,
  problem text, Move, Cancel). Disabled with a reason while instructions wait.
- `item-detail.tsx`: add it to **Other changes**.

Commit `feat(curation): choose where to move a page`.

## 4. E2E and docs

- `013-WikiCuration.spec.ts`: move a page keeping one tag and dropping another, see
  the cards settle, apply.
- `curate-the-wiki.md`: moving a page, what follows it, when it is refused.
- Screenshot the dialog and check it by eye.

Commit `test(curation): cover moving a page; update the docs`.
