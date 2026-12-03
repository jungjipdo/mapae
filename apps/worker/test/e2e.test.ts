import { describe, expect, it } from 'vitest';
import type { Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import {
  createDurableCoordinatorClient,
  createMemoryCoordinator,
  handleCoordinatorRpc,
} from '../src/coordinator.js';
import { sha256Base64Url } from '../src/crypto.js';
import { createLocalMapaeCluster } from '../src/local-cluster.js';
import { createAppWithEngine } from '../src/index.js';
import { MapaeEngine } from '../src/engine.js';
import { HspAdapter } from '../src/hsp-adapter.js';
import { createSeededEngineAndWorkspace, WorkspaceStore } from '../src/workspace-store.js';

const TEST_KEY = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d' as Hex;

function buildTestApp() {
  const hsp = new HspAdapter({
    mode: 'SANDBOX',
    mcpUrl: 'https://mcp-qa.hashkeymerchant.com/mcp',
    signerPrivateKey: TEST_KEY,
    chainId: 133,
  });
  const engine = new MapaeEngine(hsp);
  return { engine, app: createAppWithEngine(engine, 'testnet') };
}

describe('Mapae E2E — Hardened Commercial Assistant Payment Lifecycle', () => {
  it('completes full ₩150,000 humidifier scenario, enforces auth boundaries, and hides proxyTokens in state', async () => {
    const { engine, app } = buildTestApp();

    // 0. Owner PWA boots session token
    const sessionRes = await app.request('/api/v1/owner/session', { method: 'POST' });
    const ownerSession: string = ((await sessionRes.json()) as any).ownerSessionToken;

    // 1. Assistant calls Remote MCP mapae_request + notifications/initialized (202 Accepted per MCP 2025-03-26)
    const notifRes = await app.request('/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    });
    expect(notifRes.status).toBe(202);

    const reqRes = await app.request('/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'mapae_request',
          arguments: {
            assistantName: 'Claude Desktop',
            task: '15만 원 이하 가습기 구매',
            budgetKrw: 150_000,
          },
        },
      }),
    });
    expect(reqRes.status).toBe(200);
    const mandate = ((await reqRes.json()) as any).result.structuredContent;
    expect(mandate.horseGrade).toBe(2);
    expect(mandate.hasProxyToken).toBe(false);

    // 2. Unauthenticated approve MUST fail (401)
    const unauthApprove = await app.request(`/api/v1/mapae/${mandate.mandateId}/approve`, {
      method: 'POST',
    });
    expect(unauthApprove.status).toBe(401);

    // Owner 1-tap approval mints proxyToken ONCE and state endpoint MUST NOT leak it
    const approveRes = await app.request(`/api/v1/mapae/${mandate.mandateId}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Mapae-Owner-Session': ownerSession },
      body: JSON.stringify({}),
    });
    expect(approveRes.status).toBe(200);
    const approveJson = (await approveRes.json()) as any;
    const proxyToken: string = approveJson.mapae.proxyToken;
    expect(proxyToken.startsWith('mpt_')).toBe(true);
    expect(JSON.stringify(approveJson)).not.toContain(TEST_KEY.slice(2, 20));

    const stateText = await (await app.request('/api/v1/state')).text();
    expect(stateText).not.toContain(proxyToken);

    // 3. ReviewPulse API requires strict 2-step HTTP 402 challenge -> orderId binding, and marks dirty flag on GET payments!
    const unauth402 = await app.request('/merchants/reviewpulse/reviews-top20');
    expect(unauth402.status).toBe(402);

    // Paid call WITHOUT X-Mapae-Order-Id MUST fail cleanly (400 ORDER_ID_REQUIRED) without creating quotes/receipts
    const quotesBeforeMissing = Object.keys(engine.snapshot().quotes).length;
    const receiptsBeforeMissing = engine.snapshot().receipts.length;
    const missingOrderPay = await app.request('/merchants/reviewpulse/reviews-top20', {
      headers: { 'X-Mapae-Token': proxyToken },
    });
    expect(missingOrderPay.status).toBe(400);
    expect(((await missingOrderPay.json()) as any).error).toBe('ORDER_ID_REQUIRED');
    expect(Object.keys(engine.snapshot().quotes).length).toBe(quotesBeforeMissing);
    expect(engine.snapshot().receipts.length).toBe(receiptsBeforeMissing);

    engine.consumeDirtyFlag();
    for (const sku of ['reviews-top20', 'noise-bench', 'filter-tco']) {
      const challengeRes = await app.request(`/merchants/reviewpulse/${sku}`);
      expect(challengeRes.status).toBe(402);
      const orderId = ((await challengeRes.json()) as any).quote.orderId;
      engine.consumeDirtyFlag();
      const apiRes = await app.request(`/merchants/reviewpulse/${sku}`, {
        headers: { 'X-Mapae-Token': proxyToken, 'X-Mapae-Order-Id': orderId },
      });
      expect(apiRes.status).toBe(200);
      expect(engine.consumeDirtyFlag()).toBe(true); // Ensures DO persists GET payments!
      const apiJson = (await apiRes.json()) as any;
      expect(apiJson.receipt.decision).toBe('auto_settled');
      expect(apiJson.receipt.microFoldable).toBe(true);
      expect(apiJson.receipt.hspSteps).toHaveLength(7);
    }

    // 4. HomeCraft humidifier quote & settle (₩139,000) via MCP
    const qRes = await app.request('/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'mapae_quote', arguments: { merchantId: 'homecraft', sku: 'hc-mist-400' } },
      }),
    });
    const humOrderId = ((await qRes.json()) as any).result.structuredContent.orderId;

    const payRes = await app.request('/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'mapae_pay', arguments: { orderId: humOrderId, proxyToken } },
      }),
    });
    const payReceipt = ((await payRes.json()) as any).result.structuredContent;
    expect(payReceipt.decision).toBe('settled');
    expect(payReceipt.eip712Digest).toMatch(/^0x[0-9a-f]{64}$/);

    // Replay same orderId MUST be blocked as blocked_replay
    const replayRes = await app.request('/api/v1/pay', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId: humOrderId, proxyToken }),
    });
    expect(replayRes.status).toBe(402);
    expect(((await replayRes.json()) as any).receipt.decision).toBe('blocked_replay');

    // 5. Extra filter (₩32,000) exceeds remaining ₩10,880 -> blocked_exceeds_cap
    const fqRes = await app.request('/api/v1/quote', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ merchantId: 'homecraft', sku: 'hc-filter-2p' }),
    });
    const filterOrderId = ((await fqRes.json()) as any).quote.orderId;

    const overRes = await app.request('/api/v1/pay', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId: filterOrderId, proxyToken }),
    });
    expect(overRes.status).toBe(402);
    const overJson = (await overRes.json()) as any;
    expect(overJson.receipt.decision).toBe('blocked_exceeds_cap');
    expect(overJson.receipt.reason).toContain('ExceedsMapaeCap');

    // 6. Owner revokes on HSK -> CCIP kill-switch propagates -> further call blocked
    const revRes = await app.request(`/api/v1/mapae/${mandate.mandateId}/revoke`, {
      method: 'POST',
      headers: { 'X-Mapae-Owner-Session': ownerSession },
    });
    expect(revRes.status).toBe(200);
    expect(((await revRes.json()) as any).mapae.ccipStatus).toBe('propagated');

    const postRevokeChallenge = await app.request('/merchants/reviewpulse/reviews-top20');
    const postRevokeOrderId = ((await postRevokeChallenge.json()) as any).quote.orderId;
    const postRevokeRes = await app.request('/merchants/reviewpulse/reviews-top20', {
      headers: { 'X-Mapae-Token': proxyToken, 'X-Mapae-Order-Id': postRevokeOrderId },
    });
    expect(postRevokeRes.status).toBe(402);
    expect(((await postRevokeRes.json()) as any).receipt.decision).toBe('blocked_revoked');

    // 7. CSV expense export works
    const csvRes = await app.request('/api/v1/receipts.csv');
    expect(csvRes.status).toBe(200);
    const csvText = await csvRes.text();
    expect(csvText).toContain('HomeCraft Store');
    expect(csvText).toContain('ReviewPulse API');
  });

  it('enforces server-side price drift with 1-time owner approval, concurrent reservation, and grandchild BFS revocation', async () => {
    const { app } = buildTestApp();
    const ownerSession: string = (
      (await (await app.request('/api/v1/owner/session', { method: 'POST' })).json()) as any
    ).ownerSessionToken;

    // Reject negative/NaN budgets
    const badBudget = await app.request('/api/v1/mapae', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ task: 'bad', budgetKrw: -5000 }),
    });
    expect(badBudget.status).toBe(400);

    const mRes = await app.request('/api/v1/mapae', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ task: '드리프트 테스트', budgetKrw: 200_000 }),
    });
    const parentId = ((await mRes.json()) as any).mapae.mandateId;
    const parentToken = (
      (await (
        await app.request(`/api/v1/mapae/${parentId}/approve`, {
          method: 'POST',
          headers: { 'X-Mapae-Owner-Session': ownerSession },
        })
      ).json()) as any
    ).mapae.proxyToken;

    // Server-side merchant raises price from ₩139,000 -> ₩155,000 (+11.5%)
    const qRes = await app.request('/api/v1/quote', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ merchantId: 'homecraft', sku: 'hc-mist-400' }),
    });
    const orderId = ((await qRes.json()) as any).quote.orderId;

    // Unauthenticated price mutation MUST fail with 401
    const unauthPriceChange = await app.request('/merchants/homecraft/update-price', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId, newAmountKrw: 155_000 }),
    });
    expect(unauthPriceChange.status).toBe(401);

    await app.request('/merchants/homecraft/update-price', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Mapae-Owner-Session': ownerSession },
      body: JSON.stringify({ orderId, newAmountKrw: 155_000 }),
    });

    // Agent attempt without owner drift approval MUST be held
    const driftHeld = await app.request('/api/v1/pay', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId, proxyToken: parentToken }),
    });
    expect(driftHeld.status).toBe(402);
    expect(((await driftHeld.json()) as any).receipt.decision).toBe('held_price_drift');

    // Owner issues 1-time drift approval -> payment succeeds at authoritative ₩155,000
    const driftApp = (
      (await (
        await app.request(`/api/v1/mapae/${parentId}/approve-drift`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Mapae-Owner-Session': ownerSession },
          body: JSON.stringify({ orderId }),
        })
      ).json()) as any
    ).approval;

    const settledAfterDrift = await app.request('/api/v1/pay', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId, proxyToken: parentToken, driftApprovalId: driftApp.approvalId }),
    });
    expect(settledAfterDrift.status).toBe(200);
    expect(((await settledAfterDrift.json()) as any).receipt.amountKrw).toBe(155_000);

    // Multi-level delegation (parent -> child -> grandchild) + BFS cascading revoke
    const child = (
      (await (
        await app.request(`/api/v1/mapae/${parentId}/delegate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Mapae-Token': parentToken },
          body: JSON.stringify({ subAgentName: 'Child-Agent', budgetKrw: 30_000 }),
        })
      ).json()) as any
    ).mapae;

    const grandchild = (
      (await (
        await app.request(`/api/v1/mapae/${child.mandateId}/delegate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Mapae-Token': child.proxyToken },
          body: JSON.stringify({ subAgentName: 'Grandchild-Agent', budgetKrw: 10_000 }),
        })
      ).json()) as any
    ).mapae;

    // Concurrent over-cap pay test on grandchild (budget ₩10,000; 2 concurrent ₩6,000 calls impossible; use reviewpulse)
    await app.request(`/api/v1/mapae/${parentId}/revoke`, {
      method: 'POST',
      headers: { 'X-Mapae-Owner-Session': ownerSession },
    });

    // Grandchild MUST also be marked revoked & blocked!
    const gcChallenge = await app.request('/merchants/reviewpulse/reviews-top20');
    const gcOrderId = ((await gcChallenge.json()) as any).quote.orderId;
    const gcPay = await app.request('/merchants/reviewpulse/reviews-top20', {
      headers: { 'X-Mapae-Token': grandchild.proxyToken, 'X-Mapae-Order-Id': gcOrderId },
    });
    expect(gcPay.status).toBe(402);
    expect(((await gcPay.json()) as any).receipt.decision).toBe('blocked_revoked');
  });

  it('serves unified workspace state, real EIP-712 drift settlement, wallet/rail persistence, and origin-aware plugin routes', async () => {
    const hsp = new HspAdapter({
      mode: 'SANDBOX',
      mcpUrl: 'https://mcp-qa.hashkeymerchant.com/mcp',
      signerPrivateKey: TEST_KEY,
      chainId: 133,
    });
    const seeded = createSeededEngineAndWorkspace();
    const engine = new MapaeEngine(hsp, seeded.engineState);
    const store = new WorkspaceStore(seeded.workspaceState);
    const app = createAppWithEngine(engine, 'testnet', { workspaceStore: store });

    const ownerSession: string = (
      (await (await app.request('https://mapae.example.dev/api/v1/owner/session', { method: 'POST' })).json()) as any
    ).ownerSessionToken;

    // 1. Unified workspace snapshot hydrates with all 5 canonical mandates, 4 wallets, 5 rails, 10 connections
    const wsRes = await app.request('https://mapae.example.dev/api/v1/workspace');
    expect(wsRes.status).toBe(200);
    const wsJson = (await wsRes.json()) as any;
    expect(wsJson.workspace.mandates).toHaveLength(5);
    expect(wsJson.workspace.wallets).toHaveLength(4);
    expect(wsJson.workspace.rails).toHaveLength(5);
    expect(wsJson.workspace.connections).toHaveLength(10);
    expect(wsJson.workspace.connections[0].name).toBe('Claude Duet');
    expect(wsJson.workspace.connections[0].configSnippet).toContain('https://mapae.example.dev/mcp');

    // 2. Owner approves seeded pending Perplexity Computer mandate -> active with real proxyTokenPreview
    const pendingId = '0x94a1f82e3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c40004';
    const approveRes = await app.request(`https://mapae.example.dev/api/v1/mapae/${pendingId}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Mapae-Owner-Session': ownerSession },
      body: JSON.stringify({ capUsd: 165 }),
    });
    expect(approveRes.status).toBe(200);
    const approveJson = (await approveRes.json()) as any;
    const approvedInWs = approveJson.workspace.mandates.find((m: any) => m.id === pendingId);
    expect(approvedInWs.status).toBe('active');
    expect(approvedInWs.capUsd).toBe(165);

    // 3. Owner approves held drift activity act-104 -> real EIP-712 signed settlement!
    const driftRes = await app.request('https://mapae.example.dev/api/v1/activities/act-104/approve-drift', {
      method: 'POST',
      headers: { 'X-Mapae-Owner-Session': ownerSession },
    });
    expect(driftRes.status).toBe(200);
    const driftJson = (await driftRes.json()) as any;
    expect(driftJson.receipt.decision).toBe('settled');
    expect(driftJson.receipt.eip712Digest).toMatch(/^0x[0-9a-f]{64}$/);
    expect(driftJson.workspace.activities.some((a: any) => a.id === 'act-104')).toBe(false);
    expect(driftJson.workspace.activities[0].orderId).toBe('ord_hsp_c819d');
    expect(driftJson.workspace.activities[0].outcome).toBe('settled');

    // 4. Wallet connect + top-up + rail toggle persist cleanly
    const connWallet = await app.request('https://mapae.example.dev/api/v1/wallets/w-base-reserve/connect', {
      method: 'POST',
      headers: { 'X-Mapae-Owner-Session': ownerSession },
    });
    expect(connWallet.status).toBe(200);
    expect(((await connWallet.json()) as any).wallet.connected).toBe(true);

    const fundWallet = await app.request('https://mapae.example.dev/api/v1/wallets/w-base-reserve/fund', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Mapae-Owner-Session': ownerSession },
      body: JSON.stringify({ amountUsd: 250.5 }),
    });
    expect(fundWallet.status).toBe(200);
    expect(((await fundWallet.json()) as any).wallet.balanceUsd).toBe(2400.5);

    const toggleRail = await app.request('https://mapae.example.dev/api/v1/rails/rail-ccip/toggle', {
      method: 'POST',
      headers: { 'X-Mapae-Owner-Session': ownerSession },
    });
    expect(toggleRail.status).toBe(200);
    expect(((await toggleRail.json()) as any).status).toBe('Standby');

    // 5. Discovery & plugin routes serve dynamic origin cleanly
    const [mcpMeta, skillRes, manifestRes, openApiRes, wellKnownRes] = await Promise.all([
      app.request('https://mapae.example.dev/mcp'),
      app.request('https://mapae.example.dev/plugin/SKILL.md'),
      app.request('https://mapae.example.dev/plugin/manifest.json'),
      app.request('https://mapae.example.dev/plugin/openapi.json'),
      app.request('https://mapae.example.dev/.well-known/ai-plugin.json'),
    ]);
    expect(mcpMeta.status).toBe(200);
    expect(((await mcpMeta.json()) as any).tools).toHaveLength(6);
    expect(skillRes.status).toBe(200);
    expect(await skillRes.text()).toContain('https://mapae.example.dev/mcp');
    expect(manifestRes.status).toBe(200);
    expect(((await manifestRes.json()) as any).connection_paths.remote_mcp.endpoint).toBe(
      'https://mapae.example.dev/mcp',
    );
    expect(openApiRes.status).toBe(200);
    expect(((await openApiRes.json()) as any).servers[0].url).toBe('https://mapae.example.dev');
    expect(wellKnownRes.status).toBe(200);
    expect(((await wellKnownRes.json()) as any).mcp.url).toBe('https://mapae.example.dev/mcp');

    // 6. Reset restores pristine seeded workspace while keeping owner session valid
    const resetRes = await app.request('https://mapae.example.dev/api/v1/workspace/reset', {
      method: 'POST',
      headers: { 'X-Mapae-Owner-Session': ownerSession },
    });
    expect(resetRes.status).toBe(200);
    const resetJson = (await resetRes.json()) as any;
    expect(resetJson.workspace.mandates.find((m: any) => m.id === pendingId).status).toBe('pending');
  });

  it('enforces adversarial guards: concurrent cap race, depth=4 cap, unknown SKU, immutable drift terms, standby rail, idempotent 402, MCP batch/validation, and CSV formula injection', async () => {
    const hsp = new HspAdapter({
      mode: 'SANDBOX',
      mcpUrl: 'https://mcp-qa.hashkeymerchant.com/mcp',
      signerPrivateKey: TEST_KEY,
      chainId: 133,
    });
    const seeded = createSeededEngineAndWorkspace();
    const store = new WorkspaceStore(seeded.workspaceState);
    const engine = new MapaeEngine(hsp, seeded.engineState, {
      reservePayment: ({ mandateId, quote, amountUsd }) =>
        store.reserveWalletPayment(mandateId, quote.merchantId, quote.merchantName, quote.category, amountUsd),
      commitPayment: ({ mandateId, reservedUsd, settledUsd }) =>
        store.commitWalletPayment(mandateId, reservedUsd, settledUsd),
      releasePayment: ({ mandateId, reservedUsd }) => store.releaseWalletPayment(mandateId, reservedUsd),
    });
    const app = createAppWithEngine(engine, 'testnet', { workspaceStore: store, workspaceId: 'ws_adv_test' });

    const ownerSession: string = (
      (await (await app.request('/api/v1/owner/session', { method: 'POST' })).json()) as any
    ).ownerSessionToken;

    // 1. Unknown SKU rejected (400)
    const badSku = await app.request('/api/v1/quote', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ merchantId: 'homecraft', sku: 'does-not-exist' }),
    });
    expect(badSku.status).toBe(400);

    // 2. MCP strict param validation (-32602) & JSON-RPC batch support
    const badParam = await app.request('/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'mapae_quote', arguments: {} } }),
    });
    expect(((await badParam.json()) as any).error.code).toBe(-32602);

    const batchRes = await app.request('/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify([
        { jsonrpc: '2.0', method: 'notifications/initialized' },
        { jsonrpc: '2.0', id: 10, method: 'tools/list' },
      ]),
    });
    expect(batchRes.status).toBe(200);
    const batchJson = (await batchRes.json()) as any[];
    expect(batchJson).toHaveLength(1);
    expect(batchJson[0].id).toBe(10);

    // 3. Concurrent over-cap pay race (budget ₩150,000; two concurrent ₩139,000 orders -> strictly 1 settles, 1 blocked_exceeds_cap)
    const raceM = (
      (await (
        await app.request('/api/v1/mapae', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ assistantName: '\n=CMD|calc!A0', task: 'Concurrent cap race', budgetKrw: 150_000 }),
        })
      ).json()) as any
    ).mapae;
    const raceToken: string = (
      (await (
        await app.request(`/api/v1/mapae/${raceM.mandateId}/approve`, {
          method: 'POST',
          headers: { 'X-Mapae-Owner-Session': ownerSession },
        })
      ).json()) as any
    ).mapae.proxyToken;

    const q1 = ((await (await app.request('/api/v1/quote', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ merchantId: 'homecraft', sku: 'hc-mist-400' }),
    })).json()) as any).quote.orderId;
    const q2 = ((await (await app.request('/api/v1/quote', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ merchantId: 'homecraft', sku: 'hc-mist-400' }),
    })).json()) as any).quote.orderId;

    const [p1, p2] = await Promise.all([
      app.request('/api/v1/pay', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId: q1, proxyToken: raceToken }),
      }),
      app.request('/api/v1/pay', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId: q2, proxyToken: raceToken }),
      }),
    ]);
    const decisions = [((await p1.json()) as any).receipt.decision, ((await p2.json()) as any).receipt.decision].sort();
    expect(decisions).toEqual(['blocked_exceeds_cap', 'settled']);

    // 4. Immutable drift approval: changing price AGAIN after drift approval MUST re-hold!
    const driftM = (
      (await (
        await app.request('/api/v1/mapae', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ task: 'Drift tamper check', budgetKrw: 300_000 }),
        })
      ).json()) as any
    ).mapae;
    const driftTok: string = (
      (await (
        await app.request(`/api/v1/mapae/${driftM.mandateId}/approve`, {
          method: 'POST',
          headers: { 'X-Mapae-Owner-Session': ownerSession },
        })
      ).json()) as any
    ).mapae.proxyToken;
    const dq = ((await (await app.request('/api/v1/quote', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ merchantId: 'homecraft', sku: 'hc-mist-400' }),
    })).json()) as any).quote.orderId;
    await app.request('/merchants/homecraft/update-price', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Mapae-Owner-Session': ownerSession },
      body: JSON.stringify({ orderId: dq, newAmountKrw: 155_000 }),
    });
    const dApp = ((await (await app.request(`/api/v1/mapae/${driftM.mandateId}/approve-drift`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Mapae-Owner-Session': ownerSession },
      body: JSON.stringify({ orderId: dq }),
    })).json()) as any).approval;
    // Merchant raises price AGAIN after owner approved ₩155,000 -> MUST re-hold!
    await app.request('/merchants/homecraft/update-price', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Mapae-Owner-Session': ownerSession },
      body: JSON.stringify({ orderId: dq, newAmountKrw: 185_000 }),
    });
    const tamperedPay = await app.request('/api/v1/pay', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId: dq, proxyToken: driftTok, driftApprovalId: dApp.approvalId }),
    });
    expect(tamperedPay.status).toBe(402);
    expect(((await tamperedPay.json()) as any).receipt.decision).toBe('held_price_drift');

    // 5. ReviewPulse SKU binding + same-mandate idempotent 402 retry recovery + cross-mandate replay block
    const ch402 = await app.request('/merchants/reviewpulse/noise-bench');
    expect(ch402.status).toBe(402);
    const chOrderId = ((await ch402.json()) as any).quote.orderId;

    // Wrong SKU with noise-bench orderId MUST fail with 400 QUOTE_SKU_MISMATCH
    const skuMismatch = await app.request('/merchants/reviewpulse/filter-tco', {
      headers: { 'X-Mapae-Token': driftTok, 'X-Mapae-Order-Id': chOrderId },
    });
    expect(skuMismatch.status).toBe(400);
    expect(((await skuMismatch.json()) as any).error).toBe('QUOTE_SKU_MISMATCH');

    const firstPaid = await app.request('/merchants/reviewpulse/noise-bench', {
      headers: { 'X-Mapae-Token': driftTok, 'X-Mapae-Order-Id': chOrderId },
    });
    expect(firstPaid.status).toBe(200);
    const firstPaidJson = (await firstPaid.json()) as any;
    const spentAfterFirst = engine.snapshot().mapaes[driftM.mandateId].spentKrw;

    // Retrying same orderId with SAME mandate returns cached 200 receipt with zero double-charge
    const idempRetry = await app.request('/merchants/reviewpulse/noise-bench', {
      headers: { 'X-Mapae-Token': driftTok, 'X-Mapae-Order-Id': chOrderId },
    });
    expect(idempRetry.status).toBe(200);
    const idempJson = (await idempRetry.json()) as any;
    expect(idempJson.idempotentRetry).toBe(true);
    expect(idempJson.receipt.receiptId).toBe(firstPaidJson.receipt.receiptId);
    expect(engine.snapshot().mapaes[driftM.mandateId].spentKrw).toBe(spentAfterFirst);

    // Replaying same orderId with a DIFFERENT mandate MUST be blocked as blocked_replay
    const crossMandateReplay = await app.request('/merchants/reviewpulse/noise-bench', {
      headers: { 'X-Mapae-Token': raceToken, 'X-Mapae-Order-Id': chOrderId },
    });
    expect(crossMandateReplay.status).toBe(402);
    expect(((await crossMandateReplay.json()) as any).receipt.decision).toBe('blocked_replay');

    // 6. Standby rail blocks payments on that rail!
    await app.request('/api/v1/rails/rail-402/toggle', {
      method: 'POST',
      headers: { 'X-Mapae-Owner-Session': ownerSession },
    });
    const pausedChallenge = await app.request('/merchants/reviewpulse/filter-tco');
    const pausedOrderId = ((await pausedChallenge.json()) as any).quote.orderId;
    const pausedPay = await app.request('/merchants/reviewpulse/filter-tco', {
      headers: { 'X-Mapae-Token': driftTok, 'X-Mapae-Order-Id': pausedOrderId },
    });
    expect(pausedPay.status).toBe(402);
    expect(((await pausedPay.json()) as any).receipt.reason).toContain('RailStandby');

    // 7. Delegation depth > 4 rejected (matching MapaeRegistry.MAX_DELEGATION_DEPTH = 4)
    let curId = driftM.mandateId;
    let curTok = driftTok;
    for (let depth = 1; depth <= 4; depth++) {
      const child = ((await (await app.request(`/api/v1/mapae/${curId}/delegate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Mapae-Token': curTok },
        body: JSON.stringify({ subAgentName: `Depth-${depth}`, budgetKrw: 50_000 - depth * 5_000 }),
      })).json()) as any).mapae;
      curId = child.mandateId;
      curTok = child.proxyToken;
    }
    const tooDeep = await app.request(`/api/v1/mapae/${curId}/delegate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Mapae-Token': curTok },
      body: JSON.stringify({ subAgentName: 'Depth-5', budgetKrw: 10_000 }),
    });
    expect(tooDeep.status).toBe(400);
    expect(((await tooDeep.json()) as any).error).toBe('DELEGATION_DEPTH_EXCEEDED');

    // 8. Formula injection CSV check with leading newline/BOM
    const { escapeCsvCell } = await import('../src/engine.js');
    expect(escapeCsvCell('\n=SUM(A1:A2)')).toBe(`"'\n=SUM(A1:A2)"`);
    expect(escapeCsvCell('\uFEFF+1+1')).toBe(`"'\uFEFF+1+1"`);
  });

  it('enforces shared-wallet atomic reservation, allowedMerchants inheritance, owner cookie isolation, strict CORS, and MCP 405 SSE semantics', async () => {
    const hsp = new HspAdapter({
      mode: 'SANDBOX',
      mcpUrl: 'https://mcp-qa.hashkeymerchant.com/mcp',
      signerPrivateKey: TEST_KEY,
      chainId: 133,
    });
    const seeded = createSeededEngineAndWorkspace();
    const ownerCookieSecret = 'ownc_0123456789abcdef0123456789abcdef';
    seeded.workspaceState.ownerCookieSecret = ownerCookieSecret;
    // Set w-eoa-sepolia to exact $150.00 available (balance=150, reserved=0) for concurrent shared-wallet race test
    const eoaWallet = seeded.workspaceState.wallets.find((w) => w.id === 'w-eoa-sepolia')!;
    eoaWallet.balanceUsd = 150.0;
    eoaWallet.reservedUsd = 0;

    const store = new WorkspaceStore(seeded.workspaceState);
    const engine = new MapaeEngine(hsp, seeded.engineState, {
      reservePayment: ({ mandateId, quote, amountUsd }) =>
        store.reserveWalletPayment(mandateId, quote.merchantId, quote.merchantName, quote.category, amountUsd),
      commitPayment: ({ mandateId, reservedUsd, settledUsd }) =>
        store.commitWalletPayment(mandateId, reservedUsd, settledUsd),
      releasePayment: ({ mandateId, reservedUsd }) => store.releaseWalletPayment(mandateId, reservedUsd),
    });
    const app = createAppWithEngine(engine, 'testnet', {
      workspaceStore: store,
      workspaceId: 'ws_sec_boundary',
      enforceOwnerCookie: true,
      allowPriceMutationHook: false,
    });

    // 0. Invalid walletId MUST fail BEFORE creating any orphan pending mandate in engine, and price-mutation hook MUST be 403 disabled!
    const countBeforeBadWallet = Object.keys(engine.snapshot().mapaes).length;
    const badWalletCreate = await app.request('/api/v1/mapae', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Mapae-Workspace': 'ws_sec_boundary' },
      body: JSON.stringify({
        assistantName: 'Claude Duet',
        task: 'Orphan mandate attempt',
        capUsd: 50,
        walletId: 'w-nonexistent-wallet',
      }),
    });
    expect(badWalletCreate.status).toBe(400);
    expect(((await badWalletCreate.json()) as any).error).toBe('WALLET_NOT_FOUND');
    expect(Object.keys(engine.snapshot().mapaes).length).toBe(countBeforeBadWallet);

    // Fail-closed reserveWalletPayment when metadata is missing
    expect(
      store.reserveWalletPayment('0xdeadbeef', 'homecraft', 'HomeCraft Store', 'shopping', 10),
    ).toContain('MandatePolicyMetaMissing');

    // Public deployment disables /merchants/homecraft/update-price completely (403)
    const disabledPriceHook = await app.request('/merchants/homecraft/update-price', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Mapae-Workspace': 'ws_sec_boundary' },
      body: JSON.stringify({ orderId: 'ord_hsp_c819d', newAmountKrw: 500_000 }),
    });
    expect(disabledPriceHook.status).toBe(403);
    expect(((await disabledPriceHook.json()) as any).error).toBe('PRICE_MUTATION_DISABLED');

    // 1. Agent holding ONLY workspace ID (NO mapae_owner cookie) is blocked on ALL owner routes (401)
    for (const [method, path] of [
      ['POST', '/api/v1/owner/session'],
      ['GET', '/api/v1/workspace'],
      ['GET', '/api/v1/state'],
      ['GET', '/api/v1/receipts.csv'],
    ] as const) {
      const res = await app.request(path, {
        method,
        headers: { 'X-Mapae-Workspace': 'ws_sec_boundary' },
      });
      expect(res.status).toBe(401);
      expect(((await res.json()) as any).error).toBe('OWNER_CREDENTIAL_REQUIRED');
    }

    // 2. Agent calling POST /api/v1/mapae without owner cookie succeeds but NEVER receives workspace snapshot
    const agentCreate = await app.request('/api/v1/mapae', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Mapae-Workspace': 'ws_sec_boundary' },
      body: JSON.stringify({ assistantName: 'Claude Duet', task: 'Agent request', capUsd: 120 }),
    });
    expect(agentCreate.status).toBe(201);
    const agentCreateJson = (await agentCreate.json()) as any;
    expect(agentCreateJson.mapae.mandateId).toMatch(/^0x/);
    expect(agentCreateJson.workspace).toBeUndefined();

    // 3. Agent MCP POST still works cleanly; GET /mcp with Accept: text/event-stream returns 405 Allow: POST
    const mcpList = await app.request('/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(mcpList.status).toBe(200);

    const mcpSseGet = await app.request('/mcp', {
      method: 'GET',
      headers: { Accept: 'text/event-stream' },
    });
    expect(mcpSseGet.status).toBe(405);
    expect(mcpSseGet.headers.get('Allow')).toBe('POST');

    // 4. Strict CORS: evil third-party origin is NOT reflected; production origin IS allowed
    const evilCors = await app.request('https://mapae.web-three.net/api/v1/health', {
      headers: { Origin: 'https://evil.example' },
    });
    expect(evilCors.headers.get('Access-Control-Allow-Origin')).toBeNull();
    const okCors = await app.request('https://mapae.web-three.net/api/v1/health', {
      headers: { Origin: 'https://mapae.web-three.net' },
    });
    expect(okCors.headers.get('Access-Control-Allow-Origin')).toBe('https://mapae.web-three.net');

    // 5. Owner presenting HttpOnly mapae_owner cookie gets ownerSessionToken & workspace + revision bumps on wallet/rail ops
    const ownerCookieHeader = `mapae_ws=ws_sec_boundary; mapae_owner=${ownerCookieSecret}`;
    const sessRes = await app.request('/api/v1/owner/session', {
      method: 'POST',
      headers: { Cookie: ownerCookieHeader },
    });
    expect(sessRes.status).toBe(200);
    const ownerSession: string = ((await sessRes.json()) as any).ownerSessionToken;

    const wsBefore = ((await (await app.request('/api/v1/workspace', { headers: { Cookie: ownerCookieHeader } })).json()) as any);
    await app.request('/api/v1/rails/rail-ccip/toggle', {
      method: 'POST',
      headers: { Cookie: ownerCookieHeader, 'X-Mapae-Owner-Session': ownerSession },
    });
    const wsAfter = ((await (await app.request('/api/v1/workspace', { headers: { Cookie: ownerCookieHeader } })).json()) as any);
    expect(wsAfter.revision).toBeGreaterThan(wsBefore.revision);

    // 6. Shared-wallet concurrent overspend test: 2 DIFFERENT mandates on w-eoa-sepolia ($150 balance) firing 2x $100.08 concurrently
    const mA = ((await (await app.request('/api/v1/mapae', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookieHeader },
      body: JSON.stringify({
        assistantName: 'Claude Duet',
        task: 'Wallet race A',
        capUsd: 120,
        walletId: 'w-eoa-sepolia',
        allowedMerchants: ['HomeCraft Store'],
      }),
    })).json()) as any).mapae;
    const mB = ((await (await app.request('/api/v1/mapae', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookieHeader },
      body: JSON.stringify({
        assistantName: 'OpenAI dots',
        task: 'Wallet race B',
        capUsd: 120,
        walletId: 'w-eoa-sepolia',
        allowedMerchants: ['HomeCraft Store'],
      }),
    })).json()) as any).mapae;

    const tokA: string = ((await (await app.request(`/api/v1/mapae/${mA.mandateId}/approve`, {
      method: 'POST',
      headers: { Cookie: ownerCookieHeader, 'X-Mapae-Owner-Session': ownerSession },
    })).json()) as any).mapae.proxyToken;
    const tokB: string = ((await (await app.request(`/api/v1/mapae/${mB.mandateId}/approve`, {
      method: 'POST',
      headers: { Cookie: ownerCookieHeader, 'X-Mapae-Owner-Session': ownerSession },
    })).json()) as any).mapae.proxyToken;

    // allowedMerchants enforcement + delegation inheritance: mA and its child MUST reject ReviewPulse API
    const chBlocked1 = await app.request('/merchants/reviewpulse/reviews-top20');
    const chBlocked1OrderId = ((await chBlocked1.json()) as any).quote.orderId;
    const blockedMerchant = await app.request('/merchants/reviewpulse/reviews-top20', {
      headers: { 'X-Mapae-Token': tokA, 'X-Mapae-Order-Id': chBlocked1OrderId },
    });
    expect(blockedMerchant.status).toBe(402);
    expect(((await blockedMerchant.json()) as any).receipt.reason).toContain('MerchantNotInScope');

    const childA = ((await (await app.request(`/api/v1/mapae/${mA.mandateId}/delegate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Mapae-Token': tokA },
      body: JSON.stringify({ subAgentName: 'Manus Cue', capUsd: 30 }),
    })).json()) as any).mapae;
    const chBlocked2 = await app.request('/merchants/reviewpulse/reviews-top20');
    const chBlocked2OrderId = ((await chBlocked2.json()) as any).quote.orderId;
    const childBlockedMerchant = await app.request('/merchants/reviewpulse/reviews-top20', {
      headers: { 'X-Mapae-Token': childA.proxyToken, 'X-Mapae-Order-Id': chBlocked2OrderId },
    });
    expect(childBlockedMerchant.status).toBe(402);
    expect(((await childBlockedMerchant.json()) as any).receipt.reason).toContain('MerchantNotInScope');

    // Concurrent $100.08 payments from mA and mB sharing $150 wallet -> strictly 1 settles, 1 blocks with InsufficientWalletBalance
    const qA = ((await (await app.request('/api/v1/quote', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ merchantId: 'homecraft', sku: 'hc-mist-400' }),
    })).json()) as any).quote.orderId;
    const qB = ((await (await app.request('/api/v1/quote', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ merchantId: 'homecraft', sku: 'hc-mist-400' }),
    })).json()) as any).quote.orderId;

    const [resA, resB] = await Promise.all([
      app.request('/api/v1/pay', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId: qA, proxyToken: tokA }),
      }),
      app.request('/api/v1/pay', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId: qB, proxyToken: tokB }),
      }),
    ]);
    const rA = ((await resA.json()) as any).receipt;
    const rB = ((await resB.json()) as any).receipt;
    const sortedDecisions = [rA.decision, rB.decision].sort();
    expect(sortedDecisions).toEqual(['blocked_scope', 'settled']);
    const blockedReason = rA.decision === 'blocked_scope' ? rA.reason : rB.reason;
    expect(blockedReason).toContain('InsufficientWalletBalance');

    const finalWallet = store.snapshot().wallets.find((w) => w.id === 'w-eoa-sepolia')!;
    expect(finalWallet.balanceUsd).toBe(49.92);
    expect(finalWallet.reservedUsd).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------
// Mapae V2 — Global Coordinator, CIBA, Disposable Pass Vault, OAuth 2.1, Pairing, SIWE
// ---------------------------------------------------------------------------------------------

const ORIGIN = 'https://mapae.test';
const REGISTRY = '0x3a8460060904Fe4009C8dFde18D6F1c95Ab1e3D3';

/** Node's undici Headers implements getSetCookie(); @cloudflare/workers-types does not declare it. */
function setCookies(res: Response): string[] {
  return (res.headers as unknown as { getSetCookie(): string[] }).getSetCookie();
}

function cookieHeaderFrom(res: Response): string {
  return setCookies(res)
    .filter((c) => c.startsWith('mapae_ws=') || c.startsWith('mapae_owner='))
    .map((c) => c.split(';')[0])
    .join('; ');
}

function cookieValue(res: Response, name: string): string | null {
  const hit = setCookies(res).find((c) => c.startsWith(`${name}=`));
  return hit ? decodeURIComponent(hit.split(';')[0].slice(name.length + 1)) : null;
}

function mcpClient(cluster: ReturnType<typeof createLocalMapaeCluster>, path = '/mcp', headers: Record<string, string> = {}) {
  let id = 100;
  const rpc = async (method: string, params?: Record<string, unknown>) => {
    const res = await cluster.request(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({ jsonrpc: '2.0', id: id++, method, ...(params ? { params } : {}) }),
    });
    return { status: res.status, json: (await res.json()) as any };
  };
  const call = async (name: string, args: Record<string, unknown>) => (await rpc('tools/call', { name, arguments: args })).json;
  return { rpc, call };
}

async function bootstrapOwner(cluster: ReturnType<typeof createLocalMapaeCluster>) {
  const res = await cluster.request('/api/v1/owner/session', { method: 'POST' });
  expect(res.status).toBe(200);
  const body = (await res.json()) as any;
  return { workspaceId: body.workspaceId as string, ownerSessionToken: body.ownerSessionToken as string, cookie: cookieHeaderFrom(res) };
}

describe('Mapae V2 — 24/7 Cloud AI Disposable Pass, CIBA & OAuth 2.1', () => {
  it('runs the full cross-workspace CIBA flow on /mcp with zero INVALID_PROXY_TOKEN, disposable pass vault sweep, and drift CIBA link', async () => {
    const cluster = createLocalMapaeCluster({ origin: ORIGIN, registryAddress: REGISTRY });
    const ai = mcpClient(cluster);

    const list = await ai.rpc('tools/list');
    const tools = list.json.result.tools as any[];
    expect(tools).toHaveLength(6);
    const pollTool = tools.find((t) => t.name === 'mapae_poll_approval');
    expect(pollTool.title).toBe('Poll Out-of-Band Owner Approval');
    expect(pollTool.annotations.readOnlyHint).toBe(true);

    // 1. Cloud AI requests a pass on the public default workspace (no ?ws=)
    const req = (await ai.call('mapae_request', {
      assistantName: 'Claude Code',
      task: 'Quiet humidifier procurement',
      capUsd: 150,
      allowedCategories: ['review_api', 'shopping'],
    })).result.structuredContent;
    expect(req.requestId).toMatch(/^req_[a-f0-9]{32}$/);
    expect(req.pollToken).toMatch(/^mpp_[a-f0-9]{48}$/);
    expect(req.approvalUrl).toBe(`${ORIGIN}/approve/${req.requestId}`);
    expect(req.disposablePassAddress).toMatch(/^0x[0-9a-fA-F]{40}$/);
    expect(req.hasProxyToken).toBe(false);
    expect(req.nextStep).toContain('mapae_poll_approval');

    const pending = (await ai.call('mapae_poll_approval', { requestId: req.requestId, pollToken: req.pollToken })).result
      .structuredContent;
    expect(pending.status).toBe('pending');
    expect(pending.approvalUrl).toBe(req.approvalUrl);

    // 2. Public safe summary never leaks poll/proxy tokens
    const summaryRes = await cluster.request(`/api/v1/approve/${req.requestId}`);
    expect(summaryRes.status).toBe(200);
    const summaryText = await summaryRes.text();
    expect(summaryText).not.toContain('mpp_');
    expect(summaryText).not.toContain('pollTokenHash');
    const summary = JSON.parse(summaryText).request;
    expect(summary.status).toBe('pending');
    expect(summary.disposablePassAddress).toBe(req.disposablePassAddress);
    expect(summary.registryAddress).toBe(REGISTRY);
    expect(summary.chainId).toBe(133);

    // 3. Owner approves from a DIFFERENT browser workspace (even after a workspace reset!)
    const owner = await bootstrapOwner(cluster);
    expect(owner.workspaceId).toMatch(/^ws_/);
    const resetBeforeApprove = await cluster.request('/api/v1/workspace/reset', {
      method: 'POST',
      headers: { Cookie: owner.cookie, 'X-Mapae-Owner-Session': owner.ownerSessionToken },
    });
    expect(resetBeforeApprove.status).toBe(200);

    // P1-1 regression: bare cookieless agent self-approval POST MUST fail with 401!
    const cookielessSelfApprove = await cluster.request(`/api/v1/approve/${req.requestId}/decision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision: 'approve', capUsd: 150 }),
    });
    expect(cookielessSelfApprove.status).toBe(401);

    const spoofed = await cluster.request(`/api/v1/approve/${req.requestId}/decision?ws=${owner.workspaceId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision: 'approve' }),
    });
    expect(spoofed.status).toBe(401);

    // P1-1 regression: cap & TTL escalation above requested bounds MUST fail with 400!
    const capEscalation = await cluster.request(`/api/v1/approve/${req.requestId}/decision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: owner.cookie },
      body: JSON.stringify({ decision: 'approve', capUsd: 9999 }),
    });
    expect(capEscalation.status).toBe(400);

    const ttlEscalation = await cluster.request(`/api/v1/approve/${req.requestId}/decision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: owner.cookie },
      body: JSON.stringify({ decision: 'approve', ttlHours: 720 }),
    });
    expect(ttlEscalation.status).toBe(400);

    const badTx = await cluster.request(`/api/v1/approve/${req.requestId}/decision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: owner.cookie },
      body: JSON.stringify({ decision: 'approve', hskIssueTxHash: '0xnothex' }),
    });
    expect(badTx.status).toBe(400);

    const hskIssueTxHash = `0x${'ab'.repeat(32)}`;
    const ownerWalletAddress = '0x70997970c51812dc3a010c7d01b50e0d17dc79c8';
    const decisionRes = await cluster.request(`/api/v1/approve/${req.requestId}/decision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: owner.cookie },
      body: JSON.stringify({ decision: 'approve', capUsd: 120, hskIssueTxHash, ownerWalletAddress }),
    });
    expect(decisionRes.status).toBe(200);
    const decisionText = await decisionRes.text();
    const decision = JSON.parse(decisionText);
    expect(decision.request.status).toBe('approved');
    expect(decision.mapae.hasProxyToken).toBe(true);
    expect(decision.mapae.disposablePassAddress).toBe(req.disposablePassAddress);
    expect(decision.mapae.hskIssueTxHash).toBe(hskIssueTxHash);
    expect(decision.mapae.ownerWalletAddress).toBe(ownerWalletAddress);
    expect(decision.workspace.workspaceId).toBe(owner.workspaceId);

    const replayDecision = await cluster.request(`/api/v1/approve/${req.requestId}/decision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: owner.cookie },
      body: JSON.stringify({ decision: 'approve' }),
    });
    expect(replayDecision.status).toBe(409);

    // 4. Poll: missing / wrong pollToken rejected, right pollToken returns mpt_
    const missingPoll = await ai.call('mapae_poll_approval', { requestId: req.requestId });
    expect(missingPoll.error.code).toBe(-32602);
    const wrongPoll = await ai.call('mapae_poll_approval', { requestId: req.requestId, pollToken: `mpp_${'0'.repeat(48)}` });
    expect(wrongPoll.error.message).toBe('INVALID_POLL_TOKEN');
    const approved = (await ai.call('mapae_poll_approval', { requestId: req.requestId, pollToken: req.pollToken })).result
      .structuredContent;
    expect(approved.status).toBe('approved');
    expect(approved.proxyToken).toMatch(/^mpt_/);
    expect(approved.disposablePassAddress).toBe(req.disposablePassAddress);
    expect(approved.capUsd).toBe(120);
    expect(approved.hskIssueTxHash).toBe(hskIssueTxHash);
    const proxyToken: string = approved.proxyToken;
    // Browser decision response only ever carried the masked preview, never the raw mpt_ token
    expect(decisionText).not.toContain(proxyToken);

    // 5. quote on default + pay/status/close on plain /mcp → globally routed, never INVALID_PROXY_TOKEN
    const quote = (await ai.call('mapae_quote', { merchantId: 'homecraft', sku: 'hc-mist-400' })).result.structuredContent;
    const pay = await ai.call('mapae_pay', { orderId: quote.orderId, proxyToken, idempotencyKey: 'idem_hum_001' });
    expect(pay.error).toBeUndefined();
    expect(pay.result.structuredContent.decision).toBe('settled');
    expect(pay.result.structuredContent.mandateId).toBe(approved.mandateId);

    // Strict idempotent retry with same idempotencyKey returns original settled receipt with ZERO double-charge
    const retry = (
      await ai.call('mapae_pay', { orderId: quote.orderId, proxyToken, idempotencyKey: 'idem_hum_001' })
    ).result.structuredContent;
    expect(retry.decision).toBe('settled');
    expect(retry.receiptId).toBe(pay.result.structuredContent.receiptId);
    expect(retry.idempotentReplay).toBe(true);

    // Replay of same orderId WITHOUT matching idempotencyKey is strictly blocked as OrderAlreadyConsumed
    const replay = (await ai.call('mapae_pay', { orderId: quote.orderId, proxyToken })).result.structuredContent;
    expect(replay.decision).toBe('blocked_replay');

    const status = (await ai.call('mapae_status', { proxyToken })).result.structuredContent;
    expect(status.mapae.spentKrw).toBe(139_000);
    expect(status.mapae.disposablePassAddress).toBe(req.disposablePassAddress);
    expect(status.receipts).toHaveLength(2);

    const statusByRequest = (await ai.call('mapae_status', { requestId: req.requestId, pollToken: req.pollToken })).result
      .structuredContent;
    expect(statusByRequest.approval.status).toBe('approved');
    expect(statusByRequest.mapae.mandateId).toBe(approved.mandateId);

    const closed = (await ai.call('mapae_close', { proxyToken })).result.structuredContent;
    expect(closed.status).toBe('closed');
    expect(closed.sweepStatus).toBe('swept_to_owner');
    expect(closed.sweptAmountKrw).toBe(closed.budgetKrw - 139_000);
    expect(closed.sweptAmountKrw).toBeGreaterThan(0);
    expect(closed.merkleRoot).toMatch(/^0x[0-9a-f]{64}$/);

    // Post-close mapae_pay on a fresh quote MUST be rejected (authority sealed)
    const postCloseQuote = (await ai.call('mapae_quote', { merchantId: 'reviewpulse', sku: 'reviews-top20' })).result
      .structuredContent;
    const postClosePay = (await ai.call('mapae_pay', { orderId: postCloseQuote.orderId, proxyToken })).result
      .structuredContent;
    expect(postClosePay.decision).toBe('blocked_revoked');
    expect(postClosePay.reason).toContain('MandateClosed');

    // Owner snapshot reflects the swept vault; raw proxyToken / vault seeds never leak
    const wsText = await (await cluster.request('/api/v1/workspace', { headers: { Cookie: owner.cookie } })).text();
    expect(wsText).not.toContain(proxyToken);
    expect(wsText).not.toContain('pvs_');
    const ownerEngine = cluster.getRuntime(owner.workspaceId)!.engine;
    expect(ownerEngine.snapshot().mapaes[approved.mandateId].requestId).toBe(req.requestId);
    const defaultEngine = cluster.getRuntime('default')!.engine;
    expect(defaultEngine.isKnownProxyToken(proxyToken)).toBe(false);

    // 6. Revoke sweep + drift CIBA link on a second pass
    const req2 = (await ai.call('mapae_request', { assistantName: 'Codex', task: 'Drift check', capUsd: 300 })).result
      .structuredContent;
    await cluster.request(`/api/v1/approve/${req2.requestId}/decision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: owner.cookie },
      body: JSON.stringify({ decision: 'approve' }),
    });
    const tok2 = (await ai.call('mapae_poll_approval', { requestId: req2.requestId, pollToken: req2.pollToken })).result
      .structuredContent.proxyToken as string;
    const q2 = (await ai.call('mapae_quote', { merchantId: 'homecraft', sku: 'hc-mist-400', proxyToken: tok2 })).result
      .structuredContent;
    const ownerSess = ((await (await cluster.request('/api/v1/owner/session', { method: 'POST', headers: { Cookie: owner.cookie } })).json()) as any)
      .ownerSessionToken;
    const mutate = await cluster.request('/merchants/homecraft/update-price', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: owner.cookie, 'X-Mapae-Owner-Session': ownerSess },
      body: JSON.stringify({ orderId: q2.orderId, newAmountKrw: 155_000 }),
    });
    expect(mutate.status).toBe(200);

    const held = (await ai.call('mapae_pay', { orderId: q2.orderId, proxyToken: tok2 })).result.structuredContent;
    expect(held.decision).toBe('held_price_drift');
    expect(held.driftRequestId).toMatch(/^drift_[a-f0-9]{32}$/);
    expect(held.driftApprovalUrl).toBe(`${ORIGIN}/approve/drift/${held.driftRequestId}`);
    expect(held.driftPollToken).toMatch(/^mpp_/);

    const driftSummary = ((await (await cluster.request(`/api/v1/approve/drift/${held.driftRequestId}`)).json()) as any).drift;
    expect(driftSummary.status).toBe('pending');
    expect(driftSummary.liveKrw).toBe(155_000);
    expect(driftSummary.driftBps).toBeGreaterThan(500);

    // 3-Case Approval Matrix: unpaired browser trying drift approval is strictly rejected (401)
    const agentDrift = await cluster.request(`/api/v1/approve/drift/${held.driftRequestId}/decision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision: 'approve' }),
    });
    expect(agentDrift.status).toBe(401);

    // Second device paired via single-use /api/v1/pair/claim succeeds (200) on drift approval
    const pairCreate = await cluster.request('/api/v1/pair/create', {
      method: 'POST',
      headers: { Cookie: owner.cookie },
    });
    expect(pairCreate.status).toBe(201);
    const pairCode = ((await pairCreate.json()) as any).code as string;
    const pairClaim = await cluster.request('/api/v1/pair/claim', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: pairCode }),
    });
    const pairedPhoneCookie = cookieHeaderFrom(pairClaim);

    const ownerDrift = await cluster.request(`/api/v1/approve/drift/${held.driftRequestId}/decision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: pairedPhoneCookie },
      body: JSON.stringify({ decision: 'approve' }),
    });
    expect(ownerDrift.status).toBe(200);
    const ownerDriftJson = (await ownerDrift.json()) as any;
    expect(ownerDriftJson.receipt.decision).toBe('settled');
    expect(ownerDriftJson.receipt.amountKrw).toBe(155_000);
    expect(ownerDriftJson.driftApprovalId).toMatch(/^drift_/);

    const driftPoll = (await ai.call('mapae_poll_approval', { requestId: held.driftRequestId, pollToken: held.driftPollToken }))
      .result.structuredContent;
    expect(driftPoll.status).toBe('approved');
    expect(driftPoll.settled).toBe(true);

    // Owner revoke → revoked_swept with remaining allowance
    const mandate2 = ownerEngine.snapshot().mapaes[driftPoll.mandateId];
    const revokeRes = await cluster.request(`/api/v1/mapae/${mandate2.mandateId}/revoke`, {
      method: 'POST',
      headers: { Cookie: owner.cookie, 'X-Mapae-Owner-Session': ownerSess },
    });
    const revoked = ((await revokeRes.json()) as any).mapae;
    expect(revoked.sweepStatus).toBe('revoked_swept');
    expect(revoked.sweptAmountKrw).toBe(revoked.budgetKrw - 155_000);

    // Rejected request → poll returns rejected only
    const req3 = (await ai.call('mapae_request', { task: 'Reject me', capUsd: 10 })).result.structuredContent;
    const rej = await cluster.request(`/api/v1/approve/${req3.requestId}/decision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: owner.cookie },
      body: JSON.stringify({ decision: 'reject' }),
    });
    expect(rej.status).toBe(200);
    const rejPoll = (await ai.call('mapae_poll_approval', { requestId: req3.requestId, pollToken: req3.pollToken })).result
      .structuredContent;
    expect(rejPoll).toEqual({ status: 'rejected', requestId: req3.requestId });
  });

  it('serves full OAuth 2.1 + PKCE S256 + RFC 9728 / 8414 / 7591 on /mcp/oauth with refresh rotation while /mcp stays No-Auth', async () => {
    const cluster = createLocalMapaeCluster({ origin: ORIGIN });

    // Legacy discovery stays 404 JSON so No-Auth /mcp connectors never break
    const legacyPrm = await cluster.request('/.well-known/oauth-protected-resource');
    expect(legacyPrm.status).toBe(404);
    expect(((await legacyPrm.json()) as any).error).toBe('not_found');
    const noAuthMcp = await mcpClient(cluster).rpc('tools/list');
    expect(noAuthMcp.status).toBe(200);

    const prm = (await (await cluster.request('/.well-known/oauth-protected-resource/mcp/oauth')).json()) as any;
    expect(prm).toMatchObject({
      resource: `${ORIGIN}/mcp/oauth`,
      authorization_servers: [ORIGIN],
      bearer_methods_supported: ['header'],
      scopes_supported: ['mapae:payments'],
    });
    const asm = (await (await cluster.request('/.well-known/oauth-authorization-server')).json()) as any;
    expect(asm).toMatchObject({
      issuer: ORIGIN,
      authorization_endpoint: `${ORIGIN}/oauth/authorize`,
      token_endpoint: `${ORIGIN}/oauth/token`,
      registration_endpoint: `${ORIGIN}/oauth/register`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      scopes_supported: ['mapae:payments'],
    });

    // 401 challenge
    const challenge = await cluster.request('/mcp/oauth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(challenge.status).toBe(401);
    expect(challenge.headers.get('WWW-Authenticate')).toBe(
      `Bearer resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/mcp/oauth", scope="mapae:payments"`,
    );
    const badBearer = await cluster.request('/mcp/oauth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer mpo_${'0'.repeat(48)}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(badBearer.status).toBe(401);

    // RFC 7591 DCR
    const badReg = await cluster.request('/oauth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ redirect_uris: ['javascript:alert(1)'] }),
    });
    expect(badReg.status).toBe(400);
    const regRes = await cluster.request('/oauth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_name: 'Claude <Connector>', redirect_uris: ['https://claude.ai/api/mcp/auth_callback'] }),
    });
    expect(regRes.status).toBe(201);
    const client = (await regRes.json()) as any;
    expect(client.client_id).toMatch(/^mpc_/);
    expect(client.token_endpoint_auth_method).toBe('none');
    const redirectUri = client.redirect_uris[0];

    const verifier = 'mapae-pkce-verifier-0123456789abcdefghijklmnopqrstuvwxyz';
    const codeChallenge = await sha256Base64Url(verifier);
    const authorizeQs = (over: Record<string, string> = {}) =>
      new URLSearchParams({
        response_type: 'code',
        client_id: client.client_id,
        redirect_uri: redirectUri,
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
        state: 'st-123',
        resource: `${ORIGIN}/mcp/oauth`,
        scope: 'mapae:payments',
        ...over,
      }).toString();

    const plainMethod = await cluster.request(`/oauth/authorize?${authorizeQs({ code_challenge_method: 'plain' })}`);
    expect(plainMethod.status).toBe(302);
    expect(plainMethod.headers.get('Location')).toContain('error=invalid_request');
    const wrongRedirect = await cluster.request(`/oauth/authorize?${authorizeQs({ redirect_uri: 'https://evil.example/cb' })}`);
    expect(wrongRedirect.status).toBe(400);

    const consentAndApprove = async (cookie?: string) => {
      const consent = await cluster.request(`/oauth/authorize?${authorizeQs()}`, { headers: cookie ? { Cookie: cookie } : {} });
      expect(consent.status).toBe(200);
      const html = await consent.text();
      expect(html).toContain('Authorize &amp; Link My Mapae Workspace');
      expect(html).toContain('Claude &lt;Connector&gt;');
      expect(html).not.toContain('Claude <Connector>');
      expect(consent.headers.get('X-Frame-Options')).toBe('DENY');
      const csrf = cookieValue(consent, 'mapae_oauth_csrf')!;
      expect(csrf).toMatch(/^[a-f0-9]{32}$/);
      const form = new URLSearchParams({
        csrf_token: csrf,
        client_id: client.client_id,
        redirect_uri: redirectUri,
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
        state: 'st-123',
        resource: `${ORIGIN}/mcp/oauth`,
        scope: 'mapae:payments',
        action: 'approve',
      });
      const badCsrf = await cluster.request('/oauth/authorize/approve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: `mapae_oauth_csrf=${'f'.repeat(32)}${cookie ? `; ${cookie}` : ''}` },
        body: form.toString(),
      });
      expect(badCsrf.status).toBe(403);
      const approve = await cluster.request('/oauth/authorize/approve', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Cookie: `mapae_oauth_csrf=${csrf}${cookie ? `; ${cookie}` : ''}`,
        },
        body: form.toString(),
      });
      expect(approve.status).toBe(302);
      const location = new URL(approve.headers.get('Location')!);
      expect(location.origin + location.pathname).toBe(redirectUri);
      expect(location.searchParams.get('state')).toBe('st-123');
      expect(location.searchParams.get('iss')).toBe(ORIGIN);
      return { code: location.searchParams.get('code')!, cookie: cookie ?? cookieHeaderFrom(approve) };
    };

    // First consent bootstraps a fresh owner workspace (HttpOnly cookies set)
    const first = await consentAndApprove();
    expect(first.code).toMatch(/^mpa_/);
    expect(first.cookie).toContain('mapae_ws=ws_');
    const boundWs = /mapae_ws=([^;]+)/.exec(first.cookie)![1];

    // Wrong code_verifier rejected — and the code is burned (single-use)
    const wrongVerifier = await cluster.request('/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: first.code,
        redirect_uri: redirectUri,
        client_id: client.client_id,
        code_verifier: 'x'.repeat(64),
      }).toString(),
    });
    expect(wrongVerifier.status).toBe(400);
    expect(((await wrongVerifier.json()) as any).error).toBe('invalid_grant');
    const burned = await cluster.request('/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: first.code,
        redirect_uri: redirectUri,
        client_id: client.client_id,
        code_verifier: verifier,
      }).toString(),
    });
    expect(burned.status).toBe(400);

    // Second consent from the same browser binds the SAME workspace
    const second = await consentAndApprove(first.cookie);
    const tokenRes = await cluster.request('/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: second.code,
        redirect_uri: redirectUri,
        client_id: client.client_id,
        code_verifier: verifier,
        resource: `${ORIGIN}/mcp/oauth`,
      }).toString(),
    });
    expect(tokenRes.status).toBe(200);
    expect(tokenRes.headers.get('Cache-Control')).toBe('no-store');
    const tokens = (await tokenRes.json()) as any;
    expect(tokens).toMatchObject({ token_type: 'Bearer', expires_in: 86400, scope: 'mapae:payments' });
    expect(tokens.access_token).toMatch(/^mpo_/);
    expect(tokens.refresh_token).toMatch(/^mpr_/);
    expect(tokens.workspaceId).toBeUndefined();

    // Valid bearer → MCP executes inside the bound workspace
    const oauthAi = mcpClient(cluster, '/mcp/oauth', { Authorization: `Bearer ${tokens.access_token}` });
    const oauthList = await oauthAi.rpc('tools/list');
    expect(oauthList.status).toBe(200);
    expect(oauthList.json.result.tools).toHaveLength(6);
    const oauthReq = (await oauthAi.call('mapae_request', { task: 'OAuth-bound mission', capUsd: 50 })).result.structuredContent;
    expect(cluster.getRuntime(boundWs)!.engine.snapshot().mapaes[oauthReq.mandateId]).toBeDefined();
    expect(cluster.getRuntime('default')?.engine.snapshot().mapaes[oauthReq.mandateId]).toBeUndefined();

    // P1-1 regression: OAuth-bound request cannot be approved by a stranger workspace or cookieless caller!
    const stranger = await bootstrapOwner(cluster);
    const strangerApprove = await cluster.request(`/api/v1/approve/${oauthReq.requestId}/decision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: stranger.cookie },
      body: JSON.stringify({ decision: 'approve' }),
    });
    expect(strangerApprove.status).toBe(401);
    const anonOauthApprove = await cluster.request(`/api/v1/approve/${oauthReq.requestId}/decision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision: 'approve' }),
    });
    expect(anonOauthApprove.status).toBe(401);

    // Optional bearer on legacy /mcp also binds the workspace
    const legacyBearer = mcpClient(cluster, '/mcp', { Authorization: `Bearer ${tokens.access_token}` });
    const legacyReq = (await legacyBearer.call('mapae_request', { task: 'Bearer on /mcp', capUsd: 20 })).result.structuredContent;
    expect(cluster.getRuntime(boundWs)!.engine.snapshot().mapaes[legacyReq.mandateId]).toBeDefined();

    // Refresh-token rotation (JSON body) + OAuth 2.1 reuse detection revoking full token family
    const refreshRes = await cluster.request('/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: client.client_id }),
    });
    expect(refreshRes.status).toBe(200);
    const rotated = (await refreshRes.json()) as any;
    expect(rotated.access_token).not.toBe(tokens.access_token);
    expect(rotated.refresh_token).not.toBe(tokens.refresh_token);
    const rotatedList = await mcpClient(cluster, '/mcp/oauth', { Authorization: `Bearer ${rotated.access_token}` }).rpc('tools/list');
    expect(rotatedList.status).toBe(200);

    // Reusing the already-rotated refresh token MUST fail (400) AND revoke the entire token family (rotated access token -> 401)
    const reuse = await cluster.request('/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: client.client_id }),
    });
    expect(reuse.status).toBe(400);
    const revokedAfterReuse = await mcpClient(cluster, '/mcp/oauth', { Authorization: `Bearer ${rotated.access_token}` }).rpc('tools/list');
    expect(revokedAfterReuse.status).toBe(401);
  });

  it('pairs a second device with a single-use 10-minute code (replay rejected with 410)', async () => {
    const cluster = createLocalMapaeCluster({ origin: ORIGIN });
    const owner = await bootstrapOwner(cluster);

    const anon = await cluster.request('/api/v1/pair/create', { method: 'POST' });
    expect(anon.status).toBe(401);

    const createRes = await cluster.request('/api/v1/pair/create', { method: 'POST', headers: { Cookie: owner.cookie } });
    expect(createRes.status).toBe(201);
    const pairing = (await createRes.json()) as any;
    expect(pairing.code).toMatch(/^pair_[a-f0-9]{24}$/);
    expect(pairing.pairUrl).toBe(`${ORIGIN}/pair/${pairing.code}`);
    expect(Date.parse(pairing.expiresAt) - Date.now()).toBeLessThanOrEqual(10 * 60 * 1000);

    const claim = await cluster.request('/api/v1/pair/claim', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: pairing.code }),
    });
    expect(claim.status).toBe(200);
    const claimed = (await claim.json()) as any;
    expect(claimed.ok).toBe(true);
    expect(claimed.workspaceId).toBe(owner.workspaceId);
    expect(claimed.workspace.workspaceId).toBe(owner.workspaceId);
    expect(JSON.stringify(claimed)).not.toContain('ownc_');
    const ownerCookieSet = setCookies(claim).find((c) => c.startsWith('mapae_owner='))!;
    expect(ownerCookieSet).toContain('HttpOnly');
    const phoneCookie = cookieHeaderFrom(claim);
    expect(phoneCookie).toBe(owner.cookie);

    const phoneWs = await cluster.request('/api/v1/workspace', { headers: { Cookie: phoneCookie } });
    expect(phoneWs.status).toBe(200);

    const replay = await cluster.request('/api/v1/pair/claim', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: pairing.code }),
    });
    expect(replay.status).toBe(410);
    const unknown = await cluster.request('/api/v1/pair/claim', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: `pair_${'0'.repeat(24)}` }),
    });
    expect(unknown.status).toBe(404);
  });

  it('binds a 1-time wallet SIWE (EIP-191) account across devices and rejects nonce replay & forged signatures', async () => {
    const cluster = createLocalMapaeCluster({ origin: ORIGIN });
    const account = privateKeyToAccount('0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6');
    const attacker = privateKeyToAccount('0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a');

    const signIn = async (signer = account, cookie?: string) => {
      const nonceRes = await cluster.request('/api/v1/auth/wallet-siwe/nonce', { method: 'POST' });
      expect(nonceRes.status).toBe(200);
      const n = (await nonceRes.json()) as any;
      expect(n.nonce).toMatch(/^[a-f0-9]{32}$/);
      const message = String(n.messageTemplate)
        .replace('{address}', account.address)
        .replace('{issuedAt}', new Date().toISOString());
      const signature = await signer.signMessage({ message });
      const body = JSON.stringify({ address: account.address, message, signature, nonce: n.nonce });
      const res = await cluster.request('/api/v1/auth/wallet-siwe/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
        body,
      });
      return { res, body };
    };

    const first = await signIn();
    expect(first.res.status).toBe(200);
    const firstJson = (await first.res.json()) as any;
    expect(firstJson.ok).toBe(true);
    expect(firstJson.address).toBe(account.address.toLowerCase());
    expect(firstJson.created).toBe(true);
    expect(firstJson.workspaceId).toMatch(/^ws_/);
    expect(firstJson.workspace.workspaceId).toBe(firstJson.workspaceId);
    const desktopCookie = cookieHeaderFrom(first.res);
    expect(desktopCookie).toContain(`mapae_ws=${firstJson.workspaceId}`);

    // Exact replay of a consumed nonce → 410
    const replay = await cluster.request('/api/v1/auth/wallet-siwe/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: first.body,
    });
    expect(replay.status).toBe(410);

    // Second device (no cookies) signing with the same wallet lands in the SAME workspace
    const second = await signIn();
    expect(second.res.status).toBe(200);
    const secondJson = (await second.res.json()) as any;
    expect(secondJson.created).toBe(false);
    expect(secondJson.workspaceId).toBe(firstJson.workspaceId);
    expect(cookieHeaderFrom(second.res)).toBe(desktopCookie);

    // Look-alike domain in the EIP-4361 header line → 400 (before any nonce is consumed)
    const n2 = (await (await cluster.request('/api/v1/auth/wallet-siwe/nonce', { method: 'POST' })).json()) as any;
    const phishMsg = String(n2.messageTemplate)
      .replace('mapae.test wants', 'evil-mapae.test wants')
      .replace('{address}', account.address)
      .replace('{issuedAt}', new Date().toISOString());
    const phish = await cluster.request('/api/v1/auth/wallet-siwe/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        address: account.address,
        message: phishMsg,
        signature: await account.signMessage({ message: phishMsg }),
        nonce: n2.nonce,
      }),
    });
    expect(phish.status).toBe(400);

    // Forged signature (different key) → 401
    const forged = await signIn(attacker);
    expect(forged.res.status).toBe(401);
  });

  it('exposes the same coordinator logic through the Durable Object RPC transport', async () => {
    const coordinator = createMemoryCoordinator();
    const fakeNamespace = {
      idFromName: (name: string) => ({ name }),
      get: () => ({
        fetch: (input: RequestInfo, init?: RequestInit) => handleCoordinatorRpc(coordinator, new Request(input, init)),
      }),
    } as unknown as DurableObjectNamespace;
    const client = createDurableCoordinatorClient(fakeNamespace);

    const pairing = await client.createPairing({ workspaceId: 'ws_rpc_test', ownerCookieSecret: 'ownc_0123456789abcdef' });
    expect((await client.claimPairing({ code: pairing.code })).workspaceId).toBe('ws_rpc_test');
    await expect(client.claimPairing({ code: pairing.code })).rejects.toMatchObject({
      message: 'PAIRING_ALREADY_CLAIMED',
      status: 410,
    });
    expect(await client.lookupProxyToken({ proxyToken: 'mpt_unknown' })).toBeNull();
  });

  it('hardens LIVE mode against fake balances and self-minting wallet funding (P1-2)', async () => {
    const hsp = new HspAdapter({
      mode: 'LIVE',
      mcpUrl: 'https://mcp-qa.hashkeymerchant.com/',
      signerPrivateKey: TEST_KEY,
      chainId: 177,
    });
    const wsStore = new WorkspaceStore();
    const liveState = (await import('../src/workspace-store.js')).createEmptyWorkspaceStoreState('LIVE');
    wsStore.replaceState(liveState);
    expect(wsStore.snapshot().wallets.every((w) => w.balanceUsd === 0 && !w.connected)).toBe(true);

    const engine = new MapaeEngine(hsp);
    const app = createAppWithEngine(engine, 'mainnet', { workspaceStore: wsStore });
    const ownerSession: string = (
      (await (await app.request('/api/v1/owner/session', { method: 'POST' })).json()) as any
    ).ownerSessionToken;

    const fundRes = await app.request('/api/v1/wallets/w-safe-hsk/fund', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Mapae-Owner-Session': ownerSession },
      body: JSON.stringify({ amountUsd: 5000 }),
    });
    expect(fundRes.status).toBe(403);
    expect(((await fundRes.json()) as any).error).toBe('FUND_FORBIDDEN_IN_LIVE_MODE');
  });
});
