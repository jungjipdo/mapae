import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Check, Copy, Loader2, Plus, X } from 'lucide-react';
import openApi from '../../../../plugin/openapi.json';
import { mapaeClient } from '../data/client';
import { shortHex } from '../data/liveProof';
import type { AssistantConnection, WorkspaceSnapshot } from '../domain/types';
import { useI18n } from '../i18n';
import { generateQrDataUrl } from '../lib/qr';
import { discoverWallets, signWorkspaceSiweOnce } from '../lib/wallet';
import { StatusChip } from '../ui';
import type { SnapshotMutation } from './AppShell';
import { AssistantCardVisual } from './AssistantCardVisuals';
import { btnSecondary, CopyButton } from './passKit';

interface ConnectionsPageProps {
  snapshot: WorkspaceSnapshot;
  mutate: SnapshotMutation;
  busy: boolean;
  onViewMandate: (id: string) => void;
}

const drawerTabKeys = ['snippet', 'skill', 'tools', 'openapi'] as const;
const overlayTabKeys = ['assistants', 'sync', 'capabilities'] as const;

const buttonClass =
  'inline-flex h-10 items-center justify-center gap-1.5 rounded-[10px] border border-line-strong bg-card px-3 text-[14px] font-medium whitespace-nowrap text-ink hover:bg-soft focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50';
const runClass =
  'inline-flex h-10 items-center justify-center gap-1.5 rounded-[10px] bg-ink px-3.5 text-[14px] font-medium whitespace-nowrap text-card hover:opacity-90 focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50';

const skillRules = [
  '# Mapae Payment Skill',
  '- Set a mission cap before paid calls (mapae_request)',
  '- Share approvalUrl with the user, then mapae_poll_approval',
  '- Use the scoped proxy token',
  '- Quote before payment',
  '- Pause for price drift approval',
  '- Stop on cap or revocation blocks',
  '- Close the mandate after the mission',
].join('\n');

function liveOrigin(): string {
  if (typeof window === 'undefined') return 'https://mapae.web-three.net';
  return window.location.origin.replace(/\/+$/, '');
}

function buildMcpUrl(workspaceId?: string): string {
  const origin = liveOrigin();
  if (workspaceId && workspaceId !== 'default') {
    return `${origin}/mcp?ws=${encodeURIComponent(workspaceId)}`;
  }
  return `${origin}/mcp`;
}

function buildOpenApiUrl(): string {
  return `${liveOrigin()}/plugin/openapi.json`;
}

function buildOpenApiText(): string {
  return JSON.stringify(
    {
      ...openApi,
      servers: [{ url: liveOrigin() }],
    },
    null,
    2,
  );
}

function configText(
  connection: AssistantConnection,
  workspaceId?: string,
  endpointMode: 'remote' | 'oauth' = 'remote',
): string {
  const origin = liveOrigin();
  const escapedOrigin = origin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  let snippet = connection.configSnippet
    .trim()
    .replaceAll('https://mapae.web-three.net', origin)
    .replaceAll('https://mapae.pages.dev', origin);
  if (endpointMode === 'oauth') {
    snippet = snippet.replace(
      new RegExp(`${escapedOrigin}/mcp(?:\\?ws=[^"\\s'\\\\]+)?(?!/oauth)`, 'g'),
      `${origin}/mcp/oauth`,
    );
  } else if (workspaceId && workspaceId !== 'default' && !snippet.includes('?ws=')) {
    snippet = snippet.replace(
      new RegExp(`${escapedOrigin}/mcp(?!/oauth)`, 'g'),
      buildMcpUrl(workspaceId),
    );
  }
  if (!snippet.startsWith('"mcpServers"')) return snippet;
  return '{\n' + snippet.split('\n').map((line) => '  ' + line).join('\n') + '\n}';
}

function PlainCapabilitiesGrid() {
  const { t } = useI18n();
  return (
    <ul className="grid gap-2.5 sm:grid-cols-2" data-testid="mcp-tool-list">
      {t.connections.plainTools.map((tool) => (
        <li key={tool.id} className="min-w-0 rounded-[12px] border border-line bg-soft/45 p-3">
          <div className="break-keep text-[13.5px] font-semibold text-ink">{tool.title}</div>
          <p className="mt-1 break-keep text-[12.5px] leading-relaxed text-ink-2">{tool.description}</p>
        </li>
      ))}
    </ul>
  );
}

