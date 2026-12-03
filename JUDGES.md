# Mapae — 60-Second Judge Verification Guide (`JUDGES.md`)

> **HSK Chain Horizon Hackathon · Seoul — Track 2: Agent Payments & A2A Settlement**
>
> **One-Sentence Thesis**: Give any 24/7 commercial AI assistant a **1-time scoped spending authority pass** — never your main wallet, never a persistent wallet connection, never a private key in the agent VM.

---

## Step 1 — Independent Cross-Chain & Official HSP QA Proof Check (10 Seconds, Zero Keys)

```bash
node scripts/verify-proofs.mjs
```

This read-only script independently verifies **6 live proofs** directly against HashKey Chain Mainnet (`177`), Ethereum Sepolia, Blockscout APIs, and HashKey's Official HSP Public Flow API:
1. **`https://mapae.web-three.net/api/v1/health`** is live and wired to **HSK Chain Mainnet (`177`)** `MapaeRegistry` (`0x3a8460060904Fe4009C8dFde18D6F1c95Ab1e3D3`).
2. **DC-0 v2 Distinct-Signer Single-Order Correlated Proof (`mandateId = 0x149fe66c…e2a00`)**:
   - Verifies **`owner !== agentSigner`** on-chain (`owner` `0xAb2B…3098` executes `issue`/`revoke`; gas-only `agentSigner` `0x5F2B…95e8` with `0 USDC` executes `consume`/`anchorReceipts`) and real non-zero `salt` via `deriveMandateId(owner, salt)`.
   - Verifies Owner's **EIP-191 Drift Approval signature** (`+25%` / `+2500 bps`, `ecrecover` verified with self-attested timestamp) and verifies **on-chain block chronology**: **`issueBlock (08:05:07Z) <= sepoliaBlock (08:05:24Z) < consumeBlock (08:08:45Z)`**.
   - **Directly decodes Ethereum Sepolia ERC-20 USDC `Transfer` logs** from tx `0x66650301…2afc` (`flow 8e8aebdb-4d66-4bf0-a72d-2afc7cf643f7`) and proves HSK Mainnet `mapaes(mandateId).spent === 100041` equals the exact on-chain USDC debit (`$0.100041` to scoped merchant `0xca32…d139`).
   - Re-executes **3 live post-revoke Mainnet `eth_call` reverts** (`ParentChainInactive`, `Unauthorized` stranger consume, `Unauthorized` `agentSigner` revoke) and ABI-verifies **3 pre-revoke archived custom-error reverts** (`MerchantNotInScope`, `OrderAlreadyConsumed`, `ExceedsMapaeCap`).
3. **`MapaeRegistry.sol`** is **Blockscout `is_fully_verified: true`** on **HSK Mainnet (`177`)** with all lifecycle txs confirmed.
4. **`MapaeMirror.sol`** is **Blockscout verified** on **Ethereum Sepolia (`11155111`)** (`0xC878F6ea160433129f6733AFD50F6fE3E1f43d3a`) AND live-wired to accept **HSK Mainnet `177`** (`allowedSourceChains(7613811247471741961) === true`, tx `0x8a8b5693…b234`).
5. **5 Live Official HSP QA Settlements** (`0.100041`, `0.100021`, `0.050006`, `0.080017`, `0.120025` Circle USDC via EIP-3009 on Sepolia under `app_key=Z3I63VAI`, **5/5 `payment-finalized`**, 4 `attribution_verified: true`).
6. **`https://mapae.web-three.net/mcp`** serves all **6** live Streamable HTTP MCP (`2025-03-26`) tools alongside RFC 9728 OAuth 2.1 metadata on `/mcp/oauth`.

Full transaction links, architecture transparency note, and revert selectors are cataloged in [`PROOF.md`](./PROOF.md).

---

## Step 2 — Try the Live 0-Click Console & Live Proof Inspector (30 Seconds)

