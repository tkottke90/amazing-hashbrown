# User-facing Evaluations store their Runs in new tables beside the developer eval tables

The in-app Evaluations (Batch, Run, Trial, Setup Key, Judge Check, Custom cases) are stored in their own SQLite tables, added by one migration in the `lib/evaluations` store. The developer harness's tables and result files are untouched.

The two share the scoring code (`executeScenario` and the executors) but not the data model. The developer harness records one run of one suite for one model at one pinned temperature and seed; a user Report pools many Trials of many Evaluations by Setup Key (Candidate sampling, Judge, content hashes), survives restarts as `interrupted`, and is deleted by users. Reusing the developer tables would have meant bolting nullable columns and a discriminator onto them, and every future change to either side would risk the other (see "Composition over Customization" in `AGENTS.md`).

## Consequences

- Developer eval history never appears in the app's Leaderboard, and user Reports never appear in `eval:compare` or the baselines. This is intended.
- Two sets of tables describe "a run of scenarios". Anything that must read both has to be written twice, so keep new shared behaviour in the scoring code, not in storage.
- The migration number is global to the database. If another branch lands a migration with the same number first, renumber this one before merging.
