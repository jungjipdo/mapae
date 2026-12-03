# Mapae Technical Architecture & Security Model

Mapae separates **AI assistant execution** from **payment authority & signing**. Commercial AI assistants hold only a revocable, task-scoped proxy token (`mpt_...`), while all cryptographic signing, cap accounting, drift holds, and cross-chain kill-switch dispatches run inside an isolated signer boundary backed by **HashKey Chain** and **Chainlink CCIP**.

---

## 1. End-to-End AI Assistant ↔ User ↔ Mapae Pipeline (V2 CIBA + OAuth 2.1)

```mermaid
sequenceDiagram
    autonumber
    actor User as Owner (Web / Mobile PWA)
    participant AI as Commercial AI Assistant (0 Keys)
    participant MCP as Mapae MCP (/mcp · /mcp/oauth)
    participant COORD as Global Coordinator DO
    participant DO as Isolated MapaeSignerDO
    participant HSP as Official HSP Gateway / HTTP 402
    participant HSK as MapaeRegistry (HSK 177)
    participant CCIP as MapaeMirror (Sepolia / Base via CCIP)

    User->>AI: Natural spending request ("Quiet humidifier <= $110")
    AI->>MCP: mapae_request(task, capUsd=108, category="shopping")
    MCP->>COORD: Register CIBA req_... + route to owner workspace DO
    DO->>DO: Derive isolated disposablePassAddress (0 keys leaked)
    MCP-->>AI: approvalUrl (/approve/req_...) + pollToken (mpp_...)
    AI-->>User: Send approvalUrl in chat
    AI->>MCP: mapae_poll_approval(req_..., mpp_...)
    User->>MCP: Open /approve/req_... (HttpOnly mapae_owner auth) -> 1-Tap Approve
    opt Optional 1-Time EIP-6963 Wallet Anchor (Auto-Disconnects)
        User->>HSK: MapaeRegistry.issue(salt, passAddr, cap, scopeMerkleRoot, ttl)
        DO->>HSK: Verify MapaeIssued log via HSK 177 RPC
    end
    MCP-->>AI: Scoped 1-time proxyToken (mpt_...)
    AI->>HSP: GET /merchants/reviewpulse/acoustic -> 402 -> Retry w/ X-Mapae-Token
    DO->>DO: Atomic cent reservation + auto-settle ($0.03 x 3, 0 popups)
    HSP-->>AI: 200 OK (auto_settled receipt + data)
    AI->>MCP: mapae_quote -> mapae_pay(orderId, mpt_..., idempotencyKey)
    DO->>DO: Verify cap, scope, replay, drift (<=5%) -> per-pass viem EIP-712 sign
    DO->>HSP: 7/8-Step HSP EIP-3009 Gasless Settlement (USDC)
    DO->>HSK: consume(exactAmount, hspOrderHash) & anchorReceipts(merkleRoot, hspRef)
    MCP-->>AI: Settled receipt + remaining allowance
    alt Price Drift > 5%
        DO-->>AI: PriceDriftHeld + driftApprovalUrl (/approve/drift/...)
        User->>MCP: 1-Tap Approve Drift -> DO signs & settles
    else Over-Cap or Revoked
        DO-->>AI: 402 Blocked BEFORE signing (ExceedsMapaeCap / ParentChainInactive)
    end
    User->>MCP: 1-Tap Revoke (or AI calls mapae_close)
    DO->>HSK: revoke(mandateId) / revokeAndPropagate()
    HSK->>CCIP: CCIP OffRamp -> ccipReceive()
    CCIP-->>AI: Parent + all delegated descendants blocked immediately
```

---

## 2. Five HashKey Ecosystem Primitives

