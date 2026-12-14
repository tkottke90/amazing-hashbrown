import { fireEvent, render, screen, waitFor } from '@testing-library/preact';

jest.mock('@/services/mcp-servers-api', () => ({
  fetchMcpServers: jest.fn(),
  createMcpServer: jest.fn(),
  patchMcpServer: jest.fn(),
  deleteMcpServer: jest.fn(),
  testNewMcpServer: jest.fn(),
  testExistingMcpServer: jest.fn(),
  setMcpToolDefaults: jest.fn(),
}));
jest.mock('@/services/tool-settings-api', () => ({ fetchToolSettings: jest.fn() }));
jest.mock('@/lib/toast', () => ({ showToast: jest.fn() }));

import { McpServersPanel } from '@/pages/settings/mcp-servers-panel';
import * as api from '@/services/mcp-servers-api';
import * as toolApi from '@/services/tool-settings-api';

const mockFetch = api.fetchMcpServers as jest.MockedFunction<typeof api.fetchMcpServers>;
const mockPatch = api.patchMcpServer as jest.MockedFunction<typeof api.patchMcpServer>;
const mockSetDefaults = api.setMcpToolDefaults as jest.MockedFunction<
  typeof api.setMcpToolDefaults
>;
const mockFetchTools = toolApi.fetchToolSettings as jest.MockedFunction<
  typeof toolApi.fetchToolSettings
>;
const mockDelete = api.deleteMcpServer as jest.MockedFunction<typeof api.deleteMcpServer>;
const mockTestExisting = api.testExistingMcpServer as jest.MockedFunction<
  typeof api.testExistingMcpServer
>;

const SERVER = {
  name: 'weather',
  config: { transport: 'stdio' as const, command: 'node', args: ['weather.js'], enabled: true },
};

