// @ts-check
// Last-updated date for a Docs Page: frontmatter override, else last git commit.

import { execFileSync } from 'node:child_process';

/**
 * @param {string} file
 * @returns {string | null} ISO date (YYYY-MM-DD) or null when git has no history
 */
export function gitLastCommitDate(file) {
  try {
    const out = execFileSync('git', ['log', '-1', '--format=%cI', '--', file], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return out ? out.slice(0, 10) : null;
  } catch {
    return null;
  }
}

/**
 * @param {{ updated?: string | Date }} data page frontmatter
 * @param {() => string | null} commitDate lazy git lookup
 * @param {string} today fallback when neither source has a date
 */
export function resolveLastUpdated(data, commitDate, today) {
  if (data.updated) {
    const value = data.updated instanceof Date ? data.updated.toISOString() : String(data.updated);
    return value.slice(0, 10);
  }
  return commitDate() ?? today;
}
