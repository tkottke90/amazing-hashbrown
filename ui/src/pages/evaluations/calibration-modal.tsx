import { useSignal } from '@preact/signals';
import { Modal } from '@tkottke90/preact-dialog';
import type { JSX } from 'preact';
import { CalibrationCard } from './calibration-card';

// Timeout Calibration for one model in a dialog: shows what is stored (or what
// is running) and lets the user calibrate again. Used from the Evaluations page
// and from Settings > Model Preferences, so both reach the same thing.
export function CalibrationModal({
  provider,
  model,
  trigger,
}: {
  provider: string;
  model: string;
  trigger: JSX.Element;
}) {
  // Modal keeps its content mounted while closed; mounting the card only when
  // open avoids a status request per model row on the Settings page.
  const isOpen = useSignal(false);
  return (
    <Modal
      onOpen={() => (isOpen.value = true)}
      onClose={() => (isOpen.value = false)}
      onCancel={() => (isOpen.value = false)}
      title={`Timeout: ${model}`}
      className="mx-auto my-16 max-w-md p-4"
      trigger={trigger}
    >
      <p class="mb-3 text-sm text-muted-foreground">
        {provider} · How long one call to this model may take before an evaluation gives up on it.
      </p>
      {isOpen.value && <CalibrationCard provider={provider} model={model} />}
    </Modal>
  );
}
