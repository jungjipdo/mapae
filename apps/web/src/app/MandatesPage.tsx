import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  CornerDownRight,
  Plus,
  X,
} from 'lucide-react';
import { mapaeClient, type IssuedProxyTokenHandoff } from '../data/client';
import { hskTxUrl } from '../data/liveProof';
import type { AppView, EnvironmentTag, MandateItem, WalletAccount, WorkspaceSnapshot } from '../domain/types';
import {
  formatUsd,
  localizeCategory,
  localizeDynamicText,
  localizeMandateStatus,
  useI18n,
} from '../i18n';
import { AssistantLogo, mandateStatusTone, MandateCard, StatusChip, TokenBadge } from '../ui';
import type { SnapshotMutation } from './AppShell';
import {
  computeWalletAllocatedUsd,
  CopyButton,
  passSealState,
  PassStatusChip,
  presentVaultLabel,
  releasedCapUsd,
} from './passKit';

interface MandatesPageProps {
  snapshot: WorkspaceSnapshot;
  highlightMandateId: string | null;
  mutate: SnapshotMutation;
  busy: boolean;
  onNavigate?: (view: AppView) => void;
}

const categories = ['Data API', 'Commerce', 'Cloud', 'Subscriptions'] as const;
const CAP_PRESETS = [25, 50, 100, 250] as const;
const MAX_CAP_USD = 10_000;

const fieldClass = 'h-10 w-full min-w-0 rounded-[10px] border border-line-strong bg-card px-3 text-[14px] text-ink focus-visible:outline-2 focus-visible:outline-accent';
const buttonClass = 'inline-flex h-10 items-center justify-center gap-1.5 rounded-[10px] border border-line-strong bg-card px-3.5 text-[14px] font-medium hover:bg-soft focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50';
const primaryClass = 'inline-flex h-10 items-center justify-center gap-1.5 rounded-[10px] bg-ink px-4 text-[14px] font-medium text-card hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50';

function validCap(value: number): boolean {
  return Number.isFinite(value) && Number.isSafeInteger(Math.round(value * 100)) && value >= 0.01 && value <= MAX_CAP_USD;
}

function selectFundingVault(wallets: WalletAccount[], env: EnvironmentTag): WalletAccount | undefined {
  const connected = wallets.find((w) => w.id === 'w-safe-hsk' && w.connected) ?? wallets.find((w) => w.connected);
  if (env === 'Sandbox') return connected;
  return connected ?? wallets.find((w) => w.id === 'w-safe-hsk') ?? wallets[0];
}

function organize(items: MandateItem[]): Array<{ mandate: MandateItem; depth: number }> {
  const ids = new Set(items.map(({ id }) => id));
  const children = new Map<string, MandateItem[]>();
  for (const item of items) {
    if (item.parentId) children.set(item.parentId, [...(children.get(item.parentId) ?? []), item]);
  }

  const rows: Array<{ mandate: MandateItem; depth: number }> = [];
  const visited = new Set<string>();
  function visit(mandate: MandateItem, depth: number) {
    if (visited.has(mandate.id)) return;
    visited.add(mandate.id);
    rows.push({ mandate, depth });
    for (const child of children.get(mandate.id) ?? []) visit(child, depth + 1);
  }
  for (const item of items) {
    if (!item.parentId || !ids.has(item.parentId)) visit(item, 0);
  }
  for (const item of items) visit(item, 0);
  return rows;
}

/** V2 non-custodial pass technical fields (rendered inside collapsed Technical details disclosure). */
function PassAuthorityDetails({ mandate }: { mandate: MandateItem }) {
  const { t } = useI18n();
  const hasV2 = Boolean(mandate.disposablePassAddress || mandate.hskIssueTxHash || mandate.ownerWalletAddress || mandate.requestId);
  if (!hasV2) return null;
  return (
    <div className="min-w-0" data-testid="pass-authority-details">
      <dl className="grid gap-3 sm:grid-cols-2">
        {mandate.disposablePassAddress && (
          <div className="min-w-0 sm:col-span-2">
            <dt className="text-[13px] text-muted">{t.v2.mandate.passAddress}</dt>
            <dd className="mt-1 flex min-w-0 items-center gap-1">
              <code className="min-w-0 font-mono text-[13px] wrap-anywhere text-ink" data-pass-address={mandate.disposablePassAddress}>
                {mandate.disposablePassAddress}
              </code>
              <CopyButton text={mandate.disposablePassAddress} compact />
            </dd>
          </div>
        )}
        {mandate.hskIssueTxHash && (
          <div className="min-w-0 sm:col-span-2">
            <dt className="text-[13px] text-muted">{t.v2.common.ownerAnchor}</dt>
            <dd className="mt-1 min-w-0">
              <a
                href={hskTxUrl(mandate.hskIssueTxHash)}
                target="_blank"
                rel="noreferrer"
                title={t.v2.common.ownerAnchorHint}
                className="inline-flex max-w-full items-center gap-1 font-mono text-[13px] text-accent underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-accent"
              >
                <span className="wrap-anywhere">{mandate.hskIssueTxHash}</span>
                <ArrowUpRight size={13} strokeWidth={1.75} className="shrink-0" aria-hidden="true" />
              </a>
              <span className="mt-0.5 block text-[12.5px] text-muted">{t.v2.common.ownerAnchorHint}</span>
              {typeof mandate.hskIssueTxVerified === 'boolean' && (
                <span className="mt-1.5 block" data-hsk-issue-verified={String(mandate.hskIssueTxVerified)}>
                  <StatusChip
                    label={mandate.hskIssueTxVerified ? t.v2.honest.verifiedOn177 : t.v2.honest.txUnverified}
                    tone={mandate.hskIssueTxVerified ? 'money' : 'warn'}
                  />
                </span>
              )}
            </dd>
          </div>
        )}
        {mandate.ownerWalletAddress && (
          <div className="min-w-0">
            <dt className="text-[13px] text-muted">{t.v2.mandate.ownerWallet}</dt>
            <dd className="mt-1 font-mono text-[13px] wrap-anywhere text-ink">{mandate.ownerWalletAddress}</dd>
          </div>
        )}
        {mandate.requestId && (
          <div className="min-w-0">
            <dt className="text-[13px] text-muted">{t.v2.mandate.requestId}</dt>
            <dd className="mt-1 font-mono text-[13px] wrap-anywhere text-ink">{mandate.requestId}</dd>
          </div>
        )}
      </dl>
    </div>
  );
}

