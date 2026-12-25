import { fireEvent, render, screen } from '@testing-library/preact';

import { cardState, chooseAll } from '../src/pages/curation/cards';
import { OrphanChoices } from '../src/pages/curation/orphan-choices';
import type { CurationAction, CurationItem, Suggestion } from '../src/services/curation-api';

const ref = (name: string) => ({ wikiId: 'homelab', path: `entities/${name}.md` });
const self = ref('ups');
const page = (name: string, title: string) => ({ ...ref(name), title });
const pages = [page('rack', 'Rack'), page('power', 'Power'), page('nas', 'NAS')];
const suggestions: Suggestion[] = [
  { from: ref('power'), role: 'hub', reason: 'Lists power gear.', best: true },
  { from: ref('rack'), role: 'related', reason: 'Powered by it.', best: true },
];

function show(linked = [] as { wikiId: string; path: string }[], offered = suggestions) {
  const onLinks = jest.fn();
  render(
    <OrphanChoices
      self={self}
      suggestions={offered}
      pages={pages}
      linked={linked}
      onLinks={onLinks}
    />,
  );
  return onLinks;
}

const tick = (name: string) => fireEvent.click(screen.getByRole('checkbox', { name }));
const add = () => screen.getByRole('button', { name: 'Add links' }) as HTMLButtonElement;

describe('curation orphan suggestions', () => {
  it('groups the suggestions and adds the ticked ones together [unit]', async () => {
    const onLinks = show();
    expect(screen.getByText('Hub pages')).toBeTruthy();
    expect(screen.getByText('Powered by it.')).toBeTruthy();
    expect(add().disabled).toBe(true);
    tick('Power');
    tick('Rack');
    expect(onLinks).not.toHaveBeenCalled();
    fireEvent.click(add());
    expect(onLinks).toHaveBeenCalledWith([ref('power'), ref('rack')]);
  });

  it('starts with the current links ticked, listing ones it did not suggest [unit]', () => {
    show([ref('rack'), ref('nas')]);
    expect((screen.getByRole('checkbox', { name: 'Rack' }) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByText('Added by you')).toBeTruthy();
    expect((screen.getByRole('checkbox', { name: 'NAS' }) as HTMLInputElement).checked).toBe(true);
  });

  it('offers any page when there are no suggestions [unit]', () => {
    show([], []);
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.getByLabelText('Other page')).toBeTruthy();
  });

  it('counts the links in the settled headline [unit]', () => {
    const finding = { check: 'orphans', message: 'm' };
    const item = { ...self, findings: [finding], decision: null } as unknown as CurationItem;
    const link = (name: string): CurationAction => ({
      type: 'add_link',
      from: ref(name),
      to: self,
    });
    const decision = chooseAll(item, [link('rack'), link('power')]);
    expect(cardState({ ...item, decision }, { key: 'orphans:m', finding })).toEqual({
      state: 'accept',
      headline: 'Add 2 links',
    });
  });
});
