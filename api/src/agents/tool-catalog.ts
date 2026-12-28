// Static inventory of every non-MCP tool the chat/workspace/task agents can
// bind, used by ToolSettingsStore (api/src/services/tool-settings-store.ts)
// to seed global defaults and by tool-access.middleware.ts to know which
// tools are exempt from filtering ("alwaysOn"). MCP tools are NOT listed
// here — they're discovered dynamically from ToolsManager and recorded into
// tool_settings by recordMcpDiscoveryResult() instead.
//
// `toolId` MUST equal the tool's real LangChain `.name` exactly — the
// tool-access middleware matches on bare tool name, so a mismatch here
// silently breaks filtering for that tool. See each tool's own
// `tools/*.tool.ts` file for the authoritative `name:` string.
//
// design: docs/superpowers/specs/2026-09-12-tool-management-ui-design.md §1

// 'skill-scoped' is distinct from 'skill-gated': a skill-gated tool is
// unlocked by whichever skill(s) declare it in their own SKILL.md
// frontmatter `tools` field (issue #409 — see GLOSSARY.md § Skill
// Invocation & Runtime Access, Skill Tools Field); a skill-scoped tool
// (read_skill_reference, run_skill_script) is visible whenever ANY skill is
// Active and resolves "which skill" at call time rather than from a
// declaration.
export type ToolCategory = 'built-in' | 'wiki' | 'skill-gated' | 'skill-scoped';

export interface CatalogEntry {
  toolId: string;
  name: string;
  description: string;
  category: ToolCategory;
  // Always available to every thread regardless of global/thread settings —
  // wiki tools per the design's "cannot disable wiki tools" requirement,
  // plus the task-run-terminating tools a run needs to be able to call to
  // end at all (complete_task, hand_off_task, block_on_user_action) and
  // update_plan, which keeps the task's plan checklist honest (none of
  // these is a user-facing choice the way the rest of this catalog is).
  alwaysOn: boolean;
  // No skillCommand field here (removed in #409, which used to cross-
  // reference GATED_SKILL_REGISTRATIONS — deleted along with it): a
  // skill-gated tool is no longer necessarily 1:1 with one named skill,
  // since any skill's own frontmatter can declare it. "Which skill(s) gate
  // this tool" is now derived at render time by scanning the live skill
  // list's own `tools` fields, not looked up statically here.
}