function Propagation({ mandate }: { mandate: MandateItem }) {
  const { t } = useI18n();
  const verifiedOnchainAnchor =
    mandate.hskIssueTxVerified === true ||
    (Boolean(mandate.hskTxHash) && mandate.hskIssueTxVerified !== false);
  const hskLabel =
    mandate.status === 'revoked'
      ? t.mandates.hskRevoked
      : verifiedOnchainAnchor
        ? t.mandates.hskAnchored
        : t.mandates.hskPending;
  const hskTone =
    mandate.status === 'revoked'
      ? 'danger'
      : verifiedOnchainAnchor
        ? 'money'
        : 'neutral';
  const destinations = [
    ['Sepolia', mandate.ccipDestinations.find(({ chain }) => chain === 'Ethereum Sepolia' || chain === 'Sepolia')?.status],
    ['Base', mandate.ccipDestinations.find(({ chain }) => chain === 'Base' || chain === 'Base Sepolia')?.status],
  ] as const;
  return (
    <div className="flex flex-wrap gap-1.5" aria-label={t.mandates.ccipPropagation}>
      <StatusChip label={`HSK · ${hskLabel}`} tone={hskTone} />
      {destinations.map(([chain, status]) => (
        <StatusChip
          key={chain}
          label={`${chain} · ${
            status === 'simulated'
              ? t.v2.honest.ccipSimulated
              : status === 'mirrored'
                ? t.mandates.ccipMirrored
                : status === 'in_transit'
                  ? t.mandates.ccipInTransit
                  : t.mandates.ccipStandby
          }`}
          tone={status === 'mirrored' ? 'accent' : status === 'in_transit' ? 'warn' : 'neutral'}
        />
      ))}
    </div>
  );
}

