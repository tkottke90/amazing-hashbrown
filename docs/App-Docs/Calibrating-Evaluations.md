# Calibrating Evaluations

A step-by-step process for setting the Verdict bands, Role Floors and Fit Score weights from your own judgments. The inputs are subjective (what you think of a model), but every step turns them into a number in a table, and every decision follows a written rule. Write the table values down before you look at the next step.

Use "job" for the unit that gets a Verdict (see `docs/superpowers/specs/2026-12-19-app-job-evaluations-design.md`). Until the jobs exist, run this on today's four Capabilities (`calls_tools`, `chains_tools`, `follows_instructions`, `writes_well`) with the same tables.

What this process can and cannot do: with four to six models it gives thresholds that match your judgments within a stated margin. It does not prove them correct. The protections against fooling yourself are the noise measurement (step 4), the holdout model (step 9) and the cap on changes (step 8).

## Where each number comes from

Every value you record comes from the Report page or from its YAML export (Export YAML button).

| Value                    | Report page                     | YAML key                                       |
| ------------------------ | ------------------------------- | ---------------------------------------------- |
| Trials, errored, passed  | job row                         | `report.capabilities.<job>.trials`, `.errored` |
| Pass rate                | job row                         | `report.capabilities.<job>.passRate`           |
| Verdict                  | job pill                        | `report.capabilities.<job>.verdict`            |
| Recommendation           | header pill                     | `report.recommendation`                        |
| Fit score                | header                          | `report.fitScore`                              |
| Judge and Judge Check    | header, Judge Check card        | `report.judge`, `judgeCheck`                   |
| One failed Trial's cause | open the try on the Report page | `scenarios[].trials[].details`                 |

## Step 0: fix the conditions

Do all runs under the same conditions, or the comparison between models means nothing.

| Setting             | Value to use                                              | Your value |
| ------------------- | --------------------------------------------------------- | ---------- |
| Tries per Scenario  | 3                                                         |            |
| Sampling            | the same preset for every model (Reproducible if offered) |            |
| Judge               | one Judge for all runs, never the model under test        |            |
| Judge Check result  | must be 5 of 6 or better; otherwise pick another Judge    |            |
| Timeout Calibration | run it once for every local model before its first run    |            |
| Catalog version     | the same for every run in this calibration                |            |

Rule: if a run errors or times out on more than 20% of a job's Trials, that job is Not assessed for that model. Fix the timeout and rerun it. Do not use an errored job in any later step.

## Step 1: choose the models

Pick at least four models you have real experience with in the harness, spread across quality: one you trust as your main agent, one you trust only for simple work, one you consider poor, and one you are unsure about. Reserve one of them as the holdout (step 9). Do not look at its report until then.

| Model | Provider | Used in harness for how long / how many tasks | Tuning or holdout |
| ----- | -------- | --------------------------------------------- | ----------------- |
|       |          |                                               |                   |
|       |          |                                               |                   |
|       |          |                                               |                   |
|       |          |                                               |                   |

A model you have never used in the harness is not an input. It can be run later as a test of the finished calibration.

## Step 2: write down your own judgments first

Do this before running anything, so the reports cannot influence it. Rate each model on each job with the anchors below. Leave a cell blank if you have no real experience with that job on that model.

| Rating | Meaning                                                        | Maps to      |
| ------ | -------------------------------------------------------------- | ------------ |
| Yes    | I would let it do this unwatched and rarely need to correct it | Works well   |
| Check  | It gets there, but I check its work or redo steps fairly often | Unreliable   |
| No     | I would stop using it for this                                 | Doesn't work |

Add a confidence: **H** if you can name specific sessions that support the rating, **L** if it is a general impression. Only H ratings are used to set bands, floors and weights. L ratings are reported but never tuned to.

| Model | Job | Rating (Yes/Check/No) | Confidence (H/L) | Evidence (one line) |
| ----- | --- | --------------------- | ---------------- | ------------------- |
|       |     |                       |                  |                     |

Also record, per model, your role verdict and a rank:

| Model | Role verdict (Full / Sub / Not) | Confidence (H/L) | Your rank, 1 = best |
| ----- | ------------------------------- | ---------------- | ------------------- |
|       |                                 |                  |                     |

