// Read-time freshness evaluation for wiki pages (episodic-memory design §6,
// §8.1). Pure evaluation plus git shell-outs; consumed by the shared page
// header formatter in wiki-page-header.ts, which is consumed by wiki_read_page
// and the reference-expansion middleware.
//
// Flag semantics, fixed by the design doc (§6 table, §10 dev-test list):
//  - Supersession flags at any age. "Superseded by" is computed from inbound
//    `supersedes` — the older page is never edited (§5), so the successor
//    lookup scans the wiki's pages for ones whose `supersedes` names this page.
//  - Subject drift: the paths in a page's Git Anchor have changed between
//    `git.commit` and HEAD. Evidence, never proof.
//  - A commit-only anchor (paths: []) annotates but never flags: commits since
//    the anchor never produce a Freshness line on their own.
//  - An unreachable repository (repo.location missing, git failing there, no
//    HEAD) reads "unverified" — a flag, per §10's dev-test list.
//  - Age (the lint module's 90-day constant) applies only to facts and
//    runbooks with neither supersession nor a git field. Episodes are never
//    flagged on age: a record of what happened does not become false (§6).
import {
  normalizeDate,
  type GitAnchor,
  type PageKind,
  type WikiFile,
} from '@tkottke90/llm-wiki';
import {
  getChangedFiles,
  getCommitsBetween,
  getHeadCommit,
} from './workspace-git.js';
import type { ExecFileFn } from './workspace-provision.js';

// The lint module's staleness window (the library's internal STALE_DAYS = 90;
// that check is not exported, so the constant is mirrored here).
const STALE_DAYS = 90;

export interface FreshnessInput {
  /** The page being read: its wiki-relative path and frontmatter. */
  page: Pick<WikiFile, 'filename' | 'frontmatter'>;
  /** Every page in the same wiki, for the inbound-supersedes scan. */
  allPages: Pick<WikiFile, 'filename' | 'frontmatter'>[];
  /** ISO YYYY-MM-DD; anchors the age window and the day arithmetic. */
  today: string;
  /** Git escape hatch for tests, same pattern as workspace-git.ts's helpers. */
  execFileFn?: ExecFileFn;
}

export type FreshnessStatus =
  | { flag: 'superseded'; successors: string[] }
  | { flag: 'drift'; changedPaths: string[] }
  | { flag: 'unverified' }
  | { flag: 'aged'; ageDays: number }
  | { flag: 'none' };

export interface Freshness {
  /** The single strongest flag, or none. */
  status: FreshnessStatus;
  /** Commit-only annotation, independent of `status` (never flags on its own). */
  commitsSince?: number;
}

// Replica of the library's kindOfPage (its internal/paths.js kindOfPage is
// not exported from the package index). Mirrored semantics: a recognized
// frontmatter type wins, otherwise the directory decides, so a hand-written
// page under episodes/ still reads as an episode. If the library ever exports
// kindOfPage publicly, this replica should be replaced by the import.
const KIND_BY_TYPE: Record<string, PageKind> = {
  entity: 'fact',
  concept: 'fact',
  comparison: 'fact',
  query: 'fact',
  summary: 'fact',
  episode: 'episode',
  runbook: 'runbook',
  index: 'fact',
  log: 'fact',
};

export function kindOfPageLocal(relPath: string, type: unknown): PageKind {
  if (typeof type === 'string' && Object.prototype.hasOwnProperty.call(KIND_BY_TYPE, type)) {
    return KIND_BY_TYPE[type] as PageKind;
  }
  if (relPath.startsWith('episodes/')) return 'episode';
  if (relPath.startsWith('runbooks/')) return 'runbook';
  return 'fact';
}

