# Wiki Curation: design

**Status:** Approved

Terms (**Curation Run**, **Finding**, **Orphan**, **Stale Episode**, **Tombstone**, **Wiki Domain**) are defined in `GLOSSARY.md`. The two architectural decisions are ADR-0083 (every agent activity is a Thread) and ADR-0084 (curation is a code-driven background job).

Mockups: <https://claude.ai/artifact/Cec1CTuyKfDb7Qaveknb4A> (private to the repo owner).

## Problem

Wikis accumulate Orphans, Tombstones, Stale Episodes and oversized pages. Cleaning up means asking the agent to lint one Wiki Domain at a time and fix what it reports.

## Scope

A Curation Run covers every active Wiki Domain, including `user` and `self`. Archived domains and those of closed projects are skipped. There is no cap on the number of Findings.

Out of v1: scheduling, notifications, starting a run from chat, a run-wide chat, a UI for past runs (records are kept), restoring backups from the UI, and an LLM search for contradictions.

## Lint changes

| Rule               | Change                                                                                  |
| ------------------ | --------------------------------------------------------------------------------------- |
| Orphan             | Inbound links from other Wiki Domains count. This needs a registry-level run.           |
| Tombstone          | New. Empty body, or tagged `tombstone`.                                                 |
| Stale Episode      | New. Superseded, or older than 90 days (`as_of`, else `created`) with no inbound links. |
| Possible duplicate | New. Same title and similarity test `wiki_create_page` uses.                            |

These rules belong to the linter, so `wiki_lint` reports them too.

## Which lint results become Findings

| Lint result                               | Action that resolves it                                  |
| ----------------------------------------- | -------------------------------------------------------- |
| `orphans`                                 | Add link                                                 |
| `broken_links`, `cross_wiki_links`        | Retarget or remove link                                  |
| `tag_audit`                               | Set metadata, or a taxonomy change                       |
| `contradictions`, `quality` (`contested`) | Replace content and set metadata, which clears the flags |
| `frontmatter`                             | Set metadata                                             |
| `superseded` (target is not a page)       | Set metadata                                             |
| `page_size` (over 8,000 characters)       | Split                                                    |
| `index`                                   | Add to index                                             |
| `source_drift`                            | Accept the current source file, after viewing it         |
| `registry_sync`                           | Register the Wiki Domain                                 |
| Tombstone, Stale Episode                  | Delete                                                   |
| Possible duplicate                        | Replace content, then delete with a replacement          |

Excluded: the `stale` check, `page_size` over 200 lines, low-confidence `quality`, informational `superseded`, and `log_rotation` (housekeeping, not a decision).

`index`, `source_drift` and `registry_sync` need no model call. A Finding may name a page, a source file or a Wiki Domain.

## Flow

1. The user selects **Curate wikis** in the Wiki page toolbar and picks a model, pre-filled with the default. While a run is open there is no way to start another, and the API answers 409.
2. A background job creates the run and its Thread (type `curation`), then lints in code. The run can be opened from here on.
3. Findings that need judgment each get one model call with structured output. The call sees only that page and the candidates retrieved for it. Recommendations appear as they arrive. A failed call leaves the Finding decidable by hand.
4. The user decides, per page. Nothing is written.
5. **Apply & close** (only after collection finishes) or **Discard** (any time, also cancels collection).

After a restart, collection resumes and only unanalysed Findings are sent to the model.

## Decisions and actions

| Action                       | Payload                                               |
| ---------------------------- | ----------------------------------------------------- |
| Add, remove, retarget link   | source page, target page, either domain               |
| Delete                       | page, optional replacement that inbound links move to |
| Split                        | line ranges, each with title, type, tags; or dropped  |
| Set metadata                 | page, new values for any frontmatter field            |
| Taxonomy add, rename, remove | domain, tag                                           |
| Replace content              | page, full new body                                   |
| Add to index                 | page                                                  |
| Accept current source        | source file                                           |
| Register Wiki Domain         | domain                                                |
| Keep                         | none                                                  |