describe('McpServersPanel', () => {
  const originalConfirm = global.confirm;

  beforeEach(() => {
    jest.clearAllMocks();
    mockFetch.mockResolvedValue([SERVER]);
    mockFetchTools.mockResolvedValue([]);
    global.confirm = jest.fn(() => true);
  });

  afterEach(() => {
    global.confirm = originalConfirm;
  });

  it('renders a row for each configured server with its transport badge', async () => {
    const { container } = render(<McpServersPanel />);
    await waitFor(() => expect(screen.queryByText('Loading…')).not.toBeInTheDocument());
    expect(screen.getByText('weather')).toBeInTheDocument();
    // A precise attribute selector rather than text matching: the mocked
    // Dialog always renders both the Add-server and this row's Edit-server
    // modal forms too, and their Transport selects also default to
    // displaying the text "stdio".
    expect(container.querySelector('[data-slot="mcp-server-row-transport"]')).toHaveTextContent(
      'stdio',
    );
  });

  it('shows empty state when no servers are configured', async () => {
    mockFetch.mockResolvedValue([]);
    render(<McpServersPanel />);
    await waitFor(() => expect(screen.getByText(/No MCP servers configured/)).toBeInTheDocument());
  });

  it('starts each row as "Not checked"', async () => {
    render(<McpServersPanel />);
    await waitFor(() => expect(screen.getByText('Not checked')).toBeInTheDocument());
  });

  it('toggling enabled calls patchMcpServer and refreshes', async () => {
    mockPatch.mockResolvedValue({
      ...SERVER,
      config: { ...SERVER.config, enabled: false },
    });
    render(<McpServersPanel />);
    await waitFor(() => expect(screen.queryByText('Loading…')).not.toBeInTheDocument());

    const toggle = screen.getByRole('switch', { name: 'Enable weather' });
    fireEvent.click(toggle);

    await waitFor(() => expect(mockPatch).toHaveBeenCalledWith('weather', { enabled: false }));
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('Check cycles the status badge through checking to connected', async () => {
    mockTestExisting.mockResolvedValue({
      tools: [
        { name: 'a', description: '' },
        { name: 'b', description: '' },
        { name: 'c', description: '' },
      ],
      resources: [],
      resourceTemplates: [],
    });
    render(<McpServersPanel />);
    await waitFor(() => expect(screen.queryByText('Loading…')).not.toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'Check' }));

    await waitFor(() => expect(screen.getByText('Connected — 3 tools')).toBeInTheDocument());
    expect(mockTestExisting).toHaveBeenCalledWith('weather', SERVER.config);
  });

  it('Check shows an error status when the probe fails', async () => {
    mockTestExisting.mockRejectedValue(new Error('connection refused'));
    render(<McpServersPanel />);
    await waitFor(() => expect(screen.queryByText('Loading…')).not.toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'Check' }));

    await waitFor(() => expect(screen.getByText(/Error: connection refused/)).toBeInTheDocument());
  });

  it('Remove asks for confirmation before deleting', async () => {
    mockDelete.mockResolvedValue(undefined);
    render(<McpServersPanel />);
    await waitFor(() => expect(screen.queryByText('Loading…')).not.toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));

    expect(global.confirm).toHaveBeenCalled();
    await waitFor(() => expect(mockDelete).toHaveBeenCalledWith('weather'));
  });

  it('Remove does not delete when confirmation is declined', async () => {
    global.confirm = jest.fn(() => false);
    render(<McpServersPanel />);
    await waitFor(() => expect(screen.queryByText('Loading…')).not.toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));

    expect(mockDelete).not.toHaveBeenCalled();
  });

  describe('tool defaults (enable/disable all)', () => {
    function mcpTool(name: string, enabled: boolean, server = 'weather'): toolApi.ToolSettingItem {
      return {
        toolId: `${server}:${name}`,
        name,
        description: '',
        category: 'mcp',
        alwaysOn: false,
        mcpServer: server,
        lastSeenAt: null,
        lastStatus: 'connected',
        enabled,
        defaultInclude: { chat: false, subAgent: false, autonomous: true },
        instructions: '',
      };
    }

    async function renderLoaded() {
      const view = render(<McpServersPanel />);
      await waitFor(() => expect(screen.queryByText('Loading…')).not.toBeInTheDocument());
      return view;
    }

    it("summarizes how many of the server's tools are enabled, ignoring other servers' tools", async () => {
      mockFetchTools.mockResolvedValue([
        mcpTool('a', true),
        mcpTool('b', false),
        mcpTool('c', false),
        mcpTool('x', true, 'other'),
      ]);
      await renderLoaded();
      expect(screen.getByTestId('mcp-server-tool-summary')).toHaveTextContent(
        '1 of 3 tools enabled',
      );
    });

    it('uses the singular when the server has exactly one tool [unit]', async () => {
      mockFetchTools.mockResolvedValue([mcpTool('a', true)]);
      await renderLoaded();
      expect(screen.getByTestId('mcp-server-tool-summary')).toHaveTextContent(
        '1 of 1 tool enabled',
      );
    });

    it('says when no tools have been discovered yet instead of showing 0 of 0 [unit]', async () => {
      await renderLoaded();
      expect(screen.getByTestId('mcp-server-tool-summary')).toHaveTextContent(
        'No tools discovered yet',
      );
    });

    it('flags a server whose new tools start disabled, so zero enabled tools does not look broken [unit]', async () => {
      mockFetch.mockResolvedValue([{ ...SERVER, toolDefault: { enabled: false } }]);
      await renderLoaded();
      expect(screen.getByTestId('mcp-server-tool-summary')).toHaveTextContent('New tools off');
    });

    it('Disable all confirms with the count of tools that will change, then resets overrides [unit]', async () => {
      mockFetchTools.mockResolvedValue([
        mcpTool('a', true),
        mcpTool('b', true),
        mcpTool('c', false),
      ]);
      mockSetDefaults.mockResolvedValue({ enabled: false, resetCount: 1 });
      await renderLoaded();

      fireEvent.click(screen.getByTestId('mcp-disable-all'));

      expect(global.confirm).toHaveBeenCalledWith(expect.stringContaining('Disable 2 tools'));
      await waitFor(() =>
        expect(mockSetDefaults).toHaveBeenCalledWith('weather', {
          enabled: false,
          resetOverrides: true,
        }),
      );
      // The panel reloads both lists afterwards.
      await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));
    });

    it('Enable all counts the disabled tools that will change [unit]', async () => {
      mockFetchTools.mockResolvedValue([mcpTool('a', false), mcpTool('b', true)]);
      mockSetDefaults.mockResolvedValue({ enabled: true, resetCount: 0 });
      await renderLoaded();

      fireEvent.click(screen.getByTestId('mcp-enable-all'));

      expect(global.confirm).toHaveBeenCalledWith(expect.stringContaining('Enable 1 tool on'));
    });

    it('sends nothing when the confirmation is cancelled [unit]', async () => {
      global.confirm = jest.fn(() => false);
      await renderLoaded();

      fireEvent.click(screen.getByTestId('mcp-disable-all'));

      expect(mockSetDefaults).not.toHaveBeenCalled();
    });

    it('the New tools switch sets only the default, without resetting individual choices [unit]', async () => {
      mockSetDefaults.mockResolvedValue({ enabled: false, resetCount: 0 });
      await renderLoaded();

      fireEvent.click(screen.getByRole('switch', { name: 'Enable new tools on weather' }));

      await waitFor(() =>
        expect(mockSetDefaults).toHaveBeenCalledWith('weather', { enabled: false }),
      );
      expect(global.confirm).not.toHaveBeenCalled();
    });

    it('shows an error toast and leaves the list as it was when the request fails [unit]', async () => {
      const { showToast } = jest.requireMock('@/lib/toast') as { showToast: jest.Mock };
      mockSetDefaults.mockRejectedValue(new Error('disk full'));
      await renderLoaded();

      fireEvent.click(screen.getByTestId('mcp-disable-all'));

      await waitFor(() => expect(showToast).toHaveBeenCalledWith('error', 'disk full'));
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });
  });
});
