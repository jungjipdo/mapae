import { useState } from 'react';
import { Check, Clock, Copy, ShieldCheck, ShieldOff } from 'lucide-react';
import { formatUsd, useI18n } from '../i18n';
import { AssistantLogo } from './AssistantLogo';

export interface MandateCardProps {
  mandateShortId: string;
  assistantName: string;
  mission: string;
  capUsd: number;
  spentUsd: number;
  merchants: string[];
  tokenPreview: string;
  expiresAt: string;
  walletLabel?: string;
  status: 'active' | 'revoked' | 'pending';
  /** Sandbox: revocation propagation is simulated, never claimed as mirrored. */
  ccipSimulated?: boolean;
  onAction?: () => void;
  actionLabel?: string;
}

/**
 * L3 Signature Product Object — Dark Obsidian Programmable Mandate Card.
 * Built with 1.65:1 physical card proportions, 1px top specular edge, crisp tabular numerals,
 * live allowance gauge, copyable proxy token, and direct kill-switch control.
 */
export function MandateCard({
  mandateShortId,
  assistantName,
  mission,
  capUsd,
  spentUsd,
  merchants,
  tokenPreview,
  expiresAt,
  walletLabel,
  status,
  ccipSimulated = false,
  onAction,
  actionLabel,
}: MandateCardProps) {
  const { locale } = useI18n();
  const [copied, setCopied] = useState(false);

  const pct = capUsd > 0 ? Math.min(100, Math.round((spentUsd / capUsd) * 100)) : 0;
  const remainingUsd = status === 'revoked' ? 0 : Math.max(0, Number((capUsd - spentUsd).toFixed(2)));
  const statusLabel =
    status === 'revoked'
      ? ccipSimulated
        ? locale === 'ko' ? '철회됨 · CCIP 시뮬레이션' : 'Revoked · CCIP simulated'
        : locale === 'ko' ? '철회됨 · CCIP 미러링' : 'Revoked · CCIP mirrored'
      : status === 'pending'
        ? locale === 'ko' ? '승인 대기' : 'Pending approval'
        : locale === 'ko' ? '활성 위임장' : 'Active mandate';
  const statusBadgeClass =
    status === 'revoked'
      ? 'bg-[#ff6b70]/[0.14] text-[#ff9aa0] ring-1 ring-inset ring-[#ff6b70]/25'
      : status === 'pending'
        ? 'bg-[#f4b000]/[0.14] text-[#ffd166] ring-1 ring-inset ring-[#f4b000]/25'
        : 'bg-[#34c48b]/[0.14] text-[#6ce3b3] ring-1 ring-inset ring-[#34c48b]/25';
  const StatusIcon = status === 'revoked' ? ShieldOff : status === 'pending' ? Clock : ShieldCheck;

  async function copyToken() {
    try {
      await navigator.clipboard.writeText(tokenPreview);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div
      className="relative overflow-hidden rounded-[18px] bg-obsidian p-6 text-[#f3f4f7]"
      style={{
        boxShadow:
          'inset 0 1px 0 rgb(255 255 255 / 0.11), 0 22px 44px -18px rgb(10 12 16 / 0.55)',
      }}
    >
      {/* Top Row: Authentic Assistant Icon + Mandate ID + Status */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <AssistantLogo name={assistantName} size={34} />
          <div className="min-w-0">
            <div className="truncate text-[15px] font-semibold text-[#f3f4f7]">{assistantName}</div>
            <div className="font-mono text-[13px] text-[#9aa0ae]">{mandateShortId}</div>
          </div>
        </div>

        <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-[7px] px-2.5 py-1 text-[12.5px] font-medium ${statusBadgeClass}`}>
          <StatusIcon size={13} strokeWidth={1.85} aria-hidden="true" />
          {statusLabel}
        </span>
      </div>

      {/* Mission + Hero Allowance Figure */}
      <div className="mt-6">
        <div className="text-[14px] text-[#9aa0ae]">{mission}</div>
        <div className="mt-1.5 flex flex-wrap items-baseline justify-between gap-2">
          <div className="tnum text-[38px] font-semibold leading-none tracking-[-0.032em] text-white sm:text-[42px]">
            {formatUsd(capUsd)}
          </div>
          <div className="tnum text-[14px] text-[#b4b9c6]">
            {locale === 'ko' ? '잔여 ' : 'Left '}
            <span className={status === 'revoked' ? 'font-semibold text-[#ff6b70]' : 'font-semibold text-[#34c48b]'}>
              {formatUsd(remainingUsd)}
            </span>
          </div>
        </div>
      </div>

      {/* Allowance Meter */}
      <div className="mt-5">
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.1]">
          <div
            className={`h-full rounded-full transition-all duration-200 ${
              status === 'revoked' ? 'bg-[#ff6b70]' : 'bg-[#34c48b]'
            }`}
            style={{ width: `${status === 'revoked' ? 100 : pct}%` }}
          />
        </div>
        <div className="mt-2 flex items-center justify-between gap-2 text-[13px] text-[#9aa0ae] tnum">
          <span>
            {locale === 'ko' ? `정산 ${formatUsd(spentUsd)} (${pct}%)` : `Settled ${formatUsd(spentUsd)} (${pct}%)`}
          </span>
          <span className="truncate">{expiresAt}</span>
        </div>
      </div>

      {/* Bottom Metadata + Action */}
      <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.09] pt-4">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-2">
            <span className="font-mono text-[13px] text-[#d9dde6]">{tokenPreview}</span>
            <button
              type="button"
              onClick={() => void copyToken()}
              aria-label={locale === 'ko' ? '대리 토큰 복사' : 'Copy proxy token'}
              className="inline-flex size-6 items-center justify-center rounded-[6px] text-[#9aa0ae] transition-colors hover:bg-white/[0.1] hover:text-white focus-visible:outline-2 focus-visible:outline-[#7492ff]"
            >
              {copied ? <Check size={14} strokeWidth={1.75} className="text-[#34c48b]" /> : <Copy size={14} strokeWidth={1.5} />}
            </button>
          </div>
          <div className="truncate text-[13px] text-[#8d93a1]">
            {merchants.join(' · ')}
            {walletLabel ? ` · ${walletLabel}` : ''}
          </div>
        </div>

        {onAction && actionLabel && (
          <button
            type="button"
            onClick={onAction}
            className={`inline-flex h-9 shrink-0 items-center justify-center rounded-[10px] px-3.5 text-[14px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-[#7492ff] ${
              status === 'revoked'
                ? 'bg-white/[0.12] text-white hover:bg-white/[0.18]'
                : 'bg-[#cc353c] text-white hover:bg-[#b52c33]'
            }`}
          >
            {actionLabel}
          </button>
        )}
      </div>
    </div>
  );
}
