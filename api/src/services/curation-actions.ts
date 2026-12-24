// The changes a curation decision can ask for. One member per action, each
// with its own shape: see "Decisions and actions" in
// docs/superpowers/specs/2026-12-23-wiki-curation-design.md.
import { z } from 'zod';
import { WIKI_SUBDIRS } from '@tkottke90/llm-wiki';

const PAGE_PATH = new RegExp(`^(${WIKI_SUBDIRS.join('|')})/[^/_.][^/]*\\.md$`);

export const PageRefSchema = z.strictObject({
  wikiId: z.string().min(1),
  path: z.string().regex(PAGE_PATH, 'Not a wiki page path'),
});

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const tag = z
  .string()
  .trim()
  .min(1)
  .regex(/^[^,:\n]+$/, 'A tag cannot contain , : or a newline');

// A null removes an optional field.
export const MetadataSchema = z
  .strictObject({
    title: z.string().trim().min(1),
    type: z.enum(['entity', 'concept', 'comparison', 'query', 'summary', 'episode', 'runbook']),
    tags: z.array(tag),
    sources: z.array(z.string()),
    created: isoDate,
    updated: isoDate,
    as_of: isoDate.nullable(),
    confidence: z.enum(['high', 'medium', 'low']).nullable(),
    contested: z.boolean().nullable(),
    contradictions: z.array(z.string()).nullable(),
    supersedes: z.array(z.string()).nullable(),
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Name at least one field');

const lineRange = { start: z.number().int().min(1), end: z.number().int().min(1) };

// Line numbers count from 1 over the page body. `text` is only ever the user's.
export const SplitPartSchema = z.union([
  z.strictObject({ ...lineRange, drop: z.literal(true) }),
  z.strictObject({
    ...lineRange,
    drop: z.literal(false).optional(),
    title: z.string().trim().min(1),
    type: z.enum(['entity', 'concept', 'comparison', 'query', 'summary', 'episode', 'runbook']),
    tags: z.array(tag),
    text: z.string().optional(),
  }),
]);

const TaxonomyChangeSchema = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('add'), tag }),
  z.strictObject({ op: z.literal('rename'), from: tag, to: tag }),
  z.strictObject({ op: z.literal('remove'), tag }),
]);

export const CurationActionSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('add_link'), from: PageRefSchema, to: PageRefSchema }),
  // `to: null` removes the link and keeps its text.
  z.strictObject({
    type: z.literal('retarget_link'),
    link: z.string().min(1),
    to: PageRefSchema.nullable(),
  }),
  z.strictObject({ type: z.literal('split'), parts: z.array(SplitPartSchema).min(2) }),
  z.strictObject({ type: z.literal('delete'), replacement: PageRefSchema.optional() }),
  z.strictObject({ type: z.literal('set_metadata'), metadata: MetadataSchema }),
  z.strictObject({ type: z.literal('taxonomy'), change: TaxonomyChangeSchema }),
  z.strictObject({ type: z.literal('replace_content'), body: z.string() }),
  z.strictObject({ type: z.literal('add_to_index') }),
  z.strictObject({ type: z.literal('accept_source') }),
  z.strictObject({ type: z.literal('register_domain') }),
  // To another wiki, at the same path. Chosen by the user, never by the model.
  z.strictObject({
    type: z.literal('move'),
    to: z.string().min(1),
    dropTags: z.array(z.string()).max(100),
  }),
]);

/** What the user asked in words. The model drafts it; only the user accepts it. */
const InstructionsSchema = z.strictObject({
  texts: z.array(z.string().trim().min(1).max(2000)).min(1).max(20),
  draft: z
    .strictObject({ actions: z.array(CurationActionSchema).min(1), note: z.string() })
    .optional(),
  /** Why the last attempt produced no draft. */
  error: z.string().optional(),
});

export const DecisionSchema = z.discriminatedUnion('kind', [
  z
    .strictObject({
      kind: z.literal('accept'),
      actions: z.array(CurationActionSchema),
      instructions: InstructionsSchema.optional(),
      /** Keys of the findings the user chose to leave for now. */
      deferred: z.array(z.string().min(1).max(2000)).max(50).optional(),
    })
    .refine((d) => d.actions.length > 0 || d.instructions || d.deferred?.length, {
      message: 'Choose an action or give an instruction.',
    })
    .refine(
      (d) => {
        if (d.instructions?.draft?.actions.some((a) => a.type === 'move')) return false;
        if (!d.actions.some((a) => a.type === 'move')) return true;
        return d.actions.length === 1 && !d.instructions && !d.deferred?.length;
      },
      { message: 'A move cannot be combined with anything else.' },
    ),
  z.strictObject({ kind: z.literal('keep') }),
]);

export type CurationAction = z.infer<typeof CurationActionSchema>;
export type Decision = z.infer<typeof DecisionSchema>;
export type Instructions = z.infer<typeof InstructionsSchema>;
export type PageRef = z.infer<typeof PageRefSchema>;
/** What an item is about: a page, a raw source file, or an unregistered wiki. */
export type TargetKind = 'page' | 'source' | 'wiki';

const TARGET_OF: Record<CurationAction['type'], TargetKind> = {
  add_link: 'page',
  retarget_link: 'page',
  delete: 'page',
  split: 'page',
  set_metadata: 'page',
  taxonomy: 'page',
  replace_content: 'page',
  add_to_index: 'page',
  accept_source: 'source',
  register_domain: 'wiki',
  move: 'page',
};

/** Why these actions cannot be decided on this item, or null when they can. */
export function actionsProblem(
  item: { wikiId: string; path: string; targetKind: TargetKind },
  actions: CurationAction[],
): string | null {
  for (const action of actions) {
    if (TARGET_OF[action.type] !== item.targetKind) {
      return `"${action.type}" does not apply to a ${item.targetKind}.`;
    }
    if (action.type === 'add_link') {
      const isItem = (ref: PageRef) => ref.wikiId === item.wikiId && ref.path === item.path;
      if (!isItem(action.from) && !isItem(action.to)) {
        return 'A new link must start or end at the page being decided.';
      }
    }
  }
  return null;
}
