# Docs restructure: area-based tree, UI/YAML tabs, full Settings coverage

Status: design, pending review. Follows `2026-12-13-docs-site-design.md` (the site scaffolding, PR #489).

## Problem

The docs read like a brochure. They are organized by content type (Start here / Concepts / Guides / Reference), pages are broad, and they describe configuration only as `config.yaml`. Neither provider page mentions the UI, so a reader who configures through Settings gets no help. A reader needs to find the answer to a specific question ("how do I add an Ollama provider", "what does Top K do") on one short page, in the way they are configuring the app: through the UI or through YAML.

## Scope

This is the first of several sub-projects. Each content area (Chats, Wiki, Workspaces, Dashboards, Activity & reports) gets its own spec, plan and PR later.

**In this sub-project**

1. A new information architecture: top-level folders are app areas; the directory tree is the page tree.
2. Nested sidebar navigation, breadcrumbs, "In this section" lists, redirects from old URLs.
3. A UI/YAML tabs convention rendered from plain Markdown.
4. Verification: YAML snippets tested against the real config schemas.
5. All 18 existing pages moved into the new tree (text unchanged outside Settings).
6. The **Settings** area written in full, about 35 pages, counting each folder's `index`, with screenshots.

**Out of scope**

- Rewriting content for any area other than Settings.
- Pages for Inbox, Monitoring, Threads, Thread Reports and Workspace Retrospectives. The Activity & reports folder exists as a landing page only until its own sub-project; nothing is written about screens not yet verified against the code.
- A CI check for stale screenshots (see "Known limits").
- Generating the Reference lookup page from schemas (follow-up).

## 1. Information architecture

Top-level areas, in sidebar order:

| Area               | Folder                  | Contents today                                                                                      |
| ------------------ | ----------------------- | --------------------------------------------------------------------------------------------------- |
| Get started        | `get-started/`          | `why`, `install`, `connect-a-provider`, `first-chat`                                                |
| Chats              | `chats/`                | landing page; `human-in-the-loop` and `sub-agents` moved in                                         |
| Wiki               | `wiki/`                 | `llm-wiki`, `use-the-wiki`                                                                          |
| Workspaces         | `workspaces/`           | `workspaces-and-tasks`, `schedule-a-task`                                                           |
| Dashboards         | `dashboards/`           | `dashboards`, `build-a-dashboard`                                                                   |
| Activity & reports | `activity-and-reports/` | landing page only (Threads, Inbox, Monitoring, Thread Reports, Workspace Retrospectives come later) |
| Settings           | `settings/`             | rewritten (section 6)                                                                               |
| Concepts           | `concepts/`             | `context-is-scarce`, `your-data`, `skills`                                                          |
| Reference          | `reference/`            | `configuration` (kept as one lookup page)                                                           |

Today's `configure-providers` and `write-a-skill` are absorbed into Settings. "Information" was rejected as a label because it says nothing about what is inside; "Activity & reports" names the content (what the agent has done or is doing).

### Page tree is the directory tree

- A folder's `index.md` is the parent page; the other files in the folder are its children. Folders nest to any depth.
- Every folder must contain an `index.md`. A folder without one fails the build.
- Frontmatter is `title`, `order` (position among siblings), and optional `updated`. The `section:` field is removed; a page that still has it fails the build.
- The URL is the path: `content/docs/settings/model-providers/add-an-ollama-provider.md` serves `/docs/settings/model-providers/add-an-ollama-provider/`.
- Terms: a **Docs Section** becomes a top-level area folder (update the `GLOSSARY.md` entry).

### Page-splitting rule

A settings section gets child pages only if it has more than one distinct task or object. A section that is a single form (General, Storage, Model Settings, Embeddings, Tools) stays one page. This rule is written into `docs-site/AGENTS.md` so later areas follow it.

Each page answers one question, and each `##` section is self-contained and under about 3,000 characters, because the Harness Docs indexer cuts at that size.

## 2. Navigation

- **Tree builder.** A pure function in `docs-site/src/docs-tree.js` turns the list of pages into a tree (parent from the directory, siblings sorted by `order` then title). Unit-tested. Templates only render the result.
- **Sidebar.** Renders the tree with nested `<details>`/`<summary>`. The branch containing the current page is open, other branches are collapsed. Works without JS.
- **Breadcrumbs** above the page title, from the tree.
- **"In this section"**: a parent page ends with an auto-generated list of its children.
- **Previous/next** follow the tree depth-first.
- **Collections.** `docPages` and `docsBySection` in `.eleventy.js` are replaced by the tree; `SECTION_ORDER` and `sectionRank` are removed. Area order is a single constant in `docs-tree.js`.

## 3. Redirects

The host is a static DigitalOcean Space with no server-side redirects. A page declares its previous location with `redirectFrom:` (a list of URLs) in frontmatter. The build emits a stub at each old URL: meta refresh plus `<link rel="canonical">` to the new URL, with a visible link as fallback. Stubs are generated outside `content/docs/`, so they never enter the Harness Docs index or the raw Markdown export.

A unit test holds the 18 current URLs and fails if any resolves to nothing.

## 4. UI/YAML tabs

Authoring stays plain Markdown, the same approach as screenshot figures (`src/figure.js`): the source is readable in the raw export, "Copy as Markdown", and the agent's Harness Docs index; a markdown-it rule adds the behaviour.

````markdown
## Add an Ollama provider

#### In the app

1. Open **Settings → Model providers** and select **Add provider**.

![Add provider dialog](/img/docs/settings-provider-add-light.png 'The Add provider dialog')

#### In config.yaml

```yaml
providers:
  - name: local-ollama
```
````

Rules:

- A tab group is a run of consecutive `####` headings whose titles are all in one fixed list, with the content between them. The list is one constant: `In the app`, `In config.yaml`, `With an environment variable`. Any other heading, at any level, ends the group. A `####` heading outside the list never starts one and renders normally.
- A group with only one variant fails the build.
- **Without JS** the group renders as stacked sections under their headings (the default HTML). Raw export and the agent index see the same plain headings.
- **With JS** `site.js` upgrades each group to a tab list (`role="tablist"`, roving tabindex, arrow keys). The reader's choice is stored in `localStorage` and applied to every tab group on every page. Default for a first visit is `In the app`.
- Headings stay in the DOM, so deep links and the page outline reach hidden tabs.
- Both variants must fit inside one `##` section's indexing cap. A longer procedure gets its own page.

Trade-off: browser find does not search a hidden tab. Accepted; the stacked fallback and the remembered preference keep it tolerable.

## 5. Verification

1. **YAML snippets (automated).** A test in `api/` reads every Docs Page, extracts each ` ```yaml ` fence under an `In config.yaml` heading, and validates it with the same section schemas the API loads config with (for example `ProviderSchema` for `providers`). An unknown key or wrong type fails the test. A fence that is deliberately illustrative is marked ` ```yaml skip ` and the surrounding text says why. Coverage is limited to keys that have a schema; the plan lists the ones that do not.
2. **UI claims (author-verified).** No practical automation exists for prose like "select Add provider". Mitigations: write UI labels in bold exactly as rendered; read the component for every step before writing it; the screenshot `ready` checks wait on the labels the page text mentions, so a rename breaks the capture run; run the `docs-recommendations` skill before the PR.
3. **Screenshots.** Extends `e2e/screenshots/shots.ts`: one shot per Settings panel plus the dialog or drawer a page is about. About 20 shots (40 PNGs with dark variants). Child pages about the same screen share a shot. Settings reads live config, so capture seeds a throwaway config directory with the existing home-lab demo story. No real keys or paths appear; keys show in the UI's masked form. The capture script runs a lossless PNG optimizer to limit repository growth.

## 6. Settings content (provisional page list)

Provisional until each panel is read line by line while writing the plan. The splitting rule from section 1 decides the final shape.

```
settings/
  index                      layout of Settings, save/discard bar, where config.yaml lives
  general                    log level, port, update check
  storage                    database path, storage paths
  workspaces/
    git-credentials
    issue-trackers
    sub-agent-roles
  model-providers/
    add-an-ollama-provider
    add-an-openai-compatible-provider
    add-an-anthropic-provider      (plus any other provider type the modal offers)
    model-entries
    default-provider-and-context-budget
    favorite-models
    provider-options               lookup of every option
  model-settings             temperature, top-p, top-k, seed, repeat penalty, context size
  embeddings                 enable, type, model, base URL, API key
  agent-behavior/
    conversation-history
    after-agent-pipeline
    tracing
    display-options
  tools                      tool access table
  mcp-servers/
    add-an-mcp-server
    mcp-authentication
  skills/
    create-a-skill           (absorbs write-a-skill)
    skill-details
    skill-files
    skill-tools
    skill-evals
  notifications/
    api-keys
    webhooks
```

Voice and data-control wording follow `docs-site/AGENTS.md`. Every claim is checked against the code or `GLOSSARY.md`.

## 7. Delivery

- **PR 1:** foundation (tree, sidebar, breadcrumbs, redirects, tabs, YAML schema test), all 18 pages moved with redirects, and the `model-providers/` subtree written with screenshots. This proves each mechanism on real content before it is repeated.
- **PR 2:** the rest of Settings.
- **Later sub-projects:** Chats, Wiki, Workspaces, Dashboards, Activity & reports, each with its own spec.

## 8. Testing

- **Unit (Mocha, `docs-site/src/`):** tree builder (nesting, ordering, folder without `index.md`, leftover `section:`); tab grouping (whitelist, single-variant failure, non-group `####`); redirect map (every old URL resolves).
- **API-side:** YAML snippet validation (section 5).
- **E2E (`e2e/tests/011-DocsSite.spec.ts`):** the nested sidebar opens the current branch; tabs switch and the choice persists across pages; with JS disabled both variants are visible; an old URL redirects to the new page.
- Existing `src/images.test.js` keeps checking that screenshot references and files agree.

## 9. Housekeeping in the same PR

- `docs-site/AGENTS.md`: new structure, the `####` tab convention, the splitting rule, redirects.
- `GLOSSARY.md`: update **Docs Section** and **Docs Page**.
- `ui/AGENTS.md`: one line pointing to the rule that a UI change to a captured screen re-runs `npm run docs:screenshots`.

## Items to verify while planning

These are unknown today; the plan resolves each before implementation starts.

- Whether `api/src/scripts/build-harness-docs-index.ts` handles nested folders and `index.md` files. If it assumes a flat layout it changes in PR 1.
- Whether `raw-markdown.js` and `images.test.js` assume the old paths.
- Which config keys have no exported schema, so the YAML test cannot cover them.
- The exact provider types the add-provider modal offers, and which settings have an environment-variable equivalent (these decide the tab variants per page).

## Known limits

- Screenshots go stale silently. A pixel-diff CI job was considered and rejected: flaky, and it fails on unrelated UI changes. The backstop is the existing manual re-run rule.
- UI prose is verified by the author, not by a test.
- About 4 MB of new PNGs (before optimization) plus repository history growth on each regeneration.