function MandateDetails({ mandate, snapshot }: { mandate: MandateItem; snapshot: WorkspaceSnapshot }) {
  const { locale, t } = useI18n();
  const parent = snapshot.mandates.find(({ id }) => id === mandate.parentId);
  const wallet = snapshot.wallets.find(({ id }) => id === mandate.walletId);
  const state = passSealState(mandate);
  const sealed = state === 'sealed' || state === 'revoked';
  const isLivePass = mandate.status === 'active' || mandate.status === 'pending';
  const remaining = isLivePass ? Math.max(0, Number((mandate.capUsd - mandate.spentUsd - mandate.reservedUsd).toFixed(2))) : 0;
  const vaultName = wallet ? presentVaultLabel(wallet.label, locale) : undefined;

  const isClosedOrExpired = mandate.status === 'closed' || mandate.status === 'expired';
  const pct = mandate.capUsd > 0 ? Math.min(100, Math.round((mandate.spentUsd / mandate.capUsd) * 100)) : 0;

  const summaryItems = [
    [t.mandates.assistant, mandate.assistantName],
    [t.mandates.mission, localizeDynamicText(mandate.mission, locale)],
    [t.mandates.categories, mandate.categories.map((c) => localizeCategory(c, locale)).join(', ') || '—'],
    [
      t.mandates.allowance,
      mandate.reservedUsd > 0 && isLivePass
        ? t.mandates.allowanceBreakdown(formatUsd(mandate.spentUsd), formatUsd(mandate.reservedUsd), formatUsd(remaining))
        : `${formatUsd(mandate.spentUsd)} / ${formatUsd(mandate.capUsd)} (${locale === 'ko' ? `잔여 ${formatUsd(remaining)}` : `${formatUsd(remaining)} left`})`,
    ],
    [t.mandates.wallet, vaultName ?? '—'],
    [t.mandates.allowedMerchants, mandate.allowedMerchants.join(', ') || '—'],
    [t.mandates.expires, mandate.expiresAt],
    [t.mandates.parentMandate, parent?.shortId],
  ] as const;

  const hasTechnical = Boolean(
    mandate.disposablePassAddress ||
      mandate.hskIssueTxHash ||
      mandate.ownerWalletAddress ||
      mandate.requestId ||
      mandate.hskTxHash ||
      mandate.ccipMessageId ||
      mandate.ccipDestinations.length > 0,
  );

  return (
    <div className="grid gap-5 border-t border-line bg-soft/45 p-4 sm:p-5 lg:grid-cols-12">
      <div className="min-w-0 lg:col-span-5">
        {isClosedOrExpired ? (
          <div
            className="relative overflow-hidden rounded-[18px] bg-obsidian p-6 text-[#f3f4f7]"
            style={{
              boxShadow:
                'inset 0 1px 0 rgb(255 255 255 / 0.11), 0 22px 44px -18px rgb(10 12 16 / 0.55)',
            }}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <AssistantLogo name={mandate.assistantName} size={34} />
                <div className="min-w-0">
                  <div className="truncate text-[15px] font-semibold text-[#f3f4f7]">{mandate.assistantName}</div>
                  <div className="font-mono text-[13px] text-[#9aa0ae]">{mandate.shortId}</div>
                </div>
              </div>
              <span className="inline-flex shrink-0 items-center rounded-[7px] bg-white/[0.12] px-2.5 py-1 text-[12.5px] font-medium text-[#d9dde6] ring-1 ring-inset ring-white/15">
                {state === 'expired' ? t.v2.passes.statusExpired : t.v2.passes.statusSealed}
              </span>
            </div>

            <div className="mt-6">
              <div className="text-[14px] text-[#9aa0ae]">{localizeDynamicText(mandate.mission, locale)}</div>
              <div className="mt-1.5 flex flex-wrap items-baseline justify-between gap-2">
                <div className="tnum text-[38px] font-semibold leading-none tracking-[-0.032em] text-white sm:text-[42px]">
                  {formatUsd(mandate.capUsd)}
                </div>
                <div className="tnum text-[14px] text-[#b4b9c6]">
                  {locale === 'ko' ? '잔여 ' : 'Left '}
                  <span className="font-semibold text-[#9aa0ae]">{formatUsd(0)}</span>
                </div>
              </div>
            </div>

            <div className="mt-5">
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.1]">
                <div className="h-full rounded-full bg-[#9aa0ae]" style={{ width: `${pct}%` }} />
              </div>
              <div className="mt-2 flex items-center justify-between gap-2 text-[13px] text-[#9aa0ae] tnum">
                <span>
                  {locale === 'ko' ? `정산 ${formatUsd(mandate.spentUsd)} (${pct}%)` : `Settled ${formatUsd(mandate.spentUsd)} (${pct}%)`}
                </span>
                <span className="truncate">{mandate.expiresAt}</span>
              </div>
            </div>

            <div className="mt-5 border-t border-white/[0.09] pt-4 text-[13px] text-[#8d93a1]">
              <div className="truncate font-mono text-[#d9dde6]">
                {mandate.proxyTokenPreview ?? (state === 'expired' ? 'expired' : 'sealed')}
              </div>
              <div className="mt-1 truncate">
                {(mandate.allowedMerchants.length > 0 ? mandate.allowedMerchants : ['Open scope']).join(' · ')}
                {vaultName ? ` · ${vaultName}` : ''}
              </div>
            </div>
          </div>
        ) : (
          <MandateCard
            mandateShortId={mandate.shortId}
            assistantName={mandate.assistantName}
            mission={localizeDynamicText(mandate.mission, locale)}
            capUsd={mandate.capUsd}
            spentUsd={mandate.spentUsd}
            merchants={mandate.allowedMerchants.length > 0 ? mandate.allowedMerchants : ['Open scope']}
            tokenPreview={mandate.proxyTokenPreview ?? 'pending_approval'}
            expiresAt={mandate.expiresAt}
            walletLabel={vaultName}
            status={mandate.status === 'active' ? 'active' : mandate.status === 'pending' ? 'pending' : 'revoked'}
            ccipSimulated={snapshot.env === 'Sandbox' || mandate.ccipDestinations.some(({ status }) => status === 'simulated')}
          />
        )}
      </div>
      <div className="grid min-w-0 content-start gap-4 lg:col-span-7">
        <div className="min-w-0 rounded-[12px] border border-line bg-card p-4">
          <div className="flex flex-wrap items-center gap-2">
            <PassStatusChip mandate={mandate} />
            {sealed && (
              <span className="tnum text-[13px] font-medium text-ink-2" data-authority-sealed="true">
                {t.v2.mandate.sealed(formatUsd(releasedCapUsd(mandate)))}
              </span>
            )}
          </div>
          <dl className="mt-3.5 grid grid-cols-1 gap-x-5 gap-y-3 sm:grid-cols-2">
            {summaryItems.map(([label, value]) =>
              value ? (
                <div key={label} className="min-w-0">
                  <dt className="text-[12.5px] text-muted">{label}</dt>
                  <dd className="tnum mt-0.5 text-[13.5px] font-medium wrap-break-word text-ink">{value}</dd>
                </div>
              ) : null,
            )}
          </dl>
        </div>

        {hasTechnical && (
          <details className="group min-w-0 rounded-[12px] border border-line bg-card">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 text-[13.5px] font-medium text-ink-2 hover:text-ink [&::-webkit-details-marker]:hidden">
              <span>{t.mandates.wizard.technicalDetails}</span>
              <ChevronDown size={15} strokeWidth={1.75} className="shrink-0 text-muted transition-transform group-open:rotate-180" aria-hidden="true" />
            </summary>
            <div className="space-y-4 border-t border-line px-4 py-3.5">
              <PassAuthorityDetails mandate={mandate} />
              <div>
                <div className="text-[12.5px] font-medium text-muted">{t.mandates.ccipPropagation}</div>
                <div className="mt-1.5">
                  <Propagation mandate={mandate} />
                </div>
              </div>
              {(mandate.hskTxHash || mandate.ccipMessageId) && (
                <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {mandate.hskTxHash && (
                    <div className="min-w-0">
                      <dt className="text-[12.5px] text-muted">HSK Anchor Tx</dt>
                      <dd className="mt-0.5 font-mono text-[12.5px] wrap-anywhere text-ink">{mandate.hskTxHash}</dd>
                    </div>
                  )}
                  {mandate.ccipMessageId && (
                    <div className="min-w-0">
                      <dt className="text-[12.5px] text-muted">CCIP Message ID</dt>
                      <dd className="mt-0.5 font-mono text-[12.5px] wrap-anywhere text-ink">{mandate.ccipMessageId}</dd>
                    </div>
                  )}
                </dl>
              )}
            </div>
          </details>
        )}
      </div>
    </div>
  );
}

