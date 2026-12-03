# Markdown `<audio>` support — design

Date: 2026-12-03
Status: draft, awaiting review

## Goal

Let the shared `Markdown` component (chat bubbles, wiki preview) render raw
`<audio>` elements, so TTS output and voice notes can be played inline.

## Scope

**In:** `<audio>` and `<source>` pointing at external `http(s)` URLs.

**Out (deliberately):**

- `<button>` — a sanitized button has no behavior (all `on*` handlers are
  stripped). Deferred until there is a concrete action model (quick-reply,
  named-action registry). Prompt-injection surface must be designed first.
- `<video>`, `<track>`, `autoplay`, `muted`.
- Audio artifacts (upload/store/serve via `/api/v1/artifacts/<id>`). The
  artifact store currently accepts only images, text, PDF and DOCX. Hosting
  generated audio ourselves is a separate, larger follow-up ("option B").

**Known limitation:** this only serves TTS/voice-note producers that expose
their own `http(s)` URLs (e.g. a local TTS server). Audio the app must store
itself needs the artifact follow-up.

## Design

### 1. Sanitize schema (`ui/src/lib/markdown-sanitize-schema.ts`)

- Add `audio` and `source` to `markdownSanitizeSchema.tagNames`.
- Attributes:
  - `audio`: `src`, `controls`, `loop`, `preload`, `title`
  - `source`: `src`, `type`
- `autoplay`, `muted`, and every `on*` handler stay stripped (not listed).
- `source` is only valid inside `audio`: add `source: ['audio']` to
  `ancestors`. This is in the Markdown schema only, not the shared SVG
  constants, so `svgSanitizeSchema` is unchanged.
- URLs: `src` on both tags is restricted by a tag-scoped regex
  (`/^https?:\/\//i`) in `attributes`, the same technique used for SVG
  `<use href>`. `protocols.src` alone is **not** enough:
  `hast-util-sanitize` treats scheme-less URLs (`/path`, `//host/path`) as
  safe, so relative and protocol-relative sources would pass. `javascript:`,
  `data:`, `blob:` and relative sources are all stripped. (Found when the
  first implementation test failed; the original draft of this spec assumed
  `protocols` was sufficient.)

### 2. Rendering (`ui/src/components/markdown.tsx`)

- Add an `audio` entry to `markdownComponents` backed by `MarkdownAudio`.
- `MarkdownAudio` always renders `controls` and `preload="none"`, overriding
  whatever the source specified. `preload="none"` means no network request
  happens until the user presses play, so a hostile URL cannot act as a
  render-time tracking pixel (same rationale as ADR-0071's `<use href>`
  restriction).
- Class `not-prose my-2 w-full`. Native player; no custom controls.
- `source` children pass through unchanged.

### 3. Tests and docs

Developer tests (Jest, `[unit]`):

- `ui/test/markdown-sanitize-schema.test.ts`:
  - `<audio src="https://…" controls>` survives.
  - `javascript:` / `data:` / relative `src` is stripped.
  - `autoplay`, `muted`, `onplay` are stripped.
  - `<source>` inside `<audio>` survives; a bare `<source>` outside is
    stripped.
  - `<video>` still stripped.
- `ui/test/markdown.test.tsx`:
  - Renders an `<audio>` with controls.
  - `preload` is `none` even when the source says `auto`.

E2E (`@smoke`, `@user-workflow`): mock a chat message containing `<audio>`
via `page.route()`; assert the audio element is visible with controls and no
request to the audio URL is made before play.

Docs:

- `ui/src/components/markdown.md`: add an "Inline audio" section and update
  "Supported Markdown features".
- `GLOSSARY.md` "Markdown Rendering & Inline SVG": note the audio addition.
- New ADR: allowlist addition, no autoplay, `preload="none"`, external URLs
  only, artifact audio deferred.

## Risks

- Remote audio URL still leaks the viewer's IP when played. Accepted: play is
  a user action.
- Large/slow remote files: native player handles buffering; no mitigation
  needed.
