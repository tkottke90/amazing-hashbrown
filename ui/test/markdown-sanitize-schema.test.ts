import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkRehype from 'remark-rehype';
import rehypeRaw from 'rehype-raw';
import rehypeSanitize from 'rehype-sanitize';
import rehypeStringify from 'rehype-stringify';
import { markdownSanitizeSchema, svgSanitizeSchema } from '../src/lib/markdown-sanitize-schema';

// First test of its kind in this repo: builds the real unified/rehype
// pipeline directly against markdown-with-raw-HTML source strings, bypassing
// `react-markdown` (and its dumb Jest mock) entirely. Necessary because
// `test/__mocks__/react-markdown.tsx` renders `children` into a plain `<div>`
// and ignores `rehypePlugins`/`components` — the Markdown Sanitize Schema's
// stripping behavior can't be exercised through `<Markdown>` in Jest at all.
// Mirrors markdown.tsx's real remarkPlugins list (remarkGfm included) so the
// "existing non-SVG Markdown unaffected" case below actually reflects what
// the real component does with GFM tables/task-lists.
function render(markdown: string, schema = markdownSanitizeSchema): string {
  const file = unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehypeRaw)
    .use(rehypeSanitize, schema)
    .use(rehypeStringify)
    .processSync(markdown);
  return String(file).trim();
}

describe('markdownSanitizeSchema', () => {
  it('renders a representative safe SVG intact (shapes, gradient, internal use/defs/symbol reference) [unit]', () => {
    const svg =
      '<svg viewBox="0 0 100 100"><defs><linearGradient id="g1"><stop offset="0%" stop-color="#fff"/></linearGradient><symbol id="dot"><circle cx="5" cy="5" r="5"/></symbol></defs><use href="#dot" x="10" y="10"/><rect x="0" y="0" width="20" height="20" fill="#000"/></svg>';
    const out = render(svg).toLowerCase();

    expect(out).toContain('<svg');
    expect(out).toContain('<use');
    expect(out).toContain('href="#dot"');
    expect(out).toContain('<circle');
    expect(out).toContain('<rect');
  });

  it('strips <script>, even nested inside an svg [unit]', () => {
    const out = render('<svg><script>alert(1)</script></svg>').toLowerCase();
    expect(out).not.toContain('<script');
    expect(out).not.toContain('alert(1)');
  });

  it('strips <iframe> [unit]', () => {
    const out = render('<svg><iframe src="https://evil.example"></iframe></svg>').toLowerCase();
    expect(out).not.toContain('<iframe');
  });

  it('strips on* event handler attributes [unit]', () => {
    const out = render('<svg><rect onclick="alert(1)" width="1" height="1"/></svg>').toLowerCase();
    expect(out).not.toContain('onclick');
  });

  it('strips a javascript: href on use [unit]', () => {
    const out = render('<svg><use href="javascript:alert(1)"/></svg>').toLowerCase();
    expect(out).not.toContain('javascript:');
  });

  it('strips foreignObject, the standard sanitizer-bypass for smuggling HTML through SVG [unit]', () => {
    const out = render('<svg><foreignObject><div>x</div></foreignObject></svg>').toLowerCase();
    expect(out).not.toContain('foreignobject');
    expect(out).not.toContain('<div');
  });

  it('strips <image> entirely — no internal-only use case, same external-fetch risk as an absolute-URL use [unit]', () => {
    const out = render('<svg><image href="https://evil.example/pixel.png"/></svg>').toLowerCase();
    expect(out).not.toContain('<image');
  });

  it('strips an absolute-URL href on use (tracking-pixel/read-receipt vector) [unit]', () => {
    const out = render('<svg><use href="https://evil.example/#x"/></svg>').toLowerCase();
    expect(out).not.toContain('evil.example');
  });

  it('strips an absolute-URL href on an animation element [unit]', () => {
    const out = render('<svg><animate href="https://evil.example/#x" /></svg>').toLowerCase();
    expect(out).not.toContain('evil.example');
  });

  it('allows an animation element with local-ref href and value attributes [unit]', () => {
    const out = render(
      '<svg><circle id="c1" cx="5" cy="5" r="5"/><animate href="#c1" attributeName="r" dur="2s" repeatCount="indefinite" from="5" to="10"/></svg>',
    ).toLowerCase();
    expect(out).toContain('<animate');
    expect(out).toContain('attributename="r"');
    expect(out).toContain('repeatcount="indefinite"');
  });

  it('strips a top-level <style> with no svg ancestor [unit]', () => {
    const out = render('<style>body{display:none}</style>text').toLowerCase();
    expect(out).not.toContain('<style');
  });

  it('allows <style> only when nested inside an svg [unit]', () => {
    const out = render(
      '<svg><style>circle{fill:red}</style><circle cx="1" cy="1" r="1"/></svg>',
    ).toLowerCase();
    expect(out).toContain('<style');
  });

  it('strips an orphan SVG child element with no svg ancestor [unit]', () => {
    const out = render('<path d="M0 0 L10 10"/>').toLowerCase();
    expect(out).not.toContain('<path');
  });

  it('keeps an external href on a plain Markdown link, inside or outside SVG [unit]', () => {
    expect(render('[link](https://example.com)')).toContain('href="https://example.com"');
    const out = render('<svg><a href="https://example.com">x</a></svg>');
    expect(out).toContain('href="https://example.com"');
  });

  it('leaves existing non-SVG Markdown unaffected (headings, GFM table, task list) [unit]', () => {
    const md = '# Title\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n- [x] done\n- [ ] todo';
    const out = render(md).toLowerCase();
    expect(out).toContain('<h1>title</h1>');
    expect(out).toContain('<table>');
    expect(out).toContain('type="checkbox"');
  });
});

