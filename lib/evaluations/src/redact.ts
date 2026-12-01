// Best-effort removal of credential-like text from a value before it is
// written into an exported eval file (see GLOSSARY.md "Eval Export" and
// ADR-0080). Pattern matching will miss things — callers must present the
// result as best-effort and let the user review it.

export interface Redaction {
  kind: string;
  /** Dotted/indexed location of the redacted string within the input ('' for a bare string). */
  path: string;
}

export interface RedactionResult<T = unknown> {
  value: T;
  /** One entry per redacted location. Never contains the secret itself. */
  redactions: Redaction[];
}

// Order matters: the multi-line PEM block and the context-bearing patterns
// run before the bare-token prefixes so a token inside them is not
// double-labelled.
const TEXT_PATTERNS: {
  kind: string;
  re: RegExp;
  replace?: (m: string, ...g: string[]) => string;
}[] = [
  {
    kind: 'private-key',
    re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  },
  {
    kind: 'bearer',
    re: /\b(Bearer)\s+[A-Za-z0-9._~+/=-]{8,}/gi,
    replace: (_m, scheme) => `${scheme} [REDACTED:bearer]`,
  },
  {
    kind: 'jwt',
    re: /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{3,}\b/g,
  },
  {
    kind: 'api-key',
    re: /\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{30,})\b/g,
  },
  {
    kind: 'secret-assignment',
    re: /\b((?:password|passwd|secret|token|api[_-]?key|access[_-]?key|client[_-]?secret)\s*[=:]\s*)("[^"\n]*"|'[^'\n]*'|[^\s"',;]+)/gi,
    replace: (_m, prefix) => `${prefix}[REDACTED:secret-assignment]`,
  },
];

const SECRET_KEY =
  /(pass(word|wd)?|secret|token|api[_-]?key|access[_-]?key|authorization|credential|private[_-]?key)/i;

function redactString(text: string, path: string, out: Redaction[]): string {
  let result = text;
  for (const { kind, re, replace } of TEXT_PATTERNS) {
    re.lastIndex = 0;
    result = result.replace(re, (...args) => {
      out.push({ kind, path });
      const groups = args.slice(1, -2) as string[];
      return replace ? replace(args[0] as string, ...groups) : `[REDACTED:${kind}]`;
    });
  }
  return result;
}

function walk(value: unknown, path: string, out: Redaction[]): unknown {
  if (typeof value === 'string') return redactString(value, path, out);
  if (Array.isArray(value)) {
    return value.map((item, i) => walk(item, path ? `${path}[${i}]` : `[${i}]`, out));
  }
  if (value && typeof value === 'object') {
    const next: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      const childPath = path ? `${path}.${key}` : key;
      if (SECRET_KEY.test(key) && child !== null && child !== undefined && child !== '') {
        out.push({ kind: 'secret-field', path: childPath });
        next[key] = '[REDACTED:secret-field]';
      } else {
        next[key] = walk(child, childPath, out);
      }
    }
    return next;
  }
  return value;
}

export function redactValue<T>(input: T): RedactionResult<T> {
  const redactions: Redaction[] = [];
  const value = walk(input, '', redactions) as T;
  return { value, redactions };
}
