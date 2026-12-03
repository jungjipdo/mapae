# Mapae — Independent On-Chain & Official HSP QA Proof Ledger

> Every transaction hash, Blockscout verification, cross-chain correlation, EIP-191 pre-payment drift signature, Sepolia ERC-20 `Transfer` log, Chainlink CCIP `MapaeMirror` wiring, and HashKey Settlement Platform (HSP) QA flow below is **live and independently verifiable** with zero private keys by running:
> ```bash
> node scripts/verify-proofs.mjs
> ```

---

## 1. DC-0 v2 Distinct-Signer Single-Order Correlated End-to-End Proof (HSK Mainnet `177` ↔ Official HSP QA Sepolia)

One complete mission binding **ONE HSK Chain Mainnet (`177`) `mandateId`** (with **distinct `owner` vs gas-only `agentSigner` EOAs**, real non-zero `salt`, and an **EIP-191 pre-payment drift approval signed BEFORE `create_order`**) cryptographically to **ONE Official HSP QA Ethereum Sepolia USDC settlement** — matching directly decoded Sepolia ERC-20 `Transfer` logs (`100,041` micro-USDC), exact merchant Merkle `scopeHash`, exact `keccak256(flowId:sepoliaTx)` order hash, and proving **6 live on-chain custom-error guardrails** ([`docs/evidence/correlated-e2e-proof.json`](./docs/evidence/correlated-e2e-proof.json)):

