import { randomBytes } from 'node:crypto';
import { env } from '../../config/env.js';
import { storeToolContent } from '../../services/tool-content-store.js';
import { STUB_THRESHOLD_CHARS, toolStub } from './tool-stub.js';

// Keeps large MCP output (tool results, resources, prompts) out of message
// history: stores it and returns a stub pointing at get_tool_key. See #354.
export function offloadIfLarge(text: string, toolName: string, threadId?: string): string {
  if (
    env.chat?.mcpToolStub?.enabled === false ||
    text.length <= STUB_THRESHOLD_CHARS ||
    !threadId
  ) {
    return text;
  }
  const toolKey = `kv_${randomBytes(4).toString('hex')}`;
  storeToolContent(threadId, toolKey, text);
  return toolStub(text, { tool: toolName, key: toolKey, threadId }, [
    { name: 'preview', content: text.slice(0, 1000) },
  ]);
}
