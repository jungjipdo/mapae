import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Loader2, RefreshCw, X } from 'lucide-react';
import { mapaeClient } from '../data/client';
import { shortHex } from '../data/liveProof';
import type { LiveOnchainChainBalance, MandateItem, WorkspaceSnapshot } from '../domain/types';
import { formatUsd, localizeDynamicText, useI18n } from '../i18n';
import type { SupportedEip3009UsdcChainId } from '../lib/wallet';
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
  merchantName: string;
  uiCategory: 'Data API' | 'Commerce' | 'Cloud';
  sku: string;
  titleKo: string;
  titleEn: string;
  subtitleKo: string;
  subtitleEn: string;
  priceLabel: string;
  effectiveUsd: number;
  surgeDriftBps?: number;
}

const ORDER_PRESETS: readonly OrderPreset[] = [
  {
    id: 'review-api',
    merchantId: 'reviewpulse',
    merchantName: 'ReviewPulse API',
    uiCategory: 'Data API',
    sku: 'reviews-top20',
    titleKo: '리뷰 데이터 API 조회 지시',
    titleEn: 'Ask AI to query ReviewPulse API',
    subtitleKo: '소액 API 호출 — 허용 범위·잔여 한도 내에서 팝업 없이 즉시 자동 정산됩니다.',
    subtitleEn: 'Micro API lookup — settles silently inside scope and remaining cap.',
    priceLabel: '$0.03',
    effectiveUsd: 0.03,
  },
  {
    id: 'drpc-trace',
    merchantId: 'drpc',
    merchantName: 'dRPC Gateway',
    uiCategory: 'Cloud',
    sku: 'trace-burst',
    titleKo: 'dRPC 클라우드 노드 트레이스 팩 결제 지시',
    titleEn: 'Ask AI to buy dRPC Trace Burst Pack',
    subtitleKo: '클라우드 범위 패스(OpenAI dots·Cursor·Claude Code 기본 범위)용 자동 정산 테스트입니다.',
    subtitleEn: 'Cloud-scope order matching default OpenAI dots / Cursor / Claude Code passes.',
    priceLabel: '$56.00',
    effectiveUsd: 56.0,
  },
  {
    id: 'humidifier',
    merchantId: 'homecraft',
    merchantName: 'HomeCraft Store',
    uiCategory: 'Commerce',
    sku: 'hc-mist-400',
    titleKo: 'HomeCraft 저소음 가습기 4.2L 주문 지시',
    titleEn: 'Ask AI to buy HomeCraft Humidifier 4.2L',
    subtitleKo: '비서가 견적을 확인한 뒤 잔여 한도 이내면 자동 결제, 초과하면 서명 전 즉시 차단합니다.',
    subtitleEn: 'AI verifies quote and settles inside cap, or stops pre-sign if over cap.',
    priceLabel: '$100.08',
    effectiveUsd: 100.08,
  },
  {
    id: 'surge-drift',
    merchantId: 'homecraft',
    merchantName: 'HomeCraft Store',
    uiCategory: 'Commerce',
    sku: 'hc-mist-400-surge',
    titleKo: '가격 급등(+11.5%) 상품 주문 테스트',
    titleEn: 'Test +11.5% price-surge order',
    subtitleKo: '잔여 한도($111.60 이상) 내에서 설정한 허용폭을 초과하면 자동 보류되어 소유자 승인을 요청합니다.',
    subtitleEn: 'Within remaining cap (≥$111.60), exceeding your custom slippage limit pauses for owner confirmation.',
    priceLabel: '$100.08 → $111.60',
    effectiveUsd: 111.6,
    surgeDriftBps: 1151,
  },
  {
    id: 'filter-2p',
    merchantId: 'homecraft',
    merchantName: 'HomeCraft Store',
    uiCategory: 'Commerce',
    sku: 'hc-filter-2p',
    titleKo: '교체용 필터 2팩 추가 주문 지시',
    titleEn: 'Ask AI to add Replacement Filter 2-Pack',
    subtitleKo: '남은 한도보다 크면 서명 전에 자동 차단되는 한도 보호를 확인합니다.',
    subtitleEn: 'Verifies pre-sign cap enforcement when remaining allowance is exceeded.',
    priceLabel: '$23.04',
    effectiveUsd: 23.04,
  },
];

