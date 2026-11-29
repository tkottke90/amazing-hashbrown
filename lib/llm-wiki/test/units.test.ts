import { expect } from 'chai';
import {
  extractWikilinks,
  normalizeLink,
  resolveLinkTarget,
  outboundLinkCount,
} from '../src/internal/wikilinks.js';
import { extractBody, sha256Body } from '../src/internal/sha.js';
import {
  slugify,
  pagePathFor,
  suggestRawPath,
  kindOf,
  typesOfKind,
  isoToday,
  WIKI_SUBDIRS,
} from '../src/internal/paths.js';
import { normalizeDate } from '../src/internal/dates.js';
import type { PageType } from '../src/types.js';
import {
  upsertIndexEntry,
  upsertEpisodePointer,
  setIndexMeta,
  formatLogEntry,
  countLogEntries,
  parseRecentLog,
} from '../src/internal/nav.js';

describe('wikilinks', () => {
  it('extracts and normalizes links', () => {
    expect(extractWikilinks('see [[foo]] and [[bar|Bar]]')).to.deep.equal(['foo', 'bar|Bar']);
    expect(normalizeLink('bar|Bar')).to.equal('bar');
    expect(normalizeLink('baz.md')).to.equal('baz');
  });

  it('resolves by stem then basename', () => {
    const pages = ['entities/foo.md', 'concepts/bar.md'];
    expect(resolveLinkTarget('entities/foo', pages)).to.equal('entities/foo.md');
    expect(resolveLinkTarget('bar', pages)).to.equal('concepts/bar.md');
    expect(resolveLinkTarget('missing', pages)).to.equal(null);
  });

  it('counts distinct resolvable outbound links, excluding self', () => {
    const pages = ['entities/a.md', 'entities/b.md', 'entities/c.md'];
    const body = 'links to [[b]] and [[c]] and [[a]] and [[nope]]';
    expect(outboundLinkCount(body, pages, 'entities/a.md')).to.equal(2);
  });
});

describe('sha', () => {
  it('hashes body only, ignoring frontmatter changes', () => {
    const a = '---\ntitle: A\n---\nsame body';
    const b = '---\ntitle: B\nupdated: 2026-01-02\n---\nsame body';
    expect(sha256Body(a)).to.equal(sha256Body(b));
  });

  it('extractBody drops the frontmatter block', () => {
    expect(extractBody('---\nx: 1\n---\nhello').trim()).to.equal('hello');
    expect(extractBody('no fm')).to.equal('no fm');
  });
});

describe('paths', () => {
  it('slugifies titles', () => {
    expect(slugify('Hello, World! 123')).to.equal('hello-world-123');
  });

  it('derives page paths by type', () => {
    expect(pagePathFor('entity', 'My Host')).to.equal('entities/my-host.md');
    expect(pagePathFor('concept', 'Some Idea')).to.equal('concepts/some-idea.md');
    expect(pagePathFor('comparison', 'A vs B')).to.equal('comparisons/a-vs-b.md');
  });

  it('suggests raw paths for files and urls', () => {
    expect(suggestRawPath({ filename: '/tmp/My Note.md', today: '2026-07-04' })).to.equal(
      'raw/articles/my-note.md',
    );
    expect(suggestRawPath({ url: 'https://example.com/a', today: '2026-07-04' })).to.equal(
      'raw/articles/example-com-a-2026-07-04.md',
    );
  });
});

describe('nav/index', () => {
  const base =
    '# Wiki Index\n\n> Last updated: 2026-01-01 | Total pages: 0\n\n## Entities\n\n## Concepts\n';

  it('inserts an entry under the right section', () => {
    const out = upsertIndexEntry(base, {
      type: 'entity',
      stem: 'entities/foo',
      title: 'Foo',
      summary: 'a foo',
    });
    expect(out).to.include('## Entities\n- [[entities/foo|Foo]] — a foo');
  });

  it('does not duplicate an existing entry', () => {
    const once = upsertIndexEntry(base, {
      type: 'entity',
      stem: 'entities/foo',
      title: 'Foo',
      summary: 'a foo',
    });
    const twice = upsertIndexEntry(once, {
      type: 'entity',
      stem: 'entities/foo',
      title: 'Foo',
      summary: 'a foo',
    });
    expect(twice).to.equal(once);
  });

  it('updates the meta line', () => {
    const out = setIndexMeta(base, { today: '2026-07-04', totalPages: 5 });
    expect(out).to.include('> Last updated: 2026-07-04 | Total pages: 5');
  });
});