function ConfigurationDrawer({
  connection,
  workspaceId,
  close,
  run,
  busy,
}: {
  connection: AssistantConnection;
  workspaceId?: string;
  close: () => void;
  run: () => void;
  busy: boolean;
}) {
  const { t } = useI18n();
  const [active, setActive] = useState<(typeof drawerTabKeys)[number]>('snippet');
  const [copyResult, setCopyResult] = useState<'copied' | 'failed' | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const tabButtons = useRef<Array<HTMLButtonElement | null>>([]);

  const plainToolsCopyText = t.connections.plainTools
    .map((tool) => `${tool.title}: ${tool.description}`)
    .join('\n');

  const content = {
    snippet: configText(connection, workspaceId),
    skill: skillRules,
    tools: plainToolsCopyText,
    openapi: buildOpenApiText(),
  }[active];

  useEffect(() => {
    const panel = dialog.current;
    if (!panel) return;
    if (!panel.open) panel.showModal();
    return () => {
      if (panel.open) panel.close();
    };
  }, []);

  useEffect(() => {
    if (!copyResult) return;
    const timeout = window.setTimeout(() => setCopyResult(null), 1800);
    return () => window.clearTimeout(timeout);
  }, [copyResult]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(content);
      setCopyResult('copied');
    } catch {
      setCopyResult('failed');
    }
  }

  function select(index: number) {
    setActive(drawerTabKeys[index]);
    setCopyResult(null);
  }

  const copyMessage =
    copyResult === 'copied'
      ? t.actions.copied
      : copyResult === 'failed'
        ? t.connections.copyFailed
        : null;
  const openApiUrl = buildOpenApiUrl();

  return (
    <dialog
      ref={dialog}
      aria-labelledby="connection-drawer-title"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
      className="fixed inset-y-0 right-0 left-auto m-0 h-dvh max-h-dvh w-full max-w-[34rem] overflow-hidden border-l border-line bg-card text-ink shadow-pop backdrop:bg-tip/40 motion-safe:transition-transform motion-safe:duration-200 starting:translate-x-full"
    >
      <div className="flex h-full min-w-0 flex-col">
        <header className="flex items-start justify-between gap-3 border-b border-line px-4 py-4 sm:px-6">
          <div className="min-w-0">
            <h2 id="connection-drawer-title" className="break-keep text-lg font-semibold text-ink">
              {connection.name}
            </h2>
            <p className="mt-0.5 text-[13px] text-muted">{connection.vendor}</p>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <StatusChip label={connection.surface} tone="neutral" />
              <StatusChip
                label={
                  connection.status === 'Connected'
                    ? t.connections.statusConnected
                    : t.connections.statusReady
                }
                tone={connection.status === 'Connected' ? 'money' : 'neutral'}
              />
            </div>
          </div>
          <button
            type="button"
            autoFocus
            onClick={close}
            aria-label={t.mandates.close}
            title={t.mandates.close}
            className="grid size-10 shrink-0 place-items-center rounded-lg text-muted hover:bg-soft focus-visible:outline-2 focus-visible:outline-accent"
          >
            <X size={18} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </header>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6">
          <div
            role="tablist"
            aria-label={t.connections.configure}
            className="grid grid-cols-2 gap-0.5 rounded-xl bg-soft p-0.5 min-[32rem]:grid-cols-4"
          >
            {drawerTabKeys.map((key, index) => (
              <button
                key={key}
                ref={(button) => {
                  tabButtons.current[index] = button;
                }}
                id={`config-tab-${index}`}
                type="button"
                role="tab"
                aria-selected={active === key}
                aria-controls="config-tab-panel"
                tabIndex={active === key ? 0 : -1}
                onClick={() => select(index)}
                onKeyDown={(event) => {
                  const next =
                    event.key === 'ArrowRight'
                      ? (index + 1) % drawerTabKeys.length
                      : event.key === 'ArrowLeft'
                        ? (index + drawerTabKeys.length - 1) % drawerTabKeys.length
                        : event.key === 'Home'
                          ? 0
                          : event.key === 'End'
                            ? drawerTabKeys.length - 1
                            : -1;
                  if (next === -1) return;
                  event.preventDefault();
                  select(next);
                  tabButtons.current[next]?.focus();
                }}
                className={`min-h-9 min-w-0 rounded-lg px-1.5 text-sm font-medium focus-visible:outline-2 focus-visible:outline-accent ${
                  active === key ? 'bg-card text-ink shadow-card' : 'text-muted hover:text-ink'
                }`}
              >
                {t.connections.tabs[key]}
              </button>
            ))}
          </div>

          <section
            id="config-tab-panel"
            role="tabpanel"
            aria-labelledby={`config-tab-${drawerTabKeys.indexOf(active)}`}
            className="min-w-0 overflow-hidden rounded-xl border border-line bg-soft/55"
          >
            <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-2">
              <span role="status" className="text-sm text-muted">
                {copyMessage}
              </span>
              <button type="button" onClick={() => void copy()} className={buttonClass}>
                {copyResult === 'copied' ? (
                  <Check size={15} strokeWidth={1.5} aria-hidden="true" />
                ) : (
                  <Copy size={15} strokeWidth={1.5} aria-hidden="true" />
                )}
                {t.actions.copy}
              </button>
            </div>

            {active === 'tools' ? (
              <div className="p-3">
                <PlainCapabilitiesGrid />
              </div>
            ) : (
              <div>
                {active === 'openapi' && (
                  <div className="flex items-center justify-between gap-2 border-b border-line bg-card/60 px-3 py-2">
                    <a
                      href={openApiUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex min-w-0 items-center gap-1 font-mono text-[12.5px] font-medium text-accent hover:underline"
                    >
                      <span className="truncate">{openApiUrl}</span>
                      <ArrowUpRight size={13} strokeWidth={1.75} className="shrink-0" aria-hidden="true" />
                    </a>
                    <CopyButton text={openApiUrl} compact />
                  </div>
                )}
                <pre className="max-w-full px-3 py-3 font-mono text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap text-ink-2">
                  {content}
                </pre>
              </div>
            )}
          </section>
        </div>

        <footer className="flex justify-end border-t border-line px-4 py-3 sm:px-6">
          <button
            type="button"
            data-testid="simulate-request"
            disabled={busy}
            onClick={run}
            className={runClass}
          >
            {t.actions.runTest}
            <ArrowUpRight size={15} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </footer>
      </div>
    </dialog>
  );
}

