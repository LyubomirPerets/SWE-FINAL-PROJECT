// Number and date formatting shared by the charts and insight pages.
import type { Bucket } from '../../types/metrics';

const usd0 = new Intl.NumberFormat(undefined, {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0,
});
const usdCompact = new Intl.NumberFormat(undefined, {
  style: 'currency',
  currency: 'USD',
  notation: 'compact',
  maximumFractionDigits: 1,
});
const count = new Intl.NumberFormat();

/** $86,227 */
export const money = (cents: number) => usd0.format(Math.round(cents / 100));
/** $86K, for axes and tight spots. Exact below $10,000. */
export const moneyShort = (cents: number) =>
  cents < 1_000_000 ? money(cents) : usdCompact.format(cents / 100);
/** Money ticks: all compact ($25K) when the axis reaches $10,000, all exact below. */
export const moneyAxis = (cents: number, top: number) =>
  top >= 1_000_000 ? usdCompact.format(cents / 100) : money(cents);
export const num = (n: number) => count.format(n);
export const pct = (ratio: number) => `${Math.round(ratio * 100)}%`;

/** A YYYY-MM-DD bucket start as a local date, without time-zone drift. */
function day(start: string) {
  const [y, m, d] = start.split('-').map(Number);
  return new Date(y!, m! - 1, d);
}

/** Axis label: "Nov 9", "Sep 14", "Jan". */
export function bucketShort(start: string, bucket: Bucket) {
  const d = day(start);
  return bucket === 'month'
    ? d.toLocaleDateString(undefined, { month: 'short' })
    : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/** Tooltip and table label: "Mon, Nov 9", "Week of Sep 14", "January 2026". */
export function bucketLong(start: string, bucket: Bucket) {
  const d = day(start);
  if (bucket === 'month')
    return d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  if (bucket === 'week')
    return `Week of ${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
  return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}
