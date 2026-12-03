import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import type { Hex } from 'viem';
import { CHAINS, KRW_PER_USDC, type ApprovalRequestSummary, type DriftRequestSummary, type SettlementMode } from '@mapae/shared';
import {
  COORDINATOR_HEADER,
  CoordinatorError,
  createDurableCoordinatorClient,
  createMemoryCoordinator,
  DurableCoordinatorStorage,
  handleCoordinatorRpc,
  MapaeCoordinator,
  OAUTH_SCOPE,
  type ApprovalRequestRecord,
  type CoordinatorApi,
  type DriftRequestRecord,
} from './coordinator.js';
import { deterministicBytes32, randomHex, sha256Base64Url, timingSafeEqualStr } from './crypto.js';
import {
  createEmptyState,
  MapaeEngine,
  normalizeOptionalAddress,
  normalizeOptionalTxHash,
  toPublicMapaeView,
  type MapaeEngineState,
} from './engine.js';
import { handleGatewayRequest } from './gateway.js';
import { HspAdapter } from './hsp-adapter.js';
import {
  INTERNAL_BOOTSTRAP_OWNER_HEADER,
  INTERNAL_WS_HEADER,
  OWNER_COOKIE,
  OWNER_COOKIE_RE,
  parseBearer,
  parseCookie,
  resolveOrigin,
} from './http-util.js';
import {
  ensurePayableQuote,
  handleMcpRpc,
  MAPAE_MCP_TOOLS,
  type JsonRpcRequest,
  type McpContext,
} from './mcp-server.js';
import { DEMO_MERCHANTS, renderPayWithMapaeCheckoutHtml } from './merchants.js';
import {
  buildAuthorizationServerMetadata,
  buildProtectedResourceMetadata,
  buildRedirect,
  buildWwwAuthenticate,
  CONSENT_SECURITY_HEADERS,
  isAllowedRedirectUri,
  normalizeResource,
  OAUTH_CSRF_COOKIE,
  PKCE_CHALLENGE_RE,
  PKCE_VERIFIER_RE,
  PROTECTED_RESOURCE_METADATA_PATH,
  renderConsentPage,
  renderOAuthErrorPage,
  resourceAllowedFor,
  type AuthorizeParams,
} from './oauth.js';
import {
  buildAiPluginJson,
  buildOpenApiSpec,
  buildPluginManifest,
  buildSkillMarkdown,
} from './plugin-assets.js';
import {
  buildUsdToKrw,
  createEmptyWorkspaceStoreState,
  createSeededEngineAndWorkspace,
  WorkspaceStore,
  type WorkspaceOnchainInfo,
  type WorkspaceStoreState,
} from './workspace-store.js';

export interface WorkerEnv {
  MAPAE_NETWORK?: 'testnet' | 'mainnet';
  HSP_MODE?: 'sandbox' | 'live';
  HSP_MCP_URL?: string;
  HSP_APP_KEY?: string;
  HSP_APP_SECRET?: string;
  HSP_SIGNER_PRIVATE_KEY?: string;
  /** Optional dedicated root secret for disposable pass derivation (falls back to a keccak of the signer key) */
  MAPAE_PASS_VAULT_SECRET?: string;
  MAPAE_REGISTRY_ADDRESS?: string;
  MAPAE_MIRROR_ADDRESS?: string;
  ENABLE_TEST_PRICE_MUTATION?: string;
  MAPAE_SIGNER?: DurableObjectNamespace;
  ASSETS?: Fetcher;
}

// Deterministic Anvil test signer key allowed strictly in SANDBOX mode (fail-closed in LIVE mode)
export const SANDBOX_FALLBACK_KEY =
  '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d' as Hex;

const ALLOWED_CORS_ORIGINS = new Set(['https://mapae.web-three.net']);
const REQUEST_ID_PARAM_RE = /^req_[a-f0-9]{32}$/;
const DRIFT_ID_PARAM_RE = /^drift_[a-f0-9]{32}$/;

