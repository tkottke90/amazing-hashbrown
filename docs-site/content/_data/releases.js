import { readFile } from 'node:fs/promises';
import { shapeReleases } from '../../src/releases.js';
import site from './site.js';

const FIXTURE = new URL('../../src/fixtures/releases.json', import.meta.url);
// The fixture's v1.13.0 stands in for the first Release that carries the clean image name.
const FIXTURE_FIRST_CLEAN_TAG = 'v1.13.0';

async function fetchReleases() {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'amazing-hashbrown-docs-build',
  };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const res = await fetch(`https://api.github.com/repos/${site.repo}/releases?per_page=100`, {
    headers,
  });
  if (!res.ok) throw new Error(`GitHub Releases API returned ${res.status}`);
  return res.json();
}

export default async function () {
  if (process.env.DOCS_RELEASES_FIXTURE === '1') {
    const raw = JSON.parse(await readFile(FIXTURE, 'utf8'));
    return shapeReleases(raw, { repo: site.repo, firstCleanTag: FIXTURE_FIRST_CLEAN_TAG });
  }

  try {
    return shapeReleases(await fetchReleases(), {
      repo: site.repo,
      firstCleanTag: site.firstCleanTag,
    });
  } catch (err) {
    // In CI a failed fetch must fail the build: never deploy an empty Downloads page.
    if (process.env.CI) throw err;
    console.warn(
      `\n!!! docs-site: could not fetch GitHub Releases (${err.message}). ` +
        'Using the checked-in FIXTURE releases — these are fake and must never be deployed.\n',
    );
    const raw = JSON.parse(await readFile(FIXTURE, 'utf8'));
    return shapeReleases(raw, { repo: site.repo, firstCleanTag: FIXTURE_FIRST_CLEAN_TAG });
  }
}
