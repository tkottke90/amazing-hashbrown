# MCP resources and prompts

Ships in one PR with [MCP configuration fixes](2026-12-28-mcp-config-fixes-design.md) and builds on its `applyMcpChanges` step.

## Problem

Agents can't reach the resources or prompts an MCP server hosts, and users can't run its prompts. Only "Test connection" lists resources, and nothing lists prompts.

## Tool manager

- The per-server fetch collects resources, resource templates and prompts along with tools, and keeps them in memory.
- A server that doesn't support resources or prompts contributes an empty list. It is not marked unreachable.
- New methods: list resources, read a resource, list prompts, get a prompt.
- `@langchain/mcp-adapters` 1.1.3 has `listResources`, `listResourceTemplates` and `readResource`, but nothing for prompts. Prompts use the MCP client from `getClient(server)`.
- Disabled servers are excluded from every method.

## Agent tools

| Tool                 | Input                    | Returns                                    |
| -------------------- | ------------------------ | ------------------------------------------ |
| `list_mcp_resources` | optional server, keyword | server, URI or URI template, name, summary |
| `read_mcp_resource`  | server, URI              | resource content                           |
| `list_mcp_prompts`   | optional server, keyword | server, name, description, arguments       |
| `get_mcp_prompt`     | server, name, arguments  | rendered prompt text                       |

- Catalog tools, enabled by default for chat, sub-agents and task runs, each switchable in the Tool list.
- They resolve the live lists on every call.
- Large results are offloaded and stubbed the same way as large MCP tool results.
- Binary content returns its MIME type and size only.
- Errors (unknown server or name, unreachable server) return as readable tool results, not exceptions.

## Slash commands

- Global and workspace chat list prompts in the `/` menu as `/<server-slug>:<prompt-name>`, with argument names and required ones marked.
- Skill expansion and prompt expansion are separate resolvers composed in one middleware. A command containing `:` goes to the prompt resolver.
- The thread shows what the user typed. A prompt command does not set `activeSkill`.

### Arguments

- Syntax: `name="value"`. Quotes are optional for values without spaces. `\"` escapes a quote.
- If the prompt has exactly one argument and the text doesn't start with `<name>=`, the whole rest of the line is its value.
- A missing required argument, unknown argument, unknown prompt or unreachable server produces an error notice in place of the prompt. It names the problem.

### Rendering

A prompt's messages become one message. With more than one, each is labelled with its role. Embedded text resources are included. Images and audio become a placeholder note.

## Settings UI

The MCP server drawer's Test connection panel lists prompts with their arguments, beside tools and resources.

## Risk

Resource and prompt text comes from the server and goes to the model, so a hostile server can plant instructions. MCP tool results already carry this risk. This design adds no filtering.

## Out of scope

Resource subscriptions, attaching resources by hand in chat, argument autocompletion, and prompt commands in task descriptions.

## Testing

- Unit: capability-less servers, each tool's success and error paths, argument parsing, rendering, resolver routing.
- E2E: prompts appear in the `/` menu without a reload, with the API mocked.
- Evals: a new suite where the agent finds and reads a resource, and finds and uses a prompt. Written first and failing, per `AGENTS.md`. The user runs it.

## Docs

Update the MCP server pages, the chat page covering slash commands and the Tools concept page.
