# Mapae V2 — Completed Product Architecture & Feature Catalog

> **Mapae (마패)** — **1-Time Scoped Spending Authority Passes for 24/7 Cloud AI Assistants**
>
> Live Production: **https://mapae.web-three.net** · Console: **https://mapae.web-three.net/app** · Remote MCP: **https://mapae.web-three.net/mcp** · OAuth 2.1 MCP: **https://mapae.web-three.net/mcp/oauth** · HSK Chain Mainnet (`177`) `MapaeRegistry`: **`0x3a8460060904Fe4009C8dFde18D6F1c95Ab1e3D3`**

---

## 1. Product Vision: What the Finished Product Looks Like

Mapae eliminates the two fatal blockers preventing real people from letting 24/7 cloud AI assistants (`Claude`, `ChatGPT`, `Grok`, `Claude Code`, `Codex`, `Cursor`) spend money autonomously:
1. **No Raw Secrets or Persistent Main-Wallet Connection**: The user NEVER gives an AI assistant credit card numbers, wallet private keys, or a permanently connected main wallet.
2. **No Per-Request Popup Fatigue & No Unbounded Spend Risk**: Instead of approving every $0.03 API call or giving an agent an unlimited balance, the user grants a **1-Time Scoped Spending Authority Pass** (`mpt_...` + isolated derived `disposablePassAddress` `0x...`) bound by strict cap, category/merchant scope, expiry TTL, and `>5%` price-drift protection — then lets the cloud AI operate autonomously across Web and Mobile 24/7 until the mission closes or is revoked.

### Core Non-Custodial Authority Model (Honest Architecture)
- Every approved mission issues a **1-Time Scoped Spending Authority Pass** whose cryptographic signer stays strictly isolated inside Cloudflare's `MapaeSignerDO` (never enters the AI context, browser bundle, or workspace JSON).
- Users can optionally anchor `MapaeRegistry.issue()` on **HashKey Chain Mainnet (`177`)** with a **1-Time EIP-6963 Browser Wallet Sign** (MetaMask, Rabby, OKX, Coinbase) that **immediately disconnects after signing**.
- When a mission completes (`mapae_close`) or is frozen (`revoke`), Mapae **seals all remaining spending authority and releases atomic budget reservations**, immediately rejecting any post-close or post-revoke charge (`MandateClosed` / `MandateRevokedOnHSK` on Edge & `ParentChainInactive` on HSK Mainnet `177`).

---

## 2. Complete End-to-End Feature Catalog

### A. 24/7 Cloud AI Assistant Connectivity (Zero Local Setup Required)

| Feature | Endpoint / Surface | What It Does |
|---|---|---|
| **Instant Streamable HTTP MCP (`2025-03-26`)** | `https://mapae.web-three.net/mcp` | Zero-auth backward-compatible remote MCP endpoint ready for immediate paste into **Claude (`claude.ai`)**, **ChatGPT**, **Grok**, **Claude Code**, **OpenAI Codex**, and **Cursor**. Supports JSON-RPC 2.0 single & batch calls, `202 Accepted` notifications, and global coordinator routing (zero `?ws=` cookie mismatch, zero `INVALID_PROXY_TOKEN`). |
| **OAuth 2.1 + PKCE (`S256`) MCP** | `https://mapae.web-three.net/mcp/oauth` | Spec-compliant MCP Authorization endpoint serving **RFC 9728** (`/.well-known/oauth-protected-resource/mcp/oauth`), **RFC 8414** (`/.well-known/oauth-authorization-server`), **RFC 7591** backward-compatible DCR (`/oauth/register`), **RFC 8707** `resource` binding, server-rendered CSRF-protected consent screen (`/oauth/authorize`), `S256` PKCE verification, and rotating refresh tokens (`/oauth/token`). Automatically binds cloud AI clients to the user's exact workspace. |
| **6 Purpose-Built Payment MCP Tools** | `tools/list` on `/mcp` & `/mcp/oauth` | 1. `mapae_request` — Request a 1-time scoped spending authority pass; returns global `approvalUrl`, `disposablePassAddress`, and agent-only `pollToken`.<br>2. `mapae_poll_approval` — CIBA out-of-band polling (`req_...` or `drift_...`) so cloud AI automatically receives its scoped `mpt_...` pass token once the human taps Approve on any device.<br>3. `mapae_quote` — Fetch authoritative server-side merchant quote (globally indexed across workspaces).<br>4. `mapae_pay` — Execute 7-step HSP EIP-712 settlement via isolated signer proxy; supports `driftApprovalId` and strict `idempotencyKey` retry protection.<br>5. `mapae_status` — Inspect remaining allowance, folded micro-API spend, and receipts.<br>6. `mapae_close` — Seal remaining spending authority, anchor receipt Merkle root, and block all further spend. |
| **Local Stdio Bridge (`mapae-mcp`) & Plugin Pack** | `/plugin/SKILL.md`, `/plugin/manifest.json`, `/plugin/openapi.json`, `/.well-known/ai-plugin.json` | Origin-aware agent skill rules, OpenAPI 3.1 spec, and lightweight `npx`/stdio bridge for desktop clients (`Claude Desktop`, `OpenCode`, custom bots). |

