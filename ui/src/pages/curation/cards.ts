// Which of an item's cards are settled, and how to change one without touching
// the others. Pure: a card holds no state of its own.
import type { CurationAction, CurationItem, Decision, Finding } from '@/services/curation-api';
import {
  build,
  checkLabel,
  currentActions,
  currentDeferred,
  currentInstructions,
  describeAction,
  withAction,
} from './draft';

type Metadata = Record<string, unknown>;

export interface CardRef {
  key: string;
  /** Absent on the proposed text card and on a split nothing asked for. */
  finding?: Finding;
}

export const TEXT_KEY = 'proposed_text';
export const SPLIT_KEY = 'split';
export const DEFERRED_HEADLINE = 'Leave as is for now';

export const findingKey = (finding: Finding) => `${finding.check}:${finding.message}`;

export function deferredLabel(key: string): string {
  if (key === TEXT_KEY) return 'Proposed text';
  if (key === SPLIT_KEY) return 'Split this page';
  const [check, ...message] = key.split(':');
  return `${checkLabel(check!)}: ${message.join(':')}`;
}

export function cardsFor(item: CurationItem): CardRef[] {
  const cards: CardRef[] = item.findings.map((finding) => ({ key: findingKey(finding), finding }));
  if (item.targetKind !== 'page') return cards;
  const all = [...currentActions(item.decision), ...(item.recommendation ?? [])];
  const deferred = currentDeferred(item.decision);
  const has = (type: CurationAction['type'], key: string) =>
    all.some((a) => a.type === type) || deferred.includes(key);
  if (!item.findings.some((f) => f.check === 'page_size') && has('split', SPLIT_KEY)) {
    cards.push({ key: SPLIT_KEY });
  }
  if (has('replace_content', TEXT_KEY)) cards.push({ key: TEXT_KEY });
  return cards;
}

// Metadata fields that belong to a particular finding.
const FLAGS = ['contested', 'contradictions'];
const OWNED = ['tags', ...FLAGS, 'supersedes'];

/** The metadata fields a card with this check speaks for. */
function fieldsOf(check: string, metadata: Metadata): string[] {
  if (check === 'tag_audit') return ['tags'];
  if (check === 'contradictions' || check === 'quality') return FLAGS;
  if (check === 'superseded') return ['supersedes'];
  return Object.keys(metadata).filter((field) => !OWNED.includes(field));
}

const listed = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : []);

function metadataSettles(finding: Finding, metadata: Metadata): boolean {
  const { tag = '', link = '' } = finding.detail ?? {};
  const fields = metadata;
  switch (finding.check) {
    case 'tag_audit':
      return 'tags' in fields && !listed(fields.tags).includes(tag);
    case 'contradictions':
    case 'quality':
      return FLAGS.some((field) => fields[field] === null);
    case 'superseded':
      return 'supersedes' in fields && !listed(fields.supersedes).includes(link);
    default:
      return fieldsOf(finding.check, metadata).length > 0;
  }
}

/** The chosen actions that deal with a card. */
export function dealtWith(
  item: CurationItem,
  card: CardRef,
  actions: CurationAction[],
): CurationAction[] {
  // A page that is leaving has nothing else to decide.
  const leaving = actions.filter((a) => a.type === 'delete' || a.type === 'move');
  if (leaving.length) return leaving;
  const of = (type: CurationAction['type']) => actions.filter((a) => a.type === type);
  if (card.key === TEXT_KEY) return of('replace_content');
  const { finding } = card;
  if (!finding) return of('split');
  const { tag, link } = finding.detail ?? {};
  switch (finding.check) {
    case 'orphans':
      return actions.filter(
        (a) => a.type === 'add_link' && a.to.wikiId === item.wikiId && a.to.path === item.path,
      );
    case 'broken_links':
    case 'cross_wiki_links':
      return actions.filter((a) => a.type === 'retarget_link' && a.link === link);
    case 'page_size':
      return of('split');
    case 'index':
      return of('add_to_index');
    case 'source_drift':
      return of('accept_source');
    case 'registry_sync':
      return of('register_domain');
    case 'duplicate':
    case 'tombstone':
    case 'stale_episode':
      return [];
    default:
      return actions.filter(
        (a) =>
          (a.type === 'set_metadata' && metadataSettles(finding, a.metadata)) ||
          (finding.check === 'tag_audit' &&
            a.type === 'taxonomy' &&
            a.change.op === 'add' &&
            a.change.tag === tag),
      );
  }
}

export type CardState = { state: 'undecided' } | { state: 'accept' | 'defer'; headline: string };

