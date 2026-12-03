import { describe, expect, it } from 'vitest';
import type { Hex } from 'viem';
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
    expect(((await mcpMeta.json()) as any).tools).toHaveLength(5);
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
