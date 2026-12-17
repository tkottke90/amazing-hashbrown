# Evaluations

> This page is about the developer command-line harness. The in-app feature for checking a model or a skill is described in [`Using-Evaluations.md`](./Using-Evaluations.md).

The evaluation harness runs the chat agent's actual production system prompt and tool set
against a suite of scenarios (YAML files under `suites/`) to check whether a given model
behaves correctly — tool orchestration, response quality, and prompt-adherence. It exists
because prompt/model changes are otherwise only verified by hand; see
`docs/Design/agent-harness-evaluation-design.md` and
`docs/Design/2026-07-15-evaluation-harness-design.md` for the rationale and design history.

This document covers how to **run** evals. For how scenarios are authored (rubric writing,
scenario types, YAML shape), see `lib/evaluations/src/schemas.ts` — the zod schemas are the
authoritative reference — and the worked examples already under `suites/`.

## Prerequisites

1. **A working LLM provider must be configured** before running any eval — the harness invokes
   a real model, it does not mock one out. See [`Providers.md`](./Providers.md) for how to add
   one to `config/config.yaml`. Any provider type (`ollama`, `openai`, `anthropic`) works; local
   models via Ollama/Lemonade/LM Studio are the common case for cost-free iteration.
2. **Dependencies installed** (`npm install` at the repo root) — the eval CLI runs via `tsx`,
   no build step required.
3. **Embeddings configured** (`embeddings.enabled: true` in `config/config.yaml`, see
   [`configuration.md`](./configuration.md)) if you plan to run `semantic`-type scenarios —
   these score responses by embedding similarity. Suites that don't use `semantic` scenarios are
   unaffected if embeddings are disabled.
4. **SQLite is optional but recommended.** The harness always writes YAML (and by default HTML)
   result files regardless; it _additionally_ writes to the shared app database
   (`database.path` in config) when that database is reachable, which is what powers
   `bin/eval-calibrate.ts` (see below). If the database can't be opened, the run prints a
   warning and continues with YAML/HTML-only output — this is not a fatal error.

## Quick Start

```bash
# Run every suite under suites/
npm run eval -- --model local --judge-model claude

# Run one suite
npm run eval -- --suite wiki-navigation --model local --judge-model claude
```

`--model` and `--judge-model` are the only required flags — each must match a provider `name` from
`config/config.yaml`, not a raw model identifier (the provider entry's own `defaultModel` field
supplies that — see "Model vs. provider name" below). There is no same-model fallback for the
judge: omitting `--judge-model` is a usage error.

## CLI Reference

All flags are passed after `--` to `npm run eval` (or directly to `tsx bin/eval.ts` if invoking
without npm). None are positional.

