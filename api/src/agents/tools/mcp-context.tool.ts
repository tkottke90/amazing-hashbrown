import { tool } from '@langchain/core/tools';
import type { RunnableConfig } from '@langchain/core/runnables';
import type { ToolsManager } from '@tkottke90/tools-manager';
import { z } from 'zod';
import { toolsManager } from '../../services/tools-manager.js';
import { renderPromptMessages } from '../mcp-prompt-render.js';
import { offloadIfLarge } from './offload-if-large.js';

// Agent access to the resources and prompts MCP servers host. design:
// docs/superpowers/specs/2026-12-28-mcp-resources-prompts-design.md

export type McpCatalog = Pick<
  ToolsManager,
  'listResources' | 'readResource' | 'listPrompts' | 'getPrompt'
>;

const ListSchema = z.object({
  server: z.string().optional().describe('Only list this MCP server.'),
  keyword: z.string().optional().describe('Case-insensitive search term.'),
});

function matching<T extends { server: string }>(
  items: T[],
  { server, keyword }: z.infer<typeof ListSchema>,
): T[] {
  const needle = keyword?.toLowerCase();
  return items.filter(
    (item) =>
      (!server || item.server === server) &&
      (!needle || JSON.stringify(item).toLowerCase().includes(needle)),
  );
}

const threadIdOf = (config?: RunnableConfig) =>
  config?.configurable?.['thread_id'] as string | undefined;

// Failures come back as readable results so the model can correct itself.
const failure = (err: unknown) => `Error: ${err instanceof Error ? err.message : String(err)}`;

export function makeListMcpResourcesTool(manager: McpCatalog = toolsManager) {
  return tool(
    async (input, config) => {
      const found = matching(await manager.listResources(), input);
      if (found.length === 0) return 'No MCP resources found.';
      return offloadIfLarge(JSON.stringify(found), 'list_mcp_resources', threadIdOf(config));
    },
    {
      name: 'list_mcp_resources',
      description:
        'List the resources (documents and data) hosted by MCP servers: server, uri or uriTemplate, name and description. Read one with read_mcp_resource.',
      schema: ListSchema,
    },
  );
}

export function makeReadMcpResourceTool(manager: McpCatalog = toolsManager) {
  return tool(
    async ({ server, uri }, config) => {
      try {
        const contents = await manager.readResource(server, uri);
        const text = contents
          .map(
            (c) =>
              c.text ??
              `[binary content: ${c.mimeType ?? 'unknown type'}, ` +
                `${Buffer.byteLength(c.blob ?? '', 'base64')} bytes]`,
          )
          .join('\n\n');
        return offloadIfLarge(text, 'read_mcp_resource', threadIdOf(config));
      } catch (err) {
        return failure(err);
      }
    },
    {
      name: 'read_mcp_resource',
      description:
        'Read one MCP resource. Pass the server and uri exactly as list_mcp_resources returned them; fill in the placeholders of a uriTemplate.',
      schema: z.object({ server: z.string(), uri: z.string() }),
    },
  );
}

export function makeListMcpPromptsTool(manager: McpCatalog = toolsManager) {
  return tool(
    async (input, config) => {
      const found = matching(await manager.listPrompts(), input);
      if (found.length === 0) return 'No MCP prompts found.';
      return offloadIfLarge(JSON.stringify(found), 'list_mcp_prompts', threadIdOf(config));
    },
    {
      name: 'list_mcp_prompts',
      description:
        'List the prompt templates hosted by MCP servers: server, name, description and arguments. Fetch one with get_mcp_prompt.',
      schema: ListSchema,
    },
  );
}

export function makeGetMcpPromptTool(manager: McpCatalog = toolsManager) {
  return tool(
    async ({ server, name, arguments: args }, config) => {
      try {
        const messages = await manager.getPrompt(server, name, args);
        return offloadIfLarge(renderPromptMessages(messages), 'get_mcp_prompt', threadIdOf(config));
      } catch (err) {
        return failure(err);
      }
    },
    {
      name: 'get_mcp_prompt',
      description:
        'Fetch an MCP prompt template filled in with arguments. Pass the server and name exactly as list_mcp_prompts returned them.',
      schema: z.object({
        server: z.string(),
        name: z.string(),
        arguments: z.record(z.string(), z.string()).optional(),
      }),
    },
  );
}

export const MCP_CONTEXT_TOOLS = [
  makeListMcpResourcesTool(),
  makeReadMcpResourceTool(),
  makeListMcpPromptsTool(),
  makeGetMcpPromptTool(),
];
