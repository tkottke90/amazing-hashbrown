import { describe, it } from 'mocha';
import { expect } from 'chai';
import { toSuggestions } from './orphan-suggester.js';

const self = { wikiId: 'homelab', path: 'entities/ups.md' };
const ref = (name: string, wikiId = 'homelab') => ({ wikiId, path: `entities/${name}.md` });
const names = ['a', 'b', 'c', 'd'];
const offered = new Map(
  [...names.map((n) => ref(n)), ref('x', 'other')].map((r) => [`${r.wikiId}:${r.path}`, r]),
);
const entry = (page: string, role = 'related', best = false) => ({ page, role, why: 'w', best });
const run = (...suggestions: unknown[]) =>
  toSuggestions({ reason: 'none fit', suggestions }, self, offered);

describe('agents/orphan-suggester', () => {
  it('drops a bad entry and keeps the rest [unit]', () => {
    const { suggestions } = run(
      entry('homelab:entities/invented.md'),
      { page: 'homelab:entities/a.md', role: 'parent' },
      entry('homelab:entities/b'),
      entry('homelab:entities/b.md', 'hub'),
      entry('other:entities/x.md', 'hub'),
      entry('other:entities/x.md'),
    );
    expect(suggestions.map((s) => s.from)).to.deep.equal([ref('b'), ref('x', 'other')]);
  });

  it('keeps three of a role and one best [unit]', () => {
    const { suggestions } = run(
      ...names.map((n) => entry(`homelab:entities/${n}.md`, 'hub', true)),
    );
    expect(suggestions.map((s) => s.best)).to.deep.equal([true, false, false]);
  });

  it('gives the model’s reason when nothing fits [unit]', () => {
    expect(run().note).to.equal('none fit');
    expect(toSuggestions('nonsense', self, offered).suggestions).to.deep.equal([]);
  });
});
