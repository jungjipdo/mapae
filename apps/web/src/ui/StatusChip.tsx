import {
  AlertTriangle,
  Archive,
  Ban,
  CheckCircle2,
  CircleDashed,
  Clock,
  KeyRound,
  Layers,
  Link2,
  Radio,
  ShieldCheck,
  ShieldOff,
  Zap,
} from 'lucide-react';
import type { StatusChipIcon, StatusChipProps } from './contracts';

const SURFACE: Record<StatusChipProps['tone'], string> = {
  neutral: 'bg-soft/90 text-ink-2 ring-1 ring-inset ring-line-strong/70',
  accent: 'bg-accent/[0.08] text-accent ring-1 ring-inset ring-accent/22',
  money: 'bg-money/[0.085] text-money ring-1 ring-inset ring-money/22',
  warn: 'bg-warn/[0.12] text-[#8d5c00] ring-1 ring-inset ring-warn/32 dark:text-[#f5c04f]',
  danger: 'bg-down/[0.085] text-down ring-1 ring-inset ring-down/22',
};

const ICON_COLOR: Record<StatusChipProps['tone'], string> = {
  neutral: 'text-muted',
  accent: 'text-accent',
  money: 'text-money',
  warn: 'text-warn',
  danger: 'text-down',
};

function renderIcon(icon: StatusChipIcon, tone: StatusChipProps['tone']) {
  const cls = `shrink-0 ${ICON_COLOR[tone]}`;
  switch (icon) {
    case 'settled':
      return <CheckCircle2 size={13} strokeWidth={2} className={cls} aria-hidden="true" />;
    case 'auto':
      return <Zap size={13} strokeWidth={2} className={cls} aria-hidden="true" />;
    case 'held':
      return <AlertTriangle size={13} strokeWidth={2} className={cls} aria-hidden="true" />;
    case 'blocked':
      return <Ban size={13} strokeWidth={2} className={cls} aria-hidden="true" />;
    case 'revoked':
      return <ShieldOff size={13} strokeWidth={2} className={cls} aria-hidden="true" />;
    case 'active':
      return <ShieldCheck size={13} strokeWidth={2} className={cls} aria-hidden="true" />;
    case 'pending':
      return <Clock size={13} strokeWidth={2} className={cls} aria-hidden="true" />;
    case 'closed':
      return <Archive size={13} strokeWidth={2} className={cls} aria-hidden="true" />;
    case 'connected':
      return <Link2 size={13} strokeWidth={2} className={cls} aria-hidden="true" />;
    case 'ready':
      return <CircleDashed size={13} strokeWidth={2} className={cls} aria-hidden="true" />;
    case 'live':
      return <Radio size={13} strokeWidth={2} className={cls} aria-hidden="true" />;
    case 'sandbox':
      return <Layers size={13} strokeWidth={2} className={cls} aria-hidden="true" />;
  }
}

function defaultIconForTone(tone: StatusChipProps['tone']): StatusChipIcon {
  switch (tone) {
    case 'money':
      return 'settled';
    case 'warn':
      return 'held';
    case 'danger':
      return 'blocked';
    case 'accent':
      return 'auto';
    case 'neutral':
      return 'ready';
  }
}

export function StatusChip({
  label,
  tone,
  dot,
  icon,
  variant = 'badge',
}: StatusChipProps & { variant?: 'badge' | 'inline' }) {
  const resolvedIcon = icon ?? (dot || variant === 'inline' ? defaultIconForTone(tone) : undefined);

  return (
    <span
      className={`inline-flex h-[26px] max-w-full items-center gap-1.5 whitespace-nowrap rounded-[7px] px-2.5 text-[12.5px] font-medium leading-none tracking-normal ${SURFACE[tone]}`}
    >
      {resolvedIcon && renderIcon(resolvedIcon, tone)}
      <span className="truncate">{label}</span>
    </span>
  );
}

export function TokenBadge({
  token,
  emptyLabel,
}: {
  token: string | null | undefined;
  emptyLabel?: string;
}) {
  if (!token) {
    if (!emptyLabel) return null;
    return (
      <span className="mt-1.5 inline-flex max-w-full items-center gap-1.5 rounded-[6px] bg-soft/55 px-2 py-0.5 text-[12px] font-medium text-muted ring-1 ring-inset ring-line">
        <CircleDashed size={12} strokeWidth={1.85} className="shrink-0 opacity-70" aria-hidden="true" />
        <span className="truncate">{emptyLabel}</span>
      </span>
    );
  }

  return (
    <span
      className="mt-1.5 inline-flex max-w-full items-center gap-1.5 rounded-[6px] bg-side/85 px-2 py-0.5 font-mono text-[12px] font-medium text-ink-2 ring-1 ring-inset ring-line"
      title={token}
    >
      <KeyRound size={12} strokeWidth={1.85} className="shrink-0 text-muted" aria-hidden="true" />
      <span className="truncate">{token}</span>
    </span>
  );
}