1. Open **https://mapae.web-three.net/app** (zero login wall — every visitor gets an isolated Durable Object interactive sandbox immediately, transparently badged as **Sandbox Mode** + **Sample sandbox data**, with an **"Inspect Live Verified Proof"** modal linking directly to the DC-0 v2 Mainnet + Sepolia transactions).
2. Press **`⌘K`** → run the **Humidifier Mission**:
   - Watch `3× $0.03` metered HTTP 402 ReviewPulse API lookups settle silently without popups.
   - Click the `$100.08` HomeCraft row to inspect the **7-step HSP EIP-712 trace** (signed by the pass's own derived key, explicitly labeled as off-chain Sandbox simulation — zero fabricated on-chain hashes).
   - Observe the over-cap `$23.04` filter blocked automatically with **`ExceedsMapaeCap`**.
3. Open **Activity → Held** → click **`Approve drift`** on the `>5%` price-drift hold.
4. Open **Mandates** → click **`Revoke → Confirm`** on `mp_94a1` to watch the cascading kill-switch freeze child sub-agent `mp_94a2` and seal remaining spending authority (`authorityStatus: sealed_revoked`, simulated CCIP in Sandbox).

---

## Step 3 — Test 24/7 Cloud AI Out-of-Band Approval, Cross-Device Sync & OAuth 2.1 (20 Seconds)

Connect any cloud or local AI assistant (`Claude`, `ChatGPT`, `Grok`, `Claude Code`, `Codex`, `Cursor`):
- **Instant CIBA Out-of-Band MCP**: `https://mapae.web-three.net/mcp`
  - Agent calls `mapae_request` → receives a global one-time **`approvalUrl`** (`/approve/req_...`) + derived **`disposablePassAddress`** + **`pollToken`**.
  - Owner opens `approvalUrl` → sees **Sandbox/Live mode badge**, **OAuth-verified vs Unverified requester badge**, **cap/merchant scope narrowing**, and proactive owner auth (1-time pairing code, 1-time Wallet SIWE, or explicit Sandbox session init — cookieless/forged POSTs are strictly rejected with **`401`**!).
  - Optional **1-Time EIP-6963 Wallet Sign** computes a real Solidity-compatible merchant Merkle root (`scopeHash`), broadcasts `MapaeRegistry.issue()` on HSK Mainnet `177`, verifies the tx on-chain (`hskIssueTxVerified`), and immediately disconnects the wallet.
  - Agent calls **`mapae_poll_approval`** → automatically receives its scoped `mpt_...` token and executes `mapae_quote → mapae_pay` (supports `idempotencyKey` retry protection even after close) `→ mapae_close` (idempotent authority seal, zero custodial sweep fields).
  - Price drift (`>5%`) emits a CIBA `driftApprovalUrl` (`/approve/drift/drift_...`) enforcing strict owner credentials (`401` for unpaired callers; paired devices via `/pair/:code` QR or 1-Time Wallet SIWE approve in 1 tap).
- **OAuth 2.1 + PKCE (`S256`) MCP**: `https://mapae.web-three.net/mcp/oauth`
  - RFC 9728 Protected Resource Metadata: `https://mapae.web-three.net/.well-known/oauth-protected-resource/mcp/oauth`
  - RFC 8414 Authorization Server Metadata: `https://mapae.web-three.net/.well-known/oauth-authorization-server`
  - Enforces PKCE `S256`, strict RFC 8707 `resource` binding (`/mcp/oauth` only), `1h` access token TTL, refresh-token rotation, auth-code replay family revocation, and RFC 7591 DCR.

---

## Step 4 — Run Complete Automated Test & E2E Suites

```bash
pnpm install
pnpm build:web && pnpm typecheck && pnpm test   # Foundry (7) + Worker (15) + MCP shim (4) = 26 tests
node scripts/verify-proofs.mjs                  # 6/6 Independent Mainnet + Sepolia Transfer + HSP QA checks
pnpm verify:live                                # 11/11 Live HTTPS E2E + security regressions
pnpm verify:browser                             # Real Headless Chrome interactive & 390px mobile E2E
```