- **Contract (`HSK Mainnet 177`)**: [`MapaeRegistry.sol`](https://hsk.blockscout.com/address/0x3a8460060904fe4009c8dfde18d6f1c95ab1e3d3) — **`0x3a8460060904Fe4009C8dFde18D6F1c95Ab1e3D3`** (**Blockscout `is_fully_verified: true`**)
- **Distinct Roles**:
  - **Owner EOA** (`issue` & `revoke` ONLY): `0xAb2B8098407E96D923BC2f4C967Fcbaf34063098`
  - **Agent Signer EOA** (`consume` & `anchorReceipts` ONLY, gas-only `0.5 HSK`, `0 USDC`): `0x5F2B9B6f3274396698cD533c20002158D9bB95e8`
- **Correlated `mandateId`**: `0x149fe66c4da3fc990d8d4e381c44e5c85230797275cfbb0d2c05d97fa8ce2a00`
- **Real Issuance `salt`**: `0x78d905324ea0d913769d510fcc559692e81df91a65f9236dc3e851cc937f18a9` (`deriveMandateId(owner, salt) === mandateId`)
- **Scoped Merchant Payee (`scopeHash`)**: `0xca3290e106cfdabd86b0a213a99e51685b58d139` (`scopeHash = 0xfb993253acf55c05cf2b648c52a39a85fb45f1dd49f522fa2353fb559d8b7238`)
- **Cross-Chain Binding (`hspRef`)**: `hsp:sepolia:flow:8e8aebdb-4d66-4bf0-a72d-2afc7cf643f7:tx:0x66650301a24079a0a06ec226840b2e9a0eae449b13a4d2ba8c16474bbde32afc`
- **Cross-Chain Order Hash (`keccak256(hspRef)`)**: `0xfbc93fe9515ee5ea652499126072eab8360fd2e7119dd94eb04d95dc8b4d5762`
- **Architecture Transparency Note**: HSK Mainnet (`177`) and Ethereum Sepolia (`11155111`) are separate EVM networks; `MapaeRegistry.consume()` on HSK `177` records immutable post-settlement policy accounting & cap/replay/scope enforcement bound to the exact Sepolia USDC settlement tx and decoded ERC-20 `Transfer` amount.

| Stage | Chain / Role | Action / Guardrail Verified | Live Verifiable Proof |
|---|---|---|---|
| **0. Gas Fund** | HSK Mainnet (`177`) · `owner` | Fund distinct `agentSigner` with `0.5 HSK` gas (`0 USDC`) | Tx [`0xbeb07768…1b58`](https://hsk.blockscout.com/tx/0xbeb077685788b5c20abcd57a22b8b6ea5ab8ed6c2cc15e50fa820c193fbc1b58) (block `30968984`) |
| **1. Issue** | HSK Mainnet (`177`) · `owner` | `issue(realSalt, agentSigner, grade=2, cap=150000 [$0.15], scopeHash=merchantLeaf)` | Tx [`0xc3f8373e…28db`](https://hsk.blockscout.com/tx/0xc3f8373eb8c0e782a6f830f8a269dccb8b682fa7943a7f495db7dd90914328db) (block `30968986`, `08:05:07Z`) |
| **2. Drift Approval Sig** | EIP-191 · `owner` | Quote `$0.08` → live `$0.10` (`+25%` / `+2500 bps` > `500 bps`) → Owner signed EIP-191 approval bound to `(mandateId, agentSigner, payTo, $0.10)` (owner-signed self-attested timestamp; on-chain chronology verified via `issueBlock <= sepoliaBlock < consumeBlock`) | `ecrecover=PASS` · self-attested `08:05:07.785Z` · sig `0xd28f4a7c…eb1b` |
| **3. HSP Settlement** | Official HSP QA (`Sepolia`) | 8-tool EIP-3009 USDC settlement (`app_key=Z3I63VAI`) → **`payment-safe`**, directly decoded ERC-20 `Transfer` = **`100,041`** micro-USDC (`$0.100041`) to `0xca32…d139` | Flow [`8e8aebdb-4d66-4bf0-a72d-2afc7cf643f7`](https://merchant-qa.hashkeymerchant.com/api/v1/payment/flow/8e8aebdb-4d66-4bf0-a72d-2afc7cf643f7) · Tx [`0x66650301…2afc`](https://eth-sepolia.blockscout.com/tx/0x66650301a24079a0a06ec226840b2e9a0eae449b13a4d2ba8c16474bbde32afc) (block `12261906`) |
| **4. Exact Consume** | HSK Mainnet (`177`) · `agentSigner` | Distinct `agentSigner` calls `consume(mandateId, 0xca32…d139, 100041, hspOrderHash, [])` — exact 1:1 match with Sepolia `Transfer` log | Tx [`0x2f737119…ee18`](https://hsk.blockscout.com/tx/0x2f73711969645024898b6d32052c81587961fd86f6b45ddd966371fb3890ee18) (block `30969095`) |
| **5a. Scope Revert** | HSK Mainnet (`177`) · `agentSigner` | Attempt `consume` for unauthorized payee `0x0000…dEaD` | Reverted **`0x3fe2db1c`** `MerchantNotInScope(0x0000…dEaD, scopeHash)` |
| **5b. Replay Revert** | HSK Mainnet (`177`) · `agentSigner` | Attempt exact replay of `hspOrderHash` | Reverted **`0x0a374dfc`** `OrderAlreadyConsumed(mandateId, hspOrderHash)` |
| **5c. Cap Revert** | HSK Mainnet (`177`) · `agentSigner` | Attempt `59,959` micro-USDC over `49,959` remaining cap | Reverted **`0xfd0c2856`** `ExceedsMapaeCap(100041, 59959, 150000)` |
| **5d. Stranger Consume Revert** | HSK Mainnet (`177`) · `0x...bEEF` | Unauthorized third-party attempts `consume` | Reverted **`0x8e4a23d6`** `Unauthorized(0x0000…bEEF)` |
| **5e. Agent Revoke Revert** | HSK Mainnet (`177`) · `agentSigner` | `agentSigner` attempts `revoke(mandateId)` (owner-only!) | Reverted **`0x8e4a23d6`** `Unauthorized(0x5F2B…95e8)` |
| **6. Anchor Batch** | HSK Mainnet (`177`) · `agentSigner` | Distinct `agentSigner` calls `anchorReceipts(mandateId, merkleRoot, 1, hspRef)` | Tx [`0x89997b5a…fbaa`](https://hsk.blockscout.com/tx/0x89997b5a1855a883fb2e467de908d1aa9e1feb53db3f3f821657736acc65fbaa) (block `30969098`) |
| **7. Owner Revoke & Seal** | HSK Mainnet (`177`) · `owner` | Owner calls `revoke(mandateId)` → remaining `$0.049959` spending authority permanently sealed | Tx [`0xf3dfd061…a709`](https://hsk.blockscout.com/tx/0xf3dfd0618af3449d84e8df08fbc5a3b019fb6381a795d11d617e9f826b41a709) (block `30969100`) · `isEffectiveActive = false` · post-revoke `agentSigner` consume reverts **`0x0b895647`** `ParentChainInactive` |

---

## 2. All Live Official HSP Agentic Payment QA Settlements (`mcp-qa.hashkeymerchant.com`)

Executed end-to-end through HashKey's official 8-tool Streamable HTTP MCP gateway (`get_chain_config → create_order → get_order → prepare_payment → EIP-712 TransferWithAuthorization sign → finalize_payment → submit_payment → query_payment`) using **Circle Sepolia USDC (`0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238`, EIP-3009 gasless)** under HSP merchant app key **`Z3I63VAI`** (`MAPAE`).

| # | Scenario | Merchant Payee (`pay_to`) | Settled Amount | HSP Flow ID (Public API) | Live Status & Attribution | Sepolia On-Chain Tx Hash | Proof Artifact |
|---:|---|---|---|---|---|---|---|
| **1** | **DC-0 v2 Distinct-Signer Correlated Run** | `0xca3290e106cfdabd86b0a213a99e51685b58d139` | `0.100041 USDC` | [`8e8aebdb-4d66-4bf0-a72d-2afc7cf643f7`](https://merchant-qa.hashkeymerchant.com/api/v1/payment/flow/8e8aebdb-4d66-4bf0-a72d-2afc7cf643f7) | `payment-safe` · `app_key: Z3I63VAI` | [`0x66650301…2afc`](https://eth-sepolia.blockscout.com/tx/0x66650301a24079a0a06ec226840b2e9a0eae449b13a4d2ba8c16474bbde32afc) | [`correlated-e2e-proof.json`](./docs/evidence/correlated-e2e-proof.json) |
| **2** | **DC-0 v1 Correlated Drift-Approved Run** | `0xca3290e106cfdabd86b0a213a99e51685b58d139` | `0.100021 USDC` | [`3315c4c9-2677-43f9-b250-e874088acd3f`](https://merchant-qa.hashkeymerchant.com/api/v1/payment/flow/3315c4c9-2677-43f9-b250-e874088acd3f) | `payment-finalized` · `MAPAE` (`attribution_verified: true`) | [`0x974d55f8…ba959`](https://eth-sepolia.blockscout.com/tx/0x974d55f8e6408607fd1dae553992c38190ba2dd5b725fdbddce6bd5d01bba959) | [`live-hsp-qa-proof-correlated.json`](./docs/evidence/live-hsp-qa-proof-correlated.json) |
| **3** | **Scoped Pass Micro-Settlement** | `0xAb2B8098407E96D923BC2f4C967Fcbaf34063098` | `0.050006 USDC` | [`22d3fc81-35c4-4325-85c8-116dc5f4ed80`](https://merchant-qa.hashkeymerchant.com/api/v1/payment/flow/22d3fc81-35c4-4325-85c8-116dc5f4ed80) | `payment-finalized` · `MAPAE` (`attribution_verified: true`) | [`0x424e967d…247f`](https://eth-sepolia.blockscout.com/tx/0x424e967d30f7148c6877d54ca981f3d3003304e84523ea3a608da4c5411d247f) | [`live-hsp-qa-proof.json`](./docs/evidence/live-hsp-qa-proof.json) |
| **4** | **Distinct Commerce Merchant (`HomeCraft Store`)** | `0xca3290e106cfdabd86b0a213a99e51685b58d139` | `0.080017 USDC` | [`e3ca8e0a-452d-4550-a14e-a77829e06077`](https://merchant-qa.hashkeymerchant.com/api/v1/payment/flow/e3ca8e0a-452d-4550-a14e-a77829e06077) | `payment-finalized` · `MAPAE` (`attribution_verified: true`) | [`0x5a7f1d87…dd5f`](https://eth-sepolia.blockscout.com/tx/0x5a7f1d87e0b150d6fc76c123c76a0bc4c2716d724fb6aa559b4fb27c6e7fdd5f) | [`live-hsp-qa-proof-2.json`](./docs/evidence/live-hsp-qa-proof-2.json) |
| **5** | **Distinct Cloud Payee (`dRPC Gateway`)** | `0x90F79bf6EB2c4f870365E785982E1f101E93b906` | `0.120025 USDC` | [`60ab0658-582b-4d16-9585-4ca5fd85190a`](https://merchant-qa.hashkeymerchant.com/api/v1/payment/flow/60ab0658-582b-4d16-9585-4ca5fd85190a) | `payment-finalized` · `MAPAE` (`attribution_verified: true`) | [`0x5d891c2c…ae3b`](https://eth-sepolia.blockscout.com/tx/0x5d891c2c9fbdf7af1e184500d72175b14e471db00031dacf0c008b27a030ae3b) | [`live-hsp-qa-proof-3.json`](./docs/evidence/live-hsp-qa-proof-3.json) |
| **AML** | **Live Gateway AML Screening Trace** | `0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC` *(Anvil public addr)* | `0.080017 USDC` | [`5d1a7f66-aeb0-4896-997f-0b7550bcafbd`](https://merchant-qa.hashkeymerchant.com/api/v1/payment/flow/5d1a7f66-aeb0-4896-997f-0b7550bcafbd) | `payment-failed` (`aml_payto_rejected`) | Blocked pre-broadcast by HSP AML | Verified terminal handler |

---

## 3. Additional HSK Chain Mainnet (`177`) & Chainlink CCIP Cross-Chain Deployments

- **Deploy Tx (`HSK Mainnet 177`)**: [`0xa385d20e92e4e0367359f55cbf59d5db3fa329e30953cd69c14e117c55c2db63`](https://hsk.blockscout.com/tx/0xa385d20e92e4e0367359f55cbf59d5db3fa329e30953cd69c14e117c55c2db63)
- **Baseline Guardrail Proof Mandate (`HSK Mainnet 177`)**: `0xa474db08121811ef1269cdf4f3eb0691b67fd41e892febfe1cfd907102fdd791` ([`hsk-mainnet-proof.json`](./docs/evidence/hsk-mainnet-proof.json)) — `issue` [`0xf8ffcf5d…137e`](https://hsk.blockscout.com/tx/0xf8ffcf5d94fb95727dfd608dbce36fd8aa42099a7b158f260641e9e1d802137e), `consume` [`0x4c419a21…4376`](https://hsk.blockscout.com/tx/0x4c419a21a2c00e3248e8fef21614aeb0bb98fb3c1480537cba90685923154376), `anchorReceipts` [`0x8d2a9b4f…498f`](https://hsk.blockscout.com/tx/0x8d2a9b4ff1d667f97d6d8950da365a31bd01c3b98ac1ca4839b65cfb04a3498f), `revoke` [`0x1cf69362…b41e`](https://hsk.blockscout.com/tx/0x1cf69362aa170efcf1ab20e7d008b169f347fb5a062f254f21e8fa37ca27b41e).
- **`MapaeRegistry.sol` (HashKey Chain Testnet `133`, Blockscout Verified)**: [`0x802e24b4663e25D3d8F00b5E76b577EDEDCE0318`](https://testnet-explorer.hskchain.net/address/0x802e24b4663e25d3d8f00b5e76b577ededce0318)
- **`MapaeMirror.sol` (Ethereum Sepolia `11155111`, Blockscout Verified ERC-165 CCIP Receiver)**: [`0xC878F6ea160433129f6733AFD50F6fE3E1f43d3a`](https://eth-sepolia.blockscout.com/address/0xc878f6ea160433129f6733afd50f6fe3e1f43d3a) (`supportsInterface(0x85572ffb) = true`):
  - **HSK Mainnet (`177`) Source Registry Wired** (CCIP selector `7613811247471741961` → `0x3a8460060904Fe4009C8dFde18D6F1c95Ab1e3D3`): Tx [`0x8a8b5693…b234`](https://eth-sepolia.blockscout.com/tx/0x8a8b56933b7060c0da45082c5706ee9970ca24cfa9060471bfb676faa917b234) (block `12261871`, readback verified by `verify-proofs.mjs`).
  - **HSK Testnet (`133`) Source Registry Wired**: Tx [`0xf430bac1…8219`](https://eth-sepolia.blockscout.com/tx/0xf430bac19840f534a214e634f8c84be769fb8d73c03123067c428b198df58219).

---

## 4. Hardened Security Boundaries & Honest Sandbox Disclosures (Verified Automated + Live)

1. **Explicit Trust Boundary & Strict Owner-Credential Gate on ALL Approvals**:
   - **Authenticated Owner-Bound Requests (Production Security Boundary — `/mcp/oauth` OAuth 2.1 Bearer OR `/mcp?ws=<ownerWs>`)**: Requests are bound at creation time to `sourceWorkspaceId = <ownerWs>`. Both `POST /api/v1/approve/:requestId/decision` AND `POST /api/v1/approve/drift/:driftId/decision` strictly require `<ownerWs>`'s `HttpOnly` `mapae_owner` credential (`401`/`403` for any other caller, forged CSRF, or fresh session).
   - **LIVE Mode Fail-Closed Enforcement**: In `LIVE` mode, unbound `default`-source requests are unconditionally rejected (`403 LIVE_OWNER_WALLET_REQUIRED`), anonymous `/api/v1/owner/session` bootstrap is rejected (`401 LIVE_SIWE_REQUIRED`), and on-chain `hskIssueTxHash` is strictly verified via `MapaeIssued` event log decoding (`agentSigner`, `owner`, `budgetCap`, non-zero `scopeHash`, `expiresAt`) + 1-time replay lock (`409 ANCHOR_TX_ALREADY_USED`).
   - **Unbound Public Sandbox Mode (Demo Convenience — No-Auth `/mcp` without `?ws=`)**: Explicitly badged in the MCP tool description and `/approve/:requestId` UI as a zero-setup Sandbox demo convenience (not a production auth boundary). Cookieless/forged POSTs are rejected (`401 OWNER_CREDENTIAL_REQUIRED`), and freshly minted post-request workspaces or throwaway post-request SIWE wallets are rejected (`403 OWNER_WORKSPACE_MUST_PREEXIST`). By design in Sandbox demo mode, a pre-existing anonymous Sandbox workspace created before an unbound `/mcp` request can approve that demo request within its own isolated Sandbox workspace (never touching any other owner's workspace, and unconditionally blocked in `LIVE`). Unpaired browsers proactively see an inline Owner Recovery card backed by read-only `GET /api/v1/owner/check`.
2. **Honest Sandbox Simulation vs Verified On-Chain Records**:
   - In `SANDBOX` mode (hosted Cloudflare Worker), receipts explicitly emit `onchainAnchored: false`, `settlementTxHash: undefined`, `hskAnchorTxHash: undefined`, `sandboxSettlementRef: "sim_settle_..."`, and `ccipStatus: "simulated"` (`ccipMessageId: null`). Zero synthetic 64-hex on-chain hashes or `"HSK anchored"` claims are emitted in Sandbox.
   - EIP-712 payloads in Sandbox are signed with each pass's own per-mandate derived key (`signed.signerAddress === mandate.disposablePassAddress`), never Anvil test keys.
   - Optional owner wallet anchoring via EIP-6963 on `/approve/:requestId` computes a Solidity-compatible sorted-pair merchant Merkle root (`scopeHash !== 0x0`), verifies the submitted `hskIssueTxHash` against HSK RPC (`hskIssueTxVerified`), and in `LIVE` mode fails closed (`403 LIVE_ANCHOR_TX_UNVERIFIED`) unless verified on-chain.
3. **Non-Custodial 1-Time Scoped Spending Authority Pass**:
   - Mapae never holds or sweeps owner funds. Every API/MCP response uses explicit `authorityStatus` (`pending | active | sealed_closed | sealed_revoked | expired`) and `releasedAuthorityKrw` / `releasedAuthorityUsd` (zero custodial `sweep*` fields).
4. **Strict Idempotent Retry vs Replay Guard & OAuth 2.1 Hardening**:
   - Retrying `mapae_pay` with the same `(orderId, proxyToken, idempotencyKey)` returns the exact original settled receipt (`idempotentReplay: true`) even after `mapae_close`; replaying an `orderId` without a matching `idempotencyKey` is blocked (`OrderAlreadyConsumed`), and calling `mapae_close` twice is idempotent.
   - `/mcp/oauth` enforces RFC 9728 / 8414 / 7591 / 8707 (`resource` strictly pinned to `/mcp/oauth`), `1h` access token TTL, refresh-token rotation, and authorization-code replay family revocation.
   - Per-IP sliding-window rate limiting (`429 RATE_LIMITED`) and baseline security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Strict-Transport-Security`, `Referrer-Policy`) apply across all responses.
