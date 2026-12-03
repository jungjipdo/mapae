import type { CSSProperties } from 'react';
import type { KpiStripProps } from './contracts';
import { useI18n } from '../i18n';
import { int, usdExact } from './format';
import { Sparkline } from './Sparkline';

/** Change vs the previous period. Tiny bases say what they were instead of shouting a percentage. */
export function Delta({
  cur,
  prev,
  format = int,
  min = 4,
  invert = false,
  vs,
}: {
  cur: number;
  prev: number;
  format?: (n: number) => string;
  min?: number;
  invert?: boolean;
  vs?: string;
}) {
  const { t } = useI18n();
  if (!prev) return null;
  if (prev < min) return <span className="text-[13px] text-muted tnum">{t.charts.wasPrev(format(prev))}</span>;
  const d = ((cur - prev) / prev) * 100;
  const r = Math.round(d);
  if (r === 0)
    return (
      <span className="inline-flex items-center gap-1.5 text-[13px] text-muted tnum">
        ±0%{vs && <span>{vs}</span>}
      </span>
    );
  const good = invert ? d < 0 : d > 0;
  const text = Math.abs(d) > 999 ? (d > 0 ? '10×+' : '−99%') : `${d > 0 ? '▲' : '▼'} ${Math.abs(r)}%`;
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[13px] tnum" title={`${vs ?? t.charts.previousPeriod}: ${format(prev)}`}>
      <span className={`font-medium ${good ? 'text-up' : 'text-down'}`}>{text}</span>
      {vs && <span className="text-muted">{vs}</span>}
    </span>
  );
}

/** Single L1 panel divided by crisp hairlines; active tile uses surface fill (no nested inner card box). */
export function KpiStrip({ tiles, selectedId, onSelect }: KpiStripProps) {
  const odd = tiles.length % 2 === 1;
  return (
    <div className="overflow-hidden rounded-[14px] border border-line bg-card">
      <div
        className="grid grid-cols-2 gap-px bg-line lg:[grid-template-columns:repeat(var(--kpi-cols),minmax(0,1fr))]"
        style={{ '--kpi-cols': Math.max(1, tiles.length) } as CSSProperties}
      >
        {tiles.map((t, i) => {
          const selected = t.id === selectedId;
          const surface = selected
            ? t.money
              ? 'bg-money/[.055]'
              : 'bg-soft/85'
            : 'bg-card hover:bg-soft/50';
          const spark = !selected ? 'var(--color-muted)' : t.money ? 'var(--color-money)' : 'var(--color-accent)';
          return (
            <button
              key={t.id}
              type="button"
              aria-pressed={selected}
              onClick={() => onSelect(t.id)}
              title={t.exactTooltip}
              className={`group relative flex min-w-0 flex-col justify-between px-3.5 py-4 text-left transition-colors focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent sm:px-6 sm:py-5 ${surface} ${odd && i === tiles.length - 1 ? 'col-span-2 lg:col-span-1' : ''}`}
            >
              <div className={`truncate text-[14px] font-medium ${selected ? 'text-ink' : 'text-muted'}`}>{t.label}</div>
              <div
                data-testid="kpi-value"
                className={`mt-2 truncate text-[22px] font-semibold leading-[1.08] tracking-[-0.032em] tnum sm:text-[32px] xl:text-[36px] ${selected ? 'text-ink' : 'text-ink-2'}`}
              >
                {t.value}
              </div>
              <div className="mt-3 flex min-h-6 items-end justify-between gap-3">
                <Delta cur={t.cur} prev={t.prev} invert={t.invert} vs={t.vsLabel} format={t.money ? usdExact : int} />
                <Sparkline values={t.sparkline} color={spark} width={68} height={24} />
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