// Inline audio (ADR-0081): external http(s) only, never autoplay.
describe('markdownSanitizeSchema audio', () => {
  const renderMd = (source: string) => render(source).toLowerCase();

  it('keeps an <audio> with an https src and controls [unit]', () => {
    const out = renderMd('<audio src="https://tts.example/a.mp3" controls></audio>');
    expect(out).toContain('<audio');
    expect(out).toContain('src="https://tts.example/a.mp3"');
    expect(out).toContain('controls');
  });

  it('keeps an <audio> with an http src [unit]', () => {
    expect(renderMd('<audio src="http://localhost:8880/a.wav" controls></audio>')).toContain(
      'src="http://localhost:8880/a.wav"',
    );
  });

  it('keeps <source> (src, type) nested inside <audio> [unit]', () => {
    const out = renderMd(
      '<audio controls><source src="https://tts.example/a.mp3" type="audio/mpeg"></audio>',
    );
    expect(out).toContain('<source');
    expect(out).toContain('src="https://tts.example/a.mp3"');
    expect(out).toContain('type="audio/mpeg"');
  });

  it('strips a <source> that has no audio ancestor [unit]', () => {
    expect(renderMd('<source src="https://tts.example/a.mp3" type="audio/mpeg">')).not.toContain(
      '<source',
    );
  });

  it.each([
    ['javascript:', 'javascript:alert(1)'],
    ['data:', 'data:audio/mp3;base64,AAAA'],
    ['blob:', 'blob:https://example.com/abc'],
    ['relative', '/api/v1/artifacts/abc'],
    ['protocol-relative', '//evil.example/a.mp3'],
  ])('strips a %s src on <audio> [unit]', (_label, src) => {
    const out = renderMd(`<audio src="${src}" controls></audio>`);
    expect(out).not.toContain('src=');
  });

  it('strips a disallowed src on a nested <source> [unit]', () => {
    const out = renderMd('<audio controls><source src="javascript:alert(1)"></audio>');
    expect(out).not.toContain('javascript');
  });

  it('strips autoplay, muted and on* handlers so audio can never start on its own [unit]', () => {
    const out = renderMd(
      '<audio src="https://tts.example/a.mp3" autoplay muted onplay="alert(1)" onerror="alert(1)"></audio>',
    );
    expect(out).not.toContain('autoplay');
    expect(out).not.toContain('muted');
    expect(out).not.toContain('onplay');
    expect(out).not.toContain('onerror');
  });

  it('still strips <video> and <track> [unit]', () => {
    expect(renderMd('<video src="https://tts.example/v.mp4" controls></video>')).not.toContain(
      '<video',
    );
    expect(renderMd('<audio controls><track src="https://x.example/t.vtt"></audio>')).not.toContain(
      '<track',
    );
  });

  // The SVG widget schema does allow `audio` (ADR-0082), but only inside an
  // `svg` — a top-level one has no ancestor and strips.
  it('does not allow a top-level <audio> in the SVG widget schema [unit]', () => {
    expect(
      render('<audio src="https://tts.example/a.mp3" controls></audio>', svgSanitizeSchema),
    ).not.toContain('<audio');
  });
});

