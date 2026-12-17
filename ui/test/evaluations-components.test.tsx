import { fireEvent, render, screen } from '@testing-library/preact';
import { RecommendationPill } from '@/components/evaluations/recommendation-pill';
import { SetupDifferences } from '@/components/evaluations/setup-differences';
import { TrialDots } from '@/components/evaluations/trial-dots';
import { VerdictPill } from '@/components/evaluations/verdict-pill';
import { formatDuration, formatPercent, formatUsd } from '@/components/evaluations/labels';

describe('VerdictPill', () => {
  it.each([
    ['works_well', 'Works well'],
    ['unreliable', 'Unreliable'],
    ['doesnt_work', "Doesn't work"],
    ['not_assessed', 'Not assessed'],
  ] as const)('labels %s as %s', (verdict, label) => {
    render(<VerdictPill verdict={verdict} />);
    expect(screen.getByText(label)).toHaveAttribute('data-verdict', verdict);
  });
});

describe('RecommendationPill', () => {
  it('names the role', () => {
    render(<RecommendationPill recommendation="sub_agent" />);
    expect(screen.getByText('Sub-agent')).toBeInTheDocument();
  });

  it('says no recommendation yet rather than guessing', () => {
    render(<RecommendationPill recommendation={null} />);
    expect(screen.getByText('No recommendation yet')).toBeInTheDocument();
  });
});

describe('TrialDots', () => {
  const trials = [
    { trialNumber: 1, result: 'passed' as const },
    { trialNumber: 2, result: 'errored' as const, errorKind: 'timed_out' as const },
  ];

  it('labels each try, and says when one timed out', () => {
    render(<TrialDots trials={trials} />);
    expect(screen.getByLabelText('Try 1: passed')).toBeInTheDocument();
    expect(screen.getByLabelText('Try 2: errored (timed out)')).toBeInTheDocument();
  });

  it('is not clickable without a handler, and reports the picked try with one', () => {
    const { rerender } = render(<TrialDots trials={trials} />);
    expect(screen.getByLabelText('Try 1: passed')).toBeDisabled();
    const onSelect = jest.fn();
    rerender(<TrialDots trials={trials} onSelect={onSelect} />);
    fireEvent.click(screen.getByLabelText('Try 1: passed'));
    expect(onSelect).toHaveBeenCalledWith(trials[0]);
  });
});

describe('SetupDifferences', () => {
  it('lists what changed, showing unset values as not set', () => {
    render(
      <SetupDifferences
        differences={[
          { field: 'temperature', a: 0.2, b: null },
          { field: 'model', a: 'x', b: 'y' },
        ]}
      />,
    );
    expect(screen.getByText('Temperature')).toBeInTheDocument();
    expect(screen.getByText(/not set/)).toBeInTheDocument();
  });

  it('says the setup is identical when nothing differs', () => {
    render(<SetupDifferences differences={[]} />);
    expect(screen.getByText('The setup is identical.')).toBeInTheDocument();
  });
});

describe('formatting', () => {
  it('formats percentages, durations and dollars', () => {
    expect(formatPercent(0.756)).toBe('76%');
    expect(formatPercent(null)).toBe('No score');
    expect(formatDuration(20_000)).toBe('under a minute');
    expect(formatDuration(12 * 60_000)).toBe('12 min');
    expect(formatDuration(95 * 60_000)).toBe('1 h 35 min');
    expect(formatUsd(0.001)).toBe('<$0.01');
    expect(formatUsd(1.234)).toBe('$1.23');
  });
});
