import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowUpRight, Check, ChevronDown, ChevronRight, Copy, CornerDownRight, Plus, ShieldCheck, X } from 'lucide-react';
import { mapaeClient, type IssuedProxyTokenHandoff } from '../data/client';
import type { MandateItem, WorkspaceSnapshot } from '../domain/types';
import {
  formatUsd,
  localizeCategory,
  localizeDynamicText,
  localizeMandateStatus,
  useI18n,
} from '../i18n';
import { AssistantLogo, mandateStatusIcon, mandateStatusTone, MandateCard, StatusChip, TokenBadge } from '../ui';
import type { SnapshotMutation } from './AppShell';
import { hskTxUrl } from '../data/liveProof';
import { CopyButton, passSealState, PassStatusChip, releasedCapUsd } from './passKit';

interface MandatesPageProps {
  snapshot: WorkspaceSnapshot;
  highlightMandateId: string | null;
  mutate: SnapshotMutation;
  busy: boolean;
}

const categories = ['Data API', 'Commerce', 'Cloud', 'Subscriptions'];
const fieldClass = 'h-10 w-full min-w-0 rounded-[10px] border border-line-strong bg-card px-3 text-[14px] text-ink focus-visible:outline-2 focus-visible:outline-accent';
const buttonClass = 'inline-flex h-10 items-center justify-center gap-1.5 rounded-[10px] border border-line-strong bg-card px-3.5 text-[14px] font-medium hover:bg-soft focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50';
const primaryClass = 'inline-flex h-10 items-center justify-center gap-1.5 rounded-[10px] bg-ink px-4 text-[14px] font-medium text-card hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50';