// An SVG Widget's SVG Source is sanitized with `svgSanitizeSchema` — the SVG
// subset of the same enumeration `markdownSanitizeSchema` is built from (one
// allowlist, two compositions), so the whole safety matrix must hold here too.
describe('svgSanitizeSchema', () => {
  const renderSvg = (source: string) => render(source, svgSanitizeSchema).toLowerCase();

  it('renders a representative safe SVG intact [unit]', () => {
    const out = renderSvg(
      '<svg viewBox="0 0 10 10"><defs><symbol id="dot"><circle cx="5" cy="5" r="5"/></symbol></defs><use href="#dot"/><rect width="2" height="2"/></svg>',
    );
    expect(out).toContain('<svg');
    expect(out).toContain('href="#dot"');
    expect(out).toContain('<rect');
  });

  it('strips <script>, even nested inside an svg [unit]', () => {
    const out = renderSvg('<svg><script>alert(1)</script></svg>');
    expect(out).not.toContain('<script');
    expect(out).not.toContain('alert(1)');
  });

  it('strips <iframe> [unit]', () => {
    expect(renderSvg('<svg><iframe src="https://evil.example"></iframe></svg>')).not.toContain(
      '<iframe',
    );
  });

  it('strips on* event handler attributes [unit]', () => {
    expect(renderSvg('<svg><rect onclick="alert(1)" width="1" height="1"/></svg>')).not.toContain(
      'onclick',
    );
  });

  it('strips a javascript: href on use [unit]', () => {
    expect(renderSvg('<svg><use href="javascript:alert(1)"/></svg>')).not.toContain('javascript:');
  });

  it('strips an external href on use (tracking-pixel vector) [unit]', () => {
    expect(renderSvg('<svg><use href="https://evil.example/x.svg#a"/></svg>')).not.toContain(
      'evil.example',
    );
  });

  it('strips an external href on animate [unit]', () => {
    expect(
      renderSvg('<svg><animate href="https://evil.example/x" attributeName="x"/></svg>'),
    ).not.toContain('evil.example');
  });

  it('strips <foreignObject> [unit]', () => {
    expect(renderSvg('<svg><foreignObject><div>html</div></foreignObject></svg>')).not.toContain(
      'foreignobject',
    );
  });

  it('strips <image> (external fetch vector) [unit]', () => {
    expect(renderSvg('<svg><image href="https://evil.example/p.png"/></svg>')).not.toContain(
      '<image',
    );
  });

  it('does not allow Markdown-only tags at the top level (<p>, <a>) [unit]', () => {
    const out = renderSvg('<p>hi</p><a href="https://example.com">x</a>');
    expect(out).not.toContain('<p');
    expect(out).not.toContain('<a');
  });

  it('keeps <style> only inside an svg [unit]', () => {
    expect(renderSvg('<svg><style>.a{fill:red}</style></svg>')).toContain('<style');
    expect(renderSvg('<style>body{display:none}</style>')).not.toContain('<style');
  });
});