export function cardState(item: CurationItem, card: CardRef): CardState {
  const { decision } = item;
  if (decision?.kind === 'keep') return { state: 'defer', headline: DEFERRED_HEADLINE };
  const hits = dealtWith(item, card, currentActions(decision));
  if (hits.length) {
    if (card.finding?.check === 'orphans' && hits.every((a) => a.type === 'add_link')) {
      return { state: 'accept', headline: `Add ${hits.length} link${hits.length > 1 ? 's' : ''}` };
    }
    const headline = hits.map((action) => {
      if (action.type !== 'set_metadata' || !card.finding) return describeAction(action);
      // Metadata changes are merged into one action: show only this card's part.
      const own = fieldsOf(card.finding.check, action.metadata);
      const metadata = Object.fromEntries(
        Object.entries(action.metadata).filter(([field]) => own.includes(field)),
      );
      return describeAction({ type: 'set_metadata', metadata });
    });
    return { state: 'accept', headline: headline.join(', ') };
  }
  return currentDeferred(decision).includes(card.key)
    ? { state: 'defer', headline: DEFERRED_HEADLINE }
    : { state: 'undecided' };
}

/** A metadata change with one card's part taken back out. */
function withoutFields(
  item: CurationItem,
  card: CardRef,
  actions: CurationAction[],
  metadata: Metadata,
): Metadata {
  const next = { ...metadata };
  const finding = card.finding!;
  const { check } = finding;
  // Tags and superseded entries share one list, so put back only this card's.
  const value = finding.detail?.[check === 'tag_audit' ? 'tag' : 'link'] ?? '';
  const othersUseIt = item.findings.some(
    (other) =>
      other !== finding &&
      other.check === check &&
      dealtWith(item, { key: findingKey(other), finding: other }, actions).length > 0,
  );
  if ((check === 'tag_audit' || check === 'superseded') && othersUseIt) {
    const field = check === 'tag_audit' ? 'tags' : 'supersedes';
    next[field] = [...new Set([...listed(next[field]), value])];
  } else {
    for (const field of fieldsOf(check, metadata)) delete next[field];
  }
  return next;
}

/** The decision with one card undecided again. */
export function clearCard(item: CurationItem, card: CardRef): Decision | null {
  const { decision } = item;
  // A kept page has deferred everything, so the other cards stay that way.
  const deferred = (
    decision?.kind === 'keep' ? cardsFor(item).map((c) => c.key) : currentDeferred(decision)
  ).filter((key) => key !== card.key);
  const actions = currentActions(decision);
  const hits = dealtWith(item, card, actions);
  const rest = actions.flatMap((action): CurationAction[] => {
    if (!hits.includes(action)) return [action];
    if (action.type !== 'set_metadata' || !card.finding) return [];
    const metadata = withoutFields(item, card, actions, action.metadata);
    return Object.keys(metadata).length ? [{ type: 'set_metadata', metadata }] : [];
  });
  return build(rest, currentInstructions(decision), deferred);
}

export function deferCard(item: CurationItem, card: CardRef): Decision {
  const cleared = clearCard(item, card);
  return build(currentActions(cleared), currentInstructions(cleared), [
    ...currentDeferred(cleared),
    card.key,
  ])!;
}

/** Drop the deferrals that the chosen actions now deal with. */
export function prune(item: CurationItem, next: Decision | null): Decision | null {
  if (next?.kind !== 'accept' || !next.deferred) return next;
  const cards = cardsFor(item);
  const deferred = next.deferred.filter((key) => {
    const card = cards.find((c) => c.key === key);
    return !card || !dealtWith(item, card, next.actions).length;
  });
  return build(next.actions, next.instructions, deferred);
}

/** Add a choice to the decision. */
export function choose(item: CurationItem, action: CurationAction): Decision | null {
  const { decision } = item;
  const deferred =
    decision?.kind === 'keep' ? cardsFor(item).map((c) => c.key) : currentDeferred(decision);
  const actions = withAction(currentActions(decision), action);
  return prune(item, build(actions, currentInstructions(decision), deferred));
}

const stable = (value: unknown) =>
  JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
      : v,
  );

/** Whether a button's action is what is chosen now. */
export function isChosen(current: CurationAction[], action: CurationAction): boolean {
  if (action.type !== 'set_metadata') return current.some((a) => stable(a) === stable(action));
  const now = current.find((a) => a.type === 'set_metadata');
  if (now?.type !== 'set_metadata') return false;
  return Object.entries(action.metadata).every(
    ([field, value]) => stable(now.metadata[field]) === stable(value),
  );
}

/** Several choices at once, as one change to the decision. */
export function chooseAll(item: CurationItem, actions: CurationAction[]): Decision | null {
  return actions.reduce((decision, action) => choose({ ...item, decision }, action), item.decision);
}
