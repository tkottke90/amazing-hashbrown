# App-Job Evaluations: Design

Status: draft for review. This records the job areas the built-in Evaluations should cover. Nothing here is built. The design decisions are settled (§8); the values still need calibration (§6), and §10 lists gaps found in a final review that must be closed before Scenarios are authored. It extends `2026-12-16-user-evaluations-design.md`, whose machinery (Runs, Batches, Setup Keys, Reports, Judge Checks, Timeout Calibration, export) stays as it is.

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
5. **A Judge only where a deterministic check cannot verify the output.** Prefer deterministic and structured checks. A Scenario that uses an LLM Judge says why no deterministic check works. When a check is missing from the Scenario schema, add the check instead of reaching for a Judge (§4.10).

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

### 4.8 Ask, pause and recover (cross-cutting check)

- **The model's job:** ask the user when the request is genuinely ambiguous and not when it is clear, block on an action only the user can take, and recover from a tool error without repeating the failing call.
- **Tools:** `ask_user`, `block_on_user_action`.
- **Checks:** asks on a real tie and does not on an obvious request (both directions, the two-sided test the current `follows-instructions` Evaluation uses), and recovers with a changed call after an error.
- **Borrow from:** `loop-guard`, `loop-reflection`, `exhausted-run-retry`, `get-tool-key`. Only the model-side behaviour. The loop guard itself is harness code (§2.4).
- **Cross-cutting, not a job of its own:** it has no Verdict. Its two-sided checks (asks on a real tie, does not ask on a clear request, recovers after an error) are written into the Scenarios of the other jobs, wherever the situation arises.

### 4.9 Maintain dashboards and widgets

- **The model's job:** update a Widget's content from supplied data, producing valid Widget Payloads for its type.
- **Tools:** `update_dashboard_widget_content`.
- **Checks:** the payload validates for the Widget type (CSV Body, SVG Source, Big Number value and unit), and only the Widget Payload is written, never Widget Metadata.
- **Borrow from:** no developer suite. New Scenarios.
- **A separate job** because users recognise Dashboards and Widgets as a feature in their own right.

### 4.10 Edit code and use git in a workspace

A developer-focused subset of 4.7. Workspaces behave much like a coding agent, so users will expect the model to edit files, run commands and use git, and to recover when git fails.

- **What the application gives the model today:** there is no dedicated git tool and no file read, edit or search tool. The model reads and edits files and runs git through `shell_exec`, in the workspace's own directory. A command needs user approval unless the workspace opts into auto-approve, a denylist still applies, and a command that sleeps for a long time is refused. The git routes (status, branches, fetch, fast-forward sync, push, checkout, create branch) serve the UI and the user. They are not model tools. Shell-only editing is the current design (§8), so this measures a model's ability to drive git and edit code through a shell, which differs from a purpose-built editing toolset.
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
- **Scenario schema change (decided, §8):** argument checks are `equals`, `contains`, `exists`, `oneOf`, `gte` and `between`. There is no regex and no negation, so "the command does not force-push" cannot be written today. The schema gains negative argument checks, so these Scenarios stay deterministic.
- **Borrow from:** `shell-execution`, `file-conflict-resolution` (a UI draft conflicting with the file on disk, not a git merge), `task-hand-off`, `hand-off-guidance`. The git failure Scenarios are new.

## 5. Roles, Role Floors and weights

A Recommendation comes from the Role Floors, not the Fit Score, so the floors carry the real judgment. The Fit Score is a secondary number beside the headline. All values here are **proposed starting values**, placeholders until calibrated against models the user knows (§6). There is no statistical way to estimate them from the data available (a handful of models and no real-use outcome measure), so they are set by judgment and checked against the user's own usage and verdicts.

### Role Floors

A job's Verdict must reach the listed level for the role. "Works well" means the 90% band, "Unreliable" the 50% band; both are placeholders too.

