/**
 * DC-0 single-order correlated live proof (HSK Mainnet 177 x Official HSP QA Sepolia payment-safe).
 * Static, read-only evidence surfaced by the Console "Inspect Live Verified Proof" dialog.
 * Source of truth: docs/evidence/correlated-e2e-proof.json, re-verifiable with `node scripts/verify-proofs.mjs`.
 */

export const HSK_BLOCKSCOUT = 'https://hsk.blockscout.com';
export const SEPOLIA_BLOCKSCOUT = 'https://eth-sepolia.blockscout.com';

export const hskTxUrl = (txHash: string) => `${HSK_BLOCKSCOUT}/tx/${txHash}`;
export const hskAddressUrl = (address: string) => `${HSK_BLOCKSCOUT}/address/${address.toLowerCase()}`;

export interface LiveProofTx {
  key: 'issue' | 'consume' | 'anchorReceipts' | 'revoke';
  call: string;
  txHash: string;
  block: number;
  url: string;
}

export interface LiveRevertProof {
  name: string;
  selector: string;
  args?: string;
}

export const LIVE_PROOF = {
  label: 'DC-0',
  chainId: 177,
  chainName: 'HSK Mainnet',
  registry: {
    name: 'MapaeRegistry',
    address: '0x3a8460060904Fe4009C8dFde18D6F1c95Ab1e3D3',
    url: hskAddressUrl('0x3a8460060904Fe4009C8dFde18D6F1c95Ab1e3D3'),
  },
  mandateId: '0x70ea28b9520d45e99dc291146a5b6c97568c903fe6eb4ccfae044a0b7eaffce2',
  scope: {
    scopeHashShort: '0xfb993253...8b7238',
    merchant: '0xca3290e106cfdabd86b0a213a99e51685b58d139',
  },
  cap: { usd: 0.15, microUsdc: 150_000 },
  drift: { quotedUsd: 0.08, liveUsd: 0.1, pct: 25, bps: 2500 },
  hsp: {
    environment: 'Official HSP QA',
    network: 'Sepolia',
    mode: 'payment-safe',
    appName: 'MAPAE',
    attributionVerified: true,
    flowId: '3315c4c9-2677-43f9-b250-e874088acd3f',
    flowUrl: 'https://merchant-qa.hashkeymerchant.com/api/v1/payment/flow/3315c4c9-2677-43f9-b250-e874088acd3f',
    sepoliaTxHash: '0x974d55f8e6408607fd1dae553992c38190ba2dd5b725fdbddce6bd5d01bba959',
    sepoliaTxUrl: `${SEPOLIA_BLOCKSCOUT}/tx/0x974d55f8e6408607fd1dae553992c38190ba2dd5b725fdbddce6bd5d01bba959`,
    tokenTotalRaw: 100_021,
    tokenTotalUsd: '0.100021',
    eip712Digest: '0xa06a4564d4bdb32c8aa4afe452f2776abaab2c8e8feac76e27b0d391837853e1',
  },
  txs: [
    {
      key: 'issue',
      call: 'issue()',
      txHash: '0xc08ebda340390803beba3f7550ed42730b8ce04aa77798929492a1a3e81859da',
      block: 30_964_055,
      url: hskTxUrl('0xc08ebda340390803beba3f7550ed42730b8ce04aa77798929492a1a3e81859da'),
    },
    {
      key: 'consume',
      call: 'consume(100021, keccak256(flowId:sepoliaTx))',
      txHash: '0x7603eb46eb2dc36fcdd5dbbea30ff4316c445bc5bc4e83131f6a4f2a2758f9e9',
      block: 30_964_152,
      url: hskTxUrl('0x7603eb46eb2dc36fcdd5dbbea30ff4316c445bc5bc4e83131f6a4f2a2758f9e9'),
    },
    {
      key: 'anchorReceipts',
      call: 'anchorReceipts(1, hspRef)',
      txHash: '0x628bf479e34d13ed939c2ad447743cd8c6fd22b60a08fff6cf20386d47e9d8a6',
      block: 30_964_187,
      url: hskTxUrl('0x628bf479e34d13ed939c2ad447743cd8c6fd22b60a08fff6cf20386d47e9d8a6'),
    },
    {
      key: 'revoke',
      call: 'revoke()',
      txHash: '0x7227beae0c31bdf26691ed7fc07212f903732dfebadde9a3165cbb6839faf022',
      block: 30_964_188,
      url: hskTxUrl('0x7227beae0c31bdf26691ed7fc07212f903732dfebadde9a3165cbb6839faf022'),
    },
  ] satisfies LiveProofTx[],
  reverts: [
    { name: 'MerchantNotInScope', selector: '0x3fe2db1c' },
    { name: 'OrderAlreadyConsumed', selector: '0x0a374dfc' },
    { name: 'ExceedsMapaeCap', selector: '0xfd0c2856', args: '100021, 59979, 150000' },
    { name: 'ParentChainInactive', selector: '0x0b895647' },
  ] satisfies LiveRevertProof[],
  verifyCommand: 'node scripts/verify-proofs.mjs',
} as const;

export function shortHex(value: string, head = 10, tail = 6): string {
  if (!value || value.length <= head + tail + 1) return value;
  return `${value.slice(0, head)}...${value.slice(-tail)}`;
}
