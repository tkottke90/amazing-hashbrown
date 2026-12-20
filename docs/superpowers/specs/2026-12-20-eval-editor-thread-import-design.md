# Eval editor tool: thread import

## Problem

Good evals come from real conversations, not invention. The harness already
stores every chat as a thread, and the failures worth turning into evals (an
errored reply the user retried, a loop-guard stop, a wrong tool call) live in
production threads. Today there is no way to browse those, decide which ones
matter, and start an eval from one. Sub-project 1 built the editor and the
`data/` layer; this sub-project feeds it.

## Scope

Sub-project 2 of 3 (see `2026-12-20-eval-editor-tool-foundation-design.md`).

In scope: sync thread summaries and details from a harness API into a local
index, browse and filter them, read one, label it, accept it as a prefilled
(unsaved) eval draft in the existing editor, or dismiss it.

Out of scope: the runner and reports (sub-project 3), the legacy `suites/`
importer, any change to the API (no paging, no auth), writing to the API.

Mockup: `docs/Design/eval-editor-mockups/eval-import-mockup.html`.

## Delivery phases

The mockup is as large as the foundation, so the spec is delivered in two
phases. Phase A is useful on its own.

- **Phase A**: sync, cache, list with filters, thread reader, accept as draft,
  dismiss with reason, undo.
- **Phase B**: detectors (retried reply, model error, loop guard, random
  sample), blind mode, verdict panel with notes, stats strip.

## Source API

Base URL only, entered on the Import page and remembered in the cache. Plain
HTTP; the tool sends no credentials (the API has none on these routes today).
Reaching prod is the developer's job (VPN, tunnel, proxy).

- `GET {base}/api/v1/threads?type=all` returns every `ThreadSummary` in one
  unpaginated array. This is the ceiling of the design: tens of thousands of
  threads would need API paging, which is a later, separate change.
- `GET {base}/api/v1/threads/:id` returns `ClientThreadDetail` with
  `messages[]` (flattened by `toClientMessage`: `id`, `kind`, `seq`, `status`,
  `provider`, `model`, `retryOf`, `superseded`, plus payload fields such as
  `content`, `toolName`, `inputs`, `outputs`).

