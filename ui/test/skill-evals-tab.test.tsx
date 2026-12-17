import { act, fireEvent, render, screen, waitFor } from '@testing-library/preact';

jest.mock('preact-iso', () => ({ useLocation: () => ({ route: jest.fn(), query: {} }) }));
jest.mock('@/services/evaluations-api');
jest.mock('@/hooks/use-skills-panel');
jest.mock('@/pages/evaluations/check-model-card', () => ({
  CheckModelCard: ({ scope }: { scope: unknown }) => (
    <div data-testid="run-card">{JSON.stringify(scope)}</div>
  ),
}));

import { SkillEvalsTab } from '@/pages/settings/skill-evals-tab';
import * as evalApi from '@/services/evaluations-api';
import * as panel from '@/hooks/use-skills-panel';
import { RequestError } from '@/utils/fetch.utils';

const api = evalApi as jest.Mocked<typeof evalApi>;
const skills = panel as jest.Mocked<typeof panel>;

const userCase = { id: 'c1', prompt: 'Summarise', expected_output: '', assertions: ['Is short'] };

beforeEach(() => {
  jest.clearAllMocks();
  api.listCustomCases.mockRejectedValue(
    new RequestError('no', 409, undefined, 'not_builtin_skill'),
  );
  skills.loadEvalsAction.mockResolvedValue({ skill_name: 's', evals: [userCase] });
  skills.saveEvalsAction.mockResolvedValue(true);
});

function type(el: HTMLElement, value: string) {
  (el as HTMLTextAreaElement).value = value;
  act(() => {
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('SkillEvalsTab', () => {
  it('runs a user skill against its own cases once saved', async () => {
    render(<SkillEvalsTab skillName="s" />);
    expect(await screen.findByTestId('run-card')).toHaveTextContent(
      '{"kind":"skill","skill":"s","custom":false}',
    );
  });

  it('asks for a save before running edited cases', async () => {
    render(<SkillEvalsTab skillName="s" />);
    type(await screen.findByLabelText('What the user says'), 'Summarise this too');
    expect(screen.getByTestId('run-blocked')).toHaveTextContent('Save your changes');
    expect(screen.queryByTestId('run-card')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(skills.saveEvalsAction).toHaveBeenCalled());
    expect(skills.saveEvalsAction.mock.calls[0]![1].evals[0]!.prompt).toBe('Summarise this too');
    expect(await screen.findByTestId('run-card')).toBeInTheDocument();
  });

  it('will not save a case that checks nothing', async () => {
    render(<SkillEvalsTab skillName="s" />);
    fireEvent.click(await screen.findByRole('button', { name: '+ Add case' }));
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(screen.getAllByRole('alert')[0]).toHaveTextContent('Write what the user says.');
  });

  it("shows a built-in skill's shipped cases read-only above its custom ones", async () => {
    api.listCustomCases.mockResolvedValue([]);
    skills.loadEvalsAction.mockResolvedValue({
      skill_name: 's',
      evals: [{ id: 1, prompt: 'Shipped prompt', expected_output: '' }],
    });
    render(<SkillEvalsTab skillName="s" />);
    expect(await screen.findByTestId('shipped-evals')).toHaveTextContent('Shipped prompt');
    expect(screen.queryByLabelText('What the user says')).not.toBeInTheDocument();
  });

  it("saves a built-in skill's custom case through the custom-cases route", async () => {
    api.listCustomCases.mockResolvedValue([]);
    skills.loadEvalsAction.mockResolvedValue({ skill_name: 's', evals: [] });
    api.saveCustomCase.mockResolvedValue(userCase);
    render(<SkillEvalsTab skillName="s" />);
    fireEvent.click(await screen.findByRole('button', { name: '+ Add case' }));
    type(screen.getByLabelText('What the user says'), 'Do it');
    type(screen.getByLabelText(/The response should/), 'Does it');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.saveCustomCase).toHaveBeenCalled());
    expect(api.saveCustomCase.mock.calls[0]![0]).toBe('s');
    expect(skills.saveEvalsAction).not.toHaveBeenCalled();
  });

  it('deletes a removed custom case', async () => {
    api.listCustomCases.mockResolvedValue([userCase]);
    skills.loadEvalsAction.mockResolvedValue({ skill_name: 's', evals: [] });
    api.deleteCustomCase.mockResolvedValue({ deleted: true });
    render(<SkillEvalsTab skillName="s" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.deleteCustomCase).toHaveBeenCalledWith('s', 'c1'));
  });
});
