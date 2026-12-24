// One model call per curation item that needs judgment. The model sees only the
// page and a few candidates, and anything it names outside them is rejected.
import { z } from 'zod';
import type { WikiRegistry } from '@tkottke90/llm-wiki';
import { actionsProblem, CurationActionSchema } from '../services/curation-actions.js';
import type { CurationAction, PageRef } from '../services/curation-actions.js';
import type { CurationItem, ItemDraft } from '../services/curation-store.js';
import {
  buildCurationPrompt,
  buildSplitPrompt,
  DIRECTION_SCHEMA,
  joinDirections,
  JUDGED_CHECKS,
  RECOMMENDATION_SCHEMA,
  SPLIT_SCHEMA,
  type PromptInput,
} from './curation-prompt.js';
import { searchPages as search } from './orphan-shortlist.js';
import { suggestLinks, type Suggestion } from './orphan-suggester.js';

export type StructuredInvoke = (
  prompt: string,
  schema: Record<string, unknown>,
  signal: AbortSignal,
) => Promise<unknown>;

export interface Recommendation {
  actions: CurationAction[] | null;
  note: string;
  /** Pages that could link to an orphan; the best ones are also in `actions`. */
  suggestions?: Suggestion[];
}

const MAX_PAGE_CHARS = 8000;
const EXCERPT_CHARS = 800;
const OWN_CANDIDATES = 5;
const MAX_CANDIDATES = 8;
// Past this the outline no longer fits a small model's context.
const MAX_OUTLINE_CHARS = 40_000;

const OutputSchema = z.object({
  reason: z.string().default(''),
  actions: z
    .array(
      z.object({
        type: z.string(),
        page: z.string().nullish(),
        link: z.string().nullish(),
        tags: z.array(z.string()).nullish(),
        body: z.string().nullish(),
        keep: z.string().nullish(),
      }),
    )
    .default([]),
});

/** Whether there is anything on this item a model can usefully weigh in on. */
export function needsAnalysis(
  item: Pick<ItemDraft, 'targetKind' | 'findings' | 'recommendation'>,
): boolean {
  if (item.targetKind !== 'page') return false;
  if (item.recommendation?.some((a) => a.type === 'delete')) return false;
  return item.findings.some((f) => JUDGED_CHECKS.includes(f.check));
}

const idOf = (ref: PageRef) => `${ref.wikiId}:${ref.path}`;

interface Context {
  input: PromptInput;
  /** The whole body as lines, which a split is made of. */
  lines: string[];
  refs: Map<string, PageRef>;
}

export async function gatherContext(
  registry: WikiRegistry,
  isArchived: (wikiId: string) => boolean,
  item: CurationItem,
  direction?: string,
): Promise<Context> {
  const self = { wikiId: item.wikiId, path: item.path };
  const wiki = await registry.load(item.wikiId);
  const { content, frontmatter } = await wiki.readPage(item.path);
  const title = String(frontmatter.title ?? item.path);
  const links = item.findings.flatMap((f) => (f.detail?.kind === 'link' ? [f.detail.link] : []));
  const query = [title, direction ?? '', ...links, content.slice(0, 500)].join(' ');

  // Pages the findings themselves name come first.
  const named: PageRef[] = item.findings.flatMap((f) =>
    f.detail?.kind === 'page' ? [{ wikiId: item.wikiId, path: f.detail.page }] : [],
  );
  const contradicted = frontmatter.contradictions;
  if (Array.isArray(contradicted)) {
    for (const path of contradicted) named.push({ wikiId: item.wikiId, path: String(path) });
  }

  const found = (await search(wiki, query, OWN_CANDIDATES + 1)).map((r) => ({
    wikiId: item.wikiId,
    path: r.path,
  }));
  for (const { id } of registry.list()) {
    if (id === item.wikiId || isArchived(id)) continue;
    const [best] = await search(await registry.load(id), query, 1);
    if (best) found.push({ wikiId: id, path: best.path });
  }

  const refs = new Map<string, PageRef>();
  const candidates: PromptInput['candidates'] = [];
  for (const ref of [...named, ...found]) {
    const id = idOf(ref);
    if (candidates.length >= MAX_CANDIDATES || id === idOf(self) || refs.has(id)) continue;
    try {
      const other = await (await registry.load(ref.wikiId)).readPage(ref.path);
      refs.set(id, ref);
      candidates.push({
        id,
        title: String(other.frontmatter.title ?? ref.path),
        excerpt: other.content.slice(0, EXCERPT_CHARS),
      });
    } catch {
      // A named page that is not there is simply not offered.
    }
  }

  return {
    refs,
    // As LlmWiki.splitPage numbers them.
    lines: content.trimEnd().split('\n'),
    input: {
      ...(direction ? { direction } : {}),
      page: {
        id: idOf(self),
        title,
        type: String(frontmatter.type ?? ''),
        tags: Array.isArray(frontmatter.tags) ? frontmatter.tags.map(String) : [],
        body: content.slice(0, MAX_PAGE_CHARS),
        truncated: content.length > MAX_PAGE_CHARS,
      },
      findings: item.findings.map((f) => {
        // Lint names pages by path; the model may only use full ids.
        const other = f.detail?.kind === 'page' ? f.detail.page : null;
        return {
          check: f.check,
          message: other
            ? f.message.replace(other, idOf({ wikiId: item.wikiId, path: other }))
            : f.message,
          ...(f.detail?.kind === 'link' ? { link: f.detail.link } : {}),
          ...(f.detail?.kind === 'tag' ? { tag: f.detail.tag } : {}),
        };
      }),
      taxonomy: wiki.tags(),
      candidates,
    },
  };
}

