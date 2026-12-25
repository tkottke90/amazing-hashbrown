// The model for a run is chosen once, here.
import { useEffect } from 'preact/hooks';
import { useSignal } from '@preact/signals';
import { useDialog } from '@tkottke90/preact-dialog';
import { useProviderModelPicker } from '@/components/provider-model-picker';
import { Button, buttonVariants } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  defaultProviderName,
  fetchProviders,
  pickDefaultModelSelection,
  providers,
} from '@/hooks/use-providers';

export type ModelChoice = { provider: string; model: string } | null;

export function StartCurationForm({ onStart }: { onStart: (choice: ModelChoice) => void }) {
  const { close } = useDialog();
  const picked = useSignal<ModelChoice>(null);

  useEffect(() => {
    void fetchProviders();
  }, []);

  const choice =
    picked.value ?? pickDefaultModelSelection(providers.value, defaultProviderName.value);
  const { items, sheet } = useProviderModelPicker({
    providers: providers.value,
    activeProvider: choice?.provider,
    activeModel: choice?.model,
    onSelect: (provider, model) => (picked.value = { provider, model }),
  });

  return (
    <div className="flex flex-col gap-3 p-4 text-sm">
      <p>
        Every active wiki is checked. The model suggests fixes for the problems that need judgment.
        Nothing changes until you apply.
      </p>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label="Model"
          className={buttonVariants({ variant: 'outline', className: 'w-full justify-start' })}
        >
          <span className="truncate">
            {choice ? `${choice.provider} / ${choice.model}` : 'Default model'}
          </span>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">{items}</DropdownMenuContent>
      </DropdownMenu>
      {sheet}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={() => close()}>
          Cancel
        </Button>
        <Button
          type="button"
          size="sm"
          onClick={() => {
            close();
            onStart(choice);
          }}
        >
          Start curation
        </Button>
      </div>
    </div>
  );
}
