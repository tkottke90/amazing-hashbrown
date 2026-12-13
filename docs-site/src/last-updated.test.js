import { expect } from 'chai';
import { resolveLastUpdated } from './last-updated.js';

describe('resolveLastUpdated', () => {
  it(`prefers the frontmatter override over git [unit]`, () => {
    expect(
      resolveLastUpdated({ updated: '2026-05-04' }, () => '2026-01-01', '2026-12-13'),
    ).to.equal('2026-05-04');
  });

  it(`accepts a Date from YAML frontmatter parsing [unit]`, () => {
    expect(
      resolveLastUpdated({ updated: new Date('2026-05-04T00:00:00Z') }, () => null, 'x'),
    ).to.equal('2026-05-04');
  });

  it(`uses the git commit date when there is no override [unit]`, () => {
    expect(resolveLastUpdated({}, () => '2026-01-01', '2026-12-13')).to.equal('2026-01-01');
  });

  it(`falls back to today when git has no history for the file [unit]`, () => {
    expect(resolveLastUpdated({}, () => null, '2026-12-13')).to.equal('2026-12-13');
  });
});