function isAllowedCorsOrigin(origin: string | undefined, requestUrl: string): boolean {
  if (!origin) return false;
  try {
    const reqParsed = new URL(requestUrl);
    if (origin === reqParsed.origin) return true;
    if (ALLOWED_CORS_ORIGINS.has(origin)) return true;
    // Allow credentialed localhost CORS strictly during local development (never against production hosts)
    const isLocalHost = reqParsed.hostname === 'localhost' || reqParsed.hostname === '127.0.0.1';
    const parsed = new URL(origin);
    if (
      isLocalHost &&
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

const timingSafeStringEqual = timingSafeEqualStr;

function toApprovalSummary(
  r: ApprovalRequestRecord,
  onchain: WorkspaceOnchainInfo,
): ApprovalRequestSummary {
  return {
    requestId: r.requestId,
    status: r.status === 'approved' && !r.proxyToken ? 'pending' : r.status,
    assistantName: r.assistantName,
    task: r.task,
    capUsd: r.approvedCapUsd ?? r.capUsd,
    budgetKrw: r.approvedBudgetKrw ?? r.budgetKrw,
    category: r.category,
    allowedCategories: r.allowedCategories,
    ttlHours: r.ttlHours,
    disposablePassAddress: r.disposablePassAddress,
    expiresAt: r.status === 'approved' ? (r.mandateExpiresAt ?? r.expiresAt) : r.expiresAt,
    createdAt: r.createdAt,
    decidedAt: r.decidedAt ?? null,
    hskIssueTxHash: r.hskIssueTxHash ?? null,
    ownerWalletAddress: r.ownerWalletAddress ?? null,
    registryAddress: onchain.registryAddress,
    chainId: onchain.chainId,
  };
}

function toDriftSummary(d: DriftRequestRecord): DriftRequestSummary {
  const usd = (krw: number) => Number((krw / KRW_PER_USDC).toFixed(2));
  return {
    driftId: d.driftId,
    status: d.status,
    mandateId: d.mandateId,
    orderId: d.orderId,
    merchantName: d.merchantName,
    quotedKrw: d.quotedKrw,
    liveKrw: d.liveKrw,
    quotedUsd: usd(d.quotedKrw),
    liveUsd: usd(d.liveKrw),
    driftBps: d.driftBps,
    createdAt: d.createdAt,
    expiresAt: d.expiresAt,
    decidedAt: d.decidedAt ?? null,
    driftApprovalId: d.driftApprovalId ?? null,
    receiptDecision: d.receiptDecision ?? null,
  };
}

function mapUiCategoriesToEngine(categories: string[]): string[] {
  const mapped = new Set<string>();
  for (const raw of categories) {
    const lower = raw.toLowerCase();
    if (lower === 'data api' || lower === 'review_api') mapped.add('review_api');
    else if (lower === 'cloud') mapped.add('cloud');
    else if (lower === 'commerce' || lower === 'shopping' || lower === 'subscriptions') mapped.add('shopping');
    else mapped.add(lower);
  }
  return mapped.size > 0 ? [...mapped] : ['review_api', 'shopping', 'cloud'];
}

export interface CreateAppOptions {
  workspaceStore?: WorkspaceStore;
  workspaceId?: string;
  registryAddress?: string | null;
  mirrorAddress?: string | null;
  /** Enforce HttpOnly mapae_owner cookie separation from agent workspace selector (?ws / X-Mapae-Workspace) */
  enforceOwnerCookie?: boolean;
  /** Enable SANDBOX merchant price-drift mutation hook (disabled by default in public Worker DO) */
  allowPriceMutationHook?: boolean;
  /**
   * Global Coordinator client. Production DOs pass the `global:coordinator:v2` RPC client; when omitted
   * (Vitest single-app mode) an in-memory MapaeCoordinator with the exact same logic is used.
   */
  coordinator?: CoordinatorApi;
}

export function createAppWithEngine(
  engine: MapaeEngine,
  network: 'testnet' | 'mainnet' = 'testnet',
  options?: CreateAppOptions,
): Hono {
  const app = new Hono();
  const store = options?.workspaceStore ?? new WorkspaceStore();
  const workspaceId = options?.workspaceId ?? 'default';
  const enforceOwnerCookie = options?.enforceOwnerCookie ?? false;
  const allowPriceMutationHook = options?.allowPriceMutationHook ?? true;
  const coordinator: CoordinatorApi = options?.coordinator ?? createMemoryCoordinator();
  const chain = network === 'mainnet' ? CHAINS.hskMainnet : CHAINS.hskTestnet;
  const onchain: WorkspaceOnchainInfo = {
    network,
    chainId: chain.chainId,
    chainName: chain.name,
    explorerUrl: chain.explorerUrl,
    ccipRouter: chain.ccipRouter,
    registryAddress: options?.registryAddress ?? null,
    mirrorAddress: options?.mirrorAddress ?? null,
  };

  const buildWorkspace = (reqUrl: string) =>
    store.buildSnapshot(engine, resolveOrigin(reqUrl), onchain, workspaceId);

  const hasOwnerCredential = (c: { req: { header: (name: string) => string | undefined } }): boolean => {
    if (!enforceOwnerCookie) return true;
    const ownerSessionHeader = c.req.header('X-Mapae-Owner-Session');
    if (timingSafeStringEqual(ownerSessionHeader, engine.getOwnerSessionToken())) {
      return true;
    }
    const expectedSecret = store.getOwnerCookieSecret();
    if (!expectedSecret) return false;
    const cookieSecret = parseCookie(c.req.header('Cookie'), OWNER_COOKIE, OWNER_COOKIE_RE);
    if (timingSafeStringEqual(cookieSecret, expectedSecret)) return true;
    const keyHeader = c.req.header('X-Mapae-Owner-Key');
    if (timingSafeStringEqual(keyHeader, expectedSecret)) return true;
    const bootstrapHeader = c.req.header(INTERNAL_BOOTSTRAP_OWNER_HEADER);
    if (timingSafeStringEqual(bootstrapHeader, expectedSecret)) return true;
    return false;
  };

  const requireOwnerCredential = (c: { req: { header: (name: string) => string | undefined } }): void => {
    if (!hasOwnerCredential(c)) {
      throw new Error('OWNER_CREDENTIAL_REQUIRED');
    }
  };

  const mcpContext = (reqUrl: string): McpContext => ({
    coordinator,
    origin: resolveOrigin(reqUrl),
    workspaceId,
  });

  /** Register sha256(proxyToken) -> this workspace so /mcp can route the token from ANY entry workspace. */
  const indexProxyToken = async (record: { proxyToken: string | null; mandateId: string; disposablePassAddress?: string | null }) => {
    if (!record.proxyToken) return;
    await coordinator.indexProxyToken({
      proxyToken: record.proxyToken,
      entry: {
        workspaceId,
        mandateId: record.mandateId,
        disposablePassAddress: record.disposablePassAddress ?? null,
      },
    });
  };

  const ensureOwnerCookieSecret = (): string => {
    const existing = store.getOwnerCookieSecret();
    if (existing) return existing;
    const secret = `ownc_${randomHex(16)}`;
    store.setOwnerCookieSecret(secret);
    return secret;
  };

  app.use(
    '*',
    cors({
      origin: (origin, c) => (isAllowedCorsOrigin(origin, c.req.url) ? origin : null),
      credentials: true,
      allowHeaders: [
        'Content-Type',
        'Accept',
        'X-Mapae-Owner-Session',
        'X-Mapae-Owner-Key',
        'X-Mapae-Token',
        'X-Mapae-Workspace',
        'X-Mapae-Order-Id',
        'X-Mapae-Approve-Csrf',
        'Authorization',
        'Mcp-Session-Id',
        'Mcp-Protocol-Version',
      ],
      exposeHeaders: ['WWW-Authenticate', 'Mcp-Session-Id'],
      allowMethods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
    }),
  );

  // Never cache dynamic payment, session, or MCP responses
  app.use('/api/*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
  });
  app.use('/mcp', async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
  });
  app.use('/mcp/*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
  });
  app.use('/oauth/*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
  });
  app.use('/merchants/*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
  });

  app.get('/api/v1/health', (c) => {
    const origin = resolveOrigin(c.req.url);
    return c.json({
      ok: true,
      service: 'mapae-worker',
      network,
      chainId: chain.chainId,
      explorerUrl: chain.explorerUrl,
      ccipRouter: chain.ccipRouter,
      ccipChainSelector: chain.ccipChainSelector,
      registryAddress: onchain.registryAddress,
      mirrorAddress: onchain.mirrorAddress,
      hspMode: engine.mode,
      workspaceId,
      mcpUrl: `${origin}/mcp`,
      mcpOAuthUrl: `${origin}/mcp/oauth`,
      pluginManifestUrl: `${origin}/plugin/manifest.json`,
    });
  });

  app.get('/api/v1/mcp-info', (c) => {
    const origin = resolveOrigin(c.req.url);
    return c.json({
      name: 'mapae-mcp',
      version: '0.2.0',
      protocolVersion: '2025-03-26',
      transport: 'streamable-http',
      endpoint: `${origin}/mcp`,
      skillUrl: `${origin}/plugin/SKILL.md`,
      openApiUrl: `${origin}/plugin/openapi.json`,
      tools: MAPAE_MCP_TOOLS.map((t) => ({ name: t.name, description: t.description })),
    });
  });

  // Owner PWA session bootstrap — requires owner HttpOnly cookie (never grantable via agent ?ws= selector alone!)
  app.post('/api/v1/owner/session', (c) => {
    requireOwnerCredential(c);
    return c.json({
      workspaceId,
      ownerSessionToken: engine.getOwnerSessionToken(),
    });
  });

  // Authoritative console workspace projection (owner-authenticated; proxyToken NEVER exposed)
  app.get('/api/v1/workspace', (c) => {
    requireOwnerCredential(c);
    return c.json({
      mode: engine.mode,
      network,
      workspaceId,
      revision: engine.revision + store.revision,
      onchain,
      workspace: buildWorkspace(c.req.url),
    });
  });

  // Owner state endpoint — proxyToken is ALWAYS masked (never leaked to unauthorized callers)
  app.get('/api/v1/state', (c) => {
    requireOwnerCredential(c);
    const snap = engine.snapshot();
    return c.json({
      mode: engine.mode,
      network,
      workspaceId,
      revision: engine.revision + store.revision,
      mapaes: engine.listPublicMapaes(),
      receipts: snap.receipts,
      events: snap.events,
      merchants: Object.values(DEMO_MERCHANTS),
    });
  });

  app.post('/api/v1/mapae', async (c) => {
    const body = await c.req.json();
    // Validate wallet binding BEFORE mutating engine state so failed creation never leaves an orphan mandate
    const walletId = store.assertWalletExists(body.walletId ? String(body.walletId) : undefined);
    const budgetKrw =
      body.capUsd !== undefined
        ? buildUsdToKrw(Number(body.capUsd))
        : Number(body.budgetKrw ?? 150_000);
    const assistantName = String(body.assistantName ?? 'Claude Duet');
    const uiCategories = Array.isArray(body.categories)
      ? body.categories.map(String)
      : undefined;
    const allowedCategories = Array.isArray(body.allowedCategories)
      ? body.allowedCategories.map(String)
      : uiCategories
        ? mapUiCategoriesToEngine(uiCategories)
        : ['review_api', 'shopping', 'cloud'];

    const record = engine.requestMapae({
      assistantName,
      task: String(body.task ?? 'Mission payment'),
      budgetKrw,
      category: String(body.category ?? allowedCategories[0] ?? 'shopping'),
      allowedCategories,
      ttlHours: body.ttlHours !== undefined ? Number(body.ttlHours) : 24,
      driftThresholdBps: body.driftThresholdBps !== undefined ? Number(body.driftThresholdBps) : 500,
    });

    store.recordMandateMeta(record.mandateId, {
      assistantId: body.assistantId ? String(body.assistantId) : undefined,
      assistantName,
      walletId,
      allowedMerchants: Array.isArray(body.allowedMerchants)
        ? body.allowedMerchants.map(String)
        : undefined,
      categories: uiCategories,
    });
    store.recordConnectionCall(assistantName);

    return c.json(
      hasOwnerCredential(c)
        ? { mapae: record, workspace: buildWorkspace(c.req.url) }
        : { mapae: record },
      201,
    );
  });

  app.post('/api/v1/mapae/:id/approve', async (c) => {
    const id = c.req.param('id');
    const ownerSession = c.req.header('X-Mapae-Owner-Session');
    const body = await c.req.json().catch(() => ({}));
    const override =
      body.capUsd !== undefined
        ? buildUsdToKrw(Number(body.capUsd))
        : body.budgetKrw !== undefined
          ? Number(body.budgetKrw)
          : undefined;
    const record = engine.approveMapae(ownerSession, id, override);
    await indexProxyToken(record);
    return c.json({ mapae: record, workspace: buildWorkspace(c.req.url) });
  });

  app.post('/api/v1/mapae/:id/approve-drift', async (c) => {
    const id = c.req.param('id');
    const ownerSession = c.req.header('X-Mapae-Owner-Session');
    const body = await c.req.json();
    const approval = engine.approvePriceDrift(ownerSession, id, String(body.orderId));
    return c.json({ approval });
  });

  // Owner 1-tap drift approval + immediate isolated EIP-712 settlement for Console Activity rows
  app.post('/api/v1/activities/:id/approve-drift', async (c) => {
    const activityId = c.req.param('id');
    const ownerSession = c.req.header('X-Mapae-Owner-Session');
    engine.verifyOwnerSession(ownerSession);

    const workspaceBefore = buildWorkspace(c.req.url);
    const target = workspaceBefore.activities.find((a) => a.id === activityId);
    if (!target || target.outcome !== 'held_drift') {
      throw new Error('HELD_ACTIVITY_NOT_FOUND');
    }

    const receipt = await engine.settleHeldOrderAsOwner(ownerSession, target.mandateId, target.orderId);
    const settled = receipt.decision === 'settled' || receipt.decision === 'auto_settled';
    if (settled) {
      store.markSeedOrderResolved(target.orderId);
      store.recordConnectionCall(target.assistantName);
    }

    return c.json(
      { receipt, workspace: buildWorkspace(c.req.url) },
      settled ? 200 : 402,
    );
  });

  app.post('/api/v1/mapae/:id/delegate', async (c) => {
    const id = c.req.param('id');
    const body = await c.req.json();
    const subAgentName = String(body.subAgentName ?? 'Manus Cue');
    const budgetKrw =
      body.capUsd !== undefined
        ? buildUsdToKrw(Number(body.capUsd))
        : Number(body.budgetKrw ?? 20_000);
    const child = engine.delegateMapae(
      {
        proxyToken: c.req.header('X-Mapae-Token') ?? (body.proxyToken ? String(body.proxyToken) : undefined),
        ownerSessionToken: c.req.header('X-Mapae-Owner-Session'),
      },
      id,
      subAgentName,
      budgetKrw,
    );
    store.recordMandateMeta(child.mandateId, {
      assistantName: subAgentName,
      parentMandateId: id,
    });
    await indexProxyToken(child);
    return c.json(
      hasOwnerCredential(c)
        ? { mapae: child, workspace: buildWorkspace(c.req.url) }
        : { mapae: child },
      201,
    );
  });

  app.post('/api/v1/mapae/:id/revoke', (c) => {
    const id = c.req.param('id');
    const ownerSession = c.req.header('X-Mapae-Owner-Session');
    const record = engine.revokeAndPropagate(ownerSession, id);
    return c.json({ mapae: record, workspace: buildWorkspace(c.req.url) });
  });

  app.post('/api/v1/mapae/:id/close', async (c) => {
    const id = c.req.param('id');
    const body = await c.req.json().catch(() => ({}));
    const record = engine.closeMapae(
      {
        proxyToken: c.req.header('X-Mapae-Token') ?? (body.proxyToken ? String(body.proxyToken) : undefined),
        ownerSessionToken: c.req.header('X-Mapae-Owner-Session'),
      },
      id,
    );
    return c.json(
      hasOwnerCredential(c)
        ? { mapae: record, workspace: buildWorkspace(c.req.url) }
        : { mapae: record },
    );
  });

  // Persisted Wallet & Settlement Rail controls (Owner-authenticated)
  app.post('/api/v1/wallets/:id/connect', (c) => {
    engine.verifyOwnerSession(c.req.header('X-Mapae-Owner-Session'));
    const wallet = store.connectWallet(c.req.param('id'));
    return c.json({ wallet, workspace: buildWorkspace(c.req.url) });
  });

  app.post('/api/v1/wallets/:id/fund', async (c) => {
    if (engine.mode === 'LIVE') {
      return c.json({ error: 'FUND_FORBIDDEN_IN_LIVE_MODE' }, 403);
    }
    engine.verifyOwnerSession(c.req.header('X-Mapae-Owner-Session'));
    const body = await c.req.json();
    const wallet = store.fundWallet(c.req.param('id'), Number(body.amountUsd));
    return c.json({ wallet, workspace: buildWorkspace(c.req.url) });
  });

  app.post('/api/v1/rails/:id/toggle', (c) => {
    engine.verifyOwnerSession(c.req.header('X-Mapae-Owner-Session'));
    const railId = c.req.param('id');
    const status = store.toggleRail(railId);
    return c.json({ railId, status, workspace: buildWorkspace(c.req.url) });
  });

  app.post('/api/v1/workspace/reset', (c) => {
    if (engine.mode === 'LIVE') {
      return c.json({ error: 'RESET_FORBIDDEN_IN_LIVE_MODE' }, 403);
    }
    const ownerSession = c.req.header('X-Mapae-Owner-Session');
    engine.verifyOwnerSession(ownerSession);
    const prevOwnerCookieSecret = store.getOwnerCookieSecret();
    const { engineState, workspaceState } = createSeededEngineAndWorkspace(ownerSession);
    if (prevOwnerCookieSecret) {
      workspaceState.ownerCookieSecret = prevOwnerCookieSecret;
    }
    engine.replaceState(engineState);
    store.replaceState(workspaceState);
    return c.json({ ok: true, workspace: buildWorkspace(c.req.url) });
  });

  app.post('/api/v1/quote', async (c) => {
    const body = await c.req.json();
    const quote = await engine.createQuote({
      merchantId: String(body.merchantId),
      sku: body.sku !== undefined ? String(body.sku) : undefined,
    });
    await coordinator.indexQuote({ workspaceId, quote });
    return c.json({ quote }, 201);
  });

  app.post('/api/v1/pay', async (c) => {
    const body = await c.req.json();
    await ensurePayableQuote(engine, mcpContext(c.req.url), String(body.orderId), String(body.proxyToken));
    const receipt = await engine.payWithProxyToken({
      orderId: String(body.orderId),
      proxyToken: String(body.proxyToken),
      driftApprovalId: body.driftApprovalId ? String(body.driftApprovalId) : undefined,
      idempotencyKey:
        typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim()
          ? body.idempotencyKey.trim()
          : undefined,
    });
    const m = engine.snapshot().mapaes[receipt.mandateId];
    if (m) store.recordConnectionCall(m.assistantName);
    const statusCode =
      receipt.decision === 'settled' || receipt.decision === 'auto_settled' ? 200 : 402;
    return c.json({ receipt }, statusCode);
  });

  app.get('/api/v1/receipts.csv', (c) => {
    requireOwnerCredential(c);
    const csv = engine.exportReceiptsCsv();
    return new Response(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="mapae-expense-report.csv"',
        'Cache-Control': 'no-store',
      },
    });
  });

  // One-click live mission runner (SANDBOX + owner session)
  app.post('/api/v1/scenario/humidifier', async (c) => {
    const ownerSession = c.req.header('X-Mapae-Owner-Session');
    engine.verifyOwnerSession(ownerSession);

    const req = engine.requestMapae({
      assistantName: 'Claude Duet',
      task: 'Quiet humidifier procurement',
      budgetKrw: 150_000,
      category: 'shopping',
      allowedCategories: ['review_api', 'shopping'],
      ttlHours: 12,
    });
    store.recordMandateMeta(req.mandateId, {
      assistantId: 'conn-claude-duet',
      assistantName: 'Claude Duet',
      walletId: 'w-eoa-sepolia',
      allowedMerchants: ['ReviewPulse API', 'HomeCraft Store'],
      categories: ['Data API', 'Commerce'],
    });

    const approved = engine.approveMapae(ownerSession, req.mandateId);
    const token = approved.proxyToken!;

    const receipts = [];
    for (const sku of ['reviews-top20', 'noise-bench', 'filter-tco']) {
      const q = await engine.createQuote({ merchantId: 'reviewpulse', sku });
      receipts.push(await engine.payWithProxyToken({ orderId: q.orderId, proxyToken: token }));
    }

    const humQuote = await engine.createQuote({ merchantId: 'homecraft', sku: 'hc-mist-400' });
    receipts.push(await engine.payWithProxyToken({ orderId: humQuote.orderId, proxyToken: token }));

    const filterQuote = await engine.createQuote({ merchantId: 'homecraft', sku: 'hc-filter-2p' });
    receipts.push(await engine.payWithProxyToken({ orderId: filterQuote.orderId, proxyToken: token }));

    store.recordConnectionCall('Claude Duet');

    return c.json({
      mapae: engine.getStatusByProxyToken(token).mapae,
      receipts,
      workspace: buildWorkspace(c.req.url),
    });
  });

  // Remote Streamable HTTP MCP Endpoint (405 for SSE GET per MCP 2025-03-26; JSON discovery for non-SSE GET; POST JSON-RPC 2.0 single & batch)
  const mcpDiscovery = (c: Context, endpointPath: '/mcp' | '/mcp/oauth') => {
    const accept = c.req.header('Accept') ?? '';
    if (accept.includes('text/event-stream')) {
      return new Response(null, { status: 405, headers: { Allow: 'POST' } });
    }
    const origin = resolveOrigin(c.req.url);
    return c.json({
      name: 'mapae-mcp',
      version: '0.3.0',
      protocolVersion: '2025-03-26',
      transport: 'streamable-http',
      endpoint: `${origin}${endpointPath}`,
      oauthEndpoint: `${origin}/mcp/oauth`,
      skillUrl: `${origin}/plugin/SKILL.md`,
      openApiUrl: `${origin}/plugin/openapi.json`,
      tools: MAPAE_MCP_TOOLS.map((t) => ({ name: t.name, description: t.description })),
    });
  };

  const mcpPost = async (c: Context): Promise<Response> => {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json(
        { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error: invalid JSON' } },
        400,
      );
    }
    const ctx = mcpContext(c.req.url);

    const processSingle = async (item: JsonRpcRequest) => {
      const res = await handleMcpRpc(engine, item, ctx);
      if (res.payload && item && item.method === 'tools/call') {
        const toolName = String(item.params?.name ?? '');
        const args = (item.params?.arguments ?? {}) as Record<string, unknown>;
        const resultObj = (res.payload as { result?: { structuredContent?: Record<string, unknown> } }).result
          ?.structuredContent;
        if (toolName === 'mapae_request' && resultObj && typeof resultObj.mandateId === 'string') {
          const assistantName =
            typeof args.assistantName === 'string' && args.assistantName.trim()
              ? args.assistantName.trim()
              : 'Claude Duet';
          store.recordMandateMeta(resultObj.mandateId, { assistantName });
          store.recordConnectionCall(assistantName);
        } else if (toolName === 'mapae_pay' && resultObj && typeof resultObj.mandateId === 'string') {
          const m = engine.snapshot().mapaes[resultObj.mandateId];
          if (m) store.recordConnectionCall(m.assistantName);
        }
      }
      return res;
    };

    if (Array.isArray(rawBody)) {
      if (rawBody.length === 0) {
        return c.json(
          { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Empty JSON-RPC batch' } },
          400,
        );
      }
      const replies: Record<string, unknown>[] = [];
      for (const item of rawBody) {
        const { payload } = await processSingle(item as JsonRpcRequest);
        if (payload !== null) replies.push(payload);
      }
      if (replies.length === 0) {
        return new Response(null, { status: 202 });
      }
      return c.json(replies);
    }

    const { status, payload } = await processSingle(rawBody as JsonRpcRequest);
    if (status === 202 || status === 204 || payload === null) {
      return new Response(null, { status: 202 });
    }
    return c.json(payload, status as 200 | 400);
  };

  /** RFC 6750 bearer gate for the OAuth-protected MCP resource (also re-checked here behind the gateway). */
  const oauthGate = async (c: Context): Promise<Response | null> => {
    const origin = resolveOrigin(c.req.url);
    const bearer = parseBearer(c.req.header('Authorization'));
    const rec = bearer ? await coordinator.resolveAccessToken({ accessToken: bearer }) : null;
    if (!rec || !resourceAllowedFor(origin, rec.resource, '/mcp/oauth') || !rec.scopes.includes(OAUTH_SCOPE)) {
      return c.json(
        { error: 'invalid_token', error_description: 'A valid OAuth 2.1 Bearer access token (mpo_...) is required' },
        401,
        { 'WWW-Authenticate': buildWwwAuthenticate(origin) },
      );
    }
    return null;
  };

  app.delete('/mcp', () => new Response(null, { status: 204 }));
  app.get('/mcp', (c) => mcpDiscovery(c, '/mcp'));
  app.post('/mcp', (c) => mcpPost(c));

  app.delete('/mcp/oauth', async (c) => (await oauthGate(c)) ?? new Response(null, { status: 204 }));
  app.get('/mcp/oauth', async (c) => (await oauthGate(c)) ?? mcpDiscovery(c, '/mcp/oauth'));
  app.post('/mcp/oauth', async (c) => (await oauthGate(c)) ?? mcpPost(c));

  // ---------------- CIBA out-of-band approval (public summary + owner decision) ----------------

  app.get('/api/v1/approve/drift/:driftId', async (c) => {
    const driftId = c.req.param('driftId');
    const d = DRIFT_ID_PARAM_RE.test(driftId) ? await coordinator.getDriftRequest({ driftId }) : null;
    if (!d) return c.json({ error: 'DRIFT_REQUEST_NOT_FOUND' }, 404);
    return c.json({ drift: toDriftSummary(d) });
  });

  app.post('/api/v1/approve/drift/:driftId/decision', async (c) => {
    const driftId = c.req.param('driftId');
    const body = (await c.req.json().catch(() => ({}))) as { decision?: unknown };
    const decision = body.decision;
    if (decision !== 'approve' && decision !== 'reject') throw new Error('INVALID_DECISION');
    const d = DRIFT_ID_PARAM_RE.test(driftId) ? await coordinator.getDriftRequest({ driftId }) : null;
    if (!d) return c.json({ error: 'DRIFT_REQUEST_NOT_FOUND' }, 404);
    if (d.workspaceId !== workspaceId) return c.json({ error: 'DRIFT_WORKSPACE_MISMATCH' }, 403);
    // Drift approvals spend the OWNER's pass: require that workspace's owner credential (the agent holding
    // the link cannot self-approve). Unpaired devices should use /api/v1/pair/* first.
    requireOwnerCredential(c);
    if (d.status === 'expired') return c.json({ error: 'DRIFT_REQUEST_EXPIRED' }, 410);
    if (d.status !== 'pending') return c.json({ error: `DRIFT_ALREADY_DECIDED:${d.status}` }, 409);

    if (decision === 'reject') {
      const decided = await coordinator.decideDrift({ driftId, workspaceId, decision: 'reject' });
      return c.json({ ok: true, drift: toDriftSummary(decided), workspace: buildWorkspace(c.req.url) });
    }

    const ownerToken = engine.getOwnerSessionToken();
    const approval = engine.approvePriceDrift(ownerToken, d.mandateId, d.orderId);
    const mandate = engine.snapshot().mapaes[d.mandateId];
    if (!mandate?.proxyToken) throw new Error('MANDATE_INACTIVE');
    const receipt = await engine.payWithProxyToken({
      orderId: d.orderId,
      proxyToken: mandate.proxyToken,
      driftApprovalId: approval.approvalId,
    });
    if (receipt.decision === 'settled' || receipt.decision === 'auto_settled') {
      store.recordConnectionCall(mandate.assistantName);
    }
    const decided = await coordinator.decideDrift({
      driftId,
      workspaceId,
      decision: 'approve',
      driftApprovalId: approval.approvalId,
      receiptId: receipt.receiptId,
      receiptDecision: receipt.decision,
    });
    return c.json({
      ok: true,
      drift: toDriftSummary(decided),
      driftApprovalId: approval.approvalId,
      receipt,
      workspace: buildWorkspace(c.req.url),
    });
  });

  app.get('/api/v1/approve/:requestId', async (c) => {
    const requestId = c.req.param('requestId');
    const r = REQUEST_ID_PARAM_RE.test(requestId) ? await coordinator.getApprovalRequest({ requestId }) : null;
    if (!r) return c.json({ error: 'APPROVAL_REQUEST_NOT_FOUND' }, 404);
    // Mint or reuse HttpOnly SameSite=Strict browser approval CSRF token so interactive browsers can decide
    // default-workspace requests while bare cookieless agent POSTs are rejected with 401.
    const existingCsrf = parseCookie(c.req.header('Cookie'), 'mapae_approve_csrf', /^[a-f0-9]{32}$/);
    const approvalCsrf = existingCsrf ?? randomHex(16);
    const secure = new URL(c.req.url).protocol === 'https:' ? '; Secure' : '';
    c.header(
      'Set-Cookie',
      `mapae_approve_csrf=${approvalCsrf}; Path=/api/v1/approve; Max-Age=1800; HttpOnly; SameSite=Strict${secure}`,
    );
    return c.json({ request: toApprovalSummary(r, onchain), approvalCsrf });
  });

  app.post('/api/v1/approve/:requestId/decision', async (c) => {
    const requestId = c.req.param('requestId');
    if (!REQUEST_ID_PARAM_RE.test(requestId)) return c.json({ error: 'APPROVAL_REQUEST_NOT_FOUND' }, 404);
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const decision = body.decision;
    if (decision !== 'approve' && decision !== 'reject') throw new Error('INVALID_DECISION');
    requireOwnerCredential(c);

    const pre = await coordinator.getApprovalRequest({ requestId });
    if (!pre) return c.json({ error: 'APPROVAL_REQUEST_NOT_FOUND' }, 404);
    if (pre.sourceWorkspaceId !== 'default' && pre.sourceWorkspaceId !== workspaceId) {
      return c.json({ error: 'APPROVAL_WORKSPACE_MISMATCH' }, 403);
    }

    if (decision === 'reject') {
      const rejected = await coordinator.rejectApproval({ requestId });
      return c.json({ ok: true, request: toApprovalSummary(rejected, onchain) });
    }

    // Validate every owner override BEFORE claiming the request — cap/TTL may tighten, never escalate above request!
    const hskIssueTxHash = normalizeOptionalTxHash(body.hskIssueTxHash);
    const ownerWalletAddress = normalizeOptionalAddress(body.ownerWalletAddress);
    if (engine.mode === 'LIVE' && (pre.sourceWorkspaceId === 'default' || !ownerWalletAddress)) {
      return c.json({ error: 'LIVE_OWNER_WALLET_REQUIRED' }, 403);
    }
    const ttlOverride = body.ttlHours !== undefined ? Number(body.ttlHours) : undefined;
    if (ttlOverride !== undefined && (!Number.isSafeInteger(ttlOverride) || ttlOverride < 1 || ttlOverride > 720)) {
      throw new Error('INVALID_TTL');
    }
    if (ttlOverride !== undefined && ttlOverride > pre.ttlHours) {
      return c.json({ error: 'INVALID_TTL_EXCEEDS_REQUEST' }, 400);
    }
    const budgetOverride =
      body.capUsd !== undefined
        ? buildUsdToKrw(Number(body.capUsd))
        : body.budgetKrw !== undefined
          ? Number(body.budgetKrw)
          : undefined;
    if (budgetOverride !== undefined && (!Number.isSafeInteger(budgetOverride) || budgetOverride <= 0)) {
      throw new Error('INVALID_BUDGET_KRW');
    }
    if (budgetOverride !== undefined && budgetOverride > pre.budgetKrw) {
      return c.json({ error: 'INVALID_BUDGET_EXCEEDS_REQUEST' }, 400);
    }

    const claimed = await coordinator.claimApproval({ requestId, approvedWorkspaceId: workspaceId });
    let record;
    try {
      const ownerToken = engine.getOwnerSessionToken();
      const local = engine.snapshot().mapaes[claimed.mandateId];
      if (
        claimed.sourceWorkspaceId === workspaceId &&
        local?.status === 'pending_approval' &&
        local.requestId === requestId &&
        ttlOverride === undefined
      ) {
        record = engine.approveMapae(ownerToken, local.mandateId, budgetOverride);
        engine.attachPassMetadata(local.mandateId, { requestId, hskIssueTxHash, ownerWalletAddress });
      } else {
        record = engine.issueApprovedMandate({
          assistantName: claimed.assistantName,
          task: claimed.task,
          category: claimed.category,
          allowedCategories: claimed.allowedCategories,
          budgetKrw: budgetOverride ?? claimed.budgetKrw,
          ttlHours: ttlOverride ?? claimed.ttlHours,
          disposablePassAddress: claimed.disposablePassAddress || null,
          passSalt: requestId,
          requestId,
          hskIssueTxHash,
          ownerWalletAddress,
        });
      }
      store.recordMandateMeta(record.mandateId, { assistantName: record.assistantName });
      store.recordConnectionCall(record.assistantName);
    } catch (err) {
      await coordinator.releaseApproval({ requestId });
      throw err;
    }

    let finalized: ApprovalRequestRecord;
    try {
      finalized = await coordinator.finalizeApproval({
        requestId,
        approvedWorkspaceId: workspaceId,
        mandateId: record.mandateId,
        proxyToken: record.proxyToken!,
        hskIssueTxHash: record.hskIssueTxHash ?? null,
        ownerWalletAddress: record.ownerWalletAddress ?? null,
        approvedBudgetKrw: record.budgetKrw,
        approvedCapUsd: Number((Number(record.budgetUsdcMicros) / 1_000_000).toFixed(2)),
        mandateExpiresAt: record.expiresAt,
      });
    } catch (err) {
      // Never leave a live, un-indexed pass behind if the global claim was lost
      engine.revokeAndPropagate(engine.getOwnerSessionToken(), record.mandateId);
      throw err;
    }

    // Browser receives the public pass view + workspace; ONLY the pollToken holder can fetch mpt_ via mapae_poll_approval
    return c.json({
      ok: true,
      request: toApprovalSummary(finalized, onchain),
      mapae: toPublicMapaeView(record),
      workspace: hasOwnerCredential(c) ? buildWorkspace(c.req.url) : undefined,
    });
  });

  // ---------------- Cross-device pairing (create; claim is handled by the edge gateway) ----------------

  app.post('/api/v1/pair/create', async (c) => {
    requireOwnerCredential(c);
    const origin = resolveOrigin(c.req.url);
    const pairing = await coordinator.createPairing({ workspaceId, ownerCookieSecret: ensureOwnerCookieSecret() });
    return c.json(
      { code: pairing.code, pairUrl: `${origin}/pair/${pairing.code}`, expiresAt: pairing.expiresAt },
      201,
    );
  });

  // ---------------- 1-time wallet SIWE nonce (verify is handled by the edge gateway) ----------------

  app.post('/api/v1/auth/wallet-siwe/nonce', async (c) => {
    const url = new URL(c.req.url);
    const { nonce, expiresAt } = await coordinator.createSiweNonce();
    return c.json({
      nonce,
      expiresAt,
      domain: url.host,
      uri: url.origin,
      chainId: onchain.chainId,
      statement: 'Sign in to Mapae with a 1-time wallet signature. No transaction, no gas, no approval.',
      messageTemplate:
        `${url.host} wants you to sign in with your Ethereum account:\n{address}\n\n` +
        'Sign in to Mapae with a 1-time wallet signature. No transaction, no gas, no approval.\n\n' +
        `URI: ${url.origin}\nVersion: 1\nChain ID: ${onchain.chainId}\nNonce: ${nonce}\nIssued At: {issuedAt}`,
    });
  });

  // ---------------- OAuth 2.1 Authorization Server (RFC 8414 / 7591 / 7636 / 8707) ----------------

  app.get(PROTECTED_RESOURCE_METADATA_PATH, (c) => c.json(buildProtectedResourceMetadata(resolveOrigin(c.req.url))));
  app.get('/.well-known/oauth-authorization-server', (c) =>
    c.json(buildAuthorizationServerMetadata(resolveOrigin(c.req.url))),
  );

  app.post('/oauth/register', async (c) => {
    let body: Record<string, unknown>;
    try {
      body = (await c.req.json()) as Record<string, unknown>;
    } catch {
      return c.json({ error: 'invalid_client_metadata', error_description: 'JSON body required' }, 400);
    }
    const redirectUris = body.redirect_uris;
    if (
      !Array.isArray(redirectUris) ||
      redirectUris.length === 0 ||
      redirectUris.length > 10 ||
      !redirectUris.every((u) => isAllowedRedirectUri(u))
    ) {
      return c.json(
        {
          error: 'invalid_redirect_uri',
          error_description: 'redirect_uris must be https (or http loopback) absolute URIs without fragments',
        },
        400,
      );
    }
    if (body.token_endpoint_auth_method !== undefined && body.token_endpoint_auth_method !== 'none') {
      return c.json(
        { error: 'invalid_client_metadata', error_description: 'Only public clients (token_endpoint_auth_method=none) are supported' },
        400,
      );
    }
    const clientName =
      typeof body.client_name === 'string' && body.client_name.trim() ? body.client_name.trim() : 'MCP Client';
    const client = await coordinator.registerOAuthClient({ clientName, redirectUris: redirectUris as string[] });
    return c.json(
      {
        client_id: client.clientId,
        client_id_issued_at: Math.floor(Date.parse(client.createdAt) / 1000),
        client_name: client.clientName,
        redirect_uris: client.redirectUris,
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
        scope: OAUTH_SCOPE,
      },
      201,
    );
  });

  type AuthorizeValidation =
    | { ok: true; params: AuthorizeParams; clientName: string }
    | { ok: false; response: Response };

  const validateAuthorize = async (c: Context, raw: Record<string, string | undefined>): Promise<AuthorizeValidation> => {
    const origin = resolveOrigin(c.req.url);
    const htmlError = (msg: string): AuthorizeValidation => ({
      ok: false,
      response: new Response(renderOAuthErrorPage(msg), {
        status: 400,
        headers: { 'Content-Type': 'text/html; charset=utf-8', ...CONSENT_SECURITY_HEADERS },
      }),
    });
    const clientId = raw.client_id ?? '';
    const redirectUri = raw.redirect_uri ?? '';
    const client = await coordinator.getOAuthClient({ clientId });
    if (!client) return htmlError('Unknown client_id. Register the client via /oauth/register first.');
    if (!client.redirectUris.includes(redirectUri)) {
      return htmlError('redirect_uri does not exactly match a registered redirect URI.');
    }
    const state = raw.state ?? '';
    const redirectError = (error: string, description: string): AuthorizeValidation => ({
      ok: false,
      response: c.redirect(
        buildRedirect(redirectUri, { error, error_description: description, state, iss: origin }),
        302,
      ),
    });
    if ((raw.response_type ?? 'code') !== 'code') return redirectError('unsupported_response_type', 'response_type must be code');
    if (!raw.code_challenge || !PKCE_CHALLENGE_RE.test(raw.code_challenge)) {
      return redirectError('invalid_request', 'code_challenge (PKCE S256) is required');
    }
    if (raw.code_challenge_method !== 'S256') {
      return redirectError('invalid_request', 'code_challenge_method must be S256');
    }
    const resource = normalizeResource(origin, raw.resource);
    if (!resource) return redirectError('invalid_target', 'resource must be this Mapae MCP endpoint');
    const requestedScopes = (raw.scope ?? OAUTH_SCOPE).split(/\s+/).filter(Boolean);
    if (requestedScopes.some((sc) => sc !== OAUTH_SCOPE)) {
      return redirectError('invalid_scope', `Only ${OAUTH_SCOPE} is supported`);
    }
    if (state.length > 512) return redirectError('invalid_request', 'state too long');
    return {
      ok: true,
      clientName: client.clientName,
      params: {
        clientId,
        redirectUri,
        codeChallenge: raw.code_challenge,
        codeChallengeMethod: 'S256',
        state,
        resource,
        scope: OAUTH_SCOPE,
      },
    };
  };

  app.get('/oauth/authorize', async (c) => {
    const v = await validateAuthorize(c, c.req.query());
    if (!v.ok) return v.response;
    const csrf = randomHex(16);
    const secure = new URL(c.req.url).protocol === 'https:' ? '; Secure' : '';
    const html = renderConsentPage({
      clientName: v.clientName,
      params: v.params,
      csrf,
      workspaceLabel: workspaceId === 'default' ? 'A new private Mapae workspace will be created' : workspaceId,
      redirectHost: new URL(v.params.redirectUri).host,
    });
    return new Response(html, {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        ...CONSENT_SECURITY_HEADERS,
        'Set-Cookie': `${OAUTH_CSRF_COOKIE}=${csrf}; Path=/oauth; HttpOnly; SameSite=Strict; Max-Age=600${secure}`,
      },
    });
  });

  app.post('/oauth/authorize/approve', async (c) => {
    const form = await c.req.parseBody();
    const raw: Record<string, string | undefined> = {};
    for (const [k, v] of Object.entries(form)) {
      if (typeof v === 'string') raw[k] = v;
    }
    const csrfCookie = parseCookie(c.req.header('Cookie'), OAUTH_CSRF_COOKIE, /^[a-f0-9]{32}$/);
    if (!csrfCookie || !timingSafeStringEqual(csrfCookie, raw.csrf_token)) {
      return new Response(renderOAuthErrorPage('Consent form expired or CSRF check failed. Restart the connection.'), {
        status: 403,
        headers: { 'Content-Type': 'text/html; charset=utf-8', ...CONSENT_SECURITY_HEADERS },
      });
    }
    const v = await validateAuthorize(c, { ...raw, response_type: 'code' });
    if (!v.ok) return v.response;
    const origin = resolveOrigin(c.req.url);
    if (raw.action !== 'approve') {
      return c.redirect(
        buildRedirect(v.params.redirectUri, {
          error: 'access_denied',
          error_description: 'The user denied the request',
          state: v.params.state,
          iss: origin,
        }),
        302,
      );
    }
    requireOwnerCredential(c);
    const { code } = await coordinator.createAuthCode({
      clientId: v.params.clientId,
      redirectUri: v.params.redirectUri,
      codeChallenge: v.params.codeChallenge,
      resource: v.params.resource,
      scopes: [OAUTH_SCOPE],
      workspaceId,
      accountLabel: `Mapae workspace ${workspaceId}`,
    });
    store.recordConnectionCall(v.clientName);
    return c.redirect(buildRedirect(v.params.redirectUri, { code, state: v.params.state, iss: origin }), 302);
  });

  app.post('/oauth/token', async (c) => {
    const origin = resolveOrigin(c.req.url);
    const contentType = c.req.header('Content-Type') ?? '';
    let params: Record<string, string> = {};
    try {
      if (contentType.includes('application/json')) {
        const json = (await c.req.json()) as Record<string, unknown>;
        for (const [k, v] of Object.entries(json)) if (typeof v === 'string') params[k] = v;
      } else {
        const form = await c.req.parseBody();
        for (const [k, v] of Object.entries(form)) if (typeof v === 'string') params[k] = v;
      }
    } catch {
      params = {};
    }
    const oauthError = (error: string, description: string, status: 400 | 401 = 400) =>
      c.json({ error, error_description: description }, status, { Pragma: 'no-cache' });

    const clientId = params.client_id ?? '';
    const client = await coordinator.getOAuthClient({ clientId });
    if (!client) return oauthError('invalid_client', 'Unknown client_id', 401);

    let resource: string | null = null;
    if (params.resource !== undefined) {
      resource = normalizeResource(origin, params.resource);
      if (!resource) return oauthError('invalid_target', 'Unknown resource');
    }

    try {
      if (params.grant_type === 'authorization_code') {
        const verifier = params.code_verifier ?? '';
        if (!PKCE_VERIFIER_RE.test(verifier)) return oauthError('invalid_grant', 'code_verifier is required (43-128 chars)');
        const pair = await coordinator.exchangeAuthCode({
          code: params.code ?? '',
          clientId,
          redirectUri: params.redirect_uri ?? '',
          codeVerifierChallenge: await sha256Base64Url(verifier),
          resource,
        });
        const { workspaceId: _ws, ...tokens } = pair;
        return c.json(tokens, 200, { Pragma: 'no-cache' });
      }
      if (params.grant_type === 'refresh_token') {
        const pair = await coordinator.refreshOAuthToken({
          refreshToken: params.refresh_token ?? '',
          clientId,
          resource,
        });
        const { workspaceId: _ws, ...tokens } = pair;
        return c.json(tokens, 200, { Pragma: 'no-cache' });
      }
      return oauthError('unsupported_grant_type', 'Use authorization_code or refresh_token');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'invalid_grant';
      if (msg === 'invalid_target') return oauthError('invalid_target', 'resource does not match the authorized resource');
      return oauthError('invalid_grant', 'Authorization grant is invalid, expired, already used, or PKCE verification failed');
    }
  });

  // Plugin & Commercial AI Assistant Discovery Endpoints (origin-aware)
  app.get('/plugin/SKILL.md', (c) => {
    return new Response(buildSkillMarkdown(resolveOrigin(c.req.url)), {
      status: 200,
      headers: { 'Content-Type': 'text/markdown; charset=utf-8' },
    });
  });

  app.get('/plugin/manifest.json', (c) => {
    return c.json(buildPluginManifest(resolveOrigin(c.req.url)));
  });

  app.get('/plugin/openapi.json', (c) => {
    return c.json(buildOpenApiSpec(resolveOrigin(c.req.url)));
  });

  app.get('/.well-known/ai-plugin.json', (c) => {
    return c.json(buildAiPluginJson(resolveOrigin(c.req.url)));
  });

  // Cloud MCP OAuth discovery (RFC 9728 / 8414) must receive 404 JSON — never SPA HTML 200
  app.all('/.well-known/*', (c) => {
    return c.json({ error: 'not_found' }, 404);
  });

  // Merchant A: ReviewPulse HTTP 402 Paid Data API (strict SKU binding + same-mandate idempotent retry recovery)
  app.get('/merchants/reviewpulse/:sku', async (c) => {
    const sku = c.req.param('sku');
    const matchedItem = DEMO_MERCHANTS.reviewpulse.items.find((item) => item.sku === sku);
    if (!matchedItem) {
      return c.json({ error: 'UNKNOWN_SKU', sku }, 404);
    }

    const proxyToken = c.req.header('X-Mapae-Token');
    const existingOrderId = c.req.query('orderId') ?? c.req.header('X-Mapae-Order-Id');
    const snapBefore = engine.snapshot();

    // Paid HTTP 402 requests MUST reference an existing 402 challenge orderId so network retries can NEVER double-charge
    if (proxyToken && !existingOrderId) {
      return c.json(
        {
          error: 'ORDER_ID_REQUIRED',
          instruction:
            'Request this endpoint without X-Mapae-Token first to obtain a 402 challenge orderId, then retry with X-Mapae-Order-Id and X-Mapae-Token',
        },
        400,
      );
    }

    let quote;
    if (existingOrderId) {
      const existingQuote = snapBefore.quotes[existingOrderId];
      if (!existingQuote) {
        return c.json({ error: 'QUOTE_NOT_FOUND', orderId: existingOrderId }, 404);
      }
      if (existingQuote.merchantId !== 'reviewpulse' || existingQuote.itemSummary !== matchedItem.title) {
        return c.json(
          { error: 'QUOTE_SKU_MISMATCH', orderId: existingOrderId, expectedSku: sku },
          400,
        );
      }
      quote = existingQuote;
    } else {
      quote = await engine.createQuote({ merchantId: 'reviewpulse', sku });
    }

    if (!proxyToken) {
      return c.json(
        {
          error: 'PAYMENT_REQUIRED',
          protocol: 'HSP-x402',
          quote,
          instruction: `Retry with X-Mapae-Token and X-Mapae-Order-Id: ${quote.orderId} or settle via mapae_pay MCP tool`,
        },
        402,
      );
    }

    const payloadData = {
      topPick: 'HomeCraft Low-Noise Humidifier 4.2L',
      rating: 4.8,
      nightNoiseDb: 28.4,
      priceUsd: 100.08,
      priceKrw: 139_000,
    };

    // Idempotent retry recovery: if this exact orderId was already settled by the SAME mandate, return cached receipt + data
    if (existingOrderId && snapBefore.consumedOrders[quote.orderId]) {
      const callerMandateId = snapBefore.tokenToMandate[proxyToken];
      const settledReceipt = snapBefore.receipts.find(
        (r) =>
          r.orderId === quote.orderId &&
          (r.decision === 'settled' || r.decision === 'auto_settled'),
      );
      if (callerMandateId && settledReceipt && settledReceipt.mandateId === callerMandateId) {
        return c.json({
          ok: true,
          idempotentRetry: true,
          sku,
          receipt: settledReceipt,
          data: payloadData,
        });
      }
    }

    const receipt = await engine.payWithProxyToken({ orderId: quote.orderId, proxyToken });
    const m = engine.snapshot().mapaes[receipt.mandateId];
    if (m) store.recordConnectionCall(m.assistantName);
    if (receipt.decision !== 'settled' && receipt.decision !== 'auto_settled') {
      return c.json({ error: receipt.decision, receipt }, 402);
    }

    return c.json({
      ok: true,
      sku,
      receipt,
      data: payloadData,
    });
  });

  // Merchant B: HomeCraft Store HTML Checkout + server-side price mutation hook (SANDBOX only)
  app.get('/merchants/homecraft/checkout', (c) => {
    return c.html(renderPayWithMapaeCheckoutHtml(''));
  });

  app.post('/merchants/homecraft/update-price', async (c) => {
    if (!allowPriceMutationHook) {
      return c.json({ error: 'PRICE_MUTATION_DISABLED' }, 403);
    }
    requireOwnerCredential(c);
    engine.verifyOwnerSession(c.req.header('X-Mapae-Owner-Session'));
    const body = await c.req.json();
    const quote = engine.simulateMerchantPriceChange(String(body.orderId), Number(body.newAmountKrw));
    await coordinator.indexQuote({ workspaceId, quote });
    return c.json({ quote });
  });

  app.onError((err, c) => {
    const msg = err.message || 'INTERNAL_ERROR';
    if (err instanceof CoordinatorError) {
      return c.json({ error: msg }, err.status as 400);
    }
    const status =
      msg === 'OWNER_AUTH_REQUIRED' ||
      msg === 'OWNER_CREDENTIAL_REQUIRED' ||
      msg.startsWith('UNAUTHORIZED')
        ? 401
        : msg === 'PRICE_MUTATION_SANDBOX_ONLY' || msg === 'PRICE_MUTATION_MERCHANT_FORBIDDEN'
          ? 403
          : msg === 'QUOTE_NOT_FOUND' || msg === 'UNKNOWN_SKU'
            ? 404
            : msg === 'OPERATION_IN_FLIGHT'
              ? 409
              : 400;
    return c.json({ error: msg }, status);
  });

  return app;
}

