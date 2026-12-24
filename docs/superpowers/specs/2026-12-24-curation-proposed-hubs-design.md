# Curation: proposed hub pages (stage 2)

Status: awaiting review

Builds on `2026-12-24-curation-orphan-suggestions-design.md`. Not started until stage 1's
suggestions are good on the user's models.

## Problem

Some orphans have no hub to join because nobody has written one.

## Proposing

After every item is analysed, one model call per wiki with orphans. It is given the
orphans, their shortlisted pages in that wiki, and the wiki's existing summary pages.

A proposal needs at least three pages from that wiki, at least one an orphan. Members may
be any page. A run proposes at most three hubs. A title already in use, or a group an
existing hub covers, is not proposed. A rejected hub may come back in a later run.

## The item

A new target kind, `hub`, listed under **Proposed hubs**. Its action:
`{ type: 'create_hub', title, summary, members: PageRef[] }`.

The user can edit the title and summary and untick members. Fewer than three members
cannot be accepted. **Keep as is** rejects it. **Accept all** never accepts a hub.

An orphan that is a member shows **In proposed hub: <title>** beside its suggestions. It
may take both.

## Apply

1. Create a `summary` page: the summary text, then a list of its members. Its tags are
   the ones most members share that the taxonomy lists.
2. Add it to the index.
3. Add a link back under **Related Pages** on each member.

The links back are what stop the new hub being an orphan itself. The wiki is backed up
first. Apply is blocked if the title has been taken, or a member is being deleted or
moved. It is not atomic, like the rest of Apply.

## Testing

- Proposal limits and filtering; invalid members dropped.
- API: the action's rules, conflicts, apply.
- UI and E2E: edit, untick, accept, apply.
- Evals: a clear group is proposed; unrelated orphans produce none. The user runs them.
- Docs: `curate-the-wiki.md`.

## Out of scope

Hubs across wikis; adding members to or rewriting an existing hub.
