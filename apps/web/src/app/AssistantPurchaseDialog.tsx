import { useEffect, useRef, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import { mapaeClient } from '../data/client';
import type { MandateItem, WorkspaceSnapshot } from '../domain/types';
import { formatUsd, localizeDynamicText, useI18n } from '../i18n';
import { AssistantLogo, StatusChip } from '../ui';
import type { SnapshotMutation } from './AppShell';

interface AssistantPurchaseDialogProps {
  mandate: MandateItem | null;
  snapshot: WorkspaceSnapshot;
  mutate: SnapshotMutation;
  busy: boolean;
  onClose: () => void;
  onNavigateActivity?: () => void;
}

interface OrderPreset {
  id: string;
  merchantId: string;
  sku: string;
  titleKo: string;
  titleEn: string;
  subtitleKo: string;
  subtitleEn: string;
  priceLabel: string;
}

const ORDER_PRESETS: readonly OrderPreset[] = [
  {
    id: 'review-api',
    merchantId: 'reviewpulse',
    sku: 'reviews-top20',
    titleKo: '리뷰 데이터 API 조회 지시',
    titleEn: 'Ask AI to query ReviewPulse API',
    subtitleKo: '소액 API 호출 — 한도 내에서 팝업 없이 즉시 자동 정산됩니다.',
    subtitleEn: 'Micro API lookup — settles silently inside your pass cap.',
    priceLabel: '$0.03',
  },
  {
    id: 'humidifier',
    merchantId: 'homecraft',
    sku: 'hc-mist-400',
    titleKo: 'HomeCraft 저소음 가습기 4.2L 주문 지시',
    titleEn: 'Ask AI to buy HomeCraft Humidifier 4.2L',
    subtitleKo: '비서가 견적을 확인한 뒤 잔여 한도 이내면 자동 결제, 초과하면 즉시 차단합니다.',
    subtitleEn: 'AI verifies quote and settles inside cap, or stops pre-sign if over cap.',
    priceLabel: '$100.08',
  },
  {
    id: 'surge-drift',
    merchantId: 'homecraft',
    sku: 'hc-mist-400-surge',
    titleKo: '가격 급등(+11.5%) 상품 주문 테스트',
    titleEn: 'Test +11.5% price-surge order',
    subtitleKo: '설정한 가격 변동 허용폭을 초과하면 자동 보류되어 소유자 승인을 요청합니다.',
    subtitleEn: 'Exceeding your custom slippage limit holds the order for owner approval.',
    priceLabel: '$100.08 → $111.60',
  },
  {
    id: 'filter-2p',
    merchantId: 'homecraft',
    sku: 'hc-filter-2p',
    titleKo: '교체용 필터 2팩 추가 주문 지시',
    titleEn: 'Ask AI to add Replacement Filter 2-Pack',
    subtitleKo: '남은 한도보다 크면 서명 전에 자동 차단되는 한도 보호를 확인합니다.',
    subtitleEn: 'Verifies pre-sign cap enforcement when remaining allowance is exceeded.',
    priceLabel: '$23.04',
  },
];

interface ExecutionResult {
  decision: string;
  reason: string;
  merchantName: string;
  itemSummary: string;
  amountUsd: number;
  orderId: string;
}

export function AssistantPurchaseDialog({
  mandate,
  snapshot,
  mutate,
  busy,
  onClose,
  onNavigateActivity,
}: AssistantPurchaseDialogProps) {
  const { locale, t } = useI18n();
  const isKo = locale === 'ko';
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [runningId, setRunningId] = useState<string | null>(null);
  const [result, setResult] = useState<ExecutionResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const liveMandate = mandate ? snapshot.mandates.find((m) => m.id === mandate.id) ?? mandate : null;

  useEffect(() => {
    const panel = dialogRef.current;
    if (!panel) return;
    if (liveMandate && !panel.open) {
      panel.showModal();
    } else if (!liveMandate && panel.open) {
      panel.close();
    }
  }, [liveMandate]);

  if (!liveMandate) return null;

  const remainingUsd = Math.max(
    0,
    Number((liveMandate.capUsd - liveMandate.spentUsd - liveMandate.reservedUsd).toFixed(2)),
  );
  const driftPct = Number((liveMandate.driftBps / 100).toFixed(1));

  async function runPreset(preset: OrderPreset) {
    if (!liveMandate || runningId || busy) return;
    setRunningId(preset.id);
    setErrorMsg(null);
    setResult(null);
    try {
      let captured: ExecutionResult | null = null;
      await mutate(async (current) => {
        const res = await mapaeClient.runAssistantOrderTest(
          current,
          liveMandate.id,
          preset.merchantId,
          preset.sku,
        );
        const amountUsd = Number((Number(res.receipt.amountUsdcMicros) / 1_000_000).toFixed(2));
        captured = {
          decision: res.receipt.decision,
          reason: res.receipt.reason,
          merchantName: res.receipt.merchantName,
          itemSummary: res.receipt.itemSummary,
          amountUsd,
          orderId: res.receipt.orderId,
        };
        return res.workspace;
      });
      if (captured) setResult(captured);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : isKo ? '비서 자동 결제 실행에 실패했습니다.' : 'Failed to execute assistant order.',
      );
    } finally {
      setRunningId(null);
    }
  }

  function decisionBadge(decision: string): { label: string; tone: 'money' | 'warn' | 'danger' } {
    if (decision === 'settled' || decision === 'auto_settled') {
      return {
        label: decision === 'auto_settled' ? (isKo ? '자동 정산 완료' : 'Auto-settled') : isKo ? '결제 완료' : 'Settled',
        tone: 'money',
      };
    }
    if (decision === 'held_price_drift') {
      return {
        label: isKo ? '가격 변동 보류 (소유자 승인 대기)' : 'Held for price drift',
        tone: 'warn',
      };
    }
    return {
      label: isKo ? '서명 전 자동 차단' : 'Blocked pre-sign',
      tone: 'danger',
    };
  }

  return (
    <dialog
      ref={dialogRef}
      data-testid="assistant-purchase-dialog"
      aria-labelledby="assistant-purchase-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-1.5rem)] max-w-lg overflow-hidden rounded-[20px] border border-line bg-card p-0 text-ink shadow-pop backdrop:bg-tip/50"
    >
      <div className="flex max-h-[calc(100dvh-2rem)] flex-col">
        <header className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0">
            <h2 id="assistant-purchase-title" className="text-[18px] font-semibold tracking-[-0.02em] text-ink">
              {isKo ? 'AI 비서 자동 구매 시연' : 'Test AI Assistant Auto-Purchase'}
            </h2>
            <p className="mt-0.5 text-[13px] text-muted">
              {isKo
                ? `사람이 토큰을 입력할 필요 없이, 승인된 패스를 보유한 ${liveMandate.assistantName}에게 주문을 맡겨보세요.`
                : `No manual token pasting — delegate an order to ${liveMandate.assistantName} using its bound pass.`}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.mandates.close}
            className="grid size-9 shrink-0 place-items-center rounded-[10px] text-muted hover:bg-soft hover:text-ink"
          >
            <X size={18} strokeWidth={1.6} aria-hidden="true" />
          </button>
        </header>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {/* Active Pass Context */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-line bg-soft/45 px-4 py-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <AssistantLogo name={liveMandate.assistantName} size={28} />
              <div className="min-w-0">
                <div className="truncate text-[14px] font-semibold text-ink">{liveMandate.assistantName}</div>
                <div className="truncate text-[12.5px] text-muted">{localizeDynamicText(liveMandate.mission, locale)}</div>
              </div>
            </div>
            <div className="text-right">
              <div className="tnum text-[14px] font-semibold text-money">
                {isKo ? `잔여 ${formatUsd(remainingUsd)}` : `${formatUsd(remainingUsd)} left`}
              </div>
              <div className="tnum text-[12px] text-muted">
                {isKo ? `가격 변동 허용 ±${driftPct}%` : `Slippage guard ±${driftPct}%`}
              </div>
            </div>
          </div>

          {/* Clickable AI Commands */}
          <ul className="grid gap-2.5">
            {ORDER_PRESETS.map((preset) => {
              const isRunning = runningId === preset.id;
              return (
                <li key={preset.id}>
                  <button
                    type="button"
                    disabled={Boolean(runningId) || busy || liveMandate.status !== 'active'}
                    onClick={() => void runPreset(preset)}
                    className="flex w-full min-w-0 items-center justify-between gap-3 rounded-[14px] border border-line bg-card px-4 py-3 text-left transition-colors hover:bg-soft/65 focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50"
                  >
                    <div className="min-w-0">
                      <div className="text-[14px] font-semibold text-ink">
                        {isKo ? preset.titleKo : preset.titleEn}
                      </div>
                      <p className="mt-0.5 text-[12.5px] leading-relaxed text-muted">
                        {isKo ? preset.subtitleKo : preset.subtitleEn}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="tnum text-[13.5px] font-semibold text-ink">{preset.priceLabel}</span>
                      {isRunning && <Loader2 size={15} strokeWidth={1.8} className="motion-safe:animate-spin text-accent" aria-hidden="true" />}
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>

          {errorMsg && (
            <p role="alert" className="rounded-[10px] border border-down/30 bg-down/[0.06] px-3.5 py-2.5 text-[13px] text-down">
              {errorMsg}
            </p>
          )}

          {result && (
            <div
              data-testid="assistant-purchase-result"
              className="space-y-2 rounded-[14px] border border-line bg-soft/50 p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <StatusChip label={decisionBadge(result.decision).label} tone={decisionBadge(result.decision).tone} />
                <span className="tnum text-[15px] font-semibold text-ink">{formatUsd(result.amountUsd)}</span>
              </div>
              <div className="text-[13.5px] font-medium text-ink">
                {result.merchantName} · {localizeDynamicText(result.itemSummary, locale)}
              </div>
              <p className="text-[12.5px] leading-relaxed text-muted">{localizeDynamicText(result.reason, locale)}</p>
              {result.decision === 'held_price_drift' && onNavigateActivity && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onNavigateActivity();
                  }}
                  className="mt-1 inline-flex h-9 items-center rounded-[9px] bg-ink px-3.5 text-[13px] font-medium text-card hover:opacity-90"
                >
                  {isKo ? '결제 원장에서 가격 변동 승인하기' : 'Review price drift in Activity'}
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </dialog>
  );
}
