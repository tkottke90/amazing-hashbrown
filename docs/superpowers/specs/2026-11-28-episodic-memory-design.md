# Episodic Memory in the LLM Wiki — Design

**Date:** 2026-11-28
**Status:** Approved; corrections from implementation planning applied (§ 13)
**Tracking:** [#469](https://github.com/tkottke90/amazing-hashbrown/issues/469) (parent), [#470](https://github.com/tkottke90/amazing-hashbrown/issues/470) (Stage 1), [#471](https://github.com/tkottke90/amazing-hashbrown/issues/471) (Stage 2)
**Map:** [tkottke90/amazing-hashbrown#459](https://github.com/tkottke90/amazing-hashbrown/issues/459) (decision tickets #460–#467)
**Related:** ADR-0014, ADR-0015, ADR-0063, [ADR-0079](../../adr/0079-episodes-and-runbooks-are-page-types-in-the-same-wiki-domain.md), `GLOSSARY.md` § Wiki Memory Kinds. Follow-up: [#468](https://github.com/tkottke90/amazing-hashbrown/issues/468)

---

## 1. Problem

AfterAgent has no concept of episodic memory. Its extract step types a page as `entity | concept | comparison | query | summary`, and `PageType` in `lib/llm-wiki` has the same set. A coding session's experience (what the agent tried, hit and verified) is therefore filed as entity and concept pages beside documentation. Later the agent recalls those pages as standing fact or operating procedure, because nothing in the page, the tool output or the system prompt says "this happened, then".

A real example: one AfterAgent write produced a single `entities/` page mixing live project status, a mirror of a workflow export, tool quirks, verification results, task history, scratch file paths and a to-do list. That page was correct on the day it was written and wrong as soon as the work moved on. The sources of the failure:

- **No kind for experience.** There is nowhere correct to put it.
- **One page per turn.** The pipeline emits a single page, so mixed content lands in one.
- **Merge rewrites episodes into facts.** `buildMergePrompt` folds new content into an existing page and drops the time reference.
- **Project State is written at all.** Mutable status belongs in a tracker or the repo, not the wiki.
- **Staleness is age-only.** The lint `stale` check compares `updated` to a 90-day constant; it knows nothing about the subject changing.
- **The read side has no vocabulary for experience.** `MEMORY_SECTION` tells the agent the wiki holds "preferences, facts, or history" and to report what it finds as the user's own documented notes. Only `type` and `tags` reach the model, and only from a full page read.

## 2. Goals and non-goals

**Goals**

- Give experience its own page kind, stored and recalled differently from knowledge.
- Make every remembered item answerable to "is this still valid?", with signals that need no model judgement where possible.
- Stop the pipeline writing Project State, and stop it writing mixed-kind pages.
- Make the agent see a page's kind and date every time it reads one.

**Non-goals** (see § 11 for the full list)

- Migrating or reclassifying content already in existing wikis.
- Promoting an episode into a runbook.
- Any implementation. This document is the design; implementation is tracked separately (§ 9).

## 3. Vocabulary

Defined in `GLOSSARY.md` § Wiki Memory Kinds. In short:

| Term                 | Meaning                                                                                                                                                                 |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Episode**          | An as-of record of something the agent observed, did or verified in a session. Never false, only less relevant over time.                                               |
| **Fact**             | A claim read as currently true until contradicted. Can go stale, however stable or volatile its subject.                                                                |
| **Runbook**          | A stored, reusable how-to. Created deliberately; never straight from a single episode.                                                                                  |
| **Lesson**           | A conclusion drawn from an episode. Stays inside it as unconfirmed.                                                                                                     |
| **Project State**    | Mutable status, checklists, remaining work, counters. Never stored in the wiki.                                                                                         |
| **System of Record** | Whatever a workspace designates as owner of a piece of content. Defined per workspace; never hard-coded by the harness.                                                 |
| **Git Anchor**       | A page's record of the repository, commit and file paths it was written against. Commit stamped by code; paths named by the agent and kept only if git recognizes them. |
| **Subject Drift**    | The paths in a page's Git Anchor have changed since its commit. Evidence, never proof.                                                                                  |
| **Supersession**     | A newer page recording that it follows or replaces an older one. The older page is never edited.                                                                        |

The classification test is applied **per claim, not per turn**. An episode cannot be restated as a present-tense claim without losing the event; a fact can. Staleness is orthogonal to the split: facts about fast-moving subjects go stale too.

## 4. Page kinds and layout

Decided by ADR-0079: Episode and Runbook are page types in the **same wiki domain** as entities and concepts, not a separate domain. A workspace in Locked Scope may write to exactly one domain, its Bound Wiki, so a separate domain would be unwritable from it.

### 4.1 Types, directories and kinds

| Page type    | Directory      | Kind      |
| ------------ | -------------- | --------- |
| `entity`     | `entities/`    | `fact`    |
| `concept`    | `concepts/`    | `fact`    |
| `comparison` | `comparisons/` | `fact`    |
| `query`      | `queries/`     | `fact`    |
| `summary`    | `concepts/`    | `fact`    |
| `episode`    | `episodes/`    | `episode` |
| `runbook`    | `runbooks/`    | `runbook` |

The kind is derived from the type by one constant in `lib/llm-wiki`; it is not stored in frontmatter. `query` maps to `fact` because its answer is a claim meant to be read as currently true. That mapping is only the default for existing pages; new writes are classified per claim.

The UI may label the `episodes/` section "Field Notes". The label map (`PAGE_TYPE_LABELS`) is independent of the type and directory, which stay `episode` and `episodes/`.

### 4.2 Episode pages

- **One page per episode**: a coherent event or outcome with its own as-of date. Immutable once written.
- **Filename leads with the as-of date**: `episodes/2026-11-28-<slug>.md`. `wiki_search` already returns `path`, so the date and kind reach the model on every search hit with no new read-side code. Only the path builder for this one type changes.
- **Never merged.** The existing duplicate and merge path (`ingestPrep.existingPages[0]`) is bypassed for episodes. Facts and runbooks still merge as today.
- A newer episode records the older page(s) it follows or supersedes (§ 5). The older page is never edited.

### 4.3 `index.md`

- **Runbooks** are listed individually, like facts.
- **Episodes** get one pointer line: the total count plus the three most recent date-prefixed titles. Orientation shows `index.md` truncated at 4000 characters (`wiki-orientation-format.ts`); listing every small episode would push facts out of the window.
- The lint `index` and `orphans` checks exempt episodes: the index carries a pointer line, not a bullet each, and nothing is expected to link to an immutable record. (The `orphans` exemption was not in the first draft; without it every episode would be flagged.)

### 4.4 Scaffolding and existing wikis

- New domains scaffold `episodes/` and `runbooks/` alongside the existing directories (`WIKI_SUBDIRS`).
- Existing domains gain them lazily on first write. All domains accept both kinds; there is no per-domain opt-out.
- No special case for the built-in `self` domain. Episodes follow Write Scope like any page; a Locked Scope workspace writes them to its Bound Wiki.

### 4.5 Task Files

Task Files stay separate and are not a home for episodes. A Task File is the per-Task working record (overwritten outcome, handoff, per-run notes, workspace-local, not wiki-searchable). An Episode is durable cross-session recall. An episode's provenance may name the Task or run it came from. A Task File is a read-only _input_ for the pipeline at the moment a run settles (§ 7.4); no stored data is derived from it.

## 5. Frontmatter and the write path

Three new optional frontmatter fields. **Code stamps the dates, the commit and the links; the model never writes a SHA or a date.** The model only _proposes_ file paths and older pages, and code keeps only what it can validate. Local models are unreliable at exact SHAs and dates, and a wrong Git Anchor is worse than none.

| Field        | Type                                                       | Meaning                                                                                                                                                                                                                                                                                                                 |
| ------------ | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `as_of`      | ISO date                                                   | When the recorded event happened: turn end or run settle, not the time the page is written. Distinct from `created`, the write time.                                                                                                                                                                                    |
| `git`        | object `{ repo: { location, remoteUrl? }, commit, paths }` | The Git Anchor. `repo` and `commit` are stamped by code: `repo.location` is the local path git runs in and `repo.remoteUrl` is the workspace's remote when it has one; `commit` is the HEAD commit when the page is written. `paths` (default `[]`) are repository files the page is about, named by the writing agent. |
| `supersedes` | `string[]`                                                 | Wiki-relative paths of older pages this page follows or replaces. Mirrors the existing typed `contradictions` list. Valid on any page kind.                                                                                                                                                                             |

- **Git Anchor.** When the writing thread's workspace is git-backed, code stamps `repo` and `commit`. **The extract prompt for every kind (episode, fact and runbook) asks for the repository files the claim is about.** Code keeps only paths git recognizes (tracked files plus untracked files that are not ignored, i.e. `git ls-files --cached --others --exclude-standard`, at stamping time) and silently ignores the rest. A weak model that names none, or wrong ones, yields `paths: []`: the page then gets a commit-only annotation and is never flagged, so the system degrades to quieter, never to wrong. `git` is a plain object, not a generic metadata bag; a second kind of anchor, if one is ever needed, would be a sibling field.
- **Untracked files.** A file that was untracked when stamped and is committed later shows as changed since `git.commit`, so its page is flagged once. That is conservative and accepted.
- **On update.** `wiki_update_page` in `replace` mode (the default; a full rewrite) re-stamps `git` to the current HEAD, because the agent reconsidered the page against the current subject. `append` mode leaves the existing `git` untouched, so a one-line append cannot erase a legitimate flag. An episode is immutable, so its `git` is stamped once.
- **Supersession is recorded on the newer page only.** "Superseded by" is computed from inbound `supersedes`; the older page is never edited. Plain body wikilinks stay plain, so "see also" is never mistaken for supersession.
- **`repo.location` is required.** The read-time drift check runs `git diff` locally, so a remote URL alone cannot be checked. The cost is a machine-local path in page frontmatter, which wiki exports and uploads could carry.
- **The library's `commitPage` (`lib/llm-wiki/src/llm-wiki.ts`) rebuilds frontmatter from a fixed field list and drops unknown keys on the next edit.** The three fields must be added to that list and to `PageInput`. `wiki-write.ts` only threads values into it, so it also needs the new params and the carry-forward on update.
- A workspace that is not git-backed has no repository to check against, so its pages have no `git` field (equivalent to empty paths). Only supersession, contradiction and age apply to them.

## 6. Validity

### 6.1 Signals

| Signal            | Applies to                         | Evidence                                                                                        |
| ----------------- | ---------------------------------- | ----------------------------------------------------------------------------------------------- |
| **Supersession**  | any page                           | A newer page's `supersedes` names it. Flagged whatever its age.                                 |
| **Subject drift** | pages with `git.paths`             | Those paths changed between `git.commit` and HEAD. Flags.                                       |
| **Commits since** | pages with a `git` and `paths: []` | Count of commits since `git.commit`. Annotation only; never flags on its own.                   |
| **Age**           | facts and runbooks only            | The existing 90-day constant. Used only when a page has neither supersession nor a `git` field. |
| **Contradiction** | any page                           | The existing `contradictions` field. Unchanged.                                                 |

Episodes are exempt from age-only flags: an old episode with no Git Anchor and no successor is just history.

### 6.2 When it is computed

- **Subject drift at read time**, for pages with a Git Anchor, using the existing `workspace-git.ts` helpers (`getHeadCommit`, `getChangedFiles`, `getCommitsBetween`). The Git Anchor carries its own repository identity, so a page read from a thread with no originating workspace can still be checked.
- **Supersession and age cleanup lists in lint**, which only runs when invoked.
- If the repository is unreachable, the page is annotated "unverified", never treated as fresh.

### 6.3 Responses

**Nothing is ever deleted or archived automatically.** Signals only annotate and flag: the agent is told on read, and lint surfaces a cleanup list. Archive or delete happens only by explicit tool call or human action.

- A flagged **fact** reads "may now be false".
- A flagged **episode** reads "still true as history, may no longer be relevant".

### 6.4 Limit

A Git Anchor covers repo-resident subjects only. Anything else (a service, a preference, an external system) has only supersession, contradiction and age. No second kind of anchor is designed here.

## 7. AfterAgent pipeline

### 7.1 Triggers

- **Chat and workspace chat**: unchanged. The pipeline runs after each completed turn, now classifying per kind. The rolling summarize step stays.
- **Task threads**: the pipeline runs on a **run-settled event**, replacing the per-agent-completion middleware on task agents. The middleware is removed from the task agent factory, as ADR-0063 did for sub-agents, so "AfterAgent on tasks" is a property of what the factory builds, not a flag. Task-run invocations skip the summarize step (one input, no prior turns). They run on the run's own model: the task's pinned provider and model (falling back to the default if no longer configured), else the default. Sub-agent tasks never run AfterAgent, so no role logic is involved; the existing resolution in `task-execution.ts` is extracted into a shared helper used by both the executor and the pipeline subscriber.
- **Sub-agent tasks**: unchanged (never trigger AfterAgent).

A task being "Completed or Canceled" was considered and rejected as the trigger: recurring tasks never complete, and `failed` is where the richest episodes are. A run settling covers both.

### 7.2 The run-settled event

The store emits one event whenever a queue row moves into `done`, `failed` or `cancelled`, **by any path**. It carries the outcome, the cause and any failure reason, and is keyed by run id so a duplicate cannot write twice. All transition functions must route through **one** private store method that emits it, so no future path can skip it. Two consequences: `detachQueueEntry` takes a required **cause** (take-over, detach of a paused run, and so on), because the store cannot infer why a row was detached; and the crash-recovery give-up runs in the store's constructor, before any listener can subscribe, so its events are buffered and delivered to the first subscriber.

Audit of the paths that end a run (every writer of `task_queue.status`):

| Path                                                                                                   | Goes through `completeQueueEntry`?                     |
| ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------ |
| Executor settle: done, failed, cancelled, handed_off                                                   | Yes                                                    |
| `cancelTaskHandler` for a `ready` task                                                                 | Yes                                                    |
| Board `detach_paused` (abandoning a paused or blocked run)                                             | **No** — `detachQueueEntry`, raw update to `cancelled` |
| User take-over of a running task (executor abort handler; no-live-controller and pending-row variants) | **No** — `detachQueueEntry`                            |
| Crash-recovery give-up (`workspace-store.ts`, "Run failed after crash recovery")                       | **No** — raw update to `failed`                        |
| Park / pause, `resumePausedEntry`, deleting a pending row                                              | Not terminal                                           |

What each outcome writes:

- **`done`, `failed`, `cancelled`**: write an episode from the run's material. This includes an abandoned paused run via `detach_paused`: the work up to the pause is recorded.
- **A run that never started** (a pending queue row that is cancelled or detached) has no thread and no material, and writes nothing.
- **`paused` and `handed_off`**: write nothing until the run finally settles.
- **User take-over**: the event fires but the pipeline writes no episode in this effort. Take-over becomes a hand-off in [#468](https://github.com/tkottke90/amazing-hashbrown/issues/468).
- **Crash-recovery failure**: the event fires with its failure reason; the pipeline skips infrastructure failures (a process crash is not the agent's experience).
- **Blocked tasks**: `blocked_dependency_failed` has no run of its own (the dependency's failed run writes its episode); `blocked_awaiting_children` settles later.
- A later run of the same task supersedes an earlier failed run's episode through `supersedes` (§ 7.5).

Delivery is best-effort with no retry queue, as today. A restart between settle and extraction loses that episode; the thread transcript still holds the original.

### 7.3 Classify and per-kind extraction

- **Classify** returns three booleans, `{ fact, episode, runbook, reason }`, instead of `shouldWrite: boolean`. All three false is a no-op. Booleans rather than a list of kinds because weak local models handle them better, and because the eval harness's field checks (`equals`, `contains`, `exists`, `oneOf`, `gte`, `between`) can assert a boolean but not an empty array or a missing member.
- **One focused extract prompt and one writer per kind**, each registered into the pipeline (Composition over Customization), instead of one call returning an array of mixed claims, which weak local models handle worst. Cost: up to three extract calls on a qualifying turn, against one today.
- The **fact extractor** chooses among `entity`, `concept`, `comparison` and `summary`. **`query` is removed from AfterAgent's extract choices**: Q&A experience becomes an episode and the answer becomes a fact. The `query` type stays valid in the library and for chat write tools.
- The **episode extractor** writes in as-of form (dated, past tense), never as present-tense state. A lesson stays inside its episode, marked unconfirmed.
- The **runbook extractor** runs only when the turn itself states a procedure as a standing how-to (user-dictated, or documented at the user's request). A discovered method is never inferred into a runbook; it stays a lesson in its episode.

### 7.4 Task-run input and provenance

- With a Task File, the extraction input is **that run's Task File segment** (goal, that run's notes, outcome, handoff): compact and curated by the agent. Without one (workspace-less tasks and sub-agent tasks have none), it is the run's one-line summary plus a capped tail of the transcript.
- Provenance stores a **reference to the run's thread plus the exact input text used**, not a copy of the whole transcript. A transcript can be huge, can overflow a local model's context window, and tool output can contain credentials.

### 7.5 Episodes and supersession

Before writing an episode, code runs a `kind: episode` search (`semanticSearch`, top few hits) on the new episode's title and body. The model proposes which hit, if any, the new episode follows or supersedes; code validates that every proposed path is one of the hits. The model never invents a path.

### 7.6 What the pipeline never writes

- **Project State is excluded by shape**, everywhere: present-tense status, checklists, remaining work and counters are never written by AfterAgent, whatever the workspace says. The floor is fixed for automatic writes. A deliberate request to the chat agent ("keep a status page in the wiki") is unaffected.
- **Mirror avoidance defers to the workspace.** Classify and extract receive the workspace's existing free text (`systemPrompt`, `goal`, `description`) with one instruction: if the workspace says where status or other changing state is tracked, treat that as the System of Record and write neither the state nor a copy of what it owns. No new workspace field and no declaration UI. Nothing is hard-coded as a System of Record. The chat agent already receives the workspace `systemPrompt`; only AfterAgent needs it plumbed in (it uses the workspace id for Write Scope today and nothing else).
- **When unsure** whether a claim is Project State, the pipeline rewrites it as-of or drops it, rather than writing it. The thread transcript keeps the original.

### 7.7 Domain Fit Score bands

The bands apply to every kind, with one exception: a **Review Band episode is dropped** (no Placement Review Task). A human prompt for every small, many-per-session episode would swamp the task list, and a mid-confidence episode in the wrong wiki is worse than none. Facts and runbooks keep Placement Review. Locked Scope is unchanged: it always writes, with no banding.

## 8. Read side

Principle: the kind and freshness of a page travel in **tool output**, which is deterministic and travels with the page. The system prompt gets one short rule. This keeps the eval-tuned navigation prompt almost untouched and works with weak local models.

### 8.1 One shared formatter

`wiki_read_page` and the reference-expansion middleware each build their own page header today. Both move to one shared formatter, which returns:

```
# <title>

Kind: <fact | episode | runbook>
Type: <page type>
As of: <date>          (episodes)   |   Updated: <date>   (everything else)
Tags: <tags>
Freshness: <text>      (only when flagged for drift, unverified, or superseded)
Superseded by: <path>  (only when it applies)
```

The date line is always present, including for legacy pages, which at least show `Updated:`. Pages with no Git Anchor and no successor show no freshness line.

### 8.2 Search

- `wiki_search` gains an optional **`kind` filter** (`fact | episode | runbook`). No ranking changes and no default exclusion: a generic query still returns every kind.
- Each hit gains **`kind` and `date`** (`as_of` for episodes, `updated` otherwise). Freshness flags stay out of search because they are computed at read time.

### 8.3 Orientation

The episode pointer line in `index.md` (§ 4.3) carries the count and the three most recent titles, so "what happened lately" is answerable from orientation alone.

### 8.4 The prompt rule

One rule of about six lines is added to `MEMORY_SECTION`, not a new top-level section, plus rewording of the ambiguous phrase "preferences, facts, or history". It says:

- Every page states its kind and date.
- Report an **episode** in the past tense, with its date. It is a record, not current state.
- Treat a **lesson** inside an episode as a hypothesis to try, not an instruction.
- Relay a `Freshness:` caveat; do not drop it.
- Follow a **runbook** as written; the existing no-fabrication rule stays.

## 9. Rollout

Two stages, tracked on GitHub as a **parent issue with two sub-issues**, stage 2 depending on stage 1: parent [#469](https://github.com/tkottke90/amazing-hashbrown/issues/469), Stage 1 [#470](https://github.com/tkottke90/amazing-hashbrown/issues/470), Stage 2 [#471](https://github.com/tkottke90/amazing-hashbrown/issues/471). Delivery is **one PR per work package**, in order: Stage 1 is nine packages (WP0 to WP8) and Stage 2 is one (WP9).

- **Stage 1** — the write path, the pipeline and the tool-output changes, with **no prompt change**: page types and directories, scaffolding, the three frontmatter fields, the run-settled event and its single store method, classify's per-kind booleans and the per-kind extractors, the shared header formatter, search fields and the `kind` filter, the `index.md` pointer line, and the lint changes in § 6 (supersession cleanup list, age for facts and runbooks, the episode `index` and `orphans` exemptions). Then run the existing suites to confirm no regression.
- **Stage 2** — the `MEMORY_SECTION` rule, added only after the new recall evals fail without it and pass with it, then re-baselining (`/auto-update-baseline`).

## 10. Verification

Per the EDD rules, evals are written failing-first. **An agent session has no path to the local model providers, so the user runs the evals** (`npm run eval -- --suite <id> --model <provider> --judge-model <provider>`, or the `auto-eval-loop` skill). Nothing in this document has been eval-verified. The prompts and output schemas in `suites/after-agent.yaml` are **hand-copied** from `api/src/agents/after-agent.ts` (`bin/eval-setup.ts` does not import it), so any prompt or schema change is a two-file edit.

**LLM evals — `suites/after-agent.yaml`**

1. Classify: a mixed-kind turn sets `episode` and `fact` and not `runbook`.
2. Classify: a pure Project State turn sets all three false.
3. Classify: a user-dictated standing procedure sets `runbook`; a discovered method sets `episode` and not `runbook`.
4. Episode extract: the body is dated and past tense, with no present-tense status claims.
5. Deference: with workspace text naming a checklist file, in a mixed turn that also holds a durable fact, extract captures the fact and does not restate the checklist's contents. (A turn that only recites the checklist is covered by item 2: classify flags nothing, so extract never runs.)
6. `supersedes` selection: picks the right older episode, picks none when nothing is related, and never names a path outside the hits.
7. ~~Fact extract: `query` is never chosen.~~ Dropped as an eval: the fact extractor's output schema has no `query` value, so schema-constrained output makes the check vacuous. It is a developer test instead (below).

**LLM evals — read side (Stage 2 gates)**

- `wiki-recall-quality`: (a) an episode is relayed in the past tense with its date; (b) a flagged fact's caveat is relayed; (c) a lesson is not stated as an instruction.
- `wiki-navigation` / tool-call: (d) "what did we try last time with X" calls `wiki_search` with `kind: episode`; (e) "how do I do X" uses a runbook search or no filter, never `episode`. Scenario (e) needs a negative argument matcher: `oneOf` cannot match an absent argument and `lib/evaluations` has no `notEquals`. It lands in WP4 together with that matcher (and its tests); (d) lands in WP0.
- (f) Baselines are re-established after the change so existing scenarios show no regression.

**Fixture.** The repository is public, so the fixture is a **synthetic** page with an invented subject and the mixed-kind shape of the real example. The original is not committed. It lives in `suites/`.

**Developer tests (Mocha, adjacent to source)**

- `[orchestration]` The run-settled event fires for every public store method that ends a run, including the paused-run detach and the crash-recovery give-up, exactly once per run id.
- `[unit]` A Review Band episode is dropped and creates no Placement Review Task.
- `[unit]` The write path stamps `as_of`, `git.repo` and `git.commit`; keeps only `git.paths` that git recognizes (tracked, or untracked and not ignored) and ignores the rest; produces no `git` field for a non-git workspace; and rejects an unknown `supersedes` path.
- `[unit]` On update, `replace` mode re-stamps `git` to the current HEAD and `append` mode leaves it untouched.
- `[unit]` The kind mapping, the episode filename builder, the shared header formatter and the `kind` filter.
- `[unit]` The fact extractor's output schema rejects `query`.
- `[unit]` Freshness: a path-changed Git Anchor flags, a commit-only one (`paths: []`) annotates without flagging, an unreachable repository reads "unverified".

## 11. Deferred, out of scope, follow-ups

**Out of scope**

- Migrating or reclassifying episodic content in existing wikis.
- Episode-to-runbook promotion.
- Redesigning task take-over as a hand-off ([#468](https://github.com/tkottke90/amazing-hashbrown/issues/468)); until then a take-over writes no episode.

**Deferred (not yet specified)**

- A workspace "conventions" field: agent-writable, blank by default, appended to the workspace prompt. Open points are its boundary against workspace skills and wiki runbooks, whether the agent writes it directly or proposes edits the user approves, and a size cap. Trigger to build it: the deference eval (§ 10, item 5) shows the existing workspace free text is not enough.
- The chat-tool write path for episodes and runbooks (`wiki_create_page` and `wiki_update_page`, including the stamped fields and the `kind` filter's tool description).
- UI treatment of episodes and runbooks in the wiki view.
- Whether Task Notes should ever feed episodes.

## 12. Risks

- **The prompt rule is the riskiest change.** `MEMORY_SECTION` and `WIKI_NAVIGATION_SECTION` are eval-tuned across several models with measured sampling variance. Mitigation: the signal lives in tool output, the rule is short, and it ships last behind evals.
- **Structured output on local models.** Classify's three booleans and per-kind extraction depend on schema-constrained output. Per-kind prompts keep each simple; item 1–3 and 6 of § 10 exist to catch regressions.
- **The Git Anchor covers repo-resident subjects only**, and its check needs the repository reachable on the server at read time.
- **Weak models may name no paths.** Many pages will then carry `paths: []`, so drift flags fire on fewer pages than they could. This degrades to quieter, never to wrong.
- **Legacy pages** have no kind-specific fields and some mix kinds. They show only the `Updated:` date line until reclassified, which is out of scope.
- **The audit of run-ending paths is a point-in-time grep** of the writers of `task_queue.status`. The single-method requirement and the exactly-once test in § 10 are what keep it true.

## 13. Details settled after the first draft

Nothing here is still open.

- The anchor is named **Git Anchor** and stored as a plain `git` object (not a typed union). Every extract prompt asks for paths and git validates them. `replace` re-stamps and `append` does not (§ 5).
- `git.repo` is `{ location, remoteUrl? }`, because the drift check needs a local path (§ 5).
- The lint changes ship in Stage 1 (§ 9).
- Classify returns three booleans, not a list of kinds (§ 7.3).
- Task-run extraction runs on the run's own model (§ 7.1).
- Stage 1 includes a minimal wiki-UI change so the new directories render (the sidebar's page-type lists are hard-coded), with the episode section labelled "Field Notes" and the runbook section "Runbooks". Richer UI stays deferred (§ 11).
