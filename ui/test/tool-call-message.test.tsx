import { act, fireEvent, render, screen } from '@testing-library/preact';
import { ToolCallMessage } from '../src/components/tool-call-message';
import type { ToolCallThreadMessage } from '../src/types/thread-message';

const T0 = 1_700_000_000_000;

function msg(overrides: Partial<ToolCallThreadMessage> = {}): ToolCallThreadMessage {
  return {
    kind: 'tool_call',
    id: 'm1',
    toolCallId: 'tc1',
    toolName: 'shell_exec',
    inputs: { command: 'ls -la', reason: 'list the project files' },
    status: 'pending',
    startedAt: T0,
    ...overrides,
  };
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(T0);
});
afterEach(() => {
  jest.useRealTimers();
});

describe('ToolCallMessage', () => {
  it('shows the reason instead of shell_exec in the header [unit]', () => {
    render(<ToolCallMessage message={msg()} />);
    expect(screen.getByTestId('tool-call-label').textContent).toBe('list the project files');
  });

  it('shows the tool name for tools without a label resolver [unit]', () => {
    render(<ToolCallMessage message={msg({ toolName: 'get_weather', inputs: {} })} />);
    expect(screen.getByTestId('tool-call-label').textContent).toBe('get_weather');
  });

  it('counts up while pending [unit]', () => {
    render(<ToolCallMessage message={msg()} />);
    expect(screen.getByTestId('tool-call-elapsed').textContent).toBe('0s');
    act(() => {
      jest.advanceTimersByTime(3000);
    });
    expect(screen.getByTestId('tool-call-elapsed').textContent).toBe('3s');
  });

  it('freezes the duration once done [unit]', () => {
    render(
      <ToolCallMessage message={msg({ status: 'done', endedAt: T0 + 12_000, outputs: 'ok' })} />,
    );
    expect(screen.getByTestId('tool-call-elapsed').textContent).toBe('12s');
    act(() => {
      jest.advanceTimersByTime(30_000);
    });
    expect(screen.getByTestId('tool-call-elapsed').textContent).toBe('12s');
  });

  it('shows no timer when there is no start time (history-loaded rows) [unit]', () => {
    render(<ToolCallMessage message={msg({ status: 'done', startedAt: undefined })} />);
    expect(screen.queryByTestId('tool-call-elapsed')).toBeNull();
  });

  it('stops the shared interval once no node is pending [unit]', () => {
    const { rerender } = render(<ToolCallMessage message={msg()} />);
    expect(jest.getTimerCount()).toBe(1);
    rerender(<ToolCallMessage message={msg({ status: 'done', endedAt: T0 + 1000 })} />);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('uses a single interval for several pending nodes [unit]', () => {
    render(
      <>
        <ToolCallMessage message={msg({ toolCallId: 'a' })} />
        <ToolCallMessage message={msg({ toolCallId: 'b' })} />
      </>,
    );
    expect(jest.getTimerCount()).toBe(1);
  });

  it('shows the tool name in the expanded view since the header may not [unit]', () => {
    render(<ToolCallMessage message={msg()} />);
    fireEvent.click(screen.getByRole('button'));
    expect(screen.getByText('shell_exec')).toBeTruthy();
  });
});
