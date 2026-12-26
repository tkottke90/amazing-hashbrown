# Curation: move a page to another wiki

Status: approved

## Problem

The agent sometimes files a note in the wrong wiki. Curation can edit, split or
delete a page, but not move it.

## Choosing

**Other changes** gains **Move to wiki…**, listing every other wiki that is not
archived. Picking one opens a dialog:

- each tag the destination does not know, with **Keep** ticked by default
- **Move** to confirm, **Cancel** to record nothing

The dialog opens even with no unknown tags, so a stray pick does nothing. If the
destination already has a file at the same path, or a different `raw/` file at a
cited source path, the dialog says so and **Move** is disabled. There is no rename.

The model never suggests a move.

## The decision

A new action: `{ type: 'move', to: <wikiId>, dropTags: string[] }`, for pages only.

- It stands alone, as `delete` does: it replaces the page's other actions and any
  deferrals, and choosing another action replaces it.
- It deals with every card on the page, with the headline "Move to <wiki>".
- A page with instructions pending or to review cannot be moved. The control says why.
  Giving an instruction on a page already marked to move drops the move.
- Apply reports a conflict if another decision links to or deletes a moving page, or
  two moves would land on one path.

## Apply

The page is skipped if it changed since it was analysed, as for any action. All wikis
are backed up first. Everything is checked before anything is written: destination
exists and is not archived, no path or source clash.

1. Copy cited `raw/` files to the destination. Identical files are reused. The
   originals stay, since other pages may cite them.
2. Add the kept unknown tags to the destination taxonomy and remove the dropped ones
   from the page.
3. Write the page at the same path in the destination, with its own links rewritten:
   links to old neighbours gain the source wiki's name, and links that already named
   the destination lose it. This covers the body, `contradictions` and `supersedes`.
4. Repoint links to the page in every wiki.
5. Remove the page and its index entry from the source.
6. Update both indexes and logs.

This is not atomic. The copy is written before the original is removed, so a failure
part-way leaves two copies rather than none, and the result says so.

## Code

- `lib/llm-wiki`: the file work, as methods beside `movePage` and `rewriteLinks`.
- `api`: the action, its checks, apply, and an endpoint the dialog asks for unknown
  tags and clashes.
- `ui`: the picker and dialog in **Other changes**; `cards.ts` treats `move` as it
  treats `delete`.

## Testing

- Library: links in all three places, both directions; raw files copied, reused and
  refused; path clash writes nothing.
- API: non-pages and archived destinations refused; conflicts; kept and dropped tags.
- UI: the dialog records the choice; Cancel records nothing; cards settle.
- E2E: move a page with one kept and one dropped tag, then apply.
- Docs: `docs-site/content/docs/wiki/curate-the-wiki.md`.

No prompt changes, so no eval changes.

## Out of scope

Renaming on a clash; moving raw source items on their own; the model spotting
misfiled notes; moving several pages at once.