| Layer | Implementation | Core Responsibility |
|---|---|---|
| **1. MCP & Assistant Surface** | `apps/worker/src/mcp-server.ts`, `packages/mapae-mcp/`, `plugin/` | Streamable HTTP MCP 2025-03-26 (single + batch JSON-RPC, 202 notifications, 405 SSE GET), local zero-key stdio shim (`npx mapae-mcp`), origin-aware `SKILL.md`, `manifest.json`, OpenAPI 3.1, and browser `"Pay with Mapae"` checkout |
| **2. Payment Mandate Ledger** | `contracts/src/MapaeRegistry.sol` | Task-scoped spend ceilings (`ExceedsMapaeCap`), Merkle merchant allowlists (`MerchantNotInScope`), bounded sub-agent delegation (`MAX_DELEGATION_DEPTH = 4`), root-tree order replay protection (`OrderAlreadyConsumed`), pull-refund safety (`withdrawRefund`), and receipt Merkle anchoring |
| **3. Isolated Credential Proxy & HSP** | `apps/worker/src/engine.ts`, `apps/worker/src/hsp-adapter.ts`, `MapaeSignerDO` | 7-step HSP settlement (`create_order → get_order → prepare_payment → eip712_sign → finalize_payment → submit_payment → query_payment`), real `viem` EIP-712 signing, server-side price-drift holds (`>5%`), and post-`prepare_payment` re-validation before signing |
| **4. Multi-Wallet & Multi-Rail Treasury** | `apps/worker/src/workspace-store.ts`, `apps/web/src/app/WalletsPage.tsx` | Atomic integer-cent wallet reservation across EOA, Safe Multisig 2/3, and Session Vault accounts; persistent Active/Standby controls across HSP Stablecoin, EIP-3009 Gasless, HTTP 402, Standing Mandate, and Chainlink CCIP |
| **5. Cross-Chain Kill-Switch** | `contracts/src/MapaeMirror.sol` | ERC-165 CCIP OffRamp receiver (`supportsInterface`) verifying router + allowed source chain/registry (`SourceSenderNotAllowed`), enforcing `assertChainActive` across parent and delegated descendant lineage (`MandateRevokedOnHSK`) |

---

## 3. Hardened Security Boundaries

- **Zero Keys in Assistant VM**: Assistants never receive private keys, card PANs, or owner session credentials. Raw `mpt_...` tokens are minted once upon approval and masked (`mpt_xxxx••••`) in every state/workspace projection.
- **Owner Cookie vs Agent Workspace Selector Isolation**:
  - `mapae_ws` (routable workspace ID, safe to share in `?ws=<id>` MCP URLs) is strictly separated from `mapae_owner` (`ownc_...` HttpOnly, SameSite=Lax, Secure cookie stored inside the workspace Durable Object).
  - Agents holding only `?ws=<id>` or `X-Mapae-Workspace` receive `401 OWNER_CREDENTIAL_REQUIRED` on `/api/v1/owner/session`, `/api/v1/workspace`, `/api/v1/state`, and `/api/v1/receipts.csv`, while `/mcp`, `/api/v1/quote`, `/api/v1/pay`, and `/merchants/*` continue operating normally.
  - Internal DO routing/bootstrap headers are stripped from untrusted client requests at the Worker ingress, and CORS strictly allows only the production origin and local development hosts.
- **Atomic Concurrency & Scope Inheritance**:
  - Mandate spend caps and shared-wallet balances (`balance - reserved >= amount`) are validated and reserved synchronously in integer cents **before** async settlement I/O, preventing concurrent double-spend across mandates sharing one wallet.
  - Delegated child mandates inherit their parent's `walletId` and `allowedMerchants` scope and cascade-revoke via BFS.
- **Strict 2-Step HTTP 402 Idempotency**:
  - Paid requests to `/merchants/reviewpulse/:sku` require an existing challenge `X-Mapae-Order-Id` (`400 ORDER_ID_REQUIRED` with zero balance/ledger mutation if omitted), validate SKU matching (`400 QUOTE_SKU_MISMATCH`), return cached receipts on same-mandate retry (`200 idempotentRetry: true`), and block cross-mandate replay (`402 blocked_replay`).
- **Fail-Closed Defaults**:
  - `MapaeSignerDO` fails closed in `LIVE` mode if `HSP_SIGNER_PRIVATE_KEY` is absent and never seeds sandbox fixtures in `LIVE` mode.
  - Public deployments disable the merchant price-mutation test hook (`403 PRICE_MUTATION_DISABLED`).
  - Frontend console fails closed on deployed HTTPS origins when the signer is unreachable rather than fabricating local approvals or revocations.
