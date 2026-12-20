// The one shared page-header formatter (episodic-memory design §8.1).
// wiki_read_page and the reference-expansion middleware each built their own
// header one-liner; both now call this. The kind and freshness of a page
// travel in tool output, which is deterministic and travels with the page.
//
// Layout (§8.1):
//   # <title>
//
//   Kind: <fact | episode | runbook>
//   Type: <page type>
//   As of: <date>          (episodes)   |   Updated: <date>   (everything else)
//   Tags: <tags>
//   Freshness: <text>      (only when flagged for drift, unverified, or superseded)
//   Superseded by: <path>  (only when it applies)
//
// The date line is always present, including for legacy pages, which at least
// show `Updated:` (falling back to `created` when `updated` is missing).
// Pages with no Git Anchor and no successor show no freshness line — and by
// the same rule an age flag renders nothing here: § 9 assigns "age for facts
// and runbooks" to the lint changes, so age surfaces through wiki_lint, not
// the read side. The commits-since annotation never renders on its own (it
// never flags, § 6); it is observable on the Freshness object for tests and
// the lint module.
import type { WikiFile } from '@tkottke90/llm-wiki';
import { kindOfPageLocal, pageDate, type Freshness } from './wiki-freshness.js';

export interface PageHeaderInput {
  page: Pick<WikiFile, 'filename' | 'title' | 'frontmatter'>;
  /** Undefined means "not evaluated" — treated the same as no flag. */
  freshness?: Freshness;
}

// The Freshness line's text per flag. Deterministic — it is read by models,
// so the same page state always produces the same words.
function freshnessText(status: Freshness['status']): string | undefined {
  switch (status.flag) {
    case 'superseded':
      return 'superseded';
    case 'drift': {
      const n = status.changedPaths.length;
      const paths = status.changedPaths.join(', ');
      return `subject drift — ${n} of the anchored file${n === 1 ? '' : 's'} changed since this page was written (${paths})`;
    }
    case 'unverified':
      return 'unverified — the repository this page was written against could not be reached, so its claims were not checked against the current code';
    default:
      // 'aged' and 'none' render no line (see module comment).
      return undefined;
  }
}

export function formatPageHeader(input: PageHeaderInput): string {
  const { page, freshness } = input;
  const kind = kindOfPageLocal(page.filename, page.frontmatter.type);
  const date = pageDate(page);

  const lines: string[] = [
    `# ${page.title}`,
    '',
    `Kind: ${kind}`,
    `Type: ${page.frontmatter.type}`,
    `${kind === 'episode' ? 'As of' : 'Updated'}: ${date}`,
    `Tags: ${page.frontmatter.tags.join(', ')}`,
  ];

  const text = freshness ? freshnessText(freshness.status) : undefined;
  if (text) lines.push(`Freshness: ${text}`);
  const successors =
    freshness?.status.flag === 'superseded' ? freshness.status.successors : [];
  if (successors.length > 0) {
    lines.push(`Superseded by: ${successors.join(', ')}`);
  }

  return lines.join('\n');
}