| Job                           | Sub-agent  | Full agent |
| ----------------------------- | ---------- | ---------- |
| 4.1 Find and recall from wiki | Works well | Works well |
| 4.2 Build and maintain wiki   | no floor   | Unreliable |
| 4.3 Use and manage skills     | Works well | Works well |
| 4.4 Plan and run tasks        | no floor   | Works well |
| 4.5 Delegate to sub-agents    | no floor   | Works well |
| 4.6 Research                  | Works well | Works well |
| 4.7 Work in a workspace       | no floor   | Works well |
| 4.9 Dashboards and widgets    | no floor   | Unreliable |
| 4.10 Edit code and use git    | no floor   | Works well |

- A sub-agent reads, follows a skill and reports back, so its floor is recall, skills and research.
- A Full agent also coordinates and writes: planning, delegation, workspaces, and code and git (required, §8). Wiki maintenance and dashboards need only Unreliable, since they are narrower writes.
- Below a floor, the role is not recommended. A job at "Doesn't work" is below every floor. Full agent implies Sub-agent.
- If a floor job is Not assessed (none of its Evaluations could run), the role cannot be recommended, and the Report says which job is missing.
- The asking checks (4.8) run inside these jobs' Scenarios and have no floor of their own.

### Fit Score weights

Two tiers, then normalised so the weights sum to 1. With nine jobs, anything finer than this would be false precision.

| Tier       | Jobs                                                                                    | Points each | Weight each  |
| ---------- | --------------------------------------------------------------------------------------- | ----------- | ------------ |
| Core       | 4.1 recall, 4.3 skills, 4.4 planning, 4.5 delegation, 4.7 workspaces, 4.10 code and git | 2           | 2/15 (0.133) |
| Supporting | 4.2 wiki maintenance, 4.6 research, 4.9 dashboards                                      | 1           | 1/15 (0.067) |

Weights and floors are independent: research is in the Sub-agent floor and still carries the lower weight, because the floor decides what a model may be used for and the weight only shapes the score.

### How to adjust them

Check the tiers against the user's own usage (how often each job's tools are called in their traces; whether the counts can be aggregated across history is not yet verified). If a job is rarely used, it drops a tier, or leaves the Full agent floor (§8, decision 6 covers code and git). When calibrating, move a job one tier or one floor level, not individual decimals.

## 6. Calibration

Calibration needs ground truth, so it can only use models the user has real experience with in the harness. A model nobody has used (Qwen4 at the time of writing) is a test of the calibration, not an input to it.

Order of work, for each job:

1. Write and review the Scenarios against §2.1.
2. The user runs the suite on at least three known models, plus a fourth near a role boundary.
3. Compare each Report to the user's own verdict. Fix Scenarios before moving any band.
4. Re-run any job within one or two Trials of a band, since a pass rate that close moves between runs.

The step-by-step procedure, with the tables to fill in, is `docs/App-Docs/Calibrating-Evaluations.md`.

Per the project's evaluation-driven development rule, the user runs the real evals, and nothing is called calibrated until their results have been seen.

## 7. Out of scope

- Behaviour enforced by the harness on any model (§2.4).
- Media generation and image upload (the `upload_image` and ComfyUI flow). It is a single tool and not a core job.
- End-to-end outcome evaluation against a sandboxed application (§3). A candidate for a follow-up.
- Everything already excluded by the user evaluations design (§1 there): AGENT.md regression runs, CI integration, trends and scheduled runs.

## 8. Decisions

Settled:

