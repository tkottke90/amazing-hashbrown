import { expect } from 'chai';
import { stripFrontmatter, toRawMarkdown } from './raw-markdown.js';

describe('raw-markdown', () => {
  it(`removes the frontmatter block [unit]`, () => {
    expect(stripFrontmatter('---\ntitle: A\n---\n# Hi\n')).to.equal('# Hi\n');
  });

  it(`leaves content without frontmatter alone [unit]`, () => {
    expect(toRawMarkdown('# Hi')).to.equal('# Hi\n');
  });

  it(`rejects Nunjucks syntax so exports never leak template tags [unit]`, () => {
    expect(() => toRawMarkdown('---\na: b\n---\n{{ page.url }}')).to.throw(/Nunjucks/);
    expect(() => toRawMarkdown('{% if x %}y{% endif %}')).to.throw(/Nunjucks/);
  });

  it(`makes root-absolute links absolute with the site URL [unit]`, () => {
    expect(toRawMarkdown('See [x](/docs/a/).', 'https://s.test')).to.equal(
      'See [x](https://s.test/docs/a/).\n',
    );
  });

  it(`leaves protocol-relative and external links alone [unit]`, () => {
    expect(toRawMarkdown('[a](//cdn.test/x) [b](https://e.test/)', 'https://s.test')).to.equal(
      '[a](//cdn.test/x) [b](https://e.test/)\n',
    );
  });
});
