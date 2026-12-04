import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowUpRight, Loader2, Plus, RefreshCw, X } from 'lucide-react';
import { mapaeClient } from '../data/client';
import { shortHex } from '../data/liveProof';
import type { LiveOnchainChainBalance, MandateItem, WalletAccount, WorkspaceSnapshot } from '../domain/types';
import { formatUsd, localizeDynamicText, useI18n } from '../i18n';
import {
  connectWalletAndReadBalances,
  depositUsdcToVaultOnchain,
  discoverWallets,
  explorerAddressUrlForChain,
  signWorkspaceSiweOnce,
  SUPPORTED_DEPOSIT_NETWORKS,
  type DiscoveredWallet,
  type OnchainWalletSnapshot,
  type SupportedDepositChainId,
  type SupportedEip3009UsdcChainId,
} from '../lib/wallet';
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
const actionClass =
  'inline-flex h-10 items-center justify-center gap-1.5 rounded-[10px] border border-line-strong bg-card px-3.5 text-[14px] font-medium whitespace-nowrap hover:bg-soft focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50';

function chainLabel({ chainName, chainId }: WalletAccount): string {
  return chainName === 'HashKey Chain' ? `HSK ${chainId}` : chainName;
}

const EIP3009_CHAIN_IDS: readonly SupportedEip3009UsdcChainId[] = [11155111, 84532, 133, 421614];