## Step 3: run and record

Run each tuning model (not the holdout) through the full catalog. Record one row per model and job.

| Run | Model | Job | Trials | Errored | Passed | Pass rate | Verdict shown | Judge used | Judge Check |
| --- | ----- | --- | ------ | ------- | ------ | --------- | ------------- | ---------- | ----------- |
| 1   |       |     |        |         |        |           |               |            |             |

And per model, the Recommendation and score:

| Run | Model | Recommendation shown | Fit score |
| --- | ----- | -------------------- | --------- |
| 1   |       |                      |           |

## Step 4: measure the noise

Run the model you consider most borderline a second time, with the same settings. This measures how much a pass rate moves between identical runs.

| Job | Pass rate run 1 | Pass rate run 2 | Absolute difference |
| --- | --------------- | --------------- | ------------------- |
|     |                 |                 |                     |

**Noise band** = the largest absolute difference in the table. Write it here: ______ percentage points.

Rule: any threshold you set later must be at least one noise band away from the pass rates it separates. A model that sits closer to a band than the noise band is "on the line". It tells you nothing about which side is right, so do not tune to it.

## Step 5: audit the Scenarios

A failed Trial can be the model's fault, the Scenario's fault, or infrastructure. For every Scenario that a model you rated **Yes** (high confidence) for that job failed, open the failed try and classify it.

| Model | Job | Scenario id | Tries failed / 3 | Cause (model / scenario / infrastructure) | Reason (one line) |
| ----- | --- | ----------- | ---------------- | ----------------------------------------- | ----------------- |
|       |     |             |                  |                                           |                   |

Rules:

- **Scenario fault:** rewrite or drop the Scenario, then rerun the affected jobs for every model and redo steps 3 to 4. Never move a band to compensate for a broken Scenario.
- **Infrastructure:** fix the cause (timeout, provider) and rerun. It is not a quality signal.
- **Model fault:** keep it.

Also record how well each Scenario separates models. A Scenario that every model passes, or every model fails, tells you nothing about the difference between them.

| Scenario id | Job | Pass rate, model A | Model B | Model C | Model D | Passed by all or none? |
| ----------- | --- | ------------------ | ------- | ------- | ------- | ---------------------- |
|             |     |                    |         |         |         |                        |

Rule: a Scenario passed by all or failed by all is a candidate to drop or to keep as a floor check, but note it. Do not drop it only because it scores 100%, if it guards a behaviour you care about.

Repeat steps 3 to 5 until step 5 finds no Scenario faults.

## Step 6: compare the reports with your judgments

For each high-confidence job rating, put your rating next to the report's Verdict.

| Model | Job | Pass rate | Your rating | Report Verdict | Agree? | If not: report too strict or too lenient |
| ----- | --- | --------- | ----------- | -------------- | ------ | ---------------------------------------- |
|       |     |           |             |                |        |                                          |

Summarise as a table (rows are your rating, columns are the report Verdict, cells are counts):

|           | Works well | Unreliable | Doesn't work |
| --------- | ---------- | ---------- | ------------ |
| **Yes**   |            |            |              |
| **Check** |            |            |              |
| **No**    |            |            |              |

Agreement = the diagonal count divided by the total. Write it here: ______ %. This is the number to improve in the next step.

## Step 7: set the bands

Use one pair of bands for all jobs. Per-job bands need at least six tuning models, which you do not have.

1. List every high-confidence pass rate, sorted, with its rating:

| Pass rate | Model | Job | Rating |
| --------- | ----- | --- | ------ |
|           |       |     |        |

2. **Works-well band.** Find the pass rate that best separates the Yes rows from the Check and No rows. If the groups do not overlap, take the midpoint between the lowest Yes and the highest non-Yes. If they overlap, choose the threshold that misclassifies the fewest rows; on a tie take the higher (stricter) one.
3. **Unreliable band.** The same rule, separating Check from No.
4. **Noise check.** Each threshold must be at least one noise band (step 4) away from the nearest pass rate it separates. If it is not, widen your evidence (another model, another run) instead of moving the threshold.

