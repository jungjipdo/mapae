import { Fragment } from 'react';
import type { UtilizationHeatmapProps } from './contracts';
import { formatUsd, localizeDayShort, useI18n } from '../i18n';
import { AssistantLogo } from './AssistantLogo';

function tierClass(pct: number, flagged: boolean): string {
  if (flagged || pct >= 85) {
    return 'bg-warn/30 text-ink underline decoration-2 underline-offset-2';
  }
  if (pct >= 65) return 'bg-accent/25 text-ink';
  if (pct >= 40) return 'bg-accent/15 text-ink';
  return 'bg-accent/[.07] text-ink-2';
}

export function UtilizationHeatmap({
  title,
  days,
  rows,
  onCellClick,
}: UtilizationHeatmapProps) {
  const { locale } = useI18n();
  return (
    <div className="rounded-[14px] border border-line bg-card p-6">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[16px] font-semibold text-ink">{title}</h3>
        <div className="hidden items-center gap-3 text-[13px] text-muted sm:flex">
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-[3px] bg-accent/[.08]" />
            &lt;40%
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-[3px] bg-accent/15" />
            40–64%
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-[3px] bg-accent/25" />
            65–84%
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-[3px] bg-warn/30" />
            85%+
          </span>
        </div>
      </div>

      <div
        role="table"
        aria-label={title}
        className="grid items-center gap-2"
        style={{ gridTemplateColumns: `minmax(108px, 182px) repeat(${days.length}, minmax(0, 1fr))` }}
      >
        <span />
        {days.map((d, idx) => {
          const isLatest = idx === days.length - 1;
          return (
            <span key={d.iso} className="text-center text-[13px] text-muted">
              {localizeDayShort(d.short, locale)}
              <b
                className={`mt-0.5 block tnum text-[14px] font-semibold ${
                  isLatest ? 'text-accent' : 'text-ink-2'
                }`}
              >
                {d.day}
              </b>
            </span>
          );
        })}

        {rows.map((row) => (
          <Fragment key={row.assistant}>
            <span
              className="flex min-w-0 items-center gap-2 pr-1 text-[14px] font-medium text-ink-2"
              title={row.assistant}
            >
              <AssistantLogo name={row.assistant} size={20} />
              <span className="truncate">{row.assistant}</span>
            </span>
            {row.cells.map((cell, idx) => (
              <button
                key={`${row.assistant}-${idx}`}
                type="button"
                onClick={() => onCellClick?.(row.assistant, cell.day)}
                title={`${row.assistant} · ${cell.day} · ${formatUsd(cell.spentUsd)} / ${formatUsd(cell.capUsd, 0)} (${cell.utilizationPct}%)`}
                className={`grid h-10 place-items-center rounded-[10px] tnum text-[13px] font-semibold transition-transform hover:scale-[1.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${tierClass(
                  cell.utilizationPct,
                  cell.flagged,
                )}`}
              >
                {cell.utilizationPct}
              </button>
            ))}
          </Fragment>
        ))}
      </div>
    </div>
  );
}
