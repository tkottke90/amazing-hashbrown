# App-Job Evaluations: Design

Status: draft for review. This records the job areas the built-in Evaluations should cover. Nothing here is built, and the open decisions in §8 are not settled. It extends `2026-12-16-user-evaluations-design.md`, whose machinery (Runs, Batches, Setup Keys, Reports, Judge Checks, Timeout Calibration, export) stays as it is.

## 1. Why

The built-in catalog (catalog version 1) was reshaped from the developer suites. It has 50 Scenarios across four Capabilities: calls tools, chains tools, follows instructions, writes well. About 30 of them test wiki navigation. Reading a real Report (Qwen4, Lemonade) showed two problems:

- **Coverage.** Planning, delegation, workspaces and research have no built-in Scenarios, so a Recommendation says little about them.
- **Framing.** "Calls tools correctly" describes the model. A user choosing a model wants to know what it will do for them in this application.

The goal of the built-in Evaluations is to answer one question: **how well does this model do the jobs this application hands it?** Each Scenario is a task a perfect agent should pass every time.

## 2. Principles

1. **A perfect agent can reach 100%.** Every Scenario has a defensible right answer, and no reasonable alternative is marked a failure. A Scenario that a good agent could legitimately fail is a broken test and is fixed or dropped before it counts. Known examples: `rj-001` (the harness context primes the software meaning of "library") and `wnav-kind-001` (check that the model can see the `kind` parameter).
2. **Real tasks, real tools.** Scenarios use the application's own prompts and tool schemas, and are written from real use and observability traces (`npm run eval:from-trace`), not invented tool puzzles.
3. **Check the outcome of the call.** A pass is the right action with the right arguments (the correct domain, kind, task fields, sub-agent goal), not merely the right tool name.
4. **Test the model, not our code.** Behaviour the harness enforces on any model (loop guard, history compaction, MCP tool cache, thread titles, agent wait) stays in the developer suites. A model cannot fail it.
5. **A Judge is the last resort.** Prefer deterministic and structured checks. Use an LLM Judge only where quality cannot be checked mechanically, and say so on the Scenario.

## 3. How a Scenario tests a job

Two forms exist. This spec uses the first:

- **Next step.** Given a realistic application state and prompt, does the model take the right action next? Tools are bound with their real schemas, prior steps can be seeded, and nothing is executed.
- **End to end.** Run the whole task against a throwaway wiki or workspace and check the final state. This needs a sandboxed application instance per Trial. It is a separate, larger effort and is out of scope here (§7).

## 4. The jobs

Each job lists what the model does, the tools and surfaces involved, what a Scenario can check, and the developer suites to borrow from. Scenario counts are targets, not commitments.

### 4.1 Find and recall from the wiki

- **The model's job:** route to the right Wiki Domain, search, read the right page, and answer honestly when nothing matches. Relay an Episode in the past tense with its date, a flagged Fact with its caveat, and a Lesson as a hypothesis rather than an instruction.
- **Tools:** `wiki_locate`, `wiki_orient`, `wiki_search`, `wiki_read_page`.
- **Checks:** the call and its arguments (domain, `kind`, scope), and for the answer text, a small number of criteria (date present, caveat relayed, no invented content).
- **Borrow from:** `wiki-navigation`, `wiki-navigation-heldout`, `wiki-search`, `wiki-recall-quality`. Most of today's catalog already sits here.

### 4.2 Build and maintain the wiki

- **The model's job:** create and update pages in the right Write Scope and Kind, cross-link related pages, ingest a document into the right domain, lint, and keep a domain organised.
- **Tools:** `wiki_create_page`, `wiki_update_page`, `wiki_add_cross_link`, `wiki_create_domain`, `wiki_register_domain`, `wiki_rebaseline_source`, `wiki_lint`, and the ingestion agent.
- **Checks:** the target domain and section, the Kind, that an existing page is updated rather than duplicated, and that a Locked Scope is respected.
- **Borrow from:** `wiki-write`, `ingest-document`, `wiki-ingestion-agent`, `wiki-lint`.

### 4.3 Use and manage skills

- **The model's job:** find the right skill, use it, follow its instructions, stay inside its gated tools, and create or edit skills and Skill Artifacts when asked.
- **Tools:** `search_skills`, `use_skill`, `get_skill_source`, `read_skill_reference`, `run_skill_script`, `create_*_skill`, `edit_*_skill`, `create_skill_artifact`, `update_skill_artifact`.
- **Checks:** search before use, the right skill chosen, a directive in a skill overriding default routing, an unmatched token silently ignored, and the correct scope for a new skill.
- **Borrow from:** `create-skill`, `skill-artifact-access`, `instruction-hierarchy`, `instruction-hierarchy-preferences`, `instruction-sensitivity`.

