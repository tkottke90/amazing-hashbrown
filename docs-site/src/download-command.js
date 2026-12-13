// @ts-check
// Builds the copy-paste commands shown on the Downloads page.

export const REGISTRY_IMAGE = 'docker.artifacts.tdkottke.com/amazing-hashbrown';
export const LOCAL_IMAGE = 'amazing-hashbrown';
export const ASSET_NAME = 'amazing-hashbrown.tar';

/**
 * Parses `vX.Y.Z` into numbers. Returns null for anything else.
 * @param {string} tag
 * @returns {number[] | null}
 */
export function parseTag(tag) {
  const match = /^v(\d+)\.(\d+)\.(\d+)$/.exec(tag);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

/**
 * Negative when a < b, zero when equal, positive when a > b.
 * @param {string} a
 * @param {string} b
 */
export function compareTags(a, b) {
  const pa = parseTag(a);
  const pb = parseTag(b);
  if (!pa || !pb) throw new Error(`cannot compare non-version tags: ${a}, ${b}`);
  for (let i = 0; i < 3; i++) {
    const diff = /** @type {number} */ (pa[i]) - /** @type {number} */ (pb[i]);
    if (diff !== 0) return diff;
  }
  return 0;
}

/**
 * True when the release's tarball only carries the registry-prefixed image name.
 * With no `firstCleanTag` configured, every release is treated as pre-fix.
 * @param {string} tag
 * @param {string | undefined} firstCleanTag
 */
export function needsTagStep(tag, firstCleanTag) {
  if (!firstCleanTag) return true;
  return compareTags(tag, firstCleanTag) < 0;
}

/**
 * @param {string} repo `owner/name`
 * @param {string} tag
 */
export function assetUrl(repo, tag) {
  return `https://github.com/${repo}/releases/download/${tag}/${ASSET_NAME}`;
}

/**
 * One line: stream the Image Tarball into Docker. Pre-fix releases get an extra
 * `docker tag` so every release ends up with the same image name.
 * @param {string} repo
 * @param {string} tag
 * @param {{ firstCleanTag?: string }} [options]
 */
export function buildDownloadCommand(repo, tag, options = {}) {
  const load = `curl -fL ${assetUrl(repo, tag)} | docker load`;
  if (!needsTagStep(tag, options.firstCleanTag)) return load;
  return `${load} && docker tag ${REGISTRY_IMAGE}:${tag} ${LOCAL_IMAGE}:${tag}`;
}

/**
 * @param {string} tag
 */
export function buildRunCommand(tag) {
  return [
    'mkdir -p data && sudo chown -R 1001:1001 data',
    `docker run -p 3000:3000 -e host=0.0.0.0 -v "$PWD/data:/app/config" ${LOCAL_IMAGE}:${tag}`,
  ].join('\n');
}
