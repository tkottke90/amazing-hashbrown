import { byId } from './dom.js';

// Sync progress only. Without this script the form posts normally and the server redirects back.
interface Batch {
  entries?: unknown[];
  failures?: { id: string; message: string }[];
  done?: number;
  total?: number;
  note?: string;
  error?: string;
}

const form = byId<HTMLFormElement>('sync-form');
const progress = byId('sync-progress');
const button = byId<HTMLButtonElement>('sync-button');
const stop = byId<HTMLButtonElement>('sync-stop');

form.addEventListener('submit', (event) => {
  event.preventDefault();
  void run();
});

async function run(): Promise<void> {
  const controller = new AbortController();
  stop.hidden = false;
  stop.onclick = () => controller.abort();
  button.disabled = true;
  progress.textContent = 'Fetching thread list…';
  let failures = 0;
  let failed = false;
  let fetched = 0;
  try {
    const response = await fetch(form.action, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'x-requested-with': 'fetch',
      },
      body: new URLSearchParams(new FormData(form) as unknown as Record<string, string>),
      signal: controller.signal,
    });
    const reader = response.body?.getReader();
    if (!reader) throw new Error('No response body');
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newline = buffer.indexOf('\n');
      while (newline >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf('\n');
        if (!line) continue;
        const batch = JSON.parse(line) as Batch;
        if (batch.error) {
          progress.textContent = batch.error;
          failed = true;
          continue;
        }
        failures += batch.failures?.length ?? 0;
        fetched += batch.entries?.length ?? 0;
        progress.textContent = `Fetched ${batch.done ?? 0} of ${batch.total ?? 0}${failures ? ` · ${failures} failed` : ''}`;
      }
    }
  } catch (error) {
    if ((error as Error).name === 'AbortError') progress.textContent += ' · stopped';
    else {
      progress.textContent = (error as Error).message;
      failed = true;
    }
  } finally {
    stop.hidden = true;
    button.disabled = false;
  }
  if (!failed) location.assign(`/import?flash=synced:${fetched}`);
}