describe('nav/log', () => {
  it('formats entries with and without files', () => {
    expect(formatLogEntry({ today: '2026-07-04', action: 'query', subject: 'x' })).to.equal(
      '## [2026-07-04] query | x\n',
    );
    const withFiles = formatLogEntry({
      today: '2026-07-04',
      action: 'ingest',
      subject: 'Src',
      files: ['entities/a.md'],
    });
    expect(withFiles).to.include('- entities/a.md');
  });

  it('counts and parses recent entries', () => {
    const log = [
      '# Wiki Log',
      '## [2026-01-01] create | init',
      '## [2026-01-02] ingest | Article A',
      '## [2026-01-03] query | question',
    ].join('\n');
    expect(countLogEntries(log)).to.equal(3);
    const recent = parseRecentLog(log, 2);
    expect(recent).to.have.length(2);
    expect(recent[0]?.action).to.equal('ingest');
    expect(recent[1]?.subject).to.equal('question');
  });
});

const ALL_PAGE_TYPES: PageType[] = [
  'entity',
  'concept',
  'comparison',
  'query',
  'summary',
  'episode',
  'runbook',
  'index',
  'log',
];

describe('paths: episodes and runbooks', () => {
  it('prefixes an episode filename with its as-of date [unit]', () => {
    expect(pagePathFor('episode', 'Sensor upgrade failed', '2026-11-28')).to.equal(
      'episodes/2026-11-28-sensor-upgrade-failed.md',
    );
  });

  it('leaves fact and runbook filenames without a date prefix [unit]', () => {
    expect(pagePathFor('entity', 'My Host', '2026-11-28')).to.equal('entities/my-host.md');
    expect(pagePathFor('runbook', 'Flash the board', '2026-11-28')).to.equal(
      'runbooks/flash-the-board.md',
    );
  });

  it("defaults an episode's date to today when no as-of is given [unit]", () => {
    const before = isoToday();
    const out = pagePathFor('episode', 'Something happened');
    const after = isoToday();
    expect([
      `episodes/${before}-something-happened.md`,
      `episodes/${after}-something-happened.md`,
    ]).to.include(out);
  });

  it('falls back to today when the as-of is not a valid date [unit]', () => {
    const out = pagePathFor('episode', 'Bad date', 'last tuesday');
    expect(out).to.match(/^episodes\/\d{4}-\d{2}-\d{2}-bad-date\.md$/);
  });

  it('scaffolds the episodes and runbooks directories [unit]', () => {
    expect(WIKI_SUBDIRS).to.include.members(['episodes', 'runbooks']);
  });
});

