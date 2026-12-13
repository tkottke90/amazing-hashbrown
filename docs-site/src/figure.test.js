import { expect } from 'chai';
import MarkdownIt from 'markdown-it';
import { darkVariant, installFigures, pngSize, renderFigure } from './figure.js';

const size = () => ({ width: 1280, height: 800 });
const SRC = '/img/docs/wiki-graph-light.png';

describe('renderFigure', () => {
  it('renders both theme variants and the caption [unit]', () => {
    const html = renderFigure({ src: SRC, alt: 'The wiki graph', title: 'Pages as nodes' }, size);
    expect(html).to.include('class="figure-light" src="/img/docs/wiki-graph-light.png"');
    expect(html).to.include('class="figure-dark" src="/img/docs/wiki-graph-dark.png"');
    expect(html).to.include('<figcaption>Pages as nodes</figcaption>');
  });

  it('sets width and height so the page does not shift while loading [unit]', () => {
    const html = renderFigure({ src: SRC, alt: 'a', title: 'b' }, size);
    expect(html).to.include('width="1280" height="800"');
  });

  it('escapes alt text and caption [unit]', () => {
    const html = renderFigure({ src: SRC, alt: 'a "quoted" <b>', title: 'x & y' }, size);
    expect(html).to.include('alt="a &quot;quoted&quot; &lt;b&gt;"');
    expect(html).to.include('<figcaption>x &amp; y</figcaption>');
  });

  it('refuses a figure without alt text, because AI readers only get the alt [unit]', () => {
    expect(() => renderFigure({ src: SRC, alt: ' ', title: 'c' }, size)).to.throw('alt text');
  });

  it('refuses a figure without a caption [unit]', () => {
    expect(() => renderFigure({ src: SRC, alt: 'a', title: '' }, size)).to.throw('caption');
  });

  it('propagates a missing image file as a build error [unit]', () => {
    const missing = () => {
      throw new Error('ENOENT');
    };
    expect(() => renderFigure({ src: SRC, alt: 'a', title: 'c' }, missing)).to.throw('ENOENT');
  });
});

describe('darkVariant', () => {
  it('swaps the -light suffix for -dark [unit]', () => {
    expect(darkVariant(SRC)).to.equal('/img/docs/wiki-graph-dark.png');
  });
});

describe('installFigures', () => {
  const md = new MarkdownIt();
  installFigures(md, size);

  it('turns a -light.png Markdown image into a figure [unit]', () => {
    const html = md.render(`![Graph](${SRC} "Caption")`);
    expect(html).to.include('<figure class="figure">');
  });

  it('leaves ordinary images alone [unit]', () => {
    const html = md.render('![Logo](/img/logo.png)');
    expect(html).to.include('<img src="/img/logo.png" alt="Logo">');
    expect(html).not.to.include('<figure');
  });
});

describe('pngSize', () => {
  it('reads dimensions from the PNG header [unit]', () => {
    const header = Buffer.alloc(24);
    Buffer.from('89504e470d0a1a0a', 'hex').copy(header);
    header.writeUInt32BE(640, 16);
    header.writeUInt32BE(480, 20);
    expect(pngSize(header)).to.deep.equal({ width: 640, height: 480 });
  });

  it('rejects a file that is not a PNG [unit]', () => {
    expect(() => pngSize(Buffer.alloc(30))).to.throw('Not a PNG');
  });
});
