// @ts-check
// Renders a Markdown image as a captioned, theme-aware <figure>.
//
// Authoring stays plain Markdown so the raw .md copy and the agent's Harness Docs index keep working:
//   ![Alt text](/img/docs/wiki-graph-light.png "Caption text")
// Only images that follow the screenshot naming convention (`-light.png`) become figures; the dark
// variant is the sibling `-dark.png`. Any other image renders as usual.

export const FIGURE_SUFFIX = '-light.png';

/** @param {string} src */
export const isFigureSource = (src) => src.endsWith(FIGURE_SUFFIX);

/** @param {string} src */
export const darkVariant = (src) => `${src.slice(0, -FIGURE_SUFFIX.length)}-dark.png`;

/** @param {string} value */
const escapeHtml = (value) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * @typedef {{ width: number, height: number }} ImageSize
 * @param {{ src: string, alt: string, title?: string | null }} image
 * @param {(src: string) => ImageSize} readSize looks up the PNG's pixel size (throws if the file is missing)
 */
export function renderFigure({ src, alt, title }, readSize) {
  if (!alt?.trim()) throw new Error(`Figure ${src} needs alt text`);
  if (!title?.trim()) throw new Error(`Figure ${src} needs a caption (the Markdown image title)`);
  const { width, height } = readSize(src);
  const attrs = `width="${width}" height="${height}" loading="lazy" alt="${escapeHtml(alt)}"`;
  return (
    '<figure class="figure">' +
    `<img class="figure-light" src="${escapeHtml(src)}" ${attrs}>` +
    `<img class="figure-dark" src="${escapeHtml(darkVariant(src))}" ${attrs}>` +
    `<figcaption>${escapeHtml(title)}</figcaption>` +
    '</figure>'
  );
}

/** Pixel size from a PNG's IHDR chunk (bytes 16-23, big-endian). @param {Buffer} buffer */
export function pngSize(buffer) {
  const signature = '89504e470d0a1a0a';
  if (buffer.length < 24 || buffer.subarray(0, 8).toString('hex') !== signature) {
    throw new Error('Not a PNG file');
  }
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

/**
 * Registers the figure renderer on a markdown-it instance.
 * @param {any} md markdown-it instance
 * @param {(src: string) => ImageSize} readSize
 */
export function installFigures(md, readSize) {
  const fallback = md.renderer.rules.image;
  md.renderer.rules.image = (tokens, idx, options, env, self) => {
    const token = tokens[idx];
    const src = token.attrGet('src') ?? '';
    if (!isFigureSource(src)) {
      return fallback
        ? fallback(tokens, idx, options, env, self)
        : self.renderToken(tokens, idx, options);
    }
    return renderFigure({ src, alt: token.content, title: token.attrGet('title') }, readSize);
  };
}