type PairState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'ready'; code: string; shortCode: string | null; pairUrl: string; expiresAt: string; qr: string | null }
  | { kind: 'error' };

function CrossDeviceSyncPanel({ mutate }: { mutate: SnapshotMutation }) {
  const { locale, t } = useI18n();
  const isKo = locale === 'ko';
  const [pair, setPair] = useState<PairState>({ kind: 'idle' });
  const [siwe, setSiwe] = useState<{ kind: 'idle' | 'signing' | 'done' | 'error'; message?: string }>({
    kind: 'idle',
  });

  async function generatePair() {
    if (pair.kind === 'loading') return;
    setPair({ kind: 'loading' });
    const res = await mapaeClient.createPairingCode();
    if (!res.ok) {
      setPair({ kind: 'error' });
      return;
    }
    const qr = await generateQrDataUrl(res.data.pairUrl).catch(() => null);
    setPair({
      kind: 'ready',
      code: res.data.code,
      shortCode: res.data.shortCode ?? null,
      pairUrl: res.data.pairUrl,
      expiresAt: res.data.expiresAt,
      qr,
    });
  }

  async function siweSync() {
    if (siwe.kind === 'signing') return;
    setSiwe({ kind: 'signing' });
    const wallets = await discoverWallets();
    const wallet = wallets[0];
    if (!wallet) {
      setSiwe({ kind: 'error', message: t.v2.common.noWallet });
      return;
    }
    const nonce = await mapaeClient.requestSiweNonce();
    if (!nonce.ok) {
      setSiwe({ kind: 'error', message: t.v2.sync.siweFailed });
      return;
    }
    let signed: { address: string; message: string; signature: string };
    try {
      // 1-time wallet action: provider reference is dropped right after the single personal_sign
      signed = await signWorkspaceSiweOnce({
        wallet,
        nonce: nonce.data.nonce,
        domain: nonce.data.domain,
        uri: nonce.data.uri,
        chainId: nonce.data.chainId,
        messageTemplate: nonce.data.messageTemplate,
      });
    } catch {
      setSiwe({ kind: 'error', message: t.v2.sync.siweFailed });
      return;
    }
    const verified = await mapaeClient.verifySiwe({ ...signed, nonce: nonce.data.nonce });
    if (!verified.ok) {
      setSiwe({ kind: 'error', message: t.v2.sync.siweFailed });
      return;
    }
    const synced = verified.data.workspace;
    if (synced) await mutate(async () => synced);
    setSiwe({ kind: 'done', message: t.v2.sync.siweDone(shortHex(verified.data.address, 6, 4)) });
  }

  return (
    <section
      aria-labelledby="cross-device-sync"
      data-testid="cross-device-sync"
      className="min-w-0 space-y-4 rounded-[14px] border border-line bg-soft/35 p-4"
    >
      <div>
        <h3 id="cross-device-sync" className="text-[15.5px] font-semibold text-ink">
          {t.v2.sync.title}
        </h3>
        <p className="mt-1 break-keep text-[13px] leading-relaxed text-muted">{t.v2.sync.subtitle}</p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void generatePair()}
          disabled={pair.kind === 'loading'}
          className={runClass}
        >
          {pair.kind === 'loading' && (
            <Loader2 size={15} strokeWidth={1.75} className="motion-safe:animate-spin" aria-hidden="true" />
          )}
          {t.v2.sync.pairCta}
        </button>
        <button
          type="button"
          onClick={() => void siweSync()}
          disabled={siwe.kind === 'signing'}
          className={btnSecondary}
        >
          {siwe.kind === 'signing' && (
            <Loader2 size={15} strokeWidth={1.75} className="motion-safe:animate-spin" aria-hidden="true" />
          )}
          {siwe.kind === 'signing' ? t.v2.sync.siweSigning : t.v2.sync.siweCta}
        </button>
      </div>

      <p className="break-keep text-[12.5px] leading-relaxed text-muted">{t.v2.sync.siweHint}</p>

      {siwe.message && (
        <p role="status" className={`text-[13px] ${siwe.kind === 'done' ? 'text-money' : 'text-ink-2'}`}>
          {siwe.message}
        </p>
      )}
      {pair.kind === 'error' && (
        <p role="status" className="text-[13px] text-down">
          {t.v2.sync.pairFailed}
        </p>
      )}
      {pair.kind === 'ready' && (
        <div
          className="flex min-w-0 flex-wrap items-start gap-3 rounded-[12px] border border-line bg-card p-3"
          data-testid="pair-qr-panel"
        >
          {pair.qr && (
            <img
              src={pair.qr}
              alt={t.v2.sync.qrAlt}
              width={124}
              height={124}
              className="size-[124px] shrink-0 rounded-[8px] border border-line bg-white p-1"
            />
          )}
          <div className="min-w-0 flex-1 space-y-2">
            {pair.shortCode && (
              <div className="flex items-center justify-between gap-2 rounded-[8px] border border-accent/30 bg-accent/[0.06] px-2.5 py-1.5">
                <div className="min-w-0">
                  <div className="text-[11px] text-muted">
                    {isKo ? 'PWA 앱용 6자리 코드' : '6-digit code (PWA)'}
                  </div>
                  <code className="tnum font-mono text-[18px] font-semibold tracking-[0.14em] text-ink">
                    {pair.shortCode.slice(0, 3)} {pair.shortCode.slice(3)}
                  </code>
                </div>
                <CopyButton text={pair.shortCode} compact />
              </div>
            )}
            <div className="flex min-w-0 items-center gap-1 rounded-[8px] border border-line bg-soft/50 py-1 pl-2 pr-1">
              <code className="min-w-0 flex-1 font-mono text-[12px] wrap-anywhere text-ink" data-pair-url={pair.pairUrl}>
                {pair.pairUrl}
              </code>
              <CopyButton text={pair.pairUrl} compact />
            </div>
            <StatusChip label={t.v2.sync.pairExpiry} tone="warn" />
            <p className="break-keep text-[12.5px] leading-relaxed text-muted">{t.v2.sync.pairHint}</p>
          </div>
        </div>
      )}
    </section>
  );
}

