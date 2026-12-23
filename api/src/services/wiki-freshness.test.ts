import { describe, it } from 'mocha';
import { expect } from 'chai';
import type { ExecFileFn } from './workspace-provision.js';
import { evaluateFreshness, pageDate, todayIso, type FreshnessInput } from './wiki-freshness.js';
import type { WikiFile } from '@tkottke90/llm-wiki';

// Answers the three git calls the freshness check makes, shaped like the
// stub in wiki-git-anchor.test.ts.
function gitStub(opts: {
  head?: string | null;
  changedSince?: string[];
  commitsSince?: string[];
  failRevParse?: boolean;
}): ExecFileFn {
  return (async (_cmd: string, args: string[]) => {
    if (args[0] === 'rev-parse') {
      if (opts.failRevParse || opts.head === null) throw new Error('git failed');
      return { stdout: `${opts.head ?? 'head-sha'}\n`, stderr: '' };
    }
    if (args[0] === 'diff') return { stdout: (opts.changedSince ?? []).join('\n'), stderr: '' };
    if (args[0] === 'log') return { stdout: (opts.commitsSince ?? []).join('\n'), stderr: '' };
    throw new Error(`unexpected git call: ${args.join(' ')}`);
  }) as unknown as ExecFileFn;
}

const TODAY = '2026-12-20';

function page(overrides: {
  filename?: string;
  frontmatter?: Record<string, unknown>;
}): Pick<WikiFile, 'filename' | 'frontmatter'> {
  return {
    filename: overrides.filename ?? 'entities/widget.md',
    frontmatter: {
      title: 'Widget',
      created: '2026-12-01',
      updated: '2026-12-15',
      type: 'entity',
      tags: [],
      sources: [],
      ...overrides.frontmatter,
    },
  };
}

function input(
  pageOverrides: Parameters<typeof page>[0],
  extra: Partial<Omit<FreshnessInput, 'page'>> = {},
): FreshnessInput {
  return {
    page: page(pageOverrides),
    allPages: [page(pageOverrides)],
    today: TODAY,
    ...extra,
  };
}