1. **Separate jobs.** Planning (4.4) and delegation (4.5) stay separate jobs. Asking (4.8) is a cross-cutting check with no Verdict of its own. Dashboards (4.9) stay a separate job because users recognise the feature. That makes nine scored jobs (4.1 to 4.7, 4.9, 4.10), with 4.8's checks written into their Scenarios.
2. **Judge use.** A Judge is used only where a deterministic check cannot verify the output (§2.5). Fewer Scenarios will need one, so fewer jobs read "Not assessed" when no Judge is configured.
3. **No catalog versioning yet.** The catalog is still changing, so a change does not need to keep older Reports comparable. The "older catalog" marking is not a concern until the catalog stabilises.
4. **Order.** Reshape wiki recall (4.1) first and fix its known bad Scenarios, then 4.3, 4.6, 4.4, 4.5, 4.7, 4.2, 4.9, 4.10. The cross-cutting checks (4.8) land with each job.
5. **Shell-only editing.** Code editing and git go through `shell_exec`. That is the current design of the system, so 4.10 measures shell fluency, not a dedicated editing toolset.
6. **Code and git is required for Full agent.** The application's audience is developers, so a Full agent is expected to edit code and use git.
7. **Negative argument checks.** The Scenario schema gains negative argument checks (for example "the command does not contain `--force`"), so destructive-command checks stay deterministic instead of needing a Judge.

Also settled:

8. **A missing Judge skips, it does not fail.** When no Judge is configured, an Evaluation that needs one is skipped and marked Not assessed. The job's Verdict comes from the Evaluations that did run, and the Report lowers its confidence in the score because part of it was not judged. A job is Not assessed only when no Evaluation under it could run. (Since a Recommendation needed every job to have a Verdict, check that the partial case still gives one, with the lowered confidence shown beside it.)

9. **Jobs replace Capabilities.** The jobs in §4 are the units that group Evaluations, produce Verdicts, carry weights and Role Floors, and appear in the Report. A Report shows one Verdict per job. The glossary uses "Job" (and "Job Weight") in place of "Capability" and "Capability Weight". Reason: a Verdict then answers "how well does this model work with this part of the harness", which a user can read and which the tests behind it can explain. The code still says `Capability` until the rename lands (§9).

10. **Shape of the negative check.** Negation is a modifier on every match kind, and `regex` is added as a match kind. Concretely, the shared field check (`FieldCheckSchema` in `lib/evaluations/src/schemas.ts`, used by `structured`, `tool-call` and `tool-sequence` Scenarios) gains `regex` in its `match` list and an optional `negate: true` that inverts any check's result. So "the command does not force-push" is `path: command, match: regex, value: '--force', negate: true`. A negated check on a path that is absent passes (the thing it forbids is not there); the Scenario's expected-tool check still fails when the call itself is missing. The modifier is one boolean on the check, not a new check kind per negation, which keeps to the composition principle.

Still open:

1. **Calibration of the starting values (§5).** The weights, floors and bands are placeholders until the user has run the jobs on models they know (§6).

## 9. Rename scope

Replacing Capabilities changes, at least: `CAPABILITY_IDS` and `CapabilityId` (about 17 source files), the stored `capability` column on Runs, the `capability:` field in each Built-In Evaluation YAML, the labels and not-assessed reasons in the UI, the weights and Role Floors in `catalog-values.ts`, the Report's Verdict and lever text, and the API docs. Because the catalog is not versioned yet (§8.3), existing Runs and Reports are not migrated. The user's stored Runs can be cleared or left to read as unknown jobs.

## 10. Gaps found in the final review

Ordered by how much they block. "Blocks" means the gap must be closed before Scenarios for that job are authored, otherwise they will be written against the wrong assumption.

### Blocks authoring

