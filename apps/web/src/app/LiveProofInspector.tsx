import { useEffect, useRef, type ReactNode } from 'react';
import { ArrowUpRight, BadgeCheck, FlaskConical, Layers, ShieldAlert, X } from 'lucide-react';
import { LIVE_PROOF, shortHex } from '../data/liveProof';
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
            <Row label={t.v2.proof.scope}>
              <code className="font-mono">{p.scope.merchant}</code>
              <span className="ml-1.5 text-muted">scopeHash {p.scope.scopeHashShort}</span>
            </Row>
            <Row label={t.v2.proof.cap}>
              <span className="tnum">${p.cap.usd.toFixed(2)} USDC</span>
              <span className="tnum ml-1.5 text-muted">({p.cap.microUsdc.toLocaleString('en-US')} micro-USDC)</span>
            </Row>
            <Row label={t.v2.proof.drift}>
              <span className="tnum font-medium">${p.drift.quotedUsd.toFixed(2)} {'->'} ${p.drift.liveUsd.toFixed(2)}</span>
              <span className="tnum ml-1.5 text-muted">(+{p.drift.pct}% / +{p.drift.bps.toLocaleString('en-US')} bps) · {t.v2.proof.driftHeld}</span>
            </Row>
          </dl>

          <section aria-labelledby="proof-hsp" className="rounded-xl border border-line px-3">
            <h3 id="proof-hsp" className="flex flex-wrap items-center gap-2 py-2.5 text-[14px] font-semibold">
              {t.v2.proof.hsp}
              <StatusChip label={`${p.hsp.appName} · attribution_verified: true`} tone="money" icon="settled" />
            </h3>
            <dl className="border-t border-line">
              <Row label={t.v2.proof.flowId}>
                <a href={p.hsp.flowUrl} target="_blank" rel="noreferrer" className={linkClass} data-proof-flow-id={p.hsp.flowId}>
                  <span className="wrap-anywhere">{p.hsp.flowId}</span>
                  <ArrowUpRight size={13} strokeWidth={1.75} className="shrink-0" aria-hidden="true" />
                </a>
              </Row>
              <Row label={t.v2.proof.sepoliaTx}>
                <a href={p.hsp.sepoliaTxUrl} target="_blank" rel="noreferrer" className={linkClass}>
                  <span className="wrap-anywhere">{shortHex(p.hsp.sepoliaTxHash, 14, 8)}</span>
                  <ArrowUpRight size={13} strokeWidth={1.75} className="shrink-0" aria-hidden="true" />
                </a>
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
                    <div className="tnum text-[12px] text-muted">{t.v2.proof.block} {tx.block.toLocaleString('en-US')}</div>
                  </div>
                  <div className="min-w-0">
                    <a href={tx.url} target="_blank" rel="noreferrer" className={linkClass}>
                      <span className="wrap-anywhere">{shortHex(tx.txHash, 14, 8)}</span>
                      <ArrowUpRight size={13} strokeWidth={1.75} className="shrink-0" aria-hidden="true" />
                    </a>
                    {tx.key === 'consume' && <div className="mt-0.5 font-mono text-[12px] text-muted wrap-anywhere">{tx.call}</div>}
                  </div>
                </li>
              ))}
            </ol>
          </section>

          <section aria-labelledby="proof-reverts">
            <h3 id="proof-reverts" className="mb-2 flex items-center gap-1.5 text-[14px] font-semibold">
              <ShieldAlert size={15} strokeWidth={1.75} className="text-down" aria-hidden="true" />
              {t.v2.proof.reverts}
            </h3>
            <ul className="flex flex-wrap gap-1.5">
              {p.reverts.map((r) => (
                <li key={r.name}>
                  <span className="inline-flex max-w-full items-center gap-1.5 rounded-[8px] bg-down/[0.07] px-2 py-1 font-mono text-[12.5px] text-ink ring-1 ring-inset ring-down/20">
                    <span className="wrap-anywhere">{r.name}{'args' in r && r.args ? `(${r.args})` : ''}</span>
                    <span className="text-muted">[{r.selector}]</span>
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
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId?: string;
}) {
  const { t } = useI18n();
  return (
    <>
      <div
        data-testid="sandbox-proof-strip"
        className="mb-4 flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-[12px] border border-line bg-card px-3 py-2 sm:px-3.5"
      >
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[13px]">
          <span className="inline-flex items-center gap-1.5 font-medium text-ink">
            <FlaskConical size={14} strokeWidth={1.75} className="shrink-0 text-accent" aria-hidden="true" />
            {t.v2.sandbox.label}
          </span>
          <span className="text-muted" aria-hidden="true">·</span>
          <span className="inline-flex items-center gap-1 text-ink-2">
            <Layers size={13} strokeWidth={1.75} className="shrink-0 text-money" aria-hidden="true" />
            {t.v2.sandbox.ready}
          </span>
          {workspaceId && (
            <span className="inline-flex min-w-0 items-center gap-1 text-muted">
              <span aria-hidden="true">·</span>
              {t.v2.sandbox.workspace}
              <code className="min-w-0 truncate font-mono text-[12px] text-ink-2" data-workspace-id={workspaceId}>{workspaceId}</code>
            </span>
          )}
        </div>
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={() => onOpenChange(true)}
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[8px] border border-line-strong bg-card px-2.5 text-[13px] font-medium text-ink hover:bg-soft focus-visible:outline-2 focus-visible:outline-accent"
        >
          <BadgeCheck size={14} strokeWidth={1.75} className="text-money" aria-hidden="true" />
          {t.v2.sandbox.inspect}
        </button>
      </div>
      {open && <ProofDialog onClose={() => onOpenChange(false)} />}
    </>
  );
}