function PendingRow({
  mandate, snapshot, open, onToggle, mutate, busy, onTokenIssued,
}: {
  mandate: MandateItem;
  snapshot: WorkspaceSnapshot;
  open: boolean;
  onToggle: () => void;
  mutate: SnapshotMutation;
  busy: boolean;
  onTokenIssued: (handoff: IssuedProxyTokenHandoff) => void;
}) {
  const { locale, t } = useI18n();
  const [capInput, setCapInput] = useState(String(mandate.capUsd));
  const cap = Number(capInput);
  function approve(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!validCap(cap)) return;
    void mutate(async (current) => {
      if (!current.mandates.some((item) => item.id === mandate.id && item.status === 'pending')) return current;
      return mapaeClient.approveMandate(current, mandate.id, Math.round(cap * 100) / 100);
    }, t.mandates.toastApproved).then((ok) => {
      if (!ok) return;
      const issued = mapaeClient.takeIssuedToken(mandate.id);
      if (issued) onTokenIssued(issued);
    });
  }
  return (
    <li id={`mandate-${mandate.id}`} className={open ? 'bg-accent/[.05] ring-1 ring-inset ring-accent/20' : undefined}>
      <div className="grid min-w-0 gap-x-4 gap-y-2.5 px-4 py-3.5 md:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_auto] md:items-center">
        <div className="min-w-0">
          <button type="button" aria-expanded={open} onClick={onToggle} className="flex min-w-0 items-start gap-1 rounded-md text-left font-medium focus-visible:outline-2 focus-visible:outline-accent hover:underline">
            {open ? <ChevronDown size={16} strokeWidth={1.5} className="mt-0.5 shrink-0" aria-hidden="true" /> : <ChevronRight size={16} strokeWidth={1.5} className="mt-0.5 shrink-0" aria-hidden="true" />}
            <span className="wrap-break-word">{localizeDynamicText(mandate.mission, locale)}</span>
          </button>
          <div className="mt-1 flex items-center gap-1.5 pl-5 text-sm text-muted">
            <AssistantLogo name={mandate.assistantName} size={18} />
            <span>{mandate.assistantName}</span>
          </div>
        </div>
        <div className="min-w-0 pl-5 text-sm md:pl-0">
          <div className="text-muted">{t.mandates.allowedMerchants}</div>
          <div className="wrap-break-word">{mandate.allowedMerchants.join(', ') || '—'}</div>
        </div>
        <form onSubmit={approve} className="flex flex-wrap items-end gap-2 pl-5 md:pl-0">
          <label className="min-w-0 text-sm text-muted">
            {t.mandates.capUsd}
            <input
              type="number"
              inputMode="decimal"
              min="0.01"
              max={MAX_CAP_USD}
              step="0.01"
              required
              value={capInput}
              onChange={(event) => setCapInput(event.target.value)}
              className="tnum mt-1 block h-9 w-24 rounded-lg border border-line-strong bg-card px-2 text-right text-ink focus-visible:outline-2 focus-visible:outline-accent"
            />
          </label>
          <button type="submit" disabled={busy || !validCap(cap)} className={primaryClass}>{t.actions.approve}</button>
        </form>
      </div>
      {open && <MandateDetails mandate={mandate} snapshot={snapshot} />}
    </li>
  );
}

