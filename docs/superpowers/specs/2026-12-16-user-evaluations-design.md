# User-Facing Evaluations: Design

Status: decisions complete, build-ready except for the catalog values in §13, which are placeholders until calibrated against real models.

Source of truth: the wayfinder map (issue 490) and its closed tickets, each linked in §15. The old epic (#230), its phase issues (#231 to #234), `docs/Design/2026-09-29-evaluations-feature-mockups.html` and `docs/App-Docs/Evaluations.md` are history. Vocabulary is defined in `GLOSSARY.md` under "User-Facing Evaluations"; this document uses those terms and does not redefine them.

## 1. Goal and scope

Developer evals (`lib/evaluations`, `npm run eval`) measure code against a fixed model. User evaluations measure a model, and its sampling parameters, against the fixed system, so the user can change the model or its parameters and re-measure.

Two v1 use cases:

1. **Model compatibility:** is this provider and model usable with the harness, and in what role.
2. **Skill testing:** does this skill behave on a given model, including authoring the skill's evals in the UI.

Out of scope for this effort:

- AGENT.md regression runs (a follow-up once AGENT.md is editable in the UI).
- CI and PR integration, and `auto-eval-loop` / `eval-logs/` changes (developer tooling).
- Skill versioning and snapshots (replaced by content hashes).
- Trends over time, scheduled runs, and app-version "outdated" marking.
- Authoring whole-app (non-skill) suites in the UI.

## 2. Vocabulary in one paragraph

An **Evaluation** (Built-In or Custom) is a set of **Evaluation Scenarios**. A user starts a **Run Batch**: one click that creates one **Evaluation Run** per Evaluation, all against one **Evaluation Candidate** ("Model Under Test" in the UI) and an optional **Judge**. Each Scenario is repeated for several **Trials**. A **Built-In Evaluation** declares one **Capability**; Capabilities get **Verdicts**, a weighted **Fit Score** and a **Recommendation** (Full Agent, Sub-Agent, Not Recommended). A **Custom Evaluation** declares no Capability and reports its own **Pass Rate**. An **Evaluation Report** is derived from Runs and never stored. The **Leaderboard** has one row per Candidate.

## 3. Entry points and flow

Three entry points, all leading to the same run flow:

- **Providers:** a "Check this model" action on a provider model.
- **Evaluations:** a new top-level sidebar item, whose landing page is the Leaderboard plus recent Reports.
- **Skill Evals tab:** a Run button on a skill's drawer.

First check: one click runs every Built-In Evaluation against the chosen model with defaults. Customize (Candidate settings, Judge, Trial count, Reproducible preset) is collapsed by default. The user can leave the page; the Run continues.

Depth ladder in the Report, each level a click: Recommendation, Capability, Evaluation, Scenario, Trial. The Judge is explained in context where it first appears, so a user ends up understanding what an LLM Judge is without a tutorial.

Visual baseline: the dark app theme and the existing mockup's views (editable summary, Open report HTML export, tokens per second and latency KPIs, cost, provider and model picker with "Tool calling only", heat-cell matrix, run detail, Compare), minus the AGENT.md preset, skill versions, the "Outdated" marking and the trend chart. Clickable prototype: `docs/Design/2026-12-13-user-evaluations-v1-prototype.html` (screens 0 to 6e).

## 4. Capabilities, Verdicts, Recommendation

**Capabilities (v1, four).** Each is the single-level goal of one or more Built-In Evaluations:

1. Calls tools correctly (long-context tool use is folded in).
2. Chains tools to finish a task.
3. Follows instructions and skills.
4. Writes and summarizes well.

**Built-In Evaluations** are a separate, purpose-written, user-facing set. They are seeded by copying Scenarios from the developer suites at authoring time; the dev suites are untouched, and `human` Scenarios are excluded.

**Verdict** per Capability, from the pooled Pass Rate across that Capability's Evaluations: Works well, Unreliable, Doesn't work (bands in §13). A Capability is **Not assessed** unless every Built-In Evaluation serving it has a Run for the Candidate, with judge-scored Scenarios scored, and no more than 20% of its Trials errored.

**Fit Score** is the Capability-Weight-weighted sum. **Role Floors** gate the Recommendation: a named Capability must reach a minimum Verdict for Full Agent or Sub-Agent. **Recommendation** is given only when every Capability has a Verdict. Full Agent implies Sub-Agent. A Report's headline is the Recommendation with a rule-generated sentence (not LLM-generated); the Fit Score is secondary. A Report also offers an editable summary, as in the existing mockup.

Verdicts live only on Capabilities. An Evaluation shows its Pass Rate and Trials, never a Verdict.

## 5. Run configuration

- **Candidate:** any model of any configured provider. Customize edits temperature, top_p, top_k, repeat_penalty and num_ctx, each only where the provider honors it; otherwise the field is greyed with the reason. Provider behavior: Ollama honors all; OpenAI-family honors temperature and top_p, takes seed best-effort and has no top_k; Anthropic has no seed, and newer Claude models reject non-default sampling.
- **Defaults** are the model's configured settings. Unset values are recorded as "server default". The Run records the values actually sent.
- **Seed:** varied per Trial. It is not part of Candidate identity.
- **Candidate identity:** provider name, model id, and the sent values of the five parameters. Base URL and seed are excluded.
- **Trials:** default 3, range 1 to 10. The Reproducible preset is temperature 0, a fixed seed and 1 Trial, for debugging a failing Scenario.
- **Errored Trials:** a timeout, dropped connection, rate limit or rejected parameter is retried once; if still errored, the Trial is neither pass nor fail and is excluded from the Pass Rate.

## 6. Judge

- A judge-scored Scenario is answered as a **Rubric**: yes/no criteria, each with a one-line reason. It passes when every criterion passes unless it sets a lower minimum. This replaces the dev 0 to 10 score for user Evaluations.
- The Judge always runs at temperature 0.
- **Default Judge**, in order: the app's default chat model if it differs from the Candidate; else another configured model; else the Candidate itself with a notice.
- **Self-judging** means the same provider name and model id as the Candidate. It shows a non-blocking bias warning.
- The pre-run card states where the Judge runs and its cost. "No judge" is selectable: judge-scored Capabilities become Not assessed and no Recommendation is given.
- Judge failures are errored Trials.
- **Judge Check:** before a Judge is first used, or when the user presses "Check this Judge" beside the picker, a built-in check runs about six fixed Statement and answer pairs with known correct verdicts (three that must pass, three that must fail) through the same Rubric path. It needs no Candidate and its input is fixed text. The result is cached per Judge identity (provider, model, the five sampling values) and shown as "Agreed on N of 6 known answers". Below a placeholder threshold (5 of 6) it shows a warning; it never blocks a Run. A Report records the Judge Check result its Run used. Reason: a weak local Judge can return well-formed but wrong verdicts, and a Report would look authoritative; the first real runs showed a local Judge returning valid structured verdicts but gave no evidence of how often they are right.
- The Judge is warmed up with one untimed call before its first scored call, like a Candidate (§6a).
- A differing Judge breaks pooling and appears as a changed field in Compare.
- Verdicts are read-only in v1. Re-scoring stored Trials with another Judge is deferred (§14).

## 6a. Run lifecycle and capacity (continues §6 on the Judge)

- Evaluation requests use the existing `async` lane of the provider queue. Chat (`sync`) always drains first and nothing in flight is preempted. No new lane.
- The Judge goes through its own provider's gate. A Run holds at most one slot at a time and issues one request at a time, so it cannot starve chat.
- One Run executes at a time across the app. A Batch's Runs go in sequence; further Batches wait as `queued` and can be cancelled. Starting a check while one runs says so, with a link.
- **Run Status:** queued, running, complete, stopped, interrupted.
- **Stop** is one immediate action on the Batch. It aborts the in-flight request and keeps finished Trials. Capabilities without all Evaluations complete become Not assessed, so no Recommendation. There is no resume; running again starts a new Batch.
- **Restart:** on boot, any `running` or `queued` Run becomes `interrupted`. No auto-resume, because that could spend money on a paid provider unprompted. The partial Report shows an "Interrupted by restart" banner and a Run again button.
- **Failures:** per-request timeout (placeholder: 120s hosted, 300s local), one retry, then errored. Before its first Trial each Candidate gets one untimed warm-up call that is not counted: first eval runs showed local models taking 134-141s on the first call (cold load), which would otherwise time out a working model. Three consecutive provider-level failures (unreachable, auth) stop the Batch as `stopped` with the reason shown.
- **Progress:** per Capability and per Evaluation (Trials done of total, live pass tally, elapsed, current Evaluation), and "Waiting for <provider>" when gated.

## 7. Cost and safeguards

- A model is **paid** when it has `inputPricePerM` or `outputPricePerM` configured in provider settings (already used by usage tracking). A hosted provider with no price is "cost unknown"; local providers are free. No new setting.
- **Cost Estimate** before start: exact call counts (Scenarios x Trials for the Candidate, plus Judge calls for judge-scored Scenarios) and a labelled money range per role from configured prices, prompt lengths and an output ceiling. "Cost unknown" shows calls only. The estimate also shows a rough duration (call count times the Candidate's prior latencies when known); first local runs took 2-5 minutes per 7 Scenarios per Trial.
- **Confirmation:** no hard cap in v1. At or below the threshold (placeholder $1.00, in config) the Batch starts in one click. Above it, or when cost is unknown on a hosted provider, the button reads "Run (about $X)" and needs a second click. The server enforces this (§10).
- **Spend guard:** if actual spend exceeds twice the top of the estimate, the Batch stops itself as `stopped` with the reason shown, keeping finished Trials.
- **No usage reported:** tokens show "not reported", cost a dash, the spend guard is skipped, the Report notes cost is incomplete. The Run is never blocked.
- **Reporting:** a Report shows total cost split into Candidate and Judge, and tokens per Trial where reported. Each Leaderboard row shows its latest Report's cost. Cost never feeds a Verdict, Fit Score or Recommendation.

## 8. Results, Leaderboard, Compare

- A **Leaderboard row** is one Candidate. It shows the Candidate's latest complete Report (every Capability assessed). Partial Reports (stopped, interrupted, "No judge") never replace a complete one; they appear under recent Reports tagged Partial. A Candidate with only partial Reports shows as Incomplete.
- **Pooling:** Runs form one Report only with the same Setup Key (§9): same Candidate, Judge, Evaluation Content Hash and Skill Content Hash. Otherwise they are separate Reports.
- **Catalog changes:** a **Catalog Version** is stamped on every Run. Older-version rows stay, tagged "older catalog" and sorted below current ones. They are never re-queued automatically; Run again refreshes. This is not app-version "outdated" marking.
- **Regression callout:** the newest complete Report against the previous complete Report of the same Candidate with the same Judge and Catalog Version. It flags a Capability whose Verdict dropped a band or whose Pass Rate fell by more than 10 points (placeholder), and names what changed in the setup. With no qualifying earlier Report there is no callout.
- **Compare** takes any two Reports. It shows Recommendation and Fit Score side by side, per-Capability Pass Rate and Verdict with deltas, and a Setup differences strip (model, each sampling value, Judge, Catalog Version, skill hash, Trial count). If the Judge or Catalog Version differs it still opens, with a "not directly comparable" warning. Drill-down reaches the Scenarios that flipped.
- **Deciding what to change:** the Report shows per-Capability Verdict, Pass Rate and errored count; the failing Scenarios with the response and the Judge's criteria; tokens per second, latency and cost; and a rule-generated sentence naming the weakest Capability and a possible lever. It suggests and never applies. "Use these settings in Providers" opens Providers pre-filled, with no silent write.
- **Retention:** no automatic expiry. Users can delete a Report or a Leaderboard row, with a confirmation. A Trial keeps its prompt, response, result and the Judge's per-criterion reasons.

## 9. Storage

- New tables in the existing `EvaluationsStore` (one migration, next free version; check every `MIGRATIONS` array in the repo before picking the number). The dev `eval_runs` and `eval_results` tables are untouched and keep serving the CLI.
- **Run Batch:** one user click. Holds the Candidate, Judge, Cost Estimate and its confirmation, overall status and stop reason.
- **Evaluation Run record**, typed columns and no option bag: Run, Batch and Evaluation ids (a Built-In id, or a skill name plus a Custom Evaluation id); Candidate provider name, model id and the five sampling values as nullable columns (null means server default); Judge provider and model, or null; Trial count; Setup Key; Evaluation Content Hash, Skill Content Hash (nullable) and Catalog Version; status; a typed stop reason (user, repeated provider failures, runaway spend, interrupted by restart); start and end; the Cost Estimate (call counts and a low/high range per role).
- **Trial record:** Run, Scenario id, Trial number, seed, result (passed, failed, errored), prompt as sent, response, per-Check results as schema-validated typed JSON including the Judge's reasons, tool calls made, tokens in and out and actual cost where reported, latency, error message. Written as each Trial finishes, so a crash loses at most the one in flight.
- **Setup Key:** one pure function over Candidate identity, Judge (provider name and model id, or none), Evaluation Content Hash and Skill Content Hash. It is computed when the Run is created and stored indexed. Pooling, Compare, the regression callout and delete all group by it. A Leaderboard row is keyed by Candidate identity alone.
- **Reports and the Leaderboard are queries**, never stored.
- **Settings:** an `evaluations` config section: confirmation threshold ($1.00), default Trial count (3), request timeout (120s hosted, 300s local), default Judge preference. Per-Run choices ride on the start request and are recorded on the Run.
- **Catalog stores:**
  - Built-In Evaluations are checked-in files (for example `evaluations/builtin/*.yaml`), separate from `suites/`, validated at boot against the Scenario schema and carrying the Catalog Version.
  - Custom cases for a built-in skill live in a small table keyed by skill name, validated by the same typed case schema as `evals.json`.
  - A user's own skill keeps its cases in its own `evals.json`.

## 10. API

All under `/api/v1`. Handlers are plain Express-agnostic functions (typed arguments in, a result out), with thin routes, per the repo's testing rules.

| Purpose                                                                             | Route                                                          |
| ----------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| List Evaluations (Built-In, plus Custom per skill), with Capability and case counts | `GET /evaluations`                                             |
| Preview a Cost Estimate, no side effects                                            | `POST /evaluation-estimates`                                   |
| Start a Batch                                                                       | `POST /evaluation-batches`                                     |
| Batch state, with its Runs                                                          | `GET /evaluation-batches/:id`                                  |
| Live progress (SSE)                                                                 | `GET /evaluation-batches/:id/events`                           |
| Stop                                                                                | `POST /evaluation-batches/:id/stop`                            |
| Leaderboard                                                                         | `GET /evaluation-leaderboard`                                  |
| List Reports, or one Report by Setup Key                                            | `GET /evaluation-reports`, `GET /evaluation-reports/:setupKey` |
| Compare two Reports                                                                 | `GET /evaluation-compare?a=&b=`                                |
| Delete a Report                                                                     | `DELETE /evaluation-reports/:setupKey`                         |
| Delete a Candidate's rows                                                           | `DELETE /evaluation-candidates/:candidateKey`                  |
| A skill's Custom Evaluation                                                         | the existing skills evals routes, extended for typed `checks`  |

- **Start flow:** estimate and start are separate calls. `POST /evaluation-batches` returns `409 confirmation_required` when the estimate is over the threshold, or cost is unknown on a hosted provider, and the request lacks `confirmed: true`. The server enforces it.
- **Progress:** persist first, then emit. After each Trial is written the server sends `trial_finished` with the Run's and Batch's counts. Other events: `run_started`, `run_finished`, `waiting`, `batch_finished` with the final status. A client gets a state snapshot on connect, with no replay. Same pattern as the existing `provider_wait` stream.
- **Delete:** a Report deletes every Run (and Trials) with its Setup Key; a Leaderboard row deletes every Run for the Candidate. `409` if any is queued or running (Stop first). A Batch left with no Runs is removed. No soft delete.

## 11. Skill Evaluations

- **How a skill reaches the Candidate:** every skill Scenario runs with the harness system prompt and the skill loaded exactly as typing `/<skill>` does today (the real expansion code, with the skill's gated tools made visible), in one turn. Tools are offered but never executed; the Judge sees the reply and any tool calls made. Skill discovery (the model finding and choosing the skill) is not tested in v1.
- **Store:** `evals.json` stays the single store, edited in the skill's Evals tab. It is converted in memory to Scenarios at Run start: ids become strings and a purpose is generated. `expected_output` is shown to the Judge as "what a good answer looks like" and is not itself a Check.
- **Checks:**
  - **Statement** (default): a plain sentence the Judge answers yes or no, with a reason.
  - **Contains / doesn't contain text**, **calls / doesn't call a tool**: scored in code, no Judge needed.
  - **Matches a pattern** (regex) and tool-argument conditions: behind Advanced.
  - "Similar to this example" is out of v1 (it needs an embedding model).
- **File format:** `assertions` keeps meaning Statements, so existing files work unchanged. A new optional typed `checks` list holds the other kinds (`contains`, `not_contains`, `calls_tool`, `not_calls_tool`, `matches`), each a properly typed entry and not an option bag. This is one additive change to the skills-manager `EvalCase` type; old tools that ignore `checks` still read the file.
- **Scoring:** a Scenario passes when every Check passes, with per-Check results shown. A Scenario with a Statement and no Judge is not scored, so that Evaluation is Not assessed.
- **Files:** plain-text files up to a size cap are inlined into the prompt as fenced blocks labelled by filename, in listed order. A missing, binary or oversized file makes that Scenario errored with a message. Binary and image inputs are out of v1.
- **Built-in skills:** a user can add a Custom Evaluation to a built-in skill. The shipped Built-In Evaluation stays read-only; the user's sits beneath it with its own Add case. They run and report separately.
- **Hashes:** the Skill Content Hash covers the exact expanded skill text the model receives (SKILL.md body and the listed file index) plus gated tool names, and excludes `evals.json`. The Evaluation Content Hash covers the Evaluation's cases; for a Built-In it stands in for the Catalog Version, and for a Custom it stops an edited Evaluation pooling with old Runs. A result is marked "skill changed since this run" when the hash differs.
- **Baseline:** v1 runs with the skill only.

**Authoring UX** (prototype screens 6 to 6e):

- Default path: "What the user says" and "The response should" with one sentence per line. A short intro teaches the Judge in place. "A good answer looks like" and attached files are collapsed under "Optional".
- Progressive disclosure: "+ Add another kind of check" opens the menu of other kinds, each labelled whether it needs a Judge. Regex and tool-argument conditions sit under Advanced. A file with only `assertions` strings opens as Statements.
- From a chat: an "Add to a skill's evals" action on a response opens a dialog pre-filled with the skill, the user message (secrets masked) and the response as "a good answer looks like". It writes straight into the skill's Custom Evaluation and runs nothing, unlike Eval Export's downloaded YAML. A "Suggest statements" button asks the Judge to draft Statements for the user to edit.
- A short case title is generated from the prompt and can be renamed.
- Run lives only on the skill's Evals tab: model under test, Judge, a call-count line, then results per case and per check across Trials, with the Judge's reason for a failed Trial. No second entry from the Evaluations page.

## 12. Code structure

- The scoring path already exists: `executeScenario` in `lib/evaluations` runs one Scenario once and is what the dev runner calls for each Scenario. A thin exported `runScenario` wraps it for the orchestrator and returns the provider-reported token usage alongside the result. Built-In Evaluations are ordinary dev-type Scenarios scored this way.
- A skill Scenario has mixed Checks that fit no single dev Scenario type, so it has its own small `runSkillScenario` that loads the skill like `/<skill>`, scores typed Checks in code, and sends Statements to the Judge. The dev `Scenario` union is not extended.
- Judge scoring in Rubric mode is a new executor (`runRubricJudge`), selected by an optional `criteria` list on an `llm-judge` Scenario. The 0-10 path is unchanged.
- The API owns orchestration: the queue lane, one-at-a-time Runs, persistence, SSE, Stop, boot recovery, estimates and the spend guard.
- Composition over customization (root `AGENTS.md`): the Setup Key function, the Verdict rules and the Cost Estimate are small separate units that the orchestrator composes; none is a configuration-driven generic.
- UI follows `ui/AGENTS.md`: `@preact/signals`, page folder under `pages/`, shared presentational pieces in `components/`.

## 13. Placeholder values (must be calibrated)

These need real runs against real models, which only the user can do (root `AGENTS.md`, EDD rule 5). Until then they are placeholders and must not be reported as validated:

- Verdict bands on pooled Pass Rate: Works well at 90% or more, Unreliable from 50% to 89%, Doesn't work below 50%.
- The Built-In Evaluation list per Capability and the Scenarios seeded into each. Seeded (six Evaluations, 9 to 16 Scenarios per Capability, copied from the developer suites), but never run by the author.
- Capability Weights and Role Floors for Full Agent and Sub-Agent.
- Regression callout threshold: 10 points.
- Judge Check: the six fixed pairs and the 5-of-6 warning threshold; to be set from real runs against Anthropic, Ornith and Lemonade as Judges.
- Confirmation threshold $1.00; spend guard at 2x the estimate's top; request timeout 120s hosted / 300s local; default 3 Trials.

Calibration is the user's step: author the Built-In Evaluations (each LLM-facing Scenario needs a run, per EDD), run them against several known-good and known-poor models, and set the numbers so the Recommendations match the user's judgment of those models. The commands are `npm run eval -- --suite <id> --model <provider> --judge-model <provider>` for the seed Scenarios; the user-facing Runs go through the new UI once built.

## 14. Deferred (not in v1)

- Re-scoring stored Trials with a different Judge (a later teaching and calibration feature).
- Skill checks beyond v1: "similar to this example", skill discovery, and a without-skill baseline run.
- Docs and onboarding material beyond the in-context teaching in §3 (user docs should be written alongside implementation).
- Everything under "Out of scope" in §1.

## 15. Decision record

Each decision lives in one ticket; this spec gathers them.

- Vocabulary and mental model: issue 491.
- Research on skills in the runner: issue 500. Research on per-run provider parameters: issue 501.
- Capability verdict model and built-in evals: issue 492.
- Progressive-disclosure UX: issue 493.
- Run configuration, sampling and repeats: issue 494.
- Judge in the user flow: issue 495.
- Run lifecycle and capacity: issue 496.
- Results, history and comparison: issue 497.
- Skill eval model: issue 498.
- Skill eval authoring UX: issue 499.
- Cost and safeguards for paid providers: issue 508.
- API surface and storage: issue 509.

All issues are in `tkottke90/amazing-hashbrown`; the map is issue 490.