// ISO YYYY-MM-DD day difference. Inputs are normalized dates or come from
// code, so a parse failure returns 0 (no age) rather than throwing.
function daysBetween(fromIso: string, toIso: string): number {
  const from = Date.parse(`${fromIso}T00:00:00Z`);
  const to = Date.parse(`${toIso}T00:00:00Z`);
  if (Number.isNaN(from) || Number.isNaN(to)) return 0;
  return Math.floor((to - from) / 86_400_000);
}

// `supersedes` entries and page paths both use wiki-relative paths; compare
// with the .md suffix stripped on both sides so a hand-written entry without
// it still matches.
function samePath(a: string, b: string): boolean {
  return a.replace(/\.md$/, '') === b.replace(/\.md$/, '');
}

function successorsOf(
  pagePath: string,
  allPages: FreshnessInput['allPages'],
): string[] {
  const successors: string[] = [];
  for (const other of allPages) {
    if (samePath(other.filename, pagePath)) continue;
    const names = other.frontmatter.supersedes;
    if (!Array.isArray(names)) continue;
    if (names.some((n) => typeof n === 'string' && samePath(n, pagePath))) {
      successors.push(other.filename);
    }
  }
  return successors;
}

// As-of date for an episode, updated date otherwise (§8.1's date rule). Both
// go through normalizeDate: gray-matter turns an unquoted `as_of:`/`updated:`
// into a JS Date, which must be read back in UTC.
export function pageDate(page: FreshnessInput['page']): string {
  const fm = page.frontmatter;
  const kind: PageKind = kindOfPageLocal(page.filename, fm.type);
  const raw = kind === 'episode' ? fm.as_of : fm.updated;
  return normalizeDate(raw) ?? normalizeDate(fm.created) ?? '';
}

// Priority is expressed by evaluation order: supersession > drift/unverified
// > age, with supersession winning because it is the only flag that names a
// replacement the reader can follow.
export async function evaluateFreshness(input: FreshnessInput): Promise<Freshness> {
  const { page, allPages, today, execFileFn } = input;

  // 1. Supersession — flags at any age, before any other check.
  const successors = successorsOf(page.filename, allPages);
  if (successors.length > 0) {
    return { status: { flag: 'superseded', successors } };
  }

  // 2. Git Anchor — drift when anchored paths changed; commit-only anchors
  //    annotate; an unreachable repository reads "unverified".
  const git: GitAnchor | undefined = page.frontmatter.git;
  if (git) {
    const anchorPaths = git.paths ?? [];
    const location = git.repo?.location;
    if (!location) return { status: { flag: 'unverified' } };

    const head = await getHeadCommit(location, execFileFn);
    if (!head) return { status: { flag: 'unverified' } };

    if (anchorPaths.length > 0) {
      const changed = await getChangedFiles(location, git.commit, head, execFileFn);
      const changedAnchorPaths = anchorPaths.filter((p) => changed.includes(p));
      if (changedAnchorPaths.length > 0) {
        return { status: { flag: 'drift', changedPaths: changedAnchorPaths } };
      }
    }
    // Anchor checked and clean: count commits since it — annotation only.
    let commitsSince: number | undefined;
    if (git.commit === head) {
      commitsSince = 0;
    } else {
      try {
        commitsSince = (await getCommitsBetween(location, git.commit, head, execFileFn)).length;
      } catch {
        commitsSince = undefined;
      }
    }
    return { status: { flag: 'none' }, commitsSince };
  }

  // 3. Age — facts and runbooks only, and only with neither supersession
  //    nor a git field (the two branches above already returned).
  const kind: PageKind = kindOfPageLocal(page.filename, page.frontmatter.type);
  if (kind === 'episode') return { status: { flag: 'none' } };

  const dateStr = pageDate(page);
  const ageDays = daysBetween(dateStr, today);
  if (ageDays > STALE_DAYS) {
    return { status: { flag: 'aged', ageDays } };
  }
  return { status: { flag: 'none' } };
}

// Today as ISO YYYY-MM-DD (UTC) — the anchor for the age window. Callers
// pass it into FreshnessInput.today so tests can pin it.
export function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}