function predictPresetOutcome(
  preset: OrderPreset,
  mandate: MandateItem,
  remainingUsd: number,
  isKo: boolean,
): { label: string; tone: 'money' | 'warn' | 'danger' | 'neutral'; inScope: boolean } {
  const catAllowed =
    mandate.categories.length === 0 ||
    mandate.categories.includes(preset.uiCategory) ||
    (preset.uiCategory === 'Commerce' && mandate.categories.includes('Subscriptions'));
  const merchantAllowed =
    mandate.allowedMerchants.length === 0 || mandate.allowedMerchants.includes(preset.merchantName);
  if (!catAllowed || !merchantAllowed) {
    return {
      label: isKo ? '범위 외 차단 예상' : 'Out of scope · will block',
      tone: 'neutral',
      inScope: false,
    };
  }
  if (preset.effectiveUsd > remainingUsd + 0.001) {
    return {
      label: isKo ? '한도 초과 차단 예상' : 'Over cap · will block',
      tone: 'danger',
      inScope: true,
    };
  }
  if (preset.surgeDriftBps && preset.surgeDriftBps > mandate.driftBps) {
    return {
      label: isKo ? '가격 변동 보류 예상' : 'Price drift · will hold',
      tone: 'warn',
      inScope: true,
    };
  }
  return {
    label: isKo ? '자동 정산 예상' : 'In cap · will settle',
    tone: 'money',
    inScope: true,
  };
}

const ONCHAIN_ORDER_PRESETS: readonly OrderPreset[] = [
  {
    id: 'onchain-review-api',
    merchantId: 'reviewpulse',
    merchantName: 'ReviewPulse API',
    uiCategory: 'Data API',
    sku: 'reviews-top20',
    titleKo: 'ReviewPulse API 소액 온체인 결제',
    titleEn: 'Live on-chain ReviewPulse API lookup',
    subtitleKo: '볼트 USDC에서 실제로 $0.03 차감되며 HSP EIP-3009로 온체인 주문이 확정됩니다(가스비 0 ETH).',
    subtitleEn: 'Deducts $0.03 real USDC from your vault and finalizes on-chain via gasless HSP EIP-3009.',
    priceLabel: '$0.03 USDC',
    effectiveUsd: 0.03,
  },
  {
    id: 'onchain-drpc-micro',
    merchantId: 'drpc',
    merchantName: 'dRPC Gateway',
    uiCategory: 'Cloud',
    sku: 'trace-micro',
    titleKo: 'dRPC 마이크로 트레이스 팩 온체인 결제',
    titleEn: 'Live on-chain dRPC Micro Trace Pack',
    subtitleKo: '클라우드 범위 패스에서 실제 $0.08 USDC를 가스리스 온체인 정산합니다.',
    subtitleEn: 'Real $0.08 USDC gasless settlement for Cloud-scoped passes (OpenAI dots / Cursor).',
    priceLabel: '$0.08 USDC',
    effectiveUsd: 0.08,
  },
  {
    id: 'onchain-sensor-mini',
    merchantId: 'homecraft',
    merchantName: 'HomeCraft Store',
    uiCategory: 'Commerce',
    sku: 'hc-sensor-mini',
    titleKo: 'HomeCraft 미니 습도 센서 실제 온체인 주문',
    titleEn: 'Live on-chain HomeCraft Humidity Sensor Mini',
    subtitleKo: '커머스 범위 패스에서 실제 $0.10 USDC를 차감하고 상점 주소로 온체인 전송합니다.',
    subtitleEn: 'Deducts $0.10 real USDC and settles directly to HomeCraft merchant address on-chain.',
    priceLabel: '$0.10 USDC',
    effectiveUsd: 0.1,
  },
  {
    id: 'onchain-sensor-surge',
    merchantId: 'homecraft',
    merchantName: 'HomeCraft Store',
    uiCategory: 'Commerce',
    sku: 'hc-sensor-surge',
    titleKo: '온체인 가격 급등(+20%) 자동 보류 테스트',
    titleEn: 'On-chain +20% surge pre-sign hold test',
    subtitleKo: '가격 변동 허용폭을 넘으면 온체인 서명 전 즉시 보류되어 실제 USDC가 차감되지 않습니다.',
    subtitleEn: 'Halts before EIP-3009 signing when surge exceeds your custom tolerance — 0 USDC spent.',
    priceLabel: '$0.10 → $0.12',
    effectiveUsd: 0.12,
    surgeDriftBps: 2014,
  },
];

