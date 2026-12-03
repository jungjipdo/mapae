/** Mapae mark: two stacked geometric seals, drawn cleanly with theme tokens. */
export function BrandMark({ size = 26, showWordmark = true }: { size?: number; showWordmark?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2.5 text-ink" aria-label="Mapae">
      <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden className="block shrink-0">
        <rect width="32" height="32" rx="8" fill="var(--color-ink)" />
        <rect x="6" y="7" width="14" height="10" rx="2.5" stroke="var(--color-page)" strokeWidth="1.8" />
        <rect x="12" y="15" width="14" height="10" rx="2.5" fill="var(--color-accent)" stroke="var(--color-page)" strokeWidth="1.6" />
        <circle cx="21.5" cy="20" r="1.5" fill="var(--color-page)" />
      </svg>
      {showWordmark && (
        <span className="text-[17px] font-semibold leading-none tracking-[-0.025em]" aria-hidden>
          Mapae
        </span>
      )}
    </span>
  );
}