| Band            | Current value | Best separating value | Rows misclassified at that value | Distance to nearest rate | Set to |
| --------------- | ------------- | --------------------- | -------------------------------- | ------------------------ | ------ |
| Works well from | 90%           |                       |                                  |                          |        |
| Unreliable from | 50%           |                       |                                  |                          |        |

## Step 8: set the floors and the weights

### Floors

Compare your role verdict with the report's Recommendation.

| Model | Your role verdict | Report Recommendation | Match? | Job that explains the mismatch |
| ----- | ----------------- | --------------------- | ------ | ------------------------------ |
|       |                   |                       |        |                                |

- If the report says a higher role than you do: find the job where the model's Verdict is lower than the floor demands in your experience, and consider raising that job's floor.
- If the report says a lower role than you do: find the job whose floor is blocking it, and consider lowering that floor.
- **Rule:** change a floor only if the same job explains at least two mismatches, or one mismatch rated high confidence. Otherwise leave it.

| Role | Job | Current floor | Mismatches it explains | Proposed floor |
| ---- | --- | ------------- | ---------------------- | -------------- |
|      |     |               |                        |                |

### Weights

Rank the tuning models by Fit Score and compare with your own ranking (step 2).

| Model | Your rank | Fit score | Fit-score rank | Pairs it contradicts |
| ----- | --------- | --------- | -------------- | -------------------- |
|       |           |           |                |                      |

An **inversion** is a pair of models you rank one way (high confidence) and the Fit Score ranks the other way. Count them: ______.

- If there are no inversions, leave the weights alone.
- If there are, move **one** job one tier (core to supporting, or the reverse), recompute the Fit Scores, and recount. Repeat at most **three** times in total. Stop earlier when the inversions are gone or stop getting better.

| Change # | Job moved | From tier | To tier | Inversions after |
| -------- | --------- | --------- | ------- | ---------------- |
|          |           |           |         |                  |

The cap of three moves is the guard against fitting the weights to noise. If three moves do not remove the inversions, record that and leave it; the headline Recommendation does not depend on the weights.

## Step 9: test on the holdout model

Freeze everything from steps 7 and 8. Now, and only now, run the holdout model and record its predictions against your step 2 ratings, using the new bands, floors and weights.

| Job | Your rating | Pass rate | Verdict at new bands | Agree? |
| --- | ----------- | --------- | -------------------- | ------ |
|     |             |           |                      |        |

| Your role verdict | Report Recommendation | Match? |
| ----------------- | --------------------- | ------ |
|                   |                       |        |

**Accept the calibration if** the role matches and at most one job differs, and by one band only. Fix this criterion now, before the run, and do not change it afterwards. If it fails, do not retune on the holdout; go back to step 5 and look for Scenario faults, or add another tuning model.

## Step 10: record the result

Keep a change log for every iteration, so a value can be traced back to the evidence behind it.

| Iteration | Date | What changed | Why (table and row it came from) | Agreement after (step 6) |
| --------- | ---- | ------------ | -------------------------------- | ------------------------ |
|           |      |              |                                  |                          |

The final values to hand over for `lib/evaluations/src/user/catalog-values.ts`:

| Constant                         | Old value | New value | Evidence |
| -------------------------------- | --------- | --------- | -------- |
| `VERDICT_BANDS` (works well)     | 0.9       |           | step 7   |
| `VERDICT_BANDS` (unreliable)     | 0.5       |           | step 7   |
| Job weights (per job)            |           |           | step 8   |
| `ROLE_FLOORS` (per role and job) |           |           | step 8   |

Send me the filled tables from steps 3, 6, 7, 8 and 9, plus the YAML exports for the runs. I will make the changes in `catalog-values.ts` and label the result "calibrated against these models on this date". Nothing is called calibrated before then.

## Common mistakes

- **Looking at the report before step 2.** It contaminates your ratings.
- **Tuning to low-confidence ratings.** They are impressions, not evidence.
- **Moving a band to rescue a broken Scenario.** Fix the Scenario instead (step 5).
- **Retuning on the holdout.** Then it is no longer a test.
- **Changing several things at once.** You cannot tell which change helped. One change, then recount.
- **Treating a pass rate near a band as a finding.** Anything within the noise band of a threshold is on the line.
