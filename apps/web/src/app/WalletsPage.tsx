import { useEffect, useRef, useState, type FormEvent } from 'react';
import { FlaskConical, Link2, Plus, ShieldCheck, X } from 'lucide-react';
import { mapaeClient } from '../data/client';
import type { MandateItem, WalletAccount, WorkspaceSnapshot } from '../domain/types';
import { formatUsd, localizeDynamicText, useI18n } from '../i18n';
import { AssistantLogo, Sparkline, StatusChip } from '../ui';
import type { SnapshotMutation } from './AppShell';
import { CopyButton, passSealState, PassStatusChip, releasedCapUsd } from './passKit';

interface WalletsPageProps {
  snapshot: WorkspaceSnapshot;
  mutate: SnapshotMutation;
  busy: boolean;
}

const count = (value: number) => value.toLocaleString('en-US');
const walletColumns = 'xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.45fr)_6.25rem]';
const railColumns = 'xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,0.75fr)_minmax(0,0.53fr)_minmax(0,0.75fr)_minmax(0,0.6fr)_5.5rem_7rem]';
const passColumns = 'xl:grid-cols-[minmax(0,1.5fr)_minmax(0,0.9fr)_minmax(0,0.9fr)_minmax(0,1fr)_minmax(0,1.1fr)]';
const actionClass = 'inline-flex h-10 items-center justify-center gap-1.5 rounded-[10px] border border-line-strong bg-card px-3.5 text-[14px] font-medium whitespace-nowrap hover:bg-soft focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50';

function chainLabel({ chainName, chainId }: WalletAccount): string {
  return chainName === 'HashKey Chain' ? `HSK ${chainId}` : chainName;
}

function TopUpDialog({
  wallet, mutate, busy, close, sandbox,
}: {
  wallet: WalletAccount;
  mutate: SnapshotMutation;
  busy: boolean;
  close: () => void;
  sandbox: boolean;
}) {
  const { t } = useI18n();
  const [amount, setAmount] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const cents = Math.round(Number(amount) * 100);
  const validAmount = cents >= 1 && Number.isSafeInteger(cents + Math.round(wallet.balanceUsd * 100));

  useEffect(() => {
    const panel = dialog.current;
    panel?.showModal();
    return () => panel?.close();
  }, []);

  async function topUp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!validAmount) return;
    const success = await mutate((current) => {
      if (!current.wallets.some(({ id, connected }) => id === wallet.id && connected)) return current;
      return mapaeClient.fundWallet(current, wallet.id, cents / 100);
    }, sandbox ? t.v2.honest.limitAdjusted : t.wallets.toastFunded);
    if (success) close();
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="fund-wallet-title"
      onCancel={(event) => { event.preventDefault(); close(); }}
      onClick={(event) => { if (event.target === event.currentTarget) close(); }}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-sm overflow-y-auto rounded-2xl border border-line bg-card text-ink shadow-pop backdrop:bg-tip/40"
    >
      <form onSubmit={topUp} className="space-y-4 p-4">
        <header className="flex items-start justify-between gap-2 border-b border-line pb-3">
          <div className="min-w-0">
            <h2 id="fund-wallet-title" className="text-lg font-semibold">{sandbox ? t.v2.honest.adjustLimit : t.actions.topUp}</h2>
            <div className="mt-1 text-sm text-muted">{wallet.label}</div>
            {sandbox && <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted">{t.v2.honest.poolsSubtitle}</p>}
          </div>
          <button type="button" onClick={close} title={t.mandates.close} aria-label={t.mandates.close} className="grid size-9 shrink-0 place-items-center rounded-lg text-muted hover:bg-soft focus-visible:outline-2 focus-visible:outline-accent">
            <X size={18} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </header>
        <label className="grid gap-1 text-sm text-muted">
          {t.wallets.amountUsd}
          <input
            autoFocus
            required
            type="number"
            inputMode="decimal"
            min="0.01"
            step="0.01"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            className="tnum min-h-10 min-w-0 rounded-lg border border-line-strong bg-card px-3 text-ink focus-visible:outline-2 focus-visible:outline-accent"
          />
        </label>
        <footer className="flex justify-end gap-2 border-t border-line pt-3">
          <button type="button" onClick={close} className={actionClass}>{t.mandates.cancel}</button>
          <button type="submit" disabled={busy || !validAmount} className="min-h-9 rounded-lg bg-accent px-3 font-medium text-on-accent hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50">
            {sandbox ? t.v2.honest.adjustLimit : t.actions.topUp}
          </button>
        </footer>
      </form>
    </dialog>
  );
}

