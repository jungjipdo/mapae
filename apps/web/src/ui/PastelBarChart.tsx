import { useState } from 'react';
import type { DailySpendPoint } from '../domain/types';
import { useI18n } from '../i18n';
import type { PastelBarChartProps } from './contracts';
import { compact, int, niceTicks, usdExact } from './format';

/**
 * Pastel bars (~20% of the entity hue) with a 6 px solid rounded cap, the period before as a dashed tick per bar,
 * the unfinished bucket as a dashed outline, 240 px plot height, single dark tooltip with exact value.
 */
export function PastelBarChart({ label, headlineValue, unit, money, data, metricKey, prevMetricKey, onBarClick }: PastelBarChartProps) {
  const { locale, t } = useI18n();
  const [active, setActive] = useState<number | null>(null);

  const exact = unit === 'usd' ? usdExact : int;
  const axis = unit === 'usd' ? (n: number) => `$${compact(n)}` : compact;
  const valueOf = (d: DailySpendPoint) => d[metricKey];
  const prevOf = (d: DailySpendPoint) => (prevMetricKey ? d[prevMetricKey] : null);

  const max = Math.max(0, ...data.map(valueOf), ...data.map((d) => prevOf(d) ?? 0));
  const ticks = niceTicks(max, 4);
  const top = ticks[ticks.length - 1] || 1;
  const pct = (v: number) => `${Math.min(100, (v / top) * 100)}%`;
  const labelEvery = Math.max(1, Math.ceil(data.length / 7));

  const fill = money ? 'bg-money/20' : 'bg-accent/20';
  const fillHover = money ? 'bg-money/30' : 'bg-accent/30';
  const cap = money ? 'bg-money' : 'bg-accent';
  const partial = money ? 'border-money/70 bg-money/[.07]' : 'border-accent/70 bg-accent/[.07]';
  const swatch = money ? 'bg-money' : 'bg-accent';

  return (
    <div className="rounded-[14px] border border-line bg-card p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[14px] font-medium text-muted">{label}</div>
          <div className="mt-1 text-[34px] font-semibold leading-[1.1] tracking-[-0.03em] text-ink tnum">{headlineValue}</div>
        </div>
        <div className="flex items-center gap-4 pt-1 text-[13px] text-muted">
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden className={`h-2.5 w-3.5 rounded-[3px] ${swatch}`} />
            {t.charts.thisPeriod}
          </span>
          {prevMetricKey && (
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden className="w-3.5 border-t-[1.5px] border-dashed border-muted" />
              {t.charts.periodBefore}
            </span>
          )}
        </div>
      </div>

      <div className="mt-6 flex gap-3.5">
        {/* Y axis */}
        <div data-plot className="relative h-[240px] w-11 shrink-0 text-right text-[12px] text-muted tnum" aria-hidden>
          {ticks.map((tTick) => (
            <span key={tTick} className="absolute right-0 translate-y-1/2 leading-none" style={{ bottom: pct(tTick) }}>
              {axis(tTick)}
            </span>
          ))}
        </div>

        <div className="min-w-0 flex-1">
          <div data-plot className="relative h-[240px]" onPointerLeave={() => setActive(null)}>
            {ticks.map((tTick) => (
              <span
                key={tTick}
                aria-hidden
                className={`absolute inset-x-0 border-t ${tTick === 0 ? 'border-line-strong' : 'border-line'}`}
                style={{ bottom: pct(tTick) }}
              />
            ))}

            <div className="absolute inset-0 flex items-stretch gap-[3%]">
              {data.map((d, i) => {
                const v = valueOf(d);
                const p = prevOf(d);
                const on = active === i;
                const edge = i === 0 ? 'left-0' : i === data.length - 1 ? 'right-0' : 'left-1/2 -translate-x-1/2';
                const change = p ? Math.round(((v - p) / p) * 100) : null;
                const isIsoDate = /^\d{4}-\d{2}-\d{2}$/.test(d.date);
                const displayDate = isIsoDate && locale === 'ko'
                  ? `${d.date.slice(5, 7).replace(/^0/, '')}월 ${d.date.slice(8).replace(/^0/, '')}일`
                  : d.label;
                return (
                  <button
                    key={d.date}
                    type="button"
                    aria-label={`${displayDate}: ${exact(v)}${d.isPartial ? `, ${t.charts.soFar}` : ''}`}
                    onPointerEnter={() => setActive(i)}
                    onFocus={() => setActive(i)}
                    onBlur={() => setActive(null)}
                    onKeyDown={(e) => e.key === 'Escape' && setActive(null)}
                    onClick={() => onBarClick?.(d)}
                    className={`relative min-w-0 flex-1 rounded-[8px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${on ? 'bg-soft/70' : ''} ${onBarClick ? 'cursor-pointer' : 'cursor-default'}`}
                  >
                    <span className="absolute inset-x-[16%] bottom-0 top-0">
                      {d.isPartial ? (
                        <span
                          className={`absolute inset-x-0 bottom-0 rounded-t-[6px] border-[1.5px] border-b-0 border-dashed ${partial}`}
                          style={{ height: pct(v) }}
                        />
                      ) : (
                        <span
                          className={`absolute inset-x-0 bottom-0 overflow-hidden rounded-t-[6px] transition-colors ${on ? fillHover : fill}`}
                          style={{ height: pct(v) }}
                        >
                          <span className={`absolute inset-x-0 top-0 h-[6px] rounded-t-[6px] ${cap}`} />
                        </span>
                      )}
                      {p != null && p > 0 && (
                        <span
                          aria-hidden
                          className="absolute -inset-x-[12%] border-t-[1.5px] border-dashed border-muted/75"
                          style={{ bottom: pct(p) }}
                        />
                      )}
                    </span>

                    {on && (
                      <span
                        role="tooltip"
                        className={`pointer-events-none absolute z-20 whitespace-nowrap rounded-[10px] bg-tip px-3.5 py-2.5 text-left text-white shadow-pop ${edge}`}
                        style={{ bottom: `calc(${pct(Math.max(v, p ?? 0))} + 10px)` }}
                      >
                        <span className="block text-[17px] font-semibold leading-tight tnum">{exact(v)}</span>
                        <span className="mt-1 block text-[13px] text-white/70">
                          {displayDate}
                          {d.isPartial ? ` · ${t.charts.soFar}` : ''}
                        </span>
                        {p != null && p > 0 && (
                          <span className="mt-1 block text-[13px] text-white/70 tnum">
                            {t.charts.before} {exact(p)}
                            {change !== null && !d.isPartial && ` · ${change === 0 ? '±0' : change > 0 ? `▲ ${change}` : `▼ ${Math.abs(change)}`}%`}
                          </span>
                        )}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-2.5 flex gap-[3%] text-[12px] text-muted" aria-hidden>
            {data.map((d, i) => {
              const show = i % labelEvery === 0 || i === data.length - 1;
              const isIsoDate = /^\d{4}-\d{2}-\d{2}$/.test(d.date);
              const prevMonth = i > 0 ? data[i - 1].label.split(' ')[0] : '';
              const [month, dayNum] = d.label.split(' ');
              const monthNum = d.date.slice(5, 7).replace(/^0/, '');
              const compactLabel = !isIsoDate
                ? d.label
                : i === 0 || month !== prevMonth
                  ? `${monthNum}/${dayNum ?? d.date.slice(8)}`
                  : (dayNum ?? d.label);
              const desktopLabel =
                isIsoDate && locale === 'ko'
                  ? `${monthNum}/${dayNum ?? d.date.slice(8)}`
                  : d.label;
              return (
                <span
                  key={d.date}
                  className={`min-w-0 flex-1 text-center ${d.isPartial ? 'font-medium text-accent' : ''}`}
                >
                  {show ? (
                    <>
                      <span className="whitespace-nowrap sm:hidden">{compactLabel}</span>
                      <span className="hidden truncate sm:inline">{desktopLabel}</span>
                    </>
                  ) : (
                    ''
                  )}
                </span>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
