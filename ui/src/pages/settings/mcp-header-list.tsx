import { useSignal } from '@preact/signals';
import { Plus, X } from 'lucide-preact';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { KeyValueList } from '@/components/key-value-list';

// The API's placeholder for a stored secret; sending it back keeps the value.
const MASK = '****';

const isAuthorization = (name: string) => name.trim().toLowerCase() === 'authorization';
const BEARER_PREFIX = /^\s*bearer\s+/i;

interface Bearer {
  name: string;
  token: string;
}

interface McpHeaderListProps {
  value: Record<string, string>;
  bearerHeaders?: string[];
  onChange: (next: Record<string, string>) => void;
  // Reports why the headers can't be saved, or null when they can.
  onError: (message: string | null) => void;
  // Shown inline once the user has tried to save or test.
  error: string | null;
}

// Splits the stored headers into the bearer row and everything else.
function split(value: Record<string, string>, bearerHeaders: string[]) {
  const name = Object.keys(value).find(
    (key) =>
      isAuthorization(key) && (bearerHeaders.includes(key) || BEARER_PREFIX.test(value[key]!)),
  );
  if (name === undefined) return { bearer: null, others: value };
  const { [name]: stored, ...others } = value;
  return { bearer: { name, token: stored!.replace(BEARER_PREFIX, '') }, others };
}

export function McpHeaderList({
  value,
  bearerHeaders = [],
  onChange,
  onError,
  error,
}: McpHeaderListProps) {
  // Seeded once, like KeyValueList — the parent remounts it for a fresh seed.
  const seed = useSignal(split(value, bearerHeaders)).value;
  const bearer = useSignal<Bearer | null>(seed.bearer);
  const others = useSignal<Record<string, string>>(seed.others);

  const hasGenericAuthorization = Object.keys(others.value).some(isAuthorization);

  function emit(nextBearer: Bearer | null, nextOthers: Record<string, string>) {
    bearer.value = nextBearer;
    others.value = nextOthers;
    if (!nextBearer) {
      onError(null);
      onChange(nextOthers);
      return;
    }
    const { name, token } = nextBearer;
    if (!token.trim()) onError('Enter a token, or remove the Authorization header.');
    else if (Object.keys(nextOthers).some(isAuthorization)) {
      onError('Authorization is set twice. Remove one of them.');
    } else onError(null);
    onChange({ ...nextOthers, [name]: token === MASK ? MASK : `Bearer ${token.trim()}` });
  }

  return (
    <div class="space-y-2">
      <KeyValueList
        value={seed.others}
        onChange={(next) => emit(bearer.value, next)}
        keyPlaceholder="Header-Name"
        valuePlaceholder="value"
        addLabel="Add header"
        extraRows={
          bearer.value && (
            <div class="flex items-center gap-2">
              <span class="shrink-0 text-sm text-muted-foreground">Authorization: Bearer</span>
              <Input
                type="password"
                value={bearer.value.token}
                // Typing over a stored token replaces it rather than appending.
                onFocus={(e) => (e.target as HTMLInputElement).select()}
                onInput={(e) => {
                  const token = (e.target as HTMLInputElement).value.replace(BEARER_PREFIX, '');
                  emit({ name: bearer.value!.name, token }, others.value);
                }}
                placeholder="Token"
                aria-label="Bearer token"
                class="flex-1"
              />
              <button
                type="button"
                onClick={() => emit(null, others.value)}
                class="shrink-0 rounded p-1 text-muted-foreground/50 transition-colors hover:text-destructive"
                aria-label="Remove Authorization"
              >
                <X class="size-3.5" />
              </button>
            </div>
          )
        }
        extraActions={
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={bearer.value !== null || hasGenericAuthorization}
            onClick={() => emit({ name: 'Authorization', token: '' }, others.value)}
          >
            <Plus class="size-3.5" />
            Add Authorization
          </Button>
        }
      />
      {error && <p class="text-xs text-destructive">{error}</p>}
    </div>
  );
}
