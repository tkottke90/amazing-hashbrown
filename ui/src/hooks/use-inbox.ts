import { computed, effect, signal } from '@preact/signals';
import { fetchInbox, type InboxTask } from '@/services/tasks-api';
import { tasks } from './use-tasks';

// The Inbox's own list — deliberately not the shared `tasks` signal, which
// the workspace boards also read and which live events overwrite with an
// unfiltered fetch. See GLOSSARY.md § Inbox.
export const inboxTasks = signal<InboxTask[]>([]);
// Page-level "Show archived" toggle. Never changes the count: a Done task is
// never a Needs-You Item.
export const inboxShowArchived = signal(false);

// What the sidebar badge shows — a count of Needs-You Items, not of rows.
export const needsYouCount = computed(() => inboxTasks.value.filter((t) => t.needsYou).length);

export async function refreshInbox(): Promise<void> {
  try {
    inboxTasks.value = await fetchInbox({ showArchived: inboxShowArchived.value });
  } catch {
    // best-effort — stays stale until the next successful refresh
  }
}

// Every task mutation (drawer saves, board moves, archive, live events)
// already lands in the shared `tasks` signal, so follow it rather than hook
// each mutator: a change there re-fetches the Inbox, debounced so a burst of
// events costs one request.
let pending: ReturnType<typeof setTimeout> | undefined;
effect(() => {
  void tasks.value;
  void inboxShowArchived.value;
  clearTimeout(pending);
  pending = setTimeout(() => void refreshInbox(), 250);
});
