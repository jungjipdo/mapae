import { useEffect, useState, type ReactNode } from 'react';
import { Check, Copy, Moon, Sun } from 'lucide-react';
import type { MandateItem } from '../domain/types';
import { LocaleToggle, useI18n } from '../i18n';
import { BrandMark, StatusChip } from '../ui';

export const btnSecondary =
  'inline-flex min-h-10 items-center justify-center gap-1.5 rounded-[10px] border border-line-strong bg-card px-3.5 text-[14px] font-medium text-ink hover:bg-soft focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50';
export const btnPrimary =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-[10px] bg-accent px-4 text-[15px] font-semibold text-on-accent hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50';
export const btnInk =
  'inline-flex min-h-10 items-center justify-center gap-1.5 rounded-[10px] bg-ink px-3.5 text-[14px] font-medium text-card hover:opacity-90 focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50';

export function CopyButton({ text, label, compact = false }: { text: string; label?: string; compact?: boolean }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const Icon = copied ? Check : Copy;
  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => setCopied(true)).catch(() => setCopied(false));
      }}
      aria-label={`${label ?? t.v2.common.copy}: ${text}`}
      title={copied ? t.v2.common.copied : t.v2.common.copy}
      className={
        compact
          ? 'grid size-8 shrink-0 place-items-center rounded-[8px] text-muted hover:bg-soft hover:text-ink focus-visible:outline-2 focus-visible:outline-accent'
          : btnSecondary
      }
    >
      <Icon size={15} strokeWidth={1.5} aria-hidden="true" />
      {!compact && <span>{copied ? t.v2.common.copied : (label ?? t.v2.common.copy)}</span>}
    </button>
  );
}

export type PassSealState = 'active' | 'sealed' | 'revoked' | 'pending' | 'expired';

export function passSealState(m: MandateItem): PassSealState {
  switch (m.authorityStatus) {
    case 'sealed_closed':
      return 'sealed';
    case 'sealed_revoked':
      return 'revoked';
    case 'expired':
      return 'expired';
    case 'pending':
      return 'pending';
    case 'active':
      return 'active';
    default:
      break;
  }
  if (m.status === 'pending') return 'pending';
  if (m.status === 'revoked') return 'revoked';
  if (m.status === 'expired') return 'expired';
  if (m.status === 'closed') return 'sealed';
  return 'active';
}

export function PassStatusChip({ mandate }: { mandate: MandateItem }) {
  const { t } = useI18n();
  const state = passSealState(mandate);
  const map = {
    active: { label: t.v2.passes.statusActive, tone: 'money', icon: 'active' },
    sealed: { label: t.v2.passes.statusSealed, tone: 'neutral', icon: 'closed' },
    revoked: { label: t.v2.passes.statusRevoked, tone: 'danger', icon: 'revoked' },
    pending: { label: t.v2.passes.statusPending, tone: 'warn', icon: 'pending' },
    expired: { label: t.v2.passes.statusExpired, tone: 'neutral', icon: 'closed' },
  } as const;
  const v = map[state];
  return <StatusChip label={v.label} tone={v.tone} icon={v.icon} />;
}

/** Unused cap released when a pass is closed/revoked (authority sealed; reservation released, no token transfer). */
export function releasedCapUsd(m: MandateItem): number {
  if (typeof m.releasedAuthorityUsd === 'number' && m.releasedAuthorityUsd >= 0) return m.releasedAuthorityUsd;
  return Math.max(0, Number((m.capUsd - m.spentUsd).toFixed(2)));
}

export function formatCountdown(ms: number): string {
  if (ms <= 0) return '0:00';
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs]);
  return now;
}

/** Minimal standalone surface chrome (brand + EN/KO + theme) for /approve/* and /pair/*. */
export function SurfaceFrame({
  theme,
  onToggleTheme,
  children,
}: {
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const ThemeIcon = theme === 'light' ? Moon : Sun;
  const themeLabel = theme === 'light' ? t.nav.darkTheme : t.nav.lightTheme;
  return (
    <div className="min-h-dvh min-w-0 bg-page text-ink">
      <header className="mx-auto flex w-full max-w-[44rem] items-center justify-between gap-3 px-4 py-4 sm:px-6">
        <a href="/" aria-label={t.brand.homeAria} className="rounded-[10px] px-1 py-1 hover:bg-soft focus-visible:outline-2 focus-visible:outline-accent">
          <BrandMark size={30} showWordmark />
        </a>
        <div className="flex items-center gap-2">
          <LocaleToggle compact />
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={themeLabel}
            title={themeLabel}
            className="grid size-9 shrink-0 place-items-center rounded-[10px] border border-line bg-card text-ink-2 hover:bg-soft hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
          >
            <ThemeIcon size={16} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </div>
      </header>
      <main className="mx-auto w-full max-w-[44rem] min-w-0 px-4 pb-12 sm:px-6">{children}</main>
    </div>
  );
}

export function Notice({
  tone,
  icon,
  title,
  children,
  testId,
}: {
  tone: 'money' | 'warn' | 'danger' | 'neutral' | 'accent';
  icon: ReactNode;
  title: string;
  children?: ReactNode;
  testId?: string;
}) {
  const ring = {
    money: 'border-money/35 bg-money/[0.06]',
    warn: 'border-warn/40 bg-warn/[0.08]',
    danger: 'border-down/35 bg-down/[0.06]',
    neutral: 'border-line-strong bg-soft/60',
    accent: 'border-accent/30 bg-accent/[0.06]',
  }[tone];
  return (
    <section role={tone === 'danger' || tone === 'warn' ? 'alert' : 'status'} data-testid={testId} className={`min-w-0 rounded-[14px] border px-4 py-4 ${ring}`}>
      <div className="flex items-start gap-2.5">
        <span className="mt-0.5 shrink-0">{icon}</span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
          {children && <div className="mt-1 text-[14px] leading-relaxed text-ink-2">{children}</div>}
        </div>
      </div>
    </section>
  );
}
