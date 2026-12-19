# Dashboard Widgets

The dashboard widget system: file-backed cards of system/agent/user information, rendered on a per-user dashboard.

## Language

**Widget**:
One self-contained unit of dashboard content, persisted as its own file and discriminated by `type`. Each widget type defines its own payload on top of the fields every widget shares (`title`, `subtitle`, `order`).
_Avoid_: Card, tile, block

**Dashboard**:
A named collection of Widgets, stored as one subfolder on disk. Users can create, switch between, rename, and delete Dashboards; each keeps its own Widgets and Dashboard Metadata independent of every other Dashboard.
_Avoid_: Board, page

**Dashboard Id**:
A Dashboard's permanent identifier, assigned once at creation and never changed — it names the Dashboard's on-disk subfolder and is unaffected by renaming. Generated via `randomUUID()` for new Dashboards; the original Dashboard keeps its pre-existing id, `default` (see ADR-0017).
_Avoid_: Slug, key, dashboard slug

**Dashboard Name**:
A Dashboard's mutable, user-facing display label, editable at any time. Not required to be unique — a Dashboard's identity is carried entirely by its Dashboard Id, never by Name.
_Avoid_: Title, label

**Dashboard Metadata**:
A Dashboard's own persisted file, holding its Name, Description, and Density — the per-Dashboard analogue of Widget Frontmatter, but describing the Dashboard itself rather than one of its Widgets. See ADR-0018.
_Avoid_: Dashboard config, dashboard settings (the UI panel that edits it, not the stored file)

**Density**:
A Dashboard Metadata field, `compact` or `roomy`, controlling that Dashboard's grid row height/spacing. Defaults to `compact`.
_Avoid_: Spacing, grid size