export interface WorkspaceRuntimeConfig {
  network: 'testnet' | 'mainnet';
  mode: SettlementMode;
  hspMcpUrl: string;
  hspAppKey?: string;
  hspAppSecret?: string;
  signerPrivateKey: Hex;
  passVaultSecret: string;
  registryAddress: string | null;
  mirrorAddress: string | null;
  enforceOwnerCookie: boolean;
  allowPriceMutationHook: boolean;
  coordinator: CoordinatorApi;
}

export interface WorkspaceRuntime {
  engine: MapaeEngine;
  workspaceStore: WorkspaceStore;
  app: Hono;
}

/** Resolve persisted (or fresh) engine + workspace states exactly like the production Signer DO. */
export function prepareWorkspaceStates(
  mode: SettlementMode,
  persistedEngine: MapaeEngineState | undefined,
  persistedWorkspace: WorkspaceStoreState | undefined,
  bootstrapOwnerSecret?: string,
): { engineState: MapaeEngineState; workspaceState: WorkspaceStoreState; needsPersist: boolean } {
  let engineState = persistedEngine;
  let workspaceState = persistedWorkspace;
  let needsPersist = false;
  if (!engineState || !workspaceState) {
    if (mode === 'LIVE') {
      engineState = engineState ?? createEmptyState();
      workspaceState = workspaceState ?? createEmptyWorkspaceStoreState('LIVE');
    } else {
      const seeded = createSeededEngineAndWorkspace(engineState?.ownerSessionToken);
      engineState = engineState ?? seeded.engineState;
      workspaceState = workspaceState ?? seeded.workspaceState;
    }
    needsPersist = true;
  }
  if (!workspaceState.ownerCookieSecret) {
    workspaceState.ownerCookieSecret = bootstrapOwnerSecret ?? `ownc_${randomHex(16)}`;
    needsPersist = true;
  }
  return { engineState, workspaceState, needsPersist };
}