function NewMandateDialog({
  snapshot, mutate, busy, close, onNavigate,
}: {
  snapshot: WorkspaceSnapshot;
  mutate: SnapshotMutation;
  busy: boolean;
  close: () => void;
  onNavigate?: (view: AppView) => void;
}) {
  const { locale, t } = useI18n();
  const prefersReducedMotion = useReducedMotion();
  const dialog = useRef<HTMLDialogElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const advancingRef = useRef(false);
  const lockTimerRef = useRef<number | null>(null);

  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [direction, setDirection] = useState<1 | -1>(1);
  const [assistantId, setAssistantId] = useState('');
  const [mission, setMission] = useState('');
  const [cap, setCap] = useState('');
  const [selectedCategories, setCategories] = useState<string[]>([]);

  const connectedAssistants = snapshot.connections.filter((c) => c.status === 'Connected');
  const selectedAssistant =
    connectedAssistants.find((c) => c.id === assistantId) ??
    snapshot.connections.find((c) => c.id === assistantId);

  const fundingVault = selectFundingVault(snapshot.wallets, snapshot.env);
  const vaultAvailable = fundingVault
    ? Math.max(
        0,
        Number(
          (
            fundingVault.balanceUsd -
            computeWalletAllocatedUsd(snapshot, fundingVault.id, fundingVault.reservedUsd)
          ).toFixed(2),
        ),
      )
    : 0;
  const enforceVaultCap = snapshot.env === 'Sandbox';

  useEffect(() => {
    const panel = dialog.current;
    if (panel && !panel.open) panel.showModal();
    return () => {
      if (lockTimerRef.current !== null) window.clearTimeout(lockTimerRef.current);
      if (panel?.open) panel.close();
    };
  }, []);

  useEffect(() => {
    const raf = window.requestAnimationFrame(() => {
      headingRef.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [step]);

  function goToStep(nextStep: 1 | 2 | 3 | 4, useTransitionLock = true) {
    if (useTransitionLock && advancingRef.current) return;
    if (useTransitionLock) {
      advancingRef.current = true;
      if (lockTimerRef.current !== null) window.clearTimeout(lockTimerRef.current);
      lockTimerRef.current = window.setTimeout(() => {
        advancingRef.current = false;
        lockTimerRef.current = null;
      }, 160);
    }
    setDirection(nextStep > step ? 1 : -1);
    setStep(nextStep);
  }

  const parsedCap = Number(cap);
  const capInRange = validCap(parsedCap);
  const capExceedsVault = capInRange && enforceVaultCap && (!fundingVault || parsedCap > vaultAvailable);
  const capValid = capInRange && !capExceedsVault;
  const step2Ready = Boolean(mission.trim() && selectedCategories.length > 0);
  const ready = Boolean(assistantId && fundingVault && mission.trim() && capValid && selectedCategories.length > 0);
  const stepMeta = t.mandates.wizard.steps[step - 1];

  async function submitCreate() {
    if (!ready || busy) return;
    const success = await mutate(async (current) => {
      const assistant = current.connections.find(
        (c) => c.id === assistantId && c.status === 'Connected',
      );
      const vault = selectFundingVault(current.wallets, current.env);
      const roundCap = Math.round(parsedCap * 100) / 100;
      if (!assistant || !vault) return current;
      if (current.env === 'Sandbox') {
        const currentAvailable = Math.max(
          0,
          Number(
            (
              vault.balanceUsd -
              computeWalletAllocatedUsd(current, vault.id, vault.reservedUsd)
            ).toFixed(2),
          ),
        );
        if (roundCap > currentAvailable) return current;
      }
      return mapaeClient.createMandate(current, {
        assistantId,
        assistantName: assistant.name,
        walletId: vault.id,
        mission: mission.trim(),
        capUsd: roundCap,
        categories: selectedCategories,
      });
    }, t.mandates.toastCreated);
    if (success) close();
  }

  function handleFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (step === 2) {
      if (step2Ready) goToStep(3);
      return;
    }
    if (step === 3) {
      if (capValid) goToStep(4);
      return;
    }
    if (step === 4) {
      void submitCreate();
    }
  }

  const slideVariants = prefersReducedMotion
    ? {
        enter: { opacity: 1, x: 0 },
        center: { opacity: 1, x: 0 },
        exit: { opacity: 1, x: 0 },
      }
    : {
        enter: (dir: number) => ({ opacity: 0, x: dir > 0 ? 22 : -22 }),
        center: { opacity: 1, x: 0 },
        exit: (dir: number) => ({ opacity: 0, x: dir > 0 ? -22 : 22 }),
      };

  return (
    <dialog
      ref={dialog}
      data-testid="new-mandate-dialog"
      aria-labelledby="wizard-step-title"
      onCancel={(event) => { event.preventDefault(); close(); }}
      onClick={(event) => {
        if (event.target === event.currentTarget && step === 1 && !mission.trim()) close();
      }}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-1.5rem)] max-w-[30rem] overflow-hidden rounded-[20px] border border-line bg-card text-ink shadow-pop backdrop:bg-tip/45"
    >
      <div className="h-1 w-full bg-soft" aria-hidden="true">
        <div
          className="h-full bg-accent transition-all duration-200"
          style={{ width: `${(step / 4) * 100}%` }}
        />
      </div>

      <form onSubmit={handleFormSubmit} className="flex max-h-[calc(100dvh-2.25rem)] flex-col">
        <header className="flex items-center justify-between gap-2 px-5 pt-4 pb-2">
          <div className="flex items-center gap-2">
            {step > 1 ? (
              <button
                type="button"
                onClick={() => goToStep((step - 1) as 1 | 2 | 3, false)}
                aria-label={t.mandates.wizard.back}
                title={t.mandates.wizard.back}
                className="grid size-8 place-items-center rounded-[8px] text-ink-2 hover:bg-soft hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
              >
                <ArrowLeft size={17} strokeWidth={1.75} aria-hidden="true" />
              </button>
            ) : (
              <span className="size-8" aria-hidden="true" />
            )}
            <span className="tnum text-[13px] font-medium text-muted">
              {t.mandates.wizard.stepLabel(step, 4)}
            </span>
          </div>
          <button
            type="button"
            onClick={close}
            title={t.mandates.close}
            aria-label={t.mandates.close}
            className="grid size-8 place-items-center rounded-[8px] text-muted hover:bg-soft hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
          >
            <X size={18} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </header>

        <div className="sr-only" aria-live="polite">
          {t.mandates.wizard.stepLabel(step, 4)} — {stepMeta.title}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-5 pt-2 pb-5">
          <AnimatePresence mode="wait" initial={false} custom={direction}>
            <motion.div
              key={step}
              custom={direction}
              variants={slideVariants}
              initial="enter"
              animate="center"
              exit="exit"
              transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.12, ease: [0.22, 1, 0.36, 1] }}
              className="space-y-4"
            >
              <div>
                <h2
                  id="wizard-step-title"
                  ref={headingRef}
                  tabIndex={-1}
                  className="text-[20px] font-semibold tracking-[-0.02em] text-ink outline-none"
                >
                  {stepMeta.title}
                </h2>
                <p className="mt-1 text-[13.5px] leading-relaxed text-muted">{stepMeta.subtitle}</p>
              </div>

              {step === 1 && (
                connectedAssistants.length === 0 ? (
                  <div
                    data-testid="no-connected-assistants"
                    className="rounded-[14px] border border-line bg-soft/45 p-5 text-center"
                  >
                    <p className="text-[15px] font-semibold text-ink">
                      {t.mandates.wizard.noConnectedTitle}
                    </p>
                    <p className="mt-1.5 text-[13.5px] leading-relaxed text-muted">
                      {t.mandates.wizard.noConnectedBody}
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        close();
                        onNavigate?.('connections');
                      }}
                      className={`${primaryClass} mt-4 w-full sm:w-auto`}
                    >
                      {t.mandates.wizard.connectCta}
                    </button>
                  </div>
                ) : (
                  <ul className="grid gap-2.5">
                    {connectedAssistants.map((c) => {
                      const activeCount = snapshot.mandates.filter(
                        (m) => m.assistantId === c.id && m.status === 'active',
                      ).length;
                      const isSelected = assistantId === c.id;
                      return (
                        <li key={c.id}>
                          <button
                            type="button"
                            data-testid={`wizard-assistant-${c.id}`}
                            onClick={() => {
                              setAssistantId(c.id);
                              setCategories(c.scopes.length > 0 ? [...c.scopes] : ['Commerce']);
                              goToStep(2);
                            }}
                            className={`flex w-full min-w-0 items-center justify-between gap-3 rounded-[14px] border px-4 py-3.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-accent ${
                              isSelected
                                ? 'border-accent bg-accent/[0.06]'
                                : 'border-line bg-card hover:bg-soft/60'
                            }`}
                          >
                            <div className="flex min-w-0 items-center gap-3">
                              <AssistantLogo name={c.name} size={32} />
                              <div className="min-w-0">
                                <div className="truncate text-[15px] font-semibold text-ink">{c.name}</div>
                                <div className="mt-0.5 truncate text-[12.5px] text-muted">
                                  {c.vendor} ·{' '}
                                  {locale === 'ko'
                                    ? `활성 패스 ${c.activePasses ?? activeCount}건`
                                    : `${c.activePasses ?? activeCount} active pass`}
                                </div>
                              </div>
                            </div>
                            <ChevronRight size={17} strokeWidth={1.75} className="shrink-0 text-muted" aria-hidden="true" />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )
              )}

              {step === 2 && (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-2">
                    {t.mandates.wizard.quickPurposes.map((preset) => {
                      const active =
                        selectedCategories.length === 1 &&
                        selectedCategories[0] === preset.category &&
                        mission === preset.mission;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => {
                            setMission(preset.mission);
                            setCategories([preset.category]);
                          }}
                          className={`min-w-0 rounded-[12px] border px-3 py-2.5 text-left text-[13.5px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-accent ${
                            active
                              ? 'border-accent/40 bg-accent/[0.08] text-ink'
                              : 'border-line bg-soft/40 text-ink-2 hover:bg-soft'
                          }`}
                        >
                          <div className="truncate">{preset.label}</div>
                        </button>
                      );
                    })}
                  </div>

                  <label className="grid gap-1.5 text-[13.5px] font-medium text-ink-2">
                    <span>{t.mandates.wizard.missionLabel}</span>
                    <input
                      required
                      maxLength={120}
                      placeholder={t.mandates.wizard.missionPlaceholder}
                      value={mission}
                      onChange={(event) => setMission(event.target.value)}
                      className={fieldClass}
                    />
                  </label>

                  <fieldset>
                    <legend className="mb-2 text-[13.5px] font-medium text-ink-2">
                      {t.mandates.wizard.categoriesLabel}
                    </legend>
                    <div className="flex flex-wrap gap-1.5">
                      {categories.map((category) => {
                        const selected = selectedCategories.includes(category);
                        return (
                          <button
                            key={category}
                            type="button"
                            aria-pressed={selected}
                            onClick={() =>
                              setCategories((current) =>
                                selected ? current.filter((item) => item !== category) : [...current, category],
                              )
                            }
                            className={`min-h-9 rounded-full border px-3 text-[13.5px] font-medium focus-visible:outline-2 focus-visible:outline-accent ${
                              selected
                                ? 'border-accent/35 bg-accent/10 text-ink'
                                : 'border-line-strong text-muted hover:bg-soft'
                            }`}
                          >
                            {localizeCategory(category, locale)}
                          </button>
                        );
                      })}
                    </div>
                  </fieldset>

                  <div className="pt-2">
                    <button
                      type="button"
                      data-testid="wizard-next"
                      disabled={!step2Ready}
                      onClick={() => goToStep(3)}
                      className={`${primaryClass} h-11 w-full text-[15px]`}
                    >
                      {t.mandates.wizard.next}
                    </button>
                  </div>
                </div>
              )}

              {step === 3 && (
                <div className="space-y-4">
                  <div className="rounded-[12px] border border-line bg-soft/45 px-4 py-3">
                    <div className="text-[12.5px] text-muted">{t.mandates.wizard.vaultFundingLabel}</div>
                    <div className="mt-1.5 flex items-baseline justify-between gap-2">
                      <span className="text-[13.5px] font-medium text-ink-2">
                        {t.mandates.wizard.vaultAvailableFormula}
                      </span>
                      <span className="tnum text-[16px] font-semibold text-money">
                        {formatUsd(vaultAvailable)}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    {CAP_PRESETS.map((preset) => {
                      const active = Number(cap) === preset;
                      const exceeds = enforceVaultCap && (!fundingVault || preset > vaultAvailable);
                      return (
                        <button
                          key={preset}
                          type="button"
                          data-testid={`wizard-cap-${preset}`}
                          disabled={exceeds}
                          onClick={() => {
                            setCap(String(preset));
                            goToStep(4);
                          }}
                          className={`tnum flex h-12 items-center justify-center rounded-[12px] border text-[16px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-45 ${
                            active
                              ? 'border-accent bg-accent/[0.08] text-accent'
                              : 'border-line-strong bg-card text-ink hover:bg-soft'
                          }`}
                        >
                          ${preset}
                        </button>
                      );
                    })}
                  </div>

                  <label className="grid gap-1.5 text-[13.5px] font-medium text-ink-2">
                    <span>{t.mandates.wizard.customCapLabel}</span>
                    <input
                      type="number"
                      inputMode="decimal"
                      min="0.01"
                      max={MAX_CAP_USD}
                      step="0.01"
                      placeholder="100"
                      value={cap}
                      onChange={(event) => setCap(event.target.value)}
                      className={`tnum ${fieldClass} h-11 text-[16px] font-semibold`}
                    />
                  </label>
                  {cap.trim() !== '' && !capInRange && (
                    <p className="text-[13px] font-medium text-down" role="alert">
                      {t.mandates.wizard.capRangeError}
                    </p>
                  )}
                  {capExceedsVault && (
                    <p className="text-[13px] font-medium text-down" role="alert">
                      {t.mandates.wizard.capExceedsVault}
                    </p>
                  )}

                  <div className="pt-1">
                    <button
                      type="button"
                      data-testid="wizard-next"
                      disabled={!capValid}
                      onClick={() => goToStep(4)}
                      className={`${primaryClass} h-11 w-full text-[15px]`}
                    >
                      {t.mandates.wizard.next}
                    </button>
                  </div>
                </div>
              )}

              {step === 4 && (
                <div className="space-y-4">
                  <div className="rounded-[14px] border border-line bg-soft/40 p-4">
                    <dl className="space-y-3 text-[14px]">
                      <div className="flex items-center justify-between gap-3">
                        <dt className="text-muted">{t.mandates.assistant}</dt>
                        <dd className="flex min-w-0 items-center gap-2 font-semibold text-ink">
                          {selectedAssistant && <AssistantLogo name={selectedAssistant.name} size={20} />}
                          <span className="truncate">{selectedAssistant?.name ?? assistantId}</span>
                        </dd>
                      </div>
                      <div className="flex items-start justify-between gap-3">
                        <dt className="shrink-0 text-muted">{t.mandates.mission}</dt>
                        <dd className="min-w-0 text-right font-medium wrap-break-word text-ink">{mission.trim()}</dd>
                      </div>
                      <div className="flex items-start justify-between gap-3">
                        <dt className="shrink-0 text-muted">{t.mandates.categories}</dt>
                        <dd className="min-w-0 text-right font-medium text-ink">
                          {selectedCategories.map((c) => localizeCategory(c, locale)).join(', ')}
                        </dd>
                      </div>
                      <div className="flex items-center justify-between gap-3 border-t border-line pt-3">
                        <dt className="text-muted">{t.mandates.capUsd}</dt>
                        <dd className="tnum text-[18px] font-semibold text-ink">{formatUsd(parsedCap)}</dd>
                      </div>
                      <div className="flex items-center justify-between gap-3">
                        <dt className="text-muted">{t.mandates.wizard.fundingSourceLabel}</dt>
                        <dd className="text-right text-[13.5px] font-medium text-ink-2">
                          {t.mandates.wizard.fundingSourceValue}
                        </dd>
                      </div>
                      <div className="flex items-center justify-between gap-3">
                        <dt className="text-muted">{t.mandates.wizard.afterAllocationLabel}</dt>
                        <dd className="tnum text-right text-[13.5px] font-semibold text-money">
                          {formatUsd(Math.max(0, vaultAvailable - parsedCap))}
                        </dd>
                      </div>
                    </dl>
                  </div>

                  <p className="text-center text-[13px] font-medium text-money">
                    {t.mandates.wizard.zeroKeysNote}
                  </p>

                  <button
                    type="submit"
                    data-testid="wizard-submit"
                    disabled={busy || !ready}
                    className={`${primaryClass} h-12 w-full bg-accent text-[15px] font-semibold text-on-accent`}
                  >
                    {t.mandates.wizard.issueCta}
                  </button>
                </div>
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </form>
    </dialog>
  );
}

