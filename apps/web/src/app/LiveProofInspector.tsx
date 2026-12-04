import { useEffect, useRef, type ReactNode } from 'react';
import { ArrowUpRight, X } from 'lucide-react';
import { hskAddressUrl, LIVE_PROOF, shortHex } from '../data/liveProof';
import { useI18n } from '../i18n';
import { StatusChip } from '../ui';
import { CopyButton } from './passKit';

const linkClass =
  'inline-flex min-w-0 items-center gap-1 font-mono text-[13px] text-accent underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-accent';

const KO_REVERT_CONTEXT: Record<string, string> = {
  merchantNotInScope: 'scopeHash에 없는 수취인(0x…dEaD) 결제 차단',
  orderAlreadyConsumed: '동일 hspOrderHash 재사용(리플레이) 차단',
  exceedsMapaeCap: '누적 한도 초과 두 번째 consume() 차단',
  unauthorizedThirdPartyConsume: '제3자(0x…bEEF) 무단 consume() 차단',
  unauthorizedAgentRevoke: 'agentSigner의 무단 revoke() 차단',
  postRevokeParentChainInactive: '패스 철회 후 consume() 호출 차단',
};

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid min-w-0 gap-1 border-b border-line py-2.5 last:border-b-0 sm:grid-cols-[11rem_minmax(0,1fr)] sm:gap-3">
      <dt className="text-[13px] text-muted">{label}</dt>
      <dd className="min-w-0 text-[13px] wrap-anywhere text-ink">{children}</dd>
    </div>
  );
}

