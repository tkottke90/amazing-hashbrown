// How the choices on one item add up to a decision. Pure.
import type { CurationAction, Decision, PageRef } from '@/services/curation-api';

const refKey = (ref: PageRef) => `${ref.wikiId}:${ref.path}`;

/** Two actions with one key cannot both stand: the newer replaces the older. */
export function actionKey(action: CurationAction): string {
  switch (action.type) {
    case 'add_link':
      return `add_link:${refKey(action.from)}>${refKey(action.to)}`;
    case 'retarget_link':
      return `retarget_link:${action.link}`;
    case 'taxonomy': {
      const { change } = action;
      return `taxonomy:${change.op === 'rename' ? change.from : change.tag}`;
    }
    default:
      return action.type;
  }
}

export function currentActions(decision: Decision | null): CurationAction[] {
  return decision?.kind === 'accept' ? decision.actions : [];
}

/** Add a choice. A delete stands alone, and metadata changes merge. */
export function withAction(actions: CurationAction[], next: CurationAction): CurationAction[] {
  if (next.type === 'delete') return [next];
  let rest = actions.filter((a) => a.type !== 'delete');
  // A split is decided on line numbers, which these two would change.
  const clashes = ['replace_content', 'retarget_link'];
  if (next.type === 'split') rest = rest.filter((a) => !clashes.includes(a.type));
  if (clashes.includes(next.type)) rest = rest.filter((a) => a.type !== 'split');
  if (next.type === 'set_metadata') {
    const old = rest.find((a) => a.type === 'set_metadata');
    const metadata = { ...(old?.type === 'set_metadata' ? old.metadata : {}), ...next.metadata };
    return [...rest.filter((a) => a.type !== 'set_metadata'), { type: 'set_metadata', metadata }];
  }
  return [...rest.filter((a) => actionKey(a) !== actionKey(next)), next];
}

export function toDecision(actions: CurationAction[]): Decision | null {
  return actions.length ? { kind: 'accept', actions } : null;
}

/** The page's tags as they would be after the chosen metadata change. */
export function draftTags(
  frontmatter: Record<string, unknown>,
  actions: CurationAction[],
): string[] {
  const chosen = actions.find((a) => a.type === 'set_metadata');
  const tags = (chosen?.type === 'set_metadata' && chosen.metadata.tags) || frontmatter.tags;
  return Array.isArray(tags) ? tags.map(String) : [];
}

export function describeAction(action: CurationAction): string {
  switch (action.type) {
    case 'add_link':
      return `Add a link from ${refKey(action.from)} to ${refKey(action.to)}`;
    case 'retarget_link':
      return action.to
        ? `Point [[${action.link}]] at ${refKey(action.to)}`
        : `Remove the link [[${action.link}]]`;
    case 'delete':
      return action.replacement
        ? `Delete this page and move its links to ${refKey(action.replacement)}`
        : 'Delete this page';
    case 'set_metadata':
      return `Set ${Object.entries(action.metadata)
        .map(([field, value]) =>
          value === null ? `no ${field}` : `${field}: ${[value].flat().join(', ') || 'none'}`,
        )
        .join('; ')}`;
    case 'taxonomy': {
      const { change } = action;
      if (change.op === 'add') return `Add “${change.tag}” to the taxonomy`;
      if (change.op === 'remove') return `Remove “${change.tag}” from the taxonomy`;
      return `Rename “${change.from}” to “${change.to}” in the taxonomy`;
    }
    case 'split':
      return `Split into ${action.parts.filter((part) => !part.drop).length} pages`;
    case 'replace_content':
      return 'Replace the page text';
    case 'add_to_index':
      return 'Add to the index';
    case 'accept_source':
      return 'Accept the current file';
    case 'register_domain':
      return 'Register this wiki';
  }
}

const CHECK_LABEL: Record<string, string> = {
  orphans: 'Orphan',
  broken_links: 'Broken link',
  cross_wiki_links: 'Broken link',
  tag_audit: 'Unknown tag',
  contradictions: 'Contradiction',
  quality: 'Contradiction',
  frontmatter: 'Metadata',
  superseded: 'Metadata',
  page_size: 'Oversized',
  index: 'Not in index',
  source_drift: 'Source changed',
  registry_sync: 'Unregistered wiki',
  tombstone: 'Tombstone',
  stale_episode: 'Stale episode',
  duplicate: 'Duplicate',
};

export const checkLabel = (check: string) => CHECK_LABEL[check] ?? check;

/** "Contradiction +1" */
export function itemKind(findings: { check: string }[]): string {
  const labels = [...new Set(findings.map((f) => checkLabel(f.check)))];
  if (!labels.length) return 'Added by you';
  return labels.length > 1 ? `${labels[0]} +${labels.length - 1}` : (labels[0] ?? '');
}
