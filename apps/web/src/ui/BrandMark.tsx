import { useId } from 'react';

const HORSE_PATH =
  'M17.6 66 L17 57 L15.5 49 L11.5 46 L16 42 L13 37.5 L18.5 34.5 L16.5 30 L22 28 L20.5 23.5 L25.5 22.5 L24.5 12.5 L29 19 L31.5 11 L34 19.5 C39.5 21.5 44.5 27.5 48.5 35 C50.3 38.6 49.2 43 45.2 43.2 C41.8 43.4 38.8 41 36.6 38.4 C34.6 44 34.6 50.5 36.5 57 L37.4 66 Z';

/** Mapae mark: a round seal (마패) with a horse head cut out, optically balanced for circular lockups. */
export function BrandMark({ size = 30, showWordmark = true }: { size?: number; showWordmark?: boolean }) {
  const clipId = useId();
  const wordmarkClass =
    size >= 32
      ? 'text-[18px] font-semibold leading-none tracking-[-0.028em]'
      : size <= 26
        ? 'text-[16px] font-semibold leading-none tracking-[-0.022em]'
        : 'text-[17px] font-semibold leading-none tracking-[-0.025em]';
  return (
    <span className="inline-flex items-center gap-2 text-ink" aria-label="Mapae">
      <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden className="block shrink-0 rounded-full">
        <defs>
          <clipPath id={clipId}>
            <circle cx="32" cy="32" r="27" />
          </clipPath>
        </defs>
        <circle cx="32" cy="32" r="30" fill="var(--color-ink)" />
        {/* translate(2 1) puts the silhouette's optical center (between bbox and area centroid) on the circle center */}
        <g clipPath={`url(#${clipId})`}>
          <g transform="translate(2 1)">
            <path d={HORSE_PATH} fill="var(--color-page)" />
            <circle cx="34.6" cy="27" r="1.9" fill="var(--color-ink)" />
            <circle cx="46" cy="39.2" r="1.2" fill="var(--color-ink)" />
          </g>
        </g>
      </svg>
      {showWordmark && (
        <span className={wordmarkClass} aria-hidden>
          Mapae
        </span>
      )}
    </span>
  );
}
