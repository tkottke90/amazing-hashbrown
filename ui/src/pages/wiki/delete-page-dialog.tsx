import { useSignal } from '@preact/signals';
import { Trash2 } from 'lucide-preact';
import { Modal, useDialog } from '@tkottke90/preact-dialog';
import { Button } from '@/components/ui/button';

interface Props {
  title: string;
  onConfirm: () => Promise<void>;
}

export function DeletePageDialog({ title, onConfirm }: Props) {
  return (
    <Modal
      title="Delete page"
      trigger={
        <button
          type="button"
          aria-label="Delete page"
          title="Delete page"
          class="rounded p-1 text-muted-foreground hover:bg-sidebar-accent hover:text-destructive"
        >
          <Trash2 class="size-4" />
        </button>
      }
    >
      <DeletePageForm title={title} onConfirm={onConfirm} />
    </Modal>
  );
}

function DeletePageForm({ title, onConfirm }: Props) {
  const { close } = useDialog();
  const busy = useSignal(false);
  const error = useSignal<string | null>(null);

  function handleCancel() {
    error.value = null;
    close();
  }

  async function handleDelete() {
    busy.value = true;
    error.value = null;
    try {
      await onConfirm();
      close();
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err);
    } finally {
      busy.value = false;
    }
  }

  return (
    <div class="flex flex-col gap-3 p-4 text-sm">
      <p>
        Delete <strong>{title}</strong>? It moves to the wiki's trash folder and links to it become
        plain text. Its source files are kept.
      </p>
      {error.value && (
        <p role="alert" class="text-destructive">
          {error.value}
        </p>
      )}
      <div class="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={handleCancel}>
          Cancel
        </Button>
        <Button
          type="button"
          variant="destructive"
          size="sm"
          disabled={busy.value}
          onClick={() => void handleDelete()}
        >
          Delete
        </Button>
      </div>
    </div>
  );
}
