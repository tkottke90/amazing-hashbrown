# AGENTS.md

Instructions for agents (and humans) working in this repository.

## What this is

`amazing-hashbrown` is a local LLM agent harness: a persona knowledge base and
autonomous assistant. It's an npm-workspaces monorepo with two apps and a docs site:

- `api/` — Express REST API, LangChain agents, knowledge base (see `api/AGENTS.md`)
- `ui/` — Preact web frontend (see `ui/AGENTS.md`)
- `docs-site/` — the public documentation site (see `docs-site/AGENTS.md`)
- `tools/*` — developer-only tooling that is not part of the shipped app (e.g. `tools/eval-editor`, see its `AGENTS.md`)

Read the `AGENTS.md` in whichever workspace you're changing before making
edits there — it has directory-specific conventions this file doesn't repeat.

For local development, the system is configured to store it's configuration in a `config/` directory. The content of this directory should be considered sensitive and should not be checked into source control. The `config/` directory is gitignored. The application allows Git Repositories to be cloned into `config/projects/*` so you may come across files for this project int that directory if a project checked out this repo. It should be ignored for the purposes of development and testing, but may be useful for debugging if you are working on a project that is using this repo as a dependency.

## Stack

TypeScript everywhere, npm workspaces, ESLint + Prettier (shared root config),
Node.js 20+ (Docker image targets `node:24`).

## Design Principles

### Composition over Customization

Prefer composing small, reusable building blocks over building one generic,
configuration-driven abstraction that every future use case has to be
contorted to fit. This is a core tenet alongside KISS and DRY.

When the same _shape_ shows up in two places, decide what's actually shared
before reaching for a generic type:

- If what's shared is **behavior** (a mechanism), extract it as something
  other units register into or compose with — e.g. the Skill-Gated Tools
  middleware (`api/src/agents/skill-gated-tools.middleware.ts`) is one
  generic gating mechanism that any skill can register a `{ skillCommand,
toolNames }` entry into, rather than each skill writing its own
  tool-visibility logic.
- If what's shared is **presentation**, extract small presentational
  components and let each specific case compose them — e.g. a chat
  "resource card" (workspace, project, and future kinds) keeps its own
  well-typed `ThreadMessage` payload per resource type, but the card shell
  and badge are shared UI components every resource-card kind composes,
  instead of one `resource_card` kind with a generic `meta: Record<string,
string>` bag that every future resource has to squeeze itself into.

A generic data schema with escape-hatch/bag fields (an untyped `meta`
object, a `config: any`, a `type: string` discriminator with optional
fields bolted on for every variant) is a warning sign — it tends to rot
the moment a second consumer needs something the bag can't express.
Composable pieces with real types don't have that failure mode: each
consumer keeps its own honest shape and only shares what's actually
common.

## Setup

```sh
npm install
cp .env.example .env
```

## Common commands (run from repo root)

```sh
npm run dev:api       # start the API in watch mode
npm run dev:ui        # start the Vite dev server (proxies /api to the API)
npm run dev:docs      # start the documentation site (docs-site/) with live reload
npm run tool:eval     # start the eval editor developer tool (tools/eval-editor) on 127.0.0.1:4310
npm run eval:run      # run the eval editor's evals against one provider (see tools/eval-editor/AGENTS.md)
npm run build         # build both workspaces
npm test              # run api (Mocha) and ui (Jest) test suites
npm run test:e2e      # full Playwright E2E suite (requires Ollama running locally)
npm run test:e2e:ci   # CI-safe E2E subset (excludes @llm tests, no Ollama needed)
npm run lint          # ESLint across the whole repo
npm run format        # Prettier --write across the whole repo
```

There is no per-workspace lint/format script — ESLint and Prettier are
configured once at the repo root (`eslint.config.js`, `.prettierrc.json`) and
apply to both `api/` and `ui/`.

## Documentation

User-facing docs live in `docs-site/` (the public site; read `docs-site/AGENTS.md` before editing). `docs/App-Docs` and the ADRs are internal.

