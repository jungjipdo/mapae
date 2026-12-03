# Mapae — Independent On-Chain & Official HSP QA Proof Ledger

> Every transaction hash, Blockscout verification, cross-chain correlation, and HashKey Settlement Platform (HSP) QA flow below is **live and independently verifiable** with zero private keys by running:
> ```bash
> node scripts/verify-proofs.mjs
> ```

---

## 1. DC-0 Single-Order Correlated End-to-End Proof (HSK Mainnet `177` ↔ Official HSP QA Sepolia)

One complete mission binding **ONE HSK Chain Mainnet (`177`) `mandateId`** cryptographically to **ONE Official HSP QA Ethereum Sepolia USDC `payment-safe` settlement** — matching exact settled `tokenTotalRaw` (`100,021` micro-USDC), exact merchant Merkle `scopeHash`, exact `keccak256(flowId:sepoliaTx)` order hash, and proving **all four on-chain custom-error guardrails live** ([`docs/evidence/correlated-e2e-proof.json`](./docs/evidence/correlated-e2e-proof.json)):

- **Contract (`HSK Mainnet 177`)**: [`MapaeRegistry.sol`](https://hsk.blockscout.com/address/0x3a8460060904fe4009c8dfde18d6f1c95ab1e3d3) — **`0x3a8460060904Fe4009C8dFde18D6F1c95Ab1e3D3`** (**Blockscout `is_fully_verified: true`**)
- **Correlated `mandateId`**: `0x70ea28b9520d45e99dc291146a5b6c97568c903fe6eb4ccfae044a0b7eaffce2`
- **Scoped Merchant Payee (`scopeHash`)**: `0xca3290e106cfdabd86b0a213a99e51685b58d139` (`scopeHash = 0xfb993253acf55c05cf2b648c52a39a85fb45f1dd49f522fa2353fb559d8b7238`)
- **Cross-Chain Binding (`hspRef`)**: `hsp:sepolia:flow:3315c4c9-2677-43f9-b250-e874088acd3f:tx:0x974d55f8e6408607fd1dae553992c38190ba2dd5b725fdbddce6bd5d01bba959`
- **Cross-Chain Order Hash (`keccak256(hspRef)`)**: `0x2fa214100ab09ac6426874b48c953cf379db86a5382f16af33dcf468938b1efa`

| Stage | Chain / System | Action / Guardrail Verified | Live Verifiable Proof |
|---|---|---|---|
| **1. Issue** | HSK Mainnet (`177`) | `issue(cap=150000 [$0.15], scopeHash=merchantLeaf)` | Tx [`0xc08ebda3…59da`](https://hsk.blockscout.com/tx/0xc08ebda340390803beba3f7550ed42730b8ce04aa77798929492a1a3e81859da) (block `30964055`) |
| **2. Drift Guard** | Policy Engine | Quote `$0.08` → live merchant `$0.10` (`+25%` / `+2500 bps` > `500 bps`) → `held_price_drift` → Owner approved | Bound to `(mandateId, 0xca3290e1…, $0.10)` |
| **3. HSP Settlement** | Official HSP QA (`Sepolia`) | 8-tool EIP-3009 USDC settlement (`MAPAE`, `attribution_verified: true`) → **`payment-safe`**, exact `tokenTotalRaw = 100021` (`$0.100021`), EIP-712 digest `0xa06a4564…53e1` | Flow [`3315c4c9-2677-43f9-b250-e874088acd3f`](https://merchant-qa.hashkeymerchant.com/api/v1/payment/flow/3315c4c9-2677-43f9-b250-e874088acd3f) · Tx [`0x974d55f8…ba959`](https://eth-sepolia.blockscout.com/tx/0x974d55f8e6408607fd1dae553992c38190ba2dd5b725fdbddce6bd5d01bba959) |
| **4. Exact Consume** | HSK Mainnet (`177`) | `consume(mandateId, 0xca3290e1…, 100021, hspOrderHash, [])` — exact 1:1 amount match | Tx [`0x7603eb46…f9e9`](https://hsk.blockscout.com/tx/0x7603eb46eb2dc36fcdd5dbbea30ff4316c445bc5bc4e83131f6a4f2a2758f9e9) (block `30964152`) |
| **5a. Scope Revert** | HSK Mainnet (`177`) | Attempt `consume` for unauthorized payee `0x0000…dEaD` | Reverted **`0x3fe2db1c`** `MerchantNotInScope(0x0000…dEaD, scopeHash)` |
| **5b. Replay Revert** | HSK Mainnet (`177`) | Attempt exact replay of `hspOrderHash` | Reverted **`0x0a374dfc`** `OrderAlreadyConsumed(mandateId, hspOrderHash)` |
| **5c. Cap Revert** | HSK Mainnet (`177`) | Attempt `59,979` micro-USDC over `49,979` remaining cap | Reverted **`0xfd0c2856`** `ExceedsMapaeCap(100021, 59979, 150000)` |
| **6. Anchor Batch** | HSK Mainnet (`177`) | `anchorReceipts(mandateId, merkleRoot, 1, hspRef)` | Tx [`0x628bf479…d8a6`](https://hsk.blockscout.com/tx/0x628bf479e34d13ed939c2ad447743cd8c6fd22b60a08fff6cf20386d47e9d8a6) (block `30964187`) |
| **7. Revoke & Seal** | HSK Mainnet (`177`) | `revoke(mandateId)` → remaining `$0.049979` spending authority permanently sealed | Tx [`0x7227beae…f022`](https://hsk.blockscout.com/tx/0x7227beae0c31bdf26691ed7fc07212f903732dfebadde9a3165cbb6839faf022) (block `30964188`) · `isEffectiveActive = false` · post-revoke revert **`0x0b895647`** `ParentChainInactive` |

---

## 2. All Live Official HSP Agentic Payment QA Settlements (`mcp-qa.hashkeymerchant.com`)

Executed end-to-end through HashKey's official 8-tool Streamable HTTP MCP gateway (`get_chain_config → create_order → get_order → prepare_payment → EIP-712 TransferWithAuthorization sign → finalize_payment → submit_payment → query_payment`) using **Circle Sepolia USDC (`0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238`, EIP-3009 gasless)** with team merchant attribution **`MAPAE`** (`attribution_verified: true`).

| # | Scenario | Merchant Payee (`pay_to`) | Settled Amount | HSP Flow ID (Public API) | Final Status & Attribution | Sepolia On-Chain Tx Hash | Proof Artifact |
|---:|---|---|---|---|---|---|---|
| **1** | **DC-0 Correlated Drift-Approved Run** | `0xca3290e106cfdabd86b0a213a99e51685b58d139` | `0.100021 USDC` | [`3315c4c9-2677-43f9-b250-e874088acd3f`](https://merchant-qa.hashkeymerchant.com/api/v1/payment/flow/3315c4c9-2677-43f9-b250-e874088acd3f) | `payment-safe` · `MAPAE` (`true`) | [`0x974d55f8…ba959`](https://eth-sepolia.blockscout.com/tx/0x974d55f8e6408607fd1dae553992c38190ba2dd5b725fdbddce6bd5d01bba959) | [`correlated-e2e-proof.json`](./docs/evidence/correlated-e2e-proof.json) |
| **2** | **Scoped Pass Micro-Settlement** | `0xAb2B8098407E96D923BC2f4C967Fcbaf34063098` | `0.050006 USDC` | [`22d3fc81-35c4-4325-85c8-116dc5f4ed80`](https://merchant-qa.hashkeymerchant.com/api/v1/payment/flow/22d3fc81-35c4-4325-85c8-116dc5f4ed80) | `payment-safe` · `MAPAE` (`true`) | [`0x424e967d…247f`](https://eth-sepolia.blockscout.com/tx/0x424e967d30f7148c6877d54ca981f3d3003304e84523ea3a608da4c5411d247f) | [`live-hsp-qa-proof.json`](./docs/evidence/live-hsp-qa-proof.json) |
| **3** | **Distinct Commerce Merchant (`HomeCraft Store`)** | `0xca3290e106cfdabd86b0a213a99e51685b58d139` | `0.080017 USDC` | [`e3ca8e0a-452d-4550-a14e-a77829e06077`](https://merchant-qa.hashkeymerchant.com/api/v1/payment/flow/e3ca8e0a-452d-4550-a14e-a77829e06077) | `payment-safe` · `MAPAE` (`true`) | [`0x5a7f1d87…dd5f`](https://eth-sepolia.blockscout.com/tx/0x5a7f1d87e0b150d6fc76c123c76a0bc4c2716d724fb6aa559b4fb27c6e7fdd5f) | [`live-hsp-qa-proof-2.json`](./docs/evidence/live-hsp-qa-proof-2.json) |
| **4** | **Distinct Cloud Payee (`dRPC Gateway`)** | `0x90F79bf6EB2c4f870365E785982E1f101E93b906` | `0.120025 USDC` | [`60ab0658-582b-4d16-9585-4ca5fd85190a`](https://merchant-qa.hashkeymerchant.com/api/v1/payment/flow/60ab0658-582b-4d16-9585-4ca5fd85190a) | `payment-safe` · `MAPAE` (`true`) | [`0x5d891c2c…ae3b`](https://eth-sepolia.blockscout.com/tx/0x5d891c2c9fbdf7af1e184500d72175b14e471db00031dacf0c008b27a030ae3b) | [`live-hsp-qa-proof-3.json`](./docs/evidence/live-hsp-qa-proof-3.json) |
| **AML** | **Live Gateway AML Screening Trace** | `0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC` *(Anvil public addr)* | `0.080017 USDC` | [`5d1a7f66-aeb0-4896-997f-0b7550bcafbd`](https://merchant-qa.hashkeymerchant.com/api/v1/payment/flow/5d1a7f66-aeb0-4896-997f-0b7550bcafbd) | `payment-failed` (`aml_payto_rejected`) | Blocked pre-broadcast by HSP AML | Verified terminal handler |

---

## 3. Additional HSK Chain Mainnet (`177`) & Chainlink CCIP Cross-Chain Deployments

- **Deploy Tx (`HSK Mainnet 177`)**: [`0xa385d20e92e4e0367359f55cbf59d5db3fa329e30953cd69c14e117c55c2db63`](https://hsk.blockscout.com/tx/0xa385d20e92e4e0367359f55cbf59d5db3fa329e30953cd69c14e117c55c2db63)
- **Baseline Guardrail Proof Mandate (`HSK Mainnet 177`)**: `0xa474db08121811ef1269cdf4f3eb0691b67fd41e892febfe1cfd907102fdd791` ([`hsk-mainnet-proof.json`](./docs/evidence/hsk-mainnet-proof.json)) — `issue` [`0xf8ffcf5d…137e`](https://hsk.blockscout.com/tx/0xf8ffcf5d94fb95727dfd608dbce36fd8aa42099a7b158f260641e9e1d802137e), `consume` [`0x4c419a21…4376`](https://hsk.blockscout.com/tx/0x4c419a21a2c00e3248e8fef21614aeb0bb98fb3c1480537cba90685923154376), `anchorReceipts` [`0x8d2a9b4f…498f`](https://hsk.blockscout.com/tx/0x8d2a9b4ff1d667f97d6d8950da365a31bd01c3b98ac1ca4839b65cfb04a3498f), `revoke` [`0x1cf69362…b41e`](https://hsk.blockscout.com/tx/0x1cf69362aa170efcf1ab20e7d008b169f347fb5a062f254f21e8fa37ca27b41e).
- **`MapaeRegistry.sol` (HashKey Chain Testnet `133`, Blockscout Verified)**: [`0x802e24b4663e25D3d8F00b5E76b577EDEDCE0318`](https://testnet-explorer.hskchain.net/address/0x802e24b4663e25d3d8f00b5e76b577ededce0318)
- **`MapaeMirror.sol` (Ethereum Sepolia `11155111`, Blockscout Verified ERC-165 CCIP Receiver)**: [`0xC878F6ea160433129f6733AFD50F6fE3E1f43d3a`](https://eth-sepolia.blockscout.com/address/0xc878f6ea160433129f6733afd50f6fe3e1f43d3a) (`supportsInterface(0x85572ffb) = true`, allowed source configured in [`0xf430bac1…8219`](https://eth-sepolia.blockscout.com/tx/0xf430bac19840f534a214e634f8c84be769fb8d73c03123067c428b198df58219)).

---

## 4. Security Boundaries & Out-of-Band Approval Matrix (Verified Automated + Live)

1. **Non-Custodial 1-Time Scoped Spending Authority Pass**: Mapae mints a scoped spending authority (`mpt_...` + derived `disposablePassAddress`, signer strictly isolated inside `MapaeSignerDO`) rather than holding custodial token deposits or keeping the user's main wallet connected. Closing or revoking immediately **seals remaining spending authority**, releases atomic reservations, and blocks all subsequent payments (`MandateClosed` / `MandateRevokedOnHSK`).
2. **3-Case Out-of-Band Approval Security Matrix**:
   - **Case A (Initial Pass Issuance)**: `/approve/:requestId` works on any desktop or mobile browser and binds the minted pass to that approving owner workspace. For workspace-bound requests (OAuth `/mcp/oauth` or `?ws=`), decisions are strictly restricted to that owning workspace (`401`/`403` otherwise); for public No-Auth Sandbox `/mcp` requests (`sourceWorkspaceId = default`), `GET /api/v1/approve/:requestId` issues an `HttpOnly; SameSite=Strict` browser CSRF guard (note: browser CSRF protects cross-site browser origins in Sandbox, whereas strict human/owner-workspace enforcement is provided by OAuth `/mcp/oauth`, `/approve/drift/:driftId`, and `LIVE` mode's `403 LIVE_OWNER_WALLET_REQUIRED` gate).
   - **Case B (Paired Owner Drift Approval)**: `/approve/drift/:driftId` succeeds (`200`) on the owner browser or any second device paired via single-use `/pair/:code` QR or 1-time Wallet SIWE.
   - **Case C (Unpaired / Unauthorized Drift Attempt)**: An unpaired browser or an agent holding only the drift URL is strictly rejected (`401 OWNER_CREDENTIAL_REQUIRED`).
3. **Strict Idempotent Retry vs Replay Guard**: Retrying `mapae_pay` with the same `(orderId, proxyToken, idempotencyKey)` returns the exact original settled receipt (`idempotentReplay: true`) with zero double deduction; replaying an `orderId` without a matching `idempotencyKey` is blocked as `OrderAlreadyConsumed` (`blocked_replay`).
4. **OAuth 2.1 + PKCE (`S256`) + MCP `2025-03-26` / `2026` Alignment**: `/mcp/oauth` serves RFC 9728 Protected Resource Metadata, RFC 8414 Authorization Server Metadata, RFC 8707 `resource` binding, PKCE `S256` with refresh-token rotation, and RFC 7591 DCR as a backward-compatible dynamic registration path alongside No-Auth `/mcp`.