/** Build one per-workspace runtime (engine + wallet policy hooks + Hono app). Shared by the DO and the Vitest cluster. */
export function createWorkspaceRuntime(
  cfg: WorkspaceRuntimeConfig,
  workspaceId: string,
  engineState: MapaeEngineState,
  workspaceState: WorkspaceStoreState,
): WorkspaceRuntime {
  const chainId = cfg.network === 'mainnet' ? CHAINS.hskMainnet.chainId : CHAINS.hskTestnet.chainId;
  const hsp = new HspAdapter({
    mode: cfg.mode,
    mcpUrl: cfg.hspMcpUrl,
    appKey: cfg.hspAppKey,
    appSecret: cfg.hspAppSecret,
    signerPrivateKey: cfg.signerPrivateKey,
    chainId,
  });
  const wsStore = new WorkspaceStore(workspaceState);
  const engine = new MapaeEngine(
    hsp,
    engineState,
    {
      reservePayment: ({ mandateId, quote, amountUsd }) =>
        wsStore.reserveWalletPayment(mandateId, quote.merchantId, quote.merchantName, quote.category, amountUsd),
      commitPayment: ({ mandateId, reservedUsd, settledUsd }) =>
        wsStore.commitWalletPayment(mandateId, reservedUsd, settledUsd),
      releasePayment: ({ mandateId, reservedUsd }) => wsStore.releaseWalletPayment(mandateId, reservedUsd),
    },
    { passVaultSecret: cfg.passVaultSecret },
  );
  const app = createAppWithEngine(engine, cfg.network, {
    workspaceStore: wsStore,
    workspaceId,
    registryAddress: cfg.registryAddress,
    mirrorAddress: cfg.mirrorAddress,
    enforceOwnerCookie: cfg.enforceOwnerCookie,
    allowPriceMutationHook: cfg.allowPriceMutationHook,
    coordinator: cfg.coordinator,
  });
  return { engine, workspaceStore: wsStore, app };
}

