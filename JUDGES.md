# Mapae — 60-Second Judge Verification Guide (`JUDGES.md`)

> **HSK Chain Horizon Hackathon · Seoul — Track 2: Agent Payments & A2A Settlement**
>
> **One-Sentence Thesis**: Give any 24/7 commercial AI assistant a **1-time scoped spending authority pass** — never your main wallet, never a persistent wallet connection, never a private key in the agent VM.

---

## Step 1 — Independent Cross-Chain & Official HSP QA Proof Check (10 Seconds, Zero Keys)

```bash
node scripts/verify-proofs.mjs
```

This read-only script independently verifies **6 live proofs** against HashKey Chain Mainnet (`177`), Ethereum Sepolia, Blockscout APIs, and HashKey's Official HSP Public Flow API:
1. **`https://mapae.web-three.net/api/v1/health`** is live and wired to **HSK Chain Mainnet (`177`)** `MapaeRegistry` (`0x3a8460060904Fe4009C8dFde18D6F1c95Ab1e3D3`).
2. **DC-0 Single-Order Correlated Proof (`mandateId = 0x70ea28b9…ffce2`)**:
   - Reads HSK Mainnet (`177`) on-chain `mapaes(mandateId)` and proves **`spent === 100021`** equals the **exact Sepolia Official HSP QA `tokenTotalRaw` (`0.100021 USDC`, `payment-safe`, `MAPAE`, `attribution_verified: true`)** (`flow 3315c4c9-2677-43f9-b250-e874088acd3f`, Sepolia tx `0x974d55f8…ba959`).
   - Proves on-chain `scopeHash` matches merchant `0xca3290e106cfdabd86b0a213a99e51685b58d139`, `consumedOrders(mandateId, keccak256(flowId:sepoliaTx)) === true`, `receiptBatches(mandateId, 0).hspRef` anchors the exact flow+tx, and `revoke()` sealed remaining authority (`isEffectiveActive === false`).
   - Archives **all 4 live Mainnet custom-error reverts**: `MerchantNotInScope`, `OrderAlreadyConsumed`, `ExceedsMapaeCap`, and `ParentChainInactive`.
3. **`MapaeRegistry.sol`** is **Blockscout `is_fully_verified: true`** on **HSK Mainnet (`177`)** with all lifecycle txs confirmed.
4. **`MapaeMirror.sol`** is **Blockscout verified** on **Ethereum Sepolia (`11155111`)** as an ERC-165 Chainlink CCIP OffRamp receiver (`0xC878F6ea160433129f6733AFD50F6fE3E1f43d3a`).
5. **4 Live Official HSP QA Settlements** (`0.100021`, `0.050006`, `0.080017`, `0.120025` Circle USDC via EIP-3009 on Sepolia) all reached **`payment-safe`** with **`attribution_verified: true`** for merchant **`MAPAE`**.
6. **`https://mapae.web-three.net/mcp`** serves all 6 live Streamable HTTP MCP (`2025-03-26`) tools.

Full transaction links and revert selectors are cataloged in [`PROOF.md`](./PROOF.md).

---

## Step 2 — Try the Live 0-Click Console & Live Proof Inspector (30 Seconds)

1. Open **https://mapae.web-three.net/app** (zero login wall — every visitor gets an isolated Durable Object interactive sandbox immediately, clearly badged as Sandbox Mode with an **"Inspect Live Verified Proof"** modal linking directly to the DC-0 Mainnet + Sepolia transactions).
2. Press **`⌘K`** → run the **Humidifier Mission**:
   - Watch `3× $0.03` metered HTTP 402 ReviewPulse API lookups settle silently without popups.
   - Click the `$100.08` HomeCraft row to inspect the **7-step HSP EIP-712 trace**.
   - Observe the over-cap `$23.04` filter blocked automatically with **`ExceedsMapaeCap`**.
3. Open **Activity → Held** → click **`Approve drift`** on the `>5%` price-drift hold.
4. Open **Mandates** → click **`Revoke → Confirm`** on `mp_94a1` to watch the **Chainlink CCIP cascade** freeze child sub-agent `mp_94a2` and seal remaining spending authority.

---

## Step 3 — Test 24/7 Cloud AI Out-of-Band Approval, Cross-Device Sync & OAuth 2.1 (20 Seconds)

Connect any cloud or local AI assistant (`Claude`, `ChatGPT`, `Grok`, `Claude Code`, `Codex`, `Cursor`):
- **Instant CIBA Out-of-Band MCP**: `https://mapae.web-three.net/mcp`
  - Agent calls `mapae_request` → receives a global one-time **`approvalUrl`** (`/approve/req_...`) + derived **`disposablePassAddress`** + **`pollToken`**.
  - User opens `approvalUrl` on **any phone or desktop** → 1-Tap Instant Mint (or optional **1-Time EIP-6963 Wallet Sign** anchoring `MapaeRegistry.issue()` on HSK Mainnet `177` and immediately disconnecting).
  - Agent calls **`mapae_poll_approval`** → automatically receives its scoped `mpt_...` token (zero manual copy-paste, zero workspace cookie mismatch) and executes `mapae_quote → mapae_pay` (supports `idempotencyKey` retry protection) `→ mapae_close` (seals remaining authority & blocks post-close spend).
  - Price drift (`>5%`) emits a CIBA `driftApprovalUrl` (`/approve/drift/drift_...`) enforcing the **3-Case Security Matrix**: unpaired browsers are strictly rejected (`401`), while paired owner devices (via `/app/connections` single-use QR `/pair/:code` or 1-Time Wallet SIWE) approve and settle in 1 tap.
- **OAuth 2.1 + PKCE (`S256`) MCP**: `https://mapae.web-three.net/mcp/oauth`
  - RFC 9728 Protected Resource Metadata: `https://mapae.web-three.net/.well-known/oauth-protected-resource/mcp/oauth`
  - RFC 8414 Authorization Server Metadata: `https://mapae.web-three.net/.well-known/oauth-authorization-server`
  - Enforces PKCE `S256`, RFC 8707 `resource` binding, refresh-token rotation, and backward-compatible RFC 7591 DCR.

---

## Step 4 — Run Complete Automated Test & E2E Suites

```bash
pnpm install
pnpm build:web && pnpm typecheck && pnpm test   # Foundry (7) + Worker (10) + MCP shim (4)
node scripts/verify-proofs.mjs                  # 6/6 Independent Mainnet + HSP QA checks
pnpm verify:live                                # 11/11 Live HTTPS E2E against mapae.web-three.net
pnpm verify:browser                             # Real Headless Chrome interactive & mobile E2E
```
