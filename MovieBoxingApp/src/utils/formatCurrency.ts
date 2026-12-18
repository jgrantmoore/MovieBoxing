/**
 * The one box-office formatter.
 *
 * There were four before this (UI-002): this file, and byte-identical copies
 * inside `trades/index.tsx` and `ProfileView.tsx`, plus a divergent
 * `formatRevenue` in `MovieCard.tsx` that returned the literal string "$0.0"
 * for any value under a million. Collapsing them to one is the part of UI-002
 * that stands.
 *
 * MILLIONS IS THE UNIT, up to a billion. Grant's call, 2026-12-17, after
 * seeing the alternative running on a device.
 *
 * That alternative briefly shipped and is recorded here because the trade-off
 * is real and someone will reach for it again. It rendered sub-million figures
 * in their own units - $450K, $999, $0 - and showed a dash for a film that had
 * not opened. The cost of millions-always is the one critique F4 named: a film
 * that took $450,000 and a film that took nothing both read "$0.0M". What it
 * buys is a single unit down every column, so figures line up and compare at a
 * glance without re-reading the suffix on each row. For a season-long game
 * whose screens are columns of box-office numbers, that won.
 */

type Unit = { div: number; dp: number; suffix: string };

const MILLION: Unit = { div: 1e6, dp: 1, suffix: 'M' };
const BILLION: Unit = { div: 1e9, dp: 2, suffix: 'B' };

/**
 * Format a box-office figure for display.
 *
 *   1_920_000_000 -> "$1.92B"       12_300_000 -> "$12.3M"
 *         450_000 -> "$0.5M"                 0 -> "$0.0M"
 *
 * Anything that is not a usable number - null, undefined, NaN, a blank column -
 * renders as "$0.0M" rather than a placeholder, so a column of figures never
 * changes shape. Negative input is clamped to zero: a film cannot un-earn
 * money, and a negative here means bad data, not a refund.
 */
export const formatCurrency = (rev: number | string | null | undefined): string => {
  // Strings are accepted on purpose. These figures are `numeric(18,2)` and
  // `bigint` in Postgres, which node-postgres hands back as STRINGS unless a
  // type parser is registered - `movie-boxing-api/src/config/db.ts` registers
  // them for OIDs 1700 and 20. TypeScript cannot enforce that coupling, since
  // the figures reach here through untyped API responses, and reading the rows
  // directly does show '100.00'.
  //
  // Number('') and Number('   ') are 0 rather than NaN. That lands on the same
  // output here, but it is spelled out so it stays correct if the no-figure
  // case is ever given its own rendering again.
  const raw = typeof rev === 'string' ? (rev.trim() === '' ? NaN : Number(rev)) : rev;
  const n =
    raw === null || raw === undefined || !Number.isFinite(raw) ? 0 : Math.max(0, raw);

  // Rounding can carry a value into the next unit up: 999,999,999 in millions
  // gives "$1000.0M", which is both wrong-looking and harder to read than
  // "$1.00B".
  const unit =
    n >= BILLION.div || Number((n / MILLION.div).toFixed(MILLION.dp)) >= 1000
      ? BILLION
      : MILLION;

  return `$${(n / unit.div).toFixed(unit.dp)}${unit.suffix}`;
};
