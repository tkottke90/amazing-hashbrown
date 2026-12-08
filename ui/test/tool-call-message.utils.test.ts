import { formatElapsed, resolveToolLabel } from '../src/components/tool-call-message.utils';

describe('formatElapsed', () => {
  it.each([
    [0, '0s'],
    [999, '0s'],
    [59_000, '59s'],
    [60_000, '1m 00s'],
    [65_000, '1m 05s'],
    [3_599_000, '59m 59s'],
    [3_600_000, '1h 00m'],
    [3_960_000, '1h 06m'],
    [-5_000, '0s'],
  ])('formats %ims as %s [unit]', (ms, expected) => {
    expect(formatElapsed(ms)).toBe(expected);
  });
});

describe('resolveToolLabel', () => {
  it('uses the reason for shell_exec so the header says what the call is doing [unit]', () => {
    expect(resolveToolLabel('shell_exec', { command: 'ls', reason: ' list files ' })).toBe(
      'list files',
    );
  });

  it.each([
    ['missing', {}],
    ['empty', { reason: '' }],
    ['whitespace-only', { reason: '   ' }],
    ['non-string', { reason: 42 }],
  ])('falls back to the tool name when shell_exec reason is %s [unit]', (_n, inputs) => {
    expect(resolveToolLabel('shell_exec', inputs)).toBe('shell_exec');
  });

  it('leaves other tools showing their name even if they have a reason input [unit]', () => {
    expect(resolveToolLabel('get_weather', { reason: 'because' })).toBe('get_weather');
  });
});