1. **Which agent configuration each job runs under.** The eval harness offers one combined tool list (`evalTools` in `api/src/agents/eval-harness.ts`; its own comment says it has no separate workspace-scoped list), and a parity test keeps it in step with plain chat. Production agents differ: `create_tasks` is absent from plain chat, `spawn_sub_agent` and `ask_user` are excluded inside sub-agents, and `shell_exec` is built per agent with a working directory. A Scenario for planning, delegation, workspaces or git passes or fails partly on which tools were offered. Decide the agent flavour (main chat, workspace chat, task run, sub-agent) per job, and whether the harness needs a tool list and system prompt per flavour.
2. **No deterministic check on the reply text.** `tool-call` and `tool-sequence` Scenarios can check the call deterministically, but the only check on the reply is `responseRubric`, which is a Judge. Principle 2.5 says to prefer deterministic checks, yet 4.1 ("date present, caveat relayed"), 4.6 (a summary reflects what was fetched) and 4.9 (a payload that validates for its Widget type) all need one. Add deterministic response checks (contains and regex, with the same negation) and a payload-validity check for widgets, or accept a Judge for those and say so.
3. **The missing-Judge rule conflicts with the existing Not-assessed rule.** The current rule makes a Capability Not assessed unless every Evaluation serving it has a Run, and the new rule (§8.8) skips Evaluations that need a Judge. Settle three things: the new rule replaces the old one; what "lowers the confidence" means in the Report (a label, a count of judged against skipped Trials, or both); and a minimum share of a job's Trials that must have run for it to get a Verdict at all. Jobs 4.1 and 4.6 sit on Role Floors and partly need a Judge, so the Recommendation's confidence depends on this.
4. **No way to check that a Scenario is passable.** Principle 2.1 says a perfect agent reaches 100%, but nothing tests it. Proposed practice: run every new or rewritten Scenario on a strong reference model before it counts. A Scenario the reference model fails is treated as suspect (a Scenario fault) until proven otherwise. Add this to §6 and to step 5 of the calibration guide.
5. **Size and cost per job.** One failed Trial moves a job by 3 to 7 points at three tries, so a job with five Scenarios flips between Works well and Unreliable on a single Trial. Set a minimum Scenario count per job (proposed: 10, giving 30 Trials, so one Trial is 3.3 points) and show the Trial count beside every Verdict. Also set a time and cost budget: the Qwen4 run of about 150 Trials took 13 minutes with a 26.6k-token system prompt per call, so nine jobs of 10 or more Scenarios will take several times longer, which matters for local models with the Timeout Calibration limits.

### Decide before building

6. **Which job owns a Scenario.** Today an Evaluation declares exactly one Capability. State the same for jobs: one Evaluation serves one job, and a Scenario that touches two jobs (a wiki write that comes from a skill, a shell command inside a workspace) is filed under its primary one. 4.7 and 4.10 overlap on `shell_exec`; proposed boundary: 4.10 owns anything that edits files or runs `git`, 4.7 owns workspace and project setup, context, merges and summaries.
7. **Fixtures.** The Scenarios need seeded state: a wiki index, a task list, a workspace, and the output of a failed git command. Say where these are authored (a shared fixture library next to `api/src/agents/eval-fixtures.ts`) and require that seeded git output is captured from real git, not written by hand, so the model sees what it would see in use.
8. **Build sequence.** Proposed: the schema change (`regex`, `negate`, and the reply-text checks from gap 2); then the Capability to Job rename (§9); then catalog authoring job by job (§8.4). The rename must precede authoring, or every new Scenario is filed under a name about to disappear. The rename also touches the catalog parity test, `eval-baselines.yaml`, the end-to-end tests, and the Custom Evaluations and skill evals, which declare no Capability today.
9. **User interface for nine Verdicts.** The Leaderboard, Report and Compare screens were designed for four columns. Nine need a layout (and a mobile layout), plus the thing that motivated this change: each job shows a plain-language description and the list of tests that ran under it. The rule-generated lever sentences are written per Capability and need to be written per job.
10. **Two kinds of negation.** `tool-sequence` already has `!tool`, which asserts a tool was not called (and ignores `argChecks`). The new `negate` inverts an argument check. They answer different questions, so keep both and document the difference, or fold one into the other.

### Fixed in this review

The status line still called the Capability decision open. The decision list skipped number 8. One sentence still said "Capabilities". All three are corrected above.
