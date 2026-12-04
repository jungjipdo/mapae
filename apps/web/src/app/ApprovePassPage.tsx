import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  AlertTriangle, ArrowRight, ArrowUpRight, Ban, BadgeCheck, CheckCircle2, Clock, FlaskConical, KeyRound, Link2,
  Loader2, Radio, ShieldAlert, ShieldCheck, Store, TrendingUp, Unplug, UserCheck, Wallet,
} from 'lucide-react';
import { mapaeClient, type ApiResult, type OwnerCheckResponse } from '../data/client';
import { merchantsForCategories } from '../data/merchants';
import { hskTxUrl, shortHex } from '../data/liveProof';
import type { ApprovalRequestSummary, DriftRequestSummary, PublicPassView } from '../domain/types';
import { formatUsd, localizeCategory, useI18n } from '../i18n';
import { AssistantLogo, StatusChip } from '../ui';
import { anchorPassOnHashKeyOnce, computeMerchantMerkleRoot, discoverWallets, signWorkspaceSiweOnce } from '../lib/wallet';
import {
  btnInk, btnPrimary, btnSecondary, CopyButton, formatCountdown, Notice, SurfaceFrame, useNow,
} from './passKit';

export type ApproveRoute = { kind: 'request'; requestId: string } | { kind: 'drift'; driftId: string };

interface ApprovePassPageProps {
  route: ApproveRoute;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
}

const CAP_PRESETS = [50, 100, 150, 300] as const;
const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

type LoadState<T> = { kind: 'loading' } | { kind: 'error'; status: number } | { kind: 'ready'; value: T };

const ENGINE_CATEGORY_LABEL: Record<string, string> = {
  review_api: 'Data API',
  shopping: 'Commerce',
  cloud: 'Cloud',
};

function validCap(value: number): boolean {
  return Number.isFinite(value) && value >= 0.01 && value <= 100_000;
}

function ErrorState({ status, kind }: { status: number; kind: 'request' | 'drift' }) {
  const { t } = useI18n();
  const copy = kind === 'request' ? t.v2.approve : t.v2.drift;
  if (status === 404) {
    return <Notice tone="neutral" icon={<Ban size={18} strokeWidth={1.75} className="text-muted" aria-hidden="true" />} title={copy.notFoundTitle}>{copy.notFoundBody}</Notice>;
  }
  if (status === 410) {
    return <Notice tone="warn" icon={<Clock size={18} strokeWidth={1.75} className="text-warn" aria-hidden="true" />} title={copy.expiredTitle}>{copy.expiredBody}</Notice>;
  }
  if (status === 409) {
    return <Notice tone="neutral" icon={<CheckCircle2 size={18} strokeWidth={1.75} className="text-muted" aria-hidden="true" />} title={copy.decidedTitle}>{copy.decidedBody}</Notice>;
  }
  return (
    <Notice tone="danger" icon={<AlertTriangle size={18} strokeWidth={1.75} className="text-down" aria-hidden="true" />} title={copy.failed}>
      <p>{t.v2.common.networkError}</p>
      <button type="button" onClick={() => window.location.reload()} className={`${btnSecondary} mt-3`}>{t.v2.common.retry}</button>
    </Notice>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[13px] text-muted">{label}</dt>
      <dd className="mt-1 min-w-0 text-[14.5px] text-ink">{children}</dd>
    </div>
  );
}

function AnchorLink({ txHash }: { txHash: string }) {
  const { t } = useI18n();
  return (
    <a
      href={hskTxUrl(txHash)}
      target="_blank"
      rel="noreferrer"
      data-hsk-anchor-tx={txHash}
      className="inline-flex min-w-0 items-center gap-1 font-mono text-[13px] text-accent underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-accent"
      title={t.v2.common.ownerAnchorHint}
    >
      <span className="wrap-anywhere">{shortHex(txHash, 12, 8)}</span>
      <ArrowUpRight size={13} strokeWidth={1.75} className="shrink-0" aria-hidden="true" />
    </a>
  );
}

function Loading() {
  const { t } = useI18n();
  return (
    <div role="status" className="flex items-center gap-2 rounded-[14px] border border-line bg-card px-4 py-6 text-[14px] text-muted">
      <Loader2 size={16} strokeWidth={1.75} className="motion-safe:animate-spin" aria-hidden="true" />
      {t.v2.common.loading}
    </div>
  );
}

// ---------------- Owner session probe + proactive sign-in / recovery card ----------------

type OwnerCheckState = { kind: 'loading' } | { kind: 'ready'; value: OwnerCheckResponse | null };

