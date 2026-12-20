import { byId } from './dom.js';

// Live progress for a run. The page works without this script (it refreshes itself); the script
// replaces that refresh with a stream.
const panel = document.getElementById('run-panel');
if (panel && panel.dataset['status'] === 'running') {
  const status = byId('run-status');
  const progress = byId<HTMLProgressElement>('run-progress');
  const last = byId('run-last');
  const source = new EventSource(`/run/${encodeURIComponent(panel.dataset['run'] ?? '')}/events`);
  source.onmessage = (message: MessageEvent<string>) => {
    const event = JSON.parse(message.data) as {
      type: string;
      done?: number;
      total?: number;
      evalId?: string;
      trial?: number;
      passed?: boolean;
    };
    if (event.type === 'start' || event.type === 'progress') {
      progress.max = event.total || 1;
      progress.value = event.done ?? 0;
      status.textContent = `Running… ${event.done ?? 0} of ${event.total ?? 0} trials`;
    }
    if (event.type === 'progress')
      last.textContent = `${event.evalId} trial ${event.trial}: ${event.passed ? 'passed' : 'failed'}`;
    if (event.type === 'end') {
      source.close();
      // The server renders the finished state, including the report link.
      location.reload();
    }
  };
  source.onerror = () => {
    source.close();
    setTimeout(() => location.reload(), 2000);
  };
}
