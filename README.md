<div align="center">

# Mapae

**Give your AI assistant a scoped payment pass, never your wallet.**

*Task-scoped payment mandates, isolated 7-step HSP settlement, and Chainlink CCIP cross-chain kill-switch controls for commercial AI assistants on **HashKey Chain**.*

[![Live Demo](https://img.shields.io/badge/Live%20Demo-mapae.web--three.net-0d7a54?style=for-the-badge)](https://mapae.web-three.net)
[![Judge Guide](https://img.shields.io/badge/60s%20Judge%20Guide-JUDGES.md-2f5bea?style=for-the-badge)](./JUDGES.md)
[![Proof Ledger](https://img.shields.io/badge/DC--0%20Correlated%20Proof-PROOF.md-0d7a54?style=for-the-badge)](./PROOF.md)
[![Watch Demo Video](https://img.shields.io/badge/Demo%20Video-2m%2042s%201080p-e5484d?style=for-the-badge)](https://github.com/jungjipdo/mapae/releases/download/v1.0.0/mapae-hackathon-demo.mp4)
[![HashKey Mainnet 177](https://img.shields.io/badge/HashKey%20Mainnet%20177-Verified-2f5bea?style=for-the-badge)](https://hsk.blockscout.com/address/0x3a8460060904fe4009c8dfde18d6f1c95ab1e3d3)
[![MCP OAuth 2.1](https://img.shields.io/badge/MCP-2025--03--26%20%2B%20OAuth%202.1-101216?style=for-the-badge)](https://mapae.web-three.net/mcp)
[![License: MIT](https://img.shields.io/badge/License-MIT-666973?style=for-the-badge)](./LICENSE)

<br />

<img src="./docs/evidence/landing-hero-1440-light.png" alt="Mapae Landing Hero — Disposable payment passes for commercial AI assistants" width="100%" />

</div>

---

## Demo Video (`2m 42s` · `1080p 30fps`)

<div align="center">

<a href="https://github.com/jungjipdo/mapae/releases/download/v1.0.0/mapae-hackathon-demo.mp4">
  <img src="./docs/evidence/demo-video-poster.png" alt="Watch Mapae 1080p Live Hackathon Demo Video (2m 42s)" width="100%" />
</a>

[![Play / Download MP4 (1080p · 16.8 MB)](https://img.shields.io/badge/%E2%96%B6%20Watch%20%2F%20Download%20Demo%20MP4-1080p%20%C2%B7%202m%2042s-2f5bea?style=for-the-badge)](https://github.com/jungjipdo/mapae/releases/download/v1.0.0/mapae-hackathon-demo.mp4)
&nbsp;
[![Repo File](https://img.shields.io/badge/Repository%20File-docs%2Fevidence%2Fmapae--hackathon--demo.mp4-101216?style=for-the-badge)](./docs/evidence/mapae-hackathon-demo.mp4)

</div>

| Timestamp | Scene | Live Proof Demonstrated |
|---|---|---|
| `0:00 – 0:24` | **Problem & Landing** | Why agent payments fail today + live `mapae.web-three.net` Hero & 10 supported commercial/dev assistants |
| `0:24 – 0:44` | **4-Step StoryDeck** | Interactive mission cap (`$90`), silent HTTP 402 lookups, HSK cap enforcement, and 1-tap freeze |
| `0:44 – 1:05` | **Overview, MCP & 1-Tap Approval** | Live console overview → Claude Duet Streamable HTTP MCP config → 1-tap approval minting scoped `mpt_` proxy token |
| `1:05 – 1:29` | **End-to-End Mission & 7-Step HSP** | `⌘K` humidifier mission → 3× `$0.03` HTTP 402 auto-settled + `$100.08` 7-step HSP EIP-712 drawer + `$23.04` `Blocked · Cap` |
| `1:29 – 1:43` | **Price-Drift Guardrail (`>5%`)** | Automatic `Held · Drift` protection → 1-tap `Approve drift` signing inside isolated `MapaeSignerDO` |
| `1:43 – 2:01` | **Multi-Rail Treasury & CCIP Revoke** | Safe 2/3, Session Vault & EOA reservations → `mp_94a1` 1-tap revoke cascading via Chainlink CCIP to sub-agent `mp_94a2` |
| `2:01 – 2:25` | **Live On-Chain Verification** | Blockscout `Exact Match` verified `MapaeRegistry.sol` (HSK Testnet `133`) & `MapaeMirror.sol` (Sepolia `11155111`) |
| `2:25 – 2:42` | **5 Primitives & Verification Summary** | Full HashKey ecosystem architecture, test scoreboard (`16/16` unit/Foundry · `9/9` live HTTPS · `10/10` Chrome E2E) |

---

## Live Production Endpoints (V2 — 24/7 Cloud AI Disposable Pass & OAuth 2.1)

> **Judge Quick Start**: Read [`JUDGES.md`](./JUDGES.md) (60-second verification), [`PROOF.md`](./PROOF.md) (complete on-chain + Official HSP QA proof ledger), [`docs/PRODUCT_FEATURES.md`](./docs/PRODUCT_FEATURES.md) (full feature catalog), and [`docs/V2_PRODUCTION_PLAN.md`](./docs/V2_PRODUCTION_PLAN.md) (`DC-0..DC-12` completion checklist). Verify all 6 live on-chain & HSP proofs with zero private keys: `node scripts/verify-proofs.mjs`.

| Surface | Live URL | Description |
|---|---|---|
| **Web & Installable PWA** | https://mapae.web-three.net | Interactive landing, 4-step walkthrough, EN/KO, Light/Dark |
| **Owner Console App (0-Click)** | https://mapae.web-three.net/app | 5-view console + **Live Verified Proof Inspector** + 1-Time Scoped Spending Authority Passes |
| **Remote Streamable HTTP MCP** | https://mapae.web-three.net/mcp | 6 standard JSON-RPC 2.0 payment tools (`mapae_request`, `mapae_poll_approval`, `mapae_quote`, `mapae_pay`, `mapae_status`, `mapae_close`) with global coordinator routing |
| **OAuth 2.1 + PKCE (`S256`) MCP** | https://mapae.web-three.net/mcp/oauth | Spec-compliant MCP Auth (`RFC 9728` / `RFC 8414` / `RFC 7591` DCR / `RFC 8707` / refresh rotation) |
| **Mobile Out-of-Band Approval** | `https://mapae.web-three.net/approve/:requestId` | 1-Tap Pass Issuance + optional 1-Time EIP-6963 Wallet Anchor (`HSK Mainnet 177`, auto-disconnects) + `/approve/drift/:driftId` |
| **Cross-Device Pairing & SIWE** | `https://mapae.web-three.net/pair/:code` | Single-use 10-min QR pairing + 1-Time EIP-4361 Wallet SIWE sync |
| **Agent Skill & OpenAPI 3.1** | https://mapae.web-three.net/plugin/SKILL.md | Drop-in skill + [Manifest](https://mapae.web-three.net/plugin/manifest.json) + [OpenAPI 3.1](https://mapae.web-three.net/plugin/openapi.json) + [Well-Known](https://mapae.web-three.net/.well-known/ai-plugin.json) |

## Verified On-Chain Smart Contracts & DC-0 Single-Order Correlated Proof

| Layer / Contract | Network | Verified Address / Flow ID | Live On-Chain Proof |
|---|---|---|---|
| **DC-0 v2 Distinct-Signer Correlated Proof** | **HSK Mainnet (`177`) ↔ Official HSP QA (`Sepolia`)** | Mandate `0x149fe66c…e2a00` (distinct `owner` ≠ gas-only `agentSigner`) ↔ Flow [`8e8aebdb-4d66-4bf0-a72d-2afc7cf643f7`](https://merchant-qa.hashkeymerchant.com/api/v1/payment/flow/8e8aebdb-4d66-4bf0-a72d-2afc7cf643f7) (`app_key=Z3I63VAI`) | Exact `100,041` micro-USDC decoded directly from Sepolia ERC-20 `Transfer` logs (`$0.100041`, pre-payment EIP-191 `+25%` drift sig): Sepolia [`0x66650301…2afc`](https://eth-sepolia.blockscout.com/tx/0x66650301a24079a0a06ec226840b2e9a0eae449b13a4d2ba8c16474bbde32afc) ↔ HSK [`issue`](https://hsk.blockscout.com/tx/0xc3f8373eb8c0e782a6f830f8a269dccb8b682fa7943a7f495db7dd90914328db) · [`consume(100041)`](https://hsk.blockscout.com/tx/0x2f73711969645024898b6d32052c81587961fd86f6b45ddd966371fb3890ee18) · [`anchorReceipts`](https://hsk.blockscout.com/tx/0x89997b5a1855a883fb2e467de908d1aa9e1feb53db3f3f821657736acc65fbaa) · [`revoke`](https://hsk.blockscout.com/tx/0xf3dfd0618af3449d84e8df08fbc5a3b019fb6381a795d11d617e9f826b41a709) + 6 live reverts ([`correlated-e2e-proof.json`](./docs/evidence/correlated-e2e-proof.json)) |
| **Official HSP QA Gateway (`5/5 payment-finalized`)** | **Ethereum Sepolia (`11155111`)** · Circle USDC (`eip3009`) | 5 live `MAPAE` (`Z3I63VAI`) settlements across 3 distinct payees (`0.100041`, `0.100021`, `0.050006`, `0.080017`, `0.120025` USDC; 5/5 `payment-finalized`, 4 `attribution_verified: true`) | [`0x6665…2afc`](https://eth-sepolia.blockscout.com/tx/0x66650301a24079a0a06ec226840b2e9a0eae449b13a4d2ba8c16474bbde32afc) · [`0x974d…a959`](https://eth-sepolia.blockscout.com/tx/0x974d55f8e6408607fd1dae553992c38190ba2dd5b725fdbddce6bd5d01bba959) · [`0x424e…247f`](https://eth-sepolia.blockscout.com/tx/0x424e967d30f7148c6877d54ca981f3d3003304e84523ea3a608da4c5411d247f) · [`0x5a7f…dd5f`](https://eth-sepolia.blockscout.com/tx/0x5a7f1d87e0b150d6fc76c123c76a0bc4c2716d724fb6aa559b4fb27c6e7fdd5f) · [`0x5d89…ae3b`](https://eth-sepolia.blockscout.com/tx/0x5d891c2c9fbdf7af1e184500d72175b14e471db00031dacf0c008b27a030ae3b) · [PROOF.md](./PROOF.md) |
| **`MapaeRegistry.sol`** | **HashKey Chain Mainnet (`177`)** | [`0x3a8460060904Fe4009C8dFde18D6F1c95Ab1e3D3`](https://hsk.blockscout.com/address/0x3a8460060904fe4009c8dfde18d6f1c95ab1e3d3) (**`is_fully_verified: true`**) | [Deploy](https://hsk.blockscout.com/tx/0xa385d20e92e4e0367359f55cbf59d5db3fa329e30953cd69c14e117c55c2db63) · Full Guardrail Proof ([`hsk-mainnet-proof.json`](./docs/evidence/hsk-mainnet-proof.json)) |
| **`MapaeRegistry.sol`** | **HashKey Chain Testnet (`133`)** | [`0x802e24b4663e25D3d8F00b5E76b577EDEDCE0318`](https://testnet-explorer.hskchain.net/address/0x802e24b4663e25d3d8f00b5e76b577ededce0318) | [Deploy](https://testnet-explorer.hskchain.net/tx/0xcc6546165c406964bd8880be5afb28d19a062e36c3c24d4e53ca3c3699d09cf8) · [`issue()`](https://testnet-explorer.hskchain.net/tx/0x0ba71ae56251cf7df62235bf72a934a9e5c27c46c83d4576cd0b85677cf84a7d) · [`consume()`](https://testnet-explorer.hskchain.net/tx/0x1e2b4e6ca6fe04b7570d54295debd396a52fbbe6344e1414570dd2031c1e194b) |
| **`MapaeMirror.sol`** | **Ethereum Sepolia (`11155111`)** | [`0xC878F6ea160433129f6733AFD50F6fE3E1f43d3a`](https://eth-sepolia.blockscout.com/address/0xc878f6ea160433129f6733afd50f6fe3e1f43d3a) | [Deploy](https://eth-sepolia.blockscout.com/tx/0x275af8cfdc5597e4dd2387b79e73c48611a1f696cfd0a1e21630de1ae1527833) · [HSK 177 Source Wired](https://eth-sepolia.blockscout.com/tx/0x8a8b56933b7060c0da45082c5706ee9970ca24cfa9060471bfb676faa917b234) · [HSK 133 Source Wired](https://eth-sepolia.blockscout.com/tx/0xf430bac19840f534a214e634f8c84be769fb8d73c03123067c428b198df58219) |

> **Runtime Transparency & Non-Custodial Authority Model**: Mapae has completed **5 real live settlements on HashKey's official HSP QA MCP server (`https://mcp-qa.hashkeymerchant.com/`)** (including the **DC-0 v2 distinct-signer correlated run** linking directly decoded Sepolia `100,041` micro-USDC `Transfer` logs to HSK Mainnet `177` `MapaeRegistry.consume(100041)` + 6 live custom-error reverts) — independently verifiable with `node scripts/verify-proofs.mjs`. Because Cloudflare Workers egress IPs are dynamic (outside HSP QA's static IP allowlist), the hosted interactive console (`https://mapae.web-three.net`) transparently displays a **Sandbox Mode** badge and emits `onchainAnchored: false` / `ccipStatus: simulated` (zero fabricated tx hashes) alongside an inline **Live Verified Proof Inspector**, running **real per-pass `viem` EIP-712 signing**, **per-visitor isolated Durable Objects (`MapaeSignerDO`)**, **non-custodial 1-time scoped spending authority passes** (`authorityStatus` + `releasedAuthorityUsd`, zero custodial sweep), **owner-authenticated CIBA out-of-band mobile approval**, and **OAuth 2.1 + PKCE `S256`**.

---

## Why Mapae?

Commercial AI assistants (`Claude Duet`, `OpenAI dots`, `Perplexity Computer`, `Gemini Spark`, `Grok Bot`, `Meta Muse`, `Pickle`, `Manus Cue`, `Cursor`, `Claude Code`) can already browse merchants and invoke paid APIs — yet payments fail in three predictable ways:

1. **Raw Credential Exposure** — Handing credit cards or wallet private keys directly to an untrusted agent runtime.
2. **Unbounded Spend Loops** — Runaway tool calls draining funds before a human can intervene.
3. **Approval Fatigue** — Interrupting the user on every `$0.03` metered API call instead of approving one mission budget once.

**Mapae** — inspired by the Joseon royal *Mapae* travel warrant (scoped authority, fixed allowance, instant recall) — issues a **single-task proxy pass (`mpt_...`)** with **0 private keys** in the assistant VM. Metered HTTP 402 lookups auto-settle silently inside the limit, unexpected price drift holds for 1-tap owner approval, over-cap attempts revert on-chain (`ExceedsMapaeCap`), and one-tap revocation freezes every chain via **Chainlink CCIP**.

---

## Product Preview

<table>
  <tr>
    <td width="50%">
      <img src="./docs/evidence/ko-app-activity-1440-light.png" alt="Settlement Ledger & Drift Approval" />
      <br /><sub><b>Settlement Ledger</b> — 7-step HSP EIP-712 traces, HTTP 402 auto-settlements, cap blocks, and 1-tap drift approval</sub>
    </td>
    <td width="50%">
      <img src="./docs/evidence/ko-app-mandates-1440-light.png" alt="Payment Mandates & CCIP Propagation" />
      <br /><sub><b>Mandates &amp; CCIP Kill-Switch</b> — Hierarchical sub-agent delegation with instant cross-chain revocation</sub>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="./docs/evidence/ko-app-connections-1440-light.png" alt="Commercial AI Assistants & MCP Hub" />
      <br /><sub><b>Assistants &amp; MCP Hub</b> — 10 commercial/dev assistant surfaces with isolated per-workspace MCP endpoints</sub>
    </td>
    <td width="50%">
      <img src="./docs/evidence/app-overview-1440-dark.png" alt="Treasury Overview (Dark Mode)" />
      <br /><sub><b>Treasury Overview (Dark)</b> — Real-time spend velocity, budget guardrails, protocol mix, and utilization heatmap</sub>
    </td>
  </tr>
</table>

---

## Architecture — 5 HashKey Ecosystem Primitives

```mermaid
flowchart LR
    AI["Commercial AI Assistants<br/>(0 Private Keys · mpt_ Token Only)"]
    MCP["MCP · SKILL.md · OpenAPI 3.1<br/>HTTP 402 · Browser Pay"]
    DO["Cloudflare MapaeSignerDO<br/>(Isolated Signer + Atomic Policy Guard<br/>7-Step HSP + viem EIP-712)"]
    HSK["MapaeRegistry.sol<br/>(HashKey Chain 133 / 177)<br/>Caps · Merkle Scope · Anchors"]
    CCIP["MapaeMirror.sol<br/>(Sepolia / Base via Chainlink CCIP)<br/>ERC-165 Cross-Chain Kill-Switch"]

    AI --> MCP --> DO
    DO --> HSK
    HSK -- "revokeAndPropagate()" --> CCIP
```

| # | HashKey Primitive | Key Files | What It Does |
|---|---|---|---|
| **1** | **MCP & Commercial Plugin** | [`apps/worker/src/mcp-server.ts`](./apps/worker/src/mcp-server.ts), [`packages/mapae-mcp/`](./packages/mapae-mcp/), [`plugin/`](./plugin/) | 6 standard MCP tools (`mapae_request`, `mapae_poll_approval`, `mapae_quote`, `mapae_pay`, `mapae_status`, `mapae_close`), zero-key stdio shim (`npx mapae-mcp`), OAuth 2.1 + PKCE `S256`, `SKILL.md`, OpenAPI 3.1, and Browser Pay checkout |
| **2** | **Payment Mandate Ledger** | [`contracts/src/MapaeRegistry.sol`](./contracts/src/MapaeRegistry.sol) | Cumulative spend caps across parent/child delegation trees (`ExceedsMapaeCap`), Merkle merchant allowlists (`MerchantNotInScope`), root-tree replay guard (`OrderAlreadyConsumed`), and receipt Merkle anchoring |
| **3** | **HSP 7-Step Settlement** | [`apps/worker/src/hsp-adapter.ts`](./apps/worker/src/hsp-adapter.ts), [`apps/worker/src/engine.ts`](./apps/worker/src/engine.ts) | `create_order → get_order → prepare_payment → eip712_sign → finalize_payment → submit_payment → query_payment` inside isolated `MapaeSignerDO` with price-drift hold (`>5%`) and atomic integer-cent reservation |
| **4** | **Multi-Wallet & Multi-Rail** | [`apps/worker/src/workspace-store.ts`](./apps/worker/src/workspace-store.ts), [`apps/web/src/app/WalletsPage.tsx`](./apps/web/src/app/WalletsPage.tsx) | EOA, Safe Multisig 2/3, and Session Vault controls across HSP Stablecoin (`USDC`/`USDT`), EIP-3009 Gasless, HTTP 402, Standing Mandates, and Chainlink CCIP |
| **5** | **Chainlink CCIP Kill-Switch** | [`contracts/src/MapaeMirror.sol`](./contracts/src/MapaeMirror.sol) | ERC-165 OffRamp receiver propagating 1-tap HSK revocations to Ethereum Sepolia & Base mirrors, immediately blocking parents and all delegated descendants |

For the full security boundary specification (HttpOnly `mapae_owner` vs `?ws=` isolation, concurrent wallet reservation, and strict 2-step HTTP 402 idempotency), see [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md).

---

## Connect Any Assistant in 10 Seconds

### Remote Streamable HTTP MCP (Claude / OpenAI / Grok / Perplexity)

```json
{
  "mcpServers": {
    "mapae": {
      "type": "http",
      "url": "https://mapae.web-three.net/mcp"
    }
  }
}
```

### Local Zero-Key Stdio Shim (`Cursor` / `Claude Desktop` / `Claude Code`)

```json
{
  "mcpServers": {
    "mapae": {
      "command": "npx",
      "args": ["-y", "mapae-mcp"],
      "env": {
        "MAPAE_MCP_URL": "https://mapae.web-three.net/mcp"
      }
    }
  }
}
```

---

## Repository Structure

```text
mapae/
├── apps/
│   ├── web/            # React 19 + Tailwind v4 landing, 5-view console, EN/KO, installable PWA
│   └── worker/         # Cloudflare Worker + MapaeSignerDO, 7-step HSP adapter, MCP & HTTP 402 APIs
├── contracts/
│   ├── src/            # MapaeRegistry.sol (HSK Chain) & MapaeMirror.sol (Chainlink CCIP mirror)
│   ├── script/         # DeployHSK.s.sol, DeployMirror.s.sol, verify-anvil-live.sh
│   └── test/           # Foundry test suite (7/7 PASS)
├── packages/
│   ├── mapae-mcp/      # Zero-key stdio MCP shim (JSON-RPC single/batch + SSE)
│   └── shared/         # Shared chain configs (HSK 133/177, CCIP routers), types, horse grades
├── plugin/             # Static SKILL.md, manifest.json, and OpenAPI 3.1 spec
├── scripts/            # deploy-onchain.sh, verify-live.mjs, verify-browser-e2e.mjs
└── docs/               # ARCHITECTURE.md, VERIFICATION_EVIDENCE.md, and QA proof screenshots
```

---

## Local Development, Testing & On-Chain Deployment

### Prerequisites
- Node.js 20+, `pnpm` 9+, [Foundry](https://book.getfoundry.sh/) (`forge`, `cast`, `anvil`)

### Build & Run All Verification Suites

```bash
# 1. Install dependencies
pnpm install

# 2. Build web bundle, strict typecheck, and run all 26 unit/contract tests
pnpm build:web && pnpm typecheck && pnpm test

# 3. Run local Anvil (chainId 133) live signed EVM tx verification (7/7)
./contracts/script/verify-anvil-live.sh

# 4. Run live HTTPS production E2E against https://mapae.web-three.net (11/11)
pnpm verify:live

# 5. Run real Headless Chrome interactive browser E2E (14/14, multi-browser isolation + 390px mobile + PWA)
pnpm verify:browser

# 6. Start local dev servers (Vite proxies /api, /mcp, /merchants, /plugin to Worker)
pnpm dev:worker
pnpm dev:web
```

### Deploy Smart Contracts to HashKey Chain (1 Command)

```bash
cp .env.example .env
# Set DEPLOYER_PRIVATE_KEY in .env (~0.003 HSK needed on HSK Testnet at ~1 gwei)

# Deploy & verify MapaeRegistry on HSK Testnet (133) only:
./scripts/deploy-onchain.sh testnet --registry-only

# Or deploy MapaeRegistry (HSK 133) + MapaeMirror (Ethereum Sepolia 11155111):
./scripts/deploy-onchain.sh testnet

# Mainnet (HSK 177 + Base 8453):
./scripts/deploy-onchain.sh mainnet
```

---

## Verification Scoreboard

| Verification Suite | Status | Coverage |
|---|---|---|
| **Independent On-Chain & Official HSP QA Verifier** (`node scripts/verify-proofs.mjs`) | **6 / 6 PASS** | Live HSK Mainnet `177` + **DC-0 v2 distinct-signer correlated proof (decoded Sepolia ERC-20 `Transfer` `100041` === HSK `spent` + pre-payment EIP-191 drift sig + 6 live reverts)** + Sepolia `MapaeMirror` Mainnet `177` wiring + 5 live Official HSP QA flows + 6 MCP tools + RFC 9728 OAuth 2.1 |
| **Foundry Smart Contracts** (`forge test -vv`) | **7 / 7 PASS** | Caps, Merkle allowlists, delegation replay, ERC-165 CCIP mirror, spoofed-router rejection, non-payable pull refunds |
| **Worker Engine, CIBA & OAuth 2.1** (`vitest run`) | **15 / 15 PASS** | Full lifecycle, CIBA global routing, zero CSRF self-approval bypass (`401`) & post-request workspace/SIWE pre-existence gate (`403`), honest Sandbox (`onchainAnchored: false`), per-pass EIP-712 signing, strict cap/TTL/category bounds, per-IP rate limiting (`429`), idempotent close & post-close replay, OAuth 2.1 PKCE `S256` + 1h TTL + auth-code replay family revocation, cross-device `/pair`, full EIP-4361 SIWE, LIVE `MapaeIssued` RPC event decoding + 1-time anchor tx lock (`409`) |
| **`mapae-mcp` Stdio Shim** (`node --test`) | **4 / 4 PASS** | Single & batch JSON-RPC relay, `202` notification silence, multi-event SSE parsing |
| **Live HTTPS Production E2E** (`pnpm verify:live`) | **11 / 11 PASS** | Verified live on `https://mapae.web-three.net` (multi-tenant DO isolation, stdio→HTTPS MCP, CIBA + `401` CSRF bypass blocked, honest Sandbox fields, idempotent retry, post-close block, OAuth 2.1 PKCE + `1h` TTL + family revocation, security headers) |
| **Real Chrome Browser E2E** (`pnpm verify:browser`) | **14 / 14 PASS** | 0-click console, DC-0 v2 Live Proof Inspector, proactive owner auth on CIBA `/approve/:requestId`, cross-device QR `/pair/:code` + Login-CSRF confirmation, unpaired drift `401` proactive recovery, 390px Landing & KPI zero-overflow, mobile PWA — **0 console/page errors** |
| **Real Agent Resumption E2E** (`claude -p` & `codex exec`) | **2 / 2 PASS** | Live Claude Code & OpenAI Codex (`gpt-6.2-astra`) executed `mapae_request` → out-of-band approval → `mapae_poll_approval` → `mapae_quote` → `mapae_pay` (idempotent retry) → `mapae_close` → post-close block against `https://mapae.web-three.net/mcp` |
| **Adversarial Security Audit** (`Claude Opus`) | **PASS (0 P0/P1)** | Full review & re-verification of OAuth 2.1, CIBA, coordinator, pairing, SIWE, LIVE guards, and V2 frontend |

Full cryptographic digests, transaction hashes, and product feature catalogs are documented in [`PROOF.md`](./PROOF.md), [`JUDGES.md`](./JUDGES.md), [`docs/PRODUCT_FEATURES.md`](./docs/PRODUCT_FEATURES.md), and [`docs/V2_PRODUCTION_PLAN.md`](./docs/V2_PRODUCTION_PLAN.md).

---

## License

MIT © 2026 Mapae Contributors — see [`LICENSE`](./LICENSE).
