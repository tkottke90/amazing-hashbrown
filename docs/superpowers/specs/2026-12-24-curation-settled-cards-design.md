# Curation: settled cards

Status: approved

## Problem

Each card on the curation detail panel asks for one decision. Choosing adds a line
under **Decisions** but the card does not change, so the user cannot see what is left.

## Card states

| State     | Looks like                                                          | When                                        |
| --------- | ------------------------------------------------------------------- | ------------------------------------------- |
| Undecided | Today's card, plus **Defer**                                        | No chosen action deals with it, no deferral |
| Accepted  | Collapsed, green tint and border, choice as headline, finding below | A chosen action deals with it               |
| Deferred  | Collapsed, amber tint and border, "Leave as is for now" as headline | Deferred, or the page is **Keep as is**     |

A settled card is a `<details>`. Open, it shows the original buttons with the choice
marked, **Defer** and **Clear choice**. State is always worded and iconed, never
colour alone.

A card does not open or close by itself except when its state changes: a new choice
closes it.

## What deals with a finding

| Finding                                   | Action                                                   |
| ----------------------------------------- | -------------------------------------------------------- |
| `orphans`                                 | `add_link` to this page                                  |
| `broken_links`, `cross_wiki_links`        | `retarget_link` for that link                            |
| `tag_audit`                               | `taxonomy` add of that tag, or `set_metadata` without it |
| `contradictions`, `quality`               | `set_metadata` clearing `contested` or `contradictions`  |
| `superseded`                              | `set_metadata` changing `supersedes`                     |
| `index`                                   | `add_to_index`                                           |
| `source_drift`                            | `accept_source`                                          |
| `registry_sync`                           | `register_domain`                                        |
| `page_size` (the split card)              | `split`                                                  |
| `duplicate`, `tombstone`, `stale_episode` | `delete`                                                 |
| Any other                                 | `set_metadata` changing a field no row above owns        |

`delete` deals with every finding on the page. The last row is a guess: the app cannot
tell whether a metadata edit fixed the problem, so such a card can turn green wrongly.
It ignores `tags`, `contested`, `contradictions` and `supersedes`, so that clearing it
never undoes another card's choice.

This is one pure function in `ui/src/pages/curation/`, from a finding and a decision
to a state and a headline. Cards do not keep their own state.

## Cards

- **Finding cards** and **Split this page** follow the table.
- **Proposed text** is a preview today. It gains **Use this text** and **Defer**, is
  accepted when `replace_content` is chosen, and shows the chosen text.
- **Other changes** never collapses.
- **Proposed by the agent** still disappears once answered. An accepted rewrite or
  split then shows on its own card. A rejected draft is gone.

## Deferring

An accept decision gains `deferred?: string[]`. A key is `check:message` for a
finding, `proposed_text` for the text card, and `split` for a split card with no
finding. A decision is valid with only deferrals.

- **Defer** removes the actions that deal with that finding and adds its key.
- Choosing an action removes the keys of the findings it deals with.
- **Clear choice** removes that card's actions and key, leaving the card undecided.
- On a **Keep as is** page, changing one card keeps the others deferred.
- Deferrals are listed under **Decisions**, counted in its badge and undoable there.
- A page with only deferrals counts as **Kept**. Apply writes nothing for it.
- **Accept all** and **Reject all** skip pages with deferrals, as they do pages with
  instructions.
- Every code path that rebuilds a decision must carry `deferred` over, including
  drafting on the server and accepting or rejecting a draft.

Nothing is remembered between runs: the next run raises the finding again.

### Shared actions

Clearing or deferring one card undoes only its part, with three exceptions:

- `delete` is one choice for the whole page, so clearing it on any card clears it on
  all of them.
- `contradictions` and `quality` cards are settled by the same flag clearing, so they
  clear together.
- Tag fixes share one tag list. Clearing one puts the old tag back. If another tag
  finding was also changed, a replacement tag already picked stays on the page and
  can be removed with **Edit metadata**.

## Testing

- Unit: the state function, one case per table row; defer, choose and clear,
  including the two shared cases and **Keep as is**.
- API: a decision with only deferrals is accepted; apply writes nothing for it;
  bulk decisions skip it; drafting preserves `deferred`.
- UI: a card collapses with its headline, opens, changes and clears.
- E2E: accept one card, defer another, reload, both still settled.
- Docs: `docs-site/content/docs/wiki/curate-the-wiki.md`.

No prompt changes, so no eval changes.

## Out of scope

Remembering deferrals across runs; collapsing rejected drafts; a per-card note.