**A change that alters user-visible behaviour updates the matching Docs Page in the same PR.** User-visible means: something a person sees or sets in the UI, `config.yaml` options and defaults, environment variables, providers, skills, the install/run steps, or what leaves the machine. Run the `docs-recommendations` skill on your branch before opening the PR; it lists the pages to update and changes nothing. There is no CI gate for this, so it depends on you.

Documentation screenshots are generated with `npm run docs:screenshots` (see `docs-site/AGENTS.md`). A UI change that alters a captured screen re-runs it and commits the new PNGs; this is manual, nothing in CI regenerates them.

Docs Pages are also indexed into the agent's `search_harness_docs` corpus, so a stale page makes the agent give wrong answers about the app.

## Git Workflow

This repository uses **Trunk Flow**: `main` is the single integration branch. All work happens on short-lived feature branches that are merged directly into `main` via pull request — there are no long-lived `develop`, `staging`, or release branches.

- Branch from `main`, merge back to `main`
- Keep branches short-lived; avoid letting them drift far from `main`
- PRs require passing CI (lint, style, tests) before merge

## Before committing

**Tests, linting, and style checks must all pass before you make a commit.**
Run, from the repo root:

```sh
npm run lint
npx prettier --check .
npm test
```

If any of these fail, fix the issue before committing — don't commit with
`--no-verify` or otherwise bypass the check.

## CI

`.github/workflows/` runs checks whenever a PR is opened, reopened, or updated
with new commits. Four jobs run in parallel:

- `test` (`tests.yml`) — Mocha (API/libs) and Jest (UI) unit tests
- `e2e` (`tests.yml`) — Playwright CI-safe subset (non-`@llm` tests only)
- `lint` (`lint.yml`) — ESLint
- `style` (`style.yml`) — Prettier format check

All should be green if you ran the pre-commit checks above locally.

## Docker

The root `Dockerfile` is a multi-stage `node:24` build: it compiles both
workspaces, installs production-only dependencies (`npm ci --omit dev`), and
assembles a runtime image that serves the built `ui` app as static files from
the `api` server. See `api/AGENTS.md` for how static hosting is wired up.

## Testing

**Non-negotiable: all application code must have tests.** Routes, agents, tools, services, and middleware ship with tests. Untested code is not considered complete and will not be merged.

Tests add value through validation and regression checks. The tests themselves must follow these principles:

1. **Tests only give value when you put value in** — descriptions should highlight what is being tested and why it matters; failures should explain _why_ they failed, not just that they did
2. **Tests are cumulative** — many small, focused tests are better than one large test that checks everything at once
3. **Tests assert on behaviour, not implementation** — answer "how do we expect this code to behave?" not "what functions did it call?"
4. **Tests are deterministic** — a test must produce the same result every time it runs

### When Not to Test (Testing Blacklist)

Not everything needs a test. Before writing one, ask:

1. Does this codebase have any control over the outcome?
2. Does this file do any processing?

If the answer to both is no, skip the test. Things that typically qualify:

- Third-party library wiring (`loadConfig`, `configureFromSchema`, `createReactAgent` call sites)
- Pure type/interface files, Zod schema definitions with no runtime behaviour
- Barrel/re-export files (`index.ts` files that only collect and re-export)

Everything else must be tested.

### Developer Tests

Developer tests run in isolation — no live external services required. They can run locally or in CI without heavy setup. Framework: **Mocha + Chai** (`api/`, `lib/`), **Jest** (`ui/`).

Test files live **adjacent to the source file they test**: `src/agents/chat-agent.ts` → `src/agents/chat-agent.test.ts`.

Append a tag to the end of each test name to identify its type:

```ts
enum TestTypes {
  UNIT = '[unit]',
  ORCHESTRATION = '[orchestration]',
  EXTERNAL = '[external-orchestration]',
}

it(`returns error when input is null ${TestTypes.UNIT}`, () => {});
it(`delegates to the correct handler ${TestTypes.ORCHESTRATION}`, () => {});
it(`handles a 404 from the upstream API ${TestTypes.EXTERNAL}`, () => {});
```

