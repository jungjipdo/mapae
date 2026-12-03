# Mapae Technical Architecture & Security Model

Mapae separates **AI assistant execution** from **payment authority & signing**. Commercial AI assistants hold only a revocable, task-scoped proxy token (`mpt_...`), while all cryptographic signing, cap accounting, drift holds, and cross-chain kill-switch dispatches run inside an isolated signer boundary backed by **HashKey Chain** and **Chainlink CCIP**.

---

## 1. End-to-End Request & Settlement Pipeline

```mermaid
sequenceDiagram
    autonumber
    participant AI as Commercial AI Assistant (0 keys)
    participant MCP as Mapae Remote MCP / HTTP 402
    participant DO as MapaeSignerDO (Isolated Signer)
    participant Owner as Owner Console / Mobile PWA
    participant HSK as MapaeRegistry (HashKey Chain)
    participant CCIP as MapaeMirror (Sepolia / Base via CCIP)

    AI->>MCP: mapae_request(task, capUsd, allowedCategories)
    MCP->>DO: Persist pending mandate (no proxyToken yet)
    DO-->>Owner: Live 4s poll syncs approval queue badge
    Owner->>DO: 1-Tap Approve (HttpOnly mapae_owner + ownerSessionToken)
    DO-->>Owner: One-time scoped proxy token (mpt_...) + HSK anchor
    AI->>MCP: GET /merchants/reviewpulse/:sku
    MCP-->>AI: 402 PAYMENT_REQUIRED (quote.orderId)
    AI->>MCP: Retry with X-Mapae-Token + X-Mapae-Order-Id
    DO->>DO: Atomic integer-cent wallet & mandate reservation
    DO->>DO: 7-Step HSP Pipeline + real viem EIP-712 signature
    MCP-->>AI: 200 OK (auto_settled receipt + data)
    AI->>MCP: mapae_pay(over-cap order)
    DO-->>AI: 402 blocked_exceeds_cap (ExceedsMapaeCap)
    Owner->>DO: 1-Tap Revoke
    DO->>HSK: revokeAndPropagate(mandateId, ccipDestinations)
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