describe('kindOf', () => {
  it('maps every page type to the kind the design assigns it [unit]', () => {
    const expected: Record<PageType, string> = {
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
    for (const type of ALL_PAGE_TYPES) {
      expect(kindOf(type), `kind of ${type}`).to.equal(expected[type]);
    }
  });

  it('partitions the page types: every type belongs to exactly one kind [unit]', () => {
    const all = [...typesOfKind('fact'), ...typesOfKind('episode'), ...typesOfKind('runbook')];
    expect(all).to.have.members(ALL_PAGE_TYPES);
    expect(all).to.have.length(ALL_PAGE_TYPES.length);
    expect(typesOfKind('episode')).to.deep.equal(['episode']);
    expect(typesOfKind('runbook')).to.deep.equal(['runbook']);
  });
});

describe('normalizeDate', () => {
  it('passes a bare ISO date through [unit]', () => {
    expect(normalizeDate('2026-11-28')).to.equal('2026-11-28');
  });

  it('keeps the date part of an ISO datetime [unit]', () => {
    expect(normalizeDate('2026-11-28T23:59:59Z')).to.equal('2026-11-28');
  });

  it('reads a Date in UTC, which is how a YAML parser turns an unquoted date [unit]', () => {
    expect(normalizeDate(new Date('2026-11-28T00:00:00Z'))).to.equal('2026-11-28');
  });

  it('rejects non-dates and impossible dates [unit]', () => {
    for (const bad of ['last tuesday', '2026-13-45', '28/11/2026', '', 42, null, undefined, {}]) {
      expect(normalizeDate(bad), `normalizeDate(${JSON.stringify(bad)})`).to.equal(undefined);
    }
    expect(normalizeDate(new Date('not a date'))).to.equal(undefined);
  });
});

describe('nav/index: episode pointer and runbooks', () => {
  const base =
    '# Wiki Index\n\n> Content catalog.\n> Last updated: 2026-01-01 | Total pages: 0\n\n## Entities\n\n## Concepts\n';
  const recent = [
    { stem: 'episodes/2026-11-28-c', title: 'Third', asOf: '2026-11-28' },
    { stem: 'episodes/2026-11-27-b', title: 'Second', asOf: '2026-11-27' },
  ];

  it('inserts one pointer line above the first section [unit]', () => {
    const out = upsertEpisodePointer(base, { count: 5, recent });
    const lines = out.split('\n');
    const pointerAt = lines.findIndex((l) => l.startsWith('**Episodes:**'));
    const firstSectionAt = lines.findIndex((l) => l.startsWith('## '));
    expect(pointerAt).to.be.greaterThan(-1);
    expect(pointerAt).to.be.lessThan(firstSectionAt);
    expect(lines[pointerAt]).to.equal(
      '**Episodes:** 5 recorded; most recent: [[episodes/2026-11-28-c|2026-11-28 Third]], [[episodes/2026-11-27-b|2026-11-27 Second]]',
    );
  });

  it('replaces the pointer line instead of adding a second one [unit]', () => {
    const once = upsertEpisodePointer(base, { count: 1, recent: [recent[0]!] });
    const twice = upsertEpisodePointer(once, { count: 2, recent });
    expect(twice.match(/\*\*Episodes:\*\*/g)).to.have.length(1);
    expect(twice).to.contain('**Episodes:** 2 recorded');
  });

  it('removes the pointer line when there are no episodes [unit]', () => {
    const once = upsertEpisodePointer(base, { count: 1, recent: [recent[0]!] });
    const out = upsertEpisodePointer(once, { count: 0, recent: [] });
    expect(out).to.not.contain('**Episodes:**');
    expect(out).to.contain('## Entities');
  });

  it('puts the pointer after the header even when the index has no sections [unit]', () => {
    const out = upsertEpisodePointer('# Wiki Index\n', { count: 1, recent: [recent[0]!] });
    expect(out.startsWith('# Wiki Index')).to.equal(true);
    expect(out).to.contain('**Episodes:** 1 recorded');
  });

  it('lists a runbook one bullet per page under a Runbooks section [unit]', () => {
    const withSection = `${base}\n## Runbooks\n`;
    const out = upsertIndexEntry(withSection, {
      type: 'runbook',
      stem: 'runbooks/flash-the-board',
      title: 'Flash the board',
      summary: 'standing flash procedure',
    });
    expect(out).to.contain(
      '## Runbooks\n- [[runbooks/flash-the-board|Flash the board]] — standing flash procedure',
    );
  });

  it('creates the Runbooks section on first use in an older index [unit]', () => {
    const out = upsertIndexEntry(base, {
      type: 'runbook',
      stem: 'runbooks/flash',
      title: 'Flash',
      summary: 's',
    });
    expect(out).to.contain('## Runbooks\n- [[runbooks/flash|Flash]] — s');
  });
});
