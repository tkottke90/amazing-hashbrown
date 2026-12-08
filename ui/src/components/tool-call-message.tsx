import { useSignal } from '@preact/signals';
import { ChevronDown, ChevronRight, Wrench } from 'lucide-preact';
import { cn } from '@/lib/utils';
import { now, useTick } from '@/hooks/use-tick';
import type { ToolCallStatus, ToolCallThreadMessage } from '../types/thread-message';
import { formatElapsed, resolveToolLabel } from './tool-call-message.utils';

interface ToolCallMessageProps {
  message: ToolCallThreadMessage;
  className?: string;
}

const STATUS_STYLES: Record<ToolCallStatus, { label: string; className: string }> = {
  pending: {
    label: 'running',
    className: 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400',
  },
  done: {
    label: 'done',
    className: 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400',
  },
  interrupted: {
    label: 'interrupted',
    className: 'bg-muted text-muted-foreground',
  },
};

export function ToolCallMessage({ message, className }: ToolCallMessageProps) {
  const isOpen = useSignal(false);
  const { label, className: statusClassName } = STATUS_STYLES[message.status];
  const headerLabel = resolveToolLabel(message.toolName, message.inputs);
  const isPending = message.status === 'pending';
  useTick(isPending && message.startedAt !== undefined);

  // Reading `now.value` here subscribes this component to the shared ticker, but
  // only while pending — finished nodes never re-render on a tick.
  let elapsed: string | undefined;
  if (message.startedAt !== undefined) {
    if (isPending) elapsed = formatElapsed(now.value - message.startedAt);
    else if (message.endedAt !== undefined)
      elapsed = formatElapsed(message.endedAt - message.startedAt);
  }

  return (
    <div
      data-testid="tool-call-message"
      className={cn(
        'rounded-md border border-border bg-muted/20 text-sm max-w-[min(80%,75ch)]',
        className,
      )}
    >
      <button
        type="button"
        onClick={() => {
          isOpen.value = !isOpen.value;
        }}
        className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-muted/30 transition-colors"
      >
        {isOpen.value ? (
          <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
        ) : (
          <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
        )}
        <Wrench className="size-3.5 shrink-0 text-muted-foreground" />
        <code
          data-testid="tool-call-label"
          title={headerLabel}
          className="min-w-0 truncate font-mono text-xs font-semibold"
        >
          {headerLabel}
        </code>
        <span
          className={cn(
            'ml-auto shrink-0 rounded-full px-2 py-0.5 text-xs font-medium',
            statusClassName,
          )}
        >
          {label}
          {elapsed !== undefined && (
            <>
              {' · '}
              <span data-testid="tool-call-elapsed">{elapsed}</span>
            </>
          )}
        </span>
      </button>

      {isOpen.value && (
        <div className="border-t border-border divide-y divide-border">
          <div className="px-3 py-2">
            <p className="mb-1 text-xs font-medium text-muted-foreground uppercase tracking-wide">
              Tool
            </p>
            <code className="font-mono text-xs">{message.toolName}</code>
          </div>

          <div className="px-3 py-2">
            <p className="mb-1 text-xs font-medium text-muted-foreground uppercase tracking-wide">
              Inputs
            </p>
            <pre className="overflow-hidden rounded bg-muted/40 px-2 py-1.5 text-xs font-mono whitespace-pre-line break-all">
              {JSON.stringify(message.inputs, null, 2)}
            </pre>
          </div>

          {message.outputs !== undefined && (
            <div className="px-3 py-2">
              <p className="mb-1 text-xs font-medium text-muted-foreground uppercase tracking-wide">
                Output
              </p>
              <pre className="overflow-hidden rounded bg-muted/40 px-2 py-1.5 text-xs font-mono whitespace-pre-line break-all">
                <code>
                  {typeof message.outputs === 'string'
                    ? message.outputs
                    : JSON.stringify(message.outputs, null, 2)}
                </code>
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
