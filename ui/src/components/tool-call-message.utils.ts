// Pure helpers for ToolCallMessage — kept free of Preact so they're trivially testable.

/** Formats an elapsed duration: `Ns` under a minute, `Nm NNs` under an hour, `Nh NNm` beyond. */
export function formatElapsed(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const pad = (n: number) => String(n).padStart(2, '0');
  const minutes = Math.floor(totalSeconds / 60);
  if (minutes < 60) return `${minutes}m ${pad(totalSeconds % 60)}s`;
  return `${Math.floor(minutes / 60)}h ${pad(minutes % 60)}m`;
}

type LabelResolver = (inputs: Record<string, unknown>) => string | undefined;

// Tools whose header should say what the call is doing rather than its name.
// Each entry owns its own input shape; add a tool by adding one entry.
export const toolLabelResolvers: Record<string, LabelResolver> = {
  shell_exec: (inputs) => {
    const { reason } = inputs;
    return typeof reason === 'string' && reason.trim() !== '' ? reason.trim() : undefined;
  },
};

/** The header label for a tool call: its resolver's label, else the tool name. */
export function resolveToolLabel(toolName: string, inputs: Record<string, unknown>): string {
  return toolLabelResolvers[toolName]?.(inputs ?? {}) ?? toolName;
}