/** Clean scrollable DC-0 v2 on-chain proof body (embeddable inline or inside ProofDialog). */
export function LiveProofContent() {
  const { locale, t } = useI18n();
  const isKo = locale === 'ko';
  const p = LIVE_PROOF;
  const txLabel = (key: (typeof p.txs)[number]['key']) => `MapaeRegistry.${key}()`;
  const architectureNote = isKo
    ? 'HSK 메인넷(177)과 이더리움 Sepolia(11155111)는 분리된 EVM 네트워크입니다. HSK 177의 MapaeRegistry.consume()은 Sepolia USDC 실제 정산에 바인딩된 불변 사후 회계와 한도·재사용·머천트 범위 검증을 온체인에 기록합니다.'
    : p.architectureNote;
  const chainLabel = isKo ? 'HSK 메인넷' : p.chainName;
  const mirrorNetworkLabel = isKo ? '이더리움 Sepolia (11155111)' : p.ccipMirror.network;

  return (
    <div data-testid="live-proof-content" className="min-w-0 space-y-4">
      <section aria-labelledby="proof-architecture" data-testid="proof-architecture-note" className="rounded-xl border border-accent/25 bg-accent/[0.05] px-3.5 py-3">
        <h3 id="proof-architecture" className="text-[13px] font-semibold text-ink">
          {t.v2.proof.architecture}
        </h3>
        <p className="mt-1 text-[13px] leading-relaxed text-ink-2">{architectureNote}</p>
      </section>

      <dl className="rounded-xl border border-line px-3.5">
        <Row label={t.v2.proof.registry}>
          <a href={p.registry.url} target="_blank" rel="noreferrer" className={linkClass}>
            <span className="wrap-anywhere">{p.registry.name} · {shortHex(p.registry.address, 12, 6)}</span>
            <ArrowUpRight size={13} strokeWidth={1.75} className="shrink-0" aria-hidden="true" />
          </a>
          <span className="ml-1.5 text-muted">· {chainLabel} ({p.chainId})</span>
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
          {p.distinctOwnerAndAgent && (
            <span className="ml-1.5 inline-block align-middle">
              <StatusChip label={t.v2.proof.distinct} tone="money" />
            </span>
          )}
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

      <section aria-labelledby="proof-hsp" className="rounded-xl border border-line px-3.5">
        <h3 id="proof-hsp" className="flex flex-wrap items-center gap-2 py-2.5 text-[14px] font-semibold">
          <span>{t.v2.proof.hsp}</span>
          <StatusChip label={`${p.hsp.appName} · app_key ${p.hsp.appKey} · ${p.hsp.mode}`} tone="accent" />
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

      <section aria-labelledby="proof-hsk" className="rounded-xl border border-line px-3.5">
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

      <section aria-labelledby="proof-mirror" className="rounded-xl border border-line px-3.5">
        <h3 id="proof-mirror" className="py-2.5 text-[14px] font-semibold">{t.v2.proof.mirror}</h3>
        <dl className="border-t border-line">
          <Row label={p.ccipMirror.name}>
            <a href={p.ccipMirror.url} target="_blank" rel="noreferrer" className={linkClass}>
              <span className="wrap-anywhere">{shortHex(p.ccipMirror.address, 12, 6)}</span>
              <ArrowUpRight size={13} strokeWidth={1.75} className="shrink-0" aria-hidden="true" />
            </a>
            <span className="ml-1.5 text-muted">· {mirrorNetworkLabel}</span>
          </Row>
          <Row label={t.v2.proof.mirrorBody}>
            <a href={p.ccipMirror.configTxUrl} target="_blank" rel="noreferrer" className={linkClass} data-proof-mirror-config-tx={p.ccipMirror.configTxHash}>
              <span className="wrap-anywhere">{shortHex(p.ccipMirror.configTxHash, 14, 8)}</span>
              <ArrowUpRight size={13} strokeWidth={1.75} className="shrink-0" aria-hidden="true" />
            </a>
            <span className="tnum mt-0.5 block font-mono text-[12px] text-muted">
              {isKo ? '셀렉터' : 'selector'} {p.ccipMirror.hskMainnetSelector}
            </span>
          </Row>
        </dl>
      </section>

      <section aria-labelledby="proof-reverts">
        <h3 id="proof-reverts" className="mb-2 text-[14px] font-semibold">
          {t.v2.proof.reverts} ({p.reverts.length})
        </h3>
        <ul className="grid gap-1.5">
          {p.reverts.map((r) => (
            <li key={r.id} data-proof-revert={r.id}>
              <span className="inline-flex max-w-full flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded-[8px] bg-down/[0.07] px-2 py-1 font-mono text-[12.5px] text-ink ring-1 ring-inset ring-down/20">
                <span className="wrap-anywhere">{r.name}{'args' in r && r.args ? `(${r.args})` : ''}</span>
                <span className="text-muted">[{r.selector}]</span>
                <span className="font-sans text-[12px] text-muted">· {isKo ? (KO_REVERT_CONTEXT[r.id] ?? r.context) : r.context}</span>
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="proof-verify" className="rounded-xl bg-soft/70 px-3.5 py-3">
        <h3 id="proof-verify" className="mb-1.5 text-[13px] font-medium text-muted">{t.v2.proof.verify}</h3>
        <div className="flex min-w-0 items-center justify-between gap-2">
          <code className="min-w-0 font-mono text-[13.5px] wrap-anywhere text-ink">{p.verifyCommand}</code>
          <CopyButton text={p.verifyCommand} />
        </div>
      </section>
    </div>
  );
}

export function ProofDialog({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const panel = dialog.current;
    if (!panel) return;
    if (!panel.open) panel.showModal();
    return () => {
      if (panel.open) panel.close();
    };
  }, []);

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
            <h2 id="live-proof-title" className="text-[17px] font-semibold">
              {t.v2.proof.title}
            </h2>
            <p className="mt-1 text-[13.5px] leading-relaxed text-muted">{t.v2.proof.subtitle}</p>
          </div>
          <button
            type="button"
            autoFocus
            onClick={onClose}
            aria-label={t.v2.proof.close}
            title={t.v2.proof.close}
            className="grid size-9 shrink-0 place-items-center rounded-lg text-muted hover:bg-soft focus-visible:outline-2 focus-visible:outline-accent"
          >
            <X size={18} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5">
          <LiveProofContent />
        </div>
      </div>
    </dialog>
  );
}