#### Unit Tests

Scope: a single function or module in complete isolation. All external dependencies (filesystem, HTTP clients, databases, LangChain models) are replaced with stubs or mocks.

This is the **default test type** — reach for it first.

**Best practices:**

- Each test covers one specific scenario or edge case
- Name tests descriptively: `returns error when input is null` is better than `calls validateInput`
- Cover both the happy path and failure/edge cases
- Keep test logic simple — if a test needs its own conditionals, it's doing too much

#### Orchestration Tests

Scope: multiple internal units wired together, but no real external I/O. The goal is to verify that units are composed correctly — not to re-test the units themselves.

**Best practices:**

- Focus on interactions between units (was the right function called with the right arguments?) rather than on the results those units produce
- Prefer spying over mocking where possible — a spy verifies the call without replacing behaviour
- For an Express route, extract the logic into a plain, Express-agnostic handler function (no `Request`/`Response` types — typed arguments in, a result out) and call it directly, rather than spinning up a server (real or in-process) and hitting it over HTTP — that's testing the framework wiring, not this codebase's logic. The route itself stays thin, untested wiring that adapts the handler's result to an HTTP response. Full request → middleware → handler → response pipeline coverage belongs in the E2E suite (Playwright), which exercises a real running instance; it is out of scope for a developer test

#### External Orchestration Tests

Scope: the boundary between this application and an external system (HTTP API, database, MCP server, message queue). These tests do **not** connect to the real external system — they mock responses to exercise every scenario the application might encounter.

Two things to verify for every external boundary:

1. **Outbound contract** — the application sends the right thing (correct method, path, query params, body shape, headers)
2. **Inbound handling** — the application correctly handles the full range of responses: success, expected errors (e.g. unique-constraint violation, 404), and unexpected failures

**Best practices:**

- Always mock external services — never make real calls in a developer test
- Test all documented error scenarios, not just the happy path
- Use spies to verify that the correct input is constructed and sent
- Build mock responses from real API documentation or SDK response types — this makes the test double as documentation
- Note which version of the external API or SDK the test targets so it's clear when the test may be stale

### End-to-End Tests

E2E tests are the automated equivalent of a manual testing walkthrough. Their primary purpose is to capture the steps a developer or reviewer would otherwise have to perform by hand after a UI change, and run them on every PR so regressions surface before merge — not after.

#### Tests are a condition of PR acceptance

Every PR that adds or changes UI behaviour must include E2E coverage for that behaviour. Tests are not optional or a follow-up item; they ship in the same PR as the feature. The CI E2E job posts a report comment with a link to the HTML report and recorded video so reviewers can confirm both that the tests pass _and_ that the scenarios actually exercise the right behaviour.

#### Workflow for any UI change

1. **Think through the manual steps** — what would you click, fill in, and verify if you were testing this by hand?
2. **Check existing coverage** — do any current specs already exercise those steps? If yes, confirm they still pass.
3. **Fill the gaps** — for steps not yet covered, add test cases. For steps whose expected outcome changed, update the assertion to match the new behaviour.

#### Handling test failures

Two distinct situations require different responses:

**The test covers what you changed** — update the test. If you altered the "All" filter to exclude closed workspaces, a test asserting the old behaviour must be updated to assert the new one. Deleting the test to make CI green is not acceptable.

**The test covers something unrelated to your change** — stop and report it as a regression. If you are working on the task drawer and the workspace list tests start failing, do not adjust those tests to pass; surface the breakage and investigate the root cause. A previously-green test failing on an unrelated branch is a signal that something broke, not a maintenance chore.

E2E tests run against a live instance of the application and verify complete user-facing flows. Unlike developer tests they are not exhaustive — focus on expected paths. Framework: **Playwright**.

Use Playwright tags to classify tests:

