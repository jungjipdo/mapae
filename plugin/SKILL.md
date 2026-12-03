---
name: mapae-payments
description: Task-scoped AI assistant payment skill using Mapae. Replaces credit card/wallet access with a single-mission proxy token (mpt_) enforced by HSK Chain cumulative caps, HSP 7-step settlement, and Chainlink CCIP kill-switch revocation.
version: 0.1.0
compatible_standards:
  - MCP (Streamable HTTP / stdio)
  - OpenAPI 3.1 REST
  - Browser Pay-with-Mapae Checkout
---

# Mapae Payment Skill (`SKILL.md`)

This skill defines strict payment operating rules for commercial AI assistants (Claude Desktop, Claude Code, Cursor, and any MCP/SKILL-compatible assistant). Every rule directly eliminates the top user failure modes observed across commercial AI assistants in 2026:

1. **Cost Runaway Prevention** *(14/165 reported failures — e.g., spending $60 in 35 minutes)*
   - Never execute open-ended paid tool loops without a mission budget.
   - Before any paid API or checkout call, call `mapae_request(task, capUsd, category)` to obtain a **task-scoped Mapae** with a hard on-chain cumulative cap on HSK Chain (`MapaeRegistry.consume` reverts with `ExceedsMapaeCap`).
   - Check `mapae_status` before large purchases; proactively report to the user once cumulative spend crosses **80%** of the Mapae budget.

2. **Zero Credential Friction** *(11/165 reported failures — e.g., asking for user credit cards or email passwords)*
   - **NEVER ask the user for credit card numbers, CVV, bank credentials, or wallet private keys.**
   - Store and pass **only** the scoped proxy token (`mpt_...`) returned after the user's 1-tap approval on the Mapae mobile PWA. All EIP-712 signatures and HSP keys stay isolated inside the Credential Proxy Signer outside the assistant runtime VM.

3. **No Approval Fatigue & No Unauthorized Actions** *(8/165 reported failures — stopping on every micro-step vs. acting past authority)*
   - Ask the user for **one single approval** when issuing the Mapae for the mission.
   - Once active, execute in-scope micro-API calls (such as paid review/data lookups within budget) automatically via `mapae_quote` + `mapae_pay` **without interrupting the user**.
   - If `mapae_pay` returns `held_price_drift` (price moved beyond threshold), **pause and ask the user** to approve the drift on their phone.
   - If `mapae_pay` returns `blocked_exceeds_cap` (`ExceedsMapaeCap`) or `blocked_revoked` (`MandateRevokedOnHSK`), **do not retry or attempt workarounds** — report the remaining balance or revocation cleanly to the user.

4. **Clean Mission Closeout**
   - When the mission completes, immediately call `mapae_close(proxyToken)` to seal unused allowance, anchor the receipt Merkle root on HSK Chain, and deliver the itemized expense summary.

## Standard 5-Tool Workflow

1. `mapae_request(task, capUsd, category, allowedCategories, ttlHours)` → pushes 1-tap approval sheet to user's phone PWA; returns `mandateId` (`pending_approval`).
2. Wait for user's 1-tap approval → receive scoped proxy token `mpt_...` (0 wallet keys in assistant context).
3. `mapae_quote(merchantId, sku)` → fetches authoritative HSP order terms and locks the price snapshot.
4. `mapae_pay(orderId, proxyToken)` → isolated Credential Proxy verifies policy & executes the 7-step HSP flow (`create_order → get_order → prepare_payment → EIP-712 sign → finalize_payment → submit_payment → query_payment`) and records cumulative spend on HSK Chain.
5. `mapae_status(proxyToken)` / `mapae_close(proxyToken)` → check remaining cap or close mission with anchored receipts.

## Live Production Endpoints

- Remote Streamable HTTP MCP: `https://mapae.web-three.net/mcp`
- OpenAPI 3.1 Spec: `https://mapae.web-three.net/plugin/openapi.json`
- Plugin Manifest: `https://mapae.web-three.net/plugin/manifest.json`
- Browser Checkout Merchant: `https://mapae.web-three.net/merchants/homecraft/checkout`