function ScopedPassesSection({ mandates }: { mandates: MandateItem[] }) {
  const { locale, t } = useI18n();
  const passes = [...mandates].sort((a, b) => {
    const rank = (m: MandateItem) => (passSealState(m) === 'active' ? 0 : passSealState(m) === 'pending' ? 1 : 2);
    return rank(a) - rank(b) || b.createdAt.localeCompare(a.createdAt);
  });
  return (
    <section aria-labelledby="scoped-passes" data-testid="scoped-passes" className="min-w-0 overflow-hidden rounded-[14px] border border-line bg-card">
      <header className="border-b border-line px-4 py-3.5">
        <h2 id="scoped-passes" className="text-[16px] font-semibold">{t.v2.passes.title}</h2>
        <p className="mt-1 flex items-start gap-1.5 text-[13.5px] leading-relaxed text-ink-2">
          <ShieldCheck size={15} strokeWidth={1.75} className="mt-0.5 shrink-0 text-money" aria-hidden="true" />
          {t.v2.passes.note}
        </p>
      </header>
      <div className={`hidden gap-4 border-b border-line bg-side/50 px-4 py-3 text-[13px] font-medium text-muted xl:grid ${passColumns}`}>
        <span>{t.v2.passes.pass}</span><span>{t.v2.passes.assistant}</span><span className="text-right">{t.v2.passes.spentCap}</span><span className="text-right">{t.v2.passes.remaining}</span><span>{t.v2.passes.status}</span>
      </div>
      <ul className="max-h-[26rem] divide-y divide-line overflow-y-auto">
        {passes.map((m) => {
          const state = passSealState(m);
          const remaining = state === 'active' || state === 'pending' ? Math.max(0, m.capUsd - m.spentUsd - m.reservedUsd) : 0;
          return (
            <li key={m.id} className={`grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-2 p-4 xl:items-center ${passColumns}`}>
              <div className="min-w-0">
                {m.disposablePassAddress ? (
                  <span className="flex min-w-0 items-center gap-1">
                    <code className="min-w-0 font-mono text-[13px] wrap-anywhere text-ink" data-pass-address={m.disposablePassAddress}>{m.disposablePassAddress}</code>
                    <CopyButton text={m.disposablePassAddress} compact />
                  </span>
                ) : (
                  <span className="text-[13px] text-muted">{state === 'pending' ? t.v2.passes.noAddress : '—'}</span>
                )}
                <div className="mt-0.5 truncate text-[13px] text-muted">{localizeDynamicText(m.mission, locale)}</div>
              </div>
              <div className="order-3 flex min-w-0 items-center gap-1.5 text-[14px] xl:order-none">
                <AssistantLogo name={m.assistantName} size={20} />
                <span className="truncate">{m.assistantName}</span>
              </div>
              <div className="order-2 tnum text-right text-[14px] xl:order-none">
                <span className="font-medium text-ink">{formatUsd(m.spentUsd)}</span>
                <span className="text-muted"> / {formatUsd(m.capUsd)}</span>
              </div>
              <div className="order-4 tnum text-right text-[14px] xl:order-none">
                <span className="mr-1 text-[13px] text-muted xl:sr-only">{t.v2.passes.remaining}</span>
                <span className={remaining > 0 ? 'font-medium text-money' : 'text-muted'}>{formatUsd(remaining)}</span>
                {(state === 'sealed' || state === 'revoked') && (
                  <span className="block text-[12px] text-muted">{t.v2.mandate.sealed(formatUsd(releasedCapUsd(m)))}</span>
                )}
              </div>
              <div className="order-5 col-span-2 min-w-0 xl:order-none xl:col-span-1"><PassStatusChip mandate={m} /></div>
            </li>
          );
        })}
        {passes.length === 0 && <li className="px-4 py-10 text-center text-[15px] text-muted">{t.v2.passes.empty}</li>}
      </ul>
    </section>
  );
}

