// @ts-check
// Shapes the GitHub Releases API response into the data the Downloads page renders.

import { ASSET_NAME, buildDownloadCommand, buildRunCommand } from './download-command.js';

export const MAX_LISTED = 5;

/**
 * @typedef {{ tag: string, date: string, sizeBytes: number, sizeLabel: string,
 *   notesUrl: string, downloadCommand: string, runCommand: string }} Release
 */

/**
 * @param {number} bytes
 */
export function formatSize(bytes) {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  return `${Math.round(bytes / 1024 ** 2)} MB`;
}

/**
 * Keeps published, non-prerelease Releases that carry an Image Tarball,
 * newest first, at most MAX_LISTED.
 * @param {any[]} raw GitHub API release objects
 * @param {{ repo: string, firstCleanTag?: string }} options
 * @returns {{ current: string | null, featured: Release | null, older: Release[], allReleasesUrl: string }}
 */
export function shapeReleases(raw, options) {
  const releases = raw
    .filter((r) => !r.draft && !r.prerelease)
    .map((r) => ({
      r,
      asset: (r.assets ?? []).find((/** @type {any} */ a) => a.name === ASSET_NAME),
    }))
    .filter(({ asset }) => Boolean(asset))
    .sort((a, b) => Date.parse(b.r.published_at) - Date.parse(a.r.published_at))
    .slice(0, MAX_LISTED)
    .map(
      ({ r, asset }) =>
        /** @type {Release} */ ({
          tag: r.tag_name,
          date: String(r.published_at).slice(0, 10),
          sizeBytes: asset.size,
          sizeLabel: formatSize(asset.size),
          notesUrl: r.html_url,
          downloadCommand: buildDownloadCommand(options.repo, r.tag_name, options),
          runCommand: buildRunCommand(r.tag_name),
        }),
    );

  return {
    current: releases[0]?.tag ?? null,
    featured: releases[0] ?? null,
    older: releases.slice(1),
    allReleasesUrl: `https://github.com/${options.repo}/releases`,
  };
}
