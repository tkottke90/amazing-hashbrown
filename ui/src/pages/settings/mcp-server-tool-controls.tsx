import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import type { ToolSettingItem } from '@/services/tool-settings-api';

interface McpServerToolControlsProps {
  serverName: string;
  // The tools this server currently has in the tool list (empty until the
  // server has been checked or the Tools page refreshed).
  tools: ToolSettingItem[];
  // Whether a tool with no setting of its own starts out enabled.
  newToolsEnabled: boolean;
  disabled?: boolean;
  onBulk: (enabled: boolean) => void;
  onNewToolsChange: (enabled: boolean) => void;
}

// What the second line of a server row says about its tools. Pure so the
// wording is testable without rendering.
export function summarizeTools(tools: ToolSettingItem[], newToolsEnabled: boolean): string {
  const parts = [
    tools.length === 0
      ? 'No tools discovered yet'
      : `${tools.filter((t) => t.enabled).length} of ${tools.length} ${tools.length === 1 ? 'tool' : 'tools'} enabled`,
  ];
  if (!newToolsEnabled) parts.push('New tools off');
  return parts.join(' · ');
}

// Composition: this owns presentation only. The confirm dialog, the API call
// and the refresh live in the panel, next to Remove, which does the same.
export function McpServerToolControls({
  serverName,
  tools,
  newToolsEnabled,
  disabled,
  onBulk,
  onNewToolsChange,
}: McpServerToolControlsProps) {
  return (
    <div class="flex flex-wrap items-center justify-between gap-2">
      <p data-testid="mcp-server-tool-summary" class="text-xs text-muted-foreground">
        {summarizeTools(tools, newToolsEnabled)}
      </p>
      <div class="flex items-center gap-1">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          data-testid="mcp-enable-all"
          aria-label={`Enable all tools on ${serverName}`}
          disabled={disabled}
          onClick={() => onBulk(true)}
        >
          Enable all
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          data-testid="mcp-disable-all"
          aria-label={`Disable all tools on ${serverName}`}
          disabled={disabled}
          onClick={() => onBulk(false)}
        >
          Disable all
        </Button>
        <label class="ml-2 flex items-center gap-1.5 text-xs text-muted-foreground">
          <Switch
            data-testid="mcp-new-tools-switch"
            checked={newToolsEnabled}
            disabled={disabled}
            onCheckedChange={onNewToolsChange}
            aria-label={`Enable new tools on ${serverName}`}
          />
          New tools
        </label>
      </div>
    </div>
  );
}
