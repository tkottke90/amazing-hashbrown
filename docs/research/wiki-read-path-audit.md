# Wiki read-path audit: what page type and frontmatter reach the agent

Research for issue #462 (parent map #459, "Episodic memory in the LLM Wiki").
Question: would an episodic marker or validity field added to wiki page
frontmatter actually reach the model on recall?

Method: read the code on `main` at commit `7c55ce8`. All claims cite
`path:line`. Paths under `api/` are the agent-facing layer; paths under
`lib/llm-wiki/src/` are the library. Nothing was executed against a live wiki,
so "what the agent sees" is derived from the code, not observed output.

## Short answer

No, not as things stand. Of the six frontmatter fields in question, only
`type` and `tags` ever reach the model, and only from `wiki_read_page` (and the
reference-expansion middleware, which copies its format). `created`, `updated`,
`confidence`, `sources`, `contested` and `contradictions` are parsed and
stored but are never rendered into any tool output or orientation text. A new
frontmatter field would be invisible by default. It becomes visible only if a
formatter is changed, and the retrieval layer (BM25, embeddings) ignores
frontmatter entirely, so a field cannot influence ranking without new code.

## Fields in scope

Defined at `lib/llm-wiki/src/types.ts:20-36` (`PageFrontmatter`): `title`,
`created`, `updated` (ISO date strings), `type`, `tags`, `sources`, optional
`confidence`, `contested`, `contradictions`, plus an open `[key: string]:
unknown` index signature. `PageType` is a closed union of seven values
(`types.ts:17`). Required fields are listed at
`internal/frontmatter.ts:7-14`.

## Per-path audit

Legend: SHOWN = reaches the model; DROPPED = parsed or available but never
rendered.

### 1. `wiki_read_page`

Source: `api/src/agents/tools/wiki-read-page.tool.ts`.

- Calls `wiki.readPage(path)` (`:40`) which returns the full `WikiFile`
  including `frontmatter`, `created`/`lastModified` filesystem dates
  (`lib/llm-wiki/src/llm-wiki.ts:472-488`).
- Builds the string at `:42`:
  `# {title}\n\nType: {type}\nTags: {tags}\n\n{body}`.
- SHOWN: `title`, `type`, `tags`, body.
- DROPPED: `created`, `updated`, `confidence`, `contested`, `contradictions`,
  `sources`, any unknown key, section directory (the path is an input the
  model already supplied), and both filesystem dates.
- Truncation (`:45`) is applied to the whole string after the header, so the
  header survives, but a long page loses its tail.
- Hooks: none for ranking/filtering. The single place to add a line is `:42`.

### 2. `wiki_search`

Source: `api/src/agents/tools/wiki-search.tool.ts`.

- Result row type is `{ wikiId, path, title, score }` (`:45`); the output is
  `JSON.stringify` of those rows (`:71`).
- SHOWN: `wikiId`, `path` (so the section directory is visible only as the
  path prefix, e.g. `entities/`), `title`, `score`.
- DROPPED: `type` (except by inference from the directory prefix, and
  `summary` shares `concepts/` with `concept`, `lib/llm-wiki/src/internal/paths.ts:17-25`),
  `tags`, `created`, `updated`, `confidence`, `contested`, `sources`, and any
  snippet of the body.
- Cross-wiki merge is a plain descending sort on `score` (`:70`). Scores from
  different wikis are RRF values (see below) and are only loosely comparable.
- The underlying `RankedResult` is `{ path, score, title }`
  (`types.ts:203-207`), so even the library cannot hand frontmatter to the
  tool without a type change.

Library side, `LlmWiki.semanticSearch` (`llm-wiki.ts:365-463`):

- Candidate set is every content page under the four fixed subdirs
  (`listContentPaths`, `llm-wiki.ts:870-885`; `WIKI_SUBDIRS` at
  `internal/paths.ts:6`). No filter parameter exists. `SemanticSearchOptions`
  only has `limit` and `mode` (`types.ts:210-220`).
- Keyword scoring: BM25 over `extractBody(...)` only (`llm-wiki.ts:427-437`,
  `internal/bm25.ts:25-69`). Frontmatter is stripped first
  (`internal/sha.ts:10-27`), so tags, title and any new field are not
  searchable terms.
- Semantic scoring: embeddings are computed from `extractBody(...)` too
  (`llm-wiki.ts:409`, `:320`) and stored per page keyed by body sha
  (`internal/embedding-index.ts:8-29, 38-56`). Frontmatter does not influence
  the vector, and a frontmatter-only edit does not invalidate it (sha is
  body-only, `internal/sha.ts:29-31`).
