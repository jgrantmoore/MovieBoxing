/**
 * The one box-office formatter.
 *
 * There were four before this (UI-002): this file, and byte-identical copies
 * inside `trades/index.tsx` and `ProfileView.tsx`, plus a divergent
 * `formatRevenue` in `MovieCard.tsx`. They disagreed about precision and, more
 * damagingly, about what to do below a million:
 *
 *   - this one rendered everything in millions, so a team that had earned
 *     nothing read "$0.0M", which looks like a bug rather than a zero;
 *   - MovieCard's returned the literal string "$0.0" for ANY value under a
 *     million, so a film that took $999,999 and a film that took nothing were
 *     indistinguishable, and neither carried a unit.
 *
 * These users follow the box office. Sub-million figures are real numbers to
 * them, not rounding error, so they are shown.
 */

/**
 * Shown where there is no figure to show yet, rather than a zero that would
 * read as "this film made nothing". Call sites decide which they mean: an
 * unreleased film has no figure, a released one that earned nothing has $0.
 */
export const NO_FIGURE = '—';

type Unit = { div: number; dp: number; suffix: string };

// Ordered small to large; the largest unit the value clears is the one used.
const UNITS: Unit[] = [
  { div: 1e3, dp: 0, suffix: 'K' },
  { div: 1e6, dp: 1, suffix: 'M' },
  { div: 1e9, dp: 2, suffix: 'B' },
];

/**
 * Format a box-office figure for display.
 *
 *   1_920_000_000 -> "$1.92B"      12_300_000 -> "$12.3M"
 *         450_000 -> "$450K"              999 -> "$999"
 *               0 -> "$0"       null/NaN/undefined -> "—"
 *
 * Negative input is clamped to zero: a film cannot un-earn money, and a
 * negative here means bad data, not a refund.
 */
export const formatCurrency = (rev: number | string | null | undefined): string => {
  // Strings are accepted on purpose. These figures are `numeric(18,2)` and
  // `bigint` in Postgres, which node-postgres hands back as STRINGS unless a
  // type parser is registered - `movie-boxing-api/src/config/db.ts` registers
  // them for OIDs 1700 and 20. TypeScript cannot enforce that coupling, since
  // the figures reach this function through untyped API responses, and if the
  // parsers were ever dropped a number-only version of this would render every
  // box-office figure in the app as "—" without failing a single test.
  // `Number('')` and `Number('   ')` are 0, not NaN, so an empty column would
  // render as "$0" - a figure the film does not have. Blank is no figure.
  const raw = typeof rev === 'string' ? (rev.trim() === '' ? NaN : Number(rev)) : rev;
  if (raw === null || raw === undefined || !Number.isFinite(raw)) return NO_FIGURE;

  const n = Math.max(0, raw);
  if (n < UNITS[0].div) return `$${Math.round(n)}`;

  let index = 0;
  for (let i = 0; i < UNITS.length; i++) {
    if (n >= UNITS[i].div) index = i;
  }

  // Rounding can carry a value into the next unit up: 999,999 formatted as
  // thousands gives "1000K", which is both wrong-looking and harder to read
  // than "$1.0M". Promote when that happens.
  if (Number((n / UNITS[index].div).toFixed(UNITS[index].dp)) >= 1000 && index < UNITS.length - 1) {
    index += 1;
  }

  const unit = UNITS[index];
  return `$${(n / unit.div).toFixed(unit.dp)}${unit.suffix}`;
};

/**
 * The same figure as a phrase a screen reader can say. "—" is not speakable,
 * and "$0" for a film that simply has not opened yet is misleading out loud.
 */
export const describeCurrency = (rev: number | string | null | undefined): string => {
  const formatted = formatCurrency(rev);
  return formatted === NO_FIGURE ? 'no box office yet' : formatted;
};
