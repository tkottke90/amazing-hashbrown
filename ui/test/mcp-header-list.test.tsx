import { fireEvent, render, screen } from '@testing-library/preact';
import { McpHeaderList } from '@/pages/settings/mcp-header-list';

function setup(value: Record<string, string> = {}, bearerHeaders: string[] = []) {
  const onChange = jest.fn();
  const onError = jest.fn();
  render(
    <McpHeaderList
      value={value}
      bearerHeaders={bearerHeaders}
      onChange={onChange}
      onError={onError}
      error={null}
    />,
  );
  return { onChange, onError };
}

const addButton = () => screen.getByRole('button', { name: 'Add Authorization' });
const tokenInput = () => screen.getByLabelText('Bearer token');
const typeToken = (value: string) => fireEvent.input(tokenInput(), { target: { value } });

describe('McpHeaderList', () => {
  it('adds the Bearer prefix for the user', () => {
    const { onChange } = setup();
    fireEvent.click(addButton());
    typeToken('abc123');
    expect(onChange).toHaveBeenLastCalledWith({ Authorization: 'Bearer abc123' });
  });

  it('strips a pasted Bearer prefix', () => {
    const { onChange } = setup();
    fireEvent.click(addButton());
    typeToken('bearer abc123');
    expect(onChange).toHaveBeenLastCalledWith({ Authorization: 'Bearer abc123' });
  });

  it('keeps a stored token by sending the mask back, under its stored name', () => {
    const { onChange } = setup({ authorization: '****', 'X-Id': '****' }, ['authorization']);
    fireEvent.input(screen.getByLabelText('value 1'), { target: { value: 'new' } });
    expect(onChange).toHaveBeenLastCalledWith({ 'X-Id': 'new', authorization: '****' });
    expect(addButton()).toBeDisabled();
  });

  it('leaves a non-bearer Authorization header as a generic row', () => {
    setup({ Authorization: '****' });
    expect(screen.queryByLabelText('Bearer token')).not.toBeInTheDocument();
    expect(addButton()).toBeDisabled();
  });

  it('reports an empty token', () => {
    const { onError } = setup();
    fireEvent.click(addButton());
    expect(onError).toHaveBeenLastCalledWith(expect.stringContaining('Enter a token'));
  });

  it('reports Authorization set twice', () => {
    const { onError } = setup();
    fireEvent.click(addButton());
    typeToken('abc');
    fireEvent.click(screen.getByRole('button', { name: 'Add header' }));
    fireEvent.input(screen.getByLabelText('Header-Name 1'), {
      target: { value: 'authorization' },
    });
    expect(onError).toHaveBeenLastCalledWith(expect.stringContaining('twice'));
  });

  it('removes the row and its header', () => {
    const { onChange } = setup({ Authorization: '****' }, ['Authorization']);
    fireEvent.click(screen.getByRole('button', { name: 'Remove Authorization' }));
    expect(onChange).toHaveBeenLastCalledWith({});
  });
});
