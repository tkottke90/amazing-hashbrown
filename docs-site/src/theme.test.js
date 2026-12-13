import { expect } from 'chai';
import { resolveTheme, themeInitScript } from './theme.js';

describe('resolveTheme', () => {
  it('follows the OS when nothing is stored [unit]', () => {
    expect(resolveTheme(null, true)).to.equal('dark');
    expect(resolveTheme(undefined, false)).to.equal('light');
  });

  it('lets an explicit stored choice beat the OS preference [unit]', () => {
    expect(resolveTheme('light', true)).to.equal('light');
    expect(resolveTheme('dark', false)).to.equal('dark');
  });

  it('ignores a stored value it does not recognise [unit]', () => {
    expect(resolveTheme('sepia', true)).to.equal('dark');
    expect(resolveTheme('', false)).to.equal('light');
  });
});

describe('themeInitScript', () => {
  // Run the generated script against a fake browser to prove the inlined copy behaves like the module.
  const run = (stored, prefersDark, { storageThrows = false } = {}) => {
    const html = /** @type {{dataset: Record<string,string>}} */ ({ dataset: {} });
    const script = themeInitScript().replace(/^<script>|<\/script>$/g, '');
    new Function('localStorage', 'document', 'window', script)(
      {
        getItem: () => {
          if (storageThrows) throw new Error('blocked');
          return stored;
        },
      },
      { documentElement: html },
      { matchMedia: () => ({ matches: prefersDark }) },
    );
    return html.dataset.theme;
  };

  it('sets the OS theme when nothing is stored [unit]', () => {
    expect(run(null, true)).to.equal('dark');
  });

  it('applies the stored choice over the OS [unit]', () => {
    expect(run('light', true)).to.equal('light');
  });

  it('still themes the page when storage access throws [unit]', () => {
    expect(run(null, true, { storageThrows: true })).to.equal('dark');
  });
});
