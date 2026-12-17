import { signal } from '@preact/signals';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/preact';

jest.mock('@/services/skill-eval-cases');
jest.mock('@/hooks/use-skills-panel', () => {
  return { skillList: signal([{ name: 'create-skill' }, { name: 'mine' }]), loadSkills: jest.fn() };
});

import { AddToSkillEvalsForm, draftCaseFromPreview } from '@/components/add-to-skill-evals-dialog';
import * as service from '@/services/skill-eval-cases';
import type { EvalExportPreview } from '@/services/eval-export-api';

const cases = service as jest.Mocked<typeof service>;

const preview = (o: Partial<EvalExportPreview> = {}): EvalExportPreview => ({
  turns: [
    { user: 'first' },
    { tool: 'wiki_search', args: {}, result: 'x' },
    { user: 'Summarise [REDACTED]' },
  ],
  finalAssistantText: 'Here is the summary.',
  suggestedToolCalls: [],
  allowedTypes: ['llm-judge'],
  incomplete: false,
  redactions: [],
  defaultId: 'd',
  defaultName: 'n',
  ...o,
});

describe('draftCaseFromPreview', () => {
  it('uses the last user message as the prompt and the response as a good answer', () => {
    const c = draftCaseFromPreview(preview());
    expect(c.prompt).toBe('Summarise [REDACTED]');
    expect(c.expected_output).toBe('Here is the summary.');
    expect(c.assertions).toEqual([]);
  });

  it('leaves the prompt blank when the thread has no user turn', () => {
    expect(draftCaseFromPreview(preview({ turns: [] })).prompt).toBe('');
  });
});

describe('AddToSkillEvalsForm', () => {
  beforeEach(() => jest.clearAllMocks());

  it('needs a skill and something to check before it can add', () => {
    render(<AddToSkillEvalsForm preview={preview()} onDone={() => {}} />);
    expect(screen.getByRole('button', { name: 'Add case' })).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent('Add at least one thing');
  });

  it('writes the case into the chosen skill, then closes', async () => {
    cases.addCaseToSkill.mockResolvedValue();
    const onDone = jest.fn();
    render(<AddToSkillEvalsForm preview={preview()} onDone={onDone} />);

    const select = screen.getByLabelText('Skill') as HTMLSelectElement;
    select.value = 'mine';
    act(() => {
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const statements = screen.getByLabelText(/The response should/) as HTMLTextAreaElement;
    statements.value = 'Is short';
    act(() => {
      statements.dispatchEvent(new Event('input', { bubbles: true }));
    });

    fireEvent.click(screen.getByRole('button', { name: 'Add case' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    const [skill, saved] = cases.addCaseToSkill.mock.calls[0]!;
    expect(skill).toBe('mine');
    expect(saved).toMatchObject({
      prompt: 'Summarise [REDACTED]',
      expected_output: 'Here is the summary.',
      assertions: ['Is short'],
    });
  });

  it('shows why a write failed and stays open', async () => {
    cases.addCaseToSkill.mockRejectedValue(new Error('Skill not found'));
    const onDone = jest.fn();
    render(<AddToSkillEvalsForm preview={preview()} onDone={onDone} />);
    const select = screen.getByLabelText('Skill') as HTMLSelectElement;
    select.value = 'mine';
    act(() => {
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const statements = screen.getByLabelText(/The response should/) as HTMLTextAreaElement;
    statements.value = 'x';
    act(() => {
      statements.dispatchEvent(new Event('input', { bubbles: true }));
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add case' }));
    expect(await screen.findByText('Skill not found')).toBeInTheDocument();
    expect(onDone).not.toHaveBeenCalled();
  });
});
