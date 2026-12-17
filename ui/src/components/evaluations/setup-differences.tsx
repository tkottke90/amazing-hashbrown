import type { SetupDifference } from '@/services/evaluations-types';
import { SETUP_FIELD_LABELS } from './labels';

const show = (value: string | number | null): string =>
  value === null ? 'not set' : String(value);

// What differs between two setups, shown in the regression callout and Compare.
export function SetupDifferences({ differences }: { differences: SetupDifference[] }) {
  if (differences.length === 0) {
    return <p class="text-sm text-muted-foreground">The setup is identical.</p>;
  }
  return (
    <ul data-slot="setup-differences" class="space-y-1 text-sm">
      {differences.map((d) => (
        <li key={d.field}>
          <span class="font-medium">{SETUP_FIELD_LABELS[d.field]}</span>:{' '}
          <span class="text-muted-foreground">{show(d.a)}</span> → {show(d.b)}
        </li>
      ))}
    </ul>
  );
}