- Fusion: Reciprocal Rank Fusion with `k = 60`, purely rank-based
  (`llm-wiki.ts:441-447`: `RRF_K`, `rrfScore`). There is no weighting
  term, boost, or decay hook. A recency or validity prior would have to be
  added to `rrfScore` or applied after the `.sort(...).slice(limit)` at
  `llm-wiki.ts:449-453`.
- The only frontmatter read in the search path is `title`, fetched after
  ranking to label results (`llm-wiki.ts:456-462`).

### 3. `wiki_locate`

Source: `api/src/agents/tools/wiki-locate.tool.ts`. Domain-level only; it never
touches pages.

- With no context it lists `id`, `domain`, `tags` of each wiki (`:31`) plus
  routing notes (`:28`).
- With context it calls `registry.resolve` (`:37`), which scores wikis by
  id (+10), domain words (+2), wiki-level tags (+3) and routing-note triggers
  (+8) (`lib/llm-wiki/src/internal/routing.ts:41-67`).
- Page frontmatter is irrelevant here. The "tags" shown are the wiki entry's
  tags from `registry.json` (`types.ts:116-123`), not page tags.
- Relevance to the question: none directly. An episodic marker at page level
  cannot influence wiki routing.

### 4. `wiki_orient` and the orientation block

Source: `api/src/agents/tools/wiki-orient.tool.ts` (`:31` calls
`wiki.orient()`, `:36` formats), shared formatter
`api/src/agents/wiki-orientation-format.ts`.

`LlmWiki.orient` returns `{ schema, index, recentLog }` (`llm-wiki.ts:190-197`,
`types.ts:109-113`). It never reads individual pages, so no page frontmatter is
available to it at all.

`formatWikiOrientation` (`wiki-orientation-format.ts:33-50`) emits three
sections:

- Schema: the raw `SCHEMA.md` text, untruncated. This is the only place the
  tag taxonomy appears, via `## Tag Taxonomy` (parsed at
  `internal/frontmatter.ts:56-77` for lint, shown raw to the model).
- Index: the raw `index.md`, truncated by whole lines at 4000 characters
  (`MAX_INDEX_CHARS`, `:9`; `truncateIndex`, `:14-31`), with a trailing
  "N more entries omitted" notice. For a large wiki the model sees only the
  first part of the index.
- Recent log: last 30 entries (`RECENT_LOG_COUNT`, `llm-wiki.ts:67`) rendered
  as `- [date] action | subject` (`:36`). `LogEntry` also carries a `files`
  list on disk but the parser keeps only heading fields
  (`internal/nav.ts:294-316`), so file paths are dropped.

What the index carries per page (`internal/nav.ts:249`):
`- [[stem|Title]] — summary`, filed under a heading chosen by type
(`nav.ts:226-234`). So per page the model sees: stem (which includes the
section dir), title, a free-text one-line summary, and the section heading
(a coarse type, with `summary`, `index` and `log` collapsed into "Concepts").
It does not see `created`, `updated`, `tags`, `confidence`, `sources`.

Two facts that matter for a marker:

- `upsertIndexEntry` is skip-if-present (`nav.ts:250`): once a page is listed,
  later updates never rewrite its bullet or summary. The index therefore cannot
  reflect a field that changes after first write.
- The only date in the index is the single page-level `> Last updated: ... |
Total pages: N` meta line (`nav.ts:271-279`), which is wiki-wide, not
  per page.

The orientation middleware
(`api/src/agents/wiki-orientation-context.middleware.ts:36-45`) calls the same
`orient()` and `formatWikiOrientation` and appends the block to the system
message on every model call when the thread has an `activeWikiId`. It is wired
into the chat, workspace chat and ingestion agents (`chat-agent.ts:738, 922,
1131`). Output is byte-identical to the `wiki_orient` tool by design
(`wiki-orientation-format.ts:3-7` comment), so one change covers both.

### 5. Reference-expansion middleware

Source: `api/src/agents/wiki-reference-expansion.middleware.ts`.

- Resolves each user-staged reference with `wiki.readPage` (`:77`), then
  builds the same header as `wiki_read_page`: title, `Type`, `Tags`, body
  (`:82-83`). It is a duplicated string literal, not a shared function.
