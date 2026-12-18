import type { ComponentChildren } from 'preact';
import { ChevronDown } from 'lucide-preact';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { buttonVariants } from '@/components/ui/button';
import { FavoriteModelItems } from '@/components/favorite-model-items';
import { useProviderModelPicker } from '@/components/provider-model-picker';
import { favoriteModels, providers } from '@/hooks/use-providers';
import { cn } from '@/lib/utils';

// The chat input's model menu as a form control: Favorites first, then a
// provider -> model drill-down (a bottom sheet on mobile). `leading` adds
// menu items above them, for choices that are not a model ("No judge").
export function ModelPickerButton({
  id,
  label,
  active,
  onSelect,
  leading,
  className,
}: {
  id?: string;
  /** What the button shows. */
  label: string;
  active: { provider: string; model: string } | null;
  onSelect: (provider: string, model: string) => void;
  leading?: ComponentChildren;
  className?: string;
}) {
  const { items, sheet } = useProviderModelPicker({
    providers: providers.value,
    activeProvider: active?.provider,
    activeModel: active?.model,
    onSelect,
  });

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          id={id}
          className={cn(
            buttonVariants({ variant: 'outline', size: 'default' }),
            'w-full justify-between font-normal',
            className,
          )}
        >
          <span class="truncate">{label}</span>
          <ChevronDown class="size-4 shrink-0 opacity-60" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          {leading}
          <FavoriteModelItems
            favorites={favoriteModels.value}
            activeProvider={active?.provider}
            activeModel={active?.model}
            onSelect={onSelect}
          />
          {items}
        </DropdownMenuContent>
      </DropdownMenu>
      {sheet}
    </>
  );
}