export const TOOL_CATALOG: CatalogEntry[] = [
  // ── Built-in ──────────────────────────────────────────────────────────
  {
    toolId: 'ask_user',
    name: 'Ask User',
    description: 'Ask the human user a question and pause until they respond.',
    category: 'built-in',
    alwaysOn: false,
  },
  {
    toolId: 'upload_image',
    name: 'Upload Image',
    description: 'Attach a generated or fetched image to the conversation.',
    category: 'built-in',
    alwaysOn: false,
  },
  {
    toolId: 'web_fetch',
    name: 'Web Fetch',
    description: 'Fetch and summarize the contents of a URL.',
    category: 'built-in',
    alwaysOn: false,
  },
  {
    toolId: 'get_tool_key',
    name: 'Get Tool Key',
    description: 'Read a stored API key/credential value for use by another tool call.',
    category: 'built-in',
    alwaysOn: false,
  },
  {
    toolId: 'rlm_query',
    name: 'RLM Query',
    description: 'Query the retrieval loop model for grounded, cited answers.',
    category: 'built-in',
    alwaysOn: false,
  },
  {
    toolId: 'search_skills',
    name: 'Search Skills',
    description: 'Search installed skills by name or description.',
    category: 'built-in',
    alwaysOn: false,
  },
  {
    toolId: 'use_skill',
    name: 'Use Skill',
    description:
      "Load a skill's instructions and make it the active skill — the model-driven equivalent of a slash command.",
    category: 'built-in',
    alwaysOn: false,
  },
  {
    toolId: 'search_conversation',
    name: 'Search Conversation',
    description: "Search this thread's own message history.",
    category: 'built-in',
    alwaysOn: false,
  },
  {
    toolId: 'search_threads',
    name: 'Search Threads',
    description: 'Search or read a range of messages from a thread whose id you already know.',
    category: 'built-in',
    alwaysOn: false,
  },
  {
    toolId: 'spawn_sub_agent',
    name: 'Spawn Sub-Agent',
    description: 'Delegate a bounded sub-task to a fresh, read-only sub-agent run.',
    category: 'built-in',
    alwaysOn: false,
  },
  {
    toolId: 'shell_exec',
    name: 'Shell Exec',
    description: 'Run a shell command, subject to the configured allow/denylist.',
    category: 'built-in',
    alwaysOn: false,
  },
  {
    toolId: 'complete_task',
    name: 'Complete Task',
    description: 'Mark an automated task run as finished. Required for task runs to terminate.',
    category: 'built-in',
    alwaysOn: true,
  },
  {
    toolId: 'hand_off_task',
    name: 'Hand Off Task',
    description:
      'End an automated task run cooperatively after the user asked to stop or step away. Task runs only.',
    category: 'built-in',
    alwaysOn: true,
  },
  {
    toolId: 'block_on_user_action',
    name: 'Block On User Action',
    description:
      "End an automated task run because the task's only remaining blocker is something only " +
      'the user can do. Task runs only. See ADR-0059.',
    category: 'built-in',
    alwaysOn: true,
  },
  {
    toolId: 'update_plan',
    name: 'Update Plan',
    description:
      "Check off steps in an automated task's plan as the agent completes them. Task runs only.",
    category: 'built-in',
    alwaysOn: true,
  },
  {
    toolId: 'read_task_run',
    name: 'Read Task Run',
    description:
      'Read the transcript of an earlier run of the same automated task. Task runs only, and only once a previous run exists.',
    category: 'built-in',
    alwaysOn: true,
  },
  {
    toolId: 'disable_recurrence',
    name: 'Disable Recurrence',
    description:
      "Stop a cron_repeat task's own future runs because no further runs are needed. Task runs only, and only for a recurring schedule.",
    category: 'built-in',
    alwaysOn: true,
  },
  {
    toolId: 'write_task_note',
    name: 'Write Task Note',
    description:
      "Append a freeform note to this task's Task File. Task runs only, and only for a workspace-scoped task.",
    category: 'built-in',
    alwaysOn: true,
  },
  {
    toolId: 'read_task_notes',
    name: 'Read Task Notes',
    description:
      "Read this task's full Task File content. Task runs only, and only for a workspace-scoped task.",
    category: 'built-in',
    alwaysOn: true,
  },
  {
    toolId: 'schedule_wakeup',
    name: 'Schedule Wake-up',
    description:
      'Wait for something external (a deploy, CI) by ending the turn and resuming this conversation later. Chat and workspace chat only.',
    category: 'built-in',
    alwaysOn: false,
  },
  {
    toolId: 'cancel_wakeup',
    name: 'Cancel Wake-up',
    description: "Cancel this conversation's pending wake-up.",
    category: 'built-in',
    alwaysOn: false,
  },
  {
    toolId: 'create_tasks',
    name: 'Create Tasks',
    description:
      'Create a batch of queued tasks for the agent to run autonomously, one after another, or to-dos assigned to the user.',
    category: 'built-in',
    alwaysOn: false,
  },
  {
    toolId: 'search_mcp_tools',
    name: 'Search MCP Tools',
    description:
      'Search for an MCP tool by keyword. Returns id, name, and description — not full schemas. See issue #408.',
    category: 'built-in',
    // The only door back into the MCP catalog now that an MCP tool is not
    // bound by default (see tool-config.ts's category-aware
    // defaultInclude.chat fallback) — Tool Access must never be able to
    // close this one off, the same reasoning wiki tools get alwaysOn for.
    alwaysOn: true,
  },
  {
    toolId: 'use_mcp_tools',
    name: 'Use MCP Tools',
    description:
      'Grant access to specific MCP tools (by id, from a search_mcp_tools result) for the rest of this turn. See issue #408.',
    category: 'built-in',
    alwaysOn: true,
  },
  {
    toolId: 'list_mcp_resources',
    name: 'List MCP Resources',
    description: 'List the documents and data MCP servers host.',
    category: 'built-in',
    alwaysOn: false,
  },
  {
    toolId: 'read_mcp_resource',
    name: 'Read MCP Resource',
    description: 'Read one resource from an MCP server.',
    category: 'built-in',
    alwaysOn: false,
  },
  {
    toolId: 'list_mcp_prompts',
    name: 'List MCP Prompts',
    description: 'List the prompt templates MCP servers host.',
    category: 'built-in',
    alwaysOn: false,
  },
  {
    toolId: 'get_mcp_prompt',
    name: 'Get MCP Prompt',
    description: 'Fetch a filled-in prompt template from an MCP server.',
    category: 'built-in',
    alwaysOn: false,
  },
  {
    toolId: 'search_harness_docs',
    name: 'Search Harness Docs',
    description:
      'Look up a reference/terminology question about how this app itself works. See issue #416.',
    category: 'built-in',
    // The agent's only route to its own self-knowledge of the harness —
    // Tool Access must never be able to close this off, same reasoning
    // search_mcp_tools gets it above.
    alwaysOn: true,
  },

  // ── Wiki (always available — core to the platform) ───────────────────
  {
    toolId: 'wiki_search',
    name: 'Wiki Search',
    description: 'Search the wiki knowledge base.',
    category: 'wiki',
    alwaysOn: true,
  },
  {
    toolId: 'wiki_read_page',
    name: 'Wiki Read Page',
    description: 'Read a specific wiki page by path.',
    category: 'wiki',
    alwaysOn: true,
  },
  {
    toolId: 'wiki_locate',
    name: 'Wiki Locate',
    description: 'Locate which wiki domain a topic belongs to.',
    category: 'wiki',
    alwaysOn: true,
  },
  {
    toolId: 'wiki_orient',
    name: 'Wiki Orient',
    description: "Load a wiki domain's schema and recent activity log.",
    category: 'wiki',
    alwaysOn: true,
  },
  {
    toolId: 'wiki_lint',
    name: 'Wiki Lint',
    description: 'Check a wiki domain for structural/content issues.',
    category: 'wiki',
    alwaysOn: true,
  },
  {
    toolId: 'wiki_register_domain',
    name: 'Wiki Register Domain',
    description: 'Register an existing wiki domain for routing.',
    category: 'wiki',
    alwaysOn: true,
  },
  {
    toolId: 'wiki_create_page',
    name: 'Wiki Create Page',
    description: 'Create a new wiki page.',
    category: 'wiki',
    alwaysOn: true,
  },
  {
    toolId: 'wiki_update_page',
    name: 'Wiki Update Page',
    description: 'Update an existing wiki page.',
    category: 'wiki',
    alwaysOn: true,
  },
  {
    toolId: 'wiki_delete_page',
    name: 'Wiki Delete Page',
    description: 'Delete a wiki page, with your approval.',
    category: 'wiki',
    alwaysOn: true,
  },
  {
    toolId: 'wiki_add_cross_link',
    name: 'Wiki Add Cross-Link',
    description: 'Add a cross-link between wiki domains.',
    category: 'wiki',
    alwaysOn: true,
  },
  {
    toolId: 'wiki_rebaseline_source',
    name: 'Wiki Rebaseline Source',
    description: "Refresh a wiki page's source-of-truth baseline.",
    category: 'wiki',
    alwaysOn: true,
  },

  // ── Skill-gated (informational only — see design §Scope) ─────────────
  {
    toolId: 'create_workspace',
    name: 'Create Workspace',
    description: 'Create a new workspace. Unlocked by the "create-workspace" skill.',
    category: 'skill-gated',
    alwaysOn: false,
  },
  {
    toolId: 'create_project',
    name: 'Create Project',
    description: 'Create a new project. Unlocked by the "create-project" skill.',
    category: 'skill-gated',
    alwaysOn: false,
  },
  {
    toolId: 'propose_file_merge',
    name: 'Propose File Merge',
    description:
      'Propose a merged file version during conflict resolution. Unlocked by the "resolve-file-conflict" skill.',
    category: 'skill-gated',
    alwaysOn: false,
  },
  {
    toolId: 'create_app_skill',
    name: 'Create App Skill',
    description: 'Create a new app-wide skill. Unlocked by the "create-skill" skill.',
    category: 'skill-gated',
    alwaysOn: false,
  },
  {
    toolId: 'edit_app_skill',
    name: 'Edit App Skill',
    description: 'Edit an existing app-wide skill. Unlocked by the "create-skill" skill.',
    category: 'skill-gated',
    alwaysOn: false,
  },
  {
    toolId: 'create_workspace_skill',
    name: 'Create Workspace Skill',
    description:
      'Create a new skill scoped to a workspace\'s .agents/skills. Unlocked by the "create-skill" skill.',
    category: 'skill-gated',
    alwaysOn: false,
  },
  {
    toolId: 'edit_workspace_skill',
    name: 'Edit Workspace Skill',
    description:
      'Edit an existing skill in a workspace\'s .agents/skills. Unlocked by the "create-skill" skill.',
    category: 'skill-gated',
    alwaysOn: false,
  },
  {
    toolId: 'get_skill_source',
    name: 'Get Skill Source',
    description:
      'Read a skill\'s frontmatter, body, and compliance issues for repair. Unlocked by the "create-skill" skill.',
    category: 'skill-gated',
    alwaysOn: false,
  },
  {
    toolId: 'create_skill_artifact',
    name: 'Create Skill Artifact',
    description:
      'Add a new script or reference file to a skill. Unlocked by the "create-skill" skill.',
    category: 'skill-gated',
    alwaysOn: false,
  },
  {
    toolId: 'update_skill_artifact',
    name: 'Update Skill Artifact',
    description:
      'Overwrite an existing skill\'s script or reference file. Unlocked by the "create-skill" skill.',
    category: 'skill-gated',
    alwaysOn: false,
  },
  {
    toolId: 'delete_skill_artifact',
    name: 'Delete Skill Artifact',
    description:
      'Remove an existing script or reference file from a skill. Unlocked by the "create-skill" skill.',
    category: 'skill-gated',
    alwaysOn: false,
  },
  {
    toolId: 'test_skill_artifact',
    name: 'Test Skill Artifact',
    description:
      'Dry-run a skill script right after writing it. Unlocked by the "create-skill" skill.',
    category: 'skill-gated',
    alwaysOn: false,
  },
  // ── Skill-scoped ──────────────────────────────────────────────────────
  {
    toolId: 'read_skill_reference',
    name: 'Read Skill Reference',
    description: 'Read a reference file belonging to whichever skill is currently active.',
    category: 'skill-scoped',
    alwaysOn: false,
  },
  {
    toolId: 'run_skill_script',
    name: 'Run Skill Script',
    description:
      'Run a script belonging to whichever skill is currently active, under a configurable timeout.',
    category: 'skill-scoped',
    alwaysOn: false,
  },
];
