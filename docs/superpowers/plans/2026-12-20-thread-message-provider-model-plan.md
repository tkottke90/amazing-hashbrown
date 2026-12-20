# Plan — Expose provider, model and retryOf on thread messages

## Context

The approved spec (`docs/superpowers/specs/2026-12-20-thread-message-provider-model-design.md`)
adds `provider`, `model` and `retryOf` to the output of `toClientMessage()`
(`api/src/routes/v1/threads.handlers.ts`). Each field is included only when the
row's column is non-null, matching how `status` already works, and each is placed
after the payload spread so the column wins over a same-named payload key.

Scope: one function and its unit tests. No migration, no UI change, no new route.

Branch: `claude/trusting-heisenberg-a75e8c` (spec already committed there).

## Steps (TDD order)

### 1. Tests first

Add a `describe('toClientMessage')` block at the top of
`api/src/routes/v1/threads.handlers.test.ts`, importing `toClientMessage` from
`./threads.handlers.js`. Build `ThreadMessageRecord` fixtures with a small local
helper so each test states only the fields it cares about. All tests are
`[unit]` (pure function, no I/O):

- includes `provider` and `model` when set on the record
- omits `provider` and `model` when both are null
- includes `retryOf` on a retry row
- omits `retryOf` when null
- a payload containing a `model` key does not override the column value
- `status` and `superseded` output is unchanged (guards the existing contract)

Run `npm test -w api` (or the Mocha invocation the api workspace uses) and
confirm the new tests fail for the right reason: the fields are absent.

### 2. Implementation

In `toClientMessage()`, after the existing `status` line, add:

```ts
...(record.provider !== null ? { provider: record.provider } : {}),
...(record.model !== null ? { model: record.model } : {}),
...(record.retryOf !== null ? { retryOf: record.retryOf } : {}),
```

Keep them after `...payload` so the columns take precedence. Update the
function's comment to say the three fields mirror the row columns and are
omitted when null.

### 3. Verify

From the repo root, per AGENTS.md "Before committing":

```sh
npm run lint
npx prettier --check .
npm test
```

All three must pass before committing.

### 4. Docs check

Run the `docs-recommendations` skill on the branch. Expected result: no docs
page needs an update, because this is an additive API response field.

## Risks

- **Consumers that spread a message into a strict type.** The UI ignores unknown
  keys at runtime, but a caller that validates a message against a strict zod
  schema would reject the new fields. Grep for schema validation of thread
  message responses before committing; the spec's caller list suggests none.
- **Payload key collision.** Verified in the spec: the only writers set
  `provider`/`model` on columns, not in the payload. The precedence test covers
  a future regression.
