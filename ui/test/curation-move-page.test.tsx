import { fireEvent, render, screen, waitFor } from '@testing-library/preact';

import { cardState } from '../src/pages/curation/cards';
import { addInstruction, withAction } from '../src/pages/curation/draft';
import { MovePage } from '../src/pages/curation/move-page';
import type { CurationAction, CurationItem } from '../src/services/curation-api';

jest.mock('../src/services/curation-api', () => ({
  fetchMoveTargets: () =>
    Promise.resolve({
      targets: [
        { wikiId: 'homelab', unknownTags: ['nas', 'junk'], problem: null },
        { wikiId: 'work', unknownTags: [], problem: 'entities/nas.md already exists.' },
      ],
    }),
}));

const MOVE: CurationAction = { type: 'move', to: 'homelab', dropTags: [] };

async function pick(wiki: string, blocked = false) {
  const onMove = jest.fn();
  render(<MovePage itemId="a" name="entities/nas.md" blocked={blocked} onMove={onMove} />);
  const select = (await screen.findByLabelText('Move to wiki')) as HTMLSelectElement;
  if (!blocked) {
    // fireEvent.change sends `input` once preact/compat is loaded.
    select.value = wiki;
    fireEvent(select, new Event('change', { bubbles: true }));
    await screen.findByRole('button', { name: 'Cancel' });
  }
  return { onMove, select };
}

const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

describe('curation move to another wiki', () => {
  it('records the move with the tags left unticked [unit]', async () => {
    const { onMove } = await pick('homelab');
    expect(onMove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('checkbox', { name: 'junk' }));
    press('Move');
    expect(onMove).toHaveBeenCalledWith({ type: 'move', to: 'homelab', dropTags: ['junk'] });
  });

  it('records nothing on Cancel [unit]', async () => {
    const { onMove } = await pick('homelab');
    press('Cancel');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Move' })).toBeNull());
    expect(onMove).not.toHaveBeenCalled();
  });

  it('cannot move onto a page already there [unit]', async () => {
    await pick('work');
    expect(screen.getByText(/already exists/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Move' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('is off while instructions wait, and says why [unit]', async () => {
    const { select } = await pick('homelab', true);
    expect(select.disabled).toBe(true);
    expect(screen.getByText(/instructions/)).toBeTruthy();
  });

  it('stands alone, and settles every card [unit]', () => {
    expect(withAction([{ type: 'add_to_index' }], MOVE)).toEqual([MOVE]);
    expect(withAction([MOVE], { type: 'add_to_index' })).toEqual([{ type: 'add_to_index' }]);
    expect(addInstruction({ kind: 'accept', actions: [MOVE] }, 'x')).toEqual({
      kind: 'accept',
      actions: [],
      instructions: { texts: ['x'] },
    });
    const finding = { check: 'index', message: 'm' };
    const item = { findings: [finding], decision: { kind: 'accept', actions: [MOVE] } };
    expect(cardState(item as unknown as CurationItem, { key: 'index:m', finding })).toEqual({
      state: 'accept',
      headline: 'Move to homelab',
    });
  });
});
