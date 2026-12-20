# Expose provider, model and retryOf on thread messages

## Problem

The thread API returns each message without the `provider`, `model` and
`retry_of` values stored on its `thread_messages` row. `toClientMessage()`
(`api/src/routes/v1/threads.handlers.ts`) spreads the stored payload and adds
only `id`, `kind`, `seq`, `status` and `superseded`.

This blocks eval tooling that reads production over HTTP:

- **Per-message model attribution.** A thread's `provider`/`model` live on the
  thread summary only. A thread that switched models mid-way cannot be
  attributed per response, so a failure-rate-by-model analysis over real threads
  is confounded.
- **Retry linkage.** `superseded` marks the failed row that was retried, but
  nothing tells a reader which row replaced it. `retryOf` is the other direction
  of the same link and sits on the retry row.

The dev machine can reach the API over the LAN, so reading through the API
avoids copying the production database to a dev machine.

## Facts established in code

- `provider`/`model` are written to columns only, never into the payload
  (`recordAssistantStart` and the retry path in
  `api/src/agents/thread-message-writer.ts`). Only assistant rows carry them;
  user, tool-call and other rows store null.
- `retry_of` is set only on an assistant row created by a retry, and points at
  the failed row's id.
- Today's payload spread comes first and the explicit fields after it, so a
  column value wins over a payload key of the same name. `wakeup-store.ts`
  already relies on and documents this for `status`.
- `toClientMessage()` callers: `GET /api/v1/threads/:id` and the fork response
  (via `threads.handlers.ts`), the two single-message routes in
  `threads.route.ts`, and the workspace-chat summary message
  (`workspace-chat.handlers.ts`). All serialize a `ThreadMessageRecord`.
- The UI's `ThreadMessage` type does not enumerate these fields and ignores
  unknown keys on a response.

## Design

### Change

In `toClientMessage()`, add three fields after the payload spread:

- `provider`
- `model`
- `retryOf`

Each is included only when the row's value is non-null, the same convention as
`status`:

```ts
...(record.provider !== null ? { provider: record.provider } : {}),
...(record.model !== null ? { model: record.model } : {}),
...(record.retryOf !== null ? { retryOf: record.retryOf } : {}),
```

Because the fields come after the spread, the column value wins if a payload
ever contains a key with the same name.

### Semantics for consumers

- Absent means "unknown or not applicable" (a user message or a tool call, or any row whose
  column is null). It does not mean "no model".
- `retryOf` is the id of the failed assistant row this row retried.
  `superseded` on that failed row is unchanged and remains its inverse.

### Unchanged

- `superseded` handling.
- The row-shape `ThreadMessageRecord` and the SQLite schema. No migration.
- The live SSE stream. The eval tooling reads stored history, not the stream.

### Testing

Unit tests on `toClientMessage()` in
`api/src/routes/v1/threads.handlers.test.ts`, tagged `[unit]`:

- includes `provider` and `model` when set on the record
- omits `provider` and `model` when null
- includes `retryOf` on a retry row and omits it otherwise
- a payload key named `model` does not override the column value
- existing `status` and `superseded` output is unchanged

No E2E test: the change adds response fields only and alters no UI behavior.

### Privacy

The new fields are provider and model names and a message id. They carry no
credentials and expose no conversation content beyond what the endpoint already
returns.

## Out of scope

- Adding the fields to the UI `ThreadMessage` type. The UI does not use them.
  Eval tooling defines its own type when it needs one.
- Authentication on `/api/v1/threads` and `/api/v1/traces`. These routes are
  unauthenticated today (`app.ts` applies only `cors()`; `apiKeyAuth` is used
  only on the webhooks route). Reading production over the LAN depends on the
  network boundary until a separate change addresses it.
- A bulk or signal endpoint for candidate mining, and exposing loop-guard or
  tool-error counts. Each is a separate decision once the viewer exists.
- The eval review and candidate-mining tooling itself. This change is a
  prerequisite for it.

## Documentation

An additive API response field does not change anything a person sees or sets in
the UI, config, environment, providers, skills or install steps. Run the
`docs-recommendations` skill before opening a PR to confirm no docs page needs
an update.
