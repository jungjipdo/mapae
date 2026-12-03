import { Hono } from 'hono';
import { cors } from 'hono/cors';
import type { Hex } from 'viem';
import { CHAINS, type SettlementMode } from '@mapae/shared';
import { randomHex } from './crypto.js';
import { createEmptyState, MapaeEngine, type MapaeEngineState } from './engine.js';
import { HspAdapter } from './hsp-adapter.js';
import { handleMcpRpc, MAPAE_MCP_TOOLS, type JsonRpcRequest } from './mcp-server.js';
import { DEMO_MERCHANTS, renderPayWithMapaeCheckoutHtml } from './merchants.js';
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
  MAPAE_REGISTRY_ADDRESS?: string;
  MAPAE_MIRROR_ADDRESS?: string;
  ENABLE_TEST_PRICE_MUTATION?: string;
  MAPAE_SIGNER?: DurableObjectNamespace;
  ASSETS?: Fetcher;
}

// Deterministic Anvil test signer key allowed strictly in SANDBOX mode (fail-closed in LIVE mode)
const SANDBOX_FALLBACK_KEY =
  '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d' as Hex;

const WORKSPACE_COOKIE = 'mapae_ws';
const OWNER_COOKIE = 'mapae_owner';
const WORKSPACE_ID_RE = /^[a-zA-Z0-9_-]{3,48}$/;
const OWNER_COOKIE_RE = /^ownc_[a-f0-9]{16,64}$/;
const INTERNAL_WS_HEADER = 'X-Mapae-Resolved-Workspace';
const INTERNAL_BOOTSTRAP_OWNER_HEADER = 'X-Mapae-Bootstrap-Owner-Secret';

const ALLOWED_CORS_ORIGINS = new Set(['https://mapae.web-three.net']);

