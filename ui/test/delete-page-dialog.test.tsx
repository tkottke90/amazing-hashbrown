import { fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { DeletePageDialog } from '@/pages/wiki/delete-page-dialog';

// The mocked dialog renders its content inline: the trigger is named
// "Delete page", the confirm button "Delete".
const confirm = () => screen.getByRole('button', { name: 'Delete' });

describe('DeletePageDialog', () => {
  it('deletes only when confirmed', async () => {
    const onConfirm = jest.fn().mockResolvedValue(undefined);
    render(<DeletePageDialog title="Old NAS" onConfirm={onConfirm} />);

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onConfirm).not.toHaveBeenCalled();

    fireEvent.click(confirm());
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
  });

  it('shows why a delete failed', async () => {
    const onConfirm = jest.fn().mockRejectedValue(new Error('Wiki is archived'));
    render(<DeletePageDialog title="Old NAS" onConfirm={onConfirm} />);

    fireEvent.click(confirm());

    expect(await screen.findByRole('alert')).toHaveTextContent('Wiki is archived');
  });
});
