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
  console.log('[1/9] Web SPA + PWA assets + dedicated maskable icons (200 OK & verified MIME) -> PASS');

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
  console.log('[2/9] Health, Strict CORS, MCP 405 SSE, OpenAPI 3.1, Plugin Discovery, Checkout -> PASS');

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
  assert.ok(wsBoot.workspace.mandates.length >= 5);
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
  console.log(`[3/9] Owner Cookie (mapae_owner) vs Agent (?ws=${WS_A}) Auth Boundary, Disabled Price Hook & Zero-Orphan Wallet Validation -> PASS`);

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
    assert.equal(batchOut[0].result.tools.length, 5);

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

    // Owner approves -> mints mpt_ once
    const appJson = await (await fetch(`${BASE}/api/v1/mapae/${mandate.mandateId}/approve`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: ownerA.cookieHeader,
        'X-Mapae-Owner-Session': ownerA.ownerSessionToken,
      },
      body: JSON.stringify({}),
    })).json();
    const proxyToken = appJson.mapae.proxyToken;
    assert.ok(proxyToken.startsWith('mpt_'));

    // Ensure raw proxyToken NEVER leaks in owner workspace & WS_B NEVER sees WS_A's mandate!
    const pubA = await (await fetch(`${BASE}/api/v1/workspace`, { headers: { Cookie: ownerA.cookieHeader } })).text();
    const pubB = await (await fetch(`${BASE}/api/v1/workspace`, { headers: { Cookie: ownerB.cookieHeader } })).text();
    assert.ok(!pubA.includes(proxyToken), 'Raw proxyToken must never leak');
    assert.ok(!pubB.includes(mandate.mandateId), 'WS_B must not see WS_A mandates');
    console.log('[4/9] Local stdio mapae-mcp (single + batch) -> Live HTTPS /mcp + Zero-Leak Boundary -> PASS');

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
    console.log('[5/9] HTTP 402 Paid Data API (402 -> SKU check -> 200 auto_settled -> 200 idempotent retry) -> PASS');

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
    console.log(`[6/9] 7-Step HSP EIP-712 (digest=${humReceipt.eip712Digest.slice(0, 12)}…) + Cap Block + Merkle Close -> PASS`);
  } finally {
    mcp.close();
  }

  // 7. Real EIP-712 Drift Settlement + Durable Object Wallet/Rail Persistence + Revision Increment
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
  console.log('[7/9] Live EIP-712 Drift Settlement + Durable Object Persistence + Revision Bump -> PASS');

  // 8. Prove Owner B's workspace remained completely untouched by Owner A's mutations
  const wsBAfter = await (await fetch(`${BASE}/api/v1/workspace`, { headers: { Cookie: ownerB.cookieHeader } })).json();
  const baseWalletB = wsBAfter.workspace.wallets.find((w) => w.id === 'w-base-reserve');
  assert.equal(baseWalletB.connected, false, 'Owner A wallet connect leaked into Owner B');
  assert.equal(baseWalletB.balanceUsd, 2150, 'Owner A wallet balance leaked into Owner B');
  console.log('[8/9] Cross-Owner Isolation Verified (Owner B untouched by Owner A) -> PASS');

  // 9. Clean Reset of isolated WS_A
  const resetRes = await fetch(`${BASE}/api/v1/workspace/reset`, {
    method: 'POST',
    headers: { Cookie: ownerA.cookieHeader, 'X-Mapae-Owner-Session': ownerA.ownerSessionToken },
  });
  assert.equal(resetRes.status, 200);
  console.log('[9/9] Isolated Workspace Reset -> PASS\n');
}

run().catch((err) => {
  console.error('\nFAIL:', err);
  process.exit(1);
});