```ts
enum E2ETestTypes {
  FUNCTIONAL = '@functional',
  USER_WORKFLOW = '@user-workflow',
  SMOKE = '@smoke',
  COMPREHENSIVE = '@comprehensive',
}
```

| Tag              | When to use                                                                   |
| ---------------- | ----------------------------------------------------------------------------- |
| `@smoke`         | Fast checks of core functionality; run frequently; mocking APIs is acceptable |
| `@comprehensive` | Full feature verification run to completion; used after deployments           |
| `@functional`    | Non-user-facing flows: background jobs, webhooks, system integrations         |
| `@user-workflow` | Simulates a user completing a task in the UI                                  |

Structure each test suite with the `TestSuite` pattern to capture intent alongside the test logic:

```ts
interface TestSuite {
  id: number;
  name: string;
  description: string; // what the suite is testing
  purpose: string; // value the feature provides
  tags: string[];
  steps: Array<{
    tags: string[];
    action: string; // plain-language description of what's done
    expectedOutcome: string; // plain-language description of what should happen
    test: () => void;
  }>;
}
```

**Best practices (user workflow tests):**

- Use semantic selectors (`getByRole`, `getByLabel`, test IDs) — not CSS class or DOM hierarchy
- Test from the user's perspective: "user can submit the form", not "form submit handler called"
- Clean up any data created during the test, even on failure
- Wait for specific conditions (element visible, text appears) rather than arbitrary timeouts
- When the UI state you need is hard or slow to reach live (an LLM-dependent HITL prompt, a
  streamed SSE response, a rarely-hit error branch), mock the request with Playwright's
  `page.route()` rather than skipping the scenario — see e2e/AGENTS.md's "Mocking API responses"
  for the pattern, including how to do this for SSE endpoints

**Best practices (functional tests):**

- Always clean up test data after each run
- Use the same seed data on every run to keep tests deterministic
- Verify actual state changes — check the database, queue, or downstream system directly, not just the HTTP response

### Testing Anti-Patterns

#### Testing Log Messages

```ts
// ❌ Don't
it('creates a record', () => {
  const spy = sinon.spy(logger, 'info');
  createRecord({});
  expect(spy).to.have.been.calledWith('Record created');
});

// ✅ Do — assert on the observable outcome, not the log line
it('creates a record', async () => {
  const record = await createRecord({ name: 'test' });
  expect(record.id).to.be.a('string');
});
```

Log messages are not part of the public contract, change frequently, and testing them produces brittle tests that break on unrelated log wording changes.

---

## UI State Management

The `ui/` workspace uses `@preact/signals` for component state. Prefer
`useSignal`/`useComputed` over `useState`/`useReducer`. See `ui/AGENTS.md`
for details.

---

## Evaluation-Driven Development (EDD)

This project uses an **Evaluation Harness** (`lib/evaluations`, `bin/eval*`) to verify LLM-facing behaviour under real model conditions. Results are written to `eval-results/` (gitignored).

### Rules

1. **Before implementing a new LLM-facing feature**: write at least one failing eval scenario first (`npm run eval:new -- --suite <id>`), then implement until it passes.
2. **When filing a bug involving LLM output**: add a failing eval scenario that reproduces the bug _before_ writing the fix. Reference the issue number in the scenario `id` (e.g. `bug-42-agent-refuses-tool-call`).
3. **When fixing an LLM-facing bug**: the failing eval must be green before the PR is merged.
4. **Scenario `purpose` field is required**: it must answer "why does this test matter?" — not just describe what it tests.
5. **The user runs the actual evals.** An agent session typically has no network path to the local model providers (Ollama, Lemonade, etc.) suites are evaluated against, so it cannot execute `npm run eval` itself and confirm a real pass/fail. When a change needs an eval run — a new scenario per rule 1, a bug-reproduction scenario per rule 2, or confirming rule 3's "green before merge" — write the scenario(s), then hand off explicitly: tell the user which suite(s) changed and give them the exact runnable command (`npm run eval -- --suite <id> --model <provider> --judge-model <provider>`), or point them at the `auto-eval-loop` skill if they'd rather have the iterate-until-green workflow run instead of a single manual pass. Never report a scenario as passing, or a fix as eval-verified, without having actually seen a run's output — "this should pass" is not a result.

