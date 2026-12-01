import { fireEvent, render, screen, waitFor, cleanup } from '@testing-library/preact';
import {
  EvalExportForm,
  ExportEvalAction,
  evalExportTarget,
  toExportRequest,
  type ExportDraft,
} from '@/components/eval-export-dialog';
import type { EvalExportPreview } from '@/services/eval-export-api';

const preview = (over: Partial<EvalExportPreview> = {}): EvalExportPreview => ({
  turns: [{ user: 'hi' }],
  finalAssistantText: 'hello',
  suggestedToolCalls: [{ name: 'shell_exec', args: {} }],
  allowedTypes: ['tool-call', 'llm-judge', 'deterministic'],
  incomplete: false,
  redactions: [],
  defaultId: 'thread-abc12345-2',
  defaultName: 'hi',
  ...over,
});

const draft = (over: Partial<ExportDraft> = {}): ExportDraft => ({
  type: 'llm-judge',
  id: 'x',
  name: 'n',
  purpose: 'p',
  tool: '',
  rubric: 'r',
  match: 'contains',
  expected: '',
  ...over,
});

afterEach(() => {
  cleanup();
  evalExportTarget.value = null;
});

describe('toExportRequest', () => {
  it('returns null while purpose is blank so no placeholder can be exported [unit]', () => {
    expect(toExportRequest(2, draft({ purpose: '  ' }))).toBeNull();
  });

  it('returns null while the type-specific expected outcome is blank [unit]', () => {
    expect(toExportRequest(2, draft({ type: 'llm-judge', rubric: '' }))).toBeNull();
    expect(toExportRequest(2, draft({ type: 'tool-call', tool: '' }))).toBeNull();
    expect(toExportRequest(2, draft({ type: 'deterministic', expected: '' }))).toBeNull();
  });

  it('builds a request carrying only the fields of the chosen type [unit]', () => {
    expect(toExportRequest(2, draft({ type: 'tool-sequence', tool: '!rm' }))).toEqual({
      seq: 2,
      id: 'x',
      name: 'n',
      purpose: 'p',
      type: 'tool-sequence',
      tool: '!rm',
    });
  });
});

describe('EvalExportForm', () => {
  const renderForm = (p = preview()) =>
    render(<EvalExportForm threadId="thread-abc12345" seq={2} preview={p} onDone={() => {}} />);

  it('offers only the scenario types the history can express [unit]', () => {
    renderForm(preview({ allowedTypes: ['tool-sequence', 'llm-judge', 'deterministic'] }));
    const options = screen.getAllByRole('option').map((o) => o.textContent);
    expect(options).toEqual(expect.arrayContaining(['Tool sequence', 'LLM judge']));
    expect(options).not.toContain('Tool call');
  });

  it('keeps Download disabled until the expected outcome is filled in [unit]', async () => {
    renderForm(preview({ allowedTypes: ['llm-judge', 'deterministic'] }));
    expect(screen.getByRole('button', { name: 'Download' })).toBeDisabled();
    fireEvent.input(screen.getByLabelText(/Rubric/), { target: { value: 'answers politely' } });
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Download' })).not.toBeDisabled(),
    );
  });

  it('switches the expected-outcome fields with the chosen type [unit]', async () => {
    renderForm(preview({ allowedTypes: ['llm-judge', 'deterministic'] }));
    expect(screen.getByLabelText(/Rubric/)).toBeInTheDocument();
    const select = screen.getByLabelText(/Scenario type/) as HTMLSelectElement;
    select.value = 'deterministic';
    fireEvent.input(select);
    expect(await screen.findByLabelText(/Expected text/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Rubric/)).not.toBeInTheDocument();
  });

  it('shows a warning when the source is incomplete [unit]', () => {
    renderForm(
      preview({ incomplete: true, incompleteReason: 'tool call "x" has no recorded result' }),
    );
    expect(screen.getByRole('alert')).toHaveTextContent('no recorded result');
  });

  it('reports what was redacted and labels the check best-effort [unit]', () => {
    renderForm(preview({ redactions: [{ kind: 'api-key', path: 'turns[0].user' }] }));
    const note = screen.getByTestId('eval-export-redactions');
    expect(note).toHaveTextContent('1 credential-like value(s)');
    expect(note).toHaveTextContent('best-effort');
  });

  it('downloads the YAML the API returns [unit]', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      text: async () => 'suite: {}\n',
    }) as unknown as typeof fetch;
    const created = jest.fn(() => 'blob:x');
    URL.createObjectURL = created;
    URL.revokeObjectURL = jest.fn();
    const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    renderForm(preview({ allowedTypes: ['llm-judge'] }));
    fireEvent.input(screen.getByLabelText(/Rubric/), { target: { value: 'r' } });
    fireEvent.click(screen.getByRole('button', { name: 'Download' }));

    await waitFor(() => expect(click).toHaveBeenCalled());
    click.mockRestore();
  });
});

describe('ExportEvalAction', () => {
  it('opens the dialog for its own thread and seq [unit]', () => {
    render(<ExportEvalAction threadId="t1" seq={7} />);
    fireEvent.click(screen.getByRole('button', { name: 'Export as eval case' }));
    expect(evalExportTarget.value).toEqual({ threadId: 't1', seq: 7 });
  });
});