// Links and inline audio inside an SVG Widget's SVG Source (ADR-0082). Same
// untrusted-input rules as Markdown audio (ADR-0081): absolute http(s) only,
// nothing that can start playback or fetch on its own. `foreignObject` stays
// banned — the renderer, not the author, wraps `audio` in one.
describe('svgSanitizeSchema links and audio', () => {
  const renderSvg = (source: string) => render(source, svgSanitizeSchema).toLowerCase();

  it.each([
    ['https', 'https://example.com/a'],
    ['http', 'http://10.0.0.7:21059/a'],
    ['mailto', 'mailto:me@example.com'],
  ])('keeps an <a> with a %s href inside an svg [unit]', (_label, href) => {
    const out = renderSvg(`<svg><a href="${href}"><text x="1" y="2">go</text></a></svg>`);
    expect(out).toContain('<a');
    expect(out).toContain(`href="${href}"`);
    expect(out).toContain('go');
  });

  it.each([
    ['javascript:', 'javascript:alert(1)'],
    ['data:', 'data:text/html,hi'],
    ['relative', '/path'],
    ['protocol-relative', '//evil.example/x'],
  ])('strips a %s href on <a> [unit]', (_label, href) => {
    const out = renderSvg(`<svg><a href="${href}"><text>go</text></a></svg>`);
    expect(out).not.toContain('href=');
    expect(out).not.toContain('alert(1)');
  });

  it('strips target, rel, download and on* from <a> so the renderer owns them [unit]', () => {
    const out = renderSvg(
      '<svg><a href="https://example.com" target="_self" rel="opener" download onclick="alert(1)"><text>x</text></a></svg>',
    );
    expect(out).not.toContain('target=');
    expect(out).not.toContain('rel=');
    expect(out).not.toContain('download');
    expect(out).not.toContain('onclick');
  });

  it('strips an <a> outside an svg [unit]', () => {
    expect(renderSvg('<a href="https://example.com">x</a>')).not.toContain('<a');
  });

  it.each([
    ['https', 'https://tts.example/a.mp3'],
    ['http', 'http://10.0.0.7:21059/a.mp3'],
  ])('keeps an <audio> with a %s src and layout attributes inside an svg [unit]', (_l, src) => {
    const out = renderSvg(
      `<svg><audio src="${src}" x="20" y="370" width="400" height="36" loop title="Briefing"></audio></svg>`,
    );
    expect(out).toContain('<audio');
    expect(out).toContain(`src="${src}"`);
    expect(out).toContain('width="400"');
    expect(out).toContain('height="36"');
    expect(out).toContain('title="briefing"');
  });

  it.each([
    ['javascript:', 'javascript:alert(1)'],
    ['data:', 'data:audio/mp3;base64,AAAA'],
    ['blob:', 'blob:https://x.example/uuid'],
    ['relative', '/a.mp3'],
    ['protocol-relative', '//tts.example/a.mp3'],
  ])('strips a %s src on <audio> [unit]', (_label, src) => {
    const out = renderSvg(`<svg><audio src="${src}" width="10" height="10"></audio></svg>`);
    expect(out).not.toContain('src=');
    expect(out).not.toContain('alert(1)');
  });

  it('strips autoplay, muted, preload, controls, poster and on* from <audio> [unit]', () => {
    const out = renderSvg(
      '<svg><audio src="https://tts.example/a.mp3" autoplay muted preload="auto" controls poster="https://evil.example/p.png" onplay="alert(1)"></audio></svg>',
    );
    for (const banned of ['autoplay', 'muted', 'preload', 'controls', 'poster', 'onplay']) {
      expect(out).not.toContain(banned);
    }
    expect(out).not.toContain('evil.example');
  });

  it('strips an <audio> outside an svg [unit]', () => {
    expect(renderSvg('<audio src="https://tts.example/a.mp3"></audio>')).not.toContain('<audio');
  });

  it('strips <source> and <video> — only audio is supported for now [unit]', () => {
    const out = renderSvg(
      '<svg><audio><source src="https://tts.example/a.mp3"></audio><video src="https://tts.example/v.mp4"></video></svg>',
    );
    expect(out).not.toContain('<source');
    expect(out).not.toContain('<video');
  });

  it('still strips an author-written <foreignObject> [unit]', () => {
    expect(
      renderSvg(
        '<svg><foreignObject><audio src="https://tts.example/a.mp3"></audio></foreignObject></svg>',
      ),
    ).not.toContain('foreignobject');
  });

  it('leaves markdownSanitizeSchema <a> and <audio> behaviour unchanged [unit]', () => {
    const md = render(
      '<a href="https://example.com">x</a>\n\n<audio src="https://tts.example/a.mp3" controls></audio>',
    );
    expect(md).toContain('<a href="https://example.com">');
    expect(md).toContain('<audio');
  });
});
