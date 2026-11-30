import { expect } from 'chai';
import { runLint, type LintContext, type LintPage } from '../src/internal/lint/index.js';
import type { LintCheckId } from '../src/types.js';

function page(relPath: string, frontmatter: Record<string, unknown>, content: string): LintPage {
  return {
    relPath,
    frontmatter,
    body: content,
    content,
    lineCount: content.split('\n').length,
  };
}

function baseContext(pages: LintPage[], overrides: Partial<LintContext> = {}): LintContext {
  return {
    pages,
    indexContent: pages.map((p) => `- [[${p.relPath.replace(/\.md$/, '')}]]`).join('\n'),
    logEntryCount: 0,
    taxonomy: new Set(['host', 'service']),
    rawFiles: [],
    today: '2026-07-04',
    ...overrides,
  };
}

const goodFm = {
  title: 'Foo',
  created: '2026-07-01',
  updated: '2026-07-01',
  type: 'entity',
  tags: ['host'],
  sources: ['raw/x.md'],
};

function findingIds(checks: { check: LintCheckId }[]): LintCheckId[] {
  return checks.map((c) => c.check);
}

describe('lint/runLint', () => {
  it('flags broken links as errors and marks the report not ok', () => {
    const pages = [page('entities/a.md', goodFm, 'links to [[nonexistent]]')];
    const report = runLint(baseContext(pages), { only: ['broken_links'] });
    expect(report.ok).to.equal(false);
    expect(report.checks[0]?.severity).to.equal('error');
  });

  it('flags orphans (no inbound links)', () => {
    const pages = [
      page('entities/a.md', goodFm, 'standalone'),
      page('entities/b.md', goodFm, 'no links either'),
    ];
    const report = runLint(baseContext(pages), { only: ['orphans'] });
    expect(findingIds(report.checks)).to.deep.equal(['orphans', 'orphans']);
  });

  it('flags missing required frontmatter as an error', () => {
    const pages = [page('entities/a.md', { title: 'A' }, 'body')];
    const report = runLint(baseContext(pages), { only: ['frontmatter'] });
    expect(report.ok).to.equal(false);
  });

  it('flags tags outside the taxonomy', () => {
    const pages = [page('entities/a.md', { ...goodFm, tags: ['bogus'] }, 'body')];
    const report = runLint(baseContext(pages), { only: ['tag_audit'] });
    expect(report.checks).to.have.length(1);
    expect(report.checks[0]?.message).to.contain('bogus');
  });

  it('flags source drift on sha mismatch', () => {
    const ctx = baseContext([], {
      rawFiles: [{ relPath: 'raw/a.md', storedSha: 'aaa', actualSha: 'bbb' }],
    });
    const report = runLint(ctx, { only: ['source_drift'] });
    expect(report.checks).to.have.length(1);
    expect(report.ok).to.equal(true); // warn severity, not error
  });

  it('flags stale pages beyond 90 days', () => {
    const pages = [page('entities/a.md', { ...goodFm, updated: '2026-01-01' }, 'body')];
    const report = runLint(baseContext(pages), { only: ['stale'] });
    expect(report.checks[0]?.check).to.equal('stale');
  });

  it('flags index gaps', () => {
    const ctx = baseContext([page('entities/a.md', goodFm, 'body')], { indexContent: '# Empty' });
    const report = runLint(ctx, { only: ['index'] });
    expect(report.checks).to.have.length(1);
  });

  it('runs registry_sync only when registry data is present', () => {
    const noData = runLint(baseContext([]), { only: ['registry_sync'] });
    expect(noData.checks).to.have.length(0);
    const withData = runLint(
      baseContext([], { registryWikiIds: ['known'], onDiskWikiDirs: ['known', 'stray'] }),
      { only: ['registry_sync'] },
    );
    expect(withData.checks).to.have.length(1);
    expect(withData.checks[0]?.message).to.contain('stray');
  });

  it('does not flag broken_links for a syntactically valid cross-wiki reference', () => {
    const pages = [page('entities/a.md', goodFm, 'See [[other-wiki:entities/b]]')];
    const report = runLint(baseContext(pages), { only: ['broken_links'] });
    expect(report.checks).to.have.length(0);
  });

  it('skips cross_wiki_links entirely when no externalPages are provided', () => {
    const pages = [page('entities/a.md', goodFm, 'See [[other-wiki:entities/b]]')];
    const report = runLint(baseContext(pages), { only: ['cross_wiki_links'] });
    expect(report.checks).to.have.length(0);
  });

  it('flags a cross-wiki reference to an unknown wiki', () => {
    const pages = [page('entities/a.md', goodFm, 'See [[other-wiki:entities/b]]')];
    const ctx = baseContext(pages, { externalPages: new Map() });
    const report = runLint(ctx, { only: ['cross_wiki_links'] });
    expect(report.checks).to.have.length(1);
    expect(report.checks[0]?.message).to.contain('unknown wiki "other-wiki"');
  });

  it('flags a cross-wiki reference to an unknown page in a known wiki', () => {
    const pages = [page('entities/a.md', goodFm, 'See [[other-wiki:entities/b]]')];
    const ctx = baseContext(pages, {
      externalPages: new Map([['other-wiki', ['entities/c.md']]]),
    });
    const report = runLint(ctx, { only: ['cross_wiki_links'] });
    expect(report.checks).to.have.length(1);
    expect(report.checks[0]?.message).to.contain('does not exist in wiki "other-wiki"');
  });

  it('does not flag a valid cross-wiki reference', () => {
    const pages = [page('entities/a.md', goodFm, 'See [[other-wiki:entities/b]]')];
    const ctx = baseContext(pages, {
      externalPages: new Map([['other-wiki', ['entities/b.md']]]),
    });
    const report = runLint(ctx, { only: ['cross_wiki_links'] });
    expect(report.checks).to.have.length(0);
  });

  it('flags a cross-wiki contradictions entry that does not resolve', () => {
    const pages = [
      page('entities/a.md', { ...goodFm, contradictions: ['other-wiki:entities/b'] }, 'body'),
    ];
    const ctx = baseContext(pages, { externalPages: new Map([['other-wiki', []]]) });
    const report = runLint(ctx, { only: ['cross_wiki_links'] });
    expect(report.checks).to.have.length(1);
  });
});

