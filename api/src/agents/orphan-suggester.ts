// Asks the model which of the shortlisted pages should link to an orphan. The
// suggestions do not depend on each other, so a bad one is dropped on its own.
import type { WikiRegistry } from '@tkottke90/llm-wiki';
import { z } from 'zod';
import type { PageRef } from '../services/curation-actions.js';
import { buildOrphanPrompt, ORPHAN_SCHEMA } from './orphan-prompt.js';
import { orphanShortlist } from './orphan-shortlist.js';
import type { StructuredInvoke } from './curation-analyzer.js';

const MAX_PER_ROLE = 3;
const MAX_PAGE_CHARS = 4000;

export interface Suggestion {
  /** The page that would link to the orphan. */
  from: PageRef;
  role: 'hub' | 'related';
  reason: string;
  /** The model's strongest pick of its role: what Accept recommendation takes. */
  best: boolean;
}

export interface Suggested {
  suggestions: Suggestion[];
  note: string;
}

const OutputSchema = z.object({
  reason: z.string().default(''),
  suggestions: z.array(z.unknown()).default([]),
});
const EntrySchema = z.object({
  page: z.string(),
  role: z.enum(['hub', 'related']),
  why: z.string().default(''),
  best: z.boolean().default(false),
});

export function toSuggestions(
  raw: unknown,
  self: PageRef,
  offered: Map<string, PageRef>,
): Suggested {
  const parsed = OutputSchema.safeParse(raw);
  if (!parsed.success) return { suggestions: [], note: 'The model did not suggest usable links.' };

  const suggestions: Suggestion[] = [];
  const taken = new Set<PageRef>();
  for (const value of parsed.data.suggestions) {
    const entry = EntrySchema.safeParse(value);
    if (!entry.success) continue;
    const { page, role, why, best } = entry.data;
    // Models often drop the extension. That is unambiguous, so accept it.
    const from = offered.get(page) ?? offered.get(`${page}.md`);
    const same = suggestions.filter((s) => s.role === role);
    if (!from || taken.has(from) || same.length >= MAX_PER_ROLE) continue;
    // A hub gathers pages of its own wiki.
    if (role === 'hub' && from.wikiId !== self.wikiId) continue;
    taken.add(from);
    suggestions.push({ from, role, reason: why, best: best && !same.some((s) => s.best) });
  }
  return { suggestions, note: suggestions.length ? '' : parsed.data.reason };
}

export async function suggestLinks(
  invoke: StructuredInvoke,
  registry: WikiRegistry,
  isArchived: (wikiId: string) => boolean,
  self: PageRef,
  signal: AbortSignal,
): Promise<Suggested> {
  const candidates = await orphanShortlist(registry, isArchived, self);
  if (!candidates.length) return { suggestions: [], note: 'No page looks related to this one.' };
  const page = await (await registry.load(self.wikiId)).readPage(self.path);
  const idOf = (ref: PageRef) => `${ref.wikiId}:${ref.path}`;
  const prompt = buildOrphanPrompt({
    page: {
      id: idOf(self),
      title: page.title,
      type: page.type,
      body: page.content.slice(0, MAX_PAGE_CHARS),
    },
    candidates: candidates.map(({ ref, ...rest }) => ({ id: idOf(ref), ...rest })),
  });
  return toSuggestions(
    await invoke(prompt, ORPHAN_SCHEMA, signal),
    self,
    new Map(candidates.map((c) => [idOf(c.ref), c.ref])),
  );
}