An API older than commit `3539761` omits `provider`, `model` and `retryOf`.
The sync reports this once ("this server does not expose model or retry info;
retried-reply detection and model filters are unavailable") instead of
silently showing empty filters.

## Fetching: async generator in batches

`integrations/threads-client.ts` exports

```ts
async function* syncThreads(opts: {
  baseUrl: string;
  fetch: typeof fetch;            // injected, so tests never touch a network
  known: ReadonlyMap<string, IndexEntry>;
  batchSize?: number;             // default 20
  signal?: AbortSignal;
}): AsyncGenerator<SyncBatch>
```

1. Fetch the summary list once. Entries whose `id` is in `known` with an
   unchanged `updatedAt` are skipped; the rest are the work list.
2. Pull details `batchSize` at a time, concurrently within a batch.
3. Yield a `SyncBatch` after each batch: entries built for that batch,
   failures (id plus message), counts done and total.

The route streams batches to the page as newline-delimited JSON; the page's
small script appends progress and re-renders the list at the end (plain
`fetch` reader, no framework). Aborting stops after the current batch. A
failed detail request is recorded in `failures` and does not stop the sync;
the cache keeps everything that succeeded. An unreachable host or a non-JSON
list response fails the sync up front with one clear message.

## Cache: `.cache/threads.js`

Location `tools/eval-editor/.cache/threads.js` (the root `.gitignore` already
covers `.cache/`). One JS module, `export default { ... }`, written atomically
(temp file then rename) and read with a dynamic import. It holds an index
only. **No message text is ever written to disk.** Detail is fetched on
demand and held in memory for the request.

```ts
type ThreadCache = {
  version: 1;
  sources: Record<
    string,
    { baseUrl: string; lastSyncAt: string; scanned: number; apiVersionNote?: string }
  >;
  threads: Record<string, IndexEntry>; // keyed by thread ID
};
type IndexEntry = {
  id: string;
  source: string; // domain, e.g. "prod.example.com"; key into sources
  title: string; // thread title from the summary (see Privacy)
  updatedAt: string;
  fetchedAt: string;
  provider: string | null;
  model: string | null;
  review: Review; // see Review state
  flags: DetectorFlag[]; // Phase B; [] in Phase A
};
```

Thread IDs are unique across sources in practice; if the same ID appears under
two domains the entry is keyed `source:id`. Corrupt or version-mismatched cache
files are set aside as `threads.js.bad` and the cache starts empty (the index
is rebuildable).

Privacy: titles are derived from user text and are kept in the cache because
the list is unusable without them. The cache is gitignored; the spec states
this plainly so it is a conscious choice, not a leak.

## Review state

Lives in the index entry, so it survives re-syncs (a re-sync updates
`updatedAt` and flags but never resets `review`).

```ts
type Review = {
  status: 'pending' | 'accepted' | 'dismissed';
  dismissReason?: string;
  acceptedEvalId?: string;
  // Phase B
  verdict?: 'good' | 'bad' | 'unsure';
  note?: string;
  seconds?: number; // time spent, for the stats strip
};
```

Undo restores the previous `Review` from a one-step in-memory stack on the
server and also re-renders from a form POST, so it works without JS.

## Accept: thread to eval draft

Accept converts raw thread detail to an `EvalDraft` inside the tool and opens
the existing eval editor prefilled and **unsaved**. The developer picks the
capability, checks the expectation, and saves through the normal path.

Conversion (`domain/thread-to-draft.ts`, pure, tested):

- The reply to evaluate is chosen in the reader (a click on an assistant
  message). Superseded (retried-over) replies are selectable, so errored and
  looping replies work.
- Turns before it become `input` turns: `user` text, and `tool` turns for
  earlier tool calls (name, args from `inputs`, result from `outputs`).
- The expected tool is pre-seeded from the first tool call in the chosen reply
  when there is one; otherwise empty and the lint blocks save until set.
- `origin = { kind: 'thread-export', ref: '<source>/<threadId>#<seq>' }`.
- The draft id defaults to `thread-<first 8 of threadId>-<seq>`.

**Redaction.** Raw prod text passes through the tool, so the whole converted
draft goes through `redactValue` from `@tkottke90/evaluations` (the same
function the API's eval export uses) before it is placed in the form. The
editor shows what was redacted. The existing editor lint (secret and email
patterns, blocks save) is the second gate. Redaction is best-effort, as in the
API; the page says so, and the developer reviews the turns before saving.
Nothing unredacted is written to `data/`, `.cache/`, or logs.

The draft is carried to the editor in a one-time server-side token
(`/evals/new?from=<token>`), not in the URL, because it can be large.

## Pages and routes

The reader is rendered inline on `GET /import?selected=<key>` (the thread is fetched on demand while rendering), not as a separate fragment route.

New nav item **Import**. All routes use the existing local guard.

| Route                             | Purpose                                                                                                                                   |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /import`                     | Three-column page per the mockup: filters and list, reader, label panel. Query params carry source, status, model, detector, selected id. |
| `POST /import/sync`               | Streams NDJSON `SyncBatch` lines.                                                                                                         |
| `GET /import/thread/:id`          | Reader fragment (fetches detail on demand, in memory only).                                                                               |
| `POST /import/thread/:id/accept`  | Converts, stores token, redirects to `/evals/new?from=token`.                                                                             |
| `POST /import/thread/:id/dismiss` | Sets dismissed with reason.                                                                                                               |
| `POST /import/undo`               | Undoes the last accept or dismiss.                                                                                                        |

Without JS the list, reader and accept/dismiss work as links and form posts;
sync progress and keyboard shortcuts (Phase B) need JS, and the page says so.

## Phase B

- **Detectors** run over fetched detail (`domain/detectors.ts`, pure):
  `retried-reply` (an assistant message with `retryOf`, or superseded),
  `model-error` (assistant `status` error), `loop-guard` (a `hitl_prompt`
  from the loop or recursion guard, or N identical consecutive tool calls),
  `random-sample` (seeded random pick per model stratum, so the sample is
  stable between syncs). Flags are stored in the index. Detectors only
  exist for fetched details, so a thread whose detail failed has no flags.
- **Blind mode** hides the "why flagged" line and model name in the list and
  reader so labeling is not anchored; toggle persists in the cache.
- **Verdict panel**: good / bad / unsure, note, keyboard shortcuts, per-label
  seconds, stats strip (pending, accepted, dismissed, average seconds).

## Errors

| Case                                       | Behaviour                                                              |
| ------------------------------------------ | ---------------------------------------------------------------------- |
| Host unreachable, timeout, non-JSON        | Sync fails up front; one message naming the URL; cache untouched.      |
| Detail 404 (thread deleted since list)     | Counted as a failure for that id; entry not created.                   |
| Partial batch failure                      | Successful entries cached; failures listed with a Retry failed button. |
| Server lacks `retryOf`/`model`             | Note on the source; related filters disabled.                          |
| Cache unreadable                           | Set aside as `.bad`; start empty; banner explains.                     |
| Accepting a thread with no assistant reply | Disabled with a reason.                                                |
| Token expired or unknown on `/evals/new`   | Editor opens blank with a flash message.                               |

## Testing

- `threads-client`: external-orchestration tests with a fake `fetch`. Outbound
  contract (paths, `type=all`, concurrency within a batch), inbound handling
  (success, list 5xx, non-JSON, detail 404, abort between batches, skip of
  unchanged known ids). Notes the harness commit it targets.
- `thread-to-draft`: conversion cases (tool turns, superseded reply, no tool
  call, redaction applied, origin ref, id default) as unit tests.
- Cache: round trip, atomic write, corrupt file, re-sync preserves `review`.
- Detectors (Phase B): one test per detector plus stable random sample.
- Handlers: filtering, accept, dismiss, undo; plain functions, in-memory fs.
- E2E: a Playwright spec against a stub HTTP server on a throwaway port
  serving a small canned thread set: sync, filter, read, accept opens the
  editor prefilled, dismiss then undo. No real prod access, no model.

## Decisions

- Base URL only, no auth in the tool or the API.
- Batching is client-side; the API is not changed.
- Cache is an index, never message text.
- Accept converts raw detail in the tool (so errored and looping replies are
  importable) and redacts before anything is shown or saved.
- One spec, two phases; Phase A ships first.

## Known risks

- Raw private text transits the tool and is redacted by pattern matching only;
  a miss is possible. Mitigations: redact-then-lint, the developer reviews
  every draft, nothing raw touches disk.
- The unpaginated list will not scale past a few thousand threads.
- Detectors cannot flag threads whose details were never fetched.