/**
 * Turns the model's answer into actions. One bad entry rejects the whole answer:
 * the actions are accepted together, so half of them may not stand alone.
 */
export function toRecommendation(
  raw: unknown,
  item: CurationItem,
  context: Context,
  /** The user asked for this, so it need not answer a finding. */
  directed = false,
): Recommendation {
  const invalid = { actions: null, note: 'The model suggested something that is not valid here.' };
  const parsed = OutputSchema.safeParse(raw);
  if (!parsed.success) return invalid;

  const self = { wikiId: item.wikiId, path: item.path };
  const has = (...checks: string[]) =>
    directed || item.findings.some((f) => checks.includes(f.check));
  const links = directed
    ? [...context.lines.join('\n').matchAll(/\[\[([^\]|]+)/g)].map((m) => m[1]!.trim())
    : item.findings.flatMap((f) => (f.detail?.kind === 'link' ? [f.detail.link] : []));
  const unknownTags = item.findings.flatMap((f) =>
    f.detail?.kind === 'tag' ? [f.detail.tag] : [],
  );
  const { taxonomy, page } = context.input;

  // Models often drop the extension. That is unambiguous, so accept it.
  const lookup = (id?: string | null) =>
    id ? (context.refs.get(id) ?? context.refs.get(`${id}.md`)) : undefined;

  const actions: unknown[] = [];
  const metadata: Record<string, unknown> = {};
  for (const entry of parsed.data.actions) {
    const ref = lookup(entry.page);
    const link = entry.link?.replace(/^\[\[|\]\]$/g, '');
    switch (entry.type) {
      case 'add_link':
        // An orphan's links come from its own call, unless the user asked here.
        if (!directed || !ref) return invalid;
        actions.push({ type: 'add_link', from: ref, to: self });
        break;
      case 'retarget_link':
      case 'remove_link':
        if (!link || !links.includes(link)) return invalid;
        if (entry.type === 'retarget_link' && !ref) return invalid;
        actions.push({
          type: 'retarget_link',
          link,
          to: entry.type === 'remove_link' ? null : ref,
        });
        break;
      case 'delete_this_page': {
        const keep = lookup(entry.keep);
        // A directed delete may have nowhere to send the links.
        if (!entry.keep && directed) {
          actions.push({ type: 'delete' });
          break;
        }
        if (!has('duplicate') || !keep || keep.wikiId !== item.wikiId) return invalid;
        actions.push({ type: 'delete', replacement: keep });
        break;
      }
      case 'set_tags': {
        const allowed = [...taxonomy, ...page.tags.filter((t) => !unknownTags.includes(t))];
        // An empty list would strip every tag, and it is what a model sends
        // when it puts the answer somewhere else.
        if (!has('tag_audit') || !entry.tags?.length) return invalid;
        if (!entry.tags.every((t) => allowed.includes(t))) return invalid;
        metadata.tags = entry.tags;
        break;
      }
      case 'add_tag': {
        const tags = entry.tags ?? [];
        if (!tags.length || !(directed || tags.every((t) => unknownTags.includes(t)))) {
          return invalid;
        }
        for (const tag of tags) actions.push({ type: 'taxonomy', change: { op: 'add', tag } });
        break;
      }
      case 'clear_flags':
        if (!has('contradictions', 'quality')) return invalid;
        Object.assign(metadata, { contested: null, contradictions: null });
        break;
      case 'rewrite':
        if (!has('contradictions', 'quality', 'duplicate') || page.truncated) return invalid;
        if (!entry.body?.trim()) return invalid;
        actions.push({ type: 'replace_content', body: entry.body });
        break;
      default:
        return invalid;
    }
  }
  if (Object.keys(metadata).length) actions.push({ type: 'set_metadata', metadata });

  const checked = z.array(CurationActionSchema).safeParse(actions);
  if (!checked.success || actionsProblem(item, checked.data)) return invalid;
  if (checked.data.length > 1 && checked.data.some((a) => a.type === 'delete')) return invalid;
  return { actions: checked.data.length ? checked.data : null, note: parsed.data.reason };
}

const SplitOutputSchema = z.object({
  reason: z.string().default(''),
  pages: z.array(
    z.object({
      first_line: z.number().int(),
      title: z.string().default(''),
      type: z.string().default(''),
      tags: z.array(z.string()).default([]),
    }),
  ),
});

const PAGE_TYPES = SPLIT_SCHEMA.properties.pages.items.properties.type.enum;

/**
 * The model only says where pages start, so every line lands in exactly one and
 * none can be lost. The first page keeps the current title, type and tags.
 */
export function toSplit(raw: unknown, context: Context): Recommendation {
  const invalid = { actions: null, note: 'The model did not suggest a usable split.' };
  const parsed = SplitOutputSchema.safeParse(raw);
  if (!parsed.success) return invalid;

  const { page, taxonomy } = context.input;
  const total = context.lines.length;
  const starts = new Map<number, z.infer<typeof SplitOutputSchema>['pages'][number]>();
  for (const entry of parsed.data.pages) {
    if (entry.first_line > 1 && entry.first_line <= total && entry.title.trim()) {
      starts.set(entry.first_line, entry);
    }
  }
  const rest = [...starts.values()].sort((x, y) => x.first_line - y.first_line);
  if (!rest.length) return invalid;

  const allowed = [...taxonomy, ...page.tags];
  const endBefore = (index: number) => (rest[index]?.first_line ?? total + 1) - 1;
  const parts = [
    { start: 1, end: endBefore(0), title: page.title, type: page.type, tags: page.tags },
    ...rest.map((entry, i) => ({
      start: entry.first_line,
      end: endBefore(i + 1),
      title: entry.title.trim(),
      type: PAGE_TYPES.includes(entry.type) ? entry.type : 'concept',
      tags: entry.tags.filter((t) => allowed.includes(t)),
    })),
  ];
  const checked = CurationActionSchema.safeParse({ type: 'split', parts });
  return checked.success ? { actions: [checked.data], note: parsed.data.reason } : invalid;
}

async function proposeSplit(
  invoke: StructuredInvoke,
  context: Context,
  signal: AbortSignal,
): Promise<Recommendation> {
  const { page, taxonomy, direction } = context.input;
  const prompt = buildSplitPrompt({ page, lines: context.lines, taxonomy, direction });
  if (prompt.length > MAX_OUTLINE_CHARS) {
    return { actions: null, note: 'This page is too long to suggest a split for.' };
  }
  return toSplit(await invoke(prompt, SPLIT_SCHEMA, signal), context);
}

/** The findings this item's shared call answers: all but its missing links. */
async function judge(
  invoke: StructuredInvoke,
  registry: WikiRegistry,
  isArchived: (wikiId: string) => boolean,
  item: CurationItem,
  signal: AbortSignal,
): Promise<Recommendation> {
  const answered = item.findings.some(
    (f) => f.check !== 'orphans' && JUDGED_CHECKS.includes(f.check),
  );
  if (!answered) return { actions: null, note: '' };
  const context = await gatherContext(registry, isArchived, item);
  // A split replaces the text other fixes would edit, so it is proposed alone.
  return item.findings.some((f) => f.check === 'page_size')
    ? proposeSplit(invoke, context, signal)
    : toRecommendation(
        await invoke(buildCurationPrompt(context.input), RECOMMENDATION_SCHEMA, signal),
        item,
        context,
      );
}

/** A recommendation for one item, keeping the changes that needed no model. */
export async function analyseItem(
  invoke: StructuredInvoke,
  registry: WikiRegistry,
  isArchived: (wikiId: string) => boolean,
  item: CurationItem,
  signal: AbortSignal,
): Promise<Recommendation> {
  const result = await judge(invoke, registry, isArchived, item, signal);
  if (result.actions?.some((a) => a.type === 'delete')) return result;

  const self = { wikiId: item.wikiId, path: item.path };
  const links = item.findings.some((f) => f.check === 'orphans')
    ? await suggestLinks(invoke, registry, isArchived, self, signal)
    : null;
  const actions = [
    ...(item.recommendation ?? []),
    ...(result.actions ?? []),
    ...(links?.suggestions ?? [])
      .filter((s) => s.best)
      .map((s): CurationAction => ({ type: 'add_link', from: s.from, to: self })),
  ];
  return {
    actions: actions.length ? actions : null,
    note: [result.note, links?.note].filter(Boolean).join(' '),
    ...(links ? { suggestions: links.suggestions } : {}),
  };
}

/** A new proposal for what the user asked. Nothing here carries it out. */
export async function directItem(
  invoke: StructuredInvoke,
  registry: WikiRegistry,
  isArchived: (wikiId: string) => boolean,
  item: CurationItem,
  /** `body` is the user's own unsaved edit of the page, when there is one. */
  request: { texts: string[]; body?: string },
  signal: AbortSignal,
): Promise<Recommendation> {
  const saved = await gatherContext(registry, isArchived, item, joinDirections(request.texts));
  const { body } = request;
  const context =
    body === undefined
      ? saved
      : {
          ...saved,
          input: {
            ...saved.input,
            page: {
              ...saved.input.page,
              body: body.slice(0, MAX_PAGE_CHARS),
              truncated: body.length > MAX_PAGE_CHARS,
            },
          },
        };
  const raw = await invoke(buildCurationPrompt(context.input), DIRECTION_SCHEMA, signal);
  const parsed = OutputSchema.safeParse(raw);
  if (parsed.success && parsed.data.actions.some((a) => a.type === 'split')) {
    // Split line numbers have to match the file, so this reads the saved page.
    return proposeSplit(invoke, saved, signal);
  }
  return toRecommendation(raw, item, context, true);
}

/**
 * A duplicate pair is two items but one question. Given the answer for one side,
 * what follows for the other, or null when it still needs its own answer.
 */
export function partnerOf(
  item: CurationItem,
  result: Recommendation,
  items: CurationItem[],
): { item: CurationItem; result: Recommendation } | null {
  const pair = item.findings.find((f) => f.check === 'duplicate')?.detail;
  if (pair?.kind !== 'page') return null;
  const partner = items.find((i) => i.wikiId === item.wikiId && i.path === pair.page);
  if (!partner || partner.analysedAt) return null;

  // Merged: the other page goes, whatever else was wrong with it.
  if (result.actions?.some((a) => a.type === 'replace_content')) {
    const replacement = { wikiId: item.wikiId, path: item.path };
    return {
      item: partner,
      result: {
        actions: [{ type: 'delete', replacement }],
        note: `Merged into ${item.path}.`,
      },
    };
  }
  // This one goes. The other is done unless something else is wrong with it.
  if (
    result.actions?.some((a) => a.type === 'delete') &&
    partner.findings.every((f) => f.check === 'duplicate')
  ) {
    return {
      item: partner,
      result: { actions: null, note: `${item.path} looks like the redundant copy.` },
    };
  }
  return null;
}

/** Drop a duplicate question already answered by deleting the other page. */
export function withoutSettled(item: CurationItem, items: CurationItem[]): CurationItem {
  const findings = item.findings.filter((f) => {
    if (f.check !== 'duplicate' || f.detail?.kind !== 'page') return true;
    const path = f.detail.page;
    const other = items.find((i) => i.wikiId === item.wikiId && i.path === path);
    return !other?.recommendation?.some((a) => a.type === 'delete');
  });
  return { ...item, findings };
}
