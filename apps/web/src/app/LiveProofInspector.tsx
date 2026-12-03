import { useEffect, useRef, type ReactNode } from 'react';
import { ArrowUpRight, BadgeCheck, Database, FlaskConical, Info, Layers, ShieldAlert, X } from 'lucide-react';
import { hskAddressUrl, LIVE_PROOF, shortHex } from '../data/liveProof';
import { useI18n } from '../i18n';
import { StatusChip } from '../ui';
import { CopyButton } from './passKit';

const linkClass =
  'inline-flex min-w-0 items-center gap-1 font-mono text-[13px] text-accent underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-accent';

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid min-w-0 gap-1 border-b border-line py-2.5 last:border-b-0 sm:grid-cols-[11rem_minmax(0,1fr)] sm:gap-3">
      <dt className="text-[13px] text-muted">{label}</dt>
      <dd className="min-w-0 text-[13px] wrap-anywhere text-ink">{children}</dd>
    </div>
  );
}

function ProofDialog({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const p = LIVE_PROOF;
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const panel = dialog.current;
    panel?.showModal();
    return () => panel?.close();
  }, []);

  const txLabel = (key: (typeof p.txs)[number]['key']) => `MapaeRegistry.${key}()`;

  return (
    <dialog
      ref={dialog}
      data-testid="live-proof-dialog"
      aria-labelledby="live-proof-title"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-1.5rem)] max-w-2xl overflow-hidden rounded-2xl border border-line bg-card p-0 text-ink shadow-pop backdrop:bg-tip/45"
    >
      <div className="flex max-h-[calc(100dvh-2rem)] min-w-0 flex-col">
        <header className="flex items-start justify-between gap-3 border-b border-line px-4 py-4 sm:px-5">
          <div className="min-w-0">
            <h2 id="live-proof-title" className="flex items-center gap-2 text-[17px] font-semibold">
              <BadgeCheck size={18} strokeWidth={1.75} className="shrink-0 text-money" aria-hidden="true" />
              {t.v2.proof.title}
            </h2>
            <p className="mt-1 text-[13.5px] leading-relaxed text-muted">{t.v2.proof.subtitle}</p>
          </div>
          <button type="button" autoFocus onClick={onClose} aria-label={t.v2.proof.close} title={t.v2.proof.close} className="grid size-9 shrink-0 place-items-center rounded-lg text-muted hover:bg-soft focus-visible:outline-2 focus-visible:outline-accent">
            <X size={18} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </header>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5">
          <section aria-labelledby="proof-architecture" data-testid="proof-architecture-note" className="rounded-xl border border-accent/25 bg-accent/[0.05] px-3 py-3">
            <h3 id="proof-architecture" className="flex items-center gap-1.5 text-[13px] font-semibold text-ink">
              <Info size={14} strokeWidth={1.75} className="shrink-0 text-accent" aria-hidden="true" />
              {t.v2.proof.architecture}
            </h3>
            <p className="mt-1 text-[13px] leading-relaxed text-ink-2">{p.architectureNote}</p>
          </section>

          <dl className="rounded-xl border border-line px-3">
            <Row label={t.v2.proof.registry}>
              <a href={p.registry.url} target="_blank" rel="noreferrer" className={linkClass}>
                <span className="wrap-anywhere">{p.registry.name} · {shortHex(p.registry.address, 12, 6)}</span>
                <ArrowUpRight size={13} strokeWidth={1.75} className="shrink-0" aria-hidden="true" />
              </a>
              <span className="ml-1.5 text-muted">· {p.chainName} ({p.chainId})</span>
            </Row>
            <Row label={t.v2.proof.mandate}>
              <span className="flex min-w-0 items-center gap-1">
                <code className="min-w-0 font-mono wrap-anywhere" data-proof-mandate-id={p.mandateId}>{p.mandateId}</code>
                <CopyButton text={p.mandateId} compact />
              </span>
            </Row>
            <Row label={t.v2.proof.owner}>
              <a href={hskAddressUrl(p.owner)} target="_blank" rel="noreferrer" className={linkClass} data-proof-owner={p.owner}>
                <span className="wrap-anywhere">{p.owner}</span>
                <ArrowUpRight size={13} strokeWidth={1.75} className="shrink-0" aria-hidden="true" />
              </a>
            </Row>
            <Row label={t.v2.proof.agentSigner}>
              <a href={hskAddressUrl(p.agentSigner)} target="_blank" rel="noreferrer" className={linkClass} data-proof-agent-signer={p.agentSigner}>
                <span className="wrap-anywhere">{p.agentSigner}</span>
                <ArrowUpRight size={13} strokeWidth={1.75} className="shrink-0" aria-hidden="true" />
              </a>
              {p.distinctOwnerAndAgent && <span className="ml-1.5 inline-block align-middle"><StatusChip label={t.v2.proof.distinct} tone="money" icon="active" /></span>}
            </Row>
            <Row label={t.v2.proof.salt}>
              <code className="font-mono wrap-anywhere">{p.salt}</code>
            </Row>
            <Row label={t.v2.proof.scope}>
              <code className="font-mono">{p.scope.merchant}</code>
              <span className="ml-1.5 text-muted">scopeHash {p.scope.scopeHashShort}</span>
            </Row>
            <Row label={t.v2.proof.cap}>
              <span className="tnum">${p.cap.usd.toFixed(2)} USDC</span>
              <span className="tnum ml-1.5 text-muted">({p.cap.microUsdc.toLocaleString('en-US')} micro-USDC)</span>
              <span className="tnum mt-0.5 block text-muted">
                {t.v2.proof.sealedRemaining}: {p.remainingAuthoritySealedMicros.toLocaleString('en-US')} micro-USDC
              </span>
            </Row>
            <Row label={t.v2.proof.drift}>
              <span className="tnum font-medium">${p.drift.quotedUsd.toFixed(2)} {'->'} ${p.drift.liveUsd.toFixed(2)}</span>
              <span className="tnum ml-1.5 text-muted">(+{p.drift.pct}% / +{p.drift.bps.toLocaleString('en-US')} bps) · {t.v2.proof.driftHeld}</span>
            </Row>
            <Row label={t.v2.proof.driftApproval}>
              <span data-proof-drift-approved-at={p.drift.ownerApprovedAt}>{t.v2.proof.driftSigned(p.drift.ownerApprovedAt, p.hsp.sepoliaIncludedAt)}</span>
              <code className="mt-0.5 block font-mono text-[12px] text-muted wrap-anywhere">{shortHex(p.drift.eip191Signature, 14, 8)}</code>
            </Row>
          </dl>

          <section aria-labelledby="proof-hsp" className="rounded-xl border border-line px-3">
            <h3 id="proof-hsp" className="flex flex-wrap items-center gap-2 py-2.5 text-[14px] font-semibold">
              {t.v2.proof.hsp}
              <StatusChip label={`${p.hsp.appName} · app_key ${p.hsp.appKey} · ${p.hsp.mode}`} tone="accent" icon="active" />
            </h3>
            <dl className="border-t border-line">
              <Row label={t.v2.proof.flowId}>
                <a href={p.hsp.flowUrl} target="_blank" rel="noreferrer" className={linkClass} data-proof-flow-id={p.hsp.flowId}>
                  <span className="wrap-anywhere">{p.hsp.flowId}</span>
                  <ArrowUpRight size={13} strokeWidth={1.75} className="shrink-0" aria-hidden="true" />
                </a>
              </Row>
              <Row label={t.v2.proof.attribution}>
                <span data-proof-attribution-verified={String(p.hsp.attributionVerified)} className="text-ink-2">
                  {t.v2.proof.attributionNote(p.hsp.priorFlowsAttributionVerified.verified, p.hsp.priorFlowsAttributionVerified.total)}
                </span>
              </Row>
              <Row label={t.v2.proof.sepoliaTx}>
                <a href={p.hsp.sepoliaTxUrl} target="_blank" rel="noreferrer" className={linkClass} data-proof-sepolia-tx={p.hsp.sepoliaTxHash}>
                  <span className="wrap-anywhere">{shortHex(p.hsp.sepoliaTxHash, 14, 8)}</span>
                  <ArrowUpRight size={13} strokeWidth={1.75} className="shrink-0" aria-hidden="true" />
                </a>
                <span className="tnum ml-1.5 text-muted">· {t.v2.proof.block} {p.hsp.sepoliaBlockNumber.toLocaleString('en-US')}</span>
              </Row>
              <Row label={t.v2.proof.settled}>
                <span className="tnum font-medium">{p.hsp.tokenTotalRaw.toLocaleString('en-US')} micro-USDC</span>
                <span className="tnum ml-1.5 text-muted">(${p.hsp.tokenTotalUsd})</span>
              </Row>
              <Row label={t.v2.proof.digest}>
                <code className="font-mono">{shortHex(p.hsp.eip712Digest, 14, 8)}</code>
              </Row>
            </dl>
          </section>

          <section aria-labelledby="proof-hsk" className="rounded-xl border border-line px-3">
            <h3 id="proof-hsk" className="py-2.5 text-[14px] font-semibold">{t.v2.proof.hskTxs}</h3>
            <ol className="border-t border-line">
              {p.txs.map((tx) => (
                <li key={tx.key} className="grid min-w-0 gap-1 border-b border-line py-2.5 last:border-b-0 sm:grid-cols-[14.5rem_minmax(0,1fr)] sm:gap-3">
                  <div className="min-w-0">
                    <div className="font-mono text-[13px] font-medium text-ink">{txLabel(tx.key)}</div>
                    <div className="tnum text-[12px] text-muted">
                      {t.v2.proof.block} {tx.block.toLocaleString('en-US')} · {tx.sender === 'owner' ? t.v2.proof.owner : t.v2.proof.agentSigner}
                    </div>
                  </div>
                  <div className="min-w-0">
                    <a href={tx.url} target="_blank" rel="noreferrer" className={linkClass}>
                      <span className="wrap-anywhere">{shortHex(tx.txHash, 14, 8)}</span>
                      <ArrowUpRight size={13} strokeWidth={1.75} className="shrink-0" aria-hidden="true" />
                    </a>
                    <div className="mt-0.5 font-mono text-[12px] text-muted wrap-anywhere">{tx.call}</div>
                  </div>
                </li>
              ))}
            </ol>
          </section>

          <section aria-labelledby="proof-mirror" className="rounded-xl border border-line px-3">
            <h3 id="proof-mirror" className="py-2.5 text-[14px] font-semibold">{t.v2.proof.mirror}</h3>
            <dl className="border-t border-line">
              <Row label={p.ccipMirror.name}>
                <a href={p.ccipMirror.url} target="_blank" rel="noreferrer" className={linkClass}>
                  <span className="wrap-anywhere">{shortHex(p.ccipMirror.address, 12, 6)}</span>
                  <ArrowUpRight size={13} strokeWidth={1.75} className="shrink-0" aria-hidden="true" />
                </a>
                <span className="ml-1.5 text-muted">· {p.ccipMirror.network}</span>
              </Row>
              <Row label={t.v2.proof.mirrorBody}>
                <a href={p.ccipMirror.configTxUrl} target="_blank" rel="noreferrer" className={linkClass} data-proof-mirror-config-tx={p.ccipMirror.configTxHash}>
                  <span className="wrap-anywhere">{shortHex(p.ccipMirror.configTxHash, 14, 8)}</span>
                  <ArrowUpRight size={13} strokeWidth={1.75} className="shrink-0" aria-hidden="true" />
                </a>
                <span className="tnum mt-0.5 block font-mono text-[12px] text-muted">selector {p.ccipMirror.hskMainnetSelector}</span>
              </Row>
            </dl>
          </section>

          <section aria-labelledby="proof-reverts">
            <h3 id="proof-reverts" className="mb-2 flex items-center gap-1.5 text-[14px] font-semibold">
              <ShieldAlert size={15} strokeWidth={1.75} className="text-down" aria-hidden="true" />
              {t.v2.proof.reverts} ({p.reverts.length})
            </h3>
            <ul className="grid gap-1.5">
              {p.reverts.map((r) => (
                <li key={r.id} data-proof-revert={r.id}>
                  <span className="inline-flex max-w-full flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded-[8px] bg-down/[0.07] px-2 py-1 font-mono text-[12.5px] text-ink ring-1 ring-inset ring-down/20">
                    <span className="wrap-anywhere">{r.name}{'args' in r && r.args ? `(${r.args})` : ''}</span>
                    <span className="text-muted">[{r.selector}]</span>
                    <span className="font-sans text-[12px] text-muted">· {r.context}</span>
                  </span>
                </li>
              ))}
            </ul>
          </section>

          <section aria-labelledby="proof-verify" className="rounded-xl bg-soft/70 px-3 py-3">
            <h3 id="proof-verify" className="mb-1.5 text-[13px] font-medium text-muted">{t.v2.proof.verify}</h3>
            <div className="flex min-w-0 items-center justify-between gap-2">
              <code className="min-w-0 font-mono text-[13.5px] wrap-anywhere text-ink">{p.verifyCommand}</code>
              <CopyButton text={p.verifyCommand} />
            </div>
          </section>
        </div>
      </div>
    </dialog>
  );
}

