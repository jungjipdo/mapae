import type { RankedShareListProps } from './contracts';
import { useI18n } from '../i18n';
import { shareText } from './format';

/** Ranked breakdown: L1 single-layer panel with 48 px rows and 3 px share bar. */
export function RankedShareList({ title, metricHeader, rows, money, activeId, onSelect }: RankedShareListProps) {
  const { t } = useI18n();
  const max = Math.max(0, ...rows.map((r) => r.value));
  const bar = money ? 'bg-money' : 'bg-accent';
  const selected = money ? 'bg-money/[.07]' : 'bg-accent/[.06]';

  return (
    <div className="rounded-[14px] border border-line bg-card p-3">
      <div className="flex items-center justify-between gap-3 px-3 pb-3 pt-2">
        <span className="truncate text-[16px] font-semibold text-ink">{title}</span>
        <span className="shrink-0 text-[13px] font-medium text-muted">{metricHeader}</span>
      </div>
      {rows.length === 0 ? (
        <div className="px-3 py-8 text-center text-[14px] text-muted">{t.charts.emptyBreakdown}</div>
      ) : (
        <ul className="space-y-1">
          {rows.map((r) => {
            const on = activeId === r.id;
            return (
              <li key={r.id}>
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() => onSelect?.(r.id)}
                  title={`${r.name} · ${r.valueFormatted} · ${shareText(r.sharePct)}`}
                  className={`group relative flex h-12 w-full items-center gap-3 rounded-[10px] px-3 pb-1.5 text-left text-[15px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${on ? selected : 'hover:bg-soft/65'}`}
                >
                  <span aria-hidden className="absolute inset-x-3 bottom-[6px] h-[3px] overflow-hidden rounded-full bg-line/70">
                    <span
                      className={`absolute inset-y-0 left-0 rounded-full transition-opacity group-hover:opacity-100 ${bar} ${on ? 'opacity-100' : 'opacity-75'}`}
                      style={{ width: `${max > 0 ? Math.max(2, Math.min(100, (100 * r.value) / max)) : 0}%` }}
                    />
                  </span>
                  <span className="relative flex min-w-0 flex-1 items-center gap-3">
                    {r.icon && <span className="flex shrink-0 items-center justify-center">{r.icon}</span>}
                    <span className="truncate font-medium text-ink">{r.name}</span>
                  </span>
                  <span className="relative font-medium text-ink tnum">{r.valueFormatted}</span>
                  <span className="relative w-12 text-right text-[14px] text-muted tnum">{shareText(r.sharePct)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