export function derivePassVaultSecret(env: Pick<WorkerEnv, 'MAPAE_PASS_VAULT_SECRET' | 'HSP_SIGNER_PRIVATE_KEY'>): string {
  if (env.MAPAE_PASS_VAULT_SECRET) return env.MAPAE_PASS_VAULT_SECRET;
  return deterministicBytes32(`mapae-pass-vault:v1:${env.HSP_SIGNER_PRIVATE_KEY ?? SANDBOX_FALLBACK_KEY}`);
}

function runtimeConfigFromEnv(env: WorkerEnv, coordinator: CoordinatorApi): WorkspaceRuntimeConfig {
  const network = env.MAPAE_NETWORK === 'mainnet' ? 'mainnet' : 'testnet';
  const mode: SettlementMode = env.HSP_MODE === 'live' ? 'LIVE' : 'SANDBOX';
  return {
    network,
    mode,
    hspMcpUrl: env.HSP_MCP_URL ?? 'https://mcp-qa.hashkeymerchant.com/',
    hspAppKey: env.HSP_APP_KEY,
    hspAppSecret: env.HSP_APP_SECRET,
    signerPrivateKey: (env.HSP_SIGNER_PRIVATE_KEY as Hex | undefined) ?? SANDBOX_FALLBACK_KEY,
    passVaultSecret: derivePassVaultSecret(env),
    registryAddress: env.MAPAE_REGISTRY_ADDRESS ?? null,
    mirrorAddress: env.MAPAE_MIRROR_ADDRESS ?? null,
    enforceOwnerCookie: true,
    allowPriceMutationHook: env.ENABLE_TEST_PRICE_MUTATION === 'true',
    coordinator,
  };
}

