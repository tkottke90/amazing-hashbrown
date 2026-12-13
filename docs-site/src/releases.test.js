import { expect } from 'chai';
import { shapeReleases } from './releases.js';

const asset = (size = 900 * 1024 ** 2) => [{ name: 'amazing-hashbrown.tar', size }];
const rel = (tag, published_at, extra = {}) => ({
  tag_name: tag,
  draft: false,
  prerelease: false,
  published_at,
  html_url: `https://example.test/${tag}`,
  assets: asset(),
  ...extra,
});
const options = { repo: 'o/r', firstCleanTag: 'v1.3.0' };

describe('shapeReleases', () => {
  it(`excludes prereleases and drafts [unit]`, () => {
    const out = shapeReleases(
      [
        rel('v1.0.0', '2026-01-01T00:00:00Z'),
        rel('v1.1.0-rc', '2026-02-01T00:00:00Z', { prerelease: true }),
        rel('v1.2.0', '2026-03-01T00:00:00Z', { draft: true }),
      ],
      options,
    );
    expect([out.featured, ...out.older].map((r) => r.tag)).to.deep.equal(['v1.0.0']);
  });

  it(`excludes releases without an image tarball [unit]`, () => {
    const out = shapeReleases([rel('v1.0.0', '2026-01-01T00:00:00Z', { assets: [] })], options);
    expect(out.featured).to.equal(null);
    expect(out.current).to.equal(null);
  });

  it(`lists newest first regardless of API order and takes the newest as current [unit]`, () => {
    const out = shapeReleases(
      [rel('v1.0.0', '2026-01-01T00:00:00Z'), rel('v1.1.0', '2026-02-01T00:00:00Z')],
      options,
    );
    expect(out.current).to.equal('v1.1.0');
    expect(out.older.map((r) => r.tag)).to.deep.equal(['v1.0.0']);
  });

  it(`caps the list at 5 releases in total [unit]`, () => {
    const raw = Array.from({ length: 8 }, (_, i) =>
      rel(`v1.0.${i}`, `2026-01-0${i + 1}T00:00:00Z`),
    );
    const out = shapeReleases(raw, options);
    expect(1 + out.older.length).to.equal(5);
  });

  it(`links to the full releases page [unit]`, () => {
    expect(shapeReleases([], options).allReleasesUrl).to.equal('https://github.com/o/r/releases');
  });

  it(`formats size and date for display [unit]`, () => {
    const { featured } = shapeReleases([rel('v1.0.0', '2026-01-01T12:00:00Z')], options);
    expect(featured.date).to.equal('2026-01-01');
    expect(featured.sizeLabel).to.equal('900 MB');
  });
});
