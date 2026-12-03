import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ArrowUpRight, Check, Cloud, Copy, KeyRound, Loader2, MonitorSmartphone, QrCode, Settings2, Wallet, X,
} from 'lucide-react';
import openApi from '../../../../plugin/openapi.json';
import { mapaeClient } from '../data/client';
import type { AssistantConnection, WorkspaceSnapshot } from '../domain/types';
import { localizeCategory, localizeRelativeTime, useI18n } from '../i18n';
import { AssistantLogo, StatusChip, TokenBadge } from '../ui';
import type { SnapshotMutation } from './AppShell';
import { generateQrDataUrl } from '../lib/qr';
import { discoverWallets, signWorkspaceSiweOnce } from '../lib/wallet';
import { shortHex } from '../data/liveProof';
import { btnSecondary, CopyButton } from './passKit';

interface ConnectionsPageProps {
  snapshot: WorkspaceSnapshot;
  mutate: SnapshotMutation;
  busy: boolean;
  onViewMandate: (id: string) => void;
}

const tabKeys = ['snippet', 'skill', 'tools', 'openapi'] as const;
const columns = 'xl:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)_minmax(0,1fr)_minmax(0,0.65fr)_minmax(0,1fr)_15rem]';
const buttonClass = 'inline-flex h-10 items-center justify-center gap-1.5 rounded-[10px] border border-line-strong bg-card px-3 text-[14px] font-medium whitespace-nowrap hover:bg-soft focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50';
const runClass = 'inline-flex h-10 items-center justify-center gap-1.5 rounded-[10px] bg-ink px-3.5 text-[14px] font-medium whitespace-nowrap text-card hover:opacity-90 focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50';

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

const MCP_TOOLS = [
  'mapae_request(task, capUsd, assistantName?, category?, allowedCategories?, ttlHours?)',
  'mapae_poll_approval(requestId, pollToken)',
  'mapae_quote(merchantId, sku?, proxyToken?)',
  'mapae_pay(orderId, proxyToken, driftApprovalId?, idempotencyKey?)',
  'mapae_status(proxyToken | requestId + pollToken)',
  'mapae_close(proxyToken)',
] as const;

const toolList = MCP_TOOLS.join('\n');

