import type { ReactNode } from 'react';
import { ShieldCheck } from 'lucide-react';

interface ProductWindowProps {
  pathLabel: string;
  badge?: ReactNode;
  children: ReactNode;
  className?: string;
}

/**
 * L2 Elevated Product Window Chrome — shared by Hero and 5-Act Stage so Landing showcases
 * the real product surface rather than nested wireframe cards.
 */
export function ProductWindow({ pathLabel, badge, children, className = '' }: ProductWindowProps) {
  return (
    <div
      className={`overflow-hidden rounded-[18px] bg-card shadow-window ${className}`}
    >
      <div className="flex h-11 items-center justify-between gap-3 border-b border-line bg-side px-4">
        <div className="flex min-w-0 items-center gap-2">
          <ShieldCheck size={14} strokeWidth={1.7} className="shrink-0 text-muted" aria-hidden="true" />
          <span className="truncate font-mono text-[13px] text-muted">{pathLabel}</span>
        </div>
        {badge && <div className="shrink-0">{badge}</div>}
      </div>
      <div>{children}</div>
    </div>
  );
}
