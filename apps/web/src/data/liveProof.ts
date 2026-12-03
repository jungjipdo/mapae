/**
 * DC-0 v2 single-order correlated live proof (HSK Mainnet 177 x Official HSP QA Sepolia payment-safe).
 * Static, read-only evidence surfaced by the Console "Inspect Live Verified Proof" dialog.
 * Source of truth: docs/evidence/correlated-e2e-proof.json, re-verifiable with `node scripts/verify-proofs.mjs`.
 */

export const HSK_BLOCKSCOUT = 'https://hsk.blockscout.com';
export const SEPOLIA_BLOCKSCOUT = 'https://eth-sepolia.blockscout.com';

export const hskTxUrl = (txHash: string) => `${HSK_BLOCKSCOUT}/tx/${txHash}`;
export const hskAddressUrl = (address: string) => `${HSK_BLOCKSCOUT}/address/${address.toLowerCase()}`;

export const sepoliaTxUrl = (txHash: string) => `${SEPOLIA_BLOCKSCOUT}/tx/${txHash}`;
export const sepoliaAddressUrl = (address: string) => `${SEPOLIA_BLOCKSCOUT}/address/${address.toLowerCase()}`;

export interface LiveProofTx {
  key: 'issue' | 'consume' | 'anchorReceipts' | 'revoke';
  call: string;
  sender: 'owner' | 'agentSigner';
  txHash: string;
  block: number;
  url: string;
}

export interface LiveRevertProof {
  id: string;
  name: string;
  selector: string;
  context: string;
  args?: string;
}

const MANDATE_ID = '0x149fe66c4da3fc990d8d4e381c44e5c85230797275cfbb0d2c05d97fa8ce2a00';
const SEPOLIA_TX = '0x66650301a24079a0a06ec226840b2e9a0eae449b13a4d2ba8c16474bbde32afc';
const FLOW_ID = '8e8aebdb-4d66-4bf0-a72d-2afc7cf643f7';

