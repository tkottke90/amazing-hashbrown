import { slugifyServerName } from '@tkottke90/tools-manager';
import type { McpPromptArgument, ToolsManager } from '@tkottke90/tools-manager';

export interface McpPromptCommand {
  name: string;
  slashCommand: string;
  description: string;
  arguments: McpPromptArgument[];
}

// The `/` menu's view of MCP prompts: `/server-slug:prompt-name`.
export async function searchMcpPromptsHandler(
  manager: Pick<ToolsManager, 'listPrompts'>,
  q = '',
): Promise<{ prompts: McpPromptCommand[] }> {
  const needle = q.toLowerCase();
  const prompts = (await manager.listPrompts())
    .map((p) => {
      const name = `${slugifyServerName(p.server)}:${p.name}`;
      return {
        name,
        slashCommand: `/${name}`,
        description: p.description ?? '',
        arguments: p.arguments,
      };
    })
    .filter((p) => p.name.toLowerCase().includes(needle))
    .sort((a, b) => a.name.localeCompare(b.name));
  return { prompts };
}
