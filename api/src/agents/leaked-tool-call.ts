// Detects a Leaked Tool Call (GLOSSARY.md § Task Runs): a model turn that wrote
// its next tool call into the message text as markup, which the provider did not
// parse into a real tool call, so the agent graph ends the turn with nothing run.
// Pure and framework-free so the middleware and its tests share it.
// Design: docs/superpowers/specs/2026-12-02-leaked-tool-call-repair-design.md (#479).

export type LeakedToolCallShape = 'arg-markup' | 'tool-call-tag';

export interface LeakedToolCall {
  toolName: string;
  shape: LeakedToolCallShape;
}

// A leak only counts if it names a tool that is bound to the agent right now.
// That keeps text which merely discusses tool syntax from triggering a repair.
type BoundToolNames = ReadonlySet<string>;

// Text blocks only: reasoning/thinking blocks are not the visible message.
function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter(
      (b): b is { type: 'text'; text: string } =>
        !!b && typeof b === 'object' && b.type === 'text' && typeof b.text === 'string',
    )
    .map((b) => b.text)
    .join('\n');
}

// A token that precedes markup may carry a prefix glued on by the model's prose
// ("...in parallel:use_mcp_tools" or "...trail:n8n__update_workflow"), so try the
// whole token and every suffix after a ':'.
function nameCandidates(token: string): string[] {
  const parts = token.split(':');
  const out: string[] = [];
  for (let i = 0; i < parts.length; i++) out.push(parts.slice(i).join(':'));
  return out;
}

function firstBound(token: string, bound: BoundToolNames): string | null {
  return nameCandidates(token).find((c) => c && bound.has(c)) ?? null;
}

const NAME_TOKEN = '[A-Za-z0-9_:.-]+';
// Native GLM-style call: `tool_name<arg_key>k</arg_key><arg_value>v</arg_value>`.
const ARG_MARKUP_RE = new RegExp(`(${NAME_TOKEN})\\s*<arg_key>`, 'g');
// A closing tag is optional: a truncated or half-emitted block is still a leak.
const TOOL_CALL_BLOCK_RE = /<tool_call>([\s\S]*?)(?:<\/tool_call>|$)/g;

// The tool name inside a <tool_call> block: JSON `{"name": ...}` (Hermes/Qwen
// style, also OpenAI-shaped `{"function": {"name": ...}}`) or a bare leading token.
function blockToolToken(inner: string): string | null {
  const trimmed = inner.trim();
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as { name?: unknown; function?: { name?: unknown } };
      const name = parsed.name ?? parsed.function?.name;
      return typeof name === 'string' ? name : null;
    } catch {
      return null;
    }
  }
  const m = new RegExp(`^(${NAME_TOKEN})`).exec(trimmed);
  return m?.[1] ?? null;
}

export function findLeakedToolCall(content: unknown, bound: BoundToolNames): LeakedToolCall | null {
  const text = textOf(content);
  if (!text) return null;

  for (const block of text.matchAll(TOOL_CALL_BLOCK_RE)) {
    const token = blockToolToken(block[1] ?? '');
    const name = token ? firstBound(token, bound) : null;
    if (name) return { toolName: name, shape: 'tool-call-tag' };
  }

  for (const match of text.matchAll(ARG_MARKUP_RE)) {
    const name = firstBound(match[1] ?? '', bound);
    if (name) return { toolName: name, shape: 'arg-markup' };
  }
  return null;
}

export type TurnClassification =
  | { kind: 'clean' }
  // No real tool call, but leaked markup: the turn will end with nothing run.
  | { kind: 'leaked'; leak: LeakedToolCall }
  // Real tool calls AND leaked markup (design D6): the real calls run, the leaked one does not.
  | { kind: 'mixed'; leak: LeakedToolCall };

interface TurnLike {
  content?: unknown;
  tool_calls?: unknown[];
  invalid_tool_calls?: unknown[];
}

export function classifyTurn(message: TurnLike, bound: BoundToolNames): TurnClassification {
  // A provider that returned unparseable tool calls is a different failure and out of scope.
  if (message.invalid_tool_calls?.length) return { kind: 'clean' };
  const leak = findLeakedToolCall(message.content, bound);
  if (!leak) return { kind: 'clean' };
  return message.tool_calls?.length ? { kind: 'mixed', leak } : { kind: 'leaked', leak };
}
