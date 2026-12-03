# Mapae — End-to-End Verification & Multi-Model Audit Evidence

> **Project**: Mapae (`HSK Chain Horizon Hackathon · Seoul — Track 2: Agent Payments & A2A Settlement`)
> **Verified Timestamp**: `2026-12-03 10:49 KST` (`2026-12-03T01:49:00Z`)
> **Live Production URL**: https://mapae.web-three.net
> **Final Cloudflare Workers Version ID**: `0b4ed509-f21e-4af5-9efb-85ee7fe2a0ee`

---

## 1. Environment & Live Verified On-Chain Contracts

| Layer | Runtime Status | Evidence |
|---|---|---|
| **Cloudflare Workers Production** | **LIVE (`HSP_MODE=SANDBOX`)** — Real `viem` EIP-712 signing, per-workspace Durable Object (`MapaeSignerDO`) persistence, HttpOnly `mapae_owner` vs `?ws=` auth separation, Streamable HTTP MCP (`/mcp`), HTTP 402 Paid API, PWA (`/sw.js`), wired to both live verified contract addresses | `https://mapae.web-three.net` · Version `0b4ed509-f21e-4af5-9efb-85ee7fe2a0ee` (startup `4 ms`, 23 static PWA assets) |
| **`MapaeRegistry.sol` (HashKey Chain Testnet `133`)** | **LIVE DEPLOYED & BLOCKSCOUT VERIFIED (`Pass - Verified`)** + live `issue()` and `consume()` txs confirmed | [`0x802e24b4663e25D3d8F00b5E76b577EDEDCE0318`](https://testnet-explorer.hskchain.net/address/0x802e24b4663e25d3d8f00b5e76b577ededce0318) · Deploy `0xcc6546165c406964bd8880be5afb28d19a062e36c3c24d4e53ca3c3699d09cf8` · `issue` `0x0ba71ae56251cf7df62235bf72a934a9e5c27c46c83d4576cd0b85677cf84a7d` · `consume` `0x1e2b4e6ca6fe04b7570d54295debd396a52fbbe6344e1414570dd2031c1e194b` |
| **`MapaeMirror.sol` (Ethereum Sepolia `11155111`)** | **LIVE DEPLOYED & BLOCKSCOUT VERIFIED (`Pass - Verified`)** + `allowedSourceChains(4356164186791070119)=true`, `allowedSourceRegistries=0x802e…0318`, `supportsInterface(0x85572ffb)=true` | [`0xC878F6ea160433129f6733AFD50F6fE3E1f43d3a`](https://eth-sepolia.blockscout.com/address/0xc878f6ea160433129f6733afd50f6fe3e1f43d3a) · Deploy `0x275af8cfdc5597e4dd2387b79e73c48611a1f696cfd0a1e21630de1ae1527833` · Wiring `0xf430bac19840f534a214e634f8c84be769fb8d73c03123067c428b198df58219` |
| **Foundry + Local Anvil (`chainId 133`)** | **Verified** — Full signed EVM lifecycle, exact custom error selectors, CCIP cross-chain mirror revocation | `contracts/anvil-verification-report.json` (`7/7 PASS`) + Foundry `forge test -vv` (`7/7 PASS`) |

---

## 2. Multi-Model Independent Code & E2E Sign-Off

Both independent frontier peer reviewers audited the codebase across multiple adversarial rounds until **zero open blockers remained**:

| Reviewer | Model & Route | Thread / Final Job | Final Verdict | Rounds & Resolved Findings |
|---|---|---|---|---|
| **Claude Opus** | `claude-opus-5-5` (`구독 경로 · agent-board의 별도 API 호출 없음`) | `t-1203-1646` / `j-1203-ce99ad` | **PASS** | Round 1 identified 12 UX/UI/PWA/Docs defects (`NEEDS_FIX`) → all 12/12 fixed & verified in Round 2 (`PASS`), plus optional P2-low full-bleed Android maskable icons (`icon-maskable-{192,512}.png`) subsequently added and deployed |
| **GPT Astra** | `gpt-6.2-sol` (`구독 경로 · agent-board의 별도 API 호출 없음`) | `t-1203-1b56` / `j-1203-4099ea` | **PASS** (공개 SANDBOX 해커톤 제출, `findings: []`) | Audited security boundaries across 4 rounds (`NEEDS_FIX` → `NEEDS_FIX` → `NEEDS_FIX` → `PASS`): resolved `mapae_owner` HttpOnly cookie vs `?ws=` isolation, internal header stripping, strict CORS, atomic integer-cent shared-wallet reservation, `allowedMerchants` delegation inheritance, fail-closed wallet validation before mandate creation, public disabling of price-mutation test hook (`403`), strict 2-step HTTP 402 `ORDER_ID_REQUIRED` + SKU binding + idempotent retry, LIVE HSP exact finalization & post-`prepare_payment` re-check, `mapae-mcp` batch/SSE support, and deploy pre-flight ordering |

---

## 3. Automated Test & Verification Suite Summary

### A. Build, Typecheck & Lint
- `pnpm build:web`: **PASS** (`tsc -b && vite build`, `1.45s`, 0 errors)
- `pnpm typecheck` (`@mapae/shared`, `@mapae/worker`, `@mapae/web`): **PASS** (0 errors)
- `design-lint apps/web/src`: **PASS** (`33 files, error 0, warn 5`)

### B. Unit & Contract Tests (`pnpm test` — 16/16 PASS)
1. **Foundry (`contracts/test/MapaeRegistry.t.sol`) — 7/7 PASS** (`8.58ms`):
   - `test_DelegationChainReplayAndMirrorParentRevoke`
   - `test_HumidifierMissionFullLifecycleAndMultiChainCcipRevoke`
   - `test_MirrorGuardsRejectUnauthenticatedSourceAndRegistry`
   - `test_MirrorRejectsSpoofedRouterAndSender`
   - `test_MirrorSupportsERC165ForCCIPOffRamp`
   - `test_NonPayableOwnerPullRefundDoesNotRevertRevoke`
   - `test_ZeroMandateIdRejectedEverywhere`
2. **Cloudflare Worker Engine, Security & Policy (`apps/worker/test/e2e.test.ts`) — 5/5 PASS** (`104ms`):
   - Full ₩150,000 humidifier lifecycle, strict 2-step HTTP 402 (`400 ORDER_ID_REQUIRED` zero-mutation check), auth boundary, proxyToken zero-leak, CSV export
   - Server-side price drift + 1-time immutable approval + multi-level grandchild BFS revocation
   - Unified workspace projection, real EIP-712 drift settlement, wallet/rail persistence, origin-aware plugin routes
   - Adversarial guards: concurrent single-mandate cap race, delegation depth=4 cap, unknown SKU, immutable drift terms, standby rail, SKU mismatch + same-mandate idempotent 402 retry + cross-mandate replay block, MCP batch/validation, CSV formula injection (`\n=`, `\uFEFF+`)
   - Shared-wallet concurrent overspend prevention (`$150` wallet, two `$100.08` mandates → 1 `settled`, 1 `blocked_scope InsufficientWalletBalance`, `$49.92` final balance, `$0` reserved), `allowedMerchants` delegation inheritance, `mapae_owner` vs `?ws=` `401` separation, zero-orphan invalid-wallet rejection, `403 PRICE_MUTATION_DISABLED`, strict CORS, MCP `GET` SSE `405 Allow: POST`
3. **`mapae-mcp` Stdio Shim (`packages/mapae-mcp/test/shim.test.mjs`) — 4/4 PASS** (`113ms`):
   - `tools/list` relay, notification silence (`204`), JSON-RPC batch array preservation, multi-line & multi-event `text/event-stream` SSE parsing

### C. Live Local Anvil EVM Verification (`./contracts/script/verify-anvil-live.sh` — 7/7 PASS)
Recorded in [`contracts/anvil-verification-report.json`](../contracts/anvil-verification-report.json):
- **Environment**: Local Anvil `chainId 133` (ephemeral port `50166`)
- **Contracts**:
  - `LocalAnvilCCIPRouter`: `0x5fbdb2315678afecb367f032d93f642f64180aa3`
  - `MapaeRegistry`: `0xe7f1725e7734ce288f8367e1bb143e90bb3f0512`
  - `MapaeMirror`: `0x9fe46736679d2d9a65f0992f2272de9f3c7fa6e0`
- **Signed Transactions**:
  - `issue` (`$108.00` root): `0x5a1d7b5706464a278642e5401cd005be6a71fcbfc11004618661072759eb6ccf`
  - `delegate` (`$12.00` child): `0x7ec0d2b01a0fed233f7573a884c1ce1f2ee9cd06272e0c99403311fc92638998`
  - `consumeChild` (`$0.09`): `0xc84ae463c8a44bf9a07d068e1fdce52f6e6a0eba2189e6071a3831d679926284`
  - `consumeRoot` (`$100.08`, cumulative `$100.17`): `0xbeafe848bfa669510b229d75a7b91ce2627549625098ca5ade1426162900a5b4`
  - `anchorReceipts` (`getReceiptBatchCount == 1`): `0xc96b1dcfcba96191e4873d110755aed59826cc95bace5cdbf65051e67ba311e4`
  - `revokeAndPropagate` (HSK → CCIP → Mirror): `0x3d0370b2cc3bbc3926b4a52e1ecaac3902bccc6437c3101958d12a053718f4be`
- **Verified Exact Custom Error Selectors**:
  - `ExceedsMapaeCap`: `0xfd0c2856`
  - `MandateRevokedOnHSK`: `0x6328e94f`
  - `SourceSenderNotAllowed`: `0x17baccaf`

### D. Live Cloudflare Production HTTPS E2E (`scripts/verify-live.mjs` — 9/9 PASS)
Executed directly against `https://mapae.web-three.net` (Version `91a9b67c-442d-4e5a-9c7d-3217125b5564`):
1. `[1/9]` Web SPA + PWA assets + dedicated Android maskable icons (`200 OK` & MIME verified)
2. `[2/9]` Health (`no-store`), Strict CORS (evil origin unreflected), MCP `GET` SSE `405 Allow: POST`, OpenAPI 3.1, Plugin Discovery, HomeCraft Checkout
3. `[3/9]` Owner Cookie (`mapae_owner` HttpOnly+Secure) vs Agent (`?ws=`) `401` Auth Boundary, Public Price-Hook `403`, Zero-Orphan Invalid-Wallet `400` Validation
4. `[4/9]` Local stdio `mapae-mcp` (single + JSON-RPC batch) → Live HTTPS `/mcp` + Zero-Leak Boundary
5. `[5/9]` HTTP 402 Paid Data API (`400 ORDER_ID_REQUIRED` zero-mutation → `402` challenge → `400 QUOTE_SKU_MISMATCH` → `200 auto_settled` → `200 idempotentRetry`)
6. `[6/9]` 7-Step HSP EIP-712 (`digest=0x57f435fe95…`) + `ExceedsMapaeCap` Block + Merkle Close
7. `[7/9]` Live EIP-712 Drift Settlement + Durable Object Wallet Persistence + Revision Increment
8. `[8/9]` Cross-Owner Isolation Verified (Owner B completely untouched by Owner A)
9. `[9/9]` Isolated Workspace Reset

### E. Real Interactive Headless Chrome Browser E2E (`scripts/verify-browser-e2e.mjs` — 10/10 PASS)
Executed directly on `https://mapae.web-three.net` (Version `91a9b67c-442d-4e5a-9c7d-3217125b5564`):
1. `[1/10]` Landing + ManifestoBeat (`$108` removed EN & KO verified visually in [`evidence/ko-manifesto-verified.png`](./evidence/ko-manifesto-verified.png)) + StoryDeck `$90` preset & 1→4 slides
2. `[2/10]` Console Overview + Per-View Title (`Overview — Mapae`) + Isolated Session Bootstrap
3. `[3/10]` Configure Drawer (4 tabs + live `?ws=`) → Run Request → 1-Tap Approve → One-Time `mpt_` Strict 2-Step HTTP 402 Live Pay → 5s Poll Stability + Hard Reload
4. `[4/10]` New Mandate Dialog (input preserved across 4s poll) + Toast
5. `[5/10]` Activity Held Filter + 7-Step Drawer + Real EIP-712 Drift Settlement + Reload Persistence
6. `[6/10]` Wallets Connect + Top-Up (`$2,300`) + Rail Standby Toggle + Hard Reload Persistence
7. `[7/10]` Multi-Browser Visitor Isolation (independent 2nd Chrome profile Visitor B stays pristine `$2,150` & Active CCIP)
8. `[8/10]` Mandates `mp_94a1` 2-Step CCIP Revoke → Cascaded to Manus Cue (`mp_94a2`)
9. `[9/10]` `⌘K` Keyboard Enter (Live Humidifier Mission) + 2-Step Reset Confirmation
10. `[10/10]` Mobile 400px PWA (`overflow=false`, `sw=https://mapae.web-three.net/sw.js`) + **0 console errors, 0 uncaught page errors**

### F. Live Visual QA (`apps/web/scripts/qa-shots.mjs` — 23/23 PASS)
- 23 live screenshots spanning `1440px`, `1152px (125% zoom)`, `960px (150% zoom)`, `400px (mobile)`, `EN` + `KO`, `Light` + `Dark`
- **0 horizontal overflows**, **0 inner scrollbars**, **0 trailing periods**, **0 forbidden copy hits**
- Archived visual proof samples in [`docs/evidence/`](./evidence/):
  - [`ko-manifesto-verified.png`](./evidence/ko-manifesto-verified.png) — `$108` removed (`0 키`)
  - [`landing-hero-1440-light.png`](./evidence/landing-hero-1440-light.png) — Hero card + 8 commercial AI assistants
  - [`ko-app-mandates-1440-light.png`](./evidence/ko-app-mandates-1440-light.png) — Mandates console (KO)
  - [`app-overview-1440-dark.png`](./evidence/app-overview-1440-dark.png) — Overview console (Dark)
