# Using Evaluations

Evaluations tell you whether a model can run this app's agents, and write down the answer. This page is for
people using the app. The command-line harness developers use is in [`Evaluations.md`](./Evaluations.md); the
HTTP routes are in [`Evaluations-API.md`](./Evaluations-API.md).

> **The numbers are not calibrated yet.** The Built-In catalog, the Verdict bands, the Capability weights and
> the role floors are first guesses. Treat a Recommendation as a hint until you have run models you already
> know well and checked that the answers match your own judgment (see [Calibrating](#calibrating)).

## Check a model

1. Open **Evaluations** in the sidebar.
2. Under **Check a model**, pick the model under test. A line shows how many scenarios will run, roughly how
   long it will take and what it will cost.
3. Optionally pick a judge. Some checks ("does this summary read well") can only be marked by another model.
   Leave it on the default, or choose **No judge** and those checks stay unscored.
4. Press **Start check**. If the run could cost more than your threshold, or its cost is unknown, you are asked
   to confirm first.

The run page shows progress as it happens. You can leave the page; the run continues. **Stop** keeps every try
that already finished. If the app restarts mid-run, the run is marked interrupted and is not resumed.

Only one run goes at a time. A second one waits its turn.

### Things worth knowing

- **Local models are slow on the first call** while they load, sometimes minutes. The check makes one warm-up
  call per model and judge before counting anything, and local models get a longer timeout (300 s, hosted
  120 s; both are in Settings).
- **Every scenario runs several times** (three by default) because a model can answer differently each time.
  A scenario that errors, for example by timing out, is left out of the pass rate rather than counted as a
  failure. If more than a fifth of a capability's tries error, that capability is shown as **Not assessed**.
- **Don't let a model judge itself.** It tends to flatter its own work. The card warns you when you do.
- **Check this judge** runs six answers with a known right verdict and tells you how many the judge got right.
  Below five of six it warns you. It never blocks a run.

## Reading a report

A report opens with a Recommendation: **Full agent**, **Sub-agent** or **Not recommended**, plus a fit score out
of 100. Below it are four capabilities, each with a verdict:

| Capability           | The question it answers                                                           |
| -------------------- | --------------------------------------------------------------------------------- |
| Calls tools          | Does it emit a real tool call, with the right arguments, when one is needed?      |
| Chains tools         | After a tool returns, does it make the right next call?                           |
| Follows instructions | Does it obey the app's rules and your explicit directions?                        |
| Writes well          | Is its prose accurate to what it was given, honest about gaps, in the right tone? |

Verdicts are **Works well**, **Unreliable**, **Doesn't work** or **Not assessed** (with the reason). Open a
capability to see its evaluations, then a scenario, then each try. Pressing a try shows what the model said and
how it was judged, check by check.

- A report that did not finish is marked **Partial**.
- A report keeps the sampling settings it ran with. **Use these settings in Providers** offers them to Model
  Settings; nothing is saved until you press Save there.
- **Compare** two reports from the recent-reports list to see what moved and what changed in the setup.
- If you re-check a model and a capability drops by ten points or more, the report says so.

## Evaluating a skill

Open **Settings → Skills**, edit a skill, and use the **Evals** tab.

- Write **what the user says**, then what **the response should** do, one sentence per line. A judge model
  answers yes or no to each sentence.
- **+ Add another kind of check** adds checks scored in code, with no judge: the response contains or doesn't
  contain some text, calls or doesn't call a tool, or (under Advanced) matches a pattern.
- A case passes when every check passes.
- Save the cases, then **Run these evals** with the model you want to test. Results open as a report.
- A built-in skill's own cases are read-only. Add your own beneath them; they run and report separately.
- From a chat, **Add to a skill's evals** on a response turns that exchange into a case. It runs nothing.

A report is marked "skill changed since this run" when the skill's text or tools differ from when it ran.

## Settings

**Settings → Evaluations** holds the default judge, tries per scenario, the amount above which you are asked to
confirm, and the hosted and local timeouts.

## Calibrating

Run the Built-In check against models whose behaviour you already know well: at least one you consider good and
one you consider poor, ideally one in between. Then compare what the report says with what you believe.

The values to adjust live in `lib/evaluations/src/user/catalog-values.ts`:

| Value                         | Adjust it when…                                            |
| ----------------------------- | ---------------------------------------------------------- |
| Verdict bands                 | good models land on Unreliable, or poor ones on Works well |
| Capability weights            | one capability should move the fit score more              |
| Role floors                   | a model gets Full agent that you would not trust with it   |
| Regression threshold          | the regression note fires on noise                         |
| Judge Check warning threshold | the check warns about judges you find fine, or the reverse |

Change a scenario in `evaluations/builtin/` and bump `CATALOG_VERSION`; older reports are then shown as made
against an older catalog rather than silently pooled with new ones.

Known limits of the shipped catalog: the scenarios were copied from the developer suites, so every capability
has between 9 and 16, and a single miss moves a verdict a lot. Expect the bands to be coarse until the
catalog grows.