/** Sandbox console strip + "Inspect Live Verified Proof" trigger (rendered right below the Console topbar). */
export function SandboxProofStrip({
  open,
  onOpenChange,
  workspaceId,
  isSampleData,
  env = 'Sandbox',
  onToggleSample,
  busy = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId?: string;
  isSampleData?: boolean;
  env?: 'Live' | 'Sandbox';
  onToggleSample?: () => void;
  busy?: boolean;
}) {
  const { locale, t } = useI18n();
  const isKo = locale === 'ko';
  return (
    <>
      <div
        data-testid="sandbox-proof-strip"
        className={`mb-5 flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-[12px] border px-3.5 py-2.5 ${
          isSampleData
            ? 'border-warn/45 bg-warn/[0.08]'
            : 'border-line bg-card'
        }`}
      >
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[13px]">
          {isSampleData ? (
            <span
              data-testid="sample-data-pill"
              className="inline-flex items-center gap-1.5 font-semibold text-ink"
            >
              <Database size={14} strokeWidth={1.8} className="shrink-0 text-warn" aria-hidden="true" />
              {isKo ? '샘플 데모 데이터 보기 중' : 'Viewing sample demo data'}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 font-medium text-ink">
              <FlaskConical size={14} strokeWidth={1.75} className="shrink-0 text-accent" aria-hidden="true" />
              {env === 'Live'
                ? isKo ? '실거래 모드' : 'Live Mode'
                : t.v2.sandbox.label}
            </span>
          )}
          <span className="text-muted" aria-hidden="true">·</span>
          <span className="inline-flex items-center gap-1 text-ink-2">
            <Layers size={13} strokeWidth={1.75} className="shrink-0 text-money" aria-hidden="true" />
            {isSampleData
              ? isKo
                ? '내 실제 기록과 분리되어 표시됩니다'
                : 'Isolated from your real records'
              : t.v2.sandbox.ready}
          </span>
          {workspaceId && !isSampleData && (
            <span className="hidden min-w-0 items-center gap-1 text-muted sm:inline-flex">
              <span aria-hidden="true">·</span>
              <code className="min-w-0 truncate font-mono text-[12px] text-ink-2" data-workspace-id={workspaceId}>{workspaceId}</code>
            </span>
          )}
        </div>
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
          {env === 'Sandbox' && onToggleSample && (
            <button
              type="button"
              disabled={busy}
              data-testid="toggle-sample-mode"
              onClick={onToggleSample}
              className={`inline-flex h-8 max-w-full items-center gap-1.5 rounded-[8px] border px-2.5 text-[12.5px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50 ${
                isSampleData
                  ? 'border-ink bg-ink text-card hover:opacity-90'
                  : 'border-line-strong bg-soft/60 text-ink-2 hover:bg-soft hover:text-ink'
              }`}
            >
              <Database size={13} strokeWidth={1.75} className="shrink-0" aria-hidden="true" />
              <span className="truncate">
                {isSampleData
                  ? isKo ? '내 워크스페이스로 돌아가기' : 'Back to my workspace'
                  : isKo ? '샘플 데모 보기' : 'Preview sample demo'}
              </span>
            </button>
          )}
          <button
            type="button"
            aria-haspopup="dialog"
            onClick={() => onOpenChange(true)}
            className="inline-flex h-8 max-w-full items-center gap-1.5 rounded-[8px] border border-line-strong bg-card px-2.5 text-[12.5px] font-medium text-ink hover:bg-soft focus-visible:outline-2 focus-visible:outline-accent"
          >
            <BadgeCheck size={14} strokeWidth={1.75} className="shrink-0 text-money" aria-hidden="true" />
            <span className="truncate">{isKo ? '실검증 온체인 증빙' : t.v2.sandbox.inspect}</span>
          </button>
        </div>
      </div>
      {open && <ProofDialog onClose={() => onOpenChange(false)} />}
    </>
  );
}