export function WalletsPage({ snapshot, mutate, busy }: WalletsPageProps) {
  const { locale, t } = useI18n();
  const isKo = locale === 'ko';
  const [topUpId, setTopUpId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'pools' | 'passes'>('pools');
  const sandbox = snapshot.env === 'Sandbox';
  const selectedWallet = snapshot.wallets.find(({ id }) => id === topUpId);
  const connected = snapshot.wallets.filter((wallet) => wallet.connected);
  const available = connected.reduce((sum, wallet) => sum + Math.max(0, wallet.balanceUsd - wallet.reservedUsd), 0);
  const reserved = connected.reduce((sum, wallet) => sum + wallet.reservedUsd, 0);
  const activeRailsCount = snapshot.rails.filter(({ status }) => status === 'Active').length;
  const balanceStatLabel = sandbox
    ? isKo ? '샌드박스 정책 한도 가용액' : 'Sandbox policy limit available'
    : isKo
      ? '연결 지갑 잔액 (읽기 전용)'
      : 'Wallet Balance (Read-Only)';
  const stats = [
    [balanceStatLabel, formatUsd(available)],
    [t.wallets.reservedByMandates, formatUsd(reserved)],
    [t.wallets.activeRails, `${count(activeRailsCount)} / ${count(snapshot.rails.length)}`],
  ];

  function connect(id: string) {
    void mutate((current) => {
      if (!current.wallets.some((wallet) => wallet.id === id && !wallet.connected)) return current;
      return mapaeClient.connectWallet(current, id);
    }, t.wallets.toastConnected);
  }

  function toggleRail(id: string) {
    void mutate((current) => mapaeClient.toggleRail(current, id));
  }

  return (
    <div className="grid min-w-0 gap-5">
      <dl className="grid grid-cols-1 overflow-hidden rounded-[14px] border border-line bg-card sm:grid-cols-3">
        {stats.map(([label, value], index) => (
          <div key={label} className={`min-w-0 border-line px-5 py-4 ${index > 0 ? 'border-t sm:border-t-0 sm:border-l' : ''}`}>
            <dt className="text-[13.5px] font-medium text-muted">{label}</dt>
            <dd className={`tnum mt-1.5 wrap-anywhere text-[28px] font-semibold leading-[1.1] tracking-[-0.03em] sm:text-[30px] ${index === 0 ? 'text-money' : 'text-ink'}`}>{value}</dd>
          </div>
        ))}
      </dl>

      {/* Clean 2-Tab Switcher — eliminates stacking 3 giant dense tables vertically */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="tablist" aria-label={isKo ? '지갑 및 패스 보기' : 'Wallets and passes tabs'} className="inline-flex rounded-[10px] border border-line bg-soft p-0.5">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'pools'}
            onClick={() => setActiveTab('pools')}
            className={`h-9 rounded-[8px] px-3.5 text-[14px] font-medium ${activeTab === 'pools' ? 'bg-card text-ink shadow-card' : 'text-muted hover:text-ink'}`}
          >
            {isKo ? '정책 한도 풀 & 결제 레일' : 'Policy Pools & Rails'}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'passes'}
            onClick={() => setActiveTab('passes')}
            className={`inline-flex h-9 items-center gap-1.5 rounded-[8px] px-3.5 text-[14px] font-medium ${activeTab === 'passes' ? 'bg-card text-ink shadow-card' : 'text-muted hover:text-ink'}`}
          >
            <span>{isKo ? '발급된 패스 주소' : 'Pass Addresses'}</span>
            <span className="tnum rounded-[5px] bg-soft px-1.5 py-0.5 text-[12px] text-ink-2">{snapshot.mandates.length}</span>
          </button>
        </div>
      </div>

      {activeTab === 'passes' && <ScopedPassesSection mandates={snapshot.mandates} />}

      {activeTab === 'pools' && (
      <>
      <section aria-labelledby="connected-wallets" className="min-w-0 overflow-hidden rounded-[14px] border border-line bg-card">
        <header className="border-b border-line px-4 py-3.5">
          <h2 id="connected-wallets" className="text-[16px] font-semibold">{sandbox ? t.v2.honest.poolsTitle : t.wallets.connectedWallets}</h2>
          {sandbox && (
            <p className="mt-1 flex items-start gap-1.5 text-[13.5px] leading-relaxed text-ink-2" data-testid="sandbox-pools-note">
              <FlaskConical size={15} strokeWidth={1.75} className="mt-0.5 shrink-0 text-accent" aria-hidden="true" />
              {t.v2.honest.poolsSubtitle}
            </p>
          )}
        </header>
        <div className={`hidden gap-4 border-b border-line bg-side/50 px-4 py-3 text-[13px] font-medium text-muted xl:grid ${walletColumns}`}>
          <span>{t.wallets.wallet}</span><span>{t.wallets.chainAsset}</span><span className="text-right">{t.wallets.balanceReserve}</span><span>{t.wallets.supportedRails}</span><span className="text-right">{t.wallets.action}</span>
        </div>
        <ul className="divide-y divide-line">
          {snapshot.wallets.map((wallet) => (
            <li key={wallet.id} className={`grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-4 p-4 xl:items-center ${walletColumns}`}>
              <div className="min-w-0">
                <div className="text-[15px] font-semibold wrap-break-word text-ink">{wallet.label}</div>
                <div className="mt-0.5 wrap-anywhere font-mono text-[13px] text-muted" title={wallet.address}>{wallet.address}</div>
                <div className="mt-2"><StatusChip label={wallet.kind} tone="neutral" /></div>
              </div>
              <div className="order-3 min-w-0 text-[14px] xl:order-none">
                <span className="font-medium text-ink">{chainLabel(wallet)}</span>
                <span className="mt-0.5 block text-[13px] text-muted">{wallet.asset}</span>
              </div>
              <div className="order-2 min-w-0 text-right xl:order-none">
                <div className="tnum wrap-anywhere text-[15px] font-semibold text-ink">{formatUsd(wallet.balanceUsd)}</div>
                <div className="tnum mt-0.5 wrap-anywhere text-[13px] text-muted">{formatUsd(wallet.reservedUsd)} {t.wallets.reservedSuffix}</div>
              </div>
              <div className="order-5 col-span-2 flex min-w-0 flex-wrap gap-1.5 xl:order-none xl:col-span-1">
                {wallet.supportedRails.map((rail) => <StatusChip key={rail} label={rail} tone="neutral" />)}
              </div>
              <div className="order-4 justify-self-end xl:order-none">
                {wallet.connected ? (
                  sandbox ? (
                    <button type="button" aria-haspopup="dialog" onClick={() => setTopUpId(wallet.id)} disabled={busy} className={actionClass}>
                      <Plus size={15} strokeWidth={1.5} aria-hidden="true" />{t.v2.honest.adjustLimit}
                    </button>
                  ) : (
                    <StatusChip label={locale === 'ko' ? '비수탁 · 읽기 전용' : 'Non-custodial'} tone="neutral" />
                  )
                ) : (
                  <button type="button" onClick={() => connect(wallet.id)} disabled={busy} className={actionClass}>
                    <Link2 size={15} strokeWidth={1.5} aria-hidden="true" />{t.actions.connect}
                  </button>
                )}
              </div>
            </li>
          ))}
          {snapshot.wallets.length === 0 && <li className="px-4 py-10 text-center text-[15px] text-muted">{t.wallets.noWallets}</li>}
        </ul>
      </section>

      <section aria-labelledby="settlement-rails" className="min-w-0 overflow-hidden rounded-[14px] border border-line bg-card">
        <h2 id="settlement-rails" className="border-b border-line px-4 py-3.5 text-[16px] font-semibold">{t.wallets.settlementMatrix}</h2>
        <div className={`hidden gap-4 border-b border-line bg-side/50 px-4 py-3 text-[13px] font-medium text-muted xl:grid ${railColumns}`}>
          <span>{t.wallets.rail}</span><span>{t.wallets.protocolLayer}</span><span className="text-right">{t.wallets.volume}</span><span className="text-right">{t.wallets.calls}</span><span className="text-right">{t.wallets.p50Latency}</span><span className="text-right">{t.wallets.success}</span><span>{t.wallets.trend}</span><span className="text-right">{t.wallets.status}</span>
        </div>
        <ul className="divide-y divide-line">
          {snapshot.rails.map((rail) => {
            const active = rail.status === 'Active';
            return (
              <li key={rail.id} className={`grid min-w-0 grid-cols-4 items-center gap-x-2 gap-y-2 p-4 xl:gap-x-4 ${railColumns}`}>
                <div className="col-span-2 min-w-0 text-[15px] font-medium xl:col-span-1">{rail.rail}</div>
                <div className="order-3 col-span-2 min-w-0 xl:order-none xl:col-span-1"><StatusChip label={rail.protocolLayer} tone="neutral" /></div>
                <div className="order-5 tnum wrap-anywhere text-[14px] font-medium xl:order-none xl:text-right"><span className="block text-[13px] text-muted xl:sr-only">{t.wallets.volume}</span>{formatUsd(rail.volumeUsd)}</div>
                <div className="order-6 tnum text-[14px] xl:order-none xl:text-right"><span className="block text-[13px] text-muted xl:sr-only">{t.wallets.calls}</span>{count(rail.calls)}</div>
                <div className="order-7 tnum text-[14px] text-muted xl:order-none xl:text-right"><span className="block text-[13px] text-muted xl:sr-only">p50</span>{rail.calls > 0 ? `${count(rail.p50LatencyMs)} ms` : '—'}</div>
                <div className="order-8 tnum text-[14px] xl:order-none xl:text-right"><span className="block text-[13px] text-muted xl:sr-only">{t.wallets.success}</span>{rail.calls > 0 ? `${count(rail.successRate)}%` : '—'}</div>
                <div className="order-4 col-span-2 min-w-0 justify-self-end xl:order-none xl:col-span-1 xl:justify-self-start" title={rail.sparkline.join(' · ')}>
                  <Sparkline values={rail.sparkline} width={68} height={24} color={active ? 'var(--color-money)' : 'var(--color-muted)'} />
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={active}
                  aria-label={`${rail.rail} ${active ? t.wallets.activeStatus : t.wallets.standbyStatus}`}
                  className="order-2 col-span-2 inline-flex h-9 items-center gap-2 justify-self-end rounded-[8px] px-1.5 text-[14px] font-medium text-ink-2 hover:bg-soft focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50 xl:order-none xl:col-span-1"
                  disabled={busy}
                  onClick={() => toggleRail(rail.id)}
                >
                  {active ? t.wallets.activeStatus : t.wallets.standbyStatus}
                  <span className={`flex h-4 w-7 items-center rounded-full p-0.5 ${active ? 'justify-end bg-money' : 'justify-start bg-line-strong'}`} aria-hidden="true">
                    <span className="size-3 rounded-full bg-card" />
                  </span>
                </button>
              </li>
            );
          })}
          {snapshot.rails.length === 0 && <li className="px-4 py-10 text-center text-[15px] text-muted">{t.wallets.noRails}</li>}
        </ul>
      </section>
      </>
      )}
      {selectedWallet && <TopUpDialog wallet={selectedWallet} mutate={mutate} busy={busy} close={() => setTopUpId(null)} sandbox={sandbox} />}
    </div>
  );
}
