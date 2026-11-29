/** Date normalisation. Pure. */

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T ])/;

/**
 * Coerce a frontmatter date to `YYYY-MM-DD`, or `undefined` if it is not a date.
 *
 * gray-matter turns an unquoted `as_of: 2026-11-28` (a hand-written page, or
 * any tool that does not quote it) into a JS `Date` at UTC midnight, so a
 * `Date` is read back in UTC. Strings may be a bare date or an ISO datetime.
 */
export function normalizeDate(value: unknown): string | undefined {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? undefined : value.toISOString().slice(0, 10);
  }
  if (typeof value !== 'string') return undefined;
  const match = ISO_DATE.exec(value.trim());
  if (!match) return undefined;
  const date = `${match[1]}-${match[2]}-${match[3]}`;
  // Reject impossible dates such as 2026-13-45 (Date rolls them over, so compare round-trip).
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    return undefined;
  }
  return date;
}
