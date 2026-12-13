import { expect } from 'chai';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// CI gate for screenshots. It does not regenerate anything: `npm run docs:screenshots` is run by hand
// and its PNGs are committed. This only catches a page pointing at a file that isn't there, a
// missing theme variant, or an image nothing uses any more.
const CONTENT = new URL('../content/', import.meta.url).pathname;
const IMAGE_DIR = join(CONTENT, 'img/docs');

const walk = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? walk(join(dir, entry.name))
      : entry.name.endsWith('.md')
        ? [join(dir, entry.name)]
        : [],
  );

const referenced = new Set(
  walk(join(CONTENT, 'docs')).flatMap((file) =>
    [...readFileSync(file, 'utf8').matchAll(/\]\((\/img\/docs\/[^)\s]+-light\.png)/g)].map(
      (m) => m[1],
    ),
  ),
);

const onDisk = existsSync(IMAGE_DIR)
  ? readdirSync(IMAGE_DIR).filter((f) => f.endsWith('.png'))
  : [];

describe('docs screenshots', () => {
  it('has both theme variants on disk for every figure a page references [unit]', () => {
    const missing = [...referenced]
      .flatMap((src) => [src, src.replace('-light.png', '-dark.png')])
      .filter((src) => !existsSync(join(CONTENT, src)));
    expect(missing, 'referenced images missing; run npm run docs:screenshots').to.deep.equal([]);
  });

  it('has no screenshot that no page references [unit]', () => {
    const unused = onDisk.filter(
      (file) => !referenced.has(`/img/docs/${file.replace('-dark.png', '-light.png')}`),
    );
    expect(unused, 'orphaned screenshots; reference them or delete them').to.deep.equal([]);
  });
});
