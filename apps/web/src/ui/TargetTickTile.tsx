import type { TargetTickTileProps } from './contracts';
import { useI18n } from '../i18n';
import { usdWhole } from './format';

const TICKS = 56;

/** Single L1 panel (no nested grey shell): title row, bold allowance metric, 56-tick gauge, remaining footer. */
export function TargetTickTile({ label, periodLabel, currentUsd, targetUsd, footerLeft }: TargetTickTileProps) {
  const { t } = useI18n();
  const hasTarget = targetUsd > 0;
  const pct = hasTarget ? (currentUsd / targetUsd) * 100 : 0;
  const filled = Math.min(TICKS, Math.round((Math.min(100, pct) / 100) * TICKS));

  return (
    <div className="rounded-[14px] border border-line bg-card p-6">
      <div className="flex items-center justify-between gap-3 text-[14px]">
        <span className="truncate font-medium text-ink">{label}</span>
        <span className="shrink-0 text-[13px] text-muted">{periodLabel}</span>
      </div>

      <div className="mt-4 flex flex-wrap items-baseline gap-x-2">
        <span className="text-[36px] font-semibold leading-none tracking-[-0.032em] text-ink tnum">
          {usdWhole(currentUsd)}
        </span>
        {hasTarget && (
          <span className="text-[14px] text-muted tnum">{t.charts.ofTarget(usdWhole(targetUsd))}</span>
        )}
      </div>

      {hasTarget && (
        <>
          <div
            role="progressbar"
            aria-label={label}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(pct)}
            title={`${usdWhole(currentUsd)} ${t.charts.ofTarget(usdWhole(targetUsd))}`}
            className="mt-5 flex h-8 items-stretch justify-between"
          >
            {Array.from({ length: TICKS }, (_, i) => (
              <span
                key={i}
                className={`w-[2.5px] shrink-0 rounded-full ${i < filled ? 'bg-money' : 'bg-line-strong/45'}`}
              />
            ))}
          </div>
          <div className="mt-4 flex items-center justify-between gap-3 border-t border-line pt-3.5 text-[14px]">
            <span className="truncate text-ink-2">{footerLeft}</span>
            <span className="shrink-0 font-semibold text-ink tnum">{Math.round(pct)}%</span>
          </div>
        </>
      )}
    </div>
  );
}
