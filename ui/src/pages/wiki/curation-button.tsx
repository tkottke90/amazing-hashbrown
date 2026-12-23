// The one way into wiki curation: start a run, watch it, or review it.
import { useEffect } from 'preact/hooks';
import { useSignal } from '@preact/signals';
import { useLocation } from 'preact-iso';
import { Modal } from '@tkottke90/preact-dialog';
import { Button } from '@/components/ui/button';
import { curationItems, curationLoaded, curationRun, refreshCuration } from '@/hooks/use-curation';
import { showToast } from '@/lib/toast';
import { startRun } from '@/services/curation-api';
import { StartCurationForm, type ModelChoice } from './start-curation-form';

export function CurationButton() {
  const { route } = useLocation();
  const starting = useSignal(false);

  useEffect(() => {
    void refreshCuration();
  }, []);

  // Offering "Curate wikis" before we know a run is open would be wrong.
  if (!curationLoaded.value) return null;
  const run = curationRun.value;

  async function start(choice: ModelChoice) {
    starting.value = true;
    try {
      await startRun(choice);
      await refreshCuration();
      route('/wiki/curation');
    } catch (err) {
      showToast('error', (err as Error).message);
      await refreshCuration();
    } finally {
      starting.value = false;
    }
  }

  if (!run) {
    return (
      <Modal
        title="Curate wikis"
        className="mx-auto my-16 max-w-md"
        trigger={
          <Button type="button" variant="outline" size="sm" disabled={starting.value}>
            Curate wikis
          </Button>
        }
      >
        <StartCurationForm onStart={(choice) => void start(choice)} />
      </Modal>
    );
  }
  const items = curationItems.value;
  const done = items.filter((i) => i.analysedAt).length;
  return (
    <Button
      type="button"
      size="sm"
      variant={run.status === 'ready' ? 'default' : 'outline'}
      onClick={() => route('/wiki/curation')}
    >
      {run.status === 'ready' && `Review curation · ${curationItems.value.length}`}
      {run.status === 'collecting' &&
        (items.length ? `Collecting ${done} of ${items.length}` : 'Collecting…')}
      {run.status === 'applying' && 'Applying…'}
    </Button>
  );
}
