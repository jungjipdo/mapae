import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Plus, X } from 'lucide-react';
import { mapaeClient } from '../data/client';
import { shortHex } from '../data/liveProof';
import type { MandateItem, WalletAccount, WorkspaceSnapshot } from '../domain/types';
import { formatUsd, localizeDynamicText, useI18n } from '../i18n';
import { AssistantLogo, StatusChip } from '../ui';
import type { SnapshotMutation } from './AppShell';
import {
  computeVaultSummary,
  computeWalletAllocatedUsd,
  CopyButton,
  passSealState,
  PassStatusChip,
  presentVaultLabel,
  releasedCapUsd,
} from './passKit';

interface WalletsPageProps {
  snapshot: WorkspaceSnapshot;
  mutate: SnapshotMutation;
  busy: boolean;
}

const count = (value: number) => value.toLocaleString('en-US');
const vaultColumns = 'xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)_9.5rem]';
const passColumns = 'xl:grid-cols-[minmax(0,1.5fr)_minmax(0,0.9fr)_minmax(0,0.9fr)_minmax(0,1fr)_minmax(0,1.1fr)]';
const actionClass = 'inline-flex h-10 items-center justify-center gap-1.5 rounded-[10px] border border-line-strong bg-card px-3.5 text-[14px] font-medium whitespace-nowrap hover:bg-soft focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50';

function chainLabel({ chainName, chainId }: WalletAccount): string {
  return chainName === 'HashKey Chain' ? `HSK ${chainId}` : chainName;
}