function MandateAllowance({ mandate }: { mandate: MandateItem }) {
  const { t } = useI18n();
  const { capUsd, spentUsd, reservedUsd } = mandate;
  const spent = capUsd > 0 ? Math.min(100, Math.max(0, (spentUsd / capUsd) * 100)) : 0;
  const reserved = capUsd > 0 ? Math.min(100 - spent, Math.max(0, (reservedUsd / capUsd) * 100)) : 0;
  const isLivePass = mandate.status === 'active' || mandate.status === 'pending';
  const remaining = isLivePass ? Math.max(0, Number((capUsd - spentUsd - reservedUsd).toFixed(2))) : 0;
  const breakdown = t.mandates.allowanceBreakdown(formatUsd(spentUsd), formatUsd(reservedUsd), formatUsd(remaining));
  return (
    <div className="min-w-0 space-y-1.5" title={breakdown} aria-label={breakdown}>
      <div className="tnum text-sm font-medium">
        {formatUsd(spentUsd)} <span className="font-normal text-muted">/ {formatUsd(capUsd)}</span>
      </div>
      <div className="flex h-1.5 overflow-hidden rounded-full bg-line-strong" aria-hidden="true">
        <span className="bg-money" style={{ width: `${spent}%` }} />
        <span className="bg-money/30" style={{ width: `${reserved}%` }} />
      </div>
    </div>
  );
}