---

### B. Out-of-Band Mobile & Web Approval UX (OpenID CIBA Pattern)

| Surface | Route | Capabilities |
|---|---|---|
| **1-Tap Mobile & Desktop Pass Approval** | `/approve/:requestId` | Works on **any** phone or desktop browser (responsive `390px` mobile + `1440px` desktop, EN/KO, Light/Dark). Displays requesting AI assistant, mission, derived `disposablePassAddress`, allowed categories, TTL, and editable cap presets (`$50`, `$100`, `$150`, `$300`). Supports **1-Tap Instant Mint** AND optional **1-Time EIP-6963 Wallet Anchor (`MapaeRegistry.issue()` on HSK Mainnet `177`, auto-disconnects immediately)**. Never exposes raw `mpt_...` token in browser API responses — only the requesting AI holding `pollToken` retrieves it. |
| **Price-Drift (`>5%`) Out-of-Band Approval** | `/approve/drift/:driftId` | When a merchant raises the live price more than `+5%` (`500 bps`) above quote, `mapae_pay` holds settlement and returns a `driftApprovalUrl`. Enforces the **3-Case Approval Security Matrix**: paired owner browsers/phones approve & settle in 1 tap (`200`), while unpaired browsers or unauthorized callers are strictly blocked (`401`) and offered inline **Pairing Code** or **1-Time Wallet SIWE** recovery right on screen. |
| **Cross-Device Instant Pairing** | `/pair/:code` + QR in `/app/connections` | Desktop Console generates an offline, zero-CDN **SVG QR Code** and single-use 10-minute `/pair/:code` URL (`POST /api/v1/pair/create`). Scanning on mobile claims the exact same owner workspace (`POST /api/v1/pair/claim` sets HttpOnly `mapae_ws` + `mapae_owner` cookies, immediately wipes secret & marks code used so replay returns `410`). |
| **1-Time Wallet SIWE Workspace Sync** | `/api/v1/auth/wallet-siwe/*` + `/app/connections` | Optional EIP-4361 single-use nonce sign-in via EIP-6963 wallet discovery. Syncs the exact same owner workspace across any desktop/mobile browser with **zero gas, zero transaction, and immediate wallet disconnect**; rejects nonce replay (`410`), look-alike phishing domains (`400`), and forged signatures (`401`). |

---

### C. Owner Control Console (`/app`) — Zero Login Wall