function DepositVaultDialog({
  wallet, mutate, busy, close,
}: {
  wallet: WalletAccount;
  mutate: SnapshotMutation;
  busy: boolean;
  close: () => void;
}) {
  const { locale, t } = useI18n();
  const [amount, setAmount] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const cents = Math.round(Number(amount) * 100);
  const validAmount = cents >= 1 && Number.isSafeInteger(cents + Math.round(wallet.balanceUsd * 100));

  useEffect(() => {
    const panel = dialog.current;
    if (panel && !panel.open) panel.showModal();
    return () => {
      if (panel?.open) panel.close();
    };
  }, []);

  async function deposit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!validAmount) return;
    const success = await mutate((current) => {
      if (!current.wallets.some(({ id, connected }) => id === wallet.id && connected)) return current;
      return mapaeClient.fundWallet(current, wallet.id, cents / 100);
    }, t.wallets.toastFunded);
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
      <form onSubmit={deposit} className="space-y-4 p-4 sm:p-5">
        <header className="flex items-start justify-between gap-2 border-b border-line pb-3">
          <div className="min-w-0">
            <h2 id="fund-wallet-title" className="text-lg font-semibold">{t.wallets.depositCta}</h2>
            <div className="mt-1 text-sm font-medium text-ink-2">{presentVaultLabel(wallet.label, locale)}</div>
            <p className="mt-1 text-[12.5px] leading-relaxed text-muted">{t.wallets.vaultSubtitle}</p>
          </div>
          <button
            type="button"
            onClick={close}
            title={t.mandates.close}
            aria-label={t.mandates.close}
            className="grid size-9 shrink-0 place-items-center rounded-lg text-muted hover:bg-soft focus-visible:outline-2 focus-visible:outline-accent"
          >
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
          <button
            type="submit"
            disabled={busy || !validAmount}
            className="min-h-10 rounded-[10px] bg-accent px-4 text-[14px] font-semibold text-on-accent hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50"
          >
            {t.wallets.depositCta}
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
        <p className="mt-1 text-[13.5px] leading-relaxed text-ink-2">
          {t.v2.passes.note}
        </p>
      </header>
      <div className={`hidden gap-4 border-b border-line bg-side/50 px-4 py-3 text-[13px] font-medium text-muted xl:grid ${passColumns}`}>
        <span>{t.v2.passes.pass}</span>
        <span>{t.v2.passes.assistant}</span>
        <span className="text-right">{t.v2.passes.spentCap}</span>
        <span className="text-right">{t.v2.passes.remaining}</span>
        <span>{t.v2.passes.status}</span>
      </div>
      <ul className="max-h-[26rem] divide-y divide-line overflow-y-auto">
        {passes.map((m) => {
          const state = passSealState(m);
          const remaining = state === 'active' || state === 'pending' ? Math.max(0, m.capUsd - m.spentUsd - m.reservedUsd) : 0;
          return (
            <li key={m.id} className={`grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-2 p-4 sm:gap-x-4 xl:items-center ${passColumns}`}>
              <div className="min-w-0">
                {m.disposablePassAddress ? (
                  <span className="flex min-w-0 items-center gap-1">
                    <code className="min-w-0 font-mono text-[13px] wrap-anywhere text-ink" data-pass-address={m.disposablePassAddress}>
                      {m.disposablePassAddress}
                    </code>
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
              <div className="order-5 col-span-2 min-w-0 xl:order-none xl:col-span-1">
                <PassStatusChip mandate={m} />
              </div>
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
  const [depositWalletId, setDepositWalletId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'vault' | 'passes'>('vault');
  const sandbox = snapshot.env === 'Sandbox';
  const selectedWallet = snapshot.wallets.find(({ id }) => id === depositWalletId);

  const vaultSummary = computeVaultSummary(snapshot);

  const stats = [
    [t.wallets.availableInVault, formatUsd(vaultSummary.availableInVault)],
    [t.wallets.allocatedToPasses, formatUsd(vaultSummary.allocatedPassReserve)],
    [t.wallets.activePassesCount, count(vaultSummary.activePassesCount)],
  ] as const;

  function connect(id: string) {
    void mutate((current) => {
      if (!current.wallets.some((wallet) => wallet.id === id && !wallet.connected)) return current;
      return mapaeClient.connectWallet(current, id);
    }, t.wallets.toastConnected);
  }

  return (
    <div className="grid min-w-0 gap-5">
      <dl className="grid grid-cols-2 overflow-hidden rounded-[14px] border border-line bg-card sm:grid-cols-3">
        {stats.map(([label, value], index) => (
          <div
            key={label}
            className={`min-w-0 border-line px-4 py-3.5 sm:px-5 sm:py-4 ${
              index === 0
                ? 'col-span-2 sm:col-span-1'
                : index === 1
                  ? 'border-t sm:border-t-0 sm:border-l'
                  : 'border-t border-l sm:border-t-0'
            }`}
          >
            <dt className="text-[13px] font-medium text-muted sm:text-[13.5px]">{label}</dt>
            <dd className={`tnum mt-1.5 wrap-anywhere text-[24px] font-semibold leading-[1.1] tracking-[-0.03em] sm:text-[30px] ${index === 0 ? 'text-money' : 'text-ink'}`}>
              {value}
            </dd>
          </div>
        ))}
      </dl>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="tablist" aria-label={isKo ? '볼트 및 결제 패스 보기' : 'Vault and passes tabs'} className="inline-flex max-w-full rounded-[10px] border border-line bg-soft p-0.5">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'vault'}
            onClick={() => setActiveTab('vault')}
            className={`h-9 rounded-[8px] px-3.5 text-[14px] font-medium ${activeTab === 'vault' ? 'bg-card text-ink shadow-card' : 'text-muted hover:text-ink'}`}
          >
            {t.wallets.tabVault}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'passes'}
            onClick={() => setActiveTab('passes')}
            className={`inline-flex h-9 items-center gap-1.5 rounded-[8px] px-3.5 text-[14px] font-medium ${activeTab === 'passes' ? 'bg-card text-ink shadow-card' : 'text-muted hover:text-ink'}`}
          >
            <span>{t.wallets.tabPasses}</span>
            <span className="tnum rounded-[5px] bg-soft px-1.5 py-0.5 text-[12px] text-ink-2">{snapshot.mandates.length}</span>
          </button>
        </div>
      </div>

      {activeTab === 'passes' && <ScopedPassesSection mandates={snapshot.mandates} />}

      {activeTab === 'vault' && (
        <section aria-labelledby="connected-wallets" className="min-w-0 overflow-hidden rounded-[14px] border border-line bg-card">
          <header className="border-b border-line px-4 py-3.5">
            <h2 id="connected-wallets" className="text-[16px] font-semibold">{t.wallets.vaultTitle}</h2>
            <p className="mt-1 text-[13.5px] leading-relaxed text-ink-2">
              {t.wallets.vaultSubtitle}
            </p>
          </header>
          <div className={`hidden gap-4 border-b border-line bg-side/50 px-4 py-3 text-[13px] font-medium text-muted xl:grid ${vaultColumns}`}>
            <span>{t.wallets.wallet}</span>
            <span>{t.wallets.chainAsset}</span>
            <span className="text-right">{t.wallets.balanceReserve}</span>
            <span className="text-right">{t.wallets.action}</span>
          </div>
          <ul className="divide-y divide-line">
            {snapshot.wallets.map((wallet) => {
              const allocatedUsd = computeWalletAllocatedUsd(snapshot, wallet.id, wallet.reservedUsd);
              return (
              <li
                key={wallet.id}
                data-wallet-id={wallet.id}
                className={`grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-3 p-4 sm:gap-4 xl:items-center ${vaultColumns}`}
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[15px] font-semibold wrap-break-word text-ink">
                      {presentVaultLabel(wallet.label, locale)}
                    </span>
                    <StatusChip
                      label={wallet.connected ? t.wallets.activeStatus : t.wallets.standbyStatus}
                      tone={wallet.connected ? 'money' : 'neutral'}
                    />
                  </div>
                  <div className="mt-1 font-mono text-[13px] text-muted" title={wallet.address}>
                    {shortHex(wallet.address)}
                  </div>
                </div>
                <div className="order-3 min-w-0 text-[13.5px] sm:text-[14px] xl:order-none">
                  <span className="font-medium text-ink">{chainLabel(wallet)}</span>
                  <span className="mt-0.5 block text-[13px] text-muted">{wallet.asset}</span>
                </div>
                <div className="order-2 min-w-0 text-right xl:order-none">
                  <div className="tnum wrap-anywhere text-[15px] font-semibold text-ink">{formatUsd(wallet.balanceUsd)}</div>
                  <div className="tnum mt-0.5 wrap-anywhere text-[13px] text-muted">
                    {formatUsd(allocatedUsd)} {t.wallets.reservedSuffix}
                  </div>
                </div>
                <div className="order-4 justify-self-end xl:order-none">
                  {wallet.connected ? (
                    sandbox ? (
                      <button
                        type="button"
                        aria-haspopup="dialog"
                        onClick={() => setDepositWalletId(wallet.id)}
                        disabled={busy}
                        className={actionClass}
                      >
                        <Plus size={15} strokeWidth={1.5} aria-hidden="true" />
                        <span>{t.wallets.depositCta}</span>
                      </button>
                    ) : (
                      <StatusChip label={isKo ? '비수탁 · 읽기 전용' : 'Non-custodial'} tone="neutral" />
                    )
                  ) : (
                    <button type="button" onClick={() => connect(wallet.id)} disabled={busy} className={actionClass}>
                      {t.actions.connect}
                    </button>
                  )}
                </div>
              </li>
              );
            })}
            {snapshot.wallets.length === 0 && (
              <li className="px-4 py-10 text-center text-[15px] text-muted">{t.wallets.noWallets}</li>
            )}
          </ul>
        </section>
      )}
      {selectedWallet && (
        <DepositVaultDialog wallet={selectedWallet} mutate={mutate} busy={busy} close={() => setDepositWalletId(null)} />
      )}
    </div>
  );
}