export function MandatesPage({ snapshot, highlightMandateId, mutate, busy, onNavigate }: MandatesPageProps) {
  const { locale, t } = useI18n();
  const [showNew, setShowNew] = useState(false);
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const [issuedHandoff, setIssuedHandoff] = useState<IssuedProxyTokenHandoff | null>(null);
  const [copiedToken, setCopiedToken] = useState(false);
  const [selection, setSelection] = useState<{ link: string | null; id: string | null }>();
  const pending = snapshot.mandates.filter(({ status }) => status === 'pending');
  const history = organize(snapshot.mandates.filter(({ status }) => status !== 'pending'));
  const openId = selection && selection.link === highlightMandateId ? selection.id : highlightMandateId;
  const linkedStatus = snapshot.mandates.find(({ id }) => id === highlightMandateId)?.status;

  useEffect(() => {
    if (!highlightMandateId) return;
    const frame = window.requestAnimationFrame(() => {
      const row = document.getElementById(`mandate-${highlightMandateId}`);
      row?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
      row?.querySelector('button')?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [highlightMandateId, linkedStatus]);

  function toggle(id: string) {
    setSelection({ link: highlightMandateId, id: openId === id ? null : id });
  }

  function revoke(id: string) {
    setConfirmRevokeId(null);
    void mutate((current) => {
      if (!current.mandates.some((mandate) => mandate.id === id && mandate.status === 'active')) return current;
      return mapaeClient.revokeMandate(current, id);
    }, t.mandates.toastRevoked);
  }

  return (
    <div className="grid min-w-0 gap-5">
      {issuedHandoff && (
        <section
          aria-label={locale === 'ko' ? '미션 전용 대리 토큰 발급됨' : 'Task-scoped proxy token issued'}
          className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-money/35 bg-money/[0.06] px-4 py-3.5"
        >
          <div className="min-w-0">
            <div className="text-[14px] font-semibold text-ink">
              {locale === 'ko'
                ? `${issuedHandoff.assistantName} 미션 전용 대리 토큰 발급됨 (1회 표시 · 지갑 키 0개)`
                : `Task-scoped proxy token issued for ${issuedHandoff.assistantName} (shown once · 0 wallet keys)`}
            </div>
            <div className="mt-1 font-mono text-[13px] wrap-anywhere text-ink-2" data-issued-proxy-token={issuedHandoff.proxyToken}>
              {issuedHandoff.proxyToken}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(issuedHandoff.proxyToken).catch(() => {});
                setCopiedToken(true);
                window.setTimeout(() => setCopiedToken(false), 1800);
              }}
              className={buttonClass}
            >
              {copiedToken ? <Check size={15} strokeWidth={1.5} aria-hidden="true" /> : <Copy size={15} strokeWidth={1.5} aria-hidden="true" />}
              {copiedToken ? t.actions.copied : t.actions.copy}
            </button>
            <a
              href="/merchants/homecraft/checkout"
              target="_blank"
              rel="noreferrer"
              className={buttonClass}
            >
              <span>{locale === 'ko' ? '머천트 결제 열기' : 'Open checkout'}</span>
              <ArrowUpRight size={15} strokeWidth={1.5} aria-hidden="true" />
            </a>
            <button
              type="button"
              onClick={() => setIssuedHandoff(null)}
              aria-label={t.mandates.close}
              className="grid size-9 place-items-center rounded-[8px] text-muted hover:bg-soft hover:text-ink"
            >
              <X size={16} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </div>
        </section>
      )}
      {pending.length > 0 && (
        <section aria-labelledby="approval-queue" className="min-w-0 overflow-hidden rounded-[14px] border border-line bg-card">
          <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3.5">
            <div className="flex items-center gap-2">
              <h2 id="approval-queue" className="text-[16px] font-semibold">{t.mandates.pendingQueue}</h2>
              <span className="tnum rounded-[6px] bg-warn/20 px-2 py-0.5 text-[13px] font-semibold text-ink">{pending.length}</span>
            </div>
            <button type="button" aria-haspopup="dialog" onClick={() => setShowNew(true)} className={primaryClass}>
              <Plus size={16} strokeWidth={1.5} aria-hidden="true" />{t.actions.newMandate}
            </button>
          </header>
          <ul className="divide-y divide-line">
            {pending.map((mandate) => (
              <PendingRow
                key={mandate.id}
                mandate={mandate}
                snapshot={snapshot}
                open={openId === mandate.id}
                onToggle={() => toggle(mandate.id)}
                mutate={mutate}
                busy={busy}
                onTokenIssued={(handoff) => {
                  setCopiedToken(false);
                  setIssuedHandoff(handoff);
                }}
              />
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="mandate-history" className="min-w-0 overflow-hidden rounded-[14px] border border-line bg-card">
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3.5">
          <h2 id="mandate-history" className="text-[16px] font-semibold">{t.mandates.activeHistorical}</h2>
          {pending.length === 0 && (
            <button type="button" aria-haspopup="dialog" onClick={() => setShowNew(true)} className={primaryClass}>
              <Plus size={16} strokeWidth={1.5} aria-hidden="true" />{t.actions.newMandate}
            </button>
          )}
        </header>
        <div className="hidden grid-cols-[minmax(0,1.6fr)_minmax(0,1.15fr)_minmax(0,0.95fr)_7.5rem] gap-4 border-b border-line bg-side/50 px-4 py-3 text-[13px] font-medium text-muted xl:grid">
          <span>{t.mandates.mission}</span><span>{t.mandates.allowance}</span><span>{t.mandates.status}</span><span className="text-right">{t.mandates.action}</span>
        </div>
        <ul className="divide-y divide-line">
          {history.map(({ mandate, depth }) => {
            const open = openId === mandate.id;
            const confirming = confirmRevokeId === mandate.id;
            return (
              <li key={mandate.id} id={`mandate-${mandate.id}`} className={open ? 'bg-soft/45' : undefined}>
                <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-3 px-4 py-3.5 sm:gap-4 sm:py-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1.15fr)_minmax(0,0.95fr)_7.5rem] xl:items-center">
                  <div className="min-w-0" style={{ paddingInlineStart: `${Math.min(depth, 3)}rem` }}>
                    <button type="button" aria-expanded={open} onClick={() => toggle(mandate.id)} className="flex min-w-0 items-start gap-1.5 rounded-[6px] text-left text-[15px] font-medium hover:underline focus-visible:outline-2 focus-visible:outline-accent">
                      {open ? <ChevronDown size={16} strokeWidth={1.5} className="mt-1 shrink-0" aria-hidden="true" /> : <ChevronRight size={16} strokeWidth={1.5} className="mt-1 shrink-0" aria-hidden="true" />}
                      <span className="wrap-break-word">{localizeDynamicText(mandate.mission, locale)}</span>
                    </button>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 pl-5 text-[13px] text-muted">
                      {mandate.parentId && <span className="mr-0.5 inline-flex items-center gap-1"><CornerDownRight size={13} strokeWidth={1.5} aria-hidden="true" />{t.mandates.delegated}</span>}
                      <AssistantLogo name={mandate.assistantName} size={18} />
                      <span>{mandate.assistantName}</span>
                      <span>·</span>
                      <span className="font-mono">{mandate.shortId}</span>
                    </div>
                  </div>
                  <div className="order-3 min-w-0 xl:order-none"><MandateAllowance mandate={mandate} /></div>
                  <div className="order-2 min-w-0 justify-self-end text-right xl:order-none xl:justify-self-start xl:text-left">
                    <div>
                      <StatusChip
                        label={localizeMandateStatus(mandate.status, locale)}
                        tone={mandateStatusTone(mandate.status)}
                      />
                    </div>
                    {mandate.status === 'active' && <TokenBadge token={mandate.proxyTokenPreview} />}
                  </div>
                  <div className="order-4 justify-self-end xl:order-none">
                    {mandate.status === 'active' && (
                      confirming ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => revoke(mandate.id)}
                            className="inline-flex h-9 items-center rounded-[8px] bg-down px-2.5 text-[13px] font-medium text-white hover:opacity-90"
                          >
                            {locale === 'ko' ? '확인' : 'Confirm'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmRevokeId(null)}
                            className="inline-flex h-9 items-center rounded-[8px] border border-line-strong bg-card px-2 text-[13px] text-muted hover:text-ink"
                          >
                            {t.mandates.cancel}
                          </button>
                        </div>
                      ) : (
                        <button type="button" disabled={busy} onClick={() => setConfirmRevokeId(mandate.id)} className={buttonClass}>{t.actions.revoke}</button>
                      )
                    )}
                  </div>
                </div>
                {open && <MandateDetails mandate={mandate} snapshot={snapshot} />}
              </li>
            );
          })}
          {history.length === 0 && (
            <li className="px-4 py-12 text-center">
              <p className="text-[15px] font-medium text-ink">
                {t.mandates.noHistory}
              </p>
              <p className="mt-1.5 text-[13.5px] text-muted">
                {t.v2.passes.empty}
              </p>
            </li>
          )}
        </ul>
      </section>
      {showNew && (
        <NewMandateDialog
          snapshot={snapshot}
          mutate={mutate}
          busy={busy}
          close={() => setShowNew(false)}
          onNavigate={onNavigate}
        />
      )}
    </div>
  );
}