describe('lint: episodes, runbooks and supersession', () => {
  const episodeFm = {
    ...goodFm,
    title: 'Upgrade failed',
    type: 'episode',
    as_of: '2026-01-02',
    updated: '2026-01-02',
  };
  const ids = (report: { checks: { check: LintCheckId }[] }) => findingIds(report.checks);

  describe('superseded', () => {
    it('reports the older page whatever its age [unit]', () => {
      const pages = [
        page(
          'episodes/2026-07-03-old.md',
          { ...episodeFm, updated: '2026-07-03', as_of: '2026-07-03' },
          'old',
        ),
        page(
          'episodes/2026-07-04-new.md',
          { ...episodeFm, supersedes: ['episodes/2026-07-03-old.md'] },
          'new',
        ),
      ];
      const report = runLint(baseContext(pages), { only: ['superseded'] });
      expect(report.checks).to.have.length(1);
      expect(report.checks[0]).to.include({
        check: 'superseded',
        severity: 'info',
        page: 'episodes/2026-07-03-old.md',
      });
      expect(report.checks[0]!.message).to.contain('episodes/2026-07-04-new.md');
    });

    it('accepts a supersedes path written without the .md extension [unit]', () => {
      const pages = [
        page('episodes/old.md', episodeFm, 'old'),
        page('episodes/new.md', { ...episodeFm, supersedes: ['episodes/old'] }, 'new'),
      ];
      const report = runLint(baseContext(pages), { only: ['superseded'] });
      expect(report.checks.map((c) => c.page)).to.deep.equal(['episodes/old.md']);
    });

    it('warns on the newer page when a supersedes path names no page [unit]', () => {
      const pages = [
        page('episodes/new.md', { ...episodeFm, supersedes: ['episodes/missing.md'] }, 'new'),
      ];
      const report = runLint(baseContext(pages), { only: ['superseded'] });
      expect(report.checks).to.have.length(1);
      expect(report.checks[0]).to.include({ severity: 'warn', page: 'episodes/new.md' });
      expect(report.checks[0]!.message).to.contain('episodes/missing.md');
    });

    it('ignores a cross-wiki reference and a page that supersedes itself [unit]', () => {
      const pages = [
        page(
          'episodes/a.md',
          { ...episodeFm, supersedes: ['other-wiki:episodes/x.md', 'episodes/a.md'] },
          'a',
        ),
      ];
      expect(runLint(baseContext(pages), { only: ['superseded'] }).checks).to.have.length(0);
    });

    it('reports nothing when no page supersedes another [unit]', () => {
      const pages = [page('entities/a.md', goodFm, 'a')];
      expect(runLint(baseContext(pages), { only: ['superseded'] }).checks).to.have.length(0);
    });
  });

  describe('index and orphans', () => {
    it('does not flag an episode that is missing from the index [unit]', () => {
      const pages = [page('episodes/2026-01-02-x.md', episodeFm, 'happened')];
      const report = runLint(baseContext(pages, { indexContent: '# Empty' }), { only: ['index'] });
      expect(report.checks).to.have.length(0);
    });

    it('still flags a fact or a runbook that is missing from the index [unit]', () => {
      const pages = [
        page('entities/a.md', goodFm, 'a'),
        page('runbooks/b.md', { ...goodFm, type: 'runbook' }, 'b'),
      ];
      const report = runLint(baseContext(pages, { indexContent: '# Empty' }), { only: ['index'] });
      expect(report.checks.map((c) => c.page)).to.have.members(['entities/a.md', 'runbooks/b.md']);
    });

    it('does not flag an episode with no inbound links as an orphan [unit]', () => {
      const pages = [page('episodes/2026-01-02-x.md', episodeFm, 'nothing links here')];
      expect(runLint(baseContext(pages), { only: ['orphans'] }).checks).to.have.length(0);
    });

    it('still flags a fact with no inbound links as an orphan [unit]', () => {
      const pages = [page('entities/a.md', goodFm, 'nothing links here')];
      expect(ids(runLint(baseContext(pages), { only: ['orphans'] }))).to.deep.equal(['orphans']);
    });

    it('treats a hand-written page under episodes/ with no type as an episode [unit]', () => {
      const pages = [page('episodes/by-hand.md', { title: 'By hand' }, 'x')];
      const report = runLint(baseContext(pages, { indexContent: '# Empty' }), {
        only: ['index', 'orphans'],
      });
      expect(report.checks).to.have.length(0);
    });
  });

  describe('stale', () => {
    const old = '2026-01-01';

    it('never flags an episode, however old [unit]', () => {
      const pages = [page('episodes/2026-01-01-x.md', { ...episodeFm, updated: old }, 'x')];
      expect(runLint(baseContext(pages), { only: ['stale'] }).checks).to.have.length(0);
    });

    it('flags an old fact and an old runbook that have no better evidence [unit]', () => {
      const pages = [
        page('entities/a.md', { ...goodFm, updated: old }, 'a'),
        page('runbooks/b.md', { ...goodFm, type: 'runbook', updated: old }, 'b'),
      ];
      const report = runLint(baseContext(pages), { only: ['stale'] });
      expect(report.checks.map((c) => c.page)).to.have.members(['entities/a.md', 'runbooks/b.md']);
    });

    it('skips a page with a Git Anchor, since drift decides [unit]', () => {
      const git = { repo: { location: '/w' }, commit: 'abc', paths: ['src/a.ts'] };
      const pages = [page('entities/a.md', { ...goodFm, updated: old, git }, 'a')];
      expect(runLint(baseContext(pages), { only: ['stale'] }).checks).to.have.length(0);
    });

    it('skips a superseded page, since the superseded check reports it [unit]', () => {
      const pages = [
        page('entities/a.md', { ...goodFm, updated: old }, 'a'),
        page('entities/b.md', { ...goodFm, supersedes: ['entities/a.md'] }, 'b'),
      ];
      expect(runLint(baseContext(pages), { only: ['stale'] }).checks).to.have.length(0);
    });

    it('reads an updated date a YAML parser turned into a Date [unit]', () => {
      const pages = [page('entities/a.md', { ...goodFm, updated: new Date('2026-01-01') }, 'a')];
      const report = runLint(baseContext(pages), { only: ['stale'] });
      expect(ids(report)).to.deep.equal(['stale']);
    });
  });
});
