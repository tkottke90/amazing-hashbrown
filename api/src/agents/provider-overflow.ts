// Detects a *provider-side* "request too large for the model's context"
// rejection — the provider itself refused the request, as opposed to
// ContextBudgetExceededError (summary-boundary.ts), which is this app's own
// pre-flight budget check giving up. The two are deliberately distinct:
// ContextBudgetExceededError means our estimate said the Turn can't fit even
// fully stubbed (retrying won't help); a provider overflow means our estimate
// said it *would* fit and the provider disagreed (the estimate is chars/4 —
// it badly under-counts base64-heavy content), so a shrink-and-retry can
// succeed. See issue #520.
//
// Provider-agnostic and duck-typed (like error-classification.ts's other
// matchers): `err` is `unknown` at every call site, and stream-handler.ts's
// PipeEventsError wraps the real SDK error on `sourceError`.

export interface ProviderOverflowInfo {
  /** Tokens the provider says the rejected request contained, when reported. */
  promptTokens?: number;
  /** The context size the provider says it is running with, when reported. */
  contextSize?: number;
}

interface LooseOverflowError {
  name?: string;
  message?: string;
  status?: number;
  status_code?: number;
  type?: string;
  code?: string | number | null;
  // OpenAI-SDK APIError keeps the response body's `error` object here,
  // including provider-specific extras such as llama.cpp's n_prompt_tokens.
  error?: {
    type?: string;
    code?: string | number | null;
    n_prompt_tokens?: number;
    n_ctx?: number;
  };
  n_prompt_tokens?: number;
  n_ctx?: number;
  sourceError?: unknown;
}

// Structured markers a provider sets on the error itself.
//  - OpenAI / Azure:            code 'context_length_exceeded'
//  - llama.cpp server / Lemonade: type 'exceed_context_size_error'
const OVERFLOW_TYPES = new Set(['exceed_context_size_error', 'context_length_exceeded']);
const OVERFLOW_CODES = new Set(['context_length_exceeded']);

// Message fallbacks for providers that only say it in prose.
//  - llama.cpp: "request (92440 tokens) exceeds the available context size (75008 tokens)"
//  - OpenAI:    "This model's maximum context length is N tokens"
//  - Anthropic: "prompt is too long: 205726 tokens > 200000 maximum"
const OVERFLOW_MESSAGE_PATTERNS: RegExp[] = [
  /exceeds? the available context size/i,
  /maximum context length/i,
  /prompt is too long/i,
  /context (length|window|size) (exceeded|limit)/i,
  /input (length )?(and .+ )?exceeds? (the )?(model'?s? )?context/i,
];

function unwrap(err: unknown): LooseOverflowError | null {
  let cur: unknown = err;
  // PipeEventsError (and anything shaped like it) keeps the original on
  // `sourceError`; bound the walk so a cyclic chain can't spin.
  for (let i = 0; i < 4; i++) {
    if (cur && typeof cur === 'object' && 'sourceError' in cur) {
      cur = (cur as { sourceError: unknown }).sourceError;
    } else break;
  }
  return cur && typeof cur === 'object' ? (cur as LooseOverflowError) : null;
}

function toCount(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined;
}

function parseCount(s: string | undefined): number | undefined {
  if (!s) return undefined;
  return toCount(Number(s.replace(/,/g, '')));
}

export function parseProviderOverflow(err: unknown): ProviderOverflowInfo | null {
  const e = unwrap(err);
  if (!e) return null;

  // Our own pre-flight give-up is never a provider overflow.
  if (e.name === 'ContextBudgetExceededError') return null;

  const status = e.status ?? e.status_code;
  // A size rejection is a 400 (or 413). Some wrappers drop the status, so
  // only a *present, different* status disqualifies.
  if (status !== undefined && status !== 400 && status !== 413) return null;

  const message = typeof e.message === 'string' ? e.message : '';
  const type = e.type ?? e.error?.type;
  // OpenAI-SDK APIError copies the body's numeric `code` (llama.cpp sends 400)
  // onto `.code`, so only string codes are meaningful markers.
  const code = typeof e.code === 'string' ? e.code : e.error?.code;

  const structured =
    (typeof type === 'string' && OVERFLOW_TYPES.has(type)) ||
    (typeof code === 'string' && OVERFLOW_CODES.has(code));
  const prose = OVERFLOW_MESSAGE_PATTERNS.some((re) => re.test(message));
  if (!structured && !prose) return null;

  const info: ProviderOverflowInfo = {};
  const promptTokens =
    toCount(e.error?.n_prompt_tokens) ??
    toCount(e.n_prompt_tokens) ??
    parseCount(/request \(([\d,]+) tokens\)/i.exec(message)?.[1]) ??
    parseCount(/too long: ([\d,]+) tokens/i.exec(message)?.[1]);
  const contextSize =
    toCount(e.error?.n_ctx) ??
    toCount(e.n_ctx) ??
    parseCount(/context size \(([\d,]+) tokens\)/i.exec(message)?.[1]) ??
    parseCount(/> ([\d,]+) maximum/i.exec(message)?.[1]);
  if (promptTokens !== undefined) info.promptTokens = promptTokens;
  if (contextSize !== undefined) info.contextSize = contextSize;
  return info;
}

export function isProviderOverflow(err: unknown): boolean {
  return parseProviderOverflow(err) !== null;
}
