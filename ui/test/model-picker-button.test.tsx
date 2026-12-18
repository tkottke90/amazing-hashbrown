import { fireEvent, render, screen } from '@testing-library/preact';

jest.mock('preact-iso', () => ({
  useLocation: () => ({ url: '/', path: '/', query: {}, route: jest.fn() }),
}));

import { ModelPickerButton } from '@/components/model-picker-button';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { favoriteModels, providers } from '@/hooks/use-providers';

function firePointerDown(element: Element) {
  fireEvent(element, new MouseEvent('PointerDown', { bubbles: true, cancelable: true, button: 0 }));
}

beforeEach(() => {
  providers.value = [
    {
      name: 'local',
      type: 'ollama',
      maxConcurrency: 1,
      models: [{ id: 'qwen3' }, { id: 'llama3' }],
    },
  ];
  favoriteModels.value = [{ provider: 'local', model: 'llama3' }];
});

describe('ModelPickerButton', () => {
  it('shows what is chosen on the button [unit]', () => {
    render(
      <ModelPickerButton
        id="m"
        label="qwen3 · local"
        active={{ provider: 'local', model: 'qwen3' }}
        onSelect={jest.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: /qwen3 · local/ })).toBeInTheDocument();
  });

  it('lists Favorites at the top so a favourite is one click away [unit]', async () => {
    const onSelect = jest.fn();
    render(<ModelPickerButton id="m" label="Choose" active={null} onSelect={onSelect} />);
    firePointerDown(screen.getByRole('button', { name: /Choose/ }));
    expect(await screen.findByText('Favorites')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: /local \/ llama3/ }));
    expect(onSelect).toHaveBeenCalledWith('local', 'llama3');
  });

  it('puts extra items above Favorites for choices that are not a model [unit]', async () => {
    const onNone = jest.fn();
    render(
      <ModelPickerButton
        id="m"
        label="Judge"
        active={null}
        onSelect={jest.fn()}
        leading={<DropdownMenuItem onSelect={onNone}>No judge</DropdownMenuItem>}
      />,
    );
    firePointerDown(screen.getByRole('button', { name: /Judge/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'No judge' }));
    expect(onNone).toHaveBeenCalled();
  });
});