- Citation line carries only `wikiId` and `path` (`:54`).
- Large pages are stored behind a tool stub; the model-visible summary is the
  first 300 characters of the full string (`:92`), which is the header plus
  the start of the body, so any field added to the header would also appear in
  that summary.
- DROPPED: same set as `wiki_read_page`. Note the staging message tells the
  model the content is "current content, already up to date" (`:54`), which
  actively discourages a re-read that might reveal more.

### 6. Library read helpers not used by these tools

- `listPages` returns full `WikiFile`s (`llm-wiki.ts:466-469`) and
  `buildGraph` carries `type`, `tags`, `confidence`, `contested` per node
  (`types.ts:175-183`, `llm-wiki.ts:529-532`). Neither is called by the four
  tools above, so these fields exist in a richer surface that the model does
  not use. (Whether the graph is exposed elsewhere was not audited; it is not
  in the files named in the issue.)
- `lint` is the only consumer that uses `updated`, `confidence` and
  `contested` for judgement: `checkStale` flags pages not updated in over 90
  days (`internal/lint/checks.ts:61, 259-274`), `checkQuality` flags
  `confidence: low` and `contested: true` (`:276-296`), and
  `checkFrontmatter` only enforces the required six (`:170-184`). Lint output
  reaches the model only through `wiki_lint`, a separate maintenance tool, not
  on recall.

## Summary matrix

| Field                          | `wiki_read_page` | `reference expansion` | `wiki_search`              | `wiki_orient` / orientation   | Ranking effect                |
| ------------------------------ | ---------------- | --------------------- | -------------------------- | ----------------------------- | ----------------------------- |
| `title`                        | shown            | shown                 | shown                      | shown (index)                 | none (not in BM25/embed text) |
| `type`                         | shown            | shown                 | dropped (path prefix only) | coarse, via index section     | none                          |
| section dir                    | n/a (input)      | in citation           | in `path`                  | in index stem                 | none                          |
| `tags`                         | shown            | shown                 | dropped                    | dropped (taxonomy only)       | none                          |
| `created`                      | dropped          | dropped               | dropped                    | dropped                       | none                          |
| `updated`                      | dropped          | dropped               | dropped                    | dropped (wiki-wide date only) | none                          |
| `confidence`                   | dropped          | dropped               | dropped                    | dropped                       | none                          |
| `contested` / `contradictions` | dropped          | dropped               | dropped                    | dropped                       | none                          |
| `sources`                      | dropped          | dropped               | dropped                    | dropped                       | none                          |
| unknown keys                   | dropped          | dropped               | dropped                    | dropped                       | none                          |

## Ranking and filtering hooks that exist

- `semanticSearch` options: `limit` and `mode` only (`types.ts:210-220`). No
  filter by type, tag, date or confidence.
- `wiki_search` tool args: `query`, `wikiId`, `limit` (`wiki-search.tool.ts:7-22`). No filter args.
- RRF fusion (`llm-wiki.ts:442`) is the single natural place to add a
  boost or demotion; it currently sees only rank maps, not page metadata.
- Routing scorer (`routing.ts:41-67`) works at wiki level.
- Lint is the only metadata-aware read of the corpus, and it is advisory.

## Write-side behaviour that affects the answer

- `commitPage` rebuilds frontmatter from an explicit allowlist of fields
  (`llm-wiki.ts:680-690`) carrying over only `created` and `sources` from the
  prior page (`:681-684`). Despite the type comment that extra keys "are
  preserved on round-trip" (`types.ts:34`), an unknown key on an existing page
  is lost the next time that page is committed through `commitPage`
  (`pruneUndefined`, `llm-wiki.ts:1093`). `addCrossLink` does preserve them
  because it spreads the existing data (`llm-wiki.ts:754`). Update flows go
  through `commitPage`, so a new field must be added to this allowlist or it
  will silently vanish on edit.
- `PageType` is a closed union (`types.ts:17`) and the create tool restricts
  the enum further to five values (`wiki-create-page.tool.ts:30`). The
  directory is derived from type (`internal/paths.ts:17-25`), so a new
  "episodic" page type would also need a new subdir in `WIKI_SUBDIRS`
  (`paths.ts:6`) or it will not be listed, searched or embedded
  (`listContentPaths`, `llm-wiki.ts:870-885`).
- The create and update tools expose `confidence` and `contested` as explicit
  zod params (`wiki-create-page.tool.ts:37-41`, `wiki-update-page.tool.ts:59`),
  and `updateWikiPage` reuses prior values when omitted
  (`api/src/services/wiki-write.ts:168-170`). That is the existing template for
  an optional validity field on the write path.
