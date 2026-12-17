import {
  caseProblem,
  newCase,
  withCheckAdded,
  withCheckRemoved,
  withCheckValue,
  withStatements,
} from '@/components/skill-evals/eval-case-state';

const filled = () => withStatements({ ...newCase(), prompt: 'Summarise this' }, 'Is short');

describe('skill eval case state', () => {
  it('splits Statements one per line and drops blank lines', () => {
    expect(withStatements(newCase(), ' Is short \n\n Is polite ').assertions).toEqual([
      'Is short',
      'Is polite',
    ]);
  });

  it('keeps an old string-only case valid as Statements', () => {
    const legacy = { id: 1, prompt: 'p', expected_output: '', assertions: ['Says hi'] };
    expect(caseProblem(legacy)).toBeNull();
  });

  it('asks for a prompt and for something to check', () => {
    expect(caseProblem(newCase())).toBe('Write what the user says.');
    expect(caseProblem({ ...newCase(), prompt: 'p' })).toBe(
      'Add at least one thing the response should do.',
    );
  });

  it('a typed check alone is enough, and a blank one is a problem', () => {
    const c = withCheckAdded({ ...newCase(), prompt: 'p' }, 'calls_tool');
    expect(caseProblem(c)).toBe('A check is empty.');
    expect(caseProblem(withCheckValue(c, 0, 'wiki_search'))).toBeNull();
    expect(withCheckValue(c, 0, 'wiki_search').checks).toEqual([
      { kind: 'calls_tool', tool: 'wiki_search' },
    ]);
  });

  it('rejects a pattern that is not a valid regular expression', () => {
    const c = withCheckValue(withCheckAdded(filled(), 'matches'), 0, '(');
    expect(caseProblem(c)).toBe('A pattern is not a valid regular expression.');
    expect(caseProblem(withCheckValue(c, 0, '^ok$'))).toBeNull();
  });

  it('removing the last check drops the checks field so old files stay untouched', () => {
    const c = withCheckRemoved(withCheckAdded(filled(), 'contains'), 0);
    expect('checks' in c).toBe(false);
  });
});
