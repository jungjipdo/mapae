/** Shared number helpers for the UI kit (dashboard-design snippets.md). */

const compactFmt = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });

export const compact = (n: number) => compactFmt.format(n);
export const int = (n: number) => Math.round(n).toLocaleString('en');
export const usdExact = (n: number) =>
  n.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const usdWhole = (n: number) =>
  n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
export const shareText = (v: number) =>
  v === 0 ? '0%' : v < 0.1 ? '<0.1%' : v < 1 ? `${v.toFixed(1)}%` : `${Math.round(v)}%`;

/** 0 and evenly spaced round ticks covering max: steps of 1, 2, 2.5 or 5 × 10^n. */
export function niceTicks(max: number, count = 4): number[] {
  if (!(max > 0)) return [0];
  const raw = max / count;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw)!;
  return Array.from({ length: Math.ceil(max / step) + 1 }, (_, i) => +(i * step).toFixed(10));
}
