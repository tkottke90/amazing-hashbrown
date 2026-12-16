import { render, screen, fireEvent, waitFor, within } from '@testing-library/preact';

const mockFetchInbox = jest.fn();
const mockApiArchiveTask = jest.fn();
const mockApiUnarchiveTask = jest.fn();
jest.mock('@/services/tasks-api', () => ({
  ...jest.requireActual('@/services/tasks-api'),
  fetchInbox: (...args: unknown[]) => mockFetchInbox(...args),
  archiveTask: (...args: unknown[]) => mockApiArchiveTask(...args),
  unarchiveTask: (...args: unknown[]) => mockApiUnarchiveTask(...args),
}));
jest.mock('preact-iso', () => ({
  ...jest.requireActual('preact-iso'),
  useLocation: () => ({ url: '/inbox', path: '/inbox', query: {}, route: jest.fn() }),
}));

import { InboxView } from '@/pages/inbox';
import { ThemeProvider } from '@/hooks/use-theme';
import { boardTask } from './fixtures/board-task';
import { workspaces } from '@/hooks/use-workspaces';
import { inboxTasks } from '@/hooks/use-inbox';
import type { Workspace } from '@/services/workspaces-api';

function renderInbox() {
  return render(
    <ThemeProvider>
      <InboxView />
    </ThemeProvider>,
  );
}

describe('InboxView — archiving', () => {
  beforeEach(() => {
    mockFetchInbox.mockReset();
    mockApiArchiveTask.mockReset();
    mockApiUnarchiveTask.mockReset();
    mockFetchInbox.mockResolvedValue([]);
    inboxTasks.value = [];
  });

  it('requests the normal (decluttered) fetch by default, with Show Archived off [unit]', async () => {
    renderInbox();

    await waitFor(() => expect(mockFetchInbox).toHaveBeenCalledWith({ showArchived: false }));
    expect(screen.getByTestId('inbox-show-archived')).toHaveAttribute('aria-checked', 'false');
  });

  it('re-fetches with showArchived: true when the toggle is switched on [unit]', async () => {
    renderInbox();
    await waitFor(() => expect(mockFetchInbox).toHaveBeenCalled());

    fireEvent.click(screen.getByTestId('inbox-show-archived'));

    await waitFor(() => expect(mockFetchInbox).toHaveBeenCalledWith({ showArchived: true }));
  });

  it('shows an Archived badge and an Unarchive action for an archived Done-lane task [unit]', async () => {
    mockFetchInbox.mockResolvedValue([
      boardTask(
        {
          id: 'a',
          title: 'Audit old server',
          workspaceId: null,
          status: 'done',
          archivedAt: '2026-10-21T00:00:00.000Z',
        },
        { lane: 'done' },
      ),
    ]);
    renderInbox();

    const row = await screen.findByTestId('inbox-task-row');
    expect(within(row).getByText('Archived')).toBeInTheDocument();
    expect(within(row).getByTestId('inbox-task-archive-toggle')).toHaveAttribute(
      'title',
      'Unarchive',
    );
  });

  it('offers Archive for a non-archived Done-lane task, without opening its drawer [unit]', async () => {
    mockApiArchiveTask.mockResolvedValue(
      boardTask(
        { id: 'a', title: 'Audit old server', workspaceId: null, status: 'done' },
        { lane: 'done' },
      ),
    );
    mockFetchInbox.mockResolvedValue([
      boardTask(
        { id: 'a', title: 'Audit old server', workspaceId: null, status: 'done' },
        { lane: 'done' },
      ),
    ]);
    renderInbox();
    const row = await screen.findByTestId('inbox-task-row');

    fireEvent.click(within(row).getByTestId('inbox-task-archive-toggle'));

    await waitFor(() => expect(mockApiArchiveTask).toHaveBeenCalledWith('a'));
    // Every TaskDrawer's dialog stays mounted (just hidden) while closed, so
    // the meaningful check is that it never opened — not that it vanished.
    expect(document.querySelector('dialog[open]')).not.toBeInTheDocument();
  });

  it('shows no archive action for a task outside the Done lane [unit]', async () => {
    mockFetchInbox.mockResolvedValue([
      boardTask(
        { id: 'a', title: 'Set up SMTP', workspaceId: null, status: 'pending' },
        { lane: 'backlog' },
      ),
    ]);
    renderInbox();

    const row = await screen.findByTestId('inbox-task-row');
    expect(within(row).queryByTestId('inbox-task-archive-toggle')).not.toBeInTheDocument();
  });
});

describe('InboxView — needs-you rows', () => {
  beforeEach(() => {
    mockFetchInbox.mockReset();
    // The Inbox list is a module-level signal; start each test from empty.
    inboxTasks.value = [];
  });

  it('shows the owning workspace and why a workspace task needs the user [unit]', async () => {
    workspaces.value = [{ id: 'w1', name: 'Home Lab' } as Workspace];
    mockFetchInbox.mockResolvedValue([
      {
        ...boardTask(
          {
            id: 'a',
            title: 'Approve firewall change',
            workspaceId: 'w1',
            status: 'waiting_on_user',
          },
          {
            lane: 'attention',
            reason: { kind: 'waiting_on_user', question: 'Ok?', choices: [], allowFreeText: true },
          },
        ),
        needsYou: true,
      },
    ]);
    renderInbox();

    const row = await screen.findByTestId('inbox-task-row');
    expect(within(row).getByTestId('inbox-task-workspace')).toHaveTextContent('Home Lab');
    expect(within(row).getByTestId('inbox-task-reason')).toHaveTextContent(
      'Waiting on your answer',
    );
  });

  it('shows a dash for workspace and reason on a workspaceless task that needs nothing [unit]', async () => {
    mockFetchInbox.mockResolvedValue([
      {
        ...boardTask(
          { id: 'b', title: 'Rotate keys', workspaceId: null, status: 'running' },
          {
            lane: 'queue',
          },
        ),
        needsYou: false,
      },
    ]);
    renderInbox();

    const row = await screen.findByTestId('inbox-task-row');
    expect(within(row).getByTestId('inbox-task-workspace')).toHaveTextContent('—');
    expect(within(row).getByTestId('inbox-task-reason')).toHaveTextContent('—');
  });
});
