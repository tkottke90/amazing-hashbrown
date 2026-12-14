import type { z } from 'zod';

// Minimal view of a Zod 4 schema's definition — enough to walk wrappers
// (optional/default/nullable/pipe) down to the object, record or leaf inside.
interface ZodDefView {
  type: string;
  innerType?: z.ZodType;
  in?: z.ZodType;
  shape?: Record<string, z.ZodType>;
}

function defOf(schema: z.ZodType): ZodDefView {
  return (schema as unknown as { _zod: { def: ZodDefView } })._zod.def;
}

function unwrap(schema: z.ZodType): ZodDefView {
  let def = defOf(schema);
  while (def.innerType || (def.type === 'pipe' && def.in)) {
    def = defOf((def.innerType ?? def.in) as z.ZodType);
  }
  return def;
}

/**
 * Every config key path a schema defines, as dotted paths ("chat.contextWindow.maxTokens").
 * Nested objects are walked; records and arrays (providers, tools, agent.roles, costs) are
 * open-ended, so they count as a single key and are not entered. Parent objects are listed
 * too, so a section heading is also held to the docs.
 */
export function collectConfigKeyPaths(schema: z.ZodType, prefix = ''): string[] {
  const def = unwrap(schema);
  if (def.type !== 'object' || !def.shape) return [];

  const paths: string[] = [];
  for (const [key, child] of Object.entries(def.shape)) {
    const full = prefix ? `${prefix}.${key}` : key;
    paths.push(full, ...collectConfigKeyPaths(child, full));
  }
  return paths;
}

/**
 * Whether the page documents `keyPath` in backticks: either the full dotted path
 * (`chat.contextWindow.maxTokens`) or a longer path beneath it, which covers a parent
 * section key such as `agent.loopGuard`. A bare last segment does not count, so a row
 * must spell out its full path.
 */
export function pageDocumentsKey(markdown: string, keyPath: string): boolean {
  return markdown.includes(`\`${keyPath}\``) || markdown.includes(`\`${keyPath}.`);
}