/**
 * Isolated Signer & Policy Durable Object (Per-Workspace Credential Proxy boundary on Cloudflare Workers).
 * Namespaces storage by (mode, network) and NEVER seeds sandbox fixtures in LIVE mode.
 * The singleton instance named `global:coordinator:v2` additionally serves Global Coordinator RPC
 * (X-Mapae-Coordinator: 1) from its own storage — same class, same binding, zero DO migrations.
 */
export class MapaeSignerDO implements DurableObject {
  private readonly state: DurableObjectState;
  private readonly env: WorkerEnv;
  private engine: MapaeEngine | null = null;
  private workspaceStore: WorkspaceStore | null = null;
  private app: Hono | null = null;
  private storagePrefix = '';
  private coordinator: MapaeCoordinator | null = null;

  constructor(state: DurableObjectState, env: WorkerEnv) {
    this.state = state;
    this.env = env;
  }

  private async ensureInitialized(
    workspaceId: string,
    bootstrapOwnerSecret?: string,
  ): Promise<WorkspaceRuntime> {
    if (this.engine && this.workspaceStore && this.app) {
      return { engine: this.engine, workspaceStore: this.workspaceStore, app: this.app };
    }

    await this.state.blockConcurrencyWhile(async () => {
      if (this.engine && this.workspaceStore && this.app) return;

      const network = this.env.MAPAE_NETWORK === 'mainnet' ? 'mainnet' : 'testnet';
      const mode: SettlementMode = this.env.HSP_MODE === 'live' ? 'LIVE' : 'SANDBOX';
      this.storagePrefix = `${mode}:${network}:`;

      if (mode === 'LIVE' && !this.env.HSP_SIGNER_PRIVATE_KEY) {
        throw new Error('HSP_SIGNER_PRIVATE_KEY is required in LIVE mode (fail-closed)');
      }

      const engineKey = `${this.storagePrefix}engine_state`;
      const wsKey = `${this.storagePrefix}workspace_state`;

      const prepared = prepareWorkspaceStates(
        mode,
        await this.state.storage.get<MapaeEngineState>(engineKey),
        await this.state.storage.get<WorkspaceStoreState>(wsKey),
        bootstrapOwnerSecret,
      );

      if (prepared.needsPersist) {
        await Promise.all([
          this.state.storage.put(engineKey, prepared.engineState),
          this.state.storage.put(wsKey, prepared.workspaceState),
        ]);
      }

      const coordinatorClient = this.env.MAPAE_SIGNER
        ? createDurableCoordinatorClient(this.env.MAPAE_SIGNER)
        : createMemoryCoordinator();
      const runtime = createWorkspaceRuntime(
        runtimeConfigFromEnv(this.env, coordinatorClient),
        workspaceId,
        prepared.engineState,
        prepared.workspaceState,
      );
      this.workspaceStore = runtime.workspaceStore;
      this.engine = runtime.engine;
      this.app = runtime.app;
    });

    return { engine: this.engine!, workspaceStore: this.workspaceStore!, app: this.app! };
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get(COORDINATOR_HEADER) === '1') {
      if (!this.coordinator) {
        this.coordinator = new MapaeCoordinator(new DurableCoordinatorStorage(this.state.storage));
      }
      return handleCoordinatorRpc(this.coordinator, request);
    }