function liveOrigin(): string {
  if (typeof window === 'undefined') return 'https://mapae.web-three.net';
  return window.location.origin.replace(/\/+$/, '');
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

function configText(connection: AssistantConnection) {
  const snippet = connection.configSnippet
    .trim()
    .replaceAll('https://mapae.web-three.net', liveOrigin())
    .replaceAll('https://mapae.pages.dev', liveOrigin());
  if (!snippet.startsWith('"mcpServers"')) return snippet;
  return '{\n' + snippet.split('\n').map((line) => '  ' + line).join('\n') + '\n}';
}

function ConfigurationDrawer({
  connection, close, run, busy,
}: {
  connection: AssistantConnection;
  close: () => void;
  run: () => void;
  busy: boolean;
}) {
  const { t } = useI18n();
  const [active, setActive] = useState<(typeof tabKeys)[number]>('snippet');
  const [copyResult, setCopyResult] = useState<'copied' | 'failed' | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const tabButtons = useRef<Array<HTMLButtonElement | null>>([]);
  const content = {
    snippet: configText(connection),
    skill: skillRules,
    tools: toolList,
    openapi: buildOpenApiText(),
  }[active];

  useEffect(() => {
    const panel = dialog.current;
    panel?.showModal();
    return () => panel?.close();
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
    setActive(tabKeys[index]);
    setCopyResult(null);
  }

  const copyMessage =
    copyResult === 'copied'
      ? t.actions.copied
      : copyResult === 'failed'
        ? t.connections.copyFailed
        : null;

  return (
    <dialog
      ref={dialog}
      aria-labelledby="connection-drawer-title"
      onCancel={(event) => { event.preventDefault(); close(); }}
      onClick={(event) => { if (event.target === event.currentTarget) close(); }}
      className="fixed inset-y-0 right-0 left-auto m-0 h-dvh max-h-dvh w-full max-w-[34rem] overflow-hidden border-l border-line bg-card text-ink shadow-pop backdrop:bg-tip/40 motion-safe:transition-transform motion-safe:duration-200 starting:translate-x-full"
    >
      <div className="flex h-full min-w-0 flex-col">
        <header className="flex items-start justify-between gap-3 border-b border-line px-4 py-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <AssistantLogo name={connection.name} size={38} />
            <div className="min-w-0">
              <h2 id="connection-drawer-title" className="text-lg font-semibold">{connection.name}</h2>
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                <StatusChip label={connection.surface} tone="neutral" />
                <StatusChip
                  label={connection.status === 'Connected' ? t.connections.statusConnected : t.connections.statusReady}
                  tone={connection.status === 'Connected' ? 'money' : 'neutral'}
                  icon={connection.status === 'Connected' ? 'connected' : 'ready'}
                />
              </div>
            </div>
          </div>
          <button type="button" autoFocus onClick={close} aria-label={t.mandates.close} title={t.mandates.close} className="grid size-10 shrink-0 place-items-center rounded-lg text-muted hover:bg-soft focus-visible:outline-2 focus-visible:outline-accent">
            <X size={18} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </header>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6">
          <div role="tablist" aria-label={t.connections.configure} className="grid grid-cols-2 gap-0.5 rounded-xl bg-soft p-0.5 min-[32rem]:grid-cols-4">
            {tabKeys.map((key, index) => (
              <button
                key={key}
                ref={(button) => { tabButtons.current[index] = button; }}
                id={`config-tab-${index}`}
                type="button"
                role="tab"
                aria-selected={active === key}
                aria-controls="config-tab-panel"
                tabIndex={active === key ? 0 : -1}
                onClick={() => select(index)}
                onKeyDown={(event) => {
                  const next = event.key === 'ArrowRight' ? (index + 1) % tabKeys.length
                    : event.key === 'ArrowLeft' ? (index + tabKeys.length - 1) % tabKeys.length
                      : event.key === 'Home' ? 0
                        : event.key === 'End' ? tabKeys.length - 1 : -1;
                  if (next === -1) return;
                  event.preventDefault();
                  select(next);
                  tabButtons.current[next]?.focus();
                }}
                className={`min-h-9 min-w-0 rounded-lg px-1.5 text-sm font-medium focus-visible:outline-2 focus-visible:outline-accent ${active === key ? 'bg-card text-ink shadow-card' : 'text-muted hover:text-ink'}`}
              >
                {t.connections.tabs[key]}
              </button>
            ))}
          </div>
          <section id="config-tab-panel" role="tabpanel" aria-labelledby={`config-tab-${tabKeys.indexOf(active)}`} className="min-w-0 overflow-hidden rounded-xl border border-line bg-soft/55">
            <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-2">
              <span role="status" className="text-sm text-muted">{copyMessage}</span>
              <button type="button" onClick={() => void copy()} className={buttonClass}>
                {copyResult === 'copied' ? <Check size={15} strokeWidth={1.5} aria-hidden="true" /> : <Copy size={15} strokeWidth={1.5} aria-hidden="true" />}
                {t.actions.copy}
              </button>
            </div>
            <pre className="max-w-full px-3 py-3 font-mono text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap">{content}</pre>
          </section>
        </div>
        <footer className="flex justify-end border-t border-line px-4 py-3 sm:px-6">
          <button type="button" disabled={busy} onClick={run} className={runClass}>
            {t.actions.runTest}<ArrowUpRight size={15} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </footer>
      </div>
    </dialog>
  );
}

function EndpointRow({
  icon, title, body, url, badges,
}: {
  icon: ReactNode;
  title: string;
  body: string;
  url: string;
  badges: string[];
}) {
  return (
    <div className="min-w-0 rounded-[12px] border border-line bg-soft/45 p-3.5">
      <div className="flex items-start gap-2.5">
        <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-[9px] bg-card text-accent ring-1 ring-inset ring-line">{icon}</span>
        <div className="min-w-0 flex-1">
          <h3 className="text-[15px] font-semibold text-ink">{title}</h3>
          <p className="mt-0.5 text-[13px] leading-relaxed text-muted">{body}</p>
        </div>
      </div>
      <div className="mt-3 flex min-w-0 items-center gap-2 rounded-[10px] border border-line bg-card py-1 pl-3 pr-1">
        <code className="min-w-0 flex-1 truncate font-mono text-[13.5px] text-ink" data-endpoint-url={url} title={url}>{url}</code>
        <CopyButton text={url} compact />
      </div>
      <div className="mt-2 flex flex-wrap gap-1">
        {badges.map((b) => <StatusChip key={b} label={b} tone="neutral" />)}
      </div>
    </div>
  );
}

function CloudHubCard() {
  const { t } = useI18n();
  const origin = liveOrigin();
  return (
    <section aria-labelledby="cloud-hub" data-testid="cloud-hub" className="min-w-0 overflow-hidden rounded-[14px] border border-line bg-card">
      <header className="flex flex-wrap items-start justify-between gap-2 border-b border-line px-4 py-3.5">
        <div className="min-w-0">
          <h2 id="cloud-hub" className="flex items-center gap-2 text-[16px] font-semibold">
            <Cloud size={17} strokeWidth={1.75} className="shrink-0 text-accent" aria-hidden="true" />
            {t.v2.hub.title}
          </h2>
          <p className="mt-0.5 text-[13.5px] text-muted">{t.v2.hub.subtitle}</p>
        </div>
        <StatusChip label="24/7" tone="money" icon="live" />
      </header>
      <div className="grid gap-3 p-4 lg:grid-cols-2">
        <EndpointRow
          icon={<Cloud size={16} strokeWidth={1.75} aria-hidden="true" />}
          title={t.v2.hub.remoteTitle}
          body={t.v2.hub.remoteBody}
          url={`${origin}/mcp`}
          badges={['No-Auth', 'CIBA', 'Streamable HTTP']}
        />
        <EndpointRow
          icon={<KeyRound size={16} strokeWidth={1.75} aria-hidden="true" />}
          title={t.v2.hub.oauthTitle}
          body={t.v2.hub.oauthBody}
          url={`${origin}/mcp/oauth`}
          badges={['OAuth 2.1', 'PKCE S256', 'RFC 9728', 'RFC 8414', 'RFC 7591']}
        />
      </div>
      <div className="border-t border-line px-4 py-3">
        <h3 className="mb-2 text-[13px] font-medium text-muted">{t.v2.hub.tools} · {MCP_TOOLS.length}</h3>
        <ol className="grid gap-1 md:grid-cols-2" data-testid="mcp-tool-list">
          {MCP_TOOLS.map((tool) => (
            <li key={tool} className="min-w-0 rounded-[8px] bg-soft/70 px-2.5 py-1.5 font-mono text-[12.5px] wrap-anywhere text-ink-2">{tool}</li>
          ))}
        </ol>
      </div>
    </section>
  );
}

type PairState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'ready'; code: string; pairUrl: string; expiresAt: string; qr: string | null }
  | { kind: 'error' };

function CrossDeviceSyncCard({ mutate }: { mutate: SnapshotMutation }) {
  const { t } = useI18n();
  const [pair, setPair] = useState<PairState>({ kind: 'idle' });
  const [siwe, setSiwe] = useState<{ kind: 'idle' | 'signing' | 'done' | 'error'; message?: string }>({ kind: 'idle' });

  async function generatePair() {
    if (pair.kind === 'loading') return;
    setPair({ kind: 'loading' });
    const res = await mapaeClient.createPairingCode();
    if (!res.ok) {
      setPair({ kind: 'error' });
      return;
    }
    const qr = await generateQrDataUrl(res.data.pairUrl).catch(() => null);
    setPair({ kind: 'ready', code: res.data.code, pairUrl: res.data.pairUrl, expiresAt: res.data.expiresAt, qr });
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
    <section aria-labelledby="cross-device-sync" data-testid="cross-device-sync" className="min-w-0 overflow-hidden rounded-[14px] border border-line bg-card">
      <header className="border-b border-line px-4 py-3.5">
        <h2 id="cross-device-sync" className="flex items-center gap-2 text-[16px] font-semibold">
          <MonitorSmartphone size={17} strokeWidth={1.75} className="shrink-0 text-accent" aria-hidden="true" />
          {t.v2.sync.title}
        </h2>
        <p className="mt-0.5 text-[13.5px] text-muted">{t.v2.sync.subtitle}</p>
      </header>
      <div className="grid gap-4 p-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <div className="min-w-0">
          <button type="button" onClick={() => void generatePair()} disabled={pair.kind === 'loading'} className={runClass}>
            {pair.kind === 'loading' ? <Loader2 size={15} strokeWidth={1.75} className="motion-safe:animate-spin" aria-hidden="true" /> : <QrCode size={15} strokeWidth={1.75} aria-hidden="true" />}
            {t.v2.sync.pairCta}
          </button>
          {pair.kind === 'error' && <p role="status" className="mt-2 text-[13.5px] text-down">{t.v2.sync.pairFailed}</p>}
          {pair.kind === 'ready' && (
            <div className="mt-3 flex min-w-0 flex-wrap items-start gap-4" data-testid="pair-qr-panel">
              {pair.qr && (
                <img src={pair.qr} alt={t.v2.sync.qrAlt} width={168} height={168} className="size-[168px] shrink-0 rounded-[10px] border border-line bg-white p-1" />
              )}
              <div className="min-w-0 flex-1 space-y-2">
                <div>
                  <div className="text-[13px] text-muted">{t.v2.sync.pairUrl}</div>
                  <div className="mt-1 flex min-w-0 items-center gap-1 rounded-[10px] border border-line bg-soft/50 py-1 pl-2.5 pr-1">
                    <code className="min-w-0 flex-1 font-mono text-[12.5px] wrap-anywhere text-ink" data-pair-url={pair.pairUrl}>{pair.pairUrl}</code>
                    <CopyButton text={pair.pairUrl} compact />
                  </div>
                </div>
                <StatusChip label={t.v2.sync.pairExpiry} tone="warn" icon="pending" />
                <p className="text-[13px] leading-relaxed text-muted">{t.v2.sync.pairHint}</p>
              </div>
            </div>
          )}
        </div>
        <div className="min-w-0 rounded-[12px] border border-line bg-soft/45 p-3.5">
          <button type="button" onClick={() => void siweSync()} disabled={siwe.kind === 'signing'} className={`${btnSecondary} w-full`}>
            {siwe.kind === 'signing' ? <Loader2 size={15} strokeWidth={1.75} className="motion-safe:animate-spin" aria-hidden="true" /> : <Wallet size={15} strokeWidth={1.75} aria-hidden="true" />}
            {siwe.kind === 'signing' ? t.v2.sync.siweSigning : t.v2.sync.siweCta}
          </button>
          <div className="mt-2"><StatusChip label={t.v2.common.walletNeverStays} tone="money" icon="active" /></div>
          <p className="mt-2 text-[13px] leading-relaxed text-muted">{t.v2.sync.siweHint}</p>
          {siwe.message && (
            <p role="status" className={`mt-2 text-[13.5px] ${siwe.kind === 'done' ? 'text-money' : 'text-ink-2'}`}>{siwe.message}</p>
          )}
        </div>
      </div>
    </section>
  );
}

export function ConnectionsPage({ snapshot, mutate, busy, onViewMandate }: ConnectionsPageProps) {
  const { locale, t } = useI18n();
  const [configId, setConfigId] = useState<string | null>(null);
  const selected = snapshot.connections.find(({ id }) => id === configId);
  const connected = snapshot.connections.filter(({ status }) => status === 'Connected');
  const tokenPreviews = new Map(snapshot.connections.map((connection) => {
    const mandates = snapshot.mandates.filter(({ assistantId, assistantName }) => assistantId === connection.id && assistantName === connection.name);
    const currentToken = mandates.filter(({ status, proxyTokenPreview }) => status === 'active' && proxyTokenPreview)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]?.proxyTokenPreview;
    const endedToken = mandates.some(({ status, proxyTokenPreview }) => status !== 'active' && proxyTokenPreview === connection.tokenPreview);
    return [connection.id, currentToken ?? (endedToken ? null : connection.tokenPreview)] as const;
  }));
  const activeTokens = new Set(connected.map(({ id }) => tokenPreviews.get(id)).filter(Boolean)).size;
  const stats = [
    [t.connections.connected, connected.length],
    [t.connections.calls24h, snapshot.connections.reduce((sum, item) => sum + item.calls24h, 0)],
    [t.connections.activeTokens, activeTokens],
    [t.connections.surfaces, new Set(snapshot.connections.map(({ surface }) => surface)).size],
  ] as const;

  async function run(connection: AssistantConnection) {
    let createdId: string | undefined;
    const success = await mutate(async (current) => {
      if (!current.connections.some(({ id }) => id === connection.id) || current.wallets.length === 0) return current;
      const result = await mapaeClient.runAssistantTestRequest(current, connection.id, 'Merchant quote review', 25);
      createdId = result.created.id;
      return result.snapshot;
    }, t.connections.toastRequestCreated);
    if (success && createdId) onViewMandate(createdId);
  }

  return (
    <div className="grid min-w-0 gap-5">
      <CloudHubCard />
      <dl className="grid grid-cols-2 overflow-hidden rounded-[14px] border border-line bg-card md:grid-cols-4">
        {stats.map(([label, value], index) => (
          <div key={label} className={`min-w-0 border-line px-5 py-5 ${index % 2 ? 'border-l' : 'md:border-l md:first:border-l-0'} ${index >= 2 ? 'border-t md:border-t-0' : ''}`}>
            <dt className="text-[14px] font-medium text-muted">{label}</dt>
            <dd className="tnum mt-2 text-[30px] font-semibold leading-[1.1] tracking-[-0.03em] sm:text-[34px]">{value.toLocaleString('en-US')}</dd>
          </div>
        ))}
      </dl>

      <section aria-labelledby="assistant-list" className="min-w-0 overflow-hidden rounded-[14px] border border-line bg-card">
        <h2 id="assistant-list" className="border-b border-line px-4 py-3.5 text-[16px] font-semibold">{t.connections.assistantsPlugins}</h2>
        <div className={`hidden gap-4 border-b border-line bg-side/50 px-4 py-3 text-[13px] font-medium text-muted xl:grid ${columns}`}>
          <span>{t.connections.assistant}</span><span>{t.connections.surface}</span><span>{t.connections.statusToken}</span><span className="text-right">{t.connections.calls24h}</span><span>{t.connections.scopes}</span><span className="text-right">{t.connections.actionsCol}</span>
        </div>
        <ul className="divide-y divide-line">
          {snapshot.connections.map((connection) => {
            const token = tokenPreviews.get(connection.id);
            const linked = connection.status === 'Connected';
            return (
              <li key={connection.id} className={`grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-2.5 p-4 xl:items-center ${columns}`}>
                <div className="flex min-w-0 items-center gap-3">
                  <AssistantLogo name={connection.name} size={34} />
                  <div className="min-w-0">
                    <div className="text-[15px] font-semibold wrap-break-word text-ink">{connection.name}</div>
                    <div className="mt-0.5 text-[13px] text-muted">{connection.vendor}</div>
                  </div>
                </div>
                <div className="order-3 min-w-0 xl:order-none"><StatusChip label={connection.surface} tone="neutral" /></div>
                <div className="order-2 min-w-0 text-right xl:order-none xl:text-left">
                  <div>
                    <StatusChip
                      label={linked ? t.connections.statusConnected : t.connections.statusReady}
                      tone={linked ? 'money' : 'neutral'}
                      icon={linked ? 'connected' : 'ready'}
                    />
                  </div>
                  <TokenBadge token={token} emptyLabel={locale === 'ko' ? '미발급' : 'Unassigned'} />
                </div>
                <div className="order-4 tnum text-right text-[14px] font-medium xl:order-none" title={localizeRelativeTime(connection.lastCallAt, locale)}>
                  {connection.calls24h.toLocaleString('en-US')}<span className="ml-1 text-muted xl:sr-only">{t.connections.calls24h}</span>
                </div>
                <div className="order-5 col-span-2 min-w-0 text-[14px] text-ink-2 xl:order-none xl:col-span-1">
                  {connection.scopes.map((s) => localizeCategory(s, locale)).join(' · ') || '—'}
                </div>
                <div className="order-6 col-span-2 flex flex-wrap justify-end gap-2 xl:order-none xl:col-span-1">
                  <button type="button" aria-haspopup="dialog" onClick={() => setConfigId(connection.id)} className={buttonClass}>
                    <Settings2 size={15} strokeWidth={1.5} aria-hidden="true" />{t.connections.configure}
                  </button>
                  <button type="button" onClick={() => void run(connection)} disabled={busy || snapshot.wallets.length === 0} className={runClass}>
                    {t.actions.runTest}
                  </button>
                </div>
              </li>
            );
          })}
          {snapshot.connections.length === 0 && <li className="px-4 py-10 text-center text-[15px] text-muted">{t.connections.noAssistants}</li>}
        </ul>
      </section>

      <CrossDeviceSyncCard mutate={mutate} />

      {selected && (
        <ConfigurationDrawer
          connection={selected}
          close={() => setConfigId(null)}
          run={() => void run(selected)}
          busy={busy || snapshot.wallets.length === 0}
        />
      )}
    </div>
  );
}