/** Read-only `GET /api/v1/owner/check` on mount (never mints a workspace or sets cookies). */
function useOwnerCheck(): [OwnerCheckState, () => Promise<void>] {
  const [state, setState] = useState<OwnerCheckState>({ kind: 'loading' });
  const refresh = useCallback(async () => {
    const res = await mapaeClient.checkOwnerSession();
    setState({ kind: 'ready', value: res.ok ? res.data : null });
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  return [state, refresh];
}

/** Runs a 1-time wallet SIWE sign-in. Returns true when the Worker verified the signature. */
async function runWalletSiwe(): Promise<'ok' | 'noWallet' | 'failed'> {
  const wallets = await discoverWallets();
  const wallet = wallets[0];
  if (!wallet) return 'noWallet';
  const nonce = await mapaeClient.requestSiweNonce();
  if (!nonce.ok) return 'failed';
  let signed: { address: string; message: string; signature: string };
  try {
    signed = await signWorkspaceSiweOnce({
      wallet,
      nonce: nonce.data.nonce,
      domain: nonce.data.domain,
      uri: nonce.data.uri,
      chainId: nonce.data.chainId,
      messageTemplate: nonce.data.messageTemplate,
    });
  } catch {
    return 'failed';
  }
  const verified = await mapaeClient.verifySiwe({ ...signed, nonce: nonce.data.nonce });
  return verified.ok ? 'ok' : 'failed';
}

function OwnerSignInCard({
  disabled,
  workspaceTooNew = false,
  onSignedIn,
}: {
  disabled: boolean;
  workspaceTooNew?: boolean;
  onSignedIn: () => Promise<void>;
}) {
  const { locale, t } = useI18n();
  const [phase, setPhase] = useState<'idle' | 'pairing' | 'siwe'>('idle');
  const [pairCode, setPairCode] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const busy = disabled || phase !== 'idle';

  async function pair() {
    const code = pairCode.trim();
    if (!code || busy) return;
    setPhase('pairing');
    setMsg(null);
    try {
      const res = await mapaeClient.claimPairingCode(code);
      if (!res.ok) {
        setMsg(t.v2.ownerAuth.pairFailed);
        return;
      }
      await onSignedIn();
    } finally {
      setPhase('idle');
    }
  }

  async function siwe() {
    if (busy) return;
    setPhase('siwe');
    setMsg(null);
    try {
      const result = await runWalletSiwe();
      if (result !== 'ok') {
        setMsg(result === 'noWallet' ? t.v2.common.noWallet : t.v2.ownerAuth.siweFailed);
        return;
      }
      await onSignedIn();
    } finally {
      setPhase('idle');
    }
  }

  return (
    <section
      data-testid="owner-signin-card"
      aria-labelledby="owner-signin-title"
      className="min-w-0 rounded-[14px] border border-accent/30 bg-accent/[0.05] px-4 py-4"
    >
      <h2 id="owner-signin-title" className="flex items-center gap-2 text-[15.5px] font-semibold text-ink">
        <ShieldCheck size={18} strokeWidth={1.75} className="shrink-0 text-accent" aria-hidden="true" />
        {t.v2.ownerAuth.title}
      </h2>
      <p className="mt-1.5 text-[13.5px] leading-relaxed text-ink-2">
        {workspaceTooNew
          ? locale === 'ko'
            ? '이 브라우저의 세션은 결제 요청 이후에 새로 생성되어 자가 승인 방지 정책에 따라 승인할 수 없습니다. 기존 소유자 기기의 1회 페어링 코드를 입력하거나 1회 지갑 SIWE로 인증하세요.'
            : 'This browser session was created after the request and cannot approve it (blocks agent self-approval). Pair from your pre-existing Console device or sign in with 1-Time Wallet SIWE.'
          : t.v2.ownerAuth.body}
      </p>

      <div className="mt-3.5 grid gap-1.5">
        <label htmlFor="owner-pair-code" className="text-[13px] font-medium text-ink">{t.v2.ownerAuth.pairLabel}</label>
        <div className="flex flex-wrap gap-2">
          <input
            id="owner-pair-code"
            value={pairCode}
            onChange={(event) => setPairCode(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                void pair();
              }
            }}
            placeholder="pair_..."
            autoComplete="one-time-code"
            spellCheck={false}
            className="h-10 min-w-0 flex-1 rounded-[10px] border border-line-strong bg-card px-3 font-mono text-[14px] text-ink focus-visible:outline-2 focus-visible:outline-accent"
          />
          <button type="button" data-testid="owner-pair-submit" disabled={busy || !pairCode.trim()} onClick={() => void pair()} className={btnInk}>
            {phase === 'pairing' && <Loader2 size={15} strokeWidth={1.75} className="motion-safe:animate-spin" aria-hidden="true" />}
            {t.v2.ownerAuth.pairCta}
          </button>
        </div>
        <p className="text-[12.5px] text-muted">{t.v2.ownerAuth.pairHint}</p>
      </div>

      <div className="mt-3.5 grid gap-1.5 border-t border-line pt-3.5">
        <button type="button" data-testid="owner-siwe" disabled={busy} onClick={() => void siwe()} className={`${btnSecondary} w-full`}>
          {phase === 'siwe' ? <Loader2 size={15} strokeWidth={1.75} className="motion-safe:animate-spin" aria-hidden="true" /> : <Wallet size={15} strokeWidth={1.75} aria-hidden="true" />}
          {t.v2.ownerAuth.siweCta}
        </button>
        <div><StatusChip label={t.v2.common.walletNeverStays} tone="money" icon="active" /></div>
      </div>

      <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-[12.5px] text-muted">
        <span>
          {locale === 'ko'
            ? '기존 콘솔이 없다면 /app을 먼저 열어 소유자 세션을 만든 뒤 다시 요청하세요.'
            : 'No existing Console? Open /app first to establish your owner workspace, then request again.'}
        </span>
        <a href="/app/connections" className="font-medium text-accent underline-offset-2 hover:underline">
          {t.v2.common.openConsole}
        </a>
      </div>

      {msg && <p role="status" className="mt-3 text-[13.5px] text-ink-2">{msg}</p>}
    </section>
  );
}

// ---------------- Mode A: /approve/:requestId ----------------

type RequestOutcome =
  | { kind: 'approved'; request: ApprovalRequestSummary; mapae?: PublicPassView }
  | { kind: 'rejected' };

function RequestApproval({ requestId }: { requestId: string }) {
  const { locale, t } = useI18n();
  const [load, setLoad] = useState<LoadState<ApprovalRequestSummary>>({ kind: 'loading' });
  const [capInput, setCapInput] = useState('');
  const [phase, setPhase] = useState<'idle' | 'issuing' | 'anchoring' | 'rejecting'>('idle');
  const [outcome, setOutcome] = useState<RequestOutcome | null>(null);
  const [failure, setFailure] = useState<{ status: number } | null>(null);
  const [walletHint, setWalletHint] = useState<'noWallet' | 'anchorFailed' | 'notPending' | null>(null);
  const [selectedMerchants, setSelectedMerchants] = useState<string[] | null>(null);
  const [ownerCheck, refreshOwnerCheck] = useOwnerCheck();
  const now = useNow();

  useEffect(() => {
    let active = true;
    void mapaeClient.getApprovalRequest(requestId).then((res) => {
      if (!active) return;
      if (!res.ok) {
        setLoad({ kind: 'error', status: res.status });
        return;
      }
      const req = res.data.request;
      setLoad({ kind: 'ready', value: req });
      setCapInput(String(req.capUsd));
      setSelectedMerchants((prev) =>
        prev ?? merchantsForCategories(req.allowedCategories.length ? req.allowedCategories : [req.category]).map((m) => m.id),
      );
      if (req.status === 'approved') setOutcome({ kind: 'approved', request: req });
      if (req.status === 'rejected') setOutcome({ kind: 'rejected' });
    });
    return () => {
      active = false;
    };
  }, [requestId]);

  const cap = Number(capInput);
  const maxAllowedCap = load.kind === 'ready' ? load.value.capUsd : 100_000;
  const capOk = validCap(cap) && cap <= maxAllowedCap;
  const merchantOptions =
    load.kind === 'ready'
      ? merchantsForCategories(load.value.allowedCategories.length ? load.value.allowedCategories : [load.value.category])
      : [];
  const chosen = merchantOptions.filter((m) => (selectedMerchants ?? []).includes(m.id));
  const scopeOk = chosen.length > 0;
  let scopeRoot: string | null = null;
  try {
    scopeRoot = scopeOk ? computeMerchantMerkleRoot(chosen.map((m) => m.payTo)) : null;
  } catch {
    scopeRoot = null;
  }
  const rawOwnerAuthenticated = ownerCheck.kind === 'ready' && ownerCheck.value?.authenticated === true;
  const ownerWorkspaceTooNew = Boolean(
    rawOwnerAuthenticated &&
    ownerCheck.value?.createdAt &&
    load.kind === 'ready' &&
    Date.parse(ownerCheck.value.createdAt) >= Date.parse(load.value.createdAt),
  );
  const ownerAuthenticated = rawOwnerAuthenticated && !ownerWorkspaceTooNew;

  function toggleMerchant(id: string) {
    setSelectedMerchants((prev) => {
      const cur = prev ?? [];
      return cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
    });
  }

  const handleDecision = useCallback(
    (res: ApiResult<{ ok: boolean; request: ApprovalRequestSummary; mapae?: PublicPassView }>, decision: 'approve' | 'reject') => {
      if (res.ok) {
        setOutcome(decision === 'approve' ? { kind: 'approved', request: res.data.request, mapae: res.data.mapae } : { kind: 'rejected' });
        return;
      }
      if (res.status === 401) {
        // Owner credential missing/expired: surface the sign-in card again instead of a dead-end error
        void refreshOwnerCheck();
      }
      setFailure({ status: res.status });
    },
    [refreshOwnerCheck],
  );

  async function issue(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (!capOk || !scopeOk || !ownerAuthenticated || phase !== 'idle') return;
    setFailure(null);
    setPhase('issuing');
    try {
      const res = await mapaeClient.decideApprovalRequest(requestId, {
        decision: 'approve',
        capUsd: Math.round(cap * 100) / 100,
        allowedMerchants: chosen.map((m) => m.id),
      });
      handleDecision(res, 'approve');
    } finally {
      setPhase('idle');
    }
  }

  async function anchorAndIssue(req: ApprovalRequestSummary) {
    if (!capOk || !scopeOk || !scopeRoot || !ownerAuthenticated || phase !== 'idle') return;
    setFailure(null);
    setWalletHint(null);
    setPhase('anchoring');
    try {
      // Preflight: never spend wallet gas on an expired or already-decided request
      const fresh = await mapaeClient.getApprovalRequest(requestId);
      if (!fresh.ok || fresh.data.request.status !== 'pending' || Date.parse(fresh.data.request.expiresAt) <= Date.now()) {
        setWalletHint('notPending');
        if (fresh.ok) setLoad({ kind: 'ready', value: fresh.data.request });
        return;
      }
      const wallets = await discoverWallets();
      const wallet = wallets[0];
      if (!wallet) {
        setWalletHint('noWallet');
        return;
      }
      const chainId = req.chainId === 133 ? 133 : 177;
      if (!req.registryAddress || !ADDRESS_RE.test(req.registryAddress) || !ADDRESS_RE.test(req.disposablePassAddress)) {
        setWalletHint('anchorFailed');
        return;
      }
      let anchored: { ownerAddress: string; txHash: string };
      try {
        // 1-time wallet action: the provider reference lives only inside this call frame and is dropped right after
        anchored = await anchorPassOnHashKeyOnce({
          wallet,
          registryAddress: req.registryAddress,
          chainId,
          agentSigner: req.disposablePassAddress,
          capUsd: Math.round(cap * 100) / 100,
          ttlHours: req.ttlHours,
          // Merchant scope is committed on-chain: never the unrestricted bytes32(0) when merchants are selected
          merchantMerkleRoot: scopeRoot,
        });
      } catch {
        setWalletHint('anchorFailed');
        return;
      }
      setPhase('issuing');
      const res = await mapaeClient.decideApprovalRequest(requestId, {
        decision: 'approve',
        capUsd: Math.round(cap * 100) / 100,
        hskIssueTxHash: anchored.txHash,
        ownerWalletAddress: anchored.ownerAddress,
        allowedMerchants: chosen.map((m) => m.id),
      });
      handleDecision(res, 'approve');
    } finally {
      setPhase('idle');
    }
  }

  async function reject() {
    if (phase !== 'idle' || !ownerAuthenticated) return;
    setFailure(null);
    setPhase('rejecting');
    try {
      const res = await mapaeClient.decideApprovalRequest(requestId, { decision: 'reject' });
      handleDecision(res, 'reject');
    } finally {
      setPhase('idle');
    }
  }

  if (load.kind === 'loading') return <Loading />;
  if (load.kind === 'error') return <ErrorState status={load.status} kind="request" />;
  const req = load.value;

  if (outcome?.kind === 'rejected') {
    return (
      <Notice tone="neutral" icon={<Ban size={18} strokeWidth={1.75} className="text-muted" aria-hidden="true" />} title={t.v2.approve.rejectedTitle} testId="approve-rejected">
        {t.v2.approve.rejectedBody}
      </Notice>
    );
  }

  if (outcome?.kind === 'approved') {
    const approved = outcome.request;
    const anchorTx = outcome.mapae?.hskIssueTxHash ?? approved.hskIssueTxHash;
    const passAddress = outcome.mapae?.disposablePassAddress ?? approved.disposablePassAddress;
    return (
      <section data-testid="approve-active" aria-labelledby="pass-active-title" className="min-w-0 overflow-hidden rounded-[16px] border border-money/35 bg-card shadow-card">
        <div className="border-b border-line bg-money/[0.06] px-4 py-4 sm:px-5">
          <h2 id="pass-active-title" className="flex items-center gap-2 text-[18px] font-semibold">
            <ShieldCheck size={20} strokeWidth={1.75} className="shrink-0 text-money" aria-hidden="true" />
            {t.v2.approve.activeTitle}
          </h2>
          <p className="mt-1.5 text-[14px] leading-relaxed text-ink-2">
            {t.v2.approve.activeBody.split('mapae_poll_approval')[0]}
            <code className="rounded bg-soft px-1 font-mono text-[13px]">mapae_poll_approval</code>
            {t.v2.approve.activeBody.split('mapae_poll_approval')[1]}
          </p>
        </div>
        <dl className="grid gap-4 px-4 py-4 sm:grid-cols-2 sm:px-5">
          <Field label={t.v2.approve.passAddress}>
            <span className="flex min-w-0 items-center gap-1">
              <code className="min-w-0 font-mono text-[13px] wrap-anywhere" data-pass-address={passAddress}>{passAddress}</code>
              <CopyButton text={passAddress} compact />
            </span>
          </Field>
          <Field label={t.v2.approve.capLabel}>
            <span className="tnum font-semibold">{formatUsd(approved.capUsd)}</span>
          </Field>
          {outcome.mapae?.proxyTokenPreview && (
            <Field label={t.v2.approve.tokenPreview}>
              <code className="font-mono text-[13px]">{outcome.mapae.proxyTokenPreview}</code>
            </Field>
          )}
          {anchorTx && (
            <Field label={t.v2.common.ownerAnchor}>
              <AnchorLink txHash={anchorTx} />
              <span className="mt-0.5 block text-[12.5px] text-muted">{t.v2.common.ownerAnchorHint}</span>
              {approved.hskIssueTxVerified === true && (
                <span className="mt-1.5 block" data-testid="anchor-verified">
                  <StatusChip label={t.v2.honest.verifiedOn177} tone="money" icon="settled" />
                </span>
              )}
              {approved.hskIssueTxVerified === false && (
                <span className="mt-1.5 block" data-testid="anchor-unverified">
                  <StatusChip label={t.v2.honest.txUnverified} tone="warn" icon="pending" />
                </span>
              )}
            </Field>
          )}
        </dl>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-3 sm:px-5">
          <span className="inline-flex items-center gap-1.5 text-[13px] text-muted">
            <KeyRound size={14} strokeWidth={1.75} aria-hidden="true" />
            {t.v2.common.zeroKeys}
          </span>
          <a href="/app/mandates" className={btnInk}>
            {t.v2.approve.openMandates}
            <ArrowRight size={15} strokeWidth={1.75} aria-hidden="true" />
          </a>
        </div>
      </section>
    );
  }

  const remainingMs = Date.parse(req.expiresAt) - now;
  const expired = req.status === 'expired' || (Number.isFinite(remainingMs) && remainingMs <= 0);
  const categories = (req.allowedCategories.length ? req.allowedCategories : [req.category])
    .map((c) => localizeCategory(ENGINE_CATEGORY_LABEL[c] ?? c, locale));
  const busy = phase !== 'idle';
  const approveLocked = !ownerAuthenticated;

  return (
    <div className="grid min-w-0 gap-4">
      <section aria-labelledby="approve-title" className="min-w-0 overflow-hidden rounded-[16px] border border-line bg-card shadow-card">
        <header className="border-b border-line px-4 py-4 sm:px-5">
          <div className="text-[12.5px] font-medium uppercase tracking-[0.06em] text-muted">{t.v2.approve.eyebrow}</div>
          <h1 id="approve-title" className="mt-1 text-[22px] font-semibold tracking-[-0.02em] sm:text-[26px]">{t.v2.approve.title}</h1>
          <div className="mt-2 flex min-w-0 items-center gap-2 text-[14px] text-ink-2">
            <AssistantLogo name={req.assistantName} size={22} />
            <span className="min-w-0 wrap-break-word">{t.v2.approve.subtitle(req.assistantName)}</span>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            <span
              data-testid="approve-mode-badge"
              data-hsp-mode={req.hspMode}
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[12.5px] font-medium ${req.hspMode === 'LIVE' ? 'border-money/40 bg-money/[0.08] text-ink' : 'border-accent/30 bg-accent/[0.07] text-ink'}`}
            >
              {req.hspMode === 'LIVE'
                ? <Radio size={12} strokeWidth={2} className="shrink-0 text-money" aria-hidden="true" />
                : <FlaskConical size={12} strokeWidth={2} className="shrink-0 text-accent" aria-hidden="true" />}
              {req.hspMode === 'LIVE' ? t.v2.ownerAuth.modeLive : t.v2.ownerAuth.modeSandbox}
            </span>
            <span
              data-testid="requester-provenance"
              data-requester-verified={String(req.requesterVerified)}
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[12.5px] font-medium text-ink ${req.requesterVerified ? 'border-money/40 bg-money/[0.08]' : 'border-warn/45 bg-warn/[0.1]'}`}
            >
              {req.requesterVerified
                ? <UserCheck size={12} strokeWidth={2} className="shrink-0 text-money" aria-hidden="true" />
                : <ShieldAlert size={12} strokeWidth={2} className="shrink-0 text-warn" aria-hidden="true" />}
              {req.requesterVerified ? t.v2.ownerAuth.requesterVerified : t.v2.ownerAuth.requesterUnverified}
            </span>
          </div>
          {req.hspMode === 'SANDBOX' && !req.requesterVerified && (
            <p data-testid="sandbox-trust-boundary" className="mt-2.5 rounded-[10px] border border-warn/35 bg-warn/[0.07] px-3 py-2 text-[12.5px] leading-relaxed text-ink-2">
              {locale === 'ko'
                ? '미바인딩 샌드박스 데모 요청(No-Auth /mcp)입니다. 샌드박스 체험용이며, 운영 환경의 엄격한 소유자 바인딩 보안 통제는 OAuth 2.1(/mcp/oauth) 또는 워크스페이스 바인딩(?ws=) + LIVE 모드에서 강제됩니다.'
                : 'Unbound Sandbox demo request (No-Auth /mcp). Intended for zero-setup Sandbox demos — not a production auth boundary. Strict cryptographic owner binding is enforced via OAuth 2.1 (/mcp/oauth) or workspace-bound ?ws= + LIVE mode.'}
            </p>
          )}
        </header>

        <dl className="grid gap-4 px-4 py-4 sm:grid-cols-2 sm:px-5">
          <div className="sm:col-span-2">
            <Field label={t.v2.approve.mission}>
              <span className="font-medium wrap-break-word">{req.task}</span>
            </Field>
          </div>
          <div className="sm:col-span-2">
            <Field label={t.v2.approve.passAddress}>
              <span className="flex min-w-0 items-center gap-1 rounded-[10px] bg-soft px-2.5 py-1.5">
                <Wallet size={14} strokeWidth={1.75} className="shrink-0 text-muted" aria-hidden="true" />
                <code className="min-w-0 flex-1 font-mono text-[13px] wrap-anywhere" data-pass-address={req.disposablePassAddress}>
                  {req.disposablePassAddress || '—'}
                </code>
                {req.disposablePassAddress && <CopyButton text={req.disposablePassAddress} compact />}
              </span>
            </Field>
          </div>
          <Field label={t.v2.approve.categories}>
            <span className="flex flex-wrap gap-1">
              {categories.map((c) => <StatusChip key={c} label={c} tone="neutral" />)}
            </span>
          </Field>
          <Field label={t.v2.approve.ttl}>
            <span className="tnum">{t.v2.approve.ttlValue(req.ttlHours)}</span>
          </Field>
          <Field label={locale === 'ko' ? '가격 변동 허용폭' : 'Price-drift limit'}>
            <span className="tnum font-medium">±{Number(((req.driftThresholdBps ?? 500) / 100).toFixed(1))}%</span>
          </Field>
          <Field label={t.v2.approve.expiresIn}>
            <span className={`tnum inline-flex items-center gap-1.5 font-medium ${expired ? 'text-down' : 'text-ink'}`} aria-live="off">
              <Clock size={14} strokeWidth={1.75} aria-hidden="true" />
              {expired ? t.v2.approve.expiredNow : formatCountdown(remainingMs)}
            </span>
          </Field>
          <Field label={t.v2.common.hskMainnet}>
            <StatusChip label={t.v2.common.nonCustodial} tone="accent" icon="active" />
          </Field>
        </dl>

        <form onSubmit={issue} className="grid gap-3 border-t border-line px-4 py-4 sm:px-5">
          <label className="grid gap-1.5 text-[13px] text-muted" htmlFor="approve-cap">
            {t.v2.approve.capLabel}
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[15px] text-muted" aria-hidden="true">$</span>
              <input
                id="approve-cap"
                type="number"
                inputMode="decimal"
                min="0.01"
                max={String(req.capUsd)}
                step="0.01"
                required
                value={capInput}
                disabled={busy || expired}
                aria-invalid={!capOk}
                onChange={(event) => setCapInput(event.target.value)}
                className="tnum h-11 w-36 rounded-[10px] border border-line-strong bg-card pl-7 pr-3 text-[16px] font-semibold text-ink focus-visible:outline-2 focus-visible:outline-accent"
              />
            </div>
            <div role="group" aria-label={t.v2.approve.capLabel} className="flex flex-wrap gap-1.5">
              {Array.from(new Set([...CAP_PRESETS.filter((p) => p <= req.capUsd), req.capUsd])).sort((a, b) => a - b).map((preset) => {
                const pressed = cap === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    aria-pressed={pressed}
                    disabled={busy || expired}
                    onClick={() => setCapInput(String(preset))}
                    className={`tnum h-9 rounded-full border px-3 text-[14px] font-medium focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50 ${pressed ? 'border-accent/40 bg-accent/10 text-ink' : 'border-line-strong text-ink-2 hover:bg-soft'}`}
                  >
                    ${preset}
                  </button>
                );
              })}
            </div>
          </div>
          <p className="text-[13px] leading-relaxed text-muted">{capOk ? t.v2.approve.capHint : t.v2.approve.capInvalid}</p>

          <fieldset data-testid="merchant-scope" className="grid min-w-0 gap-2 rounded-[12px] border border-line px-3 py-3">
            <legend className="flex items-center gap-1.5 px-1 text-[13px] font-medium text-ink">
              <Store size={14} strokeWidth={1.75} className="text-muted" aria-hidden="true" />
              {t.v2.scope.title}
            </legend>
            <p className="text-[12.5px] leading-relaxed text-muted">{t.v2.scope.hint}</p>
            <div className="grid gap-1.5 sm:grid-cols-2">
              {merchantOptions.map((m) => {
                const checked = (selectedMerchants ?? []).includes(m.id);
                return (
                  <label
                    key={m.id}
                    className={`flex min-w-0 cursor-pointer items-center gap-2 rounded-[10px] border px-2.5 py-2 text-[13.5px] ${checked ? 'border-accent/40 bg-accent/[0.06]' : 'border-line-strong'} ${busy || expired ? 'opacity-60' : ''}`}
                  >
                    <input
                      type="checkbox"
                      data-merchant-id={m.id}
                      checked={checked}
                      disabled={busy || expired}
                      onChange={() => toggleMerchant(m.id)}
                      className="size-4 shrink-0 accent-[var(--color-accent)]"
                    />
                    <span className="min-w-0">
                      <span className="block truncate font-medium text-ink">{m.name}</span>
                      <span className="block truncate font-mono text-[11.5px] text-muted">{m.payTo.slice(0, 6)}…{m.payTo.slice(-4)}</span>
                    </span>
                  </label>
                );
              })}
            </div>
            {scopeOk && scopeRoot ? (
              <p className="min-w-0 text-[12px] text-muted">
                {t.v2.scope.rootLabel}{' '}
                <code className="font-mono wrap-anywhere text-ink-2" data-scope-root={scopeRoot}>{shortHex(scopeRoot, 10, 6)}</code>
              </p>
            ) : (
              <p role="status" className="text-[12.5px] font-medium text-down">{t.v2.scope.none}</p>
            )}
          </fieldset>

          {ownerCheck.kind === 'loading' && (
            <p role="status" className="flex items-center gap-1.5 text-[13px] text-muted">
              <Loader2 size={14} strokeWidth={1.75} className="motion-safe:animate-spin" aria-hidden="true" />
              {t.v2.ownerAuth.checking}
            </p>
          )}
          {ownerCheck.kind === 'ready' && !ownerAuthenticated && (
            <>
              <OwnerSignInCard disabled={busy} workspaceTooNew={ownerWorkspaceTooNew} onSignedIn={refreshOwnerCheck} />
              <p className="text-[12.5px] text-muted">{t.v2.ownerAuth.approveLocked}</p>
            </>
          )}
          {ownerAuthenticated && ownerCheck.kind === 'ready' && ownerCheck.value?.workspaceId && (
            <p data-testid="owner-signed-in" className="flex items-center gap-1.5 text-[12.5px] text-muted">
              <BadgeCheck size={14} strokeWidth={1.75} className="shrink-0 text-money" aria-hidden="true" />
              <span className="min-w-0 wrap-anywhere">{t.v2.pair.workspace} <code className="font-mono text-ink-2">{ownerCheck.value.workspaceId}</code></span>
            </p>
          )}

          <button type="submit" data-testid="approve-issue" disabled={busy || expired || !capOk || !scopeOk || approveLocked} className={`${btnPrimary} w-full`}>
            {phase === 'issuing' ? <Loader2 size={17} strokeWidth={2} className="motion-safe:animate-spin" aria-hidden="true" /> : <ShieldCheck size={17} strokeWidth={2} aria-hidden="true" />}
            {phase === 'issuing' ? t.v2.approve.issuing : t.v2.approve.issueCta}
          </button>

          <div className="grid gap-2 rounded-[12px] border border-line bg-soft/50 p-3">
            <button
              type="button"
              data-testid="approve-anchor"
              disabled={busy || expired || !capOk || !scopeOk || approveLocked}
              onClick={() => void anchorAndIssue(req)}
              className={`${btnSecondary} w-full`}
            >
              {phase === 'anchoring' ? <Loader2 size={15} strokeWidth={1.75} className="motion-safe:animate-spin" aria-hidden="true" /> : <Link2 size={15} strokeWidth={1.75} aria-hidden="true" />}
              <span className="wrap-break-word">{phase === 'anchoring' ? t.v2.approve.anchoring : t.v2.approve.anchorCta}</span>
            </button>
            <div className="flex flex-wrap items-center gap-1.5">
              <StatusChip label={t.v2.common.walletNeverStays} tone="money" icon="active" />
            </div>
            <p className="text-[12.5px] leading-relaxed text-muted">{t.v2.approve.anchorHint}</p>
            {walletHint && (
              <p role="status" data-testid="wallet-hint" className="flex items-start gap-1.5 text-[13px] leading-relaxed text-ink-2">
                <Unplug size={14} strokeWidth={1.75} className="mt-0.5 shrink-0 text-muted" aria-hidden="true" />
                {walletHint === 'noWallet' ? t.v2.common.noWallet : walletHint === 'notPending' ? t.v2.ownerAuth.notPending : t.v2.approve.anchorFailed}
              </p>
            )}
          </div>

          <button type="button" data-testid="approve-reject" disabled={busy || expired || approveLocked} onClick={() => void reject()} className={`${btnSecondary} w-full text-down`}>
            <Ban size={15} strokeWidth={1.75} aria-hidden="true" />
            {phase === 'rejecting' ? t.v2.approve.rejecting : t.v2.approve.reject}
          </button>
        </form>
      </section>

      {failure && <ErrorState status={failure.status} kind="request" />}

      <p className="flex items-center justify-center gap-1.5 text-center text-[12.5px] text-muted">
        <KeyRound size={13} strokeWidth={1.75} aria-hidden="true" />
        {t.v2.common.zeroKeys}
      </p>
    </div>
  );
}