interface ExecutionResult {
  decision: string;
  reason: string;
  merchantName: string;
  itemSummary: string;
  amountUsd: number;
  orderId: string;
  isOnchainLive?: boolean;
  settlementTxHash?: string | null;
  explorerTxUrl?: string | null;
  hspFlowId?: string | null;
  remainingChainUsdcUsd?: number;
  chainName?: string;
}

const LIVE_CHAINS: ReadonlyArray<{ chainId: SupportedEip3009UsdcChainId; label: string }> = [
  { chainId: 11155111, label: 'Sepolia' },
  { chainId: 84532, label: 'Base Sepolia' },
  { chainId: 133, label: 'HSK Testnet' },
  { chainId: 421614, label: 'Arb Sepolia' },
];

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
  const initialLiveTotal = snapshot.liveOnchainTotalUsd ?? 0;
  const [execMode, setExecMode] = useState<'onchain' | 'sandbox'>(initialLiveTotal >= 0.03 ? 'onchain' : 'sandbox');
  const [liveChainId, setLiveChainId] = useState<SupportedEip3009UsdcChainId>(11155111);
  const [liveChains, setLiveChains] = useState<LiveOnchainChainBalance[]>(snapshot.liveOnchainBalances ?? []);
  const [refreshingLive, setRefreshingLive] = useState(false);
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

  useEffect(() => {
    if (!liveMandate) return;
    let active = true;
    setRefreshingLive(true);
    void mapaeClient
      .fetchLiveOnchainBalances()
      .then((res) => {
        if (!active || !res.ok) return;
        setLiveChains(res.data.chains);
        const funded = res.data.chains.find((c) => c.rpcOk && c.balanceUsd >= 0.03);
        if (funded) {
          setLiveChainId(funded.chainId as SupportedEip3009UsdcChainId);
          setExecMode('onchain');
        }
      })
      .finally(() => {
        if (active) setRefreshingLive(false);
      });
    return () => {
      active = false;
    };
  }, [liveMandate?.id]);

  if (!liveMandate) return null;

  const remainingUsd = Math.max(
    0,
    Number((liveMandate.capUsd - liveMandate.spentUsd - liveMandate.reservedUsd).toFixed(2)),
  );
  const driftPct = Number((liveMandate.driftBps / 100).toFixed(1));
  const selectedChainBalance =
    liveChains.find((c) => c.chainId === liveChainId) ??
    snapshot.liveOnchainBalances?.find((c) => c.chainId === liveChainId);
  const currentChainUsdc = selectedChainBalance?.rpcOk ? selectedChainBalance.balanceUsd : 0;

  async function refreshBalances() {
    setRefreshingLive(true);
    try {
      const res = await mapaeClient.fetchLiveOnchainBalances();
      if (res.ok) {
        setLiveChains(res.data.chains);
        if (res.data.workspace) {
          await mutate(async () => res.data.workspace!);
        }
      }
    } finally {
      setRefreshingLive(false);
    }
  }

  async function runPreset(preset: OrderPreset) {
    if (!liveMandate || runningId || busy) return;
    setRunningId(preset.id);
    setErrorMsg(null);
    setResult(null);
    try {
      if (execMode === 'onchain') {
        let captured: ExecutionResult | null = null;
        let capturedErr: string | null = null;
        await mutate(async (current) => {
          const res = await mapaeClient.runOnchainAssistantOrder(
            current,
            liveMandate.id,
            preset.merchantId,
            preset.sku,
            liveChainId,
          );
          if (res.receipt) {
            const amountUsd = Number((Number(res.receipt.amountUsdcMicros) / 1_000_000).toFixed(4));
            captured = {
              decision: res.receipt.decision,
              reason: res.receipt.reason,
              merchantName: res.receipt.merchantName,
              itemSummary: res.receipt.itemSummary,
              amountUsd,
              orderId: res.receipt.orderId,
              isOnchainLive: true,
              settlementTxHash: res.settlementTxHash ?? res.receipt.settlementTxHash ?? null,
              explorerTxUrl: res.explorerTxUrl ?? null,
              hspFlowId: res.hspFlowId ?? res.receipt.hspFlowId ?? null,
              remainingChainUsdcUsd: res.remainingChainUsdcUsd,
              chainName: res.chainName,
            };
          } else if (res.error) {
            if (res.error === 'INSUFFICIENT_ONCHAIN_USDC') {
              capturedErr = isKo
                ? `${res.chainName ?? '선택 체인'} 전용 볼트 잔액(${(res.availableUsd ?? 0).toFixed(2)} USDC)이 부족합니다(필요 ${(res.requiredUsd ?? preset.effectiveUsd).toFixed(4)} USDC). "볼트 · 결제 패스"에서 전용 볼트에 테스트넷 USDC를 입금해 주세요.`
                : `Insufficient on-chain USDC on ${res.chainName ?? 'selected chain'} (${(res.availableUsd ?? 0).toFixed(2)} available, ${(res.requiredUsd ?? preset.effectiveUsd).toFixed(4)} required). Deposit testnet USDC in Vault & Passes.`;
            } else {
              capturedErr = isKo
                ? `실제 온체인 결제 실행에 실패했습니다 (${res.error}).`
                : `Live on-chain payment failed (${res.error}).`;
            }
          }
          return res.workspace ?? current;
        });
        if (captured) setResult(captured);
        if (capturedErr) setErrorMsg(capturedErr);
        void refreshBalances();
        return;
      }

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

          {/* Mode switcher: Live On-Chain Gasless EIP-3009 Settlement vs Sandbox Simulation */}
          <div role="tablist" className="grid grid-cols-2 rounded-[10px] border border-line bg-soft p-0.5 text-[13px] font-medium">
            <button
              type="button"
              role="tab"
              data-testid="purchase-mode-onchain"
              aria-selected={execMode === 'onchain'}
              onClick={() => {
                setExecMode('onchain');
                setResult(null);
                setErrorMsg(null);
              }}
              className={`h-9 rounded-[8px] px-2.5 transition-colors ${
                execMode === 'onchain' ? 'bg-card text-ink shadow-card' : 'text-muted hover:text-ink'
              }`}
            >
              {isKo ? '실제 온체인 결제 (EIP-3009)' : 'Live on-chain (EIP-3009)'}
            </button>
            <button
              type="button"
              role="tab"
              data-testid="purchase-mode-sandbox"
              aria-selected={execMode === 'sandbox'}
              onClick={() => {
                setExecMode('sandbox');
                setResult(null);
                setErrorMsg(null);
              }}
              className={`h-9 rounded-[8px] px-2.5 transition-colors ${
                execMode === 'sandbox' ? 'bg-card text-ink shadow-card' : 'text-muted hover:text-ink'
              }`}
            >
              {isKo ? '샌드박스 시뮬레이션' : 'Sandbox simulation'}
            </button>
          </div>

          {execMode === 'onchain' && (
            <div className="space-y-2.5 rounded-[12px] border border-line bg-soft/35 p-3.5 text-[12.5px]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-ink">
                  {isKo ? '결제 체인 · 전용 볼트 실시간 잔액' : 'Settlement chain & live vault balance'}
                </span>
                <button
                  type="button"
                  disabled={refreshingLive}
                  onClick={() => void refreshBalances()}
                  className="inline-flex items-center gap-1 text-[12px] font-medium text-accent hover:underline disabled:opacity-50"
                >
                  <RefreshCw size={12} className={refreshingLive ? 'motion-safe:animate-spin' : ''} aria-hidden="true" />
                  <span>{isKo ? '잔액 새로고침' : 'Refresh'}</span>
                </button>
              </div>
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                {LIVE_CHAINS.map((ch) => {
                  const bal = liveChains.find((c) => c.chainId === ch.chainId);
                  const active = liveChainId === ch.chainId;
                  return (
                    <button
                      key={ch.chainId}
                      type="button"
                      onClick={() => setLiveChainId(ch.chainId)}
                      className={`rounded-[9px] border px-2.5 py-2 text-left transition-colors ${
                        active ? 'border-accent bg-accent/[0.08] text-ink' : 'border-line bg-card text-ink-2 hover:bg-soft'
                      }`}
                    >
                      <div className="truncate text-[12px] font-semibold">{ch.label}</div>
                      <div className={`tnum mt-0.5 text-[11.5px] ${bal && bal.balanceUsd > 0 ? 'font-semibold text-money' : 'text-muted'}`}>
                        {bal ? `${bal.balanceUsd.toFixed(2)} USDC` : '0.00 USDC'}
                      </div>
                    </button>
                  );
                })}
              </div>
              {currentChainUsdc < 0.03 && (
                <p className="text-[12px] leading-relaxed text-muted">
                  {isKo
                    ? `현재 선택한 체인의 전용 볼트(${shortHex(snapshot.workspaceVaultAddress ?? '', 6, 4)}) 잔액이 0.00 USDC입니다. "볼트 · 결제 패스"에서 테스트넷 USDC를 $0.10 이상 입금하면 즉시 실제 온체인 결제가 완료됩니다.`
                    : `Selected chain vault (${shortHex(snapshot.workspaceVaultAddress ?? '', 6, 4)}) holds 0.00 USDC. Deposit ≥$0.10 testnet USDC in Vault & Passes to run live on-chain checkout.`}
                </p>
              )}
            </div>
          )}

          {/* Clickable AI Commands (sorted so scope-matching presets appear first) */}
          <ul className="grid gap-2.5">
            {[...(execMode === 'onchain' ? ONCHAIN_ORDER_PRESETS : ORDER_PRESETS)]
              .map((preset) => ({
                preset,
                prediction: predictPresetOutcome(preset, liveMandate, remainingUsd, isKo),
              }))
              .sort((a, b) => Number(b.prediction.inScope) - Number(a.prediction.inScope))
              .map(({ preset, prediction }) => {
              const isRunning = runningId === preset.id;
              return (
                <li key={preset.id}>
                  <button
                    type="button"
                    data-testid={`assistant-preset-${preset.id}`}
                    disabled={Boolean(runningId) || busy || liveMandate.status !== 'active'}
                    onClick={() => void runPreset(preset)}
                    className="flex w-full min-w-0 items-center justify-between gap-3 rounded-[14px] border border-line bg-card px-4 py-3 text-left transition-colors hover:bg-soft/65 focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[14px] font-semibold text-ink">
                          {isKo ? preset.titleKo : preset.titleEn}
                        </span>
                        <StatusChip label={prediction.label} tone={prediction.tone} />
                      </div>
                      <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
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
                <div className="flex flex-wrap items-center gap-1.5">
                  <StatusChip label={decisionBadge(result.decision).label} tone={decisionBadge(result.decision).tone} />
                  {result.isOnchainLive && (
                    <StatusChip label={result.chainName ? `${result.chainName} 온체인` : isKo ? '실제 온체인' : 'Live On-Chain'} tone="accent" />
                  )}
                </div>
                <span className="tnum text-[15px] font-semibold text-ink">
                  {result.isOnchainLive ? `${result.amountUsd.toFixed(4)} USDC` : formatUsd(result.amountUsd)}
                </span>
              </div>
              <div className="text-[13.5px] font-medium text-ink">
                {result.merchantName} · {localizeDynamicText(result.itemSummary, locale)}
              </div>
              <p className="text-[12.5px] leading-relaxed text-muted">{localizeDynamicText(result.reason, locale)}</p>
              {result.settlementTxHash && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-money/30 bg-money/[0.06] px-3 py-2 text-[12.5px]">
                  <span className="font-mono text-ink">{shortHex(result.settlementTxHash, 10, 8)}</span>
                  {result.explorerTxUrl && (
                    <a
                      href={result.explorerTxUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-medium text-accent hover:underline"
                    >
                      <span>{isKo ? '블록 탐색기에서 확인' : 'Verify on Explorer'}</span>
                      <ArrowUpRight size={13} aria-hidden="true" />
                    </a>
                  )}
                </div>
              )}
              {typeof result.remainingChainUsdcUsd === 'number' && (
                <div className="tnum text-[12.5px] text-ink-2">
                  {isKo
                    ? `차감 후 볼트 실제 온체인 잔액: ${result.remainingChainUsdcUsd.toFixed(4)} USDC`
                    : `Remaining live vault balance: ${result.remainingChainUsdcUsd.toFixed(4)} USDC`}
                </div>
              )}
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