function ConnectAssistantDialog({
  open,
  onClose,
  connections,
  workspaceId,
  hasWallets,
  busy,
  mutate,
  onRunTest,
  onOpenConfigure,
}: {
  open: boolean;
  onClose: () => void;
  connections: AssistantConnection[];
  workspaceId?: string;
  hasWallets: boolean;
  busy: boolean;
  mutate: SnapshotMutation;
  onRunTest: (connection: AssistantConnection) => void;
  onOpenConfigure: (connectionId: string) => void;
}) {
  const { locale, t } = useI18n();
  const isKo = locale === 'ko';
  const dialogRef = useRef<HTMLDialogElement>(null);
  const tabButtons = useRef<Array<HTMLButtonElement | null>>([]);
  const [activeTab, setActiveTab] = useState<(typeof overlayTabKeys)[number]>('assistants');
  const [selectedId, setSelectedId] = useState<string>(() => connections[0]?.id ?? 'conn-claude-duet');
  const [endpointMode, setEndpointMode] = useState<'remote' | 'oauth'>('remote');

  useEffect(() => {
    const panel = dialogRef.current;
    if (!panel) return;
    if (open && !panel.open) panel.showModal();
    else if (!open && panel.open) panel.close();
  }, [open]);

  const selectedAssistant =
    connections.find((c) => c.id === selectedId) ?? connections[0] ?? null;

  const isOauth = endpointMode === 'oauth';
  const activeUrl = isOauth ? `${liveOrigin()}/mcp/oauth` : buildMcpUrl(workspaceId);
  const snippetText = selectedAssistant ? configText(selectedAssistant, workspaceId, endpointMode) : '';

  return (
    <dialog
      ref={dialogRef}
      data-testid="connect-assistant-dialog"
      aria-labelledby="connect-assistant-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      className="m-auto max-h-[calc(100dvh-1.5rem)] w-[calc(100%-1.5rem)] max-w-2xl overflow-hidden rounded-[18px] border border-line bg-card p-0 text-ink shadow-pop backdrop:bg-tip/45"
    >
      <div className="flex max-h-[calc(100dvh-1.5rem)] min-w-0 flex-col">
        <header className="flex items-center justify-between gap-3 border-b border-line px-4 py-3.5 sm:px-6 sm:py-4">
          <h2 id="connect-assistant-title" className="break-keep text-[17px] font-semibold tracking-[-0.015em] text-ink sm:text-[18px]">
            {t.connections.overlayTitle}
          </h2>
          <button
            type="button"
            autoFocus
            onClick={onClose}
            aria-label={t.mandates.close}
            title={t.mandates.close}
            className="grid size-9 shrink-0 place-items-center rounded-[10px] text-muted hover:bg-soft hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
          >
            <X size={18} strokeWidth={1.6} aria-hidden="true" />
          </button>
        </header>

        <div className="border-b border-line px-4 py-2.5 sm:px-6">
          <div
            role="tablist"
            aria-label={t.connections.overlayTitle}
            className="grid grid-cols-3 gap-1 rounded-[11px] bg-soft p-0.5"
          >
            {overlayTabKeys.map((key, index) => {
              const active = activeTab === key;
              return (
                <button
                  key={key}
                  ref={(el) => {
                    tabButtons.current[index] = el;
                  }}
                  id={`connect-overlay-tab-${key}`}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-controls={`connect-overlay-panel-${key}`}
                  tabIndex={active ? 0 : -1}
                  onClick={() => setActiveTab(key)}
                  onKeyDown={(event) => {
                    const next =
                      event.key === 'ArrowRight'
                        ? (index + 1) % overlayTabKeys.length
                        : event.key === 'ArrowLeft'
                          ? (index + overlayTabKeys.length - 1) % overlayTabKeys.length
                          : event.key === 'Home'
                            ? 0
                            : event.key === 'End'
                              ? overlayTabKeys.length - 1
                              : -1;
                    if (next === -1) return;
                    event.preventDefault();
                    setActiveTab(overlayTabKeys[next]);
                    tabButtons.current[next]?.focus();
                  }}
                  className={`min-h-9 min-w-0 truncate rounded-[9px] px-2 text-[13px] font-medium focus-visible:outline-2 focus-visible:outline-accent ${
                    active ? 'bg-card text-ink shadow-card' : 'text-muted hover:text-ink'
                  }`}
                >
                  {t.connections.overlayTabs[key]}
                </button>
              );
            })}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6">
          {activeTab === 'assistants' && (
            <div
              id="connect-overlay-panel-assistants"
              role="tabpanel"
              aria-labelledby="connect-overlay-tab-assistants"
              className="space-y-4"
            >
              {/* Compact 2-column chip/tile selector */}
              <div className="grid grid-cols-2 gap-2">
                {connections.map((c) => {
                  const isSelected = selectedAssistant?.id === c.id;
                  const isConnected = c.status === 'Connected';
                  return (
                    <button
                      key={c.id}
                      type="button"
                      aria-pressed={isSelected}
                      data-testid={`assistant-picker-${c.id}`}
                      onClick={() => setSelectedId(c.id)}
                      className={`flex min-w-0 flex-col items-start justify-between gap-1.5 rounded-[12px] border px-3 py-2.5 text-left focus-visible:outline-2 focus-visible:outline-accent ${
                        isSelected
                          ? 'border-accent bg-accent/[0.05] ring-1 ring-accent/25'
                          : 'border-line bg-card hover:bg-soft/65'
                      }`}
                    >
                      <div className="w-full break-keep text-[13px] font-semibold leading-snug text-ink">
                        {c.name}
                      </div>
                      <div className="flex w-full min-w-0 items-center justify-between gap-1.5">
                        <span className="min-w-0 truncate text-[11.5px] text-muted">{c.vendor}</span>
                        <span
                          className={`shrink-0 rounded-[6px] px-1.5 py-0.5 text-[10.5px] font-medium ${
                            isConnected ? 'bg-money/12 text-money' : 'bg-soft text-muted'
                          }`}
                        >
                          {isConnected ? t.connections.connectedBadge : t.connections.readyBadge}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>

              {selectedAssistant && (
                <section className="min-w-0 space-y-3.5 rounded-[14px] border border-line bg-soft/35 p-3.5 sm:p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="break-keep text-[15.5px] font-semibold text-ink">
                        {selectedAssistant.name}
                      </h3>
                      <p className="text-[12.5px] text-muted">{selectedAssistant.vendor}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <StatusChip label={selectedAssistant.surface} tone="neutral" />
                      <StatusChip
                        label={
                          selectedAssistant.status === 'Connected'
                            ? t.connections.connectedBadge
                            : t.connections.readyBadge
                        }
                        tone={selectedAssistant.status === 'Connected' ? 'money' : 'neutral'}
                      />
                    </div>
                  </div>

                  {/* Cloud MCP Endpoint Switcher */}
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[12.5px] font-medium text-ink-2">
                        {isOauth ? t.v2.hub.oauthTitle : t.v2.hub.remoteTitle}
                      </span>
                      <div
                        role="group"
                        aria-label={isKo ? '엔드포인트 방식' : 'Endpoint mode'}
                        className="inline-flex rounded-[8px] border border-line bg-card p-0.5"
                      >
                        <button
                          type="button"
                          aria-pressed={!isOauth}
                          onClick={() => setEndpointMode('remote')}
                          className={`h-7 rounded-[6px] px-2 text-[12px] font-medium ${
                            !isOauth ? 'bg-soft text-ink' : 'text-muted hover:text-ink'
                          }`}
                        >
                          {isKo ? '간편 연결' : 'Instant'}
                        </button>
                        <button
                          type="button"
                          aria-pressed={isOauth}
                          onClick={() => setEndpointMode('oauth')}
                          className={`h-7 rounded-[6px] px-2 text-[12px] font-medium ${
                            isOauth ? 'bg-soft text-ink' : 'text-muted hover:text-ink'
                          }`}
                        >
                          OAuth 2.1
                        </button>
                      </div>
                    </div>

                    <div className="flex min-w-0 items-center gap-2 rounded-[10px] border border-line bg-card py-1.5 pl-3 pr-1.5">
                      <code
                        className="min-w-0 flex-1 truncate font-mono text-[12.5px] text-ink"
                        data-endpoint-url={activeUrl}
                        title={activeUrl}
                      >
                        {activeUrl}
                      </code>
                      <CopyButton text={activeUrl} compact />
                    </div>
                    <p className="break-keep text-[12px] leading-relaxed text-muted">
                      {isOauth ? t.v2.hub.oauthBody : t.v2.hub.remoteBody}
                    </p>
                  </div>

                  {/* Tailored Config Snippet */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12.5px] font-medium text-ink-2">
                        {t.connections.tabs.snippet}
                      </span>
                      <CopyButton text={snippetText} compact />
                    </div>
                    <pre className="max-h-36 overflow-y-auto rounded-[10px] border border-line bg-card px-3 py-2.5 font-mono text-[12px] leading-relaxed wrap-anywhere whitespace-pre-wrap text-ink-2">
                      {snippetText}
                    </pre>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenConfigure(selectedAssistant.id);
                      }}
                      className={buttonClass}
                    >
                      {t.connections.configure}
                    </button>
                    <button
                      type="button"
                      data-testid="simulate-request"
                      disabled={busy || !hasWallets}
                      onClick={() => onRunTest(selectedAssistant)}
                      className={runClass}
                    >
                      {t.actions.runTest}
                      <ArrowUpRight size={15} strokeWidth={1.5} aria-hidden="true" />
                    </button>
                  </div>
                </section>
              )}
            </div>
          )}

          {activeTab === 'sync' && (
            <div
              id="connect-overlay-panel-sync"
              role="tabpanel"
              aria-labelledby="connect-overlay-tab-sync"
            >
              <CrossDeviceSyncPanel mutate={mutate} />
            </div>
          )}

          {activeTab === 'capabilities' && (
            <div
              id="connect-overlay-panel-capabilities"
              role="tabpanel"
              aria-labelledby="connect-overlay-tab-capabilities"
            >
              <PlainCapabilitiesGrid />
            </div>
          )}
        </div>
      </div>
    </dialog>
  );
}

export function ConnectionsPage({
  snapshot,
  mutate,
  busy,
  onViewMandate,
}: ConnectionsPageProps) {
  const { t } = useI18n();
  const [configId, setConfigId] = useState<string | null>(null);
  const [connectOpen, setConnectOpen] = useState(false);

  const connectedAssistants = snapshot.connections.filter((c) => c.status === 'Connected');
  const selected = snapshot.connections.find(({ id }) => id === configId) ?? null;

  async function run(connection: AssistantConnection) {
    let createdId: string | undefined;
    const success = await mutate(async (current) => {
      if (!current.connections.some(({ id }) => id === connection.id) || current.wallets.length === 0) {
        return current;
      }
      const result = await mapaeClient.runAssistantTestRequest(
        current,
        connection.id,
        'Merchant quote review',
        25,
      );
      createdId = result.created.id;
      return result.snapshot;
    }, t.connections.toastRequestCreated);
    if (success && createdId) {
      setConnectOpen(false);
      setConfigId(null);
      onViewMandate(createdId);
    }
  }

  return (
    <div className="grid min-w-0 gap-5">
      {/* Connected Assistants + Connect Card Grid (grid when empty, horizontal snap on mobile when populated, responsive grid on sm+/lg+) */}
      <div
        className={
          connectedAssistants.length === 0
            ? 'grid min-w-0 w-full grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3'
            : 'flex min-w-0 w-full snap-x snap-mandatory gap-3 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:grid sm:grid-cols-2 sm:overflow-visible sm:pb-0 lg:grid-cols-3'
        }
      >
        {connectedAssistants.map((connection) => {
          const activePasses =
            connection.activePasses ??
            snapshot.mandates.filter(
              (m) => m.assistantId === connection.id && m.status === 'active',
            ).length;

          return (
            <button
              key={connection.id}
              type="button"
              data-testid="connected-assistant-card"
              onClick={() => setConfigId(connection.id)}
              className="group relative flex min-h-[136px] min-w-[74%] shrink-0 snap-start flex-col justify-between overflow-hidden rounded-[18px] border border-line bg-card p-4 text-left shadow-card hover:border-line-strong hover:shadow-pop focus-visible:outline-2 focus-visible:outline-accent motion-safe:transition-[box-shadow,border-color] sm:min-h-[176px] sm:min-w-0 sm:p-5"
            >
              <AssistantCardVisual assistantId={connection.id} name={connection.name} />

              <div className="relative z-10 flex h-full w-full min-w-0 flex-col justify-between gap-3">
                <div className="flex items-center justify-between gap-2">
                  <StatusChip label={t.connections.connectedBadge} tone="money" />
                  <span className="truncate rounded-[6px] bg-card/85 px-2 py-0.5 text-[11.5px] font-medium text-ink-2 ring-1 ring-inset ring-line">
                    {connection.surface}
                  </span>
                </div>

                <div className="min-w-0 max-w-[80%]">
                  <div className="break-keep text-[18px] font-semibold leading-tight tracking-[-0.02em] text-ink sm:text-[20px]">
                    {connection.name}
                  </div>
                  <div className="mt-0.5 truncate text-[13px] font-medium text-ink-2">
                    {connection.vendor}
                  </div>
                </div>

                <div className="tnum flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12.5px] font-medium text-ink-2">
                  <span>
                    {t.connections.activeTokens} {activePasses}
                  </span>
                  <span aria-hidden="true" className="text-muted">
                    ·
                  </span>
                  <span>
                    {t.connections.calls24h} {connection.calls24h.toLocaleString('en-US')}
                  </span>
                </div>
              </div>
            </button>
          );
        })}

        <button
          type="button"
          data-testid="open-connect-overlay"
          onClick={() => setConnectOpen(true)}
          className={`group flex min-h-[136px] flex-col justify-between rounded-[18px] border border-dashed border-line-strong bg-card p-4 text-left hover:bg-soft/70 focus-visible:outline-2 focus-visible:outline-accent motion-safe:transition-colors sm:min-h-[176px] sm:min-w-0 sm:p-5 ${
            connectedAssistants.length === 0
              ? 'w-full min-w-0'
              : 'min-w-[74%] shrink-0 snap-start'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span
              aria-hidden="true"
              className="grid size-9 shrink-0 place-items-center rounded-[10px] border border-line bg-soft text-ink group-hover:bg-card"
            >
              <Plus size={18} strokeWidth={1.75} />
            </span>
            {connectedAssistants.length === 0 && (
              <span className="text-[12.5px] font-medium text-muted">
                {t.connections.connectCardTitle}
              </span>
            )}
          </div>

          {connectedAssistants.length === 0 ? (
            <div className="min-w-0">
              <div className="break-keep text-[17px] font-semibold leading-snug tracking-[-0.015em] text-ink sm:text-[18px]">
                {t.connections.emptyConnectedTitle}
              </div>
              <p className="mt-1 break-keep text-[12.5px] leading-snug text-muted sm:text-[13px]">
                {t.connections.emptyConnectedBody}
              </p>
            </div>
          ) : (
            <div className="min-w-0">
              <div className="break-keep text-[17px] font-semibold leading-snug tracking-[-0.015em] text-ink sm:text-[18px]">
                {t.connections.connectCardTitle}
              </div>
              <p className="mt-1 break-keep text-[12.5px] leading-snug text-muted sm:text-[13px]">
                {t.connections.connectCardSubtitle}
              </p>
            </div>
          )}
        </button>
      </div>

      <ConnectAssistantDialog
        open={connectOpen}
        onClose={() => setConnectOpen(false)}
        connections={snapshot.connections}
        workspaceId={snapshot.workspaceId}
        hasWallets={snapshot.wallets.length > 0}
        busy={busy}
        mutate={mutate}
        onRunTest={(connection) => void run(connection)}
        onOpenConfigure={(id) => setConfigId(id)}
      />

      {selected && (
        <ConfigurationDrawer
          connection={selected}
          workspaceId={snapshot.workspaceId}
          close={() => setConfigId(null)}
          run={() => void run(selected)}
          busy={busy || snapshot.wallets.length === 0}
        />
      )}
    </div>
  );
}