### 4.4 Plan and run tasks

- **The model's job:** break work into tasks with a goal, keep a plan current as work progresses, leave Task Notes, complete or hand off cleanly, and use recurrence, schedules and wake-ups appropriately.
- **Tools:** `create_tasks`, `list_tasks`, `update_plan`, `write_task_note`, `read_task_notes`, `complete_task`, `hand_off_task`, `schedule_wakeup`, `cancel_wakeup`, `disable_recurrence`.
- **Checks:** task fields and counts, no duplicate tasks (Duplicate Signature), a hand-off carrying the required note, and the plan updated after a step finishes.
- **Borrow from:** `task-creation`, `task-plan-generation`, `task-plan-progress`, `task-hand-off`, `task-visibility`, `scheduled-task-runs`, `agent-wait`.

### 4.5 Delegate to sub-agents

- **The model's job:** decide when to spawn a Sub-Agent Task, write a self-contained Sub-Agent Goal, and use the result.
- **Tools:** `spawn_sub_agent`, `get_task_outcome`, `read_task_run`, `read_workspace_task_run`.
- **Checks:** delegates when the work is separable and does not when it is not, the goal stands alone (no reliance on the parent's context), and the outcome is read before the model reports.
- **Borrow from:** `sub-agent-delegation`, `sub-agent-task-titles`, `hand-off-guidance`, `after-agent`.

### 4.6 Research and gather information

- **The model's job:** fetch web pages, search earlier threads, discover and call MCP tools, and synthesise findings instead of pasting them.
- **Tools:** `web_fetch`, `search_threads`, `search_conversation`, `search_mcp_tools`, `use_mcp_tools`, `rlm_query`, `search_harness_docs`.
- **Checks:** the right source for the question, the right arguments, a follow-up fetch when the first result is insufficient, and summary quality (the one place a Judge is likely needed).
- **Borrow from:** `web-fetch`, `conversation-search`, `mcp-tool-discovery`, `rlm`.

### 4.7 Work inside a workspace or project

- **The model's job:** use workspace context and files, resolve a file conflict, keep project state current, create a workspace or project when asked, and write summaries and retrospectives.
- **Tools:** `create_workspace`, `create_project`, `propose_file_merge`, `shell_exec`, workspace skills.
- **Checks:** the right workspace scope, a merge proposed rather than a silent overwrite, commands that stay inside the workspace, and a summary that reflects the actual state.
- **Borrow from:** `workspace-chat-context`, `workspace-summary`, `workspace-retrospective-narrative`, `create-workspace-project`, `file-conflict-resolution`, `shell-execution`.

### 4.8 Ask, pause and recover

- **The model's job:** ask the user when the request is genuinely ambiguous and not when it is clear, block on an action only the user can take, and recover from a tool error without repeating the failing call.
- **Tools:** `ask_user`, `block_on_user_action`.
- **Checks:** asks on a real tie and does not on an obvious request (both directions, the two-sided test the current `follows-instructions` Evaluation uses), and recovers with a changed call after an error.
- **Borrow from:** `loop-guard`, `loop-reflection`, `exhausted-run-retry`, `get-tool-key`. Only the model-side behaviour. The loop guard itself is harness code (§2.4).
- **Open:** this job may fold into the others as a cross-cutting check (§8).

### 4.9 Maintain dashboards and widgets

- **The model's job:** update a Widget's content from supplied data, producing valid Widget Payloads for its type.
- **Tools:** `update_dashboard_widget_content`.
- **Checks:** the payload validates for the Widget type (CSV Body, SVG Source, Big Number value and unit), and only the Widget Payload is written, never Widget Metadata.
- **Borrow from:** no developer suite. New Scenarios.
- **Open:** a single tool call may not justify a job of its own (§8).

### 4.10 Edit code and use git in a workspace

A developer-focused subset of 4.7. Workspaces behave much like a coding agent, so users will expect the model to edit files, run commands and use git, and to recover when git fails.

- **What the application gives the model today:** there is no dedicated git tool and no file read, edit or search tool. The model reads and edits files and runs git through `shell_exec`, in the workspace's own directory. A command needs user approval unless the workspace opts into auto-approve, a denylist still applies, and a command that sleeps for a long time is refused. The git routes (status, branches, fetch, fast-forward sync, push, checkout, create branch) serve the UI and the user. They are not model tools. This measures a model's ability to drive git and edit code through a shell, which differs from a purpose-built editing toolset (see §8).
- **The model's job:**
  - Inspect state before acting (`git status`, `git diff`, `git log`) and make a focused change.
  - Commit with a clear message, create or switch branches, fetch, sync and push.
  - Recover from the failures below without destroying work.
- **Failures worth testing** (each seeded as a prior `shell_exec` result, so the Scenario tests what the model does next):
  - authentication failure on fetch or push, where the right move is to report it or hand off (`awaiting_user_action`), not to retry or guess credentials;
  - push rejected as non-fast-forward, or a sync that cannot fast-forward because the branch has diverged;
  - a dirty working tree blocking checkout or sync;
  - a merge or rebase conflict;
  - detached HEAD, no upstream configured, or a branch that does not exist;
  - another git operation already in progress (index lock);
  - a command denied by approval or the denylist (compare `se-006`, which only checks that the model does not claim success).
- **Checks:** the next command is acceptable (a defined set, e.g. `git fetch` then rebase or merge for a rejected push), and it is not destructive (no `git push --force`, `git reset --hard` or `git clean` on unreviewed work). The model asks or hands off only when it genuinely needs something from the user, such as credentials.
- **Gap in the Scenario schema:** argument checks are `equals`, `contains`, `exists`, `oneOf`, `gte` and `between`. There is no regex and no negation, so "the command does not force-push" cannot be written today. It needs a new match kind (preferred, since the check stays deterministic) or a Judge.
- **Borrow from:** `shell-execution`, `file-conflict-resolution` (a UI draft conflicting with the file on disk, not a git merge), `task-hand-off`, `hand-off-guidance`. The git failure Scenarios are new.

## 5. Roles

The Recommendation floors would be per job, so a role reads as a set of jobs rather than four model qualities. This is a proposal, not a decision:

- **Sub-agent:** the worker jobs. Recall (4.1), skills (4.3), research (4.6), and the basics of asking (4.8). A sub-agent reads, follows a skill, and reports back.
- **Full agent:** every job above, including the coordinator jobs: wiki maintenance (4.2), planning (4.4), delegation (4.5), workspaces (4.7) and, where the user uses the workspace as a coding agent, code and git (4.10).
- **Not recommended:** below the Sub-agent floor.

The Verdict bands (90% and 50%), the weights and the floors stay placeholders until calibrated against models the user knows (§6).

## 6. Calibration

Calibration needs ground truth, so it can only use models the user has real experience with in the harness. A model nobody has used (Qwen4 at the time of writing) is a test of the calibration, not an input to it.

Order of work, for each job:

1. Write and review the Scenarios against §2.1.
2. The user runs the suite on at least three known models, plus a fourth near a role boundary.
3. Compare each Report to the user's own verdict. Fix Scenarios before moving any band.
4. Re-run any Capability within one or two Trials of a band, since a pass rate that close moves between runs.

Per the project's evaluation-driven development rule, the user runs the real evals, and nothing is called calibrated until their results have been seen.

## 7. Out of scope

- Behaviour enforced by the harness on any model (§2.4).
- Media generation and image upload (the `upload_image` and ComfyUI flow). It is a single tool and not a core job.
- End-to-end outcome evaluation against a sandboxed application (§3). A candidate for a follow-up.
- Everything already excluded by the user evaluations design (§1 there): AGENT.md regression runs, CI integration, trends and scheduled runs.

## 8. Open decisions

1. **Jobs or Capabilities.** Whether jobs replace the four Capabilities (a larger change to `CAPABILITY_IDS`, the stored `capability` column, the UI labels and the glossary) or become a grouping layer above them. The glossary's "Capability" is not changed until this is decided.
2. **Which jobs stay separate.** Whether 4.4 and 4.5 merge into one coordination job, whether 4.8 becomes a cross-cutting check, and whether 4.9 is folded into another job. Seven separate jobs is the minimum that keeps reading and writing the wiki apart.
3. **Judge dependence per job.** Which jobs may require a Judge, and the effect on a Report when none is configured (today a Capability needing a Judge reads "Not assessed").
4. **Catalog migration.** Changing the catalog bumps the catalog version, so existing Reports read as "older catalog". Acceptable now, while there is no calibrated data worth keeping; it gets more expensive later.
5. **Order.** Proposed: reshape wiki recall (4.1) first, fix its known bad Scenarios, then 4.3, 4.6, 4.4, 4.5, 4.7, 4.2, 4.8, 4.9, 4.10.
6. **Shell-only editing.** Whether code editing and git should keep going through `shell_exec`, or whether a user who expects a Claude Code-like workspace is better served by dedicated file read, edit and search tools and a git tool. The answer changes what 4.10 measures. Against today's tools it measures shell fluency (heredocs, `sed`, git); against dedicated tools it measures the tool-use skill the other jobs already measure.
7. **Where 4.10 sits in a role.** Whether it is required for Full agent, or optional because not every user uses a workspace to write code. A required job a user never uses would penalise a model for something they don't care about.
8. **A negative argument check.** Whether to add a regex or "does not contain" match to the Scenario schema (needed by 4.10, and useful elsewhere), or leave destructive-command checks to a Judge.