- Existing precedent: `confidence` and `contested` are already
  validity-like fields that are written, linted, and graphed, yet never read
  to the model. That is direct evidence the read side, not the write side, is
  the gap.

## Where an episodic marker or validity field would need to be added

For a field to reach the model on recall, changes are needed at each layer it
should influence. Ordered from cheapest to most invasive:

1. Type and persistence (required for any option).
   - Add the field to `PageFrontmatter` (`types.ts:20-36`) and `PageInput`
     (`types.ts:54-71`).
   - Add it to the `commitPage` allowlist (`llm-wiki.ts:680-690`) so it
     survives updates.
   - Expose it on `wiki-create-page.tool.ts` (near `:37-41`),
     `wiki-update-page.tool.ts` (near `:59`) and `services/wiki-write.ts`
     (near `:168-170`), following the `confidence` pattern.
2. Read-by-page (cheapest visibility win).
   - Extend the header string in `wiki-read-page.tool.ts:42` and
     `wiki-reference-expansion.middleware.ts:83`. These are two copies of the
     same literal; extract one shared formatter first (consistent with the
     "composition" principle in `AGENTS.md`) so the field is added once. At
     the same time `updated`, `created` and `confidence` could be added, since
     they are already available on `page.frontmatter`.
3. Read-by-search (needed for the model to judge candidates before reading).
   - Widen `RankedResult` (`types.ts:203-207`) and the result mapping at
     `llm-wiki.ts:456-462`, then the row type and output in
     `wiki-search.tool.ts:45, 71`. The frontmatter is already parsed there
     (`fm.parse(raw)` at `llm-wiki.ts:458`), so the cost is small.
4. Read-by-orientation (needed for ambient awareness of what is episodic or
   stale).
   - The index bullet is the only per-page surface in orientation
     (`nav.ts:249`). Either encode the marker into the bullet text, which
     requires making `upsertIndexEntry` rewrite on change (it is skip-if-present
     today, `nav.ts:250`), or change `orient()` to also read page frontmatter
     and have `formatWikiOrientation` render a per-page line. The second is
     costlier (reads every page) and still subject to the 4000-character
     index cap (`wiki-orientation-format.ts:9, 14-31`), under which late
     entries are omitted entirely.
5. Ranking and filtering (needed if the marker should change what is
   recalled, not just how it is labelled).
   - The retrieval text is body-only (`internal/sha.ts:10-27`), so a marker
     in frontmatter is invisible to BM25 and embeddings. Options: (a) apply a
     post-RRF boost, demotion or filter using frontmatter in `semanticSearch`
     (`llm-wiki.ts` `rrfScore` / the slice at `llm-wiki.ts:449-453`), with a new
     field on `SemanticSearchOptions` (`types.ts:210-220`) and a matching arg
     on `wiki_search`; or (b) put the marker in the body so the text indexes
     pick it up, at the cost of coupling content to metadata and of the
     embedding index being invalidated whenever it changes
     (`embedding-index.ts:38-41`).
6. Staleness semantics.
   - `updated` is set to "today" on every `commitPage` and `addCrossLink`
     (`llm-wiki.ts:683, 754`), so cross-link maintenance refreshes it without
     the content changing. It is therefore a weak signal of "when was this
     last true". A dedicated validity field (for example an as-of or
     last-verified date) would avoid that conflation; lint's 90-day stale
     check (`checks.ts:61`) already relies on the weaker signal.

## Findings worth carrying back to the map (#459)

- The model currently has no way to see page age or confidence anywhere on the
  recall path. Surfacing existing fields is a prerequisite for evaluating a
  new one.
- Because `commitPage` drops unknown keys, any prototype that hand-edits
  frontmatter will lose the field after the first agent update.
- Search cannot be steered by frontmatter today; any episodic-versus-semantic
  weighting needs a new hook in `semanticSearch`.
- The orientation index is the weakest surface (skip-if-present entries, 4000
  character cap, no per-page dates), so a marker is more reliably delivered
  through `wiki_search` results and `wiki_read_page` headers than through
  orientation.

## Caveats

- Not audited: `wiki_lint`, `wiki_create_domain` output text, UI surfaces, and
  system-prompt wording that may tell the model how to treat pages
  (`api/src/agents/system-prompt.ts`).
- No eval run was performed; nothing here claims how the model behaves, only
  what text the code places in front of it.
