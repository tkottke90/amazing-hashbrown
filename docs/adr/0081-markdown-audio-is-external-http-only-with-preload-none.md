# Inline Markdown audio is external `http(s)` only, never autoplays, and never preloads

TTS output and voice notes need to play inline in chat and wiki Markdown, so the Markdown Sanitize Schema (ADR-0071) gains `<audio>` and `<source>`. Chat and wiki content is LLM-authored and untrusted, so the addition is deliberately narrow:

- **`src` is restricted to absolute `http(s)` URLs by a tag-scoped regex**, not by `protocols.src` alone. `hast-util-sanitize` treats a URL with no scheme as safe, so relative (`/path`) and protocol-relative (`//host/path`) sources would otherwise pass `protocols` untouched. `data:`, `blob:` and `javascript:` are rejected by the same regex.
- **No `autoplay`, `muted` or `on*` attributes survive**, so LLM-authored text can never start playback by being rendered.
- **`preload="none"` is forced by the `audio` component override**, regardless of what the source says. Without it the browser fetches metadata on render, which makes any rendered message a tracking pixel for an arbitrary URL — the same read-receipt vector ADR-0071 closes for SVG `<use href>`. The sanitize schema can allow or deny an attribute but can't rewrite its value, so the override is where this is enforced; `controls` is forced for the same reason (an audio element without controls is invisible).
- **`<source>` is only valid inside `<audio>`** (schema `ancestors`).
- **Playing the audio is an explicit user action**, so the remaining exposure — the viewer's IP reaching the audio host once they press play — is accepted, at the same trust level as clicking an ordinary external Markdown link.

Audio the app must host itself (generated TTS files, uploaded voice notes) is **not** covered. The artifact store only accepts images, text, PDF and DOCX today, so this change only serves producers that expose their own URL (for example a local TTS server). Hosting audio is a separate decision.

## Considered Options

- **Allow `autoplay`** — rejected: unsolicited sound from model-authored text is hostile, and browsers block it anyway until the page has had user interaction, so it would work inconsistently.
- **A custom audio player component** — rejected: the native player is accessible, keyboard-operable and free; a custom one is more code with nothing to gain here.
- **Rely on `protocols.src` for the URL rule** — rejected: it lets relative and protocol-relative URLs through (found when the first schema test failed), so a tag-scoped regex is used instead.
- **Add audio artifact support now** — deferred: needs backend upload, classification and serving changes, and nothing produces audio files yet.
- **`<video>`/`<track>`** — not added: nothing asked for them.