function isAllowedCorsOrigin(origin: string | undefined, requestUrl: string): boolean {
  if (!origin) return false;
  try {
    if (origin === new URL(requestUrl).origin) return true;
    if (ALLOWED_CORS_ORIGINS.has(origin)) return true;
    const parsed = new URL(origin);
    if (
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

function timingSafeStringEqual(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function parseCookie(header: string | null | undefined, name: string, pattern: RegExp): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === name) {
      try {
        const val = decodeURIComponent(rest.join('=').trim());
        return pattern.test(val) ? val : null;
      } catch {
        return null;
      }
    }
  }
  return null;
}

function resolveWorkspaceRouting(request: Request): {
  workspaceId: string;
  bootstrapOwnerSecret?: string;
} {
  const url = new URL(request.url);
  const queryWs = url.searchParams.get('ws');
  if (queryWs && WORKSPACE_ID_RE.test(queryWs)) {
    return { workspaceId: queryWs };
  }
  const headerWs = request.headers.get('X-Mapae-Workspace');
  if (headerWs && WORKSPACE_ID_RE.test(headerWs)) {
    return { workspaceId: headerWs };
  }

  const isOwnerSessionPost = request.method === 'POST' && url.pathname === '/api/v1/owner/session';
  if (isOwnerSessionPost && url.searchParams.get('fresh') === '1') {
    return {
      workspaceId: `ws_${randomHex(8)}`,
      bootstrapOwnerSecret: `ownc_${randomHex(16)}`,
    };
  }

  const cookieWs = parseCookie(request.headers.get('Cookie'), WORKSPACE_COOKIE, WORKSPACE_ID_RE);
  if (cookieWs) {
    return { workspaceId: cookieWs };
  }

  if (isOwnerSessionPost) {
    return {
      workspaceId: `ws_${randomHex(8)}`,
      bootstrapOwnerSecret: `ownc_${randomHex(16)}`,
    };
  }

  return { workspaceId: 'default' };
}

function withOwnerWorkspaceCookies(
  response: Response,
  request: Request,
  workspaceId: string,
  ownerCookieSecret: string,
): Response {
  const url = new URL(request.url);
  const secure = url.protocol === 'https:' ? '; Secure' : '';
  const headers = new Headers(response.headers);
  headers.append(
    'Set-Cookie',
    `${WORKSPACE_COOKIE}=${encodeURIComponent(workspaceId)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800${secure}`,
  );
  headers.append(
    'Set-Cookie',
    `${OWNER_COOKIE}=${encodeURIComponent(ownerCookieSecret)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800${secure}`,
  );
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function resolveOrigin(reqUrl: string): string {
  try {
    return new URL(reqUrl).origin;
  } catch {
    return 'http://127.0.0.1:8787';
  }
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
      ],
      allowMethods: ['GET', 'POST', 'OPTIONS'],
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
    const { engineState, workspaceState } = createSeededEngineAndWorkspace(ownerSession);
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
    return c.json({ quote }, 201);
  });

  app.post('/api/v1/pay', async (c) => {
    const body = await c.req.json();
    const receipt = await engine.payWithProxyToken({
      orderId: String(body.orderId),
      proxyToken: String(body.proxyToken),
      driftApprovalId: body.driftApprovalId ? String(body.driftApprovalId) : undefined,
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
  app.delete('/mcp', () => new Response(null, { status: 204 }));

  app.get('/mcp', (c) => {
    const accept = c.req.header('Accept') ?? '';
    if (accept.includes('text/event-stream')) {
      return new Response(null, { status: 405, headers: { Allow: 'POST' } });
    }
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

  app.post('/mcp', async (c) => {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json(
        { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error: invalid JSON' } },
        400,
      );
    }

    const processSingle = async (item: JsonRpcRequest) => {
      const res = await handleMcpRpc(engine, item);
      if (res.payload && item.method === 'tools/call') {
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
    return c.json({ quote });
  });

  app.onError((err, c) => {
    const msg = err.message || 'INTERNAL_ERROR';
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

/**
 * Isolated Signer & Policy Durable Object (Per-Workspace Credential Proxy boundary on Cloudflare Workers).
 * Namespaces storage by (mode, network) and NEVER seeds sandbox fixtures in LIVE mode.
 */
export class MapaeSignerDO implements DurableObject {
  private readonly state: DurableObjectState;
  private readonly env: WorkerEnv;
  private engine: MapaeEngine | null = null;
  private workspaceStore: WorkspaceStore | null = null;
  private app: Hono | null = null;
  private storagePrefix = '';

  constructor(state: DurableObjectState, env: WorkerEnv) {
    this.state = state;
    this.env = env;
  }

  private async ensureInitialized(
    workspaceId: string,
    bootstrapOwnerSecret?: string,
  ): Promise<{
    engine: MapaeEngine;
    workspaceStore: WorkspaceStore;
    app: Hono;
  }> {
    if (this.engine && this.workspaceStore && this.app) {
      return { engine: this.engine, workspaceStore: this.workspaceStore, app: this.app };
    }

    await this.state.blockConcurrencyWhile(async () => {
      if (this.engine && this.workspaceStore && this.app) return;

      const network = this.env.MAPAE_NETWORK === 'mainnet' ? 'mainnet' : 'testnet';
      const mode: SettlementMode = this.env.HSP_MODE === 'live' ? 'LIVE' : 'SANDBOX';
      const chainId = network === 'mainnet' ? CHAINS.hskMainnet.chainId : CHAINS.hskTestnet.chainId;
      this.storagePrefix = `${mode}:${network}:`;

      if (mode === 'LIVE' && !this.env.HSP_SIGNER_PRIVATE_KEY) {
        throw new Error('HSP_SIGNER_PRIVATE_KEY is required in LIVE mode (fail-closed)');
      }

      const engineKey = `${this.storagePrefix}engine_state`;
      const wsKey = `${this.storagePrefix}workspace_state`;

      let persistedEngine = await this.state.storage.get<MapaeEngineState>(engineKey);
      let persistedWorkspace = await this.state.storage.get<WorkspaceStoreState>(wsKey);
      let needsInitialPersist = false;

      if (!persistedEngine || !persistedWorkspace) {
        if (mode === 'LIVE') {
          persistedEngine = persistedEngine ?? createEmptyState();
          persistedWorkspace = persistedWorkspace ?? createEmptyWorkspaceStoreState();
        } else {
          const seeded = createSeededEngineAndWorkspace(persistedEngine?.ownerSessionToken);
          persistedEngine = persistedEngine ?? seeded.engineState;
          persistedWorkspace = persistedWorkspace ?? seeded.workspaceState;
        }
        needsInitialPersist = true;
      }

      if (!persistedWorkspace.ownerCookieSecret) {
        persistedWorkspace.ownerCookieSecret = bootstrapOwnerSecret ?? `ownc_${randomHex(16)}`;
        needsInitialPersist = true;
      }

      if (needsInitialPersist) {
        await Promise.all([
          this.state.storage.put(engineKey, persistedEngine),
          this.state.storage.put(wsKey, persistedWorkspace),
        ]);
      }

      const hsp = new HspAdapter({
        mode,
        mcpUrl: this.env.HSP_MCP_URL ?? 'https://mcp-qa.hashkeymerchant.com/',
        appKey: this.env.HSP_APP_KEY,
        appSecret: this.env.HSP_APP_SECRET,
        signerPrivateKey: (this.env.HSP_SIGNER_PRIVATE_KEY as Hex | undefined) ?? SANDBOX_FALLBACK_KEY,
        chainId,
      });

      const wsStore = new WorkspaceStore(persistedWorkspace);
      this.workspaceStore = wsStore;
      this.engine = new MapaeEngine(hsp, persistedEngine, {
        reservePayment: ({ mandateId, quote, amountUsd }) =>
          wsStore.reserveWalletPayment(
            mandateId,
            quote.merchantId,
            quote.merchantName,
            quote.category,
            amountUsd,
          ),
        commitPayment: ({ mandateId, reservedUsd, settledUsd }) =>
          wsStore.commitWalletPayment(mandateId, reservedUsd, settledUsd),
        releasePayment: ({ mandateId, reservedUsd }) =>
          wsStore.releaseWalletPayment(mandateId, reservedUsd),
      });
      this.app = createAppWithEngine(this.engine, network, {
        workspaceStore: wsStore,
        workspaceId,
        registryAddress: this.env.MAPAE_REGISTRY_ADDRESS ?? null,
        mirrorAddress: this.env.MAPAE_MIRROR_ADDRESS ?? null,
        enforceOwnerCookie: true,
        allowPriceMutationHook: this.env.ENABLE_TEST_PRICE_MUTATION === 'true',
      });
    });

    return { engine: this.engine!, workspaceStore: this.workspaceStore!, app: this.app! };
  }

  async fetch(request: Request): Promise<Response> {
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

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    const { workspaceId, bootstrapOwnerSecret } = resolveWorkspaceRouting(request);
    const modeTag = env.HSP_MODE === 'live' ? 'LIVE' : 'SANDBOX';
    const netTag = env.MAPAE_NETWORK === 'mainnet' ? 'mainnet' : 'testnet';

    const isDynamicRoute =
      url.pathname.startsWith('/api/') ||
      url.pathname === '/mcp' ||
      url.pathname.startsWith('/merchants/') ||
      url.pathname.startsWith('/plugin/') ||
      url.pathname.startsWith('/.well-known/');

    if (isDynamicRoute && env.MAPAE_SIGNER) {
      const doName = `${modeTag}:${netTag}:${workspaceId}`;
      const id = env.MAPAE_SIGNER.idFromName(doName);
      const stub = env.MAPAE_SIGNER.get(id);
      const forwardedHeaders = new Headers(request.headers);
      // Strip any untrusted client attempts to spoof internal DO routing/bootstrap headers
      forwardedHeaders.delete(INTERNAL_WS_HEADER);
      forwardedHeaders.delete(INTERNAL_BOOTSTRAP_OWNER_HEADER);
      forwardedHeaders.set(INTERNAL_WS_HEADER, workspaceId);
      if (bootstrapOwnerSecret) {
        forwardedHeaders.set(INTERNAL_BOOTSTRAP_OWNER_HEADER, bootstrapOwnerSecret);
      }
      const forwarded = new Request(request, { headers: forwardedHeaders });
      const res = await stub.fetch(forwarded);
      if (bootstrapOwnerSecret && res.ok) {
        return withOwnerWorkspaceCookies(res, request, workspaceId, bootstrapOwnerSecret);
      }
      return res;
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response('Mapae Worker running. Mount /api/v1/health or /mcp.', { status: 200 });
  },
};