**Widget Frontmatter**:
The YAML metadata block at the top of a widget's file: the fields every widget shares (`title`, `subtitle`, `type`, `order`), plus whatever scalar fields that widget's type needs (e.g. Big Number's `value`/`unit`, Line Graph's `color`, Pie Graph's `colors`).
_Avoid_: Metadata, header

**Widget Body**:
The widget file's content below the frontmatter delimiter. Its meaning is type-specific: Markdown's Body is free-text prose; an SVG Widget's Body is its SVG Source; Line Graph's and Pie Graph's Body is a CSV Body; Big Number has no Body at all.
_Avoid_: Content (ambiguous once more than one type exists)

**CSV Body**:
A Line Graph or Pie Graph widget's Body: plain two-column CSV text with a required `label,value` header row, parsed into `{labels, values}` at load time. No quoted-field escaping — a label containing a comma is a validation error, not an edge case to support.
_Avoid_: Data payload, series data

**Color Override**:
A widget's own `color` (Line Graph) or `colors` (Pie Graph) Widget Frontmatter field, replacing the default palette (`getDomainColor`) for that widget's rendering. Values must be hex strings (`#rgb` or `#rrggbb`); Pie Graph's `colors` apply positionally to its CSV Body's labels and cycle if shorter than the label count.
_Avoid_: Theme, palette override

**Widget Payload**:
A widget's type-specific fields, excluding the shared `title`/`subtitle`/`order` — Markdown's Widget Body; an SVG Widget's SVG Source; Big Number's `value`/`unit`; Line Graph's and Pie Graph's CSV Body plus Color Override. The only part of a widget an Agent or the CLI may write.
_Avoid_: Content (see Widget Body's own avoid-note), data

**Widget Metadata**:
A widget's shared, type-independent fields: `title`, `subtitle`, `order`, `w`, `h` — a subset of its Widget Frontmatter that excludes `type` and any Widget Payload scalars. Editable only through the UI — the drawer's form fields for `title`/`subtitle`, direct grid drag-and-resize for `order`/`w`/`h` — never part of an Agent or CLI write.
_Avoid_: Frontmatter (broader — includes `type` and Widget Payload scalars too)

**Widget Size**:
A widget's `w`/`h` Widget Metadata fields — its span in grid columns/rows. Clamped per widget `type` to `[type minimum, 12×8]`; each type's minimum is a fixed constant, not user-configurable. A widget file that predates these fields reads as its type's minimum (ADR-0009); raising a type's minimum later clamps a pre-existing, now-too-small explicit value up to it the same way, at the same parse-time boundary (ADR-0044).
_Avoid_: Dimensions, bounds

**Edit Mode**:
A dashboard-wide toggle state that enables grid drag (Reorder) and resize-handle (Widget Size) interactions on widgets, and gates both Ghost Cell rendering and Spacer Widget visibility. Other dashboard interactions are disabled while it's active. Purely a client-side UI state — never itself persisted; every dashboard load starts with it off regardless of how the previous session left it.
_Avoid_: Edit state, drag mode

**Spacer Widget**:
A Widget type with no content of its own — pure grid-occupying whitespace a user places and reorders like any other Widget, giving manual control over layout gaps without absolute positioning. Invisible outside Edit Mode; in Edit Mode it renders as a labeled, draggable, resizable placeholder like any other widget, minus a title/subtitle/provenance footer.
_Avoid_: Whitespace widget, blank widget, filler

**SVG Widget**:
A Widget type whose whole purpose is one hand-authored drawing (diagram, icon, badge, gauge, logo) rather than prose. Its Widget Body is its SVG Source; it has no payload scalars. Rendered through the same SVG Sandbox and the SVG subset of the Markdown Sanitize Schema as inline Markdown SVG, so the two surfaces share one sanitize policy.
_Avoid_: Custom widget, image widget, drawing widget

**SVG Source**:
An SVG Widget's Body: raw SVG markup that must be exactly one root `<svg>` element once parsed. Anything else is invalid — shown as an inline "Invalid SVG" state in the card, and rejected with a 400 when written through the API — while the stored text is never altered.
_Avoid_: SVG content, SVG payload

**Ghost Cell**:
A decorative, non-interactive overlay shown only in Edit Mode over grid cells no Widget currently occupies — a dashed, 50%-opacity visual aid for arranging Widgets and Spacer Widgets. Never a drop target itself; see ADR-0011 for how its occupancy is computed.
_Avoid_: Ghost card (collides with Widget Card, the shared widget shell component), empty cell

**Reorder**:
The drag operation that moves a dragged widget to the position of whichever widget it's dropped on; every widget between the dragged widget's old and new slot shifts by one position. Supersedes #179's own "swap" description — a drop never exchanges just two widgets' positions, it's a full splice.
_Avoid_: Swap, move

**Widget Source**:
Which of a widget's write surfaces produced its last write: `manual` (the UI drawer), `agent` (an agent's conversational tool call, or a CLI-driven automation script — both count as the same source), or the reserved `system` (application-collected metadata nobody asked for; no producer exists yet — tracked by #320). A widget whose file predates this field reads as `manual`. Set by the calling code only — never a field the request body or an agent's tool-call arguments can supply.
_Avoid_: Provenance, writer, author

**Widget Maintainer**:
An optional free-text label on an `agent`-sourced widget, naming the automation or person responsible for its ongoing updates (e.g. a script name). Settable only by an Agent/CLI write, never by the UI drawer; preserved across any later write that doesn't resupply it. `system`-sourced widgets never have one (see System Widget).
_Avoid_: Owner, author

**Dashboard Widget Target Snippet**:
A ready-to-paste natural-language sentence, copied from a writable Widget's own copy-targeting button, naming that Widget's Dashboard Id, Dashboard Name, Widget Id, Widget Title, and type — everything an Agent or the CLI needs to resolve `update_dashboard_widget_content`'s `dashboardId`/`widgetId` without any other lookup. Not offered on System Widgets or Spacer Widgets, neither of which has a Widget Payload an Agent/CLI write could ever touch. See ADR-0019.
_Avoid_: Targeting snippet, copy snippet, targeting info

### System Widgets

**System Widget**:
A widget with `source: 'system'` whose payload is never stored in its file and never written by a person, Agent, or CLI — the dashboard read handler resolves it live, every time, from the app's own data via a Metric. Its Widget Metadata (title, subtitle, position, size) is file-backed and editable like any widget; only its payload is live-only.
_Avoid_: Live widget (and don't call it "telemetry" — that word names the Prometheus Telemetry Endpoint, a different feature)

**Metric**:
A named, fixed computation a System Widget can display — one query against the app's own data (e.g. `workspace-count`, `usage-by-provider-tokens`), registered in code rather than user-definable. Chosen from a fixed catalog when a System Widget is created; the widget's frontmatter stores only the chosen Metric's id, never its result.
_Avoid_: Stat, KPI, system metadata

**Metric Registry**:
The in-process lookup from a Metric's id to the function that computes its current value, called directly by the dashboard read handler against the app's own stores — never over HTTP, never from a widget's file.
_Avoid_: Metrics API, producer registry

**Value Format**:
An optional hint a Metric sets on its own resolved value, telling whatever renders it how to display its numbers. Declared by the Metric itself, never inferred by a renderer from the Metric's id — a renderer that understands a given Value Format applies it; one that doesn't, ignores it and shows the number unformatted. Currently the only defined Value Format is Compact Number Format, applicable to a Pie Graph-displaying Metric's values.
_Avoid_: Display format, render hint, formatting flag

**Compact Number Format**:
The Value Format that abbreviates a number into its largest applicable thousand/million/billion tier with a `k`/`M`/`B` suffix, rounded to at most one decimal place and dropping the decimal when it rounds to `.0` — e.g. `178693706` renders as `178.7M`, `122013` as `122k`. A number's unabbreviated form stays available on hover. A manually-authored widget's values (not backed by a Metric) never carry a Value Format and so are never shown this way.
_Avoid_: Abbreviated number, short number, k/M notation

**Failure Rate**:
The `failure-rate-by-tool` Metric's own computation, scoped to that one Metric — not a general error-rate concept: `failed / total`, grouped by tool-call span name, where "failed" means that span's `error` is non-null. HITL-interrupted tool calls already carry `error: null` (ADR-0075), so they're never counted as failed.
_Avoid_: Error rate, success rate

# AfterAgent & Wiki Write Scope

The background pipeline that inspects each conversational turn for durable knowledge and files it into the wiki, and the rule set that decides which wiki domain(s) a given turn — chat or AfterAgent — may write to.

## Language

**Wiki Domain**:
One named knowledge base an agent can read or write. `user` and `self` are the two built-in Wiki Domains, scaffolded at boot; any further one is created on demand via `wiki_create_domain`/`wiki_register_domain`. No Wiki Domain, including `self`, is special-cased anywhere in the write or persistence path — only Write Scope narrows which Wiki Domains a given write may target.
_Avoid_: Wiki, knowledge base, domain id

**Write Scope**:
The set of wiki domains a given turn may write to, resolved fresh on every write (by `resolveWikiWriteScope`) from the originating thread/workspace — never fixed once when an agent is built, since an unbound workspace's exclusions depend on other workspaces' bindings, which can change independently. One of three kinds: Locked Scope, Open Scope, Unresolved Scope.
_Avoid_: Permission, access level, write policy

**Locked Scope**:
A Write Scope restricted to exactly one domain: the originating workspace's Bound Wiki. The only domain ever offered to AfterAgent's extraction step, or accepted by a chat write tool, under this scope.
_Avoid_: Restricted scope, project scope

**Open Scope**:
A Write Scope covering every wiki domain not Bound to a _different_ workspace — the default for a workspace (or global chat) with no Bound Wiki of its own. Deliberately broad by design, for throwaway/no-commitment workspaces and global contexts; it is not itself a topical-relevance filter.
_Avoid_: Unrestricted scope, default scope

**Unresolved Scope**:
A Write Scope returned when the originating thread or workspace can't be determined at all. Denies every write; the fail-closed case.
_Avoid_: Unknown scope, null scope

**Bound Wiki**:
The one wiki domain a workspace is tied to via its `wikiId`. Binding is what turns a workspace's Write Scope from Open to Locked; an unbound workspace has no Bound Wiki and stays in Open Scope.
_Avoid_: Linked wiki, assigned wiki, dedicated wiki

**Domain Fit Score**:
A 1–10 integer the `extract` step assigns to the one domain it already picked from the candidate list, rating how well the content actually matches that domain — independent of whether the content is worth saving at all (that's `classify`'s job). Only meaningful under Open Scope; under Locked Scope there is exactly one candidate, so nothing to score.
_Avoid_: Confidence score, relevance score, match score

**Write Band**:
A Domain Fit Score of 8–10. The content commits immediately, the same way every AfterAgent write does today.
_Avoid_: High confidence, auto-write

**Review Band**:
A Domain Fit Score of 5–7. The pipeline makes no registry writes of its own and instead creates a Placement Review Task to let a human decide.
_Avoid_: Medium confidence, needs review

**Drop Band**:
A Domain Fit Score of 1–4. Treated exactly like AfterAgent's other no-op cases (an unrecognized domain, an empty candidate list) — nothing is written, nothing is staged, no provenance is kept.
_Avoid_: Low confidence, discard

**Placement Review Task**:
A task AfterAgent creates for a Review Band item instead of writing it — self-contained (title, extracted body, tags, the tentatively-matched domain and its Domain Fit Score), `assignedTo: 'agent'`, no trigger. Its own run asks the user where the content should go (or whether to drop it) and performs the actual write itself, through the ordinary wiki write tools — AfterAgent's pipeline never touches the registry for a Review Band item itself. It sets `origin: 'agent'` for provenance only; for execution it is an ordinary task (standard agent builder with `ask_user`, no Role, takes its scope's running slot, crash recovery escalates to the user) — `isSubAgentTask()` is false for it.
_Avoid_: Review queue, triage task, staging item

**Disposition**:
The `identified` AfterAgent outcome's own record of what actually happened to the knowledge it found: `written` (landed in the Write Band) or `review` (handed to a Placement Review Task). Distinct from the outcome itself — `identified` always means "worth saving," Disposition says where it ended up.
_Avoid_: Result, status, action

# Wiki Memory Kinds

What kind of thing a piece of remembered knowledge is, independent of which wiki domain it lands in. Telling the kinds apart is what keeps the agent's recalled experience from being read back as standing documentation.

## Language

**Episode**:
A record, always written as of a moment ("On 11-28 the live gate verified 4/4 hosts"), of something the agent observed, did, or verified in a session — an event, an outcome, or a status as it stood then. Never becomes false, only less relevant as its subject changes; the test is that it cannot be restated as a present-tense claim without losing the event.
_Avoid_: Experience note, session note, log entry, memory

**Fact**:
A claim about a subject meant to be read as currently true until contradicted. Can go stale when its subject changes, however stable or volatile that subject is.
_Avoid_: Knowledge (too broad), note

**Runbook**:
A stored, reusable how-to: ordered steps to operate or accomplish something. Created deliberately by a person or a later promotion step — never straight from a single Episode.
_Avoid_: Procedure, guide, how-to, instructions

**Lesson**:
A conclusion the agent drew from an Episode ("when X happens, do Y"). Stays inside its Episode as unconfirmed; it is not a Runbook.
_Avoid_: Takeaway, learning

**Project State**:
The mutable record of where a piece of work currently stands — status, checklists, remaining work, counters. Owned by a System of Record and never stored in the wiki; an Episode may record what it was as of a moment, but never present it as current.
_Avoid_: Progress, project status

**System of Record**:
Whatever a workspace designates as the owner of a piece of content — a tracker, a repo file, a checklist. Defined per workspace by its own convention, never hard-coded by the harness. The wiki does not mirror it.
_Avoid_: Source of truth (that's what a wiki's raw sources are)

**Git Anchor**:
A page's record of the git repository, commit and file paths it was written against, so a later reader can tell whether those paths have changed since. The repository and commit are stamped by code at write time; the paths are named by the writing agent and kept only if git recognizes them. A page about something outside git has none.
_Avoid_: Anchor (too vague), version tag, snapshot, pin

**Subject Drift**:
The paths in a page's Git Anchor have changed since its commit. Evidence that a Fact may now be false, or an Episode no longer relevant; never proof, and never grounds for automatic removal.
_Avoid_: Outdated, invalidated

**Supersession**:
A newer page recording that it follows or replaces an older one. The older page is never edited; that it has been superseded is derived from the newer page's record, not stored on the older one.
_Avoid_: Replacement, deprecation, update

# Wiki References in Chat

How a user explicitly carries an existing wiki page's content into a chat turn, instead of relying on the agent to infer it should search or read the wiki.

## Language

**Wiki Reference**:
A `{Wiki Domain, path, title}` tuple a user explicitly stages on a chat message, naming an existing wiki page whose content should be read into that turn — distinct from a file attachment, and from the implicit, agent-inferred lookups `wiki_search`/`wiki_read_page` otherwise require. Resolved from the live page only once that turn is actually invoked, the same way a Skill's body is, rather than when it's staged (see ADR-0055); the persisted record never carries more than the tuple itself, never the page's content.
_Avoid_: Wiki attachment, document reference, wiki citation

# Wiki Orientation

A mechanical, agent-independent way for a user to orient a conversation to a Wiki Domain from the chat input's "Orient to wiki" menu, instead of waiting on the agent to infer the need and call `wiki_orient` itself.

## Language

**Wiki Orientation**:
A thread's single, currently-active Wiki Domain for ambient context, persisted as `threads.active_wiki_id`. Set (or cleared) only via the chat-input "Orient to wiki" menu — never by the agent's own self-triggered `wiki_orient` tool calls, which are a separate, untouched mechanism and don't write this field. Makes the domain's full orientation content (schema, index, recent log) part of the model's system prompt fresh on every subsequent model call (`wiki-orientation-context.middleware.ts`), without a tool call or an LLM turn, and surfaces only a small confirmation card in the chat timeline — the wiki's name and short description, never a generated summary.
_Avoid_: Active wiki, bound wiki (that's a workspace's separate write-target binding), wiki context

# Skill Invocation & Runtime Access

How a running skill learns which skill is currently active, and reaches its own scripts and reference docs at runtime instead of only getting its body text injected once.

## Language

**Active Skill**:
The name of whichever skill a slash-command invocation or a `use_skill` call (Skill Self-Invocation) most recently resolved to, tracked in agent state and persisted across subsequent turns until another invocation replaces it. Single-valued: a second invocation replaces the first rather than stacking. Set for every skill invocation, not only the ones with a Skill-Gated Tools registration — broadening what the field (formerly `activeGatedSkill`) tracks (see ADR-0019).
_Avoid_: Current skill, invoked skill, activeGatedSkill

**Skill-Gated Tools**:
The existing pattern (`skill-gated-tools.middleware.ts`) that binds a specific tool into the model's tool list only while the Active Skill is exactly the one skill that declares it — e.g. `create_workspace` only shows up while `create-workspace` is the Active Skill. Which tools a skill gates is declared on the skill itself, in its own `SKILL.md` frontmatter `tools` field (issue #409), reconciled live against the real tool catalog rather than frozen into a centralized registration; a name in `tools` that the catalog doesn't recognize is dropped silently rather than failing the skill's boot. Covers MCP tools the same way it covers built-in ones — a skill-gated MCP tool binds directly whenever its skill is Active, with no `search_mcp_tools`/`use_mcp_tools` round-trip needed — except that an admin's explicit disable of that MCP tool still wins over the gate (ADR-0074), unlike a skill-gated built-in tool's full exemption from Tool Access.
_Avoid_: Gated tools (ambiguous with Skill-Scoped Tools), allowed-tools (a different, reserved-but-unused frontmatter field — see Skill Tools Field), Discovered Tool (a skill-gated MCP tool isn't one — see that entry)

**Skill Tools Field**:
The `tools` frontmatter field on a `SKILL.md` — a comma-separated list of tool names (built-in, e.g. `create_workspace`, or MCP display ids, e.g. `n8n:workflow_search`) the skill declares and that become part of its Skill-Gated Tools set while it is Active. Surfaced to the user as "Tools this skill has access to." Deliberately not named `allowed-tools`: that field already exists on `SkillFrontmatter` with the ecosystem-standard _restrictive_ meaning ("only these tools may be used while this skill runs") and is reserved, unused, for that meaning if it's ever implemented — `tools` is additive (it unlocks extra tools on top of the normal set) and would collide with that reading if it reused the name.
_Avoid_: allowed-tools, gated-tools

**Skill-Scoped Tools**:
Tools visible whenever any skill is the Active Skill, rather than one specific registered skill — and that resolve "which skill" implicitly from the Active Skill at call time instead of taking a skill name as an argument. `read_skill_reference` and `run_skill_script` are Skill-Scoped Tools. Bound in every thread type that can have an Active Skill — chat, workspace chat, task and sub-agent runs — since `use_skill` can set it without a slash command.
_Avoid_: Gated tools, active-skill tools

**Skill Self-Invocation**:
The agent loading a skill itself by calling `use_skill(name)`, instead of a user typing `/name`. Equivalent to the slash command: the skill's body and Artifact Index come back as the tool result, the skill becomes the Active Skill, and its Skill-Gated Tools and Skill-Scoped Tools bind from the next model call. Names resolve through the same per-agent skill source as `/name`; an unknown name returns text and changes nothing. Exists for non-interactive runs (tasks, sub-agents), where no human turn exists to type a slash command. The skill body is a tool result, so unlike a slash command's expansion it can be condensed by history compaction on a long run — the agent re-invokes if it needs it again.
_Avoid_: Auto-invoke, skill call

**Skill Artifact**:
A file belonging to a skill's `scripts/` or `references/` directory — its executable scripts and reference docs, collectively, as distinct from the skill's own `SKILL.md` body and frontmatter.
_Avoid_: Skill file, resource

**Artifact Index**:
A block of text computed fresh from disk and appended after a skill's authored body on every invocation, listing every Skill Artifact currently present and the exact `read_skill_reference`/`run_skill_script` call needed to use it. Never written back into `SKILL.md` — regenerated every time so it can't drift from what's actually on disk (see ADR-0022).
_Avoid_: Artifact manifest, script list

# Tool Enablement

Which catalog tools a user can turn on or off for this app's agents (surfaced on the Settings → Tools admin page), and which ones no setting ever controls.

## Language

**Always-On Tool**:
A catalog tool (the wiki tools, `complete_task`) whose enabled state is permanently `true` no matter what's stored in config — there is no toggle for it anywhere, including the Tool Settings admin page. Distinct from a Skill-Gated/Skill-Scoped Tool, whose enabled state is a real, independently resolved `true`/`false` — just not one a direct toggle on that page controls.
_Avoid_: Forced-on tool, locked tool, non-configurable tool

# Provider Authentication

How a configured LLM Provider authenticates its outbound requests, and the OIDC credential lifecycle shared by the Azure OpenAI Provider and the OpenAI-Compatible Provider.

## Language

**Provider**:
One configured LLM backend (`providers[]` entry) — a `name`, a `type` that selects its client implementation (`ollama`, `openai`, `anthropic`, Azure OpenAI Provider, or OpenAI-Compatible Provider), and whatever connection/auth fields that `type` needs.
_Avoid_: Model provider, backend

**Azure OpenAI Provider**:
A Provider `type` authenticated only via OIDC/OAuth2 Client Credentials Flow rather than a static API key, and Azure-native on the wire (its requests use Azure's deployment-scoped URL shape). Identified by an `endpoint`, a Deployment Name, and an `apiVersion` rather than a live model catalog.
_Avoid_: OIDC provider, Azure provider

**OpenAI-Compatible Provider**:
A Provider `type` using the same OpenAI-wire-compatible request shape as the plain `openai` Provider (`baseUrl` + body-level model) but — unlike `openai` — selectable between a static API key and OIDC/OAuth2 Client Credentials Flow auth via its `authMode` field. Distinct from the Azure OpenAI Provider, which is Azure-native on the wire and OIDC-only; exists for a gateway that is OIDC-authenticated without being Azure-native (e.g. an in-house LLM gateway).
_Avoid_: generic provider, custom provider

**Deployment Name**:
An Azure OpenAI Provider's single selectable "model." Azure OpenAI is deployment-scoped rather than model-id-scoped, so this is shown as-is in place of a live model list, and doubles as the key for any per-model pricing/sampling override. The OpenAI-Compatible Provider has no Deployment Name — it uses an ordinary `defaultModel` and live model list, same as the plain `openai` Provider.
_Avoid_: Model, model id (for the Azure OpenAI Provider)

**Client Credentials**:
The `tokenUrl`, `clientId`, `clientSecret`, `scope`, and `grantType` an OIDC-authenticated Provider (the Azure OpenAI Provider, or an OpenAI-Compatible Provider in oidc mode) is registered with — distinct from the Access Token they're exchanged for.
_Avoid_: OIDC config, credentials (ambiguous with Access Token)

**Access Token**:
The short-lived bearer credential an OIDC-authenticated Provider's Client Credentials are exchanged for. Held in memory only, keyed by Provider name, never written to disk; refreshed proactively before it would be handed out expired or near-expiry. Shared by the Azure OpenAI Provider and the OpenAI-Compatible Provider in oidc mode.
_Avoid_: Token, credential (see Client Credentials; for LLM input/output counts, see LLM Usage Token — an unrelated concept despite the shared word)

**Revoke**:
Clearing an OIDC-authenticated Provider's cached Access Token without touching its stored Client Credentials, forcing re-authentication on the next use. Not a call to an IdP revocation endpoint — a client-credentials Access Token has no standard one.
_Avoid_: Logout, disconnect, Refresh

**Rotate**:
Replacing an OIDC-authenticated Provider's `clientId`/`clientSecret` (its `tokenUrl`/`scope`/`grantType` stay as-is), validated by fetching a fresh Access Token with the new values before the change is persisted — a failed fetch rejects the whole write.
_Avoid_: Reset, Refresh (Refresh is the automatic proactive renewal of an already-registered Access Token; Rotate is the user-initiated replacement of the Client Credentials themselves)

**Custom Headers**:
An optional, per-Provider map of static HTTP headers sent with every one of that Provider's requests, merged on top of whatever its auth sets. Applies to every Provider type, not just the OIDC-authenticated ones.
_Avoid_: Default headers, request headers

# Thread Archiving & Sidebar Visibility

How a chat thread leaves the global chat sidebar — permanently via Archiving, or temporarily via inactivity — without the underlying data ever being deleted.

## Language

**Archived Thread**:
A chat thread with a non-null archive timestamp. Hidden from the sidebar regardless of age, and rejects chat, retry, hitl-answer, and fork with a 409 — renaming, deleting, generating a report, and Unarchiving stay allowed. Opening one never makes it the active thread (see ADR-0029).
_Avoid_: Closed thread, locked thread, frozen thread, stale thread (see Sidebar Retention Window, a different and unrelated state)

**Archive** / **Unarchive**:
The two actions that set and clear a thread's archive timestamp. Archive is reachable from both the sidebar's own thread row and the Threads page; Unarchive only from the Threads page, since an Archived Thread never appears in the sidebar to unarchive from.
_Avoid_: Close/Reopen, Lock/Unlock, Hide/Show (see Sidebar Retention Window)

**Sidebar Retention Window**:
The `chat.sidebarRetentionDays` config value: how many days since a chat thread's `updatedAt` before it's excluded from the sidebar's own thread list (see ADR-0027, ADR-0030). This is a live computation against `updatedAt`, not a persisted flag on the thread — unlike an Archived Thread, a thread this excludes carries no state of its own, stays fully usable, and reappears in the sidebar the moment it's continued and `updatedAt` moves forward again.
_Avoid_: Stale thread, hidden thread, archived (not to be confused with Archived Thread, a real persisted state this one deliberately isn't)

# Task Archiving & Done Lane Retention

How a Done or Cancelled task leaves the Workspace board's Done lane and the Inbox's default view — permanently via Archiving, or temporarily via inactivity — without the task or its history ever being deleted. The same split this app already uses for Thread Archiving & Sidebar Visibility, applied to tasks instead of chat threads.

## Language

**Archived Task**:
A task with a non-null archive timestamp. Hidden from the Done lane and the Inbox by default regardless of age; rejects reopen, rerun, and reschedule board-moves until Unarchived (see ADR-0032) — deleting it and editing its title/description/due date stay allowed. Shown with a distinguishing badge when revealed via the Show Archived toggle.
_Avoid_: Closed task, locked task, dismissed task, hidden task (see Aged-Out Task, a related but different state)

**Archive** / **Unarchive**:
The two actions that set and clear a task's archive timestamp, reachable from a Done-lane card's own menu, an Inbox row's own action, or the Task Drawer. Unarchive also bumps the task's `updatedAt` (see ADR-0034), unlike the equivalent thread actions.
_Avoid_: Close/Reopen, Dismiss/Restore, Hide/Show (see Aged-Out Task)

**Aged-Out Task**:
A task excluded from the Done lane and the Inbox's default view purely because the Done Lane Retention Window has passed since its `updatedAt`. Not a persisted state — carries no badge, stays fully interactive, and can be reopened or rerun directly without Unarchiving first (see ADR-0032). Reappears the moment anything bumps its `updatedAt`.
_Avoid_: Archived (see Archived Task, a different and persisted state), stale task

**Done Lane Retention Window**:
The single global `tasks.doneRetentionDays` config value: how many days since a task's `updatedAt` before a task currently in the Done lane becomes an Aged-Out Task. Applies identically to the Workspace board and the Inbox's default fetch; the Show Archived toggle always bypasses it. Defaults to `5` (see ADR-0031).
_Avoid_: Stale window, cleanup window

**Show Archived** (toggle):
The board/Inbox control that, toggled on, reveals both Archived Tasks and Aged-Out Tasks back into their normal view in one combined pass. Resets to off on every page load — never remembered across sessions, the same convention this app already uses for other page-level display toggles (e.g. Dashboard's Edit Mode).
_Avoid_: View all, archive filter, done filter

# LLM Usage & Cost Tracking

How many tokens an LLM call consumes, and what that costs — tracked per provider and model from this app's own observability data.

## Language

**LLM Usage Token**:
One unit of input or output text a single LLM call consumes or produces, counted per provider and model and the basis for every cost estimate this app computes. Unrelated to Access Token's bearer credential, despite the shared word "token."
_Avoid_: Token (see Access Token — different concept, same word)

# Task Files

How a workspace-scoped Task keeps a durable, human- and agent-readable record of itself on disk, so a new Run doesn't have to rediscover what earlier Runs already learned.

## Language

**Task File**:
One markdown file per workspace-scoped Task, created on its first Run and updated in place across every later Run — the durable artifact letting a user or agent see what happened on a Task without reopening every past Run's own conversation. Never created for a workspace-less Task, and never created for a Sub-Agent Task.
_Avoid_: Task note file, task log, task artifact

**Task State**:
The five fields a Task File holds — Task Goal, Previous Tasks, Task Notes, Task Outcome, Handoff Notes — stored as the file's YAML frontmatter, its only durable copy. The markdown body beneath the frontmatter is a rendering of this same State, not a second copy with its own meaning.
_Avoid_: Frontmatter (too generic — doesn't say what it holds), task metadata

**Task Goal**:
A Task File's own restatement, in the task's own words, of what the Task is trying to do. Regenerated at the start of every Run from the Task's title/description/outcome/plan and the most recent of its Previous Tasks, and overwritten each time — it reflects the Task as currently understood, not a history of how that understanding changed.
_Avoid_: Objective, intent

**Previous Tasks**:
A Task File's list of the other Tasks in the _same Workspace_ that already have their own Task File, shown chronologically with each one's Task Outcome as a one-sentence summary. Narrower than, and unrelated to, Sibling Progress — Previous Tasks never crosses a Workspace boundary and is read straight off the filesystem, never from a tracker or dependency link.
_Avoid_: Sibling tasks, related tasks (ambiguous with Sibling Progress), history

**Sibling Progress**:
The existing cross-Workspace record of Tasks related by a shared tracker link or a direct dependency edge, persisted in `task_progress_entries` and surfaced into a Run's opening message. Not read from or written to a Task File — a separate mechanism answering a separate question ("what else is this tied to," vs. Previous Tasks' "what already happened here").
_Avoid_: Previous tasks, related tasks

**Task Notes**:
A Task File's append-only log, grouped under one heading per Run, combining freeform notes an agent records mid-Run with mechanical entries describing each plan-step change. The only part of a Task File that keeps a full history rather than just the latest value.
_Avoid_: Agent notes, scratchpad, task log

**Task Outcome**:
A Task File's record of what happened on its most recent Run and whether it succeeded — holding exactly the summary text that Run's own ending already produced, never a separate telling of the same event.
_Avoid_: Result, summary (too generic — collides with a Run's own summary)

**Handoff Notes**:
A Task File's note to whichever Run comes next, written fresh at the end of each Run specifically to carry forward what that next Run should know or follow up on. Distinct from Task Outcome, which looks back at what happened; Handoff Notes looks forward at what to do about it.
_Avoid_: Next steps, follow-up notes

# Task Runs

One execution attempt of a Task, and the distinct outcomes that execution can end in.

## Language

**Run**:
One execution of a Task from dequeue to a terminal or paused stopping point, persisted as one `task_queue` row (`TaskQueueEntry`). A Task accumulates one Run per attempt; a Run's own `status` records exactly how that attempt ended, independent of the Task's own `status`.
_Avoid_: Execution, attempt, task execution

**Handed-Off Run**:
A Run that ends in the `handed_off` status without reaching `done` or trailing into a Stalled Run, settling the owning Task to `blocked` rather than `failed` (see ADR-0054). Produced by one of three Hand-Off Causes: the agent itself calling `hand_off_task` after an `ask_user` HITL interrupt has already occurred earlier in the same Run, the system settling an Exhausted Run this way once its Exhaustion Cap is reached (see ADR-0056), or the agent declaring an Externally-Blocked Hand-Off (see ADR-0059). Counts as finished for `read_task_run`, and is excluded from a Task's failed-run streak while still surfacing as its own distinct retrospective signal.
_Avoid_: Stopped run, HITL stop, abandoned run

**Hand-Off Cause**:
A Handed-Off Run's own record of which of three things produced it: `agent_requested` (the agent cooperatively called `hand_off_task` itself — the only cause before ADR-0056), `exhaustion_cap` (the system settled it this way once an Exhaustion Cap was reached, see ADR-0056), or `awaiting_user_action` (the agent declared an Externally-Blocked Hand-Off, see ADR-0059). An `exhaustion_cap` hand-off is rejected on an unchanged-scope drag back to `queue`; an `awaiting_user_action` one is rejected unconditionally; an `agent_requested` one was never about repeated identical scope and isn't rejected either way.
_Avoid_: Handoff reason, handoff type

**Hand-Off Note**:
A Handed-Off Run's own summary (`task_queue.summary`) — the agent's own note for an `agent_requested` or `awaiting_user_action` Hand-Off Cause, or the condensed summary for an `exhaustion_cap` one — surfaced in the Task Drawer as its own labeled section next to Hand-Off Guidance, rather than left to appear unlabeled in run history like any other Run's summary.
_Avoid_: Handoff summary, handoff reason (see Hand-Off Cause, a different thing with a similar name)

**Externally-Blocked Hand-Off**:
A Handed-Off Run with Hand-Off Cause `awaiting_user_action`, produced by a dedicated tool (a sibling to `hand_off_task`) the agent calls when it judges that no further in-Run action — including an `ask_user` interrupt — could clear the blocker. Declaring one also cancels any wake-up pending on the owning Workspace's chat thread, so the Workspace stops producing fresh Tasks against the same unclearable blocker on every later check-in; this is what distinguishes it from the other two causes, neither of which touches a Workspace's wake-ups (see ADR-0059).
_Avoid_: Externally blocked task, blocked-on-user task, stuck task

**Exhausted Run**:
A Run that ends because it hit a hard resource limit — the step/recursion limit (`GraphRecursionError`, `failure_reason: 'out_of_steps'`) or, once even full Turn Overflow truncation still doesn't fit, the trim budget (`ContextBudgetExceededError`, `failure_reason: 'turn_overflow'`) — rather than stopping cooperatively or failing for an undiagnosed reason. Persisted as `task_queue.status: 'failed'`, the same as a Stalled Run, but distinguished from it by that structured `failure_reason` (see ADR-0056).
_Avoid_: Budget failure, context overflow (see Turn Overflow — too generic on its own), resource-limit failure, timeout

**Stalled Run**:
A Run that ends with neither `complete_task`, `hand_off_task`, nor an `ask_user` interrupt, and didn't hit a hard resource limit either (see Exhausted Run) — the agent simply stopped producing further action for no detected reason. Persisted as `task_queue.status: 'failed'` with `failure_reason: 'other'`, the same status as a genuinely broken/crashed Run or an Exhausted Run; the only further distinguishing record is whatever plain text the agent's last message actually contained, preserved as the Run's summary instead of being discarded (see ADR-0054, ADR-0056).
_Avoid_: Stall, timeout, dead run

**Leaked Tool Call**:
A model turn with no real tool call whose text contains one written out as markup, naming a tool that is bound to the agent, so nothing executes. The harness gets one chance to repair it before the Run ends as a Malformed-Tool-Call Run.
_Avoid_: Plain-text tool call, text tool call, unparsed tool call

**Malformed-Tool-Call Run**:
A Run that ends because the model produced a Leaked Tool Call again after its one repair attempt — `failure_reason: 'malformed_tool_call'`. A Run that failed for a diagnosed reason, so distinct from a Stalled Run; it is not an Exhausted Run and does not count toward an Exhaustion Streak.
_Avoid_: Stalled leak, parse failure

**Loop-Guard Exhaustion**:
A Sub-Agent Task's Run ending because a Delivery Nudge's one-time grace window closed with nothing delivered (see the Loop Guard section, ADR-0062) — `failure_reason: 'loop_guard_exhausted'`. Distinct from a Stalled Run (that one has no detected reason; this one does) and from an Exhausted Run (that's `GraphRecursionError`/`ContextBudgetExceededError` on a board Task; this is the loop guard's own, earlier check-in, and only ever happens on a Sub-Agent Task's `escalationMode: 'throw'` Run). Never produced for a board Task.
_Avoid_: Sub-agent timeout, stuck sub-agent, loop-guard failure

**Scope Snapshot**:
An Exhausted Run's own copy of its Task's title and description, captured at that Run's kickoff. The next attempt's title/description is compared against it (exact, whitespace-normalized match) to decide whether that attempt still has unchanged scope — the test behind both the Exhaustion Streak and the Exhaustion Cap's drag-to-queue rejection (see ADR-0056).
_Avoid_: Task snapshot, retry snapshot

**Exhaustion Streak**:
A Task's run of consecutive Exhausted Runs with unchanged scope (per their Scope Snapshots) — broken by a success, by a non-Exhausted failure (e.g. a Stalled Run or a tool/API error), or by any scope change, any of which starts a fresh streak on that Task's next Exhausted Run. Narrower than the existing `repeated_failures` retrospective anomaly (`failedRunStreaks()`), which counts any consecutive `'failed'` Run regardless of cause or scope.
_Avoid_: Failed run streak, repeated failures (see `repeated_failures`, a broader, pre-existing signal this is distinct from)

**Exhaustion Cap**:
The rule that a Task gets exactly one Narrowed Retry per Exhaustion Streak: its second Exhausted Run in the same streak settles as a Handed-Off Run with Hand-Off Cause `exhaustion_cap` instead of retrying again, and a cron-scheduled fire or a drag back to `queue` with still-unchanged scope is rejected while that Hand-Off Cause stands. A fixed constant, not configurable (see ADR-0056).
_Avoid_: Retry cap, budget-retry cap, retry limit

**Narrowed Retry**:
The one retry an Exhaustion Streak's first Exhausted Run is allowed, with its Scope Snapshot's title/description still unchanged. Its kickoff gets an additive section — alongside the existing one-line Run summary and Handoff Notes — carrying a condensed summary of what the prior attempt already tried/ruled out (a new, dedicated one-shot LLM summarizer) and an explicit statement that a second Exhausted Run will trigger the Exhaustion Cap. That condensed summary is persisted on the retry's own Run row, not generated fresh each time it's read (see ADR-0056).
_Avoid_: Scoped retry, smart retry, condensed retry

**Recoverable Exhausted Run**:
A Task's latest Run when it is an Exhausted Run that settled as `failed` (not as a Handed-Off Run), meaning its Narrowed Retry is still available. Unlike any other failed Run, it does not count as a Broken Dependency for the Task's dependents: they stay `pending`, the same as under a Handed-Off Run (see ADR-0081).
_Avoid_: Retryable failure, soft failure

**Broken Dependency**:
A `requireSuccess` dependency edge whose target is `cancelled`, or is `failed` without being a Recoverable Exhausted Run. Marks the dependent `blocked` with `dependency_failed`. The mark is not permanent: it clears when the target is re-queued or reaches `done` (see ADR-0081).

**Hand-Off Guidance**:
A free-text field in the Task Drawer, offered on any Handed-Off Run's Task regardless of Hand-Off Cause — the standard way a human responds to a hand-off. On save, a one-shot LLM call folds the guidance together with the Hand-Off Note into a rewritten title/description, through the Task's existing title/description save path; a failed rewrite surfaces an error rather than falling back to raw text, and a successful one does not itself re-enqueue the Task (see ADR-0057).
_Avoid_: Handoff response, resolution notes, override field

# Loop Guard

How a Run's own `beforeModel` check-in catches a model that's stuck — repeating itself, or churning tool calls with nothing to show for it — before it burns through its step budget, and how a Sub-Agent Task's Run gets exactly one chance to wrap up before its parent is told it found nothing.

## Language

**Stagnation Streak**:
Counting backward from the most recently called tool, the number of consecutive `ToolMessage`s that share its name and its (timestamp-normalized) output — skipping over, not stopping at, a different tool's call in between, so an alternating A/B/A/B shape where each one keeps repeating its own output is still caught.
_Avoid_: Repeat count, loop count

**Raw Streak**:
The number of consecutive tool-call turns — any tools, any outputs, no repeats required — immediately preceding the current model call, with no plain-text reply breaking the chain. Catches a model that stays busy without ever repeating itself or pausing to explain, a shape Stagnation Streak alone can't see.
_Avoid_: Tool-call streak, busy streak

**Stagnation Nudge**:
A free check-in — no extra LLM call — fired exactly once, the first time a Stagnation Streak reaches its nudge threshold: an injected message states what's been repeated and asks the model to either try something clearly different or conclude. Distinct from a Delivery Nudge, which asks for an ending rather than a different approach.
_Avoid_: Loop warning, repeat warning

**Reflection**:
The point past a Stagnation Nudge, or past a long enough Raw Streak, where the loop guard spends one extra LLM call asking a model to judge whether the Run is still Converging, rather than trusting another raw count.
_Avoid_: Judge call, progress check

**Converging**:
Reflection's own verdict that the Run is still making real progress despite looking stuck by Stagnation Streak/Raw Streak's raw counts alone — guidance is injected and the Run continues uninterrupted. The opposite verdict escalates instead (an interrupt on a board Task's Run, a Delivery Nudge or Loop-Guard Exhaustion on a Sub-Agent Task's).
_Avoid_: Making progress, on track

**Delivery Nudge**:
A one-time injected directive — fired the first time any loop-guard trigger (step-count check-in, Reflection's non-Converging verdict) would otherwise end a Sub-Agent Task's Run outright — telling it to stop investigating and call `complete_task` with whatever it has confirmed, since there is no further grace after this. If the same trigger fires again with nothing delivered, the Run ends as a Loop-Guard Exhaustion (GLOSSARY.md § Task Runs, ADR-0062).
_Avoid_: Final warning, last chance, wrap-up nudge

**Loop-Guard Escalation**:
A HITL prompt raised by the Loop Guard on a board Task's Run or a chat turn — `loop_stagnation_warning` when Reflection judges the Run not Converging, `recursion_limit_warning` at the step-limit check-in — offering "Continue working", "Stop and summarize what you have done so far", or free text. Never raised on a Sub-Agent Task's Run, which gets a Delivery Nudge instead. Distinct from an `ask_user` or shell-approval prompt, which the agent or a tool raises for its own reasons.
_Avoid_: Stuck prompt, progress prompt, loop warning

**Escalation Answer**:
Which of three things a user chose in response to a Loop-Guard Escalation: `continue` ("Continue working"), `stop_and_summarize` ("Stop and summarize what you have done so far"), or `custom` (any free text, injected back to the Run as user guidance). An unanswered Escalation is `pending`, not an Escalation Answer.
_Avoid_: Choice, response, resolution

**Run Budget**:
The number of LLM calls a Run may make before the Loop Guard reaches a Check-In, counted in model calls rather than in anything the underlying framework counts internally.
_Avoid_: Step limit, step budget, recursion limit

**Check-In**:
A point where the Loop Guard stops to judge a Run, reached each time its LLM-call count crosses another multiple of the Run Budget's warning fraction. It ends as either an Auto-Continue or a Loop-Guard Escalation.
_Avoid_: Step-limit warning, recursion warning, step check

**Auto-Continue**:
A board Task's Check-In passed without asking anyone, because Reflection judged the Run Converging. A Run gets at most two; the next Check-In escalates whatever Reflection says.
_Avoid_: Silent resume, auto-resume, auto-approve

**Backstop**:
The framework's own graph limit, set far above the Run Budget so it never fires first. It exists only to stop a Run the Loop Guard failed to stop.
_Avoid_: Hard limit, recursion limit

# MCP Tooling

How this app discovers and names tools exposed by a configured MCP server, so one server's tool can never collide with another's and the model always sees a single, unambiguous name.

## Language

**MCP Server**:
One entry in `config/mcp.json`, identified only by the name the user gave it when adding it — a single MCP endpoint this app connects to. That endpoint may itself be an aggregator/hub proxying many backend tools (e.g. mcphub), entirely opaque to this app, which only ever sees one flat tool list per entry.
_Avoid_: MCP gateway (a server's own chosen name, e.g. "gateway," is not a role this app recognizes — don't read significance into it)

**Bound Name**:
The server-qualified form of an MCP tool's name (`{slugified server name}__{tool name}`) that this app actually binds to the model and dispatches tool calls on — chosen specifically so two servers exposing an identically-named tool can't collide. Never the tool's own bare `name`, which is not guaranteed unique across servers and is never itself bound to a model.
_Avoid_: Tool name, qualified name

# Chat Turns & Context Trimming

How a chat agent's message history is kept under its configured token budget as a thread grows, and the unit that budget is ultimately spent against.

## Language

**Turn**:
One Human message through every intermediate AIMessage/ToolMessage pair the agent generates while acting on it, up to (and including) the agent's next plain-text reply. A Turn can span many tool calls; it is the smallest unit `boundaryAwareTrim`'s `startOn: 'human'` trimming can anchor on without splitting an AIMessage from its ToolMessage results.
_Avoid_: Step (a single LLM call within a Turn, not the Turn itself), request, message

**Turn Overflow**:
The condition where a single Turn's own message history already exceeds the trim budget before `boundaryAwareTrim` even runs — so there is no earlier history left to cut, only the current Turn itself. Left unhandled, this produces an anchorless/empty trim result; handled, it triggers truncation and, as a last resort, a `context_length`-classified error.
_Avoid_: Context overflow (too generic — doesn't distinguish "this Turn alone is too big" from ordinary cross-Turn trimming)

# Cron Task Recurrence

How a `cron_repeat` task's own repeating schedule continues, exhausts, or is stopped early — and why stopping it early is a distinct action from either finishing a Run or aborting one.

## Language

**Recurrence**:
A `cron_repeat` task's own repeating future-fire schedule, carried in its `triggerConfig` — distinct from the Task itself and from any one Run. A Recurrence ends when it's exhausted (`maxIterations`/`stopAfter` run out), auto-paused after consecutive run failures, or explicitly Disabled.
_Avoid_: Schedule (ambiguous — also names the task's cron expression/timing, e.g. `TaskSchedule`), cron job

**Disable Recurrence**:
A mid-run action a `cron_repeat` task's own agent takes on itself because it has determined no further Runs are needed, ending its Recurrence early. Resumable — a human can re-enable the schedule afterward, the same way a consecutive-failures auto-pause recovers. Distinct from Cancel (aborting a Run already in progress, an unrelated existing action) and from a Recurrence simply running out on its own.
_Avoid_: Cancel recurrence, stop task, pause task

**Lapsed Fire**:
A fire time inside today's window — local midnight through the moment a Recurrence is created or re-enabled, in the schedule's own timezone — that will never run, because it falls before the `enabledAt` the catch-up arithmetic treats as its floor. Never recovered, by design — only ever surfaced as a warning at the moment of creation/re-enable.
_Avoid_: Missed fire time (that term already names the downtime/catch-up case, which boot catch-up _does_ recover as one run — a Lapsed Fire never is), slot, skipped run

# Sub-Agent Roles

How `spawn_sub_agent` resolves a calling model's `role` string to a fixed provider/model/system-prompt without ever letting the model choose its own infrastructure.

## Language

**Role**:
A named, server-side config entry (provider, model, system prompt) that `spawn_sub_agent`'s `role` argument resolves against. Its name is a slug (lowercase, hyphen-separated, same convention as an MCP Server's own name) and is the entry's only identifier — renaming a Role deletes the old entry and creates a new one under the new name. Never a value the calling model supplies directly for provider/model selection.
_Avoid_: Sub-agent profile, agent persona

**Default Role**:
The one Role `spawn_sub_agent` dispatches to when the calling model supplies an unknown or empty `role`, instead of erroring. The system never allows zero Roles to exist, so a Default Role can always be resolved — see ADR-0050 and ADR-0051.
_Avoid_: Fallback role, catch-all role

# Sub-Agent Dispatch

How `spawn_sub_agent` creates and reports on delegated work, and why a Sub-Agent Task behaves differently from a Task a user creates directly.

## Language

**Sub-Agent Task**:
A Task created by `spawn_sub_agent` — identified (by the single `isSubAgentTask()` predicate / `subAgentTaskSql()` fragment in `workspace-store.ts`) not by `origin: 'agent'` alone (another mechanism, the after-agent pipeline's Placement Review Task, also sets that for provenance/tracking and is meant to surface to a human like any other Task) but by `origin: 'agent'` together with a non-null `parentThreadId`/`dispatchGroupId`/`role`, which only a real dispatch ever sets. Executed through the same Task Run machinery as any other Task but structurally unable to reach a human — `ask_user` and `hand_off_task` are absent from its Run's tool list by default, same as `spawn_sub_agent` itself — so it is always dispatched and reported on strictly agent-to-agent, like an assignment to an intern who reports back to the agent that sent it, never to the user directly. `complete_task`, by contrast, is always present: a Sub-Agent Task has no other way to end itself and report a structured outcome back to its dispatching turn. Never appears on the Task board/drawer, never gets a Task File, and never triggers the AfterAgent pipeline (see ADR-0063) — its own system prompt already tells it to call the wiki write tools directly when it finds something worth keeping.
_Avoid_: Sub-agent thread, delegated task, background task, any origin: 'agent' Task (too broad — see above)

**Dispatch**:
One call to `spawn_sub_agent` — creates one or more Sub-Agent Tasks (several when the calling model's single turn issues several parallel calls, correlated by a shared `dispatchGroupId`) and returns immediately, without awaiting any of their Runs.
_Avoid_: Spawn, invocation

**Sub-Agent Goal**:
The full instruction text a Dispatch's `goal` argument supplies for a Sub-Agent Task — stored verbatim in the Task's `description`, read from there by the Run's own system prompt, and never itself shortened or rewritten. Distinct from Task Goal, a Task File's own regenerated restatement of a task's intent — a Sub-Agent Task never gets a Task File, so the two can never refer to the same text even though both get called "the goal" in casual conversation.
_Avoid_: Goal, task goal (see Task Goal — a different, already-defined concept)

**Generated Title**:
The short, LLM-produced label stored as a Sub-Agent Task's `title`, derived asynchronously from its Sub-Agent Goal after Dispatch has already returned. Falls back to a mechanical truncation of the Sub-Agent Goal if generation fails, times out, or simply hasn't finished yet by the time something reads the title — and is never regenerated again once set.
_Avoid_: Short title, auto title, summary title

# Live SSE Events

How a running turn's live events reach a client and, for some event types, also become durable history — the one registered writer every live turn's events flow through, and the two event kinds that must leave a record behind.

## Language

**Active SSE Writer**:
The one `SseWriter` function registered per thread via `setActiveSseWriter` (read back via `getActiveSseWriter`) for the duration of a turn. Every live, in-turn event is sent through it, whichever turn kind currently holds the thread — chat, workspace chat, wiki chat, or a scheduled task run.
_Avoid_: SSE sink, stream writer, live writer

**Persisted Event**:
An SSE event type that, beyond streaming live to whatever client is listening, must also leave a durable `thread_messages` row behind — `resource_created` (via `recordResourceCard`) and `wiki_updated` (via `recordWikiUpdate`) are the two. Every Active SSE Writer applies the same persister for a given event type, regardless of which turn kind registered it (see ADR-0047).
_Avoid_: durable event, recorded event

**Streamed-Only Event**:
An SSE event type with no durable counterpart — it exists only for whichever client happens to be listening when it fires, e.g. `wiki_domain_created`. The Active SSE Writer passes these through unchanged.
_Avoid_: ephemeral event, passthrough event, live-only event

**Wiki Update Event**:
The `wiki_updated` SSE event type, emitted the instant a wiki write tool call succeeds or AfterAgent completes a write. On its own this is only a signal of what happened — it carries no history unless something also turns it into a Wiki Update Message.
_Avoid_: wiki_updated, wiki write event

**Wiki Update Message**:
The durable `wiki_update`-kind `thread_messages` row a Wiki Update Event becomes once persisted (`recordWikiUpdate()`). `wikiWriteCount` and the `wiki_mismatch` anomaly both read only these rows, never a Wiki Update Event directly — a Wiki Update Event that's never turned into one is invisible to both, which was the entire defect behind Issue #363.
_Avoid_: wiki_update, wiki write record (see Wiki Update Event — the live signal, not the stored row)

# Scheduled Task Deduplication

How a `cron_once`/`cron_repeat` task creation request is checked against already-existing tasks before being inserted, so two independently-created tasks never end up covering the same scheduled work.

## Language

**Duplicate Signature**:
A `cron_once`/`cron_repeat` task's normalized `title` and `description` (case-insensitive, internal whitespace collapsed to single spaces), together with its `trackerId` — the comparison input used to decide whether two tasks describe the same work. Computed fresh from a task's own stored fields on every comparison; never itself persisted. Distinct from **Task Goal** (a Task File's own regenerated restatement of intent) — the Duplicate Signature is raw comparison input, not a restatement.
_Avoid_: Goal, task goal (see Task Goal — a different, already-defined concept), fingerprint

**Matching Time Slot**:
The condition under which two scheduled tasks are considered to occupy the same slot: both `cron_once` with `fireAt` within the Duplicate Time Slot Tolerance of each other, or both `cron_repeat` with an identical normalized `expression` and `timezone`. A `cron_once` task and a `cron_repeat` task never share a Matching Time Slot with each other, regardless of overlap — comparing a point-in-time fire to a recurring schedule is out of scope.
_Avoid_: Schedule match, slot overlap

**Duplicate Time Slot Tolerance**:
The config value `tasks.duplicateTimeSlotToleranceMinutes` (default 10) governing how close two `cron_once` tasks' `fireAt` values must be to count as a Matching Time Slot. `cron_repeat`'s Matching Time Slot is an exact `expression`/`timezone` comparison and has no tolerance.
_Avoid_: Slot window, fire tolerance

**Reused Task**:
The outcome when a task creation request's Duplicate Signature, Matching Time Slot, and `trackerId` all match an existing task (or an earlier entry in the same creation batch): no new row is inserted, the existing task's `id`/`title` is returned with `reused: true`, and the existing task itself is left completely unmodified.
_Avoid_: Skipped task, deduped task, merged task

# Workspace Chat Continuity Across Threads

How a Workspace Chat Summary identifies exactly which thread and message range it covers, and how a workspace's current thread can be retired in favor of a fresh one without losing the ability to look back.

## Language

**Workspace Chat Summary**:
One markdown file per summarization event, written to a workspace's `.hashbrown/summaries/` and read back into that workspace's own system-prompt context. Carries YAML frontmatter identifying its source thread (`threadId`) and the raw `thread_messages.seq` range it covers (`covers_from_seq`/`covers_to_seq`) — scoped to exactly the conversational rows the summarizer actually read, not a Turn count (see GLOSSARY's **Turn** — a different, trim-only unit). A summary file written before this frontmatter existed simply carries none; nothing backfills it.
_Avoid_: Summary, workspace summary (too generic — doesn't say what identifies it)

**Supersession Reference**:
The optional `supersededBy` frontmatter field on a Workspace Chat Summary, naming the successor thread a Replace Thread action created. Set only on the one, final summary a Replace Thread forces before archiving its thread; absent on every ordinary automatic or on-demand summary.
_Avoid_: Successor field, replacement pointer

**Replace Thread**:
The compound action that retires a workspace's current chat thread in favor of a fresh one: force-generate a final Workspace Chat Summary (carrying a Supersession Reference to the new thread), Archive the old thread (its title suffixed `(replaced)`), mint a blank successor thread with no checkpoint copied from the old one, and repoint the workspace's `threadId` to it. Triggered only from a dedicated UI button next to the existing on-demand "Summarise" button — never something an agent invokes on itself. Distinct from the existing thread Fork feature, which copies checkpoint history forward into the new thread; Replace Thread deliberately does not — continuity is carried only through the Workspace Chat Summary (see ADR-0064).
_Avoid_: New thread, start fresh, fork

# MCP Tool Discovery

How the agent finds and pulls in an MCP tool that isn't part of a Turn's default bound-tool set, instead of every connected MCP server's full tool catalog being sent to the model on every call.

## Language

**MCP Tool Discovery**:
The two-tool mechanism — a search tool returning keyword matches (display id, name, description only, no schema) and a selection tool that grants specific matches real binding — that lets the model find and pull in an MCP tool outside the thread's default bound-tool set, without that MCP server's full catalog ever being sent to the model. Model-driven and ad hoc, unlike Skill-Gated Tools, which hides a tool behind one specific named skill invocation rather than a keyword search.
_Avoid_: Tool search, on-demand tools, tool catalog search

**Discovered Tool**:
An MCP tool granted into the bound-tool set for the remainder of the current Turn after being explicitly selected from an MCP Tool Discovery search result. Distinct from a tool bound via Tool Access (global defaults or a thread's own customization), which persists across Turns — a Discovered Tool's grant does not survive past the Turn it was selected in, even if the same tool is needed again next Turn. Also distinct from a Skill-Gated MCP tool (GLOSSARY.md § Skill Invocation & Runtime Access): that one binds automatically for as long as its skill is Active, with no search/select round-trip and no per-Turn re-granting.
_Avoid_: Pulled-in tool, activated tool, bound tool (ambiguous with Bound Name)

# Monitoring: Task Queue & Provider Activity

Cross-workspace visibility into what the Queue lane and the provider concurrency gate are doing right now, so a stuck Task or an overloaded Provider can be found and acted on without first locating which workspace owns it.

## Language

**Pinned Provider**:
A Task's own `provider`/`model` fields, naming the LLM backend its next Run should use, or null to fall back to the configured system default at run time. Settable via PATCH only while the Task is not `running` and not in a terminal status — the agent already resolved its provider for a `running` Task's current Run, and there's nothing left to run with a new one once the Task is `done`/`failed`/`cancelled`. Predates Monitoring (see `tasks.handlers.ts`'s `patchTaskHandler`) but is named here for the first time.
_Avoid_: Model override, provider setting, provider pin (verb form only — the field itself is always "Pinned Provider")

**Task Queue Monitor**:
A cross-workspace table of every Task currently in the Queue lane (`ready` or `running`, app-wide) — the same underlying data the sidebar Queue Widget already aggregates into a single current-task-plus-count, expanded into a full list with each Task's Workspace (or Inbox), Pinned Provider, status, time-in-state, and its existing cancel/pause/take-over actions. Scoped to the Queue lane only — a Task in Attention (blocked/failed/waiting-on-user) already has its own surfacing and isn't duplicated here, and this view performs no automatic "stuck" detection of its own: it shows status and age, nothing more, and leaves the judgment to whoever's reading it.
_Avoid_: Queue monitor, task monitor, global task list

**Provider Activity Monitor**:
A live, in-memory view of `ProviderQueue`'s per-provider concurrency gate — which threads currently hold a slot against each configured Provider, and which are waiting for one, attributed by thread (chat, wiki, workspace-chat, or task) and pushed over the existing app-level broadcast channel. Resets on restart the same way `ProviderQueue` itself does; never persisted, and answers a different question than the historical `usage-by-provider-tokens` Metric does.
_Avoid_: Provider monitor, provider queue view

**Green Room**:
The one shared area of the Provider Activity Monitor holding everything not currently seated on a Provider — every Provider's own Provider Line lives inside it, rather than each Provider surfacing its waiters separately. See ADR-0068 for what it deliberately does and doesn't distinguish.
_Avoid_: Waiting room, holding area, queue pool

**Provider Line**:
One Provider's own ordered queue of waiting requests inside the Green Room — a Task Pinned to that Provider but not yet seated, or a live request actually blocked on that Provider's `ProviderQueue` gate, both shown the same way (see ADR-0068).
_Avoid_: Provider queue, wait line

# Workspace Retrospective Evidence

What a Workspace Retrospective actually has to reason from: a generated Thread Report per thread, the deterministic Anomalies a retrospective flags on top of it, and (new) the Failure Breakdown and Tool-Call Distribution that make a Thread Report's own failure/tool detail visible instead of collapsed into bare counts.

## Language

**Thread Report**:
A generated, point-in-time report over one thread's full history — its message transcript, trace timeline, and `ThreadReportStats` — built fresh from the ThreadStore/ObservabilityStore on each request (`lib/thread-reports`) and never persisted. Served as HTML at `/api/v1/threads/:id/report`, or via the `bin/thread-report.ts` CLI. Each finished assistant response links into an Eval Export. A Workspace Retrospective's `chat` field and each Task Run's `threadReport` field are both Thread Reports.
_Avoid_: Trace report, thread summary (see `SummaryPayload`, a different, persisted concept)

**Eval Export**:
A user-initiated, point-in-time capture of one assistant response in a thread — and the conversation leading up to it — as a single eval scenario, with credential-like text redacted, delivered as a one-off downloaded file and never written into the repo's suites by the app (see ADR-0080). The user supplies the scenario type, expected outcome, and `purpose`; the cut point is the response the export was triggered from.
_Avoid_: Eval case export, thread export (a Thread Report covers the whole thread; an Eval Export covers one decision point)

**Anomaly**:
A deterministic, rule-based signal a Workspace Retrospective flags about something that went wrong across a Workspace's chat and Task Runs — currently `repeated_failures` (a Task's consecutive failed Runs), `wiki_mismatch` (a wiki write landing outside the Workspace's own wiki), and `recursion_escalation` (a Run hitting the recursion/stagnation check-in). Computed independently of the narrative LLM and always rendered as its own section, whether or not a narrative is generated. Distinct from a Failure Breakdown, which is raw evidence about what failed, not itself a detected problem.
_Avoid_: Flag, warning, issue (too generic)

**Failure Breakdown**:
A Thread Report's own record of what actually failed within it: failed tool-call counts keyed by tool name (from `tool-call`-type trace spans), plus a small fixed set of non-tool-call failure categories (`context_length`, matched against the one known literal `ContextBudgetExceededError` message; everything else as `other`), each with a count and one example error message. Computed once per Thread Report, from trace/span `error` text — never from a message's own `AssistantPayload.error` field (see ADR-0069) — and deliberately not a semantic error taxonomy like "timeout" or "disconnected" (see ADR-0070). Feeds the workspace-retrospective narrative prompt and the Thread Report's own rendering; never itself promoted to an Anomaly.
_Avoid_: Failure taxonomy, error taxonomy, failure categories

**Tool-Call Distribution**:
A Thread Report's full per-tool-name call-count map — previously collapsed down to just its single most-called tool, now exposed in full. Not itself a failure signal; pairs with a Failure Breakdown's tool-keyed failure counts (same tool names) to show a failure rate per tool, e.g. "`fetch_url`: 23/23 failed".
_Avoid_: Tool usage stats, tool histogram

**Interrupted Span**:
A tool-call span whose call paused the graph for a HITL answer (`ask_user`, `shell_exec`'s approval) rather than failing — identified at the source by the thrown `GraphInterrupt`'s `name`, never by tool name or error text (see ADR-0075). Recorded with `error: null` and its own `interrupted: true` flag, so it's excluded from `failureCount` and the Failure Breakdown the same way any non-erroring span is, and rendered with its own distinct (non-error) styling in the Thread Report rather than `.span-error-text`.
_Avoid_: HITL error, paused span, interrupt failure

# Markdown Rendering & Inline SVG

How the shared `Markdown` component decides which raw HTML written directly in Markdown source — including inline SVG — survives into the rendered DOM, instead of being escaped as literal text.

## Language

**Markdown Sanitize Schema**:
The explicit allowlist (tags, attributes, URL protocols) `rehype-sanitize` enforces on the whole rendered tree once raw HTML parsing is enabled — built by enumerating exactly what the existing Markdown rendering pipeline can already produce (CommonMark/GFM syntax output, including `rehype-highlight`'s own injected token `<span>`s) plus the newly-supported SVG tags and inline `<audio>`/`<source>` (absolute `http(s)` `src` only, never autoplay — see ADR-0081), rather than inheriting `rehype-sanitize`'s own `defaultSchema` wholesale. Decides _what_ survives into the tree; see SVG Sandbox for _where_ an SVG subtree ends up mounted. Distinct from `content-block-sanitizer.middleware.ts`'s unrelated sanitizer, which strips malformed LangChain streaming content blocks — nothing to do with HTML or XSS.
_Avoid_: Sanitizer, sanitize schema (ambiguous with the API's own differently-scoped sanitizer)

**SVG Sandbox**:
The custom element + open Shadow DOM wrapper every rendered SVG — inline in Markdown, or an SVG Widget's SVG Source — is mounted into — `markdownComponents`'s `svg` override creates it and portals the SVG's already-sanitized, already-rendered subtree into its shadow root (`preact/compat`'s `createPortal`). Exists specifically so SVG-scoped `<style>` and internal `<use href="#id">` references can be allowed by the Markdown Sanitize Schema without reopening page-wide CSS injection or DOM-clobbering risk (see ADR-0072) — a separate mechanism from the Schema itself, applied uniformly to every rendered SVG regardless of whether that particular one uses `<style>`.
_Avoid_: Shadow wrapper, SVG host, sandbox (bare — ambiguous once more than one sandboxing mechanism could exist)

# External Trackers

How a hashbrown task is linked to an item in an external task-management system (GitHub, Todoist, ...), through one pluggable adapter per system.

## Language

**Tracker Link**:
A task's pointer to one item in an external tracker: the tracker's type plus that tracker's own item id. Only the pointer is persisted; the item's title and state are always read live from the tracker, never stored.
_Avoid_: Tracker sync, external issue, linked issue

**Canonical State**:
The tracker-agnostic state (`pending`, `in_progress`, `done`, `cancelled`) every tracker's own raw state is mapped onto. An item only maps to `in_progress` when the tracker itself says work has started — "open" or "active" alone is `pending`.
_Avoid_: Status (that's the hashbrown task's own field), tracker state (that's the raw, unmapped value)

**Configured Tracker**:
A tracker with what it needs to answer requests: credentials, if it requires them. Every built-in tracker is always present in Settings so it can be configured. Only Configured Trackers are offered when linking a task.
_Avoid_: Registered tracker (every built-in tracker is registered), enabled tracker

**Tracker Container**:
The place in an external tracker that a newly created item lands in: a repository for GitHub, a project for Todoist.
_Avoid_: Repo (GitHub-specific), project (Todoist-specific; also collides with hashbrown Projects), destination

**Assignee Label**:
The tracker-side label naming who a linked task is assigned to in hashbrown (`AH:User` or `AH:Agent` in Todoist). Owned by hashbrown: every label starting with `AH:` is hashbrown's, and every other label on the item belongs to the user. Kept current for as long as the Tracker Link exists, and removed when the link ends.
_Avoid_: Assignment tag, owner label

# Telemetry

Exposing the app's own usage numbers to an external time-series system, rather than only showing them on the dashboard.

## Language

**Telemetry Endpoint**:
The `GET /metrics` route, in Prometheus text format, that lets a Prometheus server scrape cumulative counters — token and cost totals per provider and model, and call and failure totals per tool — so usage can be graphed over time. Off by default (`telemetry.enabled`) because it exposes provider/model names and spend and the API has no auth. Every counter or gauge is derived at scrape time from stored data, never incremented as usage happens (ADR-0077, ADR-0078). Unrelated to System Widget **Metrics**, which are dashboard computations served from `/api/v1/metrics`; the two read overlapping data but share no code.
_Avoid_: Metrics endpoint, Prometheus metrics (ambiguous with Metric), monitoring

**Harness Docs Search Outcome**:
The result class of one `search_harness_docs` call: **results** (at least one page returned), **zero-result** (the query matched nothing — a gap in the corpus or in how the agent phrased it), or **error** (the lookup itself failed). An error is never a zero-result, and is excluded from the Zero-Result Rate.
_Avoid_: Miss, failed query (ambiguous between zero-result and error)

**Zero-Result Rate**:
Zero-result calls as a percentage of all non-error `search_harness_docs` calls. A proxy for "the agent asked something the harness docs don't cover" — it says nothing about whether returned pages were relevant.
_Avoid_: Miss rate, failure rate (that term belongs to Tool Failure Rate, which counts errors)

**Escalation Outcome**:
How the Run that raised an answered Loop-Guard Escalation ended: `done` for a `done` Run, `blocked` for a Handed-Off Run (which settles its Task to `blocked`), `other` for anything else, including a Run not yet settled. A property of the Run, not the Task — a Task's own status changes again when it is reopened or rerun, a Run's does not.
_Avoid_: Task outcome (that is a Task File's own record of its latest Run), result

**Gauge Metric**:
A Telemetry Endpoint value that is the current total over what is stored right now, so it can fall when a Task, Run or thread is deleted — unlike the cumulative counters, which are never expected to decrease. Read as a level, not a rate (ADR-0078).
_Avoid_: Counter (reserved for the cumulative, never-decreasing metrics)

# User-Facing Evaluations

How an app user measures a model, and a skill, against the harness: choosing what to evaluate, repeating checks, and reading a plain-language outcome. Developer evals measure code against a fixed model; user evaluations measure a model against the fixed system. "Evaluation" is the root word of the vocabulary.

## Language

**Evaluation**:
A named set of one or more Evaluation Scenarios that a user runs against an Evaluation Candidate. Either a Built-In Evaluation or a Custom Evaluation.
_Avoid_: Suite, test suite, eval set

**Built-In Evaluation**:
An Evaluation shipped with the app and read-only to the user, written for users rather than copied wholesale from the developer suites. Declares exactly one Job as its goal. Built-in skills ship with Built-In Evaluations.
_Avoid_: System suite, default eval

**Custom Evaluation**:
An Evaluation a user adds, as opposed to one shipped with the app. Declares no Job, so it reports its own Pass Rate and does not feed a Recommendation.
_Avoid_: Skill Evaluation, user suite

**Evaluation Scenario**:
One checkable unit of an Evaluation: a prompt (or seeded conversation) plus what a correct response looks like. A skill's authored cases are Evaluation Scenarios, not a separate concept.
_Avoid_: Scenario (bare), case, test, check

**Evaluation Candidate**:
The provider, model id, and sampling parameters being evaluated, which a user changes between Evaluation Runs to compare options. Two are the same when provider name, model id, and the sent values of temperature, top*p, top_k, repeat_penalty and num_ctx all match; the seed is excluded because it varies per Trial. Labelled "Model Under Test" in the UI. Never the Judge, even when the same model fills both roles.
\_Avoid*: Model under test (as a glossary term; it is the UI label only), configuration, model

**Evaluation Run**:
One persisted execution of one Evaluation against one Evaluation Candidate, with an optional Judge for judge-scored Evaluation Scenarios. Records its Trials, results, start time, duration, and a snapshot of its setup (repeat count, sampling, and for a skill's Evaluation the skill's content hash). Choosing several Evaluations or Candidates together starts several Evaluation Runs.
_Avoid_: Run (bare — a Task Run is a different thing), Suite Run, eval run

**Run Status**:
Where an Evaluation Run is in its life: queued, running, complete, stopped (the user ended it, or it ended itself after repeated provider failures or runaway spend), or interrupted (the app restarted mid-Run). Stopped and interrupted Runs keep their finished Trials and are never resumed; running again starts a new Evaluation Run.

**Run Batch**:
One user-started group of Evaluation Runs that share an Evaluation Candidate and a Judge, such as every Built-In Evaluation in a first check of a model. It owns the Cost Estimate and its confirmation, Stop, and an overall status; each Evaluation Run belongs to exactly one.

**Setup Key**:
The single computed identity of what an Evaluation Run measured: the Candidate identity, the Judge, the Evaluation Content Hash and any Skill Content Hash. Runs with the same Setup Key pool into one Evaluation Report; Compare shows the fields where two differ. A Leaderboard row is keyed by the Candidate identity alone.

**Cost Estimate**:
The labelled range of what an Evaluation Run is expected to spend, shown before it starts and split into Evaluation Candidate and Judge. Call counts are exact; the money figure is a range from configured model prices, or "cost unknown" when none is set. Distinct from the actual cost recorded after the Run, and never part of a Verdict or Recommendation.

**Evaluation Report**:
A view over one or more Evaluation Runs, derived from them and never stored. Pools Evaluation Runs into one Pass Rate only when they share a Setup Key; otherwise it compares them.
_Avoid_: Results page, summary

**Catalog Version**:
A whole number identifying the state of the Built-In Evaluations, their Evaluation Scenarios and Job groupings. Stamped on every Evaluation Run. Reports pool only Runs with the same Catalog Version; a Report from an older one stays readable and is marked as such.

**Leaderboard**:
The list of Evaluation Candidates a user has checked, one row per Candidate, each showing its latest complete Evaluation Report. A Candidate with only partial Reports appears as Incomplete.

**Trial**:
One execution of one Evaluation Scenario against one Evaluation Candidate, ending as a pass, a fail, or errored. A Trial is errored when the model never got a fair attempt (timeout, dropped connection, rate limit, rejected parameter); it is retried once, and if still errored it counts as neither pass nor fail. An Evaluation Run repeats each Evaluation Scenario for several Trials; "repeats" names only the setting for how many.
_Avoid_: Attempt, result (for a single execution)

**Pass Rate**:
An Evaluation Scenario's passed Trials over its passed and failed Trials; errored Trials are left out. Pooled over many Scenarios, Evaluations or Runs it is still passed Trials over total Trials, never an average of percentages.
_Avoid_: Score, success rate

**Reproducible**:
An Evaluation Run preset of temperature 0, a fixed seed and one Trial per Evaluation Scenario, for debugging a failing Scenario rather than judging a model. Its Evaluation Candidate is an ordinary one at temperature 0.
_Avoid_: Deterministic mode, pinned mode

**Job**:
A part of the application's work that a Built-In Evaluation checks an Evaluation Candidate can do, such as maintaining the wiki or using git in a workspace. A Job answers "how well does this model work with this part of the harness". Several Built-In Evaluations may serve one Job. A catalog entry carrying a Job Weight and any Role Floors. Replaces the earlier term Capability, which named model qualities (calls tools, chains tools) rather than parts of the application.
_Avoid_: Capability, category, skill (collides with skills), feature

**Verdict**:
The plain-language outcome for one Job: Works well, Unreliable, Doesn't work, or Not assessed. Highlights where an Evaluation Candidate is strong or weak.
_Avoid_: Score, grade, rating, overall verdict (see Recommendation)

**Recommendation**:
The overall outcome for an Evaluation Candidate: Full Agent (can drive the main chat and task agent loop), Sub-Agent (can handle a bounded, delegated task but not the main loop), or Not Recommended. Full Agent implies Sub-Agent. Given only when every Job has a Verdict.
_Avoid_: Overall Verdict, rating, compatibility

**Fit Score**:
The Job-Weight-weighted sum across an Evaluation Candidate's Jobs. Together with the Role Floors, determines the Recommendation.
_Avoid_: Score (bare), grade

**Job Weight**:
A Job's share of the Fit Score. Catalog data, the same for every user.
_Avoid_: Priority, importance

**Role Floor**:
The minimum Verdict a named Job must reach for an Evaluation Candidate to receive a given Recommendation, so a strength elsewhere cannot mask a fatal weakness. Catalog data.
_Avoid_: Core capability, gate, minimum score

**Judge**:
The model that scores judge-scored Evaluation Scenarios. Always runs pinned at temperature 0, whatever the Evaluation Candidate uses. Optional per Evaluation Run: without one, judge-scored Evaluation Scenarios go unscored.
_Avoid_: Judge model, evaluator

**Judge Check**:
A short built-in test of a Judge: it answers a few fixed statements whose correct verdicts are already known, and the result is how many it got right. Shown beside the Judge choice so a user can see whether a Judge is competent before trusting its scores. Informational: a poor result warns, never blocks.
_Avoid_: Judge test, judge calibration

**Timeout Calibration**:
A measurement of one model's response time: a tiny prompt, a normal response and a large conversation (about 40k tokens, fewer if the model's context is smaller), each timed once after the model has loaded. The result is a Calibrated Timeout for that model. Run on request, never automatically.
_Avoid_: Benchmark, speed test, judge calibration

**Calibrated Timeout**:
The longest a single model call in an Evaluation Run may take, derived from a model's Timeout Calibration and stored for that model. Without one, the model uses the default limit from Settings (shorter for hosted models, longer for local ones).

**Rubric**:
The list of yes/no criteria a Judge answers for one judge-scored Evaluation Scenario, each answered pass or fail with a one-line reason. The Scenario passes when every criterion passes, unless it sets a lower minimum.
_Avoid_: Score, grade, 0-10 rating

**Check**:
One pass/fail test inside a Custom Evaluation Scenario of a skill, written in plain terms. A Statement is judged by the Judge; the other kinds (contains or doesn't contain text, calls or doesn't call a tool, matches a pattern) are scored without a Judge. A Scenario passes when every Check passes. A Scenario with a Statement and no Judge is not scored.

**Statement**:
The default kind of Check: a plain sentence the response should satisfy, judged yes or no with a reason. A Statement is one criterion of the Scenario's Rubric.

**Content Hash**:
A fingerprint stamped on every Evaluation Run so Reports pool only Runs that measured the same thing. The Skill Content Hash covers the exact expanded skill text the Candidate receives and the skill's gated tool names. The Evaluation Content Hash covers the Evaluation's Scenarios; for a Built-In Evaluation it stands in for the Catalog Version.

**Self-judging**:
The Judge having the same provider name and model id as the Evaluation Candidate of that Evaluation Run, which biases the scores. Surfaced as a non-blocking warning, never a block.
_Avoid_: Bias (the reason it matters, not the term)
