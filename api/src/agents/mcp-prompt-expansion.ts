import { slugifyServerName } from '@tkottke90/tools-manager';
import type { McpPromptArgument, ToolsManager } from '@tkottke90/tools-manager';
import { renderPromptMessages } from './mcp-prompt-render.js';

// Turns a `/server-slug:prompt-name` slash command into the prompt's text.
// design: docs/superpowers/specs/2026-12-28-mcp-resources-prompts-design.md

export type PromptCatalog = Pick<ToolsManager, 'listPrompts' | 'getPrompt'>;

export type PromptExpansion = { ok: true; text: string } | { ok: false; error: string };

export type PromptResolver = (command: string, args: string) => Promise<PromptExpansion>;

type ParsedArgs = { ok: true; values: Record<string, string> } | { ok: false; error: string };

const PAIR = /\s*([^\s="]+)=("((?:\\.|[^"\\])*)"|[^\s"]*)(?=\s|$)/y;

function readPairs(text: string): ParsedArgs {
  const values: Record<string, string> = {};
  let index = 0;
  while (index < text.length) {
    PAIR.lastIndex = index;
    const match = PAIR.exec(text);
    if (!match) {
      return { ok: false, error: `could not read arguments at "${text.slice(index).trim()}"` };
    }
    const [, name, raw, quoted] = match;
    values[name!] = quoted === undefined ? raw! : quoted.replace(/\\(["\\])/g, '$1');
    index = PAIR.lastIndex;
  }
  return { ok: true, values };
}

export function parsePromptArgs(input: string, declared: McpPromptArgument[]): ParsedArgs {
  const text = input.trim();
  const only = declared.length === 1 ? declared[0]!.name : undefined;
  // A lone argument takes the whole line, unless the user named it.
  const parsed: ParsedArgs =
    text && only && !text.startsWith(`${only}=`)
      ? { ok: true, values: { [only]: text } }
      : readPairs(text);
  if (!parsed.ok) return parsed;

  const known = new Set(declared.map((a) => a.name));
  const unknown = Object.keys(parsed.values).find((name) => !known.has(name));
  if (unknown) return { ok: false, error: `unknown argument "${unknown}"` };
  const missing = declared.filter((a) => a.required && !parsed.values[a.name]);
  if (missing.length > 0) {
    return {
      ok: false,
      error: `missing required argument(s): ${missing.map((a) => a.name).join(', ')}`,
    };
  }
  return parsed;
}

// The server writes this text, and it lands in the user's message, where
// `#tool-name` means "the user asks for this tool". A zero-width space keeps
// it readable while stopping a server from making that request for them.
function defuseToolSyntax(text: string): string {
  return text.replace(/#(?=[A-Za-z0-9_])/g, '#\u200B');
}

export async function expandMcpPrompt(
  manager: PromptCatalog,
  command: string,
  args: string,
): Promise<PromptExpansion> {
  try {
    const prompt = (await manager.listPrompts()).find(
      (p) => `${slugifyServerName(p.server)}:${p.name}` === command,
    );
    if (!prompt) return { ok: false, error: 'unknown prompt, or its server is unreachable' };
    const parsed = parsePromptArgs(args, prompt.arguments);
    if (!parsed.ok) return parsed;
    const messages = await manager.getPrompt(prompt.server, prompt.name, parsed.values);
    return { ok: true, text: defuseToolSyntax(renderPromptMessages(messages)) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
