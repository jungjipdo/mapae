#!/usr/bin/env node
/**
 * Full Live HTTPS End-to-End Verification Suite for Mapae.
 * Bootstraps two genuinely isolated browser-style owner workspaces (receiving HttpOnly mapae_ws + mapae_owner cookies),
 * proves strict Agent(?ws=) vs Owner(mapae_owner) auth separation, verifies stdio mapae-mcp -> live HTTPS /mcp,
 * HTTP 402 SKU binding & idempotent retry recovery, 7-step HSP EIP-712, cap block, Merkle close, and DO persistence.
 *
 * Usage: node scripts/verify-live.mjs https://mapae.web-three.net
 */
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rawBase = process.argv[2] || process.env.MAPAE_LIVE_URL;
if (!rawBase) {
  console.error('Usage: node scripts/verify-live.mjs <https://mapae....workers.dev>');
  process.exit(1);
}
const BASE = rawBase.replace(/\/+$/, '');
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SHIM_PATH = path.resolve(__dirname, '../packages/mapae-mcp/bin/mapae-mcp.mjs');

class StdioMcpClient {
  constructor(mcpUrl) {
    this.proc = spawn(process.execPath, [SHIM_PATH], {
      env: { ...process.env, MAPAE_MCP_URL: mcpUrl },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.pending = new Map();
    this.batchWaiters = [];
    this.buf = '';
    this.proc.stdout.setEncoding('utf8');
    this.proc.stdout.on('data', (chunk) => {
      this.buf += chunk;
      let idx;
      while ((idx = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, idx).trim();
        this.buf = this.buf.slice(idx + 1);
        if (!line) continue;
        const msg = JSON.parse(line);
        if (Array.isArray(msg)) {
          const waiter = this.batchWaiters.shift();
          if (waiter) waiter(msg);
          continue;
        }
        const resolver = this.pending.get(msg.id);
        if (resolver) {
          this.pending.delete(msg.id);
          resolver(msg);
        }
      }
    });
    this.nextId = 1;
  }

  notify(method, params) {
    this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, ...(params ? { params } : {}) }) + '\n');
  }

  call(method, params) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`MCP stdio timeout for ${method}`));
      }, 15_000);
      this.pending.set(id, (msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
      this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) }) + '\n');
    });
  }

  callBatch(items) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('MCP stdio batch timeout')), 15_000);
      this.batchWaiters.push((msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
      this.proc.stdin.write(JSON.stringify(items) + '\n');
    });
  }

  close() {
    this.proc.stdin.end();
    this.proc.kill();
  }
}

async function bootstrapOwnerWorkspace() {
  const res = await fetch(`${BASE}/api/v1/owner/session`, { method: 'POST' });
  assert.equal(res.status, 200, `Expected 200 on fresh owner bootstrap, got ${res.status}`);
  const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  const wsCookie = setCookies.find((c) => c.startsWith('mapae_ws='));
  const ownerCookie = setCookies.find((c) => c.startsWith('mapae_owner='));
  assert.ok(wsCookie, 'Missing Set-Cookie: mapae_ws');
  assert.ok(ownerCookie, 'Missing Set-Cookie: mapae_owner');
  assert.ok(ownerCookie.includes('HttpOnly'), 'mapae_owner must be HttpOnly');
  if (BASE.startsWith('https://')) {
    assert.ok(ownerCookie.includes('Secure'), 'mapae_owner must be Secure on HTTPS');
  }
  const cookieHeader = [wsCookie.split(';')[0], ownerCookie.split(';')[0]].join('; ');
  const body = await res.json();
  assert.ok(body.workspaceId?.startsWith('ws_'), `Unexpected workspaceId: ${body.workspaceId}`);
  assert.ok(body.ownerSessionToken?.startsWith('own_'), 'Missing ownerSessionToken');
  return {
    wsId: body.workspaceId,
    ownerSessionToken: body.ownerSessionToken,
    cookieHeader,
  };
}