| Console View | Route | Capabilities |
|---|---|---|
| **Overview Dashboard** | `/app` | Zero-click immediate entry for judges and users. Displays KPI strip (settled volume, active caps, blocked/held count), daily spend comparison chart, assistant cap utilization heatmap, recent ledger feed, and `⌘K` Command Palette (one-click Humidifier Mission runner, theme/locale switch, workspace reset). |
| **Sandbox Banner & Live Verified Proof Inspector** | Global Header (`AppShell`) | Transparently labels the interactive hosted console as **Sandbox Mode** (`Sample sandbox data` on seeded workspaces, `onchainAnchored: false`, `ccipStatus: simulated`, zero fabricated hashes) while providing a 1-click **"Inspect Live Verified Proof"** modal surfacing the exact **DC-0 v2 Distinct-Signer Correlated Proof** (`owner ≠ agentSigner`, real `salt`, pre-payment EIP-191 `$0.08 → $0.10` drift sig, Official HSP QA Sepolia `payment-safe` `100,041` micro-USDC decoded directly from ERC-20 `Transfer` logs, HSK Mainnet `177` `issue`/`consume`/`anchorReceipts`/`revoke` Blockscout links, all 6 on-chain custom error revert selectors, Sepolia `MapaeMirror` Mainnet `177` wiring tx, and `node scripts/verify-proofs.mjs`). |
| **Activity & 7-Step HSP Trace Drawer** | `/app/activity` | Filterable payment ledger (`Settled`, `Auto-settled`, `Held / Blocked`) with per-transaction **7-step HSP EIP-712 Settlement Trace** (`create_order → get_order → prepare_payment → eip712_sign → finalize_payment → submit_payment → query_payment`), one-tap **Approve Drift**, and CSV expense report export (CSV formula-injection hardened). |
| **Scoped Passes (Mandates) & Delegation Tree** | `/app/mandates` | Create, approve, inspect, delegate (up to depth 4 with inherited merchant/category restrictions), and emergency-revoke passes. Shows each pass's derived `disposablePassAddress`, owner-submitted HSK Mainnet `177` Blockscout anchor link, remaining vs sealed authority, and **BFS cascading revocation** + Chainlink CCIP propagation status. |
| **Authority Passes & Settlement Rails** | `/app/wallets` | Displays **1-Time Scoped Spending Authority Passes** (spent, remaining, honest `Authority sealed · reservation released` badges, clear non-custodial disclosure), funding account reservations (atomic concurrent spend protection), and toggleable settlement rails (`HSP Stablecoin`, `EIP-3009 Gasless`, `HTTP 402`, `Standing Mandate`, `Chainlink CCIP`). |
| **24/7 Cloud AI Hub & Cross-Device Sync** | `/app/connections` | Side-by-side copyable **Instant `/mcp`** and **OAuth 2.1 `/mcp/oauth`** endpoints, 10 ready-to-use assistant configurations (`Claude Duet`, `ChatGPT`, `Grok`, `Claude Code`, `OpenAI Codex`, `Cursor`, `Perplexity`, `Manus`, etc.) with `SKILL.md`, 6-tool reference, OpenAPI 3.1 drawer, **Generate Mobile Pair QR**, and **1-Time Wallet SIWE Sync**. |

---

### D. On-Chain Authority Ledger & Multi-Layer Security Invariants

1. **HashKey Chain Mainnet (`177`) `MapaeRegistry.sol`** (`0x3a8460060904Fe4009C8dFde18D6F1c95Ab1e3D3`, Blockscout `is_fully_verified: true`):
   - Front-run-proof owner+salt `deriveMandateId`
   - Merchant allowlist Merkle root verification (`MerchantNotInScope`)
   - Root-tree order replay protection (`OrderAlreadyConsumed`)
   - Ancestor-chain cumulative cap enforcement (`ExceedsMapaeCap`)
   - Receipt Merkle batch anchoring bound to exact HSP flow + settlement tx (`anchorReceipts`)
   - Instant local kill-switch (`revoke` → `ParentChainInactive`) + Chainlink CCIP multi-chain propagation (`propagateRevocation` → Sepolia `MapaeMirror` `0xC878F6ea160433129f6733AFD50F6fE3E1f43d3a`)
2. **Official HSP 8-Tool Gasless Settlement Adapter (`HspAdapter`)**:
   - Executes `get_chain_config → create_order → get_order → prepare_payment → EIP-712 TransferWithAuthorization → finalize_payment → submit_payment → query_payment`
   - Authoritative server-side price fetch (agent text is never trusted for settlement amount)
   - Enforces `>5%` price-drift hold, atomic pre-await cap/wallet reservation, and strict idempotent retry (`idempotencyKey`) vs unauthorized replay rejection (`blocked_replay`).
3. **Cloudflare Edge Global Coordinator (`global:coordinator:v2`)**:
   - Zero-migration singleton coordinator routing `requestId`, `sha256(proxyToken)`, `quoteIndex`, `oauthTokens`, `devicePairings`, and `siweNonces` across isolated per-owner `MapaeSignerDO` instances.
   - Strict auth separation: `mapae_owner` HttpOnly cookie vs agent `?ws=` selector (`401` on all owner endpoints without owner credential), strict CORS, `X-Frame-Options: DENY` on OAuth consent, and zero secret leaks in public/workspace JSON.