    const workspaceId = request.headers.get(INTERNAL_WS_HEADER) || 'default';
    const bootstrapOwnerSecret = request.headers.get(INTERNAL_BOOTSTRAP_OWNER_HEADER) || undefined;
    const { engine, workspaceStore, app } = await this.ensureInitialized(
      workspaceId,
      bootstrapOwnerSecret,
    );
    const response = await app.fetch(request);

    const engineDirty = engine.consumeDirtyFlag();
    const workspaceDirty = workspaceStore.consumeDirtyFlag();
    if (engineDirty || workspaceDirty) {
      const writes: Promise<void>[] = [];
      if (engineDirty) {
        writes.push(this.state.storage.put(`${this.storagePrefix}engine_state`, engine.snapshot()));
      }
      if (workspaceDirty) {
        writes.push(this.state.storage.put(`${this.storagePrefix}workspace_state`, workspaceStore.snapshot()));
      }
      await Promise.all(writes);
    }
    return response;
  }
}

export function workspaceDoName(env: WorkerEnv, workspaceId: string): string {
  const modeTag = env.HSP_MODE === 'live' ? 'LIVE' : 'SANDBOX';
  const netTag = env.MAPAE_NETWORK === 'mainnet' ? 'mainnet' : 'testnet';
  return `${modeTag}:${netTag}:${workspaceId}`;
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    if (env.MAPAE_SIGNER) {
      const ns = env.MAPAE_SIGNER;
      const res = await handleGatewayRequest(request, {
        coordinator: createDurableCoordinatorClient(ns),
        forward: (workspaceId, forwardedRequest, bootstrapOwnerSecret) => {
          const stub = ns.get(ns.idFromName(workspaceDoName(env, workspaceId)));
          const headers = new Headers(forwardedRequest.headers);
          // Internal routing headers are always (re)written by the gateway, never trusted from clients
          headers.delete(INTERNAL_WS_HEADER);
          headers.delete(INTERNAL_BOOTSTRAP_OWNER_HEADER);
          headers.delete(COORDINATOR_HEADER);
          headers.set(INTERNAL_WS_HEADER, workspaceId);
          if (bootstrapOwnerSecret) headers.set(INTERNAL_BOOTSTRAP_OWNER_HEADER, bootstrapOwnerSecret);
          return stub.fetch(new Request(forwardedRequest, { headers }));
        },
      });
      if (res) return res;
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response('Mapae Worker running. Mount /api/v1/health or /mcp.', { status: 200 });
  },
};
