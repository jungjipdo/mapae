/**
 * Known merchant catalog mirrored from `apps/worker/src/merchants.ts` (DEMO_MERCHANTS).
 * `id` is accepted by the Worker's `allowedMerchants` override; `payTo` feeds the on-chain
 * MapaeRegistry merchant-scope Merkle root (`computeMerchantMerkleRoot`).
 * Engine categories: `review_api` | `shopping` | `cloud`.
 */
export interface KnownMerchant {
  id: string;
  name: string;
  category: 'review_api' | 'shopping' | 'cloud';
  payTo: string;
}

export const KNOWN_MERCHANTS: readonly KnownMerchant[] = [
  { id: 'reviewpulse', name: 'ReviewPulse API', category: 'review_api', payTo: '0x284532aE4C700453578aa5b95e5B0F9F6176081E' },
  { id: 'homecraft', name: 'HomeCraft Store', category: 'shopping', payTo: '0xca3290e106cfdabd86b0a213a99e51685b58d139' },
  { id: 'drpc', name: 'dRPC Gateway', category: 'cloud', payTo: '0x46AD0C32E189b58c180453497AA20aE345052c1B' },
  { id: 'subgraph', name: 'Subgraph Studio', category: 'review_api', payTo: '0xce9e8f73735BBdF1eC643bAEF6820080F14bF909' },
  { id: 'modal', name: 'Modal Compute', category: 'cloud', payTo: '0xa16a2a3e37BaDfA92e6A8e710bA7601db1033C74' },
  { id: 'tradelens', name: 'TradeLens Data', category: 'review_api', payTo: '0x45FEd58535554e9942129B1b8F65d2608d86A91d' },
];

/** Merchants within the requested engine categories (falls back to the full catalog if none match). */
export function merchantsForCategories(categories: readonly string[]): KnownMerchant[] {
  const wanted = new Set(categories.map((c) => c.toLowerCase()));
  const matching = KNOWN_MERCHANTS.filter((m) => wanted.has(m.category));
  return matching.length > 0 ? matching : [...KNOWN_MERCHANTS];
}
