import type { McpPromptMessage } from '@tkottke90/tools-manager';

type Block = McpPromptMessage['content'];

function blockText(block: Block): string {
  if (block.type === 'text') return String(block['text'] ?? '');
  if (block.type === 'resource') {
    const resource = (block['resource'] ?? {}) as { uri?: string; text?: string };
    return resource.text ?? `[binary resource omitted: ${resource.uri ?? 'unknown'}]`;
  }
  if (block.type === 'resource_link') return `[resource link: ${String(block['uri'])}]`;
  return `[${block.type} omitted]`;
}

// Flattens a prompt's messages into one text, labelling speakers when there is
// more than one.
export function renderPromptMessages(messages: McpPromptMessage[]): string {
  return messages
    .map((m) => {
      const text = blockText(m.content);
      return messages.length > 1 ? `${m.role}:\n${text}` : text;
    })
    .join('\n\n');
}