function DepositVaultDialog({
  wallet,
  vaultReceiver,
  initialMode,
  initialChainId,
  ownerWalletAddress,
  connectedWallet,
  onchainInfo,
  onConnectWeb3,
  onRefreshLiveBalances,
  mutate,
  busy,
  close,
}: {
  wallet: WalletAccount;
  vaultReceiver: string;
  initialMode?: 'onchain' | 'sandbox';
  initialChainId?: SupportedEip3009UsdcChainId;
  ownerWalletAddress?: string | null;
  connectedWallet: DiscoveredWallet | null;
  onchainInfo: OnchainWalletSnapshot | null;
  onConnectWeb3: (chainId: SupportedDepositChainId) => Promise<DiscoveredWallet | null>;
  onRefreshLiveBalances: () => Promise<void>;
  mutate: SnapshotMutation;
  busy: boolean;
  close: () => void;
}) {
  const { locale, t } = useI18n();
  const isKo = locale === 'ko';
  const hasBrowserWallet =
    Boolean(connectedWallet) ||
    (typeof window !== 'undefined' && Boolean((window as unknown as { ethereum?: unknown }).ethereum));
  const [mode, setMode] = useState<'onchain' | 'sandbox'>(initialMode ?? (hasBrowserWallet ? 'onchain' : 'sandbox'));
  const [depositChainId, setDepositChainId] = useState<SupportedEip3009UsdcChainId>(initialChainId ?? 11155111);
  const [amount, setAmount] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [txResult, setTxResult] = useState<{ txHash: string; explorerTxUrl: string } | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);

  const selectedNet =
    SUPPORTED_DEPOSIT_NETWORKS.find((n) => n.chainId === depositChainId) ?? SUPPORTED_DEPOSIT_NETWORKS[0];
  const targetReceiver = /^0x[0-9a-fA-F]{40}$/.test(vaultReceiver) ? vaultReceiver : selectedNet.vaultReceiver;
  const cents = Math.round(Number(amount) * 100);
  const validAmount = cents >= 1 && Number.isSafeInteger(cents + Math.round(wallet.balanceUsd * 100));

  useEffect(() => {
    const panel = dialog.current;
    if (panel && !panel.open) panel.showModal();
    return () => {
      if (panel?.open) panel.close();
    };
  }, []);

  async function handleDeposit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!validAmount || submitting) return;
    setErrorMsg(null);
    setTxResult(null);

    if (mode === 'sandbox') {
      const success = await mutate((current) => {
        if (!current.wallets.some(({ id, connected }) => id === wallet.id && connected)) return current;
        return mapaeClient.fundWallet(current, wallet.id, cents / 100);
      }, isKo ? '체험용 테스트 한도가 볼트에 반영되었습니다' : 'Sandbox test limit added to vault');
      if (success) close();
      return;
    }

    setSubmitting(true);
    try {
      let activeWallet = connectedWallet;
      if (!activeWallet) {
        activeWallet = await onConnectWeb3(depositChainId);
      }
      if (!activeWallet) {
        setErrorMsg(
          isKo
            ? 'MetaMask 등 브라우저 지갑이 필요합니다. 지갑이 없다면 우측 "테스트 한도 추가" 탭을 이용해 체험할 수 있습니다.'
            : 'No browser wallet detected. Install MetaMask or switch to "Test credit" tab for wallet-free simulation.',
        );
        return;
      }
      // Bind wallet ownership via gasless 1-time SIWE first so server can enforce Transfer.from === ownerWalletAddress (blocks cross-workspace deposit front-running)
      if (!ownerWalletAddress) {
        const nonce = await mapaeClient.requestSiweNonce();
        if (!nonce.ok) throw new Error('SIWE_NONCE_FAILED');
        const signed = await signWorkspaceSiweOnce({
          wallet: activeWallet,
          nonce: nonce.data.nonce,
          domain: nonce.data.domain,
          uri: nonce.data.uri,
          chainId: nonce.data.chainId,
          messageTemplate: nonce.data.messageTemplate,
        });
        const verifiedSiwe = await mapaeClient.verifySiwe({ ...signed, nonce: nonce.data.nonce });
        if (!verifiedSiwe.ok) throw new Error('SIWE_VERIFY_FAILED');
        if (verifiedSiwe.data.workspace) {
          await mutate(async () => verifiedSiwe.data.workspace!);
        }
      }
      const res = await depositUsdcToVaultOnchain({
        wallet: activeWallet,
        chainId: depositChainId,
        amountUsd: cents / 100,
        vaultReceiver: targetReceiver,
      });
      setTxResult({ txHash: res.txHash, explorerTxUrl: res.explorerTxUrl });
      await mutate(
        (current) =>
          mapaeClient.fundWallet(current, wallet.id, cents / 100, {
            txHash: res.txHash,
            chainId: res.chainId,
            asset: 'USDC',
            senderAddress: res.ownerAddress,
          }),
        isKo ? '온체인 USDC 입금이 확인되어 전용 볼트에 반영되었습니다' : 'On-chain USDC deposit confirmed in your vault',
      );
      void onConnectWeb3(depositChainId);
      void onRefreshLiveBalances();
    } catch (err) {
      const raw = err instanceof Error ? err.message : 'DEPOSIT_FAILED';
      if (raw.startsWith('WALLET_TX_PENDING:')) {
        const pendingHash = raw.slice('WALLET_TX_PENDING:'.length);
        setErrorMsg(
          isKo
            ? `트랜잭션(${shortHex(pendingHash, 8, 6)})이 아직 블록 확정을 대기 중입니다. 확정 전에는 잔액이 반영되지 않으며, 탐색기에서 확정 후 다시 확인해 주세요.`
            : `Transaction (${shortHex(pendingHash, 8, 6)}) is still pending confirmation. Balance is only credited after on-chain receipt verification.`,
        );
      } else {
        setErrorMsg(
          raw.includes('WALLET_TX_REVERTED')
            ? isKo
              ? '온체인 트랜잭션이 실패했습니다. 선택한 네트워크의 USDC 잔액과 가스비(ETH)를 확인해 주세요.'
              : 'On-chain transaction reverted. Check your USDC balance and ETH gas on this network.'
            : isKo
              ? `지갑 서명 또는 온체인 전송이 취소/실패했습니다 (${raw.slice(0, 80)}).`
              : `Wallet signing or on-chain transfer failed (${raw.slice(0, 80)}).`,
        );
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="fund-wallet-title"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-[20px] border border-line bg-card text-ink shadow-pop backdrop:bg-tip/45"
    >
      <form onSubmit={(e) => void handleDeposit(e)} className="space-y-4 p-5">
        <header className="flex items-start justify-between gap-2 border-b border-line pb-3">
          <div className="min-w-0">
            <h2 id="fund-wallet-title" className="text-[18px] font-semibold text-ink">
              {t.wallets.depositCta}
            </h2>
            <div className="mt-0.5 text-[13px] text-muted">{presentVaultLabel(wallet.label, locale)}</div>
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

        {/* Honest 2-mode switcher: Real Web3 On-Chain USDC Deposit vs Clearly Labeled Sandbox Test Credit */}
        <div role="tablist" className="grid grid-cols-2 rounded-[10px] border border-line bg-soft p-0.5 text-[13px] font-medium">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'onchain'}
            onClick={() => {
              setMode('onchain');
              setErrorMsg(null);
            }}
            className={`h-9 rounded-[8px] px-2.5 transition-colors ${
              mode === 'onchain' ? 'bg-card text-ink shadow-card' : 'text-muted hover:text-ink'
            }`}
          >
            {isKo ? '실제 지갑 온체인 입금' : 'On-chain USDC deposit'}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'sandbox'}
            onClick={() => {
              setMode('sandbox');
              setErrorMsg(null);
            }}
            className={`h-9 rounded-[8px] px-2.5 transition-colors ${
              mode === 'sandbox' ? 'bg-card text-ink shadow-card' : 'text-muted hover:text-ink'
            }`}
          >
            {isKo ? '테스트 한도 추가' : 'Sandbox test credit'}
          </button>
        </div>

        {mode === 'onchain' ? (
          <div className="space-y-3">
            <div className="grid gap-1.5">
              <span className="text-[13px] font-medium text-ink-2">
                {isKo ? '입금 체인 · 토큰 선택' : 'Deposit network & asset'}
              </span>
              <div className="grid grid-cols-2 gap-2">
                {EIP3009_CHAIN_IDS.map((cid) => {
                  const cfg = SUPPORTED_DEPOSIT_NETWORKS.find((n) => n.chainId === cid)!;
                  const active = depositChainId === cid;
                  return (
                    <button
                      key={cid}
                      type="button"
                      onClick={() => {
                        setDepositChainId(cid);
                        if (connectedWallet) void onConnectWeb3(cid);
                      }}
                      className={`rounded-[10px] border px-3 py-2.5 text-left transition-colors ${
                        active ? 'border-accent bg-accent/[0.06] text-ink' : 'border-line bg-soft/35 text-ink-2 hover:bg-soft'
                      }`}
                    >
                      <div className="text-[13px] font-semibold">{cfg.shortName}</div>
                      <div className="mt-0.5 text-[11.5px] text-muted">USDC · EIP-3009 ({cfg.chainId})</div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="rounded-[12px] border border-line bg-soft/40 p-3 text-[12.5px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted">{isKo ? '내 지갑 USDC 잔액' : 'Your wallet USDC balance'}</span>
                <span className="tnum font-semibold text-ink">
                  {onchainInfo && onchainInfo.chainId === depositChainId && onchainInfo.usdcBalance !== null
                    ? `${onchainInfo.usdcBalance.toFixed(2)} USDC`
                    : isKo ? '지갑 연결 후 조회' : 'Connect to read'}
                </span>
              </div>
              <div className="mt-1.5 flex items-center justify-between gap-2">
                <span className="text-muted">{isKo ? '내 전용 Mapae 볼트 주소' : 'Your workspace vault address'}</span>
                <span className="inline-flex items-center gap-1">
                  <code className="font-mono text-ink-2">{shortHex(targetReceiver, 6, 4)}</code>
                  <CopyButton text={targetReceiver} compact />
                </span>
              </div>
              {selectedNet.usdcAddress && (
                <div className="mt-1 flex items-center justify-between gap-2">
                  <span className="text-muted">{isKo ? 'USDC 컨트랙트' : 'USDC contract'}</span>
                  <code className="font-mono text-ink-2">{shortHex(selectedNet.usdcAddress, 6, 4)}</code>
                </div>
              )}
              <p className="mt-2 border-t border-line/70 pt-2 text-[11.5px] leading-relaxed text-muted">
                {isKo
                  ? '입금한 USDC는 이 워크스페이스 전용 볼트에만 보관되며, AI 비서 실제 온체인 결제($0.03+) 또는 내 지갑 출금 시 가스비 없이(EIP-3009) 즉시 사용됩니다.'
                  : 'Deposited USDC lives strictly in your workspace vault and settles gaslessly via EIP-3009 ($0.03+ orders or 1-click withdrawal back to your wallet).'}
              </p>
            </div>
          </div>
        ) : (
          <p className="rounded-[12px] border border-line bg-soft/45 p-3 text-[12.5px] leading-relaxed text-ink-2">
            {isKo
              ? '브라우저 지갑 없이 Mapae 한도·결제 흐름을 체험할 때만 사용하는 테스트 한도입니다. 실제 온체인 자금은 이동하지 않습니다.'
              : 'Wallet-free sandbox credit for testing Mapae caps and flows. No real on-chain funds move.'}
          </p>
        )}

        <label className="grid gap-1.5 text-[13.5px] font-medium text-ink-2">
          <span>{mode === 'onchain' ? (isKo ? '입금 금액 (USDC)' : 'Deposit amount (USDC)') : t.wallets.amountUsd}</span>
          <input
            autoFocus
            required
            type="number"
            inputMode="decimal"
            min="0.01"
            step="0.01"
            placeholder={mode === 'onchain' ? '1.00' : '500'}
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            className="tnum min-h-10 min-w-0 rounded-[10px] border border-line-strong bg-card px-3 text-[15px] font-medium text-ink focus-visible:outline-2 focus-visible:outline-accent"
          />
        </label>

        {errorMsg && (
          <p role="alert" className="text-[13px] leading-relaxed text-down">
            {errorMsg}
          </p>
        )}

        {txResult && (
          <div className="rounded-[12px] border border-money/35 bg-money/[0.08] p-3 text-[13px]">
            <div className="font-semibold text-money">
              {isKo ? '온체인 USDC 입금 확정 완료' : 'On-chain USDC deposit confirmed'}
            </div>
            <a
              href={txResult.explorerTxUrl}
              target="_blank"
              rel="noreferrer"
              className="mt-1 inline-flex items-center gap-1 font-mono text-[12.5px] text-accent underline-offset-2 hover:underline"
            >
              <span>{shortHex(txResult.txHash, 10, 8)}</span>
              <ArrowUpRight size={13} aria-hidden="true" />
            </a>
          </div>
        )}

        <footer className="flex justify-end gap-2 border-t border-line pt-3">
          <button type="button" onClick={close} className={actionClass}>
            {t.mandates.cancel}
          </button>
          <button
            type="submit"
            disabled={busy || submitting || !validAmount}
            className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-[10px] bg-accent px-4 text-[14px] font-semibold text-on-accent hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50"
          >
            {submitting && <Loader2 size={15} strokeWidth={1.8} className="motion-safe:animate-spin" aria-hidden="true" />}
            {mode === 'onchain'
              ? isKo ? '지갑 서명으로 입금' : 'Sign & deposit USDC'
              : isKo ? '테스트 한도 추가' : 'Add test credit'}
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
  const [depositConfig, setDepositConfig] = useState<{
    walletId: string;
    initialMode?: 'onchain' | 'sandbox';
    initialChainId?: SupportedEip3009UsdcChainId;
  } | null>(null);
  const [activeTab, setActiveTab] = useState<'vault' | 'passes'>('vault');
  const [selectedChain, setSelectedChain] = useState<SupportedDepositChainId>(11155111);
  const [connectedWallet, setConnectedWallet] = useState<DiscoveredWallet | null>(null);
  const [onchainInfo, setOnchainInfo] = useState<OnchainWalletSnapshot | null>(null);
  const [web3Loading, setWeb3Loading] = useState(false);
  const [web3Error, setWeb3Error] = useState<string | null>(null);

  const [liveChains, setLiveChains] = useState<LiveOnchainChainBalance[]>(snapshot.liveOnchainBalances ?? []);
  const [liveVaultAddr, setLiveVaultAddr] = useState<string>(snapshot.workspaceVaultAddress ?? '');
  const [liveLoading, setLiveLoading] = useState(false);
  const [withdrawChainId, setWithdrawChainId] = useState<SupportedEip3009UsdcChainId | null>(null);
  const [withdrawBusy, setWithdrawBusy] = useState(false);
  const [withdrawResult, setWithdrawResult] = useState<{ ok: boolean; msg: string; explorerTxUrl?: string | null } | null>(null);
  const didAutoFetchRef = useRef(false);

  const sandbox = snapshot.env === 'Sandbox';
  const selectedWallet = depositConfig ? snapshot.wallets.find(({ id }) => id === depositConfig.walletId) : undefined;
  const vaultSummary = computeVaultSummary(snapshot);
  const displayVaultAddress = liveVaultAddr || snapshot.workspaceVaultAddress || snapshot.wallets[0]?.address || '';
  const displayLiveChains: LiveOnchainChainBalance[] =
    liveChains.length > 0
      ? liveChains
      : (snapshot.liveOnchainBalances && snapshot.liveOnchainBalances.length > 0
          ? snapshot.liveOnchainBalances
          : EIP3009_CHAIN_IDS.map((cid) => {
              const net = SUPPORTED_DEPOSIT_NETWORKS.find((n) => n.chainId === cid)!;
              return {
                chainId: cid,
                name: net.name,
                shortName: net.shortName,
                hspNetwork: cid === 11155111 ? 'sepolia' : cid === 84532 ? 'base-sepolia' : cid === 133 ? 'hashkey-testnet' : 'arbitrum-sepolia',
                usdcAddress: net.usdcAddress ?? '',
                explorerUrl: net.explorerUrl,
                balanceMicros: '0',
                balanceUsd: 0,
                gaslessEip3009: true,
                minOrderUsd: 0.03,
                rpcOk: true,
              };
            }));
  const liveTotalUsdc = Number(
    displayLiveChains.reduce((sum, ch) => sum + (ch.rpcOk ? ch.balanceUsd : 0), 0).toFixed(4),
  );

  const refreshLiveBalances = useCallback(async () => {
    setLiveLoading(true);
    try {
      const res = await mapaeClient.fetchLiveOnchainBalances();
      if (res.ok) {
        let nextChains = res.data.chains;
        const vaultAddr = res.data.workspaceVaultAddress;
        // Browser-side CORS fallback for chains whose public RPC WAFs Cloudflare Worker egress (e.g. testnet.hsk.xyz has ACAO: *)
        const failedChains = nextChains.filter((c) => !c.rpcOk && c.chainId === 133 && /^0x[0-9a-fA-F]{40}$/.test(vaultAddr));
        if (failedChains.length > 0) {
          const padded = vaultAddr.replace(/^0x/i, '').toLowerCase().padStart(64, '0');
          const resolved = await Promise.all(
            nextChains.map(async (c) => {
              if (c.rpcOk || c.chainId !== 133) return c;
              try {
                const rpcRes = await fetch('https://testnet.hsk.xyz', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    jsonrpc: '2.0',
                    id: 1,
                    method: 'eth_call',
                    params: [{ to: c.usdcAddress, data: `0x70a08231${padded}` }, 'latest'],
                  }),
                  signal: AbortSignal.timeout(4000),
                });
                const json = (await rpcRes.json()) as { result?: string };
                if (typeof json.result === 'string' && json.result.startsWith('0x')) {
                  const raw = json.result.length > 2 ? BigInt(json.result) : 0n;
                  return {
                    ...c,
                    balanceMicros: raw.toString(),
                    balanceUsd: Number((Number(raw) / 1_000_000).toFixed(4)),
                    rpcOk: true,
                  };
                }
              } catch {
                // keep existing state
              }
              return c;
            }),
          );
          nextChains = resolved;
        }
        setLiveChains(nextChains);
        setLiveVaultAddr(vaultAddr);
        if (res.data.workspace) {
          await mutate(async () => res.data.workspace!);
        }
      }
    } finally {
      setLiveLoading(false);
    }
  }, [mutate]);

  useEffect(() => {
    if (didAutoFetchRef.current) return;
    didAutoFetchRef.current = true;
    void refreshLiveBalances();
  }, [refreshLiveBalances]);

  const stats = [
    [isKo ? '실제 온체인 볼트 잔액' : 'Live on-chain vault USDC', `${liveTotalUsdc.toFixed(2)} USDC`],
    [t.wallets.allocatedToPasses, formatUsd(vaultSummary.allocatedPassReserve)],
    [t.wallets.activePassesCount, count(vaultSummary.activePassesCount)],
  ] as const;

  async function handleConnectWeb3(chainId: SupportedDepositChainId): Promise<DiscoveredWallet | null> {
    setWeb3Loading(true);
    setWeb3Error(null);
    try {
      const wallets = await discoverWallets();
      const wallet = connectedWallet ?? wallets[0] ?? null;
      if (!wallet) {
        setWeb3Error(
          isKo
            ? '브라우저 지갑(MetaMask·Rabby 등)이 설치되어 있지 않습니다.'
            : 'No browser wallet (MetaMask, Rabby, etc.) detected.',
        );
        return null;
      }
      setConnectedWallet(wallet);
      const info = await connectWalletAndReadBalances(wallet, chainId);
      setSelectedChain(chainId);
      setOnchainInfo(info);
      return wallet;
    } catch (err) {
      const detail = err instanceof Error ? err.message.slice(0, 60) : '';
      setWeb3Error(
        isKo
          ? `지갑 연결 또는 네트워크 전환에 실패했습니다 (${detail || '취소됨'}).`
          : `Wallet connection or network switch failed${detail ? ` (${detail})` : ''}.`,
      );
      return null;
    } finally {
      setWeb3Loading(false);
    }
  }

  async function handleWithdraw(chainId: SupportedEip3009UsdcChainId) {
    if (withdrawBusy || busy) return;
    setWithdrawBusy(true);
    setWithdrawChainId(chainId);
    setWithdrawResult(null);
    try {
      let latestRes: Awaited<ReturnType<typeof mapaeClient.withdrawVaultUsdc>> | null = null;
      await mutate(async (current) => {
        latestRes = await mapaeClient.withdrawVaultUsdc(current, chainId);
        return latestRes.workspace ?? current;
      });
      if (latestRes && (latestRes as { ok: boolean }).ok) {
        const okRes = latestRes as { withdrawnUsd?: number; toAddress?: string; explorerTxUrl?: string | null };
        setWithdrawResult({
          ok: true,
          msg: isKo
            ? `${(okRes.withdrawnUsd ?? 0).toFixed(2)} USDC를 ${shortHex(okRes.toAddress ?? '', 6, 4)} 지갑으로 가스리스 출금했습니다.`
            : `Withdrew ${(okRes.withdrawnUsd ?? 0).toFixed(2)} USDC gaslessly to ${shortHex(okRes.toAddress ?? '', 6, 4)}.`,
          explorerTxUrl: okRes.explorerTxUrl,
        });
        void refreshLiveBalances();
      } else {
        const errCode = (latestRes as { error?: string } | null)?.error ?? 'WITHDRAW_FAILED';
        setWithdrawResult({
          ok: false,
          msg:
            errCode === 'SIWE_REQUIRED_FOR_WITHDRAWAL'
              ? isKo
                ? '먼저 좌측 하단 "계정 · 모바일 QR"에서 지갑 1회 서명(SIWE)으로 본인 지갑을 바인딩해 주세요.'
                : 'Bind your owner wallet via 1-time SIWE sign-in (Account & QR) before withdrawing.'
              : errCode === 'WITHDRAW_AMOUNT_TOO_SMALL' || errCode === 'INSUFFICIENT_WITHDRAWABLE_USDC'
                ? isKo
                  ? '출금 가능한 최소 잔액($0.03 + 릴레이어 수수료)이 부족합니다.'
                  : 'Insufficient withdrawable USDC (minimum $0.03 plus small relayer fee).'
                : isKo
                  ? `온체인 출금에 실패했습니다 (${errCode}).`
                  : `On-chain withdrawal failed (${errCode}).`,
        });
      }
    } finally {
      setWithdrawBusy(false);
      setWithdrawChainId(null);
    }
  }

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

      {/* Primary Section: Real Per-Workspace On-Chain Vault (Live RPC Balances · Gasless EIP-3009 Settlement · 1-Click Withdrawal) */}
      <section
        aria-labelledby="live-onchain-vault-heading"
        data-testid="live-onchain-vault"
        className="min-w-0 overflow-hidden rounded-[14px] border border-line bg-card"
      >
        <header className="flex flex-col gap-3 border-b border-line px-4 py-4 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between sm:px-5">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 id="live-onchain-vault-heading" className="text-[16px] font-semibold text-ink">
                {isKo ? '실제 온체인 Mapae 볼트 (실시간 잔액)' : 'Live On-Chain Mapae Vault (Real RPC Balance)'}
              </h2>
              <StatusChip
                label={liveTotalUsdc > 0 ? (isKo ? '온체인 결제 준비됨' : 'Ready for live pay') : isKo ? '입금 대기' : 'Awaiting deposit'}
                tone={liveTotalUsdc > 0 ? 'money' : 'neutral'}
              />
            </div>
            <p className="mt-1 text-[13px] leading-relaxed text-muted">
              {isKo
                ? '이 워크스페이스 전용 온체인 볼트 주소입니다. Ethereum Sepolia USDC를 입금하면 가스비 없이(EIP-3009) $0.03부터 실제 온체인 차감 결제와 출금이 즉시 동작합니다.'
                : 'Your isolated per-workspace EVM vault. Deposit Ethereum Sepolia USDC to run real gasless EIP-3009 on-chain settlements ($0.03+) or withdraw back to your wallet with 0 ETH gas.'}
            </p>
            {displayVaultAddress && (
              <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[12.5px]">
                <span className="text-muted">{isKo ? '전용 볼트 주소:' : 'Vault address:'}</span>
                <code
                  data-testid="workspace-vault-address"
                  className="max-w-full break-all rounded-[6px] border border-line bg-soft/60 px-2 py-0.5 font-mono text-[11.5px] text-ink sm:text-[12px]"
                >
                  {displayVaultAddress}
                </code>
                <CopyButton text={displayVaultAddress} compact />
                <a
                  href={explorerAddressUrlForChain(11155111, displayVaultAddress)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-0.5 text-accent hover:underline"
                >
                  <span>Sepolia</span>
                  <ArrowUpRight size={12} aria-hidden="true" />
                </a>
                <a
                  href={explorerAddressUrlForChain(84532, displayVaultAddress)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-0.5 text-accent hover:underline"
                >
                  <span>Base</span>
                  <ArrowUpRight size={12} aria-hidden="true" />
                </a>
                <a
                  href={explorerAddressUrlForChain(133, displayVaultAddress)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-0.5 text-accent hover:underline"
                >
                  <span>HSK 133</span>
                  <ArrowUpRight size={12} aria-hidden="true" />
                </a>
              </div>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
            <button
              type="button"
              data-testid="refresh-live-vault"
              disabled={liveLoading}
              onClick={() => void refreshLiveBalances()}
              className={actionClass}
            >
              {liveLoading ? (
                <Loader2 size={14} strokeWidth={1.8} className="motion-safe:animate-spin" aria-hidden="true" />
              ) : (
                <RefreshCw size={14} strokeWidth={1.75} aria-hidden="true" />
              )}
              <span>{isKo ? '잔액 조회' : 'Refresh'}</span>
            </button>
            <button
              type="button"
              data-testid="open-live-deposit-btn"
              disabled={busy}
              onClick={() =>
                setDepositConfig({
                  walletId: snapshot.wallets[0]?.id ?? 'w-safe-hsk',
                  initialMode: 'onchain',
                  initialChainId: 11155111,
                })
              }
              className="inline-flex h-10 items-center justify-center gap-1.5 rounded-[10px] bg-ink px-4 text-[13.5px] font-medium text-card hover:opacity-90 disabled:opacity-50"
            >
              <Plus size={15} strokeWidth={1.6} aria-hidden="true" />
              <span>{isKo ? '실제 USDC 입금' : 'Deposit USDC'}</span>
            </button>
          </div>
        </header>

        <div className="grid grid-cols-1 divide-y divide-line sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x">
          {displayLiveChains.map((ch, idx) => {
            const cid = ch.chainId as SupportedEip3009UsdcChainId;
            const canWithdraw = ch.rpcOk && ch.balanceUsd >= 0.04;
            const isWithdrawingThis = withdrawBusy && withdrawChainId === cid;
            return (
              <div
                key={ch.chainId}
                data-live-chain={ch.chainId}
                className={`flex min-w-0 flex-col justify-between gap-3 p-4 ${idx >= 2 ? 'sm:border-t sm:border-line lg:border-t-0' : ''} ${idx % 2 === 1 ? 'sm:border-l sm:border-line' : ''}`}
              >
                <div className="min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-[13.5px] font-semibold text-ink">{ch.shortName}</span>
                    <span className="shrink-0 font-mono text-[11px] text-muted">#{ch.chainId}</span>
                  </div>
                  <div className={`tnum mt-1.5 text-[20px] font-semibold tracking-[-0.02em] ${ch.balanceUsd > 0 ? 'text-money' : 'text-ink'}`}>
                    {ch.rpcOk ? `${ch.balanceUsd.toFixed(2)} USDC` : isKo ? 'RPC 확인 중' : 'RPC error'}
                  </div>
                  <div className="mt-0.5 text-[11.5px] text-muted">
                    {isKo ? 'EIP-3009 가스리스 · $0.03+' : 'Gasless EIP-3009 · $0.03+'}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      setDepositConfig({
                        walletId: cid === 84532 ? 'w-base-reserve' : 'w-safe-hsk',
                        initialMode: 'onchain',
                        initialChainId: cid,
                      })
                    }
                    className="inline-flex h-8 flex-1 items-center justify-center rounded-[8px] border border-line-strong bg-card px-2.5 text-[12.5px] font-medium text-ink hover:bg-soft disabled:opacity-50"
                  >
                    {isKo ? '입금' : 'Deposit'}
                  </button>
                  {canWithdraw && (
                    <button
                      type="button"
                      disabled={withdrawBusy || busy}
                      onClick={() => void handleWithdraw(cid)}
                      className="inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-[8px] border border-line-strong bg-soft/60 px-2.5 text-[12.5px] font-medium text-ink hover:bg-soft disabled:opacity-50"
                    >
                      {isWithdrawingThis && <Loader2 size={12} strokeWidth={1.8} className="motion-safe:animate-spin" aria-hidden="true" />}
                      <span>{isKo ? '출금' : 'Withdraw'}</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <footer className="border-t border-line bg-side/40 px-4 py-2.5 text-[12px] leading-relaxed text-muted sm:px-5">
          {isKo
            ? '실제 결제 가능 범위: Sepolia · Base Sepolia · HashKey Testnet(133) · Arbitrum Sepolia USDC는 가스비 없이 실시간 차감 및 주문 확정이 가능하며, HashKey Mainnet(177)은 결제 패스 온체인 앵커링(MapaeRegistry.issue)에 사용됩니다.'
            : 'Live settlement rails: Sepolia, Base Sepolia, HashKey Testnet (133), and Arbitrum Sepolia support real gasless EIP-3009 USDC orders ($0.03+); HashKey Mainnet (177) anchors passes via MapaeRegistry.issue().'}
        </footer>

        {withdrawResult && (
          <div
            role="status"
            className={`border-t border-line px-4 py-3 text-[13px] sm:px-5 ${withdrawResult.ok ? 'bg-money/[0.06] text-money' : 'bg-down/[0.06] text-down'}`}
          >
            <span>{withdrawResult.msg}</span>
            {withdrawResult.explorerTxUrl && (
              <a
                href={withdrawResult.explorerTxUrl}
                target="_blank"
                rel="noreferrer"
                className="ml-2 inline-flex items-center gap-0.5 font-mono text-[12px] text-accent underline-offset-2 hover:underline"
              >
                <span>{isKo ? '트랜잭션 보기' : 'View tx'}</span>
                <ArrowUpRight size={12} aria-hidden="true" />
              </a>
            )}
          </div>
        )}
      </section>

      {/* Personal Browser Wallet Inspector */}
      <section
        aria-labelledby="web3-wallet-connector"
        data-testid="web3-wallet-bar"
        className="min-w-0 rounded-[14px] border border-line bg-card p-4 sm:px-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 id="web3-wallet-connector" className="text-[15px] font-semibold text-ink">
              {isKo ? '내 Web3 지갑 잔액 조회 (MetaMask 등)' : 'Personal Web3 Wallet Balance'}
            </h2>
            <p className="mt-0.5 text-[13px] text-muted">
              {isKo
                ? '입금 전에 내 브라우저 지갑의 각 체인별 USDC·가스 잔액을 바로 확인합니다.'
                : 'Inspect your personal browser wallet USDC and gas balance across chains before depositing.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onchainInfo ? (
              <button
                type="button"
                disabled={web3Loading}
                onClick={() => void handleConnectWeb3(selectedChain)}
                className={actionClass}
              >
                {web3Loading ? (
                  <Loader2 size={14} strokeWidth={1.8} className="motion-safe:animate-spin" aria-hidden="true" />
                ) : (
                  <RefreshCw size={14} strokeWidth={1.75} aria-hidden="true" />
                )}
                <span className="font-mono text-[13px]">{shortHex(onchainInfo.address, 6, 4)}</span>
              </button>
            ) : (
              <button
                type="button"
                data-testid="connect-web3-wallet"
                disabled={web3Loading}
                onClick={() => void handleConnectWeb3(selectedChain)}
                className={actionClass}
              >
                {web3Loading && <Loader2 size={14} strokeWidth={1.8} className="motion-safe:animate-spin" aria-hidden="true" />}
                <span>{isKo ? '브라우저 지갑 연결' : 'Connect browser wallet'}</span>
              </button>
            )}
          </div>
        </div>

        <div className="mt-3.5 flex flex-wrap items-center gap-2 border-t border-line pt-3.5">
          {SUPPORTED_DEPOSIT_NETWORKS.map((net) => {
            const active = selectedChain === net.chainId;
            return (
              <button
                key={net.chainId}
                type="button"
                onClick={() => {
                  setSelectedChain(net.chainId);
                  if (connectedWallet) void handleConnectWeb3(net.chainId);
                }}
                className={`inline-flex h-8 items-center rounded-[8px] border px-2.5 text-[12.5px] font-medium transition-colors ${
                  active
                    ? 'border-accent bg-accent/[0.08] text-ink'
                    : 'border-line bg-soft/45 text-muted hover:text-ink'
                }`}
              >
                {net.shortName} ({net.usdcAddress ? 'USDC' : net.nativeSymbol})
              </button>
            );
          })}

          {onchainInfo && (
            <div className="ml-auto flex flex-wrap items-center gap-3 text-[13px]">
              {onchainInfo.usdcBalance !== null && (
                <span className="tnum font-semibold text-money">
                  {onchainInfo.usdcBalance.toFixed(2)} {onchainInfo.usdcSymbol}
                </span>
              )}
              <span className="tnum text-muted">
                {onchainInfo.nativeBalance} {onchainInfo.nativeSymbol}
              </span>
              <a
                href={`${onchainInfo.explorerUrl}/address/${onchainInfo.address}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-0.5 text-accent hover:underline"
              >
                <span>{isKo ? '탐색기' : 'Explorer'}</span>
                <ArrowUpRight size={13} aria-hidden="true" />
              </a>
            </div>
          )}
        </div>

        {web3Error && (
          <p role="status" className="mt-2.5 text-[13px] text-down">
            {web3Error}
          </p>
        )}
      </section>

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
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="connected-wallets" className="text-[16px] font-semibold">
                {sandbox
                  ? isKo ? '체험용 테스트 한도 풀 (샌드박스)' : 'Sandbox Policy Pools (Wallet-Free Testing)'
                  : t.wallets.vaultTitle}
              </h2>
              {sandbox && (
                <StatusChip label={isKo ? '실제 온체인 잔액과 분리됨' : 'Separate from live USDC'} tone="neutral" />
              )}
            </div>
            <p className="mt-1 text-[13.5px] leading-relaxed text-ink-2">
              {sandbox
                ? isKo
                  ? '지갑 없이 패스 한도·가격 급등 차단 시뮬레이션을 시험할 때 사용하는 가상 한도 풀입니다. 실제 온체인 USDC 잔액은 위 "실제 온체인 Mapae 볼트"에서 별도로 관리됩니다.'
                  : 'Virtual limit pools for wallet-free guardrail testing. Real on-chain USDC is tracked strictly in the Live On-Chain Mapae Vault above.'
                : t.wallets.vaultSubtitle}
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
                    {sandbox && (
                      <div className="tnum mt-0.5 text-[11.5px] text-muted">
                        {isKo
                          ? `실제 온체인 ${formatUsd(wallet.verifiedOnchainDepositUsd ?? 0)} · 샌드박스 한도 ${formatUsd(Math.max(0, wallet.balanceUsd - (wallet.verifiedOnchainDepositUsd ?? 0)))}`
                          : `Live on-chain ${formatUsd(wallet.verifiedOnchainDepositUsd ?? 0)} · Test credit ${formatUsd(Math.max(0, wallet.balanceUsd - (wallet.verifiedOnchainDepositUsd ?? 0)))}`}
                      </div>
                    )}
                  </div>
                  <div className="order-4 justify-self-end xl:order-none">
                    {wallet.connected ? (
                      sandbox ? (
                        <button
                          type="button"
                          aria-haspopup="dialog"
                          onClick={() => setDepositConfig({ walletId: wallet.id })}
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
      {selectedWallet && depositConfig && (
        <DepositVaultDialog
          wallet={selectedWallet}
          vaultReceiver={displayVaultAddress}
          initialMode={depositConfig.initialMode}
          initialChainId={depositConfig.initialChainId}
          ownerWalletAddress={snapshot.ownerWalletAddress}
          connectedWallet={connectedWallet}
          onchainInfo={onchainInfo}
          onConnectWeb3={handleConnectWeb3}
          onRefreshLiveBalances={refreshLiveBalances}
          mutate={mutate}
          busy={busy}
          close={() => setDepositConfig(null)}
        />
      )}
    </div>
  );
}