- A recommendation is a list of actions, accepted or rejected together.
- Set metadata covers title, type, tags, dates, sources, confidence, `contested`, `contradictions` and `supersedes`. A new title does not rename the file. A new type moves it and rewrites inbound links.
- Nothing is accepted until the user selects it. **Accept all** and **Reject all** act on the listed Findings and only set selections. Reject means Keep.
- The user can add any page to a run and choose an action for it.
- A **direction** (free text on one item) produces a new structured proposal. It is never executed itself.
- Split: every line is in exactly one range or dropped. Text moves verbatim. The first range keeps the original path and gains links to the new pages. The agent's proposal and the user's edits are the same structure.
- Split editing: boundaries move a line at a time, a page is cut at any line, and neighbours merge. Each resulting page has an edit dialog for name, type, tags (picked from the Wiki Domain taxonomy), first and last line, drop, and text. Only the user edits text. Once a page's text is edited, its boundaries are locked until the text is reverted.
- Each run is a fresh analysis. An earlier Keep is not remembered.

## Apply

1. Block if decisions conflict (for example a new link to a page being deleted). The user fixes them first.
2. For each page, compare its content hash with the one recorded at analysis. If it differs, skip that page's decisions and report them.
3. Back up every page about to be touched, under the domain's `.trash/`, keyed by run.
4. Apply in this order: register, taxonomy, content, split, links, metadata, source, delete, index.
5. A failed change does not stop the rest. Failures are listed and the run closes.

This is not atomic: there is no rollback.

## Data

A run records: id, thread id, status (`collecting`, `ready`, `applying`, `applied`, `discarded`, `failed`), and timestamps. Each item records: Wiki Domain, page or source file (neither for a domain-level item), content hash, Findings, recommendation, the user's decision, apply result, and timestamps. `collecting`, `ready` and `applying` count as open, enforced by a unique constraint as well as the 409.

Tables live in the shared SQLite database. Migration versions are global across stores, so check the next free number when writing them.

## API (`/api/v1/curation`)

Start a run (with a provider and model), get the open run and its items, set a decision (single and bulk), add a page, send a direction, apply, discard. Progress is published on the existing `/api/v1/events` stream.

## Model choice

- **Curate wikis** opens a small dialog with one model picker (the existing `useProviderModelPicker`), pre-filled with the default provider and model, and **Start curation**.
- The run stores the choice and uses it for every model call: collection, resume after a restart, directions and added pages. The review page header shows it.
- It cannot be changed mid-run. If the model becomes unavailable, those calls fail and the Finding is still decidable by hand. Apply makes no model call.

## UI

- A full page for the open run: Findings listed by Wiki Domain with type and status filters, detail on the right, footer with counts and the two closing actions. The page fills the window: the header, filters, bulk buttons and footer stay put, and the list and the detail column scroll independently (`overflow-y: auto`). A visible banner says it is still collecting.
- The Wiki page toolbar (beside the layout reset button, in both Graph and Document views) holds the only entry point. One button, three states: **Curate wikis**; "Collecting 34 of 112", which opens the run; **Review curation**, until the run is applied or discarded.
- The Inbox lists the run only while it is collecting. It is not a Needs-You item and does not add to the Inbox badge.
- The Threads page lists the run. Its view is a read-only activity log with a link to the run.

## Work the current code needs

- `commitPage` drops unknown frontmatter keys and has no concurrency check. Apply must not rely on either.
- There is no rename, move or remove-link operation, and no taxonomy write path. All are new.
- `addCrossLink` does not check the target exists.
- `wiki_read_page` and `addCrossLink` have no path traversal guard. Curation endpoints must validate paths.
- Write scope fails closed for unknown thread types, so `curation` needs a case.

- Raw sources written before the hashing fix still report `source_drift`. Accepting the current file clears them. A source that an earlier same-day save overwrote cannot be recovered, so the view-before-accept step matters.

## Testing

- Unit tests for each lint rule, each action and the apply ordering, conflicts and stale-page skip.
- An eval suite for the analyzer (link suggestions, split ranges, duplicate and contradiction rulings, directions), written before the analyzer.
- E2E for start, decide, apply, discard and the hidden start action, with mocked API responses.
- Docs Pages for curation and the new lint rules, and new screenshots for changed screens.

## Delivery order

1. Lint rules.
2. Run storage, API and apply engine, decided by hand.
3. Analyzer and its evals.
4. UI for splits and directions.

Slices 2 and 4 include their own UI and E2E coverage; slice 4 completes it.
