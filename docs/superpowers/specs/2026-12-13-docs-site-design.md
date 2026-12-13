# Documentation Site — Design

**Date:** 2026-12-13
**Status:** Awaiting review
**Supersedes:** the "front page stays blank, no header" and "no content migration" decisions in `2026-09-09-docs-site-11ty-design.md`. Everything else in that spec (workspace layout, Tailwind v4 theme port, Prism highlighting, `pathPrefix` handling, `docsBySection` collection) still stands.

Terms in **bold** (Release, Image Tarball, Current Version, Docs Page, Docs Section, Harness Docs) are defined in `GLOSSARY.md` under "Documentation Site".

## Why this exists

The existing `docs-site/` is a skeleton. This turns it into the public site for people using the app: a landing page that says why the project exists, a Downloads page, and real documentation. It ships as **one PR**.

The _why_ is the core of what the site communicates, in the author's own voice, blunt rather than salesy:

1. **Built for local-first models.** Other harnesses behave as if talking to a frontier model with a huge context window. That does not hold for local LLMs, so this harness treats context as scarce and pulls information in only when needed (LLM Wiki, Skill-Gated Tools, RLM — see the README's "Design philosophy").
2. **You control your data.** See "Data-control wording" below; it must be precise, not a slogan.
3. **It learns while it works with you.** The LLM Wiki is the agent's memory.

## Site structure

One shared header on all pages: logo + name left; **Home**, **Downloads**, **Documentation**, GitHub icon link right. Three routes:

### 1. Landing (`/`)

Hero with the tagline _"The agent harness built for local models, where you own your data and your agent learns as it works."_ and the existing screenshot (`docs/Images/image.png`). Then three cards, one per "why" point; a short "how it works" section (adapted from the README diagram); two calls to action (Download, Read the docs).

### 2. Downloads (`/downloads/`)

- Latest **Release** as a featured card: tag, date, size, link to release notes, and the one-liner with a copy button.
- Below it, the previous releases up to **5 total**, each with its own copy button, then a link to the GitHub Releases page for the rest.
- Prereleases and dry runs are excluded (a **Release** is defined that way).
- Copy buttons are the only client-side JS on this page.

One-liner (streams the **Image Tarball** into Docker; no file left on disk):

```bash
curl -fL https://github.com/tkottke90/amazing-hashbrown/releases/download/vX.Y.Z/amazing-hashbrown.tar | docker load
```

The card also shows a matching `docker run` snippet using the clean image name `amazing-hashbrown:vX.Y.Z`. The exact `docker run` flags (port, data volume, provider env vars) are verified against the `Dockerfile` and README while implementing, not guessed.

### 3. Documentation (`/docs/...`)

Under the header: an aside (Docs Sections → Docs Pages, current page highlighted) and a main region rendered as an article. Each **Docs Page** has:

- a sub-header line: `Last updated <date> · <Current Version>`;
- a **Copy as Markdown / Open in Claude / Open in ChatGPT** dropdown;
- previous/next links at the bottom;
- Prism highlighting (build-time, existing plugin).

Narrow screens: the aside collapses into a disclosure menu. **Out of scope:** search, "on this page" outline.

## Theme

The site uses the owner's personal TDK_Design Tailwind v4 theme, checked in verbatim as `docs-site/src/tdk-design.css` (tokens are edited there, never overridden in site CSS). It deliberately clears Tailwind's default colour, text-size, radius and shadow scales, so only the theme's semantic utilities (`bg-bg`, `text-fg`, `bg-surface-card`, `text-link`, `tdk-*` component classes, the `nav:` breakpoint) exist.

- **Dark mode:** follows the operating system, with a header toggle. The choice is stored in `localStorage` only. A small inline `<head>` script applies the theme before first paint, built from the same `resolveTheme` function the unit tests cover.
- **Fonts:** Source Sans 3 and Source Code Pro are self-hosted (`@fontsource`, latin subset) so the site makes no third-party requests. An E2E step asserts this.
- **Prose:** typography-plugin colours are mapped onto theme tokens so dark mode applies to page content. Fenced code blocks stay dark in both themes.

## Release data

- An 11ty global data file fetches Releases from the GitHub API **at build time**, filters to published non-prereleases, and shapes them into view data (pure function, unit-tested).
- **CI:** uses `GITHUB_TOKEN`; a failed fetch **fails the build**, so a deploy never publishes an empty Downloads page and the previous site stays up.
- **Local:** unauthenticated; on failure or offline, falls back to a small checked-in fixture of fake Releases with a loud console warning, so `npm run dev:docs` always works. The Playwright smoke test uses the same fixture.
- **Current Version** = tag of the newest Release in this data.

### Image name and old Releases

`release.yml` is changed so the saved tarball contains **both** the existing registry-prefixed tag and a clean `amazing-hashbrown:vX.Y.Z` tag (`bin/release.sh docker-save` accepts multiple image names). Releases up to and including v1.12.0 only contain the registry-prefixed name, so the site config holds a single `firstCleanTag` constant:

- Releases at or after it: one-liner + `docker run amazing-hashbrown:vX.Y.Z`.
- Older Releases: the one-liner gets an extra `&& docker tag <registry-name> amazing-hashbrown:vX.Y.Z`, so every Release ends with the same image name.

`firstCleanTag` is set when the first fixed Release is cut; until then it is unset and every Release uses the tag step. Delete the constant once all pre-fix Releases leave the 5-item window.

## Docs Page mechanics

- Every Docs Page also emits a sibling raw `.md` file at build time (frontmatter stripped, template tags resolved) at e.g. `/docs/concepts/llm-wiki.md`.
- **Copy as Markdown** fetches that file and writes it to the clipboard.
- **Open in Claude / ChatGPT** open `claude.ai/new?q=…` and `chatgpt.com/?q=…` with a prompt asking the model to read the page's absolute `.md` URL. Implemented as one small framework-free client component.
- **Last updated** = the page's last git commit date at build time, overridable with an `updated:` frontmatter field. The deploy workflow checks out with `fetch-depth: 0`.

## Content (Docs Sections)

Docs pages are authored fresh from the code, for users. `docs/App-Docs/*` and the ADRs stay internal; `App-Docs` is not migrated in this PR.

- **Start here:** why this exists; install from Downloads; connect a model provider; your first chat.
- **Concepts:** context is scarce; your data stays yours; LLM Wiki as agent memory; Skills and Skill-Gated Tools; Threads, Workspaces and Tasks; Dashboards and Widgets; Sub-agents and Roles; human-in-the-loop.
- **Guides:** configure providers (Ollama, Lemonade, Azure OpenAI, OpenAI-compatible); use the wiki; write a skill; schedule a task; build a dashboard.
- **Reference:** configuration (env vars and settings) only to start.

Concepts and Start here are written in full; each Guide is short but real. Every factual claim is checked against the code while writing.

### Data-control wording

State precisely: all state (threads, wiki, tasks, dashboards, config) lives on disk in directories the user owns; the app has no accounts and no telemetry of its own; prompts and wiki content leave the machine only if a provider is pointed at a remote endpoint, and this is said plainly beside the provider setup. The optional Prometheus `/metrics` endpoint is off by default and is documented as such.

[Issue #488](https://github.com/tkottke90/amazing-hashbrown/issues/488) (opt-in agent feedback to the project) will add the app's first outbound data path; that issue requires this wording to be updated in the same change.

## Hosting and deploy

- Custom domain `amazing-hashbrown.tdkottke.com`. A `CNAME` file is passthrough-copied into the site; `pathPrefix` resolves to `/` (the existing `configure-pages` `base_path` handling keeps working). The public site URL is one config value, used for the absolute `.md` URLs in the open-in-AI links.
- `deploy-docs.yml` triggers: `workflow_dispatch`; push to `main` touching `docs-site/**`; and **completion of the Release workflow** (not the tag push or `release: published`, because the Image Tarball is uploaded partway through `release.yml` and the deploy must run after it).
- **Manual prerequisites (owned by the repo owner, cannot be done in code):** Settings → Pages → Source = GitHub Actions; DNS CNAME `amazing-hashbrown` → `tkottke90.github.io`; set the custom domain and enforce HTTPS.

## Agent integration (Harness Docs)

`docs-site/content/docs/**` is added as a source for the **Harness Docs** index build, so the agent answers "how do I configure X" from the same pages users read. The landing and Downloads pages are not indexed. `docs/App-Docs` stays in the corpus until its content is migrated.

This is LLM-facing, so per the EDD rules an eval scenario is written **first** in the harness-docs suite (with a `purpose` and a question only the new pages answer). The author runs it; this spec does not claim it passes.

## Keeping docs accurate

- **Root `AGENTS.md`:** a rule that a change altering user-visible behaviour updates the matching Docs Page in the same PR, and a pointer to the `docs-site/` workspace. No CI gate.
- **`docs-site/AGENTS.md`** (new): authoring conventions — frontmatter fields (`title`, `section`, `order`, `updated`), Docs Section names, voice (blunt, no superlatives), verify claims against code, the data-control wording rule, how raw `.md` export and Harness Docs indexing affect writing (self-contained pages, no template-only constructs).
- **New skill `.claude/skills/docs-recommendations/`:** diffs the current branch against `main`, maps changed files to the user-visible behaviour they affect, compares against existing Docs Pages, and outputs ranked recommendations (update page X because Y; no page covers Z, add one under section S; flags Harness Docs impact). It **applies nothing**: the user reviews the recommendations first and approves any edits. Prompt-only; no CI hook. Mentioned in the root `AGENTS.md` as a pre-PR step.

## Testing

- **Unit (Mocha + Chai, `docs-site/src/`, tagged `[unit]`):** Release shaping (prerelease filter, newest-first, first 5), download-command builder including the `firstCleanTag` branch, last-updated derivation with frontmatter override, open-in-AI URL builder, raw-Markdown export. A `docs-site` `test` script is added so root `npm test` runs it.
- **E2E (Playwright `@smoke`):** serves the built `_site` with the Releases fixture, no network. Checks header links on all three pages; the featured card's command contains the tag and its copy button works; a Docs Page shows last-updated + Current Version; Copy as Markdown puts the page's raw Markdown on the clipboard; the aside collapses on a narrow viewport. Requires a static-server `webServer` entry for `_site` in the e2e config; follows `e2e/AGENTS.md`.
- Existing e2e specs are not modified; unrelated failures are reported as regressions.

## Out of scope

Site search, "on this page" outline, migrating `docs/App-Docs`, the agent-feedback feature (issue #488), versioned docs per Release.