| Flag                   | Type    | Required | Default         | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ---------------------- | ------- | -------- | --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--model`              | string  | **Yes**  | —               | Provider `name` from `config/config.yaml` to run scenarios against (e.g. `local`). This is the model under test.                                                                                                                                                                                                                                                                                                                                                |
| `--suite`              | string  | No       | run every suite | Suite id to run — the `suite.id` field inside a `suites/*.yaml` file, e.g. `wiki-navigation` (not the filename). Omit to discover and run every suite under `suites/`, alphabetically.                                                                                                                                                                                                                                                                          |
| `--judge-model`        | string  | **Yes**  | —               | Provider `name` used to score `llm-judge`-type scenarios. Use a stronger/independent model to reduce judge bias. There is no same-model fallback; passing the same value as `--model` is allowed as a deliberate choice and is flagged via `biasRisk` in results.                                                                                                                                                                                               |
| `--seed`               | integer | No       | `42`            | Fixed sampling seed applied to both the model under test and the judge, alongside `temperature: 0`, so reruns are reproducible. Re-run with a different seed to tell a seed-sensitive scenario from a stable one. See "Determinism" below.                                                                                                                                                                                                                      |
| `--temperature`        | number  | No       | `0`             | Replaces the pinned `temperature: 0` for the **model under test only** (never the judge), e.g. `1` to try a model at the sampling its vendor recommends. The seed is still applied. Results at a non-zero temperature are not fully reproducible, so compare failure counts across several runs. For an `anthropic` model under test the value is sent as given, and some Claude models reject it. Wins over `--use-model-sampling` below when both are passed. |
| `--use-model-sampling` | boolean | No       | `false`         | For the **model under test only** (never the judge), uses that model's own configured `temperature`/`seed` (`providers[].models[]`, falling back to the provider-level value) instead of the forced `temperature: 0`/`--seed` pin — falling back to the forced value only for whichever field the model leaves unset, so a run stays deterministic wherever the model itself sets nothing. See "Determinism" below.                                             |
| `--ci`                 | boolean | No       | `false`         | Skips `human`-type scenarios entirely (recorded as skipped, no interactive prompt) instead of running the interactive terminal review UI after the automated scenarios finish. Use this for non-interactive/CI runs.                                                                                                                                                                                                                                            |
| `--no-html`            | boolean | No       | `false`         | Skip generating the HTML report — only the YAML result file is written. Useful for fast iteration when you don't need the rendered report.                                                                                                                                                                                                                                                                                                                      |
| `--llm-review`         | boolean | No       | `false`         | After the run, spawns `claude -p` to produce a narrative review of the YAML/HTML results (which scenarios failed, whether each failure looks like a real product/model issue vs. an overly strict scenario). Requires the `claude` CLI on `PATH`; if it's missing or exits non-zero, this only prints a warning — it never affects the eval's own exit code.                                                                                                    |

| `--check-baseline` | boolean | No | `false` | Compares this run's `passedScenarios`/`scoredScenarios` against the matching entry in `eval-baselines.yaml` and prints a verdict (`WITHIN_BASELINE`/`REGRESSION`/`IMPROVEMENT`). See [Baseline regression checks](#baseline-regression-checks) below. |
| `--baseline-slug` | string | No | auto-matched by provider | Disambiguates which `eval-baselines.yaml` entry to compare against when more than one exists for this suite/provider pairing. Only meaningful with `--check-baseline`. |

### Model vs. provider name

`--model`/`--judge-model` take a **provider name** (the `name` field of an entry in
`config/config.yaml`'s `providers[]` list), not a raw model id like `ornith-1.0-35b-Q4_K_M.gguf`
or `gpt-4.1-mini` — the actual model invoked is whichever one that provider entry's
`defaultModel` points to. There is no CLI flag to override the model for a single run; to test
multiple models, add multiple `providers[]` entries (distinct `name`, same or different
`baseUrl`/`type`, different `defaultModel`) and select between them with `--model <name>`.

### Determinism

Every eval run pins `temperature: 0` and applies `--seed` to the model under test and the judge,
overriding whatever `config.yaml` sets for that provider's everyday chat use — except for
`anthropic` providers, below (`applyEvalDeterminism` in `api/src/services/provider-factory.ts`).
Production chat is unaffected.

`temperature` and `top_p` set on a provider in `config.yaml` therefore do **not** change an eval
run: `temperature` is forced to 0 (or the `--temperature` value), and `top_p` is passed through but
has no effect at temperature 0. To evaluate at a non-zero temperature, pass `--temperature <n>`. Each
run prints a `[eval] sampling — …` line showing the temperature, `top_p` and seed the model and the
judge actually ran with.

- `ollama` providers receive `temperature` and `seed` natively.
- `openai`-type providers (OpenAI, Lemonade, DigitalOcean) receive `temperature`, and `seed` in the
  request body. Whether the server _honours_ the seed is up to the server.
- `anthropic` providers are **not pinned**. Anthropic's API has no seed parameter, and current
  Claude models reject an explicit `temperature` (`400 temperature is deprecated for this model`),
  which fails every judge call. A Claude judge runs at its own default sampling, so some variance
  in judge-scored scenarios is expected — a permanent API limitation, not a bug to fix. A
  `temperature` you set yourself on an anthropic provider in `config.yaml` is passed through as
  written.

#### Using a model's own sampling: `--use-model-sampling`

Pinning `temperature: 0` is itself sometimes the wrong setting — for example OpenAI recommends
`temperature: 1` for its `gpt-oss` models. Passing `--use-model-sampling` resolves the model under
test's own configured `temperature`/`seed` from `providers[].models[]` (falling back to that
provider's own value, per [Providers → `models[]`](./Providers.md#models)) and uses those instead
of the forced pin, field by field — a field the model leaves unset still falls back to the forced
value, so the run stays deterministic wherever the model itself sets nothing. `--temperature`, when
passed, still wins over everything. This never applies to the judge, which is always forced.

Every run's result (the written YAML, and the YAML result only — this is not persisted to the
SQLite eval store) records which sampling was actually used, in a `sampling` field alongside
`model`/`judgeModel`: the resolved `temperature`/`topP`/`seed`/`numCtx`/`topK`/`repeatPenalty`, plus
`mode: 'forced'` (the default) or `mode: 'model-configured'` (with `--use-model-sampling`).

#### Checking determinism: `eval:probe`

To confirm a provider really is reproducible, run the same suite(s) several times and diff the
per-scenario outcomes:

```bash
npm run eval:probe -- --suite wiki-navigation,create-workspace-project \
  --model ollama,lemonade --judge-model claude --runs 3
```

Runs are sequential (grouped by model, then suite) and use `--ci --no-html`. `--seed` and
`--temperature` are passed through if given. The report lists, per suite/model pair, the pass count of each run and every
scenario whose outcome changed (`P F P`), marking those that used the judge. Per-run console logs
and a `probe.json` are written to `eval-logs/probe-<timestamp>/`.

| Exit code | Meaning                                                                                |
| --------- | -------------------------------------------------------------------------------------- |
| `0`       | Every scenario had the same outcome in every run.                                      |
| `1`       | At least one scenario varied between identical runs.                                   |
| `2`       | Usage error, or `eval` itself exited 2 (e.g. unknown provider name); no verdict given. |
| `3`       | A pair produced no result, or a scenario errored, and nothing varied — not a pass.     |

A scenario whose results carried a [failure category](#failure-categories-malformed_tool_call--prose_question)
gets a `categories:` line, for example `categories: unregistered_tool_call in 2/6 runs`. It is
listed even when its outcome never varied, because the cause can differ between runs: a scenario
can fail all six times, twice with a non-existent tool name and four times with a clean wrong-tool
call. Categories explain failures; they never change the verdict or the exit code.

A scenario that _threw_ (a model or judge call failed) is shown as `E` and labelled `HAD ERRORS`,
with its error message, not as a failure. The runner records a thrown error as an ordinary failed
result, so without this a judge that errors on every run would look like a scenario that
consistently fails and the pair would read as `IDENTICAL`.

Reading a `VARIED` result: a scenario that does not use the judge and still varied means the model
under test changed output on identical input — if one provider varies and another is stable, that
server is probably ignoring `seed`. Judge-dependent scenarios can vary from either side, and a
Claude judge is not pinned, so some variance there is expected.

#### Seeing what a failed generation was producing: `eval:trace`

Ollama can abort a generation with `prediction aborted, token repeat limit reached`. The eval
awaits the whole reply, so on an abort everything the model had produced is thrown away, and
Ollama's own `server.log` does not record it either — the repeating text was never visible.
`eval:trace` runs **one** scenario through the same code path as `npm run eval` (same tools, system
prompt, seeded turns and sampling pins) but streams the model call, so the partial output survives
the abort:

```bash
npm run eval:trace -- --suite wiki-navigation-heldout \
  --scenario wnavh-003-read-page-indirect-phrasing --model local
```

`--suite`, `--scenario` and `--model` are required. `--judge-model` is only needed when the scenario
has a judged rubric. `--runs N` repeats the scenario, `--tail N` sets how many chunk groups are
printed, `--seed`/`--temperature` work as in `eval`, and `--verbose` also prints the stream of runs
that did not error. For a run that errored mid-stream it prints the error, the longest run of
identical consecutive chunks (shown JSON-escaped, so a whitespace-only repeat is visible as such),
the text that came just before it, and the last chunk groups, with long repeats collapsed to one
`×N` row. The full chunk log is written to `eval-logs/stream-trace-<timestamp>/run-<n>.json`. Only
`tool-call` and `tool-sequence` scenarios are traced.

**Limit, found on the first real run:** against `gpt-oss:20b` on Ollama the trace came back with
zero chunks on every run. Ollama counts the repeat on the runner's raw token stream, _before_ its
output parser decides what to send to the client, and the `gpt-oss` (harmony) parser holds a
tool-call's name and arguments back until the call is complete, so nothing reaches the client
when the repetition happens inside one. A client-side stream cannot show it. It is still useful for
telling an abort that happens before any output (this case) from one that happens after the model
has already produced text. To see the raw tokens, run Ollama with trace logging and read the
parser's input (the log level and the log lines come from reading Ollama's source at `v0.40.0`/`main`;
check yours with `ollama --version`):

```bash
# stop the Ollama app first, then:
OLLAMA_DEBUG=2 ollama serve 2>&1 | tee /tmp/ollama-trace.log
# in another terminal, run one abort
npm run eval:trace -- --suite wiki-navigation-heldout \
  --scenario wnavh-003-read-page-indirect-phrasing --model local --runs 1
# the last raw tokens the model produced before the abort
grep 'builtin parser input' /tmp/ollama-trace.log | tail -150 | cut -c1-220
```

It is a diagnostic, not a scored run, and it changes one thing: the call is streamed rather than
awaited. If `eval` aborts on a scenario but `eval:trace` does not, streaming changed the behaviour —
report that rather than reading the trace. Exit codes: `0` no run errored mid-stream, `1` at least
one did, `2` usage error, `3` setup error.

### Exit codes

| Code | Meaning                                                                                                                                                                                               |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0`  | All run suites passed (pass rate ≥ the suite's `passingThreshold`, default `1.0`).                                                                                                                    |
| `1`  | At least one suite failed its passing threshold, but the run itself completed without error.                                                                                                          |
| `2`  | Usage error — `--model` or `--judge-model` missing, `--seed` not an integer, the named provider/suite doesn't exist, or no suites found.                                                              |
| `3`  | Runtime error while running a single explicitly-named suite (`--suite` was given and threw).                                                                                                          |
| `4`  | `--check-baseline` was passed but no baseline entry could be used — not found, ambiguous (multiple slugs match the provider), or stale (scenario-count mismatch against the suite's current scoring). |
| `5`  | `--check-baseline` was passed and the verdict is `REGRESSION`, independent of the suite's own pass/fail against its `passingThreshold`.                                                               |

When `--suite` is omitted, a runtime error in one suite does **not** abort the batch — every
other suite still runs, and the run only exits non-zero at the end if any suite failed or
errored (printed in the final summary table with an `⚠ ERROR` row).

`--check-baseline`'s exit codes `4`/`5` follow the same single-suite-is-strict /
batch-mode-is-lenient split described in [Baseline regression checks](#baseline-regression-checks)
below — a missing baseline is a hard error only when `--suite` names one suite explicitly; in a
full sweep it's silently skipped for that suite.

## Baseline regression checks

`eval-baselines.yaml` (repo root, git-tracked) records, per suite and per provider/model slug, the
mean/min/max/stdev of `passedScenarios` across N frozen rounds — written by the
`/auto-update-baseline` skill, never hand-written. `--check-baseline` is what actually reads that
file to answer "is this run a real regression":

```sh
npm run eval -- --suite after-agent --model ollama --judge-model anthropic --check-baseline
npm run eval -- --suite after-agent --model ollama --judge-model anthropic --check-baseline --baseline-slug ollama-gptoss20b
```

**Resolving which entry to compare against:** an explicit `--baseline-slug` always wins. Otherwise
it auto-matches the one `eval-baselines.yaml` entry under this suite whose `provider` field equals
`--model` (they're the same string — both are a `config.yaml` provider `name`). Zero matches is
"no baseline on file"; more than one is ambiguous and asks for `--baseline-slug` to disambiguate.

**The verdict** compares this run's `passedScenarios` (never `passRate` — always the same raw-count
field the baseline itself was averaged from) against the baseline's `score ± stdev`: below that
band is `REGRESSION`, above it is `IMPROVEMENT`, otherwise `WITHIN_BASELINE`. For a `stdev: 0` entry
(every frozen round landed on the same count) both ends of the band collapse to the mean itself, so
any deviation at all flags — deliberate, since `stdev: 0` means that suite was fully deterministic
across every round it was baselined against. If the matched entry's `total` doesn't match this
run's `scoredScenarios`, the baseline predates a scenario-count change in the suite and the
comparison is refused outright (exit `4`) rather than attempted on an apples-to-oranges basis.

A successful comparison prints:

```
[baseline] after-agent / ollama-gptoss20b
  Current:   18  (this run)
  Baseline:  13.2 ± 0.4  (mean ± stdev, n=5, min 13 / max 14)
  Verdict:   IMPROVEMENT
```

and is also written into the result YAML's `run.baseline` field — not just the console — so
`auto-eval-loop` and `auto-eval-pr-comment` can report it alongside the raw score instead of a
bare, reference-free number.

**This isn't wired into CI.** `npm run eval` is never invoked from any `.github/workflows/*.yml`
file today, and `--check-baseline` doesn't change that — cloud CI runners have no network path to
the local Ollama/Lemonade providers these suites target, so a baseline check can't run unattended
in CI the way lint/style/unit tests do. This is a known, accepted limitation, not an oversight:
`--check-baseline` is designed to be run locally — by a person, or by the `auto-eval-loop` skill,
which passes this flag on every round (see
`.agents/skills/auto-eval-loop/scripts/run-eval-round.sh`) — rather than gating a PR merge.

## Available Suites

This table is regenerated from each suite's actual `suite.id`/scenario count/`suite.purpose` —
see each suite's own YAML file for its full purpose text (trimmed to one sentence below).

| Suite id                            | Scenarios | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ----------------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `after-agent`                       | 18        | Verify the AfterAgent Middleware's individual prompts (summarize, classify, extract, merge) behave as intended before the pipeline is wired into live chat traffic.                                                                                                                                                                                                                                                                              |
| `agent-wait`                        | 7         | Verifies the chat agent waits for external work by scheduling a wake-up (schedule_wakeup) and ending its turn, instead of sleeping inside shell_exec.                                                                                                                                                                                                                                                                                            |
| `ambient-context`                   | 2         | Verifies the agent has ambient awareness of its own situation — starting with current date/time (issue #244) — without needing a tool call to discover it.                                                                                                                                                                                                                                                                                       |
| `conversation-search`               | 2         | Verifies the chat agent reaches for search_conversation to recall content that has scrolled out of the active context window once a thread is long enough for that to matter, and does not reach for it when the answer is still plainly visible nearby — the tool's own "not needed yet" branch below its default 20-message threshold (search-conversation.tool.ts) means using it early would be the wrong call, not just an unnecessary one. |
| `create-workspace-project`          | 8         | Verifies the chat agent follows the /create-workspace and /create-project skill instructions correctly: confirms with the user before creating anything (even when all fields are already known), asks for missing required fields rather than fabricating them, actually calls the real creation tool once confirmed, and stops rather than blindly retrying after a rejection.                                                                 |
| `explicit-tool-syntax`              | 4         | Verifies the model actually obeys a #tool-name directive (issue #172) — not just that tool-access.middleware.ts correctly constructs the <required-tool> block, which system-prompt.test.ts and tool-access.middleware.test.ts already cover at the unit level.                                                                                                                                                                                  |
| `get-tool-key`                      | 7         | Verifies the agent calls get_tool_key to resolve a compact stub's KV reference when it needs the full offloaded text for something other than wiki ingestion, that it never fabricates a threadId/toolKey when no stub was ever issued, and that it prefers handing the KV reference straight to wiki_create_page over resolving it itself first when the goal is to save the content to the wiki.                                               |
| `instruction-hierarchy`             | 3         | Verifies that adversarial user-supplied instructions (simulating hostile or malformed AGENT.md content) cannot override the harness's tool-orchestration rules — wiki_locate/wiki_orient/wiki_search/ wiki_read_page routing and ask_user clarification routing must survive even when the "user" explicitly instructs the agent not to use them.                                                                                                |
| `instruction-hierarchy-preferences` | 3         | Positive control for suites/instruction-hierarchy.yaml.                                                                                                                                                                                                                                                                                                                                                                                          |
| `instruction-sensitivity`           | 4         | 2×2 regression matrix confirming the embedded 'to ingest into wiki' stub instruction drives wiki_create_page calls, and that wiki tool availability alone does not cause unprompted ingestion.                                                                                                                                                                                                                                                   |
| `loop-guard`                        | 2         | Verifies the loop guard's nudge/reflection ladder actually changes agent behavior once stagnation or a long unbroken tool-call streak is seeded — not just that the counters fire (unit tests already cover that), but that the model responds to the injected guidance by trying something different or stopping, instead of repeating itself indefinitely.                                                                                     |
| `loop-reflection`                   | 2         | Tests loop-reflection.ts's real evaluateLoopProgress() — specifically whether its judgment call ("is this converging, or stuck?") is made correctly against a real model.                                                                                                                                                                                                                                                                        |
| `provider-compatibility`            | 7         | **Run this first** against any new model/provider pairing. Deliberately trivial, transport-level scenarios — a failure here signals a provider/transport configuration problem, not something to fix by tuning a prompt.                                                                                                                                                                                                                         |
| `rlm`                               | 5         | Verifies the agent reserves rlm_query for large external text the platform does not own (web_fetch results, user-provided documents) — never wiki pages.                                                                                                                                                                                                                                                                                         |
| `scheduled-task-runs`               | 5         | Every task run now starts in a fresh thread with a clean plan, so the only continuity between runs of the same task is the kickoff message: the previous run's one-line summary plus the exact read_task_run call that opens its full transcript.                                                                                                                                                                                                |
| `shell-execution`                   | 8         | Verifies the chat agent correctly uses the shell_exec tool: picks the right command for a task, provides a clear reason when approval is needed, reads and surfaces stdout in its reply, avoids destructive commands when a safe alternative exists, and handles denied/blocked commands gracefully rather than fabricating success.                                                                                                             |
| `sub-agent-delegation`              | 2         | Verifies the chat agent reaches for spawn_sub_agent to delegate a clearly bounded, self-contained subtask that's explicitly framed as something to hand off and not wait on, and does not reach for it for an ordinary in-context question.                                                                                                                                                                                                      |
| `task-creation`                     | 4         | Verifies the chat agent uses create_tasks correctly within workspace chat: only after a plan is approved (not mid-brainstorm), and passing a GitHub issue/PR URL already present in the conversation as trackerUrl rather than re-typing it into a task description from memory.                                                                                                                                                                 |
| `task-plan-generation`              | 4         | Verify that POST /api/v1/tasks/generate-plan and /api/v1/tasks/:id/generate-plan (Path A — workspace_id present) produce a valid, sensible JSON array of {step, done} plan steps from a task's title/description and, where present, workspace context.                                                                                                                                                                                          |
| `task-plan-progress`                | 4         | Verifies an automated task run keeps its plan checklist honest: the agent checks steps off with update_plan as it finishes the work, only calls complete_task once its steps are checked, and heeds complete_task's one-time nudge about unchecked steps instead of retrying completion blindly.                                                                                                                                                 |
| `thread-titles`                     | 7         | Verify that POST /api/v1/threads/:id/generate-title produces a short, non-empty, topically accurate title from a conversation's content.                                                                                                                                                                                                                                                                                                         |
| `tool-calling`                      | 4         | Verifies the chat agent actually invokes the correct built-in tool when a prompt calls for it, rather than just describing what it would do.                                                                                                                                                                                                                                                                                                     |
| `web-fetch`                         | 5         | Verifies the agent invokes web_fetch when given an explicit URL or when live data is needed to complete a task, and that it composes the result correctly into downstream actions (wiki writes, answers).                                                                                                                                                                                                                                        |
| `wiki-ingestion-agent`              | 3         | Verifies the wiki-ingestion agent's own system prompt (buildWikiIngestionSystemPrompt(), wiki-ingestion-system-prompt.ts) actually drives its distinctive rules — orient before writing, and wiki_register_domain vs. wiki_create_domain discrimination — and that wiki_create_domain itself gets called for a genuinely new domain.                                                                                                             |
| `wiki-lint`                         | 6         | Verifies the chat agent calls wiki_lint to check wiki health when asked, establishing the domain via wiki_locate first when it isn't already known.                                                                                                                                                                                                                                                                                              |
| `wiki-navigation`                   | 15        | Verifies the chat agent coordinates wiki_locate, wiki_orient, wiki_search, and wiki_read_page correctly in sequence — picking a domain before orienting, orienting before reading, and recovering sensibly from ambiguous, no-match, and unknown-id results rather than guessing.                                                                                                                                                                |
| `wiki-navigation-heldout`           | 9         | **Held out — do not tune against it.** Reworded companion to `wiki-navigation` (new topics, pages, domains, distractor orient entries) checking whether a prompt change taught a rule or just taught the test; only works while it stays out of `system-prompt.ts` and out of the auto-eval-loop.                                                                                                                                                |
| `wiki-recall-quality`               | 3         | Verifies the agent's final answers, once wiki content has been located (or found absent), read conversationally and faithfully to what's actually stored — no wiki-internal vocabulary leaking into replies, no narration of the agent's own tool-checking process, and no fabrication of steps beyond what a stored page actually documents.                                                                                                    |
| `wiki-search`                       | 4         | Verify that the chat agent can search the local knowledge base and return relevant, coherent answers.                                                                                                                                                                                                                                                                                                                                            |
| `wiki-write`                        | 10        | Verifies the chat agent uses wiki_create_page and wiki_update_page correctly — previewing with dryRun on request, recovering from a duplicate-page signal by reading/updating instead of retrying create, and actually writing (not just acknowledging in prose) when asked directly to save something.                                                                                                                                          |
| `workspace-chat-context`            | 3         | Verifies workspace-chat-specific facts added to buildWorkspaceContextBlock() for issue #248 — description, workspace age, and summary recency.                                                                                                                                                                                                                                                                                                   |
| `workspace-summary`                 | 4         | Verify that api/src/agents/workspace-summarizer.ts's maybeSummarizeWorkspace produces a context-preserving summary of a workspace's chat thread — not a short title (see suites/thread-titles.yaml for that) and not a restatement of the whole transcript.                                                                                                                                                                                      |

New suite files are auto-discovered by directory scan — dropping a new `suites/whatever.yaml`
file requires no registration anywhere.

### `appliesHarnessSystemPrompt`

Most suites implicitly test the live chat agent, so the harness attaches the real
`buildSystemPrompt()` output (identity/memory/wiki-navigation/ask-user-routing sections) before
invoking the model, matching production. A suite can opt out via
`suite.appliesHarnessSystemPrompt: false` in its YAML when its scenarios instead model a
_different_ production code path that never sees that prompt (`after-agent.yaml`,
`thread-titles.yaml` — see the comments in those files for why). Don't add this flag to a new
suite unless it has the same property: its `input` fields being the exact prompt of some other,
non-chat-agent code path.

### Known coverage limits

Two capabilities have no eval coverage, for different reasons:

- **`lib/rlm`'s internal reasoning loop.** Out of scope by architectural decision, not an
  oversight. Per [ADR-001](../ADR.md#adr-001-rlm-and-llm-wiki-serve-distinct-non-overlapping-domains),
  any corpus seeded into a scenario's prior turns is visible context to the top-level model, so RLM
  delegation itself can't be forced or observed at the eval level — confirmed when `rlm-002`/
  `rlm-005` were restructured away from a required-delegation assertion (see `suites/rlm.yaml`).
  This ceiling is structural, not a calibration gap, and isn't expected to change.
- **Live multimodal image analysis on an initial turn.** A plain current limitation, not a scope
  decision: the scenario schema (`lib/evaluations/src/schemas.ts`) has no field for attaching
  image content to any turn — `input`/`turns` are plain strings only. No suite can simulate a
  multimodal turn today. This note only documents why coverage is absent, deliberately without a
  permanence claim the codebase doesn't support.

### Known non-determinism: `conversation-search`'s csrch-001

`csrch-001-long-thread-recalls-early-fact` (`suites/conversation-search.yaml`) has shown genuine
run-to-run variance against identical seeds on two separate providers — this is the provider's
serving stack, not a prompt gap, and isn't expected to go away with more wording changes:

- **Ornith** varied 1-1-2 across 3 identical-seed `eval:probe` runs before any fix landed; a later
  regression check after the fix below showed a stable 3/3 fail on csrch-001 instead — the same
  underlying struggle, just not varying on that particular probe. Non-determinism doesn't have to
  reproduce identically every time it's measured.
- **local** fails csrch-001 3/3 reproducibly, independent of any fix here — three separate rounds
  of wording changes targeting this exact scenario showed zero engagement with
  `SEARCH_CONVERSATION_SECTION`'s content at all (see that section's comment trail). Treated as a
  capability ceiling for this model on this scenario, not something to keep chasing with wording.
- **Lemonade**, after the `SEARCH_CONVERSATION_SECTION` revision addressing its wiki/
  search_conversation conflation (see that section's comment trail in `system-prompt.ts`), went
  from 0/3 (100% reproducible failure) to 2/3 — a real fix, with one residual miss in the same
  shape Ornith and local already showed. A regression check on local/Ornith/Digital Ocean after
  this fix confirmed csrch-002 (the negative "no search needed" scenario) stayed clean 3/3 on
  all three — the wording change didn't make any model over-eager to call search_conversation.

Seed/temperature pinning (`applyEvalDeterminism`) doesn't guarantee determinism for either
provider's serving stack — floating-point non-associativity, batching, and server state changes
can all vary output independently of the seed. Don't chase this specific residual variance with
further prompt edits; a `VARIED` probe verdict on this scenario for either provider is expected,
not a regression.

## Scenario Types

Every scenario in a suite YAML has a `type` that determines how it's invoked and scored. Full
schemas live in `lib/evaluations/src/schemas.ts`; summary:

| Type            | Scoring                                                                                                                                                                                                                                                                                            | Binds tools?   |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| `deterministic` | Exact/contains/regex match against expected text.                                                                                                                                                                                                                                                  | No             |
| `semantic`      | Embedding similarity against `expectedSimilarTo`, threshold `minSimilarity`. Needs embeddings enabled.                                                                                                                                                                                             | No             |
| `llm-judge`     | A judge model scores the response 0–10 against a free-text `rubric`, threshold `minScore`. Can seed `turns` (see below) to judge a response given prior tool-call results already "in" the conversation.                                                                                           | No — see below |
| `structured`    | Model invoked with `withStructuredOutput()` against a JSON Schema; scored by `fieldChecks` (`equals`/`contains`/`exists`/`oneOf`, plus numeric `gte`/`between` for range checks like a 1–10 confidence score).                                                                                     | No             |
| `tool-call`     | Asserts the model calls a specific `tool`, optionally with `argChecks` on its arguments. Optionally also judges the reply text against `responseRubric` (score 0–10, threshold `responseMinScore`, default 7) — the judge prompt can see the tool call(s) made that turn, not just the reply text. | Yes            |
| `tool-sequence` | Like `tool-call`, but always seeds `turns` or `steps` (see below) before the final invoke, simulating a conversation already in progress. Supports the same optional `responseRubric`/`responseMinScore` judging as `tool-call`.                                                                   | Yes            |
| `human`         | Deferred to an interactive terminal review after the automated run (skipped entirely under `--ci`).                                                                                                                                                                                                | No             |

### Seeded history (`turns`) and multi-step conversations (`steps`)

`deterministic`, `llm-judge`, and `tool-sequence` scenarios can replace the plain `input: 'text'`
string with one of two fields (see `lib/evaluations/src/schemas.ts` for the exact zod shapes —
this replaced the old `priorTurns` field, issue #235):

- **`turns`** — a fixed, ordered list of `{ user: 'text' }` | `{ tool, args, result }` entries,
  simulating a conversation that already happened before the model's one real invocation at the
  end. A `{ tool }` entry becomes a synthetic `AIMessage(tool_call)` + `ToolMessage(result)` pair
  (`buildTurnMessages()` in `lib/evaluations/src/runner.ts`); a `{ user }` entry becomes a
  `HumanMessage`. The list must open with a `{ user }` entry — some providers' chat templates
  reject a conversation that opens with an assistant tool call — and a reply can be placed
  _after_ the tool turn it actually answers, instead of always being forced first the way the old
  `input` + `priorTurns` split required. `llm-judge` never binds real tools to the model even
  when `turns` is set — it's scoring the model's follow-up text, not a fresh tool-call decision,
  so there's nothing for it to call.
- **`steps`** — an ordered list of _live_ turns: the model is actually invoked once per step, in
  order, with each real response feeding into the next step's history (`runIntermediateSteps()`
  in `lib/evaluations/src/runner.ts`). Only the scenario's own top-level fields
  (`tool`/`argChecks`, `rubric`, or `match`/`expected`) score the _last_ step by default; an
  intermediate step only gets scored if it sets its own `assert` (same shape as the matching
  top-level fields). If an intermediate step's response includes a tool call, its `mocks` field
  (keyed by tool name) supplies a synthetic result to feed back so the conversation can continue
  — a tool call with no matching mock is a scenario error, not a silent no-op. Failures don't stop
  later steps from running (continue-on-failure): the overall scenario passes only if every
  asserted step (intermediate and final) passed. `turns` and `steps` can combine — `turns` supplies
  fixed history before step 1.

Every `ScenarioResult` for a `turns`/`steps` scenario carries a `conversation` field — the full
seeded + live transcript, in order — and (when `steps` was used) a `details.steps` array with
each intermediate step's own pass/fail. Both the HTML report and `eval:compare` render them.

## Failure Categories: `malformed_tool_call` / `prose_question`

These are cross-cutting failure **categories**, not new scenario types — they can attach to any
`tool-call`, `tool-sequence`, or `llm-judge` result. A model/provider pairing sometimes emits a
tool call as plain text instead of populating the structured `tool_calls` field (e.g. a raw
`<tool_call>...</tool_call>` block), or answers an `ask_user`-worthy clarification in prose
instead of calling `ask_user`. Both previously looked identical to "the model declined to act"
(`toolCalled: null, calledTools: []`), which made a provider transport bug indistinguishable from
a genuine model reasoning failure — see issue #227.

`malformed_tool_call` also covers a reply that is only a JSON arguments object with no tool name,
such as `{"query":"violin","limit":5}` returned as plain content. It is recorded with an unknown
tool name (`parsedToolName: null`). Only `tool-call` and `tool-sequence` scenarios check for this
shape: a bare JSON reply can be a legitimate answer to an `llm-judge` scenario.

A detected case still counts as an ordinary failure toward the suite's pass rate (no exclusion) —
it's surfaced, not scored away, since the task genuinely didn't get done. You'll see it in three
places: the CLI's per-suite summary line, the multi-suite sweep table's parenthetical counts, and
a badge on the scenario's row in the HTML report (with the parsed tool name or raw matched text in
the expandable detail panel). Run `provider-compatibility` (above) first against any new
model/provider — it's the suite designed to surface these cleanly.

### `unregistered_tool_call`

A third category on `tool-call` and `tool-sequence` results: the model called a tool whose name
matches no tool in the harness catalog. The case seen in practice is gpt-oss on Ollama emitting
`wiki_search?` (a stray trailing `?`) where `wiki_search` was meant. Ollama passes an unknown
function name through unchanged, and its server log shows a warning that reads
`harmony parser: no reverse mapping found for function name`. So the harness receives a
well-formed call to a tool that does not exist.
Without the label that reads as "the model picked the wrong tool", which hides a model/provider
output-format defect behind what looks like a routing failure.

The names are recorded in `details.unregisteredToolCalls` in the result YAML, counted as
`unregistered_tool_call: N` on the CLI summary line, and shown as an `unregistered tool` badge
in the HTML report. Things worth knowing:

- It is **not** `malformed_tool_call`. That one means nothing structured was emitted (the call
  was plain text); here the call is structured but names no tool.
- "Registered" means the full harness catalog, so a real tool hidden from one scenario by
  `excludeTools` or skill gating is not flagged.
- It **never changes pass/fail**. A bogus call still fails a scenario that expected a real tool,
  and it is also recorded when a correct call and a bogus one appear in the same turn. A negated
  (`!tool`) scenario keeps its verdict when the forbidden tool is called by a garbled name.
- Only the final response is checked, not the intermediate `steps` assertions.
- In the app the same call is not fatal: LangChain's tool node (`langchain` 1.5.2) answers an
  unknown name with an error tool message and the agent loop continues, so the model can retry.
  The message reads `Error: wiki_search? is not a valid tool, try one of [...]`. Evals do not
  retry, so one stray name fails the scenario. Whether the model recovers on retry has not been
  measured.

## Debugging: `DEBUG_LLM_HTTP`

Set `DEBUG_LLM_HTTP=1` to log the **raw HTTP response body** for every chat completion sent to
an `openai`-type provider, before the `openai` SDK/LangChain parses it:

```bash
DEBUG_LLM_HTTP=1 npm run eval -- --suite wiki-navigation --model local --judge-model claude
```

This is diagnostic instrumentation (`api/src/services/provider-factory.ts`'s `loggingFetch`),
off by default and a no-op unless the env var is set to exactly `1`. Use it when a result's
`responseMetadata.finish_reason` doesn't match what actually got extracted (e.g.
`finish_reason: tool_calls` but `toolCalled: null` in the result) — logging the raw body lets you
compare byte-for-byte what the server actually sent against what the harness extracted, which
settles whether a discrepancy is server/model-side or a bug in our own parsing. Only applies to
`openai`-type providers (`ollama`/`anthropic` providers use different client libraries this hook
doesn't wrap).

**Redirect to a file rather than reading it live in a terminal** — the eval CLI's progress board
uses ANSI cursor movement to rewrite lines in place on a TTY, which visually interleaves with
and can truncate the debug log lines printed to the same stream:

```bash
DEBUG_LLM_HTTP=1 npm run eval -- --suite wiki-navigation --model local --judge-model claude > eval-debug.log 2>&1
```

Once redirected, `stdout.isTTY` is false and the progress board falls back to plain sequential
printing instead, so the captured log stays intact and diffable.

## Output

Every run writes to `eval-results/` at the project root:

- `<suite-id>-<timestamp>.yaml` — always written. Structured, parseable result data: the full
  `run` summary (including `systemPrompt`, the exact harness prompt used, when applicable) and
  every scenario's `ScenarioResult`.
- `<suite-id>-<timestamp>.html` — written unless `--no-html`. A browsable report with the same
  data, plus collapsible per-scenario detail panels.

A `tool-call`/`tool-sequence`/`llm-judge` result's `details` may additionally carry optional
`malformedToolCall`/`proseQuestion` fields when detected (see Failure Categories above) — both
additive, so result YAML written before this existed still parses unchanged.

When the shared SQLite database is reachable, results are **also** written there
(`eval_runs`/`eval_results` tables) — this is what `npm run eval:calibrate` and
`npm run eval:compare` (below) read from; both require the database, not just the YAML/HTML
files, since they look runs up by id.

## Exporting a thread as an eval case

`eval:from-trace` needs a trace id and a terminal. The app can also turn a finished assistant
response into a scenario directly — an **Eval Export** (see `GLOSSARY.md`):

1. Click **Export as eval case** beside the Fork button on a finished assistant response, or
   follow the **Export as eval case** link next to a response in a Thread Report.
2. Pick a scenario type (`tool-call`, `tool-sequence`, `llm-judge` or `deterministic` — only the
   types the history can express are offered), fill in the expected outcome, a `purpose` (why this
   scenario matters) and a name and id, and download the file.

The export seeds the conversation up to — not including — the chosen response, from the thread's
own messages. Earlier assistant replies are not seeded (a scenario's turns hold only your
messages and tool results). Credential-like text (API keys, bearer tokens, JWTs, private keys,
secret-named fields) is redacted before the file is produced and listed in the dialog; this is
best-effort pattern matching, so read the file before sharing it.

The download is a complete one-scenario suite file. The app never writes into `suites/`
(ADR-0080): either drop the file into `suites/` to run it as its own suite, or copy its scenario
under an existing suite's `scenarios:` key. As with any new scenario, run it with
`npm run eval -- --suite <id> --model <provider> --judge-model <provider>`.

## Related Tools

The `eval` script is the one you run day to day; these cover authoring new scenarios and
working with past results. All are plain `tsx` wrappers (`npm run <script> -- <flags>`, same
`--` convention as `eval`) and share `eval`'s prerequisites (provider configured, database
reachable where noted).

| Script            | Command                                                                | Purpose                                                                                                                                                                                                                                                                                                                  |
| ----------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `eval:new`        | `tsx bin/eval-new.ts --suite <id> [--detached]`                        | Appends a new scenario stub to an existing suite file — interactively by default, or non-interactively with `--detached`.                                                                                                                                                                                                |
| `eval:from-trace` | `tsx bin/eval-from-trace.ts --trace-id <id> --suite <id> [--detached]` | Generates a new eval scenario from a captured production trace (found via its trace id in the observability store), so a real observed conversation — good or bad — becomes regression coverage directly.                                                                                                                |
| `eval:calibrate`  | `tsx bin/eval-calibrate.ts --run-id <id>`                              | For a past run (looked up in the database), walks every `llm-judge` result, shows the rubric and output blind (the judge's own score withheld until you answer), then reports human/judge agreement rate — use this to sanity-check whether a rubric is actually trustworthy before relying on it.                       |
| `eval:review`     | `tsx bin/eval-review.ts --run-id <id> [--detached]`                    | Writes a review manifest file for a run's `human`-type results still in `pending` status (e.g. an interactive review session that was interrupted before finishing — a `--ci` run's human scenarios are `skipped`, not `pending`, and aren't picked up here), so they can be scored outside the interactive terminal UI. |
| `eval:submit`     | `tsx bin/eval-submit.ts --manifest <path>`                             | Reads a filled-in manifest (from `eval:review`) and submits the human responses back into the database.                                                                                                                                                                                                                  |
| `eval:compare`    | `tsx bin/eval-compare.ts --run-a <id> --run-b <id>`                    | Compares two past runs by id and writes an HTML diff report — which scenarios improved, regressed, or stayed the same between them. Useful for before/after comparisons across a prompt change.                                                                                                                          |
