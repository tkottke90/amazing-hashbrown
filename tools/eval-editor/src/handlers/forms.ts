// Express parses form bodies with `extended: false` (flat keys), so a body is a map of string or
// string[]. These turn it into the (name, value) pairs the shared draft parsers take.
export type RawBody = Record<string, string | string[] | undefined> | undefined;

export function bodyEntries(body: RawBody): [string, string][] {
  const entries: [string, string][] = [];
  for (const [key, value] of Object.entries(body ?? {})) {
    if (typeof value === 'string') entries.push([key, value]);
    else if (Array.isArray(value))
      for (const v of value) if (typeof v === 'string') entries.push([key, v]);
  }
  return entries;
}

export const firstOf = (value: string | string[] | undefined): string =>
  (Array.isArray(value) ? value[0] : value) ?? '';