describe('services/wiki-freshness', () => {
  describe('evaluateFreshness()', () => {
    it('supersession flags at any age, naming the successor [unit]', async () => {
      const p = page({ filename: 'entities/old.md' });
      const newer = page({
        filename: 'entities/new.md',
        frontmatter: { supersedes: ['entities/old.md'] },
      });
      const result = await evaluateFreshness({
        page: p,
        allPages: [p, newer],
        today: TODAY,
      });
      expect(result.status).to.deep.equal({ flag: 'superseded', successors: ['entities/new.md'] });
    });

    it('supersedes entries match with or without the .md suffix [unit]', async () => {
      const p = page({ filename: 'entities/old.md' });
      const newer = page({
        filename: 'entities/new.md',
        frontmatter: { supersedes: ['entities/old'] },
      });
      const result = await evaluateFreshness({ page: p, allPages: [p, newer], today: TODAY });
      expect(result.status.flag).to.equal('superseded');
    });

    it('does not flag a page as its own successor [unit]', async () => {
      const p = page({
        filename: 'entities/self.md',
        frontmatter: { supersedes: ['entities/self.md'] },
      });
      const result = await evaluateFreshness({ page: p, allPages: [p], today: TODAY });
      expect(result.status.flag).to.equal('none');
    });

    it('a path-changed Git Anchor flags drift, naming only the changed anchored paths [unit]', async () => {
      const result = await evaluateFreshness(
        input(
          {
            frontmatter: {
              git: { repo: { location: '/repo' }, commit: 'aaa', paths: ['src/a.ts', 'src/b.ts'] },
            },
          },
          { execFileFn: gitStub({ head: 'bbb', changedSince: ['src/a.ts', 'src/other.ts'] }) },
        ),
      );
      expect(result.status).to.deep.equal({ flag: 'drift', changedPaths: ['src/a.ts'] });
    });

    it('unchanged anchored paths flag nothing, with the commit count as annotation [unit]', async () => {
      const result = await evaluateFreshness(
        input(
          {
            frontmatter: {
              git: { repo: { location: '/repo' }, commit: 'aaa', paths: ['src/a.ts'] },
            },
          },
          {
            execFileFn: gitStub({
              head: 'bbb',
              changedSince: [],
              commitsSince: ['c1', 'c2', 'c3'],
            }),
          },
        ),
      );
      expect(result.status).to.deep.equal({ flag: 'none' });
      expect(result.commitsSince).to.equal(3);
    });

    it('a commit-only anchor (paths: []) annotates without flagging [unit]', async () => {
      const result = await evaluateFreshness(
        input(
          { frontmatter: { git: { repo: { location: '/repo' }, commit: 'aaa', paths: [] } } },
          {
            execFileFn: gitStub({ head: 'bbb', changedSince: ['src/a.ts'], commitsSince: ['c1'] }),
          },
        ),
      );
      expect(result.status).to.deep.equal({ flag: 'none' });
      expect(result.commitsSince).to.equal(1);
    });

    it('an unreachable repository reads unverified [unit]', async () => {
      const result = await evaluateFreshness(
        input(
          {
            frontmatter: {
              git: { repo: { location: '/repo' }, commit: 'aaa', paths: ['src/a.ts'] },
            },
          },
          { execFileFn: gitStub({ failRevParse: true }) },
        ),
      );
      expect(result.status).to.deep.equal({ flag: 'unverified' });
    });

    it('an anchor with no repo.location reads unverified [unit]', async () => {
      const result = await evaluateFreshness(
        input({ frontmatter: { git: { repo: {}, commit: 'aaa', paths: ['src/a.ts'] } } }),
      );
      expect(result.status).to.deep.equal({ flag: 'unverified' });
    });

    it('an old fact with no git field and no successor flags on age [unit]', async () => {
      const result = await evaluateFreshness(input({ frontmatter: { updated: '2026-01-01' } }));
      expect(result.status).to.deep.equal({ flag: 'aged', ageDays: 353 });
    });

    it('an episode is never flagged on age [unit]', async () => {
      const result = await evaluateFreshness(
        input({
          filename: 'episodes/2026-01-01-something.md',
          frontmatter: { type: 'episode', updated: '2026-01-01', as_of: '2026-01-01' },
        }),
      );
      expect(result.status).to.deep.equal({ flag: 'none' });
    });

    it('a fresh page flags nothing [unit]', async () => {
      const result = await evaluateFreshness(input({}));
      expect(result.status).to.deep.equal({ flag: 'none' });
    });

    it('an old runbook flags on age (kind from type, not directory) [unit]', async () => {
      const result = await evaluateFreshness(
        input({
          filename: 'entities/old-runbook.md',
          frontmatter: { type: 'runbook', updated: '2026-01-01' },
        }),
      );
      expect(result.status.flag).to.equal('aged');
    });
  });

  describe('pageDate()', () => {
    it('uses as_of for an episode and updated otherwise [unit]', () => {
      expect(
        pageDate(
          page({
            filename: 'episodes/2026-03-01-x.md',
            frontmatter: { type: 'episode', as_of: '2026-03-01', updated: '2026-03-02' },
          }),
        ),
      ).to.equal('2026-03-01');
      expect(pageDate(page({}))).to.equal('2026-12-15');
    });

    it('normalizes a gray-matter Date back to YYYY-MM-DD in UTC [unit]', () => {
      const d = new Date('2026-03-05T00:00:00Z');
      expect(pageDate(page({ frontmatter: { updated: d } }))).to.equal('2026-03-05');
    });

    it('falls back to created when updated is missing [unit]', () => {
      expect(pageDate(page({ frontmatter: { updated: undefined } }))).to.equal('2026-12-01');
    });
  });

  describe('todayIso()', () => {
    it('returns a YYYY-MM-DD string [unit]', () => {
      expect(todayIso()).to.match(/^\d{4}-\d{2}-\d{2}$/);
    });
  });
});
