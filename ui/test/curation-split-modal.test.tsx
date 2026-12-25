import { fireEvent, render, screen } from '@testing-library/preact';

import { SplitCard } from '../src/pages/curation/split-card';
import type { Segment } from '../src/pages/curation/split-draft';

const LINES = ['intro', '## Disks', 'four drives', 'old notes'];
const part = (start: number, title: string, drop = false): Segment => ({
  start,
  title,
  type: 'entity',
  tags: [],
  drop,
  text: null,
});
const TWO = [part(1, 'Nas'), part(3, 'Disks')];

function show(initial = TWO) {
  const onAccept = jest.fn();
  render(
    <SplitCard
      name="entities/nas.md"
      message="9,412 characters"
      initial={initial}
      lines={LINES}
      taxonomy={['storage']}
      onAccept={onAccept}
      settling={{ state: { state: 'undecided' }, onDefer: jest.fn(), onClear: jest.fn() }}
    />,
  );
  return onAccept;
}

const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const open = () => press('Adjust boundaries');
const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement;

describe('curation split card and modal', () => {
  it('lists each part with its lines, naming a dropped range [unit]', () => {
    show([part(1, 'Nas'), part(4, 'Old', true)]);
    expect(screen.getByText('9,412 characters')).toBeTruthy();
    expect(screen.getByText('lines 1–3')).toBeTruthy();
    expect(screen.getByText('Dropped')).toBeTruthy();
    expect(screen.getByText('lines 4–4')).toBeTruthy();
  });

  it('does not render the line editor before it is asked for [unit]', () => {
    show();
    expect(screen.queryByText('four drives')).toBeNull();
    open();
    expect(screen.getByText('four drives')).toBeTruthy();
  });

  it('records the parts on Save and accept [unit]', () => {
    const onAccept = show();
    open();
    press('Move boundary at line 3 up');
    press('Save and accept');
    expect(onAccept).toHaveBeenCalledWith([
      { start: 1, end: 1, title: 'Nas', type: 'entity', tags: [] },
      { start: 2, end: 4, title: 'Disks', type: 'entity', tags: [] },
    ]);
  });

  it('cannot accept a split of one part [unit]', () => {
    show([part(1, 'Nas')]);
    open();
    expect(button('Save and accept').disabled).toBe(true);
  });

  it('records nothing on Cancel, and starts over when reopened [unit]', () => {
    const onAccept = show();
    open();
    press('Move boundary at line 3 up');
    press('Cancel');
    open();
    expect(onAccept).not.toHaveBeenCalled();
    expect(button('Move boundary at line 3 up')).toBeTruthy();
  });

  it('locks the boundaries and saving while a part is being edited [unit]', () => {
    show();
    open();
    press('Edit Nas');
    for (const name of [
      'Move boundary at line 3 up',
      'Move boundary at line 3 down',
      'Merge at line 3',
      'Split at line 2',
      'Save and accept',
      'Edit Disks',
    ]) {
      expect([name, button(name).disabled]).toEqual([name, true]);
    }
  });

  it('applies a part form to the draft without accepting it [unit]', () => {
    const onAccept = show();
    open();
    press('Edit Disks');
    fireEvent.input(screen.getByLabelText('Name'), { target: { value: 'Storage' } });
    press('Save');
    expect(button('Edit Storage')).toBeTruthy();
    expect(onAccept).not.toHaveBeenCalled();
  });
});
