import {
  keccak256,
  toHex,
  encodePacked,
  hashTypedData,
  verifyTypedData,
  type Hex,
  type Address,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

export const MAPAE_EIP712_DOMAIN = {
  name: 'Mapae-HSP-Mandate',
  version: '1',
  chainId: 133, // HSK Testnet (switches to 177 on mainnet)
  verifyingContract: '0x0000000000000000000000000000000000000177' as Address,
} as const;

export const PAYMENT_MANDATE_TYPES = {
  PaymentMandate: [
    { name: 'mandateId', type: 'bytes32' },
    { name: 'orderId', type: 'string' },
    { name: 'payTo', type: 'address' },
    { name: 'amountUsdcMicros', type: 'uint256' },
    { name: 'validBefore', type: 'uint256' },
  ],
} as const;

export interface MandateTypedPayload {
  mandateId: Hex;
  orderId: string;
  payTo: Address;
  amountUsdcMicros: bigint;
  validBefore: bigint;
}

export function deterministicBytes32(input: string): Hex {
  return keccak256(toHex(input));
}

export function randomHex(bytes = 16): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function generateProxyToken(): string {
  return `mpt_${randomHex(18)}`;
}

export async function signPaymentMandate(
  signerPrivateKey: Hex,
  payload: MandateTypedPayload,
  chainId: number = 133,
): Promise<{
  signerAddress: Address;
  digest: Hex;
  signature: Hex;
  verified: boolean;
}> {
  const account = privateKeyToAccount(signerPrivateKey);
  const domain = { ...MAPAE_EIP712_DOMAIN, chainId };

  const digest = hashTypedData({
    domain,
    types: PAYMENT_MANDATE_TYPES,
    primaryType: 'PaymentMandate',
    message: payload,
  });

  const signature = await account.signTypedData({
    domain,
    types: PAYMENT_MANDATE_TYPES,
    primaryType: 'PaymentMandate',
    message: payload,
  });

  const verified = await verifyTypedData({
    address: account.address,
    domain,
    types: PAYMENT_MANDATE_TYPES,
    primaryType: 'PaymentMandate',
    message: payload,
    signature,
  });

  return {
    signerAddress: account.address,
    digest,
    signature,
    verified,
  };
}

/**
 * Compute deterministic binary Merkle root over receipt hashes for HSK Chain batch anchoring.
 */
export function computeMerkleRoot(leafInputs: string[]): Hex {
  if (leafInputs.length === 0) {
    return keccak256(toHex('mapae-empty-batch'));
  }
  let layer: Hex[] = leafInputs.map((x) => keccak256(toHex(x)));
  while (layer.length > 1) {
    const next: Hex[] = [];
    for (let i = 0; i < layer.length; i += 2) {
      const left = layer[i];
      const right = layer[i + 1] ?? left;
      const [a, b] = left <= right ? [left, right] : [right, left];
      next.push(keccak256(encodePacked(['bytes32', 'bytes32'], [a, b])));
    }
    layer = next;
  }
  return layer[0];
}
