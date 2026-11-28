# Research: How Agent-Memory Systems Model Episodic Validity and Staleness

Issue: [#461](https://github.com/tkottke90/amazing-hashbrown/issues/461) (child of map
[#459](https://github.com/tkottke90/amazing-hashbrown/issues/459), "Episodic memory in the LLM Wiki").

## 1. The question

For LangMem, Letta (MemGPT), Graphiti/Zep and the CoALA paper: what is an episode anchored to
(time, subject version, supersession), how is staleness or invalidation detected, and what
happens to a stale memory (flag, downrank, archive, delete)? Context: this repo's AfterAgent
pipeline files agent experience as ordinary entity/concept wiki pages with no validity tracking.

Method: primary sources only (official docs, papers, source repos). Where a source is silent,
this document says so rather than inferring. Source pages were read through a fetch tool that
summarizes pages, so quoted fragments are as reported by that tool; file/line-level claims about
code should be re-checked against the linked source before being relied on for implementation.

## 2. Findings per system

### 2.1 LangMem

Sources:
[conceptual guide](https://langchain-ai.github.io/langmem/concepts/conceptual_guide/),
[episodic extraction guide](https://langchain-ai.github.io/langmem/guides/extract_episodic_memories/),
[extraction source](https://github.com/langchain-ai/langmem/blob/main/src/langmem/knowledge/extraction.py).

- **What an episode is.** A Pydantic schema with four free-text fields: `observation`,
  `thoughts`, `action`, `result`. The docs say episodic memory "preserves successful
  interactions as learning examples that guide future behavior." An episode is a self-contained
  "how to handle a specific situation" record.
- **Anchoring.** None designed in. The guides do not discuss timestamps for episodes, subject
  version, or supersession. The only time-related concept is that a memory's "strength" is "a
  function of how recently/frequently it was used" (conceptual guide). Store items carry
  `created_at`/`updated_at`, but these come from the underlying `BaseStore`; the manager code
  only reads them and does not set them, and the docs never describe them as validity data.
- **Detecting staleness.** Delegated to the extraction LLM. The memory-manager prompt says
  things like "If an existing memory is incorrect or outdated, update it based on the new
  information" and "Remove incorrect or redundant memories while maintaining internal
  consistency." There is no code-level staleness logic: search results are ranked by score only
  (no recency), and the `ttl` store option exists but the manager never sets it.
- **What happens to stale memories.** Update in place (overwrites the same key) or hard delete.
  Deletion is gated by `enable_deletes` (docstring: for memories "outdated or contradicted by
  new information"). The signature/docstring/default for `create_memory_store_manager` are
  inconsistent in source, so the effective default depends on the constructor. The docstring
  claims a "versioned history of all changes", but the code does no version tracking.
- **Episode-specific behavior.** The episodic guide shows only `enable_inserts=True` and says
  nothing about updating or removing episodes.

### 2.2 Letta / MemGPT

Sources:
[MemGPT paper](https://arxiv.org/abs/2310.08560),
[archival memory guide](https://docs.letta.com/guides/agents/archival-memory),
[context hierarchy](https://docs.letta.com/guides/agents/context-hierarchy),
[MemFS](https://docs.letta.com/concepts/memfs).

- **What an episode is.** Letta has no episode type. The closest analogues are (a) messages in
  recall storage ("The queue manager writes both the incoming message and the generated LLM
  output to recall storage", paper section 2.2) and (b) archival passages: text objects
  inserted with `archival_memory_insert(content, tags)` into a semantically searchable store.
  Archival passages are capped at 300 tokens (context-hierarchy page).
- **Anchoring.** Archival memory exposes content and free-form tags. The docs do not document
  timestamps, date filters, subject version or supersession for archival passages, and the
  fetched MemGPT text does not describe message timestamps either. Anchoring is whatever the
  agent chooses to write into the text or tags.
- **Detecting staleness.** No detection mechanism is documented. Memory management is
  "entirely self-directed" by the agent (paper section 2.3), prompted by token-pressure warnings
  rather than by validity. The archival docs say only that information needing "frequent
  modification" belongs in memory blocks, not archival.
- **What happens to stale memories.** Three distinct paths:
  - Eviction from the FIFO context queue is not deletion: evicted messages are "stored
    indefinitely in recall storage," and a recursive summary replaces them in context.
  - Memory blocks (in-context) are edited in place by the agent with `memory_replace`,
    `memory_insert`, `memory_rethink`.
  - Archival: "Agents cannot easily modify or delete archival memories"; update/delete is
    available to developers via the SDK. Net effect: archival memory tends to accumulate, and
    stale passages remain retrievable.
- **Newer direction (MemFS).** Letta's newer memory system stores each memory as a Markdown file
  with YAML frontmatter (`name`, `description`), commits every edit to git, and uses background
  "dreaming" / "memory doctor" subagents to reorganize. The page gives git history as the
  versioning and conflict-resolution mechanism but does not describe pruning or staleness
  detection.

### 2.3 Graphiti / Zep

Sources:
[Zep paper](https://arxiv.org/abs/2501.13956) (HTML: https://arxiv.org/html/2501.13956),
[Graphiti edges.py](https://github.com/getzep/graphiti/blob/main/graphiti_core/edges.py),
[nodes.py](https://github.com/getzep/graphiti/blob/main/graphiti_core/nodes.py),
[edge_operations.py](https://github.com/getzep/graphiti/blob/main/graphiti_core/utils/maintenance/edge_operations.py),
[adding episodes](https://help.getzep.com/graphiti/core-concepts/adding-episodes).

This is the only surveyed system with an explicit validity model.

- **What an episode is.** "A single data ingestion event," stored as a node (types `text`,
  `message`, `json`) that is linked via `MENTIONS` edges to the entities extracted from it.
  `EpisodicNode` carries `source`, `source_description`, `content` (raw), `valid_at` ("datetime
  of when the original document was created") and `entity_edges`. Episodes are raw provenance;
  the durable knowledge lives in entity nodes and fact edges derived from them.
- **Anchoring: bi-temporal.** The paper (section 2.1, 2.2.3) uses two timelines: T (when events
  happened in the world) and T' (when Zep ingested/changed the data). Each fact edge carries
  four timestamps, stored "on edges alongside other fact information": `valid_at` / `invalid_at`
  (period the fact was true) and `created_at` / `expired_at` (transaction time). `EntityEdge`
  code comments: `valid_at` "when the fact became true", `invalid_at` "when the fact stopped
  being true; soft deadlines are not invalid_at", `expired_at` "when Graphiti marked the edge as
  invalidated (transaction time)", plus `episodes` (list of episode ids that reference the edge)
  and `reference_time` ("reference timestamp from the episode that produced this edge"). Every
  episode has a reference timestamp, used to resolve relative dates ("next Thursday") per the
  temporal-extraction prompt (paper appendix 6.1.5): use it as "the current time", compute
  actual datetimes for relative mentions, do not infer dates from related events, leave null if
  no temporal information. Subject version is not a first-class concept; the closest thing is
  the `episodes` provenance list on each edge.
- **Supersession.** Explicit, via time intervals: the new fact's `valid_at` closes the old
  fact's `invalid_at`. Paper: "Tinvalid is set to the Tvalid of the invalidating edge" and
  "Graphiti consistently prioritizes new information when determining edge invalidation."
- **Detecting staleness.** Two stages (paper 2.2.3; `edge_operations.py`):
  1. An LLM compares each new edge against semantically related existing edges and flags
     "temporally overlapping contradictions."
  2. Deterministic date logic then applies it: skip pairs whose validity windows do not overlap;
     if the existing edge started before the new one, set `existing.invalid_at =
new.valid_at` and `existing.expired_at = now` (kept if already set); if a new edge arrives
     already ended, set its `expired_at`; if a later-starting candidate exists, end the new edge
     at that candidate's `valid_at`. An existing edge with no `valid_at` is not invalidated
     (it fails the comparison).
- **What happens to stale memories.** Retained, not deleted. In the code reviewed, only
  `invalid_at` and `expired_at` change (embeddings are recomputed for the invalidated edges).
  The paper describes "maintaining both current relationship states and historical records of
  relationship evolution", though it does not state in so many words that invalidated edges are
  kept. Retrieval can therefore query "as of" a time, and the docs state episodes "enable
  querying for information at a point in time and understanding the provenance of nodes and
  their edge relationships." The bulk-ingestion docs only note that invalidated edges are
  resolved and dates extracted before saving.

### 2.4 CoALA

Source: [Cognitive Architectures for Language Agents](https://arxiv.org/abs/2309.02427)
(HTML: https://arxiv.org/html/2309.02427). The fetch of the HTML was truncated after about
100k of 151k characters, so the final part of the paper (late discussion/appendix) was not read.

- **What an episode is.** Section 4.1: episodic memory "stores experience from earlier decision
  cycles" (examples: training input-output pairs, history event flows, game trajectories).
  Episodes are retrieved into working memory during planning, and the agent "can also write new
  experiences from working to episodic memory as a form of learning" (cross-referenced to 4.5).
- **Anchoring.** The paper does not discuss timestamps, subject version, or supersession.
  Recency appears only as a retrieval ranking signal (section 4.3: the cited Generative Agents
  scoring combines recency, importance and relevance), not as validity.
- **Detecting staleness.** Not addressed.
- **What happens to stale memories.** Section 4.5: "while our discussion has mostly focused on
  adding to memory, modifying and deleting (a case of 'unlearning') are understudied in recent
  language agents." Section 6 lists "deleting unneeded memory items for 'unlearning'" as a
  future direction and warns procedural deletion/modification "could cause internal harm";
  section 4.1 calls procedural writes riskier than episodic/semantic ones. CoALA frames
  staleness and deletion as an open problem, and also notes (4.5) that Reflexion distills failed
  episodes into semantic knowledge, a promotion path rather than invalidation.

## 3. Comparison

|              | Episode anchored to                                                                                                                               | Supersession                                  | Staleness detection                                                           | Fate of stale memory                                                                                |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- | ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| LangMem      | Free-text schema (observation/thoughts/action/result); store `created_at`/`updated_at` incidental                                                 | None modeled                                  | LLM judgment in the extraction prompt; no code logic; ranking ignores recency | Overwrite in place or hard delete (`enable_deletes`)                                                |
| Letta/MemGPT | Messages in recall storage; archival passages with content + tags                                                                                 | None modeled                                  | None; agent self-directed, token-pressure warnings                            | Evicted to recall + summarized; blocks edited in place; archival rarely cleaned. MemFS: git history |
| Graphiti/Zep | Episode node with `valid_at` + reference time; facts with bi-temporal `valid_at`/`invalid_at`/`created_at`/`expired_at` and `episodes` provenance | Explicit, interval-based, new fact closes old | LLM contradiction check on candidate edges + deterministic interval logic     | Kept with `invalid_at`/`expired_at` set; queryable historically                                     |
| CoALA        | "Experience from earlier decision cycles"                                                                                                         | Not discussed                                 | Not discussed                                                                 | Deletion/modification called understudied; open problem                                             |

Take-aways: only Graphiti treats validity as data; the others either overwrite/delete (LangMem),
accumulate (Letta archival), or leave the problem open (CoALA). Nobody anchors an episode to a
version of the subject it describes; Graphiti's nearest equivalent is the dated reference time
plus the `episodes` list linking a fact back to its source episode. Staleness detection in every
system that has it is LLM-assisted, with deterministic date arithmetic only in Graphiti.

## 4. What transfers to a markdown wiki with YAML frontmatter

Directly applicable (these are design implications drawn from the sources, not claims made by them):

1. **Separate raw episode from derived knowledge** (Graphiti). Keep the episode page as
   immutable provenance (what happened, when, source) and have the entity/concept pages cite
   it, rather than filing the experience as an ordinary concept page. Frontmatter equivalent of
   the `episodes` list: a `derived_from:`/`episodes:` list on the page, and an index back-link.
2. **Two timestamps are cheap and sufficient.** Graphiti's four fields map to frontmatter
   `valid_at`, `invalid_at` (world time) and `recorded_at`, `superseded_at` (wiki/transaction
   time). Record the episode's reference time at write so relative dates ("yesterday") are
   resolved once, at ingestion.
3. **Supersede, don't delete.** Set `invalid_at` on the old page/claim to the new one's
   `valid_at` and add a pointer (`superseded_by:`), keeping history. This also fits the git-tracked
   markdown model Letta's MemFS uses for versioning. Retrieval/search should default to
   currently valid pages and allow "as of" queries.
4. **Detection can follow Graphiti's two-stage split.** An LLM judges semantic contradiction
   between a new episode and the nearest existing pages (candidate retrieval via the existing
   wiki search); plain code applies the interval changes. This avoids LangMem's weakness of
   relying purely on prompt instructions.
5. **Optional subject anchor.** None of the systems provide a subject-version field. If episodes
   describe a thing that changes (a repo, a tool, a config), an `about:` plus `subject_ref:`
   (commit, version, or content hash) in frontmatter is something this wiki would add on its
   own; it is not prior art here.

Not applicable or cautionary:

- LangMem-style silent hard deletes by an LLM lose history and are hard to audit; CoALA flags
  deletion as risky.
- Letta archival-style append-only stores without validity metadata let stale entries stay
  retrievable indefinitely.
- Graphiti's edge-level granularity (single facts) is finer than a wiki page; a page-level or
  claim-level design is a decision for the map, not given by the sources.

## 5. Gaps and caveats

- LangMem docs do not describe timestamps or removal for episodes specifically; conclusions
  about deletes come from the extraction source file.
- Letta pages read did not document timestamps, date search, or staleness; Letta also has a
  separate "Memory & dreaming" doc that was not read.
- The Zep paper's explicit statement that invalidated edges are retained was not found
  verbatim; retention is inferred from the paper's wording and the code (no deletion in
  `edge_operations.py`).
- The CoALA tail (about a third of the HTML text) was not read.