async function run() {
  console.log(`\n=== Mapae Live Production E2E Verification (${BASE}) ===`);

  // 1. Web + PWA assets + Content-Type checks (including dedicated Android maskable icons)
  for (const [p, mimePart] of [
    ['/', 'text/html'],
    ['/app', 'text/html'],
    ['/manifest.webmanifest', 'manifest'],
    ['/sw.js', 'javascript'],
    ['/icon-192.png', 'image/png'],
    ['/icon-512.png', 'image/png'],
    ['/icon-maskable-192.png', 'image/png'],
    ['/icon-maskable-512.png', 'image/png'],
    ['/apple-touch-icon.png', 'image/png'],
  ]) {
    const r = await fetch(`${BASE}${p}`);
    assert.equal(r.status, 200, `Expected 200 on ${p}, got ${r.status}`);
    const ct = (r.headers.get('content-type') || '').toLowerCase();
    assert.ok(ct.includes(mimePart) || (p.endsWith('.webmanifest') && ct.includes('json')), `Unexpected MIME ${ct} on ${p}`);
  }
  console.log('[1/11] Web SPA + PWA assets + dedicated maskable icons (200 OK & verified MIME) -> PASS');

  // 2. Health, Strict OpenAPI 3.1, Plugin Discovery, Checkout, MCP 405 SSE, Strict CORS
  const healthRes = await fetch(`${BASE}/api/v1/health`);
  assert.equal(healthRes.status, 200);
  assert.equal(healthRes.headers.get('cache-control'), 'no-store');
  const health = await healthRes.json();
  assert.equal(health.ok, true);

  const evilCors = await fetch(`${BASE}/api/v1/health`, {
    headers: { Origin: 'https://evil-attacker.example' },
  });
  assert.equal(evilCors.headers.get('access-control-allow-origin'), null, 'Untrusted origin must not be reflected in CORS');

  const mcpSseGet = await fetch(`${BASE}/mcp`, { headers: { Accept: 'text/event-stream' } });
  assert.equal(mcpSseGet.status, 405, 'GET /mcp with Accept: text/event-stream must return 405');
  assert.equal(mcpSseGet.headers.get('allow'), 'POST');

  const openApi = await (await fetch(`${BASE}/plugin/openapi.json`)).json();
  assert.ok(openApi.components?.securitySchemes?.OwnerSession, 'OpenAPI missing OwnerSession securityScheme');
  assert.ok(openApi.paths['/api/v1/mapae/{id}/approve']?.post?.parameters?.some((p) => p.name === 'id'), 'OpenAPI missing {id} param');

  for (const [p, needle] of [
    ['/api/v1/mcp-info', 'mapae-mcp'],
    ['/mcp', 'mapae-mcp'],
    ['/plugin/SKILL.md', `${BASE}/mcp`],
    ['/plugin/manifest.json', `${BASE}/mcp`],
    ['/.well-known/ai-plugin.json', `${BASE}/mcp`],
    ['/merchants/homecraft/checkout', 'Pay with Mapae'],
  ]) {
    const res = await fetch(`${BASE}${p}`);
    assert.equal(res.status, 200, `Expected 200 on ${p}`);
    assert.ok((await res.text()).includes(needle), `Expected ${p} to contain ${needle}`);
  }
  console.log('[2/11] Health, Strict CORS, MCP 405 SSE, OpenAPI 3.1, Plugin Discovery, Checkout -> PASS');

  // 3. Owner Cookie vs Agent Workspace Selector (?ws=) Security Boundary + Multi-Tenant DO Isolation
  const ownerA = await bootstrapOwnerWorkspace();
  const ownerB = await bootstrapOwnerWorkspace();
  const WS_A = ownerA.wsId;
  const WS_B = ownerB.wsId;
  assert.notEqual(WS_A, WS_B, 'Two fresh browser owners must receive distinct isolated workspaces');
  assert.notEqual(ownerA.ownerSessionToken, ownerB.ownerSessionToken);

  // Untrusted agent carrying ONLY ?ws=WS_A / X-Mapae-Workspace: WS_A (NO mapae_owner cookie!) MUST get 401 on ALL owner endpoints!
  for (const [method, pathUrl] of [
    ['POST', `/api/v1/owner/session?ws=${WS_A}`],
    ['POST', `/api/v1/owner/session?ws=${WS_A}&fresh=1`],
    ['GET', `/api/v1/workspace?ws=${WS_A}`],
    ['GET', `/api/v1/state?ws=${WS_A}`],
    ['GET', `/api/v1/receipts.csv?ws=${WS_A}`],
  ]) {
    const blocked = await fetch(`${BASE}${pathUrl}`, {
      method,
      headers: {
        'X-Mapae-Workspace': WS_A,
        'X-Mapae-Bootstrap-Owner-Secret': 'ownc_00000000000000000000000000000000',
      },
    });
    assert.equal(blocked.status, 401, `Agent without mapae_owner must be rejected with 401 on ${method} ${pathUrl}`);
  }

  // Cross-workspace owner token (B -> A) MUST fail with 401!
  const crossAuth = await fetch(`${BASE}/api/v1/wallets/w-base-reserve/connect`, {
    method: 'POST',
    headers: { 'X-Mapae-Workspace': WS_A, 'X-Mapae-Owner-Session': ownerB.ownerSessionToken },
  });
  assert.equal(crossAuth.status, 401, 'Cross-workspace owner token must be rejected with 401');

  // Test-only price-mutation hook MUST be disabled (403) in public Cloudflare deployment!
  const priceHookBlocked = await fetch(`${BASE}/merchants/homecraft/update-price?ws=${WS_A}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Mapae-Workspace': WS_A },
    body: JSON.stringify({ orderId: 'ord_hsp_c819d', newAmountKrw: 500_000 }),
  });
  assert.equal(priceHookBlocked.status, 403, 'Public deployment must disable /merchants/homecraft/update-price (403)');

  const wsBoot = await (await fetch(`${BASE}/api/v1/workspace`, { headers: { Cookie: ownerA.cookieHeader } })).json();
  assert.equal(wsBoot.workspace.mandates.length, 0, 'Fresh workspace must start clean with 0 fake passes');
  assert.equal(wsBoot.workspace.activities.length, 0, 'Fresh workspace must start clean with 0 fake activities');
  assert.equal(wsBoot.workspace.isSampleData, false, 'Fresh workspace must not be sample data');
  assert.equal(wsBoot.workspace.availablePassAllowanceUsd, 0, 'Fresh workspace allowance must be $0.00');
  assert.equal(wsBoot.workspace.connections.filter((c) => c.status === 'Connected').length, 0, 'Fresh workspace must have 0 connected assistants');
  assert.equal(wsBoot.workspace.connections.reduce((s, c) => s + c.calls24h, 0), 0, 'Fresh workspace must have 0 fake 24h calls');
  assert.equal(wsBoot.workspace.workspaceId, WS_A);
  assert.ok(wsBoot.workspace.connections[0].configSnippet.includes(`${BASE}/mcp?ws=${WS_A}`));
  assert.ok(!JSON.stringify(wsBoot).includes('ownc_'), 'Owner cookie secret must never appear in workspace JSON');

  // Invalid walletId creation MUST return 400 and NEVER leave an orphan mandate in WS_A!
  const countBeforeBadWallet = wsBoot.workspace.mandates.length;
  const badWalletRes = await fetch(`${BASE}/api/v1/mapae?ws=${WS_A}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ assistantName: 'Claude Duet', task: 'Orphan check', capUsd: 50, walletId: 'w-bogus' }),
  });
  assert.equal(badWalletRes.status, 400, 'Invalid walletId must return 400');
  const wsAfterBadWallet = await (await fetch(`${BASE}/api/v1/workspace`, { headers: { Cookie: ownerA.cookieHeader } })).json();
  assert.equal(wsAfterBadWallet.workspace.mandates.length, countBeforeBadWallet, 'Failed creation left an orphan mandate!');
  console.log(`[3/11] Owner Cookie (mapae_owner) vs Agent (?ws=${WS_A}) Auth Boundary, Disabled Price Hook & Zero-Orphan Wallet Validation -> PASS`);

  // 4. Local stdio mapae-mcp (using ONLY ?ws=WS_A, NO owner cookie!) -> Live HTTPS /mcp
  const mcpNotif = await fetch(`${BASE}/mcp?ws=${WS_A}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
  });
  assert.equal(mcpNotif.status, 202, 'MCP 2025-03-26 notification must return 202 Accepted');

  const mcp = new StdioMcpClient(`${BASE}/mcp?ws=${WS_A}`);
  try {
    const init = await mcp.call('initialize', { protocolVersion: '2025-03-26', clientInfo: { name: 'verify-live', version: '1.0' } });
    assert.equal(init.result.protocolVersion, '2025-03-26');
    mcp.notify('notifications/initialized');

    const batchOut = await mcp.callBatch([
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 77, method: 'tools/list' },
    ]);
    assert.equal(Array.isArray(batchOut), true, 'JSON-RPC batch reply must be an array');
    assert.equal(batchOut[0].id, 77);
    assert.equal(batchOut[0].result.tools.length, 6);

    const badCall = await mcp.call('tools/call', { name: 'mapae_quote', arguments: {} });
    assert.equal(badCall.error.code, -32602);

    const req = await mcp.call('tools/call', {
      name: 'mapae_request',
      arguments: { assistantName: 'Claude Duet', task: 'Live HTTPS humidifier verification', capUsd: 108 },
    });
    const mandate = req.result.structuredContent;
    assert.ok(mandate.mandateId.startsWith('0x'));
    assert.equal(mandate.hasProxyToken, false);

    // Unauthenticated approve MUST fail (401)
    const unauth = await fetch(`${BASE}/api/v1/mapae/${mandate.mandateId}/approve`, {
      method: 'POST',
      headers: { 'X-Mapae-Workspace': WS_A },
    });
    assert.equal(unauth.status, 401);

    // Owner approves from Console -> finalizes CIBA (never echoes raw mpt_ to browser) -> stdio MCP pulls token via mapae_poll_approval!
    const appJson = await (await fetch(`${BASE}/api/v1/mapae/${mandate.mandateId}/approve`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: ownerA.cookieHeader,
        'X-Mapae-Owner-Session': ownerA.ownerSessionToken,
      },
      body: JSON.stringify({}),
    })).json();
    assert.equal(appJson.cibaDelivered, true, 'Console approve must finalize CIBA request');
    assert.equal(appJson.mapae.proxyToken, undefined, 'CIBA Console approve must never echo raw proxyToken to browser');
    const polled = await mcp.call('tools/call', {
      name: 'mapae_poll_approval',
      arguments: { requestId: mandate.requestId, pollToken: mandate.pollToken },
    });
    const proxyToken = polled.result?.structuredContent?.proxyToken;
    assert.ok(proxyToken?.startsWith('mpt_'), `Expected mpt_ from mapae_poll_approval, got: ${JSON.stringify(polled)}`);

    // Ensure raw proxyToken NEVER leaks in owner workspace & WS_B NEVER sees WS_A's mandate!
    const pubA = await (await fetch(`${BASE}/api/v1/workspace`, { headers: { Cookie: ownerA.cookieHeader } })).text();
    const pubB = await (await fetch(`${BASE}/api/v1/workspace`, { headers: { Cookie: ownerB.cookieHeader } })).text();
    assert.ok(!pubA.includes(proxyToken), 'Raw proxyToken must never leak');
    assert.ok(!pubB.includes(mandate.mandateId), 'WS_B must not see WS_A mandates');
    console.log('[4/11] Local stdio mapae-mcp (single + batch) -> Live HTTPS /mcp + Zero-Leak Boundary -> PASS');

    // 5. HTTP 402 Paid Data API (paid w/o orderId -> 400 no-charge -> 402 challenge -> 400 SKU mismatch -> 200 auto_settled -> 200 idempotent retry)
    const wsBeforeNoOrder = await (await fetch(`${BASE}/api/v1/workspace`, { headers: { Cookie: ownerA.cookieHeader } })).json();
    const safeBalBefore = wsBeforeNoOrder.workspace.wallets.find((w) => w.id === 'w-safe-hsk').balanceUsd;
    const actsBeforeNoOrder = wsBeforeNoOrder.workspace.activities.length;
    const noOrderPaid = await fetch(`${BASE}/merchants/reviewpulse/noise-bench`, {
      headers: { 'X-Mapae-Workspace': WS_A, 'X-Mapae-Token': proxyToken },
    });
    assert.equal(noOrderPaid.status, 400, 'Paid ReviewPulse without X-Mapae-Order-Id must return 400');
    assert.equal((await noOrderPaid.json()).error, 'ORDER_ID_REQUIRED');
    const wsAfterNoOrder = await (await fetch(`${BASE}/api/v1/workspace`, { headers: { Cookie: ownerA.cookieHeader } })).json();
    assert.equal(wsAfterNoOrder.workspace.wallets.find((w) => w.id === 'w-safe-hsk').balanceUsd, safeBalBefore, 'Wallet balance changed on 400 ORDER_ID_REQUIRED');
    assert.equal(wsAfterNoOrder.workspace.activities.length, actsBeforeNoOrder, 'Ledger mutated on 400 ORDER_ID_REQUIRED');

    const unpaid = await fetch(`${BASE}/merchants/reviewpulse/noise-bench`, { headers: { 'X-Mapae-Workspace': WS_A } });
    assert.equal(unpaid.status, 402);
    const chOrderId = (await unpaid.json()).quote.orderId;

    const wrongSku = await fetch(`${BASE}/merchants/reviewpulse/filter-tco`, {
      headers: { 'X-Mapae-Workspace': WS_A, 'X-Mapae-Token': proxyToken, 'X-Mapae-Order-Id': chOrderId },
    });
    assert.equal(wrongSku.status, 400);
    assert.equal((await wrongSku.json()).error, 'QUOTE_SKU_MISMATCH');

    const paid = await fetch(`${BASE}/merchants/reviewpulse/noise-bench`, {
      headers: { 'X-Mapae-Workspace': WS_A, 'X-Mapae-Token': proxyToken, 'X-Mapae-Order-Id': chOrderId },
    });
    assert.equal(paid.status, 200);
    const paidJson = await paid.json();
    assert.equal(paidJson.receipt.decision, 'auto_settled');

    const idempRetry = await fetch(`${BASE}/merchants/reviewpulse/noise-bench`, {
      headers: { 'X-Mapae-Workspace': WS_A, 'X-Mapae-Token': proxyToken, 'X-Mapae-Order-Id': chOrderId },
    });
    assert.equal(idempRetry.status, 200);
    const idempJson = await idempRetry.json();
    assert.equal(idempJson.idempotentRetry, true);
    assert.equal(idempJson.receipt.receiptId, paidJson.receipt.receiptId);
    console.log('[5/11] HTTP 402 Paid Data API (402 -> SKU check -> 200 auto_settled -> 200 idempotent retry) -> PASS');

    // 6. HomeCraft quote + 7-step EIP-712 settlement + over-cap block + Merkle close via stdio MCP
    const qHum = await mcp.call('tools/call', { name: 'mapae_quote', arguments: { merchantId: 'homecraft', sku: 'hc-mist-400' } });
    const pHum = await mcp.call('tools/call', { name: 'mapae_pay', arguments: { orderId: qHum.result.structuredContent.orderId, proxyToken } });
    const humReceipt = pHum.result.structuredContent;
    assert.equal(humReceipt.decision, 'settled');
    assert.match(humReceipt.eip712Digest, /^0x[0-9a-f]{64}$/);
    assert.equal(humReceipt.hspSteps.length, 7);

    const qFilt = await mcp.call('tools/call', { name: 'mapae_quote', arguments: { merchantId: 'homecraft', sku: 'hc-filter-2p' } });
    const pFilt = await mcp.call('tools/call', { name: 'mapae_pay', arguments: { orderId: qFilt.result.structuredContent.orderId, proxyToken } });
    assert.equal(pFilt.result.structuredContent.decision, 'blocked_exceeds_cap');

    const closedRpc = await mcp.call('tools/call', { name: 'mapae_close', arguments: { proxyToken } });
    assert.equal(closedRpc.result.structuredContent.status, 'closed');
    assert.match(closedRpc.result.structuredContent.merkleRoot, /^0x[0-9a-f]{64}$/);
    console.log(`[6/11] 7-Step HSP EIP-712 (digest=${humReceipt.eip712Digest.slice(0, 12)}…) + Cap Block + Merkle Close -> PASS`);
  } finally {
    mcp.close();
  }

  // 7. Opt-in Sample Mode (non-destructive) -> Real EIP-712 Drift Settlement + Durable Object Wallet/Rail Persistence + Revision Increment
  const sampleOnRes = await fetch(`${BASE}/api/v1/workspace/sample`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: ownerA.cookieHeader,
      'X-Mapae-Owner-Session': ownerA.ownerSessionToken,
    },
    body: JSON.stringify({ enabled: true }),
  });
  assert.equal(sampleOnRes.status, 200);
  const driftRes = await fetch(`${BASE}/api/v1/activities/act-104/approve-drift`, {
    method: 'POST',
    headers: { Cookie: ownerA.cookieHeader, 'X-Mapae-Owner-Session': ownerA.ownerSessionToken },
  });
  assert.equal(driftRes.status, 200);
  const driftJson = await driftRes.json();
  assert.equal(driftJson.receipt.decision, 'settled');
  assert.match(driftJson.receipt.eip712Digest, /^0x[0-9a-f]{64}$/);

  const beforeWalletWs = await (await fetch(`${BASE}/api/v1/workspace`, { headers: { Cookie: ownerA.cookieHeader } })).json();
  await fetch(`${BASE}/api/v1/wallets/w-base-reserve/connect`, {
    method: 'POST',
    headers: { Cookie: ownerA.cookieHeader, 'X-Mapae-Owner-Session': ownerA.ownerSessionToken },
  });
  await fetch(`${BASE}/api/v1/wallets/w-base-reserve/fund`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: ownerA.cookieHeader,
      'X-Mapae-Owner-Session': ownerA.ownerSessionToken,
    },
    body: JSON.stringify({ amountUsd: 125 }),
  });

  const afterWs = await (await fetch(`${BASE}/api/v1/workspace`, { headers: { Cookie: ownerA.cookieHeader } })).json();
  const baseWallet = afterWs.workspace.wallets.find((w) => w.id === 'w-base-reserve');
  assert.equal(baseWallet.connected, true);
  assert.equal(baseWallet.balanceUsd, 2275);
  assert.ok(afterWs.revision > beforeWalletWs.revision, 'Wallet mutation must increment workspace revision');
  console.log('[7/11] Live EIP-712 Drift Settlement + Durable Object Persistence + Revision Bump -> PASS');

  // 8. Prove Owner B's workspace remained completely untouched by Owner A's mutations
  const wsBAfter = await (await fetch(`${BASE}/api/v1/workspace`, { headers: { Cookie: ownerB.cookieHeader } })).json();
  const baseWalletB = wsBAfter.workspace.wallets.find((w) => w.id === 'w-base-reserve');
  assert.equal(baseWalletB.connected, false, 'Owner A wallet connect leaked into Owner B');
  assert.equal(baseWalletB.balanceUsd, 2150, 'Owner A wallet balance leaked into Owner B');
  console.log('[8/11] Cross-Owner Isolation Verified (Owner B untouched by Owner A) -> PASS');

  // 9. Clean Reset of isolated WS_A
  const resetRes = await fetch(`${BASE}/api/v1/workspace/reset`, {
    method: 'POST',
    headers: { Cookie: ownerA.cookieHeader, 'X-Mapae-Owner-Session': ownerA.ownerSessionToken },
  });
  assert.equal(resetRes.status, 200);
  console.log('[9/11] Isolated Workspace Reset -> PASS');

  await verifyCibaFlow();
  await verifyOAuthFlow();
  console.log('');
}

async function mcpHttp(path, body, headers = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, json: text ? JSON.parse(text) : null };
}

let rpcId = 1000;
async function tool(name, args, path = '/mcp', headers = {}) {
  const { json } = await mcpHttp(path, { jsonrpc: '2.0', id: rpcId++, method: 'tools/call', params: { name, arguments: args } }, headers);
  assert.ok(!json.error, `${name} returned JSON-RPC error: ${JSON.stringify(json.error)}`);
  return json.result.structuredContent;
}

// 10. 24/7 Cloud AI CIBA: mapae_request (default /mcp) -> owner approves from a separate browser workspace
//     -> mapae_poll_approval -> mapae_quote -> mapae_pay -> mapae_status -> mapae_close (zero INVALID_PROXY_TOKEN)
async function verifyCibaFlow() {
  // (b) Legitimate owner: workspace bootstrapped BEFORE the AI assistant's mapae_request (opened /app first)
  const owner = await bootstrapOwnerWorkspace();
  await new Promise((r) => setTimeout(r, 50));
  const req = await tool('mapae_request', { assistantName: 'Claude Code', task: 'verify-live CIBA humidifier', capUsd: 120 });
  assert.match(req.requestId, /^req_[a-f0-9]{32}$/);
  assert.match(req.pollToken, /^mpp_/);
  assert.equal(req.approvalUrl, `${BASE}/approve/${req.requestId}`);
  assert.match(req.disposablePassAddress, /^0x[0-9a-fA-F]{40}$/);
  assert.equal(req.budgetUsdcMicros, '120000000', 'capUsd must map to exact micro-USDC');
  assert.equal(req.requesterVerified, false, 'No-Auth /mcp requester must never be marked verified');

  const summaryRes = await fetch(`${BASE}/api/v1/approve/${req.requestId}`);
  assert.equal(summaryRes.headers.getSetCookie().length, 0, 'Public approval summary must never set cookies');
  assert.equal(summaryRes.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(summaryRes.headers.get('x-frame-options'), 'DENY');
  assert.equal(summaryRes.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
  if (BASE.startsWith('https://')) {
    assert.equal(summaryRes.headers.get('strict-transport-security'), 'max-age=31536000; includeSubDomains');
  }
  const summaryText = await summaryRes.text();
  assert.ok(!summaryText.includes(req.pollToken), 'Public approval summary leaked pollToken');
  assert.ok(!summaryText.includes('approvalCsrf'), 'Public approval summary must not mint approval capabilities');
  const summary = JSON.parse(summaryText).request;
  assert.equal(summary.status, 'pending');
  assert.equal(summary.requesterVerified, false);
  const hspMode = summary.hspMode;
  assert.ok(hspMode === 'SANDBOX' || hspMode === 'LIVE', `Unexpected hspMode ${hspMode}`);

  // P0-1 regression: cookieless and forged-"CSRF" self-approval attempts MUST be rejected with 401
  const cookieless = await fetch(`${BASE}/api/v1/approve/${req.requestId}/decision`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ decision: 'approve' }),
  });
  assert.equal(cookieless.status, 401, 'Cookieless agent self-approval must be 401');
  assert.equal((await cookieless.json()).error, 'OWNER_CREDENTIAL_REQUIRED');
  const forged = '0'.repeat(32);
  const forgedCsrf = await fetch(`${BASE}/api/v1/approve/${req.requestId}/decision`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: `mapae_approve_csrf=${forged}`,
      'X-Mapae-Approve-Csrf': forged,
    },
    body: JSON.stringify({ decision: 'approve' }),
  });
  assert.equal(forgedCsrf.status, 401, 'Forged approval CSRF cookie/header must be 401');
  assert.equal((await forgedCsrf.json()).error, 'OWNER_CREDENTIAL_REQUIRED');
  assert.equal(forgedCsrf.headers.getSetCookie().length, 0, 'Rejected approval must never mint cookies');

  const anonCheck = await fetch(`${BASE}/api/v1/owner/check`);
  assert.equal(anonCheck.status, 200);
  assert.equal(anonCheck.headers.getSetCookie().length, 0, '/api/v1/owner/check must never set cookies');
  assert.equal((await anonCheck.json()).authenticated, false);

  const pending = await tool('mapae_poll_approval', { requestId: req.requestId, pollToken: req.pollToken });
  assert.equal(pending.status, 'pending');

  // (a) P0-1 RESIDUAL exploit regression: agent mints a fresh owner workspace AFTER its own request
  //     (POST /api/v1/owner/session cookie jar) and tries to self-approve → 403, request stays pending
  const attacker = await bootstrapOwnerWorkspace();
  const twoStep = await fetch(`${BASE}/api/v1/approve/${req.requestId}/decision`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: attacker.cookieHeader },
    body: JSON.stringify({ decision: 'approve' }),
  });
  assert.equal(twoStep.status, 403, `2-step owner/session self-approval must be 403, got ${twoStep.status}`);
  assert.equal((await twoStep.json()).error, 'OWNER_WORKSPACE_MUST_PREEXIST');
  const stillPending = await (await fetch(`${BASE}/api/v1/approve/${req.requestId}`)).json();
  assert.equal(stillPending.request.status, 'pending', 'Exploit attempt must leave the request pending');

  const ownerCheck = await (await fetch(`${BASE}/api/v1/owner/check`, { headers: { Cookie: owner.cookieHeader } })).json();
  assert.equal(ownerCheck.authenticated, true, 'Owner cookie must authenticate /api/v1/owner/check');
  assert.ok(
    Date.parse(ownerCheck.createdAt) < Date.parse(stillPending.request.createdAt),
    'Legitimate owner workspace must pre-exist the request',
  );
  const decisionRes = await fetch(`${BASE}/api/v1/approve/${req.requestId}/decision`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: owner.cookieHeader },
    body: JSON.stringify({ decision: 'approve', capUsd: 120 }),
  });
  assert.equal(decisionRes.status, 200, `Approval decision failed: ${decisionRes.status}`);
  const decision = await decisionRes.json();
  assert.equal(decision.request.status, 'approved');

  const wrong = await mcpHttp('/mcp', {
    jsonrpc: '2.0',
    id: rpcId++,
    method: 'tools/call',
    params: { name: 'mapae_poll_approval', arguments: { requestId: req.requestId, pollToken: `mpp_${'0'.repeat(48)}` } },
  });
  assert.equal(wrong.json.error?.message, 'INVALID_POLL_TOKEN', 'Wrong pollToken must be rejected');

  const approved = await tool('mapae_poll_approval', { requestId: req.requestId, pollToken: req.pollToken });
  assert.equal(approved.status, 'approved');
  assert.match(approved.proxyToken, /^mpt_/);
  assert.equal(approved.disposablePassAddress, req.disposablePassAddress);
  assert.ok(!JSON.stringify(decision).includes(approved.proxyToken), 'Browser decision response leaked raw proxyToken');

  const quote = await tool('mapae_quote', { merchantId: 'homecraft', sku: 'hc-mist-400' });
  const idemKey = `verify_live_${Date.now()}`;
  const receipt = await tool('mapae_pay', { orderId: quote.orderId, proxyToken: approved.proxyToken, idempotencyKey: idemKey });
  assert.equal(receipt.decision, 'settled', `CIBA pay decision ${receipt.decision}: ${receipt.reason}`);
  if (hspMode === 'SANDBOX') {
    assert.equal(receipt.onchainAnchored, false, 'SANDBOX receipts must never claim on-chain anchoring');
    assert.equal(receipt.settlementTxHash, undefined, 'SANDBOX receipts must not carry synthetic tx hashes');
    assert.equal(receipt.hskAnchorTxHash, undefined, 'SANDBOX receipts must not carry synthetic anchor hashes');
    assert.ok(!receipt.reason.includes('HSK anchored'), `SANDBOX reason must be honest, got ${receipt.reason}`);
    const signStep = receipt.hspSteps.find((st) => st.step === 'eip712_sign');
    assert.ok(
      signStep.detail.includes(`isolated pass signer ${req.disposablePassAddress.slice(0, 10)}`),
      `SANDBOX EIP-712 must be signed by the disposable pass, got ${signStep.detail}`,
    );
  }
  const idempRetry = await tool('mapae_pay', { orderId: quote.orderId, proxyToken: approved.proxyToken, idempotencyKey: idemKey });
  assert.equal(idempRetry.decision, 'settled');
  assert.equal(idempRetry.receiptId, receipt.receiptId, 'Idempotent retry must return original receiptId');
  assert.equal(idempRetry.idempotentReplay, true, 'Idempotent retry must set idempotentReplay=true');
  const unkeyedReplay = await tool('mapae_pay', { orderId: quote.orderId, proxyToken: approved.proxyToken });
  assert.equal(unkeyedReplay.decision, 'blocked_replay', 'Replay without matching idempotencyKey must be blocked');
  const status = await tool('mapae_status', { proxyToken: approved.proxyToken });
  assert.equal(status.mapae.mandateId, approved.mandateId);
  assert.equal(status.mapae.spentKrw, 139_000, 'Idempotent retry must not double-deduct spend');
  const closed = await tool('mapae_close', { proxyToken: approved.proxyToken });
  assert.equal(closed.status, 'closed');
  assert.equal(closed.authorityStatus, 'sealed_closed');
  assert.equal(closed.releasedAuthorityKrw, closed.budgetKrw - closed.spentKrw);
  assert.ok(!('sweepStatus' in closed) && !('sweptAmountKrw' in closed), 'Custodial sweep fields must be gone');
  assert.match(closed.merkleRoot, /^0x[0-9a-f]{64}$/);
  const closedAgain = await tool('mapae_close', { proxyToken: approved.proxyToken });
  assert.equal(closedAgain.status, 'closed', 'mapae_close must be idempotent');
  const postCloseReplay = await tool('mapae_pay', { orderId: quote.orderId, proxyToken: approved.proxyToken, idempotencyKey: idemKey });
  assert.equal(postCloseReplay.idempotentReplay, true, 'Post-close idempotent retry must return the original receipt');
  assert.equal(postCloseReplay.receiptId, receipt.receiptId);
  const postCloseQuote = await tool('mapae_quote', { merchantId: 'reviewpulse', sku: 'reviews-top20' });
  const postClosePay = await tool('mapae_pay', { orderId: postCloseQuote.orderId, proxyToken: approved.proxyToken });
  assert.equal(postClosePay.decision, 'blocked_revoked', 'Post-close mapae_pay must be rejected');
  assert.ok(postClosePay.reason.includes('MandateClosed'), `Expected MandateClosed reason, got ${postClosePay.reason}`);

  const ownerWs = await (await fetch(`${BASE}/api/v1/workspace`, { headers: { Cookie: owner.cookieHeader } })).text();
  assert.ok(!ownerWs.includes(approved.proxyToken), 'Owner workspace snapshot leaked raw proxyToken');
  console.log(`[10/11] CIBA mapae_request -> /approve -> mapae_poll_approval -> quote -> pay -> status -> close (pass ${req.disposablePassAddress.slice(0, 10)}…, released authority ₩${closed.releasedAuthorityKrw}) -> PASS`);
}

// 11. OAuth 2.1 + PKCE S256 + RFC 9728 / 8414 / 7591 on /mcp/oauth (legacy /mcp No-Auth untouched)
async function verifyOAuthFlow() {
  const legacyPrm = await fetch(`${BASE}/.well-known/oauth-protected-resource`);
  assert.equal(legacyPrm.status, 404, 'Bare /.well-known/oauth-protected-resource must stay 404 JSON for No-Auth /mcp');

  const prm = await (await fetch(`${BASE}/.well-known/oauth-protected-resource/mcp/oauth`)).json();
  assert.equal(prm.resource, `${BASE}/mcp/oauth`);
  assert.deepEqual(prm.authorization_servers, [BASE]);
  const asm = await (await fetch(`${BASE}/.well-known/oauth-authorization-server`)).json();
  assert.equal(asm.issuer, BASE);
  assert.deepEqual(asm.code_challenge_methods_supported, ['S256']);

  const challenge = await mcpHttp('/mcp/oauth', { jsonrpc: '2.0', id: rpcId++, method: 'tools/list' });
  assert.equal(challenge.status, 401);
  assert.equal(
    challenge.headers.get('www-authenticate'),
    `Bearer resource_metadata="${BASE}/.well-known/oauth-protected-resource/mcp/oauth", scope="mapae:payments"`,
  );

  const redirectUri = 'https://localhost.invalid/mapae-verify-live/callback';
  const regRes = await fetch(`${BASE}/oauth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_name: 'mapae verify-live', redirect_uris: [redirectUri] }),
  });
  assert.equal(regRes.status, 201);
  const client = await regRes.json();

  const verifier = randomBytes(48).toString('base64url');
  const codeChallenge = createHash('sha256').update(verifier).digest('base64url');
  const owner = await bootstrapOwnerWorkspace();

  const authorizeOnce = async () => {
    const qs = new URLSearchParams({
      response_type: 'code',
      client_id: client.client_id,
      redirect_uri: redirectUri,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      state: 'verify-live',
      resource: `${BASE}/mcp/oauth`,
      scope: 'mapae:payments',
    });
    const consent = await fetch(`${BASE}/oauth/authorize?${qs}`, { headers: { Cookie: owner.cookieHeader } });
    assert.equal(consent.status, 200);
    assert.ok((await consent.text()).includes('Authorize &amp; Link My Mapae Workspace'));
    const csrfCookie = consent.headers.getSetCookie().find((c) => c.startsWith('mapae_oauth_csrf='));
    const csrf = csrfCookie.split(';')[0].split('=')[1];
    qs.set('csrf_token', csrf);
    qs.set('action', 'approve');
    const approve = await fetch(`${BASE}/oauth/authorize/approve`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: `${owner.cookieHeader}; mapae_oauth_csrf=${csrf}` },
      body: qs.toString(),
    });
    assert.equal(approve.status, 302);
    const loc = new URL(approve.headers.get('location'));
    assert.equal(loc.searchParams.get('state'), 'verify-live');
    return loc.searchParams.get('code');
  };

  const tokenReq = (code, codeVerifier) =>
    fetch(`${BASE}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
        client_id: client.client_id,
        code_verifier: codeVerifier,
      }).toString(),
    });

  const mcpAudience = await fetch(
    `${BASE}/oauth/authorize?${new URLSearchParams({
      response_type: 'code',
      client_id: client.client_id,
      redirect_uri: redirectUri,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      state: 'verify-live',
      resource: `${BASE}/mcp`,
      scope: 'mapae:payments',
    })}`,
    { redirect: 'manual', headers: { Cookie: owner.cookieHeader } },
  );
  assert.equal(mcpAudience.status, 302);
  assert.ok(mcpAudience.headers.get('location').includes('error=invalid_target'), 'resource=/mcp must be rejected');

  const badCode = await authorizeOnce();
  assert.equal((await tokenReq(badCode, randomBytes(48).toString('base64url'))).status, 400, 'Wrong PKCE verifier must be rejected');

  const goodCode = await authorizeOnce();
  const tokenRes = await tokenReq(goodCode, verifier);
  assert.equal(tokenRes.status, 200);
  const tokens = await tokenRes.json();
  assert.match(tokens.access_token, /^mpo_/);
  assert.match(tokens.refresh_token, /^mpr_/);
  assert.equal(tokens.expires_in, 3600, 'Access tokens must expire after 1 hour');

  const bearer = { Authorization: `Bearer ${tokens.access_token}` };
  const list = await mcpHttp('/mcp/oauth', { jsonrpc: '2.0', id: rpcId++, method: 'tools/list' }, bearer);
  assert.equal(list.status, 200);
  assert.equal(list.json.result.tools.length, 6);
  const boundReq = await tool('mapae_request', { task: 'verify-live OAuth-bound mission', capUsd: 10 }, '/mcp/oauth', bearer);
  assert.equal(boundReq.requesterVerified, true, 'OAuth-authenticated requester must be marked verified');
  const ownerWs = await (await fetch(`${BASE}/api/v1/workspace`, { headers: { Cookie: owner.cookieHeader } })).json();
  assert.ok(ownerWs.workspace.mandates.some((m) => m.id === boundReq.mandateId), 'OAuth bearer did not bind the owner workspace');

  const refreshRes = await fetch(`${BASE}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: client.client_id }),
  });
  assert.equal(refreshRes.status, 200);
  const rotated = await refreshRes.json();
  const rotatedCheck = await mcpHttp('/mcp/oauth', { jsonrpc: '2.0', id: rpcId++, method: 'tools/list' }, { Authorization: `Bearer ${rotated.access_token}` });
  assert.equal(rotatedCheck.status, 200, 'Rotated access token should work before reuse');
  const reuse = await fetch(`${BASE}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: client.client_id }),
  });
  assert.equal(reuse.status, 400, 'Rotated refresh token must not be reusable');
  const revokedAfterReuse = await mcpHttp('/mcp/oauth', { jsonrpc: '2.0', id: rpcId++, method: 'tools/list' }, { Authorization: `Bearer ${rotated.access_token}` });
  assert.equal(revokedAfterReuse.status, 401, 'Reused refresh token must revoke the entire token family');
  console.log('[11/11] OAuth 2.1 PKCE S256 + RFC 9728/8414/7591 DCR + /mcp/oauth workspace binding + refresh rotation & family reuse revocation -> PASS');
}

run().catch((err) => {
  console.error('\nFAIL:', err);
  process.exit(1);
});
