# Evaluations API

REST API behind the user-facing Evaluations feature: check whether a model works with the
harness, and run a skill's evals. Design: `docs/superpowers/specs/2026-12-16-user-evaluations-design.md`
(§10 is the route table this page implements). Terms (Candidate, Judge, Run, Batch, Report,
Setup Key, ...) are defined in `GLOSSARY.md` under "User-Facing Evaluations".

All routes are under `/api/v1`. Errors are `{ "error": string, "code"?: string, "fieldErrors"?: {...} }`.
`code` is the stable, machine-readable reason; branch on it, not on `error`.

## Starting a Batch

A request names a **scope**, a **Candidate** and, optionally, a **Judge**:

```json
{
  "scope": { "kind": "builtin" },
  "candidate": { "provider": "ollama", "model": "qwen3", "temperature": 0 },
  "judge": { "provider": "anthropic", "model": "claude-sonnet-5-5" },
  "trials": 3,
  "confirmed": false
}
```

- `scope`: `{ "kind": "builtin" }` runs every Built-In Evaluation. `{ "kind": "skill", "skill": "<name>", "custom": true? }`
  runs one skill's cases; `custom` selects the Custom Evaluation of a **built-in** skill and is ignored for a
  user skill.
- `candidate`: `provider` must exist in config. Any sampling value left out is sent as nothing (the
  server's own default) and is part of the Setup Key.
- `judge`: omitted means the configured `evaluations.defaultJudge` (or none); an explicit `null` means no Judge.
  Scenarios that need a Judge are then stored as `unscored`.
- `trials`: 1 to 10, default `evaluations.defaultTrials`.
- `confirmed`: see `confirmation_required` below. Only accepted by the start route.

## Routes

| Method and path                                      | Purpose                                                                 | Success |
| ---------------------------------------------------- | ----------------------------------------------------------------------- | ------- |
| `GET /evaluations`                                   | Built-In Evaluations: Capability, Scenario count, how many need a Judge | 200     |
| `POST /evaluation-estimates`                         | Cost Estimate for a request. No side effects                            | 200     |
| `POST /evaluation-batches`                           | Start a Batch                                                           | 202     |
| `GET /evaluation-batches/active`                     | The Batch running or queued now (`{ batch }`, `null` when none)         | 200     |
| `GET /evaluation-batches/:id`                        | Batch state: each Run with its Trial tallies                            | 200     |
| `GET /evaluation-batches/:id/events`                 | SSE progress stream                                                     | 200     |
| `POST /evaluation-batches/:id/stop`                  | Stop now, keeping finished Trials                                       | 200     |
| `POST /evaluation-calibrations`                      | Start a Timeout Calibration of one model (`{ provider, model }`)        | 202     |
| `GET /evaluation-calibrations?provider=&model=`      | Stored calibration, and progress if this model is being calibrated      | 200     |
| `POST /evaluation-calibrations/stop`                 | Cancel the calibration in flight                                        | 200     |
| `DELETE /evaluation-calibrations?provider=&model=`   | Forget it; the model uses the Settings limit again                      | 200     |
| `GET /evaluation-leaderboard`                        | One row per Candidate                                                   | 200     |
| `GET /evaluation-reports`                            | Every Report, newest first                                              | 200     |
| `GET /evaluation-reports/:setupKey`                  | One Report with headline, levers, Trial matrix, regression, Judge Check | 200     |
| `GET /evaluation-reports/:setupKey/export`           | The Report as a YAML download, including every Trial's stored details   | 200     |
| `GET /evaluation-reports/:setupKey/trials?scenario=` | Each Trial of one Scenario with its stored response and Judge reasons   | 200     |
| `DELETE /evaluation-reports/:setupKey`               | Delete a Report (all its Runs and Trials)                               | 200     |
| `GET /evaluation-compare?a=&b=`                      | Compare two Reports by Setup Key                                        | 200     |
| `DELETE /evaluation-candidates/:key`                 | Delete every Report of a Candidate                                      | 200     |
| `POST /evaluation-judge-checks`                      | Run (or return the cached) Judge Check. Body `{ judge, force? }`        | 200     |
| `GET /evaluation-judge-checks?provider=&model=`      | What is already known about a Judge. `{ check: null }` if never run     | 200     |
| `GET /evaluation-custom-cases/:skill`                | Custom cases of a built-in skill                                        | 200     |
| `PUT /evaluation-custom-cases/:skill`                | Add or replace one case (same shape as an `evals.json` case)            | 200     |
| `DELETE /evaluation-custom-cases/:skill/:caseId`     | Delete one case                                                         | 200     |

A user skill's own cases are edited with the existing `GET/PUT /skills/:name/evals`, which also accepts the
typed `checks` (`contains`, `not_contains`, `calls_tool`, `not_calls_tool`, `matches`) beside `assertions`.

## Exporting a Report

`GET /evaluation-reports/:setupKey/export` answers `application/yaml` with a
`Content-Disposition` file name (`evaluation-<model>-<date>.yaml`). The document
carries `format: amazing-hashbrown-evaluation-report`, `formatVersion` (1),
`exportedAt`, `catalogVersion`, then the same `report`, `headline`, `levers`,
`regression`, `judgeCheck` and `skillChanged` the Report page reads, and
`scenarios[]` whose Trials each hold their stored `details`. Details are the
model's responses, tool calls and Judge reasons as stored; their shape varies
by Scenario type. Nothing is redacted, so the file can hold private content.

## Error codes

| Status | `code`                  | Meaning                                                                                                                |
| ------ | ----------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| 400    | (none)                  | Invalid request; `fieldErrors` names the fields, e.g. an unknown provider                                              |
| 404    | `skill_not_found`       | The skill does not exist                                                                                               |
| 404    | `case_not_found`        | No such custom case                                                                                                    |
| 409    | `confirmation_required` | The Batch costs more than the threshold or its cost is unknown. Body carries `estimate`; resend with `confirmed: true` |
| 409    | `catalog_empty`         | The Built-In catalog has no Evaluations yet                                                                            |
| 409    | `catalog_unavailable`   | The Built-In catalog failed to load (see the API log)                                                                  |
| 409    | `no_cases`              | The skill has no cases to run                                                                                          |
| 409    | `batch_not_active`      | Stop was called on a Batch that is not running                                                                         |
| 409    | `run_in_progress`       | A delete matched a queued or running Run; stop it first                                                                |
| 409    | `not_builtin_skill`     | Custom cases are only for built-in skills; use `/skills/:name/evals`                                                   |

The confirmation is enforced by the server. The threshold is `evaluations.confirmationThresholdUsd`.

## Progress stream

`GET /evaluation-batches/:id/events` sends `data:` lines of JSON. The first message is always
`{ "type": "snapshot", ...batch state }` read from storage, so a client that reconnects needs no replay.
After it come live events: `warming_up`, `run_started`, `trial_started`, `trial_finished`, `waiting`, `run_finished`, and finally
`batch_finished`, after which the server ends the stream. A Batch that has already ended sends the snapshot
(`finished: true`) and closes. Events are written to storage before they are emitted, so the snapshot never
lags behind what was streamed.

While a Batch is live, the snapshot also carries `candidate`, `judge`, `warming` (the model loading on its
first call) and `current` (the call in flight: Evaluation name, Scenario, try number, `startedAt`, `timeoutMs`),
and each Run carries its `evaluationName` and `plannedTrials`. These are held in memory, not stored, so they are
`null` once the Batch has ended. `trial_started` fires once per attempt, so a retry restarts the clock.

## Timeouts

A Trial's call is cancelled at the limit (`hostedTimeoutMs` or `localTimeoutMs`), not just abandoned: the model
request is aborted so a single-request server such as Lemonade is free for the retry. A Trial that times out twice
is stored as errored with the reason ("No answer within 5 min ...").

## Durations

`runningAt` is when a Batch or Run began work, after any wait in the queue, so a Batch queued behind another
does not count the wait as run time. `durationMs` is `endedAt - runningAt`: `null` while queued or running, and
`null` for an interrupted one (its end is the restart, not the work). `durationApproximate` is true for rows from
before `runningAt` was recorded, which fall back to the queued time and may include waiting. Each Report carries
`durationMs` (the sum of its Runs' work time, not the calendar span between checks), `durationApproximate`, and
`durationIncomplete` (some Run's time is unknown, so the total is a minimum). The stream sends `batch_started`
and `run_started` with `startedAt`.

## Timeout Calibration

A calibration measures one model with an uncounted warm-up (the cold load) and three timed calls: a tiny
prompt, a normal one (the harness system prompt and a paragraph-length question) and a large conversation of
about 40k tokens, capped at 80% of the model's `numCtx`. The limit is
`max(normal x 4, large x 1.5)`, rounded up to 30 s and kept between 1 and 30 minutes (placeholders in
`catalog-values.ts`). It is stored per provider and model, and Trials of that model use it instead of
`hostedTimeoutMs` / `localTimeoutMs`. One runs at a time; it takes the provider's slot, so a Batch waits for
it. A call that fails stores nothing and the status names the step. `running.step` is `warming_up`, `tiny`,
`normal` or `large`.

## Things worth knowing

- **One Batch runs at a time app-wide.** A second Batch is accepted and queues behind it.
- **Reports pool by Setup Key**, which includes the Candidate's sampling, the Judge, and the content hashes.
  Changing a skill's text or tools changes its Skill Content Hash, so its Reports carry `skillChanged: true`.
- **A skill case that cannot run** (its attached file is missing, binary or too large) is stored as an errored
  Trial with the reason, not dropped and not counted against the provider.
- **Nothing here has been run against a real provider by the author.** The estimate constants, Verdict bands
  and Judge Check threshold are placeholders until calibrated (spec §13).

Each model in `GET /providers` also carries `sampling` (temperature, topP, topK, repeatPenalty, numCtx): what it runs with in chat, which a Candidate sends when using "this model's own settings".

## Settings

`GET/PATCH /settings/evaluations` reads and writes the `evaluations` config section: `confirmationThresholdUsd`,
`defaultTrials`, `hostedTimeoutMs`, `localTimeoutMs` and `defaultJudge` (`{ provider, model }` or `null`). PATCH takes
the whole object, as the Settings form sends it; `defaultJudge: null` removes the default Judge.