/** DC-0 v2 (schema `mapae-dc0-correlated-v2`, verified 2026-12-03T08:08:57Z). */
export const LIVE_PROOF = {
  label: 'DC-0 v2',
  schemaVersion: 'mapae-dc0-correlated-v2',
  verifiedAt: '2026-12-03T08:08:57.335Z',
  chainId: 177,
  chainName: 'HSK Mainnet',
  architectureNote:
    'HSK Mainnet (177) and Ethereum Sepolia (11155111) are separate EVM networks; MapaeRegistry.consume() on HSK 177 records immutable post-settlement accounting & cap/replay/scope enforcement bound to the exact Sepolia USDC settlement.',
  registry: {
    name: 'MapaeRegistry',
    address: '0x3a8460060904Fe4009C8dFde18D6F1c95Ab1e3D3',
    url: hskAddressUrl('0x3a8460060904Fe4009C8dFde18D6F1c95Ab1e3D3'),
  },
  mandateId: MANDATE_ID,
  owner: '0xAb2B8098407E96D923BC2f4C967Fcbaf34063098',
  agentSigner: '0x5F2B9B6f3274396698cD533c20002158D9bB95e8',
  distinctOwnerAndAgent: true,
  salt: '0x78d905324ea0d913769d510fcc559692e81df91a65f9236dc3e851cc937f18a9',
  scope: {
    scopeHash: '0xfb993253acf55c05cf2b648c52a39a85fb45f1dd49f522fa2353fb559d8b7238',
    scopeHashShort: '0xfb993253...8b7238',
    merchant: '0xca3290e106cfdabd86b0a213a99e51685b58d139',
  },
  cap: { usd: 0.15, microUsdc: 150_000 },
  consumedMicros: 100_041,
  remainingAuthoritySealedMicros: 49_959,
  hspOrderHash: '0xfbc93fe9515ee5ea652499126072eab8360fd2e7119dd94eb04d95dc8b4d5762',
  hspRef: `hsp:sepolia:flow:${FLOW_ID}:tx:${SEPOLIA_TX}`,
  receiptMerkleRoot: '0xe6f9f97a1c16dab803226532479b911136ebb8a5ecb78dd5481101abf752d28f',
  drift: {
    quotedUsd: 0.08,
    liveUsd: 0.1,
    pct: 25,
    bps: 2500,
    thresholdBps: 500,
    policyDecisionBeforeApproval: 'held_price_drift',
    ownerApprovedAt: '2026-12-03T08:05:07.785Z',
    signer: '0xAb2B8098407E96D923BC2f4C967Fcbaf34063098',
    eip191Signature:
      '0xd28f4a7ca9629aa75b614eb2269a64aafd9b317ccf0c0b2b80f58e964cd0634b65f151b68fb9b6e0eecfd38d7d8ecde6a6600cd1d012d0a3e25b9107a124e0eb1b',
    chronologyPrePayment: true,
  },
  hsp: {
    environment: 'Official HSP QA',
    network: 'Sepolia',
    mode: 'payment-safe',
    appName: 'MAPAE',
    appKey: 'Z3I63VAI',
    /** QA `query_payment` for THIS flow reports attribution_verified=false — never displayed as verified. */
    attributionVerified: false,
    priorFlowsAttributionVerified: { verified: 4, total: 5 },
    flowId: FLOW_ID,
    flowUrl: `https://merchant-qa.hashkeymerchant.com/api/v1/payment/flow/${FLOW_ID}`,
    sepoliaTxHash: SEPOLIA_TX,
    sepoliaTxUrl: sepoliaTxUrl(SEPOLIA_TX),
    sepoliaBlockNumber: 12_261_906,
    sepoliaIncludedAt: '2026-12-03T08:05:24.000Z',
    usdcContract: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238',
    payTo: '0xca3290e106cfdabd86b0a213a99e51685b58d139',
    tokenTotalRaw: 100_041,
    tokenTotalUsd: '0.100041',
    eip712Digest: '0x20cc7cbd5c42b4296091f5e78684b335e8f3ef6247192ff36d32ca8aaa43453d',
  },
  ccipMirror: {
    name: 'MapaeMirror',
    network: 'Ethereum Sepolia (11155111)',
    address: '0xC878F6ea160433129f6733AFD50F6fE3E1f43d3a',
    url: sepoliaAddressUrl('0xC878F6ea160433129f6733AFD50F6fE3E1f43d3a'),
    hskMainnetSelector: '7613811247471741961',
    configTxHash: '0x8a8b56933b7060c0da45082c5706ee9970ca24cfa9060471bfb676faa917b234',
    configTxUrl: sepoliaTxUrl('0x8a8b56933b7060c0da45082c5706ee9970ca24cfa9060471bfb676faa917b234'),
  },
  txs: [
    {
      key: 'issue',
      call: 'issue(salt, agentSigner, 2, 150000, scopeHash, expiresAt)',
      sender: 'owner',
      txHash: '0xc3f8373eb8c0e782a6f830f8a269dccb8b682fa7943a7f495db7dd90914328db',
      block: 30_968_986,
      url: hskTxUrl('0xc3f8373eb8c0e782a6f830f8a269dccb8b682fa7943a7f495db7dd90914328db'),
    },
    {
      key: 'consume',
      call: 'consume(100041, hspOrderHash) by agentSigner',
      sender: 'agentSigner',
      txHash: '0x2f73711969645024898b6d32052c81587961fd86f6b45ddd966371fb3890ee18',
      block: 30_969_095,
      url: hskTxUrl('0x2f73711969645024898b6d32052c81587961fd86f6b45ddd966371fb3890ee18'),
    },
    {
      key: 'anchorReceipts',
      call: 'anchorReceipts(merkleRoot, 1, hspRef)',
      sender: 'agentSigner',
      txHash: '0x89997b5a1855a883fb2e467de908d1aa9e1feb53db3f3f821657736acc65fbaa',
      block: 30_969_098,
      url: hskTxUrl('0x89997b5a1855a883fb2e467de908d1aa9e1feb53db3f3f821657736acc65fbaa'),
    },
    {
      key: 'revoke',
      call: 'revoke() by owner',
      sender: 'owner',
      txHash: '0xf3dfd0618af3449d84e8df08fbc5a3b019fb6381a795d11d617e9f826b41a709',
      block: 30_969_100,
      url: hskTxUrl('0xf3dfd0618af3449d84e8df08fbc5a3b019fb6381a795d11d617e9f826b41a709'),
    },
  ] satisfies LiveProofTx[],
  reverts: [
    { id: 'merchantNotInScope', name: 'MerchantNotInScope', selector: '0x3fe2db1c', context: 'payee 0x…dEaD outside scopeHash' },
    { id: 'orderAlreadyConsumed', name: 'OrderAlreadyConsumed', selector: '0x0a374dfc', context: 'replay of hspOrderHash' },
    { id: 'exceedsMapaeCap', name: 'ExceedsMapaeCap', selector: '0xfd0c2856', context: 'second consume over cap', args: '100041, 59959, 150000' },
    { id: 'unauthorizedThirdPartyConsume', name: 'Unauthorized', selector: '0x8e4a23d6', context: 'stranger consume', args: '0x…bEEF' },
    { id: 'unauthorizedAgentRevoke', name: 'Unauthorized', selector: '0x8e4a23d6', context: 'agentSigner revoke', args: '0x5F2B…95e8' },
    { id: 'postRevokeParentChainInactive', name: 'ParentChainInactive', selector: '0x0b895647', context: 'consume after revoke' },
  ] satisfies LiveRevertProof[],
  verifyCommand: 'node scripts/verify-proofs.mjs',
} as const;

export function shortHex(value: string, head = 10, tail = 6): string {
  if (!value || value.length <= head + tail + 1) return value;
  return `${value.slice(0, head)}...${value.slice(-tail)}`;
}
