import { expect } from 'chai';
import MarkdownIt from 'markdown-it';
import { installTabs, TAB_TITLES } from './tabs.js';

const render = (source) => {
  const md = new MarkdownIt();
  installTabs(md);
  return md.render(source);
};

const GROUP = `## Add a thing

#### In the app

Open **Settings**.

#### In config.yaml

\`\`\`yaml
a: 1
\`\`\`
`;

describe('installTabs', () => {
  it(`wraps a run of tab headings in one group with a section per variant [unit]`, () => {
    const html = render(GROUP);
    expect(html.match(/<div data-tabs>/g)).to.have.length(1);
    expect(html).to.contain('<section data-tab="In the app">');
    expect(html).to.contain('<section data-tab="In config.yaml">');
    expect(html.match(/<\/section>/g)).to.have.length(2);
  });

  it(`keeps the headings and their content, so the no-JS page reads as stacked sections [unit]`, () => {
    const html = render(GROUP);
    expect(html).to.contain('<h4>In the app</h4>');
    expect(html).to.contain('<h4>In config.yaml</h4>');
    expect(html).to.contain('<strong>Settings</strong>');
    expect(html).to.contain('language-yaml');
  });

  it(`ends the group at the next heading of any other kind [unit]`, () => {
    const html = render(`${GROUP}\n## Next topic\n\nText.\n`);
    expect(html.indexOf('</div>')).to.be.lessThan(html.indexOf('<h2>Next topic</h2>'));
  });

  it(`ends the group at an h4 whose title is not a tab title [unit]`, () => {
    const html = render(`${GROUP}\n#### Notes\n\nText.\n`);
    expect(html.indexOf('</div>')).to.be.lessThan(html.indexOf('<h4>Notes</h4>'));
    expect(html).not.to.contain('data-tab="Notes"');
  });

  it(`renders an h4 outside the tab titles as a normal heading with no group [unit]`, () => {
    const html = render('## A\n\n#### Notes\n\nText.\n');
    expect(html).to.contain('<h4>Notes</h4>');
    expect(html).not.to.contain('data-tabs');
  });

  it(`supports every tab title in one group [unit]`, () => {
    const html = render(
      `## X\n\n${TAB_TITLES.map((title) => `#### ${title}\n\nBody.\n`).join('\n')}`,
    );
    expect(html.match(/<section data-tab=/g)).to.have.length(TAB_TITLES.length);
  });

  it(`fails the build for a group with one variant, naming it [unit]`, () => {
    expect(() => render('## X\n\n#### In the app\n\nOnly one.\n')).to.throw(
      /has only "In the app"/,
    );
  });

  it(`fails the build when a group repeats a tab [unit]`, () => {
    expect(() => render('## X\n\n#### In the app\n\nA.\n\n#### In the app\n\nB.\n')).to.throw(
      /repeats the tab "In the app"/,
    );
  });

  it(`builds each group independently when a page has two [unit]`, () => {
    const html = render(`${GROUP}\n${GROUP.replace('Add a thing', 'Remove a thing')}`);
    expect(html.match(/<div data-tabs>/g)).to.have.length(2);
  });
});
