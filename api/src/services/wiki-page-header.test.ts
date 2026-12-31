import { describe, it } from 'mocha';
import { expect } from 'chai';
import type { WikiFile } from '@tkottke90/llm-wiki';
import { formatPageHeader } from './wiki-page-header.js';
import type { Freshness } from './wiki-freshness.js';

function page(overrides: {
  filename?: string;
  title?: string;
  frontmatter?: Record<string, unknown>;
}): Pick<WikiFile, 'filename' | 'title' | 'frontmatter'> {
  return {
    filename: overrides.filename ?? 'entities/widget.md',
    title: overrides.title ?? 'Widget',
    frontmatter: {
      created: '2026-12-01',
      updated: '2026-12-15',
      type: 'entity',
      tags: ['ui', 'backend'],
      sources: [],
      ...overrides.frontmatter,
    },
  };
}

describe('services/wiki-page-header', () => {
  it('renders the §8.1 layout for a fact: Kind, Type, Updated, Tags [unit]', () => {
    const header = formatPageHeader({ page: page({}) });
    expect(header).to.equal(
      [
        '# Widget',
        '',
        'Kind: fact',
        'Type: entity',
        'Updated: 2026-12-15',
        'Tags: ui, backend',
      ].join('\n'),
    );
  });

  it('an episode shows Kind: episode, Type: episode, and As of from as_of [unit]', () => {
    const header = formatPageHeader({
      page: page({
        filename: 'episodes/2026-03-01-flaky-ci.md',
        title: 'Flaky CI',
        frontmatter: { type: 'episode', as_of: '2026-03-01', updated: '2026-03-02' },
      }),
    });
    expect(header).to.include('Kind: episode');
    expect(header).to.include('As of: 2026-03-01');
    expect(header).to.not.include('Updated:');
  });

  it('a hand-written page under episodes/ still reads as an episode (directory fallback) [unit]', () => {
    const header = formatPageHeader({
      page: page({ filename: 'episodes/2026-03-01-odd.md', frontmatter: { type: 'nonsense' } }),
    });
    expect(header).to.include('Kind: episode');
  });

  it('a runbook maps to Kind: runbook [unit]', () => {
    const header = formatPageHeader({
      page: page({ frontmatter: { type: 'runbook' } }),
    });
    expect(header).to.include('Kind: runbook');
  });

  it('a query maps to Kind: fact [unit]', () => {
    const header = formatPageHeader({
      page: page({ frontmatter: { type: 'query' } }),
    });
    expect(header).to.include('Kind: fact');
  });

  it('a legacy page with no updated and no as_of shows Updated from created [unit]', () => {
    const header = formatPageHeader({
      page: page({ frontmatter: { updated: undefined } }),
    });
    expect(header).to.include('Updated: 2026-12-01');
  });

  it('no freshness input means no Freshness and no Superseded by line [unit]', () => {
    const header = formatPageHeader({ page: page({}) });
    expect(header).to.not.include('Freshness:');
    expect(header).to.not.include('Superseded by:');
  });

  it('drift renders a Freshness line naming the changed paths [unit]', () => {
    const freshness: Freshness = {
      status: { flag: 'drift', changedPaths: ['src/a.ts', 'src/b.ts'] },
    };
    const header = formatPageHeader({ page: page({}), freshness });
    expect(header).to.include(
      'Freshness: subject drift — 2 of the anchored files changed since this page was written (src/a.ts, src/b.ts)',
    );
    expect(header).to.not.include('Superseded by:');
  });

  it('unverified renders its Freshness line [unit]', () => {
    const header = formatPageHeader({
      page: page({}),
      freshness: { status: { flag: 'unverified' } },
    });
    expect(header).to.include('Freshness: unverified —');
  });

  it('superseded renders both the Freshness line and Superseded by with the successor path [unit]', () => {
    const freshness: Freshness = {
      status: { flag: 'superseded', successors: ['entities/new.md'] },
    };
    const header = formatPageHeader({ page: page({}), freshness });
    expect(header).to.include('Freshness: superseded');
    expect(header).to.include('Superseded by: entities/new.md');
  });

  it('an aged status renders no Freshness line (age stays lint-side per §9) [unit]', () => {
    const header = formatPageHeader({
      page: page({}),
      freshness: { status: { flag: 'aged', ageDays: 353 } },
    });
    expect(header).to.not.include('Freshness:');
  });

  it('a commit-only annotation never renders a Freshness line [unit]', () => {
    const header = formatPageHeader({
      page: page({}),
      freshness: { status: { flag: 'none' }, commitsSince: 4 },
    });
    expect(header).to.not.include('Freshness:');
  });
});