// ---------------- Mode B: /approve/drift/:driftId ----------------

function DriftApproval({ driftId }: { driftId: string }) {
  const { t } = useI18n();
  const [load, setLoad] = useState<LoadState<DriftRequestSummary>>({ kind: 'loading' });
  const [phase, setPhase] = useState<'idle' | 'approving' | 'rejecting' | 'pairing' | 'siwe'>('idle');
  const [outcome, setOutcome] = useState<'settled' | 'rejected' | null>(null);
  const [failure, setFailure] = useState<{ status: number } | null>(null);
  const [unpaired, setUnpaired] = useState(false);
  const [pairCode, setPairCode] = useState('');
  const [recoveryMsg, setRecoveryMsg] = useState<string | null>(null);
  const pairInput = useRef<HTMLInputElement>(null);
  const [ownerCheck] = useOwnerCheck();

  // Proactive recovery: show pairing / SIWE sign-in immediately instead of waiting for a 401 on Approve
  useEffect(() => {
    if (ownerCheck.kind === 'ready' && ownerCheck.value?.authenticated !== true) setUnpaired(true);
  }, [ownerCheck]);

  useEffect(() => {
    let active = true;
    void mapaeClient.getDriftRequest(driftId).then((res) => {
      if (!active) return;
      if (!res.ok) {
        setLoad({ kind: 'error', status: res.status });
        return;
      }
      setLoad({ kind: 'ready', value: res.data.drift });
      if (res.data.drift.status === 'approved') setOutcome('settled');
      if (res.data.drift.status === 'rejected') setOutcome('rejected');
    });
    return () => {
      active = false;
    };
  }, [driftId]);

  useEffect(() => {
    if (unpaired) pairInput.current?.focus({ preventScroll: true });
  }, [unpaired]);

  async function decide(decision: 'approve' | 'reject'): Promise<boolean> {
    setFailure(null);
    const res = await mapaeClient.decideDriftRequest(driftId, decision);
    if (res.ok) {
      setUnpaired(false);
      setRecoveryMsg(null);
      setLoad({ kind: 'ready', value: res.data.drift });
      setOutcome(decision === 'approve' ? 'settled' : 'rejected');
      return true;
    }
    if (res.status === 401) {
      setUnpaired(true);
      return false;
    }
    setFailure({ status: res.status });
    return false;
  }

  async function run(decision: 'approve' | 'reject') {
    if (phase !== 'idle') return;
    setPhase(decision === 'approve' ? 'approving' : 'rejecting');
    try {
      await decide(decision);
    } finally {
      setPhase('idle');
    }
  }

  async function pairAndRetry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = pairCode.trim();
    if (!code || phase !== 'idle') return;
    setPhase('pairing');
    setRecoveryMsg(null);
    try {
      const claimed = await mapaeClient.claimPairingCode(code);
      if (!claimed.ok) {
        setRecoveryMsg(t.v2.drift.pairFailed);
        return;
      }
      setRecoveryMsg(t.v2.drift.paired);
      await decide('approve');
    } finally {
      setPhase('idle');
    }
  }

  async function siweAndRetry() {
    if (phase !== 'idle') return;
    setPhase('siwe');
    setRecoveryMsg(null);
    try {
      const wallets = await discoverWallets();
      const wallet = wallets[0];
      if (!wallet) {
        setRecoveryMsg(t.v2.common.noWallet);
        return;
      }
      const nonce = await mapaeClient.requestSiweNonce();
      if (!nonce.ok) {
        setRecoveryMsg(t.v2.drift.siweFailed);
        return;
      }
      let signed: { address: string; message: string; signature: string };
      try {
        signed = await signWorkspaceSiweOnce({
          wallet,
          nonce: nonce.data.nonce,
          domain: nonce.data.domain,
          uri: nonce.data.uri,
          chainId: nonce.data.chainId,
          messageTemplate: nonce.data.messageTemplate,
        });
      } catch {
        setRecoveryMsg(t.v2.drift.siweFailed);
        return;
      }
      const verified = await mapaeClient.verifySiwe({ ...signed, nonce: nonce.data.nonce });
      if (!verified.ok) {
        setRecoveryMsg(t.v2.drift.siweFailed);
        return;
      }
      await decide('approve');
    } finally {
      setPhase('idle');
    }
  }

  if (load.kind === 'loading') return <Loading />;
  if (load.kind === 'error') return <ErrorState status={load.status} kind="drift" />;
  const d = load.value;
  const pct = d.driftBps / 100;
  const busy = phase !== 'idle';

  if (outcome === 'settled') {
    return (
      <Notice tone="money" icon={<CheckCircle2 size={18} strokeWidth={1.75} className="text-money" aria-hidden="true" />} title={t.v2.drift.settledTitle} testId="drift-settled">
        <p>{t.v2.drift.settledBody}</p>
        <a href="/app/activity" className={`${btnInk} mt-3`}>
          {t.v2.common.openConsole}
          <ArrowRight size={15} strokeWidth={1.75} aria-hidden="true" />
        </a>
      </Notice>
    );
  }
  if (outcome === 'rejected') {
    return (
      <Notice tone="neutral" icon={<Ban size={18} strokeWidth={1.75} className="text-muted" aria-hidden="true" />} title={t.v2.drift.rejectedTitle} testId="drift-rejected">
        {t.v2.drift.rejectedBody}
      </Notice>
    );
  }
  if (d.status === 'expired') return <ErrorState status={410} kind="drift" />;

  return (
    <div className="grid min-w-0 gap-4">
      <section aria-labelledby="drift-title" className="min-w-0 overflow-hidden rounded-[16px] border border-line bg-card shadow-card">
        <header className="border-b border-line px-4 py-4 sm:px-5">
          <div className="flex items-center gap-1.5 text-[12.5px] font-medium uppercase tracking-[0.06em] text-warn">
            <TrendingUp size={14} strokeWidth={2} aria-hidden="true" />
            {t.v2.drift.eyebrow}
          </div>
          <h1 id="drift-title" className="mt-1 text-[22px] font-semibold tracking-[-0.02em] sm:text-[26px]">{t.v2.drift.title}</h1>
          <p className="mt-1.5 text-[14px] leading-relaxed text-ink-2">{t.v2.drift.body}</p>
        </header>
        <div className="px-4 py-5 sm:px-5">
          <div className="flex flex-wrap items-end gap-x-3 gap-y-1" data-testid="drift-price">
            <div>
              <div className="text-[13px] text-muted">{t.v2.drift.quoted}</div>
              <div className="tnum text-[22px] font-semibold text-muted line-through decoration-1">{formatUsd(d.quotedUsd)}</div>
            </div>
            <ArrowRight size={20} strokeWidth={1.75} className="mb-1.5 text-muted" aria-hidden="true" />
            <div>
              <div className="text-[13px] text-muted">{t.v2.drift.live}</div>
              <div className="tnum text-[28px] font-semibold text-ink">{formatUsd(d.liveUsd)}</div>
            </div>
            <span className="tnum mb-1.5 rounded-[8px] bg-warn/[0.14] px-2 py-0.5 text-[14px] font-semibold text-ink ring-1 ring-inset ring-warn/30">
              {pct >= 0 ? '+' : ''}{pct.toFixed(1)}%
            </span>
          </div>
          <dl className="mt-4 grid gap-3 sm:grid-cols-2">
            <Field label={t.v2.drift.merchant}><span className="font-medium">{d.merchantName}</span></Field>
            <Field label={t.v2.drift.order}><code className="font-mono text-[13px] wrap-anywhere">{d.orderId}</code></Field>
          </dl>
        </div>
        <div className="grid gap-2 border-t border-line px-4 py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:px-5">
          <button type="button" data-testid="drift-approve" disabled={busy} onClick={() => void run('approve')} className={btnPrimary}>
            {phase === 'approving' ? <Loader2 size={17} strokeWidth={2} className="motion-safe:animate-spin" aria-hidden="true" /> : <CheckCircle2 size={17} strokeWidth={2} aria-hidden="true" />}
            {phase === 'approving' ? t.v2.drift.approving : t.v2.drift.approveCta}
          </button>
          <button type="button" data-testid="drift-reject" disabled={busy} onClick={() => void run('reject')} className={`${btnSecondary} text-down`}>
            <Ban size={15} strokeWidth={1.75} aria-hidden="true" />
            {t.v2.drift.reject}
          </button>
        </div>
      </section>

      {unpaired && (
        <section
          data-testid="drift-unpaired-notice"
          aria-labelledby="drift-unpaired-title"
          className="min-w-0 rounded-[16px] border border-accent/30 bg-accent/[0.05] px-4 py-4 sm:px-5"
        >
          <h2 id="drift-unpaired-title" className="flex items-center gap-2 text-[16px] font-semibold">
            <ShieldCheck size={18} strokeWidth={1.75} className="shrink-0 text-accent" aria-hidden="true" />
            {t.v2.drift.unpairedTitle}
          </h2>
          <p className="mt-1.5 text-[14px] leading-relaxed text-ink-2">{t.v2.drift.unpairedBody}</p>

          <form onSubmit={pairAndRetry} className="mt-4 grid gap-1.5">
            <label htmlFor="drift-pair-code" className="text-[13px] font-medium text-ink">{t.v2.drift.pairCodeLabel}</label>
            <div className="flex flex-wrap gap-2">
              <input
                ref={pairInput}
                id="drift-pair-code"
                value={pairCode}
                onChange={(event) => setPairCode(event.target.value)}
                placeholder="pair_..."
                autoComplete="one-time-code"
                spellCheck={false}
                className="h-10 min-w-0 flex-1 rounded-[10px] border border-line-strong bg-card px-3 font-mono text-[14px] text-ink focus-visible:outline-2 focus-visible:outline-accent"
              />
              <button type="submit" disabled={busy || !pairCode.trim()} className={btnInk}>
                {phase === 'pairing' && <Loader2 size={15} strokeWidth={1.75} className="motion-safe:animate-spin" aria-hidden="true" />}
                {t.v2.drift.pairAndRetry}
              </button>
            </div>
            <p className="text-[12.5px] text-muted">{t.v2.drift.pairCodeHint}</p>
          </form>

          <div className="mt-4 grid gap-1.5 border-t border-line pt-4">
            <button type="button" disabled={busy} onClick={() => void siweAndRetry()} className={`${btnSecondary} w-full`}>
              {phase === 'siwe' ? <Loader2 size={15} strokeWidth={1.75} className="motion-safe:animate-spin" aria-hidden="true" /> : <Wallet size={15} strokeWidth={1.75} aria-hidden="true" />}
              {t.v2.drift.siweAndRetry}
            </button>
            <div><StatusChip label={t.v2.common.walletNeverStays} tone="money" icon="active" /></div>
          </div>

          {recoveryMsg && <p role="status" className="mt-3 text-[13.5px] text-ink-2">{recoveryMsg}</p>}
        </section>
      )}

      {failure && <ErrorState status={failure.status} kind="drift" />}
    </div>
  );
}

export function ApprovePassPage({ route, theme, onToggleTheme }: ApprovePassPageProps) {
  const { t } = useI18n();
  useEffect(() => {
    document.title = `${route.kind === 'drift' ? t.v2.drift.eyebrow : t.v2.approve.eyebrow} — ${t.brand.name}`;
  }, [route.kind, t]);
  return (
    <SurfaceFrame theme={theme} onToggleTheme={onToggleTheme}>
      {route.kind === 'request' ? <RequestApproval requestId={route.requestId} /> : <DriftApproval driftId={route.driftId} />}
    </SurfaceFrame>
  );
}