### Quick reference

```sh
# Run a suite
npm run eval -- --suite wiki-search --model ollama --judge-model ollama

# Run every suite under suites/ (omit --suite) — prints a per-suite summary
# plus an overall pass/fail table; exits non-zero if any suite didn't pass
npm run eval -- --model ollama --judge-model ollama

# CI mode (human evals skipped, exit code 1 on failure)
npm run eval -- --suite wiki-search --model ollama --judge-model ollama --ci

# Run a suite, then have Claude Code review the YAML/HTML output and
# summarize which scenarios failed and why (requires the `claude` CLI)
npm run eval -- --suite wiki-search --model ollama --judge-model ollama --llm-review

# Check a provider is reproducible: run suites N times, diff per-scenario outcomes
npm run eval:probe -- --suite wiki-navigation --model ollama --judge-model claude --runs 3

# Stream ONE scenario to see what the model was emitting when Ollama aborts with
# "token repeat limit reached" (the normal eval discards that partial output)
npm run eval:trace -- --suite wiki-navigation-heldout --scenario wnavh-003-read-page-indirect-phrasing --model ollama

# Try the model under test at a non-zero temperature (the judge stays pinned);
# config.yaml's temperature/top_p do not change an eval run on their own
npm run eval -- --suite wiki-navigation --model ollama --judge-model claude --temperature 1

# --judge-model is required (no same-model fallback). Every run also pins
# temperature 0 and a fixed seed (--seed, default 42) for ollama/openai-type
# providers; anthropic providers can't take either and run unpinned.

# Author a new scenario interactively
npm run eval:new -- --suite wiki-search

# Author a new scenario (detached / agent-friendly)
npm run eval:new -- --suite wiki-search --detached

# Scaffold a scenario from an observability trace
npm run eval:from-trace -- --trace-id <id> --suite wiki-search

# Interactive human review of pending results
npm run eval:review -- --run-id <id>

# Detached human review (writes a manifest file for agents)
npm run eval:review -- --run-id <id> --detached
npm run eval:submit -- --manifest eval-results/<id>-review.json

# Compare two runs side-by-side
npm run eval:compare -- --run-a <id> --run-b <id>
```

Results are written to `eval-results/`. HTML reports are self-contained and open in any browser.

### Suite files

Bundled suites live in `suites/` and are checked into git. Each file defines one suite. The `wiki-search.yaml` suite is the canonical example and the first acceptance test for the agent's knowledge base feature. `provider-compatibility.yaml` is the recommended first suite to run against a new model/provider pairing — see `docs/App-Docs/Evaluations.md`.

### Scenario types

Each scenario in a suite YAML declares a `type` (see `lib/evaluations/src/schemas.ts` for the full field-level schema of each):

- `deterministic` — exact/contains/regex match against the model's raw text output
- `semantic` — embedding similarity against an expected response
- `llm-judge` — a second model scores the response against a rubric
- `structured` — asserts on fields of a `withStructuredOutput()` result
- `tool-call` — asserts the model calls a specific tool (with optional arg checks) for a single-turn prompt; a `'!name'` tool asserts it is _not_ called, and an optional `responseRubric` has the judge model also score the reply text from that same tools-bound turn
- `tool-sequence` — like `tool-call`, but seeds a synthetic prior tool call + result into the conversation first, for testing multi-turn tool chains (e.g. does the agent correctly relay a prior tool's output into `upload_image`); like `tool-call`, an optional `responseRubric` has the judge model also score the reply text from the final turn, and the judge prompt can additionally see the tool call(s) actually made that turn, not just surrounding prose
- `human` — deferred to an interactive review pass (`eval:review`)
