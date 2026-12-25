// Lints every active Wiki Domain and turns the results into curation items,
// one per page, source file or unregistered wiki. No model calls.
import type { LintCheckId, LintFinding, WikiRegistry } from '@tkottke90/llm-wiki';
import type { CurationAction, TargetKind } from './curation-actions.js';
import type { ItemDraft } from './curation-store.js';

const always = () => true;
const never = () => false;

// Exhaustive on purpose: a new lint check does not compile until someone says
// whether it needs a decision.
export const BECOMES_FINDING: Record<LintCheckId, (finding: LintFinding) => boolean> = {
  orphans: always,
  broken_links: always,
  cross_wiki_links: always,
  tag_audit: always,
  contradictions: always,
  frontmatter: always,
  index: always,
  source_drift: always,
  registry_sync: always,
  tombstone: always,
  stale_episode: always,
  duplicate: always,
  quality: (f) => f.detail?.kind === 'contested',
  // Only a `supersedes` that names no page; the rest is information.
  superseded: (f) => f.severity === 'warn',
  // The character limit, not the line count.
  page_size: (f) => f.severity === 'warn',
  stale: never,
  log_rotation: never,
};

// Checks whose answer needs no judgement. A delete stands alone: nothing else
// is worth doing to a page that is going.
function recommend(checks: Set<LintCheckId>): CurationAction[] | null {
  if (checks.has('tombstone') || checks.has('stale_episode')) return [{ type: 'delete' }];
  const actions: CurationAction[] = [];
  if (checks.has('index')) actions.push({ type: 'add_to_index' });
  if (checks.has('source_drift')) actions.push({ type: 'accept_source' });
  if (checks.has('registry_sync')) actions.push({ type: 'register_domain' });
  return actions.length ? actions : null;
}

// Lint reports a duplicate pair on one page. Merging needs a decision on both
// (new content for one, deletion of the other), so both get an item.
function bothSides(finding: LintFinding): LintFinding[] {
  if (finding.check !== 'duplicate' || finding.detail?.kind !== 'page' || !finding.page) {
    return [finding];
  }
  const other = finding.detail.page;
  return [
    finding,
    {
      ...finding,
      page: other,
      message: `Looks like a duplicate of ${finding.page}.`,
      detail: { kind: 'page', page: finding.page },
    },
  ];
}

function targetOf(
  wikiId: string,
  finding: LintFinding,
): { wikiId: string; targetKind: TargetKind; path: string } {
  if (finding.detail?.kind === 'wiki') {
    return { wikiId: finding.detail.wikiId, targetKind: 'wiki', path: '' };
  }
  const targetKind = finding.check === 'source_drift' ? 'source' : 'page';
  return { wikiId, targetKind, path: finding.page ?? '' };
}

export async function collectDrafts(
  registry: WikiRegistry,
  isArchived: (wikiId: string) => boolean,
): Promise<{ drafts: ItemDraft[]; errors: string[] }> {
  const grouped = new Map<string, Omit<ItemDraft, 'contentHash' | 'recommendation'>>();
  const errors: string[] = [];

  for (const { id } of registry.list()) {
    if (isArchived(id)) continue;
    let checks: LintFinding[];
    try {
      checks = (await registry.lint(id)).checks;
    } catch (err) {
      errors.push(`${id}: ${(err as Error).message}`);
      continue;
    }
    for (const finding of checks.flatMap(bothSides)) {
      if (!BECOMES_FINDING[finding.check](finding)) continue;
      const target = targetOf(id, finding);
      const key = `${target.wikiId}|${target.path}`;
      const item = grouped.get(key) ?? { ...target, findings: [] };
      const { check, message, detail } = finding;
      // registry_sync comes back from every domain's lint.
      if (!item.findings.some((f) => f.check === check && f.message === message)) {
        item.findings.push({ check, message, ...(detail ? { detail } : {}) });
      }
      grouped.set(key, item);
    }
  }

  const drafts: ItemDraft[] = [];
  for (const item of grouped.values()) {
    let contentHash: string | null = null;
    if (item.path) contentHash = await (await registry.load(item.wikiId)).pageHash(item.path);
    const recommendation = recommend(new Set(item.findings.map((f) => f.check)));
    drafts.push({ ...item, contentHash, recommendation });
  }
  return { drafts, errors };
}