function validCap(value: number): boolean {
  return Number.isSafeInteger(Math.round(value * 100)) && value >= 0.01;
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

/** V2 non-custodial pass view: isolated pass address, owner anchor, and honest authority-seal status. */
function PassAuthorityDetails({ mandate }: { mandate: MandateItem }) {
  const { t } = useI18n();
  const state = passSealState(mandate);
  const sealed = state === 'sealed' || state === 'revoked';
  const hasV2 = Boolean(mandate.disposablePassAddress || mandate.hskIssueTxHash || mandate.ownerWalletAddress || sealed);
  if (!hasV2) return null;
  return (
    <div className="min-w-0 rounded-[12px] border border-line bg-card p-3.5" data-testid="pass-authority-details">
      <div className="flex flex-wrap items-center gap-2">
        <PassStatusChip mandate={mandate} />
        {sealed && (
          <span className="tnum text-[13px] font-medium text-ink-2" data-authority-sealed="true">
            {t.v2.mandate.sealed(formatUsd(releasedCapUsd(mandate)))}
          </span>
        )}
      </div>
      <dl className="mt-3 grid gap-3 sm:grid-cols-2">
        {mandate.disposablePassAddress && (
          <div className="min-w-0 sm:col-span-2">
            <dt className="text-[13px] text-muted">{t.v2.mandate.passAddress}</dt>
            <dd className="mt-1 flex min-w-0 items-center gap-1">
              <code className="min-w-0 font-mono text-[13px] wrap-anywhere text-ink" data-pass-address={mandate.disposablePassAddress}>{mandate.disposablePassAddress}</code>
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
                    icon={mandate.hskIssueTxVerified ? 'settled' : 'pending'}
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

function MandateDetails({ mandate, snapshot }: { mandate: MandateItem; snapshot: WorkspaceSnapshot }) {
  const { locale, t } = useI18n();
  const parent = snapshot.mandates.find(({ id }) => id === mandate.parentId);
  const wallet = snapshot.wallets.find(({ id }) => id === mandate.walletId);
  const details = [
    [t.mandates.wallet, wallet?.label],
    [t.mandates.expires, mandate.expiresAt],
    [t.mandates.allowedMerchants, mandate.allowedMerchants.join(', ')],
    [t.mandates.categories, mandate.categories.map((c) => localizeCategory(c, locale)).join(', ')],
    [t.mandates.parentMandate, parent?.shortId],
    ['HSK Anchor Tx', mandate.hskTxHash],
    ['CCIP Message ID', mandate.ccipMessageId],
  ] as const;
  return (
    <div className="grid gap-6 border-t border-line bg-soft/45 p-5 lg:grid-cols-12">
      <div className="lg:col-span-5">
        <MandateCard
          mandateShortId={mandate.shortId}
          assistantName={mandate.assistantName}
          mission={localizeDynamicText(mandate.mission, locale)}
          capUsd={mandate.capUsd}
          spentUsd={mandate.spentUsd}
          merchants={mandate.allowedMerchants.length > 0 ? mandate.allowedMerchants : ['Open scope']}
          tokenPreview={mandate.proxyTokenPreview ?? 'pending_approval'}
          expiresAt={mandate.expiresAt}
          walletLabel={wallet?.label}
          status={mandate.status === 'active' ? 'active' : mandate.status === 'pending' ? 'pending' : 'revoked'}
          ccipSimulated={snapshot.env === 'Sandbox' || mandate.ccipDestinations.some(({ status }) => status === 'simulated')}
        />
      </div>
      <div className="grid min-w-0 content-start gap-5 lg:col-span-7">
        <PassAuthorityDetails mandate={mandate} />
        <div className="rounded-[12px] border border-line bg-card p-3.5">
          <div className="text-[13px] font-medium text-muted">{t.mandates.ccipPropagation}</div>
          <div className="mt-2"><Propagation mandate={mandate} /></div>
        </div>
        <dl className="grid content-start grid-cols-2 gap-x-5 gap-y-4 sm:grid-cols-2">
          {details.map(([label, value]) => value ? (
            <div key={label} className="min-w-0">
              <dt className="text-[13px] text-muted">{label}</dt>
              <dd className="tnum mt-1 font-mono text-[13px] wrap-anywhere text-ink">{value}</dd>
            </div>
          ) : null)}
        </dl>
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
      <div className="grid min-w-0 gap-x-4 gap-y-2 px-3 py-3 md:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_auto] md:items-center">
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
  snapshot, mutate, busy, close,
}: {
  snapshot: WorkspaceSnapshot;
  mutate: SnapshotMutation;
  busy: boolean;
  close: () => void;
}) {
  const { locale, t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const [assistantId, setAssistantId] = useState(snapshot.connections[0]?.id ?? '');
  const [walletId, setWalletId] = useState(snapshot.wallets.find(({ connected }) => connected)?.id ?? '');
  const [mission, setMission] = useState('');
  const [cap, setCap] = useState('');
  const [selectedCategories, setCategories] = useState<string[]>(snapshot.connections[0]?.scopes ?? []);

  useEffect(() => {
    const panel = dialog.current;
    panel?.showModal();
    return () => panel?.close();
  }, []);

  const ready = Boolean(assistantId && walletId && mission.trim() && validCap(Number(cap)) && selectedCategories.length);
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready) return;
    const success = await mutate(async (current) => {
      const assistant = current.connections.find(({ id }) => id === assistantId);
      if (!assistant || !current.wallets.some(({ id, connected }) => id === walletId && connected)) return current;
      return mapaeClient.createMandate(current, {
        assistantId,
        assistantName: assistant.name,
        walletId,
        mission: mission.trim(),
        capUsd: Math.round(Number(cap) * 100) / 100,
        categories: selectedCategories,
      });
    }, t.mandates.toastCreated);
    if (success) close();
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="new-mandate-title"
      onCancel={(event) => { event.preventDefault(); close(); }}
      onClick={(event) => { if (event.target === event.currentTarget) close(); }}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-2xl border border-line bg-card text-ink shadow-pop backdrop:bg-tip/40"
    >
      <form onSubmit={create} className="space-y-4 p-4 sm:p-5">
        <header className="flex items-center justify-between gap-2 border-b border-line pb-3">
          <h2 id="new-mandate-title" className="text-lg font-semibold">{t.actions.newMandate}</h2>
          <button type="button" onClick={close} title={t.mandates.close} aria-label={t.mandates.close} className="grid size-9 place-items-center rounded-lg text-muted hover:bg-soft focus-visible:outline-2 focus-visible:outline-accent">
            <X size={18} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </header>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid min-w-0 gap-1 text-sm text-muted">
            {t.mandates.assistant}
            <select
              autoFocus
              required
              value={assistantId}
              onChange={(event) => {
                const id = event.target.value;
                setAssistantId(id);
                setCategories(snapshot.connections.find((entry) => entry.id === id)?.scopes ?? []);
              }}
              className={fieldClass}
            >
              {snapshot.connections.length === 0 && <option value="">{t.mandates.noAssistants}</option>}
              {snapshot.connections.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          <label className="grid min-w-0 gap-1 text-sm text-muted">
            {t.mandates.wallet}
            <select required value={walletId} onChange={(event) => setWalletId(event.target.value)} className={fieldClass}>
              {!walletId && <option value="">{t.mandates.noConnectedWallets}</option>}
              {snapshot.wallets.filter(({ connected }) => connected).map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
          <label className="grid gap-1 text-sm text-muted sm:col-span-2">
            {t.mandates.mission}
            <input required maxLength={120} value={mission} onChange={(event) => setMission(event.target.value)} className={fieldClass} />
          </label>
          <label className="grid gap-1 text-sm text-muted">
            {t.mandates.capUsd}
            <input required type="number" inputMode="decimal" min="0.01" step="0.01" value={cap} onChange={(event) => setCap(event.target.value)} className={`tnum ${fieldClass}`} />
          </label>
        </div>
        <fieldset>
          <legend className="mb-1.5 text-sm text-muted">{t.mandates.categories}</legend>
          <div className="flex flex-wrap gap-1.5">
            {categories.map((category) => {
              const selected = selectedCategories.includes(category);
              return (
                <button
                  key={category}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setCategories((current) => selected ? current.filter((item) => item !== category) : [...current, category])}
                  className={`min-h-9 rounded-full border px-2.5 text-sm focus-visible:outline-2 focus-visible:outline-accent ${selected ? 'border-accent/25 bg-accent/10 text-ink' : 'border-line-strong text-muted hover:bg-soft'}`}
                >
                  {localizeCategory(category, locale)}
                </button>
              );
            })}
          </div>
        </fieldset>
        <footer className="flex justify-end gap-2 border-t border-line pt-3">
          <button type="button" onClick={close} className={buttonClass}>{t.mandates.cancel}</button>
          <button type="submit" disabled={busy || !ready} className={primaryClass}>{t.mandates.createMandate}</button>
        </footer>
      </form>
    </dialog>
  );
}

function MandateAllowance({ mandate }: { mandate: MandateItem }) {
  const { t } = useI18n();
  const { capUsd, spentUsd, reservedUsd } = mandate;
  const spent = capUsd > 0 ? Math.min(100, Math.max(0, spentUsd / capUsd * 100)) : 0;
  const reserved = capUsd > 0 ? Math.min(100 - spent, Math.max(0, reservedUsd / capUsd * 100)) : 0;
  const isLivePass = mandate.status === 'active' || mandate.status === 'pending';
  const remaining = isLivePass ? Math.max(0, Number((capUsd - spentUsd - reservedUsd).toFixed(2))) : 0;
  const breakdown = t.mandates.allowanceBreakdown(formatUsd(spentUsd), formatUsd(reservedUsd), formatUsd(remaining));
  return (
    <div className="min-w-0 space-y-1.5" title={breakdown} aria-label={breakdown}>
      <div className="tnum text-sm font-medium">{formatUsd(spentUsd)} <span className="font-normal text-muted">/ {formatUsd(capUsd)}</span></div>
      <div className="flex h-1.5 overflow-hidden rounded-full bg-line-strong" aria-hidden="true">
        <span className="bg-money" style={{ width: `${spent}%` }} />
        <span className="bg-money/30" style={{ width: `${reserved}%` }} />
      </div>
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
    <div className="flex flex-wrap gap-1" aria-label={t.mandates.ccipPropagation}>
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

export function MandatesPage({ snapshot, highlightMandateId, mutate, busy }: MandatesPageProps) {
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
            <div className="flex items-center gap-2 text-[14px] font-semibold text-ink">
              <ShieldCheck size={16} strokeWidth={1.75} className="shrink-0 text-money" aria-hidden="true" />
              <span>
                {locale === 'ko'
                  ? `${issuedHandoff.assistantName} 미션 전용 대리 토큰 발급됨 (1회 표시 · 지갑 키 0개)`
                  : `Task-scoped proxy token issued for ${issuedHandoff.assistantName} (shown once · 0 wallet keys)`}
              </span>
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
                <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-4 px-4 py-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1.15fr)_minmax(0,0.95fr)_7.5rem] xl:items-center">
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
                  <div className="order-3 xl:order-none"><MandateAllowance mandate={mandate} /></div>
                  <div className="order-2 min-w-0 justify-self-end text-right xl:order-none xl:justify-self-start xl:text-left">
                    <div>
                      <StatusChip
                        label={localizeMandateStatus(mandate.status, locale)}
                        tone={mandateStatusTone(mandate.status)}
                        icon={mandateStatusIcon(mandate.status)}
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
                {locale === 'ko' ? '발급된 결제 패스가 아직 없습니다' : 'No spending passes issued yet'}
              </p>
              <p className="mt-1 text-[13.5px] text-muted">
                {locale === 'ko'
                  ? 'AI 비서가 mapae_request로 승인을 요청하거나, 우측 상단 "+ 새 위임장"으로 미션 전용 패스를 바로 발급할 수 있습니다.'
                  : 'Passes requested by your AI via mapae_request or created with "+ New mandate" appear here.'}
              </p>
            </li>
          )}
        </ul>
      </section>
      {showNew && <NewMandateDialog snapshot={snapshot} mutate={mutate} busy={busy} close={() => setShowNew(false)} />}
    </div>
  );
}
