# AGENTS.md — docs-site

The public website: landing page, Downloads, and the user documentation. Eleventy 3 + Nunjucks + Tailwind v4. Read the root `AGENTS.md` first for the pre-commit checks. Terms in **bold** (Release, Image Tarball, Current Version, Docs Page, Docs Section, Harness Docs) are defined in the root `GLOSSARY.md` under "Documentation Site". Design: `docs/superpowers/specs/2026-12-13-docs-site-design.md`.

## Commands

```sh
npm run dev:docs                                # from the repo root; live reload
npm run test --workspace docs-site              # Mocha unit tests
npm run serve:fixture --workspace docs-site     # serve with fake Releases (what the e2e suite uses)
```

## Layout

- `content/docs/**/*.md` — Docs Pages. One Markdown file each. Nothing else goes in this directory: everything in it is published _and_ indexed for the agent (see "Docs Pages are also agent input").
- `content/index.njk`, `content/downloads.njk`, `content/_includes/` — landing page, Downloads page and layouts.
- `content/_data/releases.js` — fetches GitHub Releases at build time. `content/_data/site.js` — site URL, repo, `firstCleanTag`.
- `src/*.js` — pure logic (release shaping, download commands, last-updated dates, open-in-AI links, raw Markdown export), each with an adjacent `*.test.js`. Put new logic here, not in templates.
- `content/js/site.js` — the only client script. Pages and commands must stay readable without it.

This workspace is plain ESM JavaScript with `// @ts-check` and JSDoc, not TypeScript, because Eleventy loads these files directly with no build step.

## Writing a Docs Page

Frontmatter:

```yaml
---
title: Install
section: Start here # Start here | Concepts | Guides | Reference
order: 2 # position within the section
updated: 2026-12-01 # optional; overrides the git commit date
---
```

- **Voice:** direct and plain. No superlatives, no marketing. Say what a thing does and what it does not.
- **Verify every claim against the code.** Read the code or the `GLOSSARY.md` entry before writing a sentence about behaviour. If you cannot verify a UI detail, leave it out or say so. A wrong doc is worse than a missing one.
- **Data-control wording is precise.** The app has no accounts and no telemetry; prompts leave the machine only via a remote provider the user configures; the one outbound call of its own accord is the opt-in update check. Never write "your data never leaves your machine" without that qualification. Issue #488 (opt-in agent feedback) will add an outbound path; when it ships, this wording and `concepts/your-data.md` must change in the same PR.
- **Links to other pages are root-absolute:** `[Install](/docs/start-here/install/)`, `[Downloads](/downloads/)`. Not relative — the raw `.md` copy is read outside the site and absolute links are rewritten with the site URL there.
- **No template syntax** (`{{`, `{%`) in a Docs Page. The raw Markdown export throws on it.
- **No double square brackets** (`[[`) in a Docs Page, even in code spans. The Harness Docs index treats them as wikilinks and fails the API build on a broken one.
- Don't repeat the page title as an `# H1`; the layout renders it. Start with prose, then `##` sections. Each `##` section should make sense on its own.

## Screenshots

Screenshots are generated, not hand-captured: `npm run docs:screenshots` (repo root) drives the real UI with Playwright against a throwaway config directory, using mocked or seeded demo data, and writes `docs-site/content/img/docs/<id>-light.png` and `<id>-dark.png`. The PNGs are committed. Stop `npm run dev:api` / `dev:ui` first; the script starts its own servers and never reuses yours, so it cannot touch your real data.

- Screens are defined in `e2e/screenshots/shots.ts` (one entry each: id, alt, caption, setup, ready). To add one: add an entry, run the command, commit both PNGs, then reference it from a page. All shots use one demo story (a home-lab owner) so images agree with the docs text.
- In a page, write plain Markdown: `![Alt text](/img/docs/wiki-graph-light.png "Caption")`. The `-light.png` name is what makes it a figure; the dark sibling is picked up automatically and shown in dark mode. Alt text and a caption are both required (the build throws without them): alt text is the only thing an AI reader of the "Copy as Markdown" export gets.
- `src/images.test.js` fails if a page references a missing PNG or a screenshot is no longer referenced. It does not regenerate anything.
- **Screenshots go stale silently.** If a change alters a screen that has a screenshot, re-run the command and commit the new images in the same PR.

## Theme

Styling comes from the owner's personal TDK_Design theme, `src/tdk-design.css`, imported by `src/tailwind.css` (which holds only site-specific rules: prose colour mapping, Prism tokens). Change tokens in the theme file; don't override them elsewhere.

- The theme **clears Tailwind's default palette, type scale, radii and shadows**. Classes like `bg-blue-600`, `text-foreground`, `text-4xl` or `shadow-lg` compile to nothing without any error. Use the theme's vocabulary: `bg-bg`, `text-fg`, `text-fg-muted`, `bg-surface-card`, `border-border`, `text-link`, the `apple-*` / `steel-blue-*` / `chestnut-rose-*` ramps, `tdk-*` component classes, and the `nav:` breakpoint (not `md:`). After editing a template, grep the built `content/css/site.css` for each new utility.
- The theme restyles bare `a`, `code` and headings. Links used as buttons or nav need `no-underline` (the `tdk-btn` / `tdk-header-link` classes already do).
- Fonts are self-hosted from `@fontsource` (copied to `_site/fonts` by `.eleventy.js`; referenced from `src/fonts.css`). Adding a weight means adding the `@font-face` rule and the passthrough entry. Don't link a CDN: the E2E suite fails on any cross-origin request.
- Dark mode follows the OS, with a header toggle that stores `theme` in `localStorage`. `src/theme.js` is the single source for the decision; the inline head script is generated from it, so keep `resolveTheme` self-contained.

## Docs Pages are also agent input

At build time `api/src/scripts/build-harness-docs-index.ts` indexes every Docs Page into the **Harness Docs** corpus behind the agent's `search_harness_docs` tool, one wiki page per `##` section, capped at about 3,000 characters. So: keep sections short, make each one self-contained (no "as above"), and put the term being defined in the heading.

## Releases and the image name

The Downloads page lists the last five **Releases**, newest first, from the GitHub API at build time. In CI a failed fetch fails the build; locally it falls back to `src/fixtures/releases.json` with a loud warning (those releases are fake).

Releases up to and including v1.12.0 only contain the registry-prefixed image name. `firstCleanTag` in `content/_data/site.js` is the first Release whose tarball also carries `amazing-hashbrown:<tag>`. While it is unset every Release gets an extra `docker tag` step in its command. **After cutting the first Release that includes the `release.yml` change, set `firstCleanTag` to its tag.** Delete the constant, and the branch that uses it, once all older Releases have left the five-item window.

## Deploying

`.github/workflows/deploy-docs.yml` runs on manual dispatch, on pushes to `main` that touch `docs-site/**`, and when the Release workflow completes successfully. It checks out full history (last-updated dates come from git), builds with `ELEVENTY_PATH_PREFIX=/amazing-hashbrown/`, and syncs `_site` to `personal_website/amazing-hashbrown` in the DigitalOcean Space with `tkottke90/ci-actions/actions/s3-upload` (files removed from the build are deleted there too). The site is served at `https://tdkottke.com/amazing-hashbrown/`; that full base URL lives in `content/_data/site.js`, and changing where the site is served means changing both it and the prefix in the workflow.

## Tests

Unit tests are Mocha + Chai, tagged `[unit]` per the root `AGENTS.md`. The UI is covered by `e2e/tests/011-DocsSite.spec.ts`, which runs against `serve:fixture` in its own Playwright project, so a UI change here needs that spec updated in the same PR.
