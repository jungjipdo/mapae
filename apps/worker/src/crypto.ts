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

/** Constant-time string comparison (length leak only). */
export function timingSafeEqualStr(a: string | null | undefined, b: string | null | undefined): boolean {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/** Web Crypto SHA-256 → lowercase hex. Used for every bearer/poll/proxy token index (never store raw secrets as keys). */
export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Web Crypto SHA-256 → base64url without padding (RFC 7636 PKCE S256). */
export async function sha256Base64Url(input: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input)));
  let bin = '';
  for (const b of digest) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Derive a disposable 1-time Pass Vault address for a mandate.
 * The private key = keccak256(vaultSecret ‖ salt) is computed transiently inside the Signer DO and
 * immediately discarded — only the public address leaves this function.
 */
export function deriveDisposablePassAddress(vaultSecret: string, salt: string): Address {
  return privateKeyToAccount(deriveDisposablePassPrivateKey(vaultSecret, salt)).address;
}

/**
 * Per-mandate isolated EIP-712 signer key (same derivation as `deriveDisposablePassAddress`).
 * SECURITY: only ever passed in-process to the signer for a single settlement. NEVER log, persist, or return it.
 */
export function deriveDisposablePassPrivateKey(vaultSecret: string, salt: string): Hex {
  return keccak256(toHex(`mapae-disposable-pass:v1:${vaultSecret}:${salt}`));
}

/**
 * Per-workspace isolated on-chain Vault EOA key (holds ONLY this workspace's deposited testnet USDC for live HSP EIP-3009 settlement & gasless withdrawal).
 * SECURITY: derived transiently inside MapaeSignerDO from the server-held vault secret. NEVER log, persist, or return it.
 */
export function deriveWorkspaceVaultPrivateKey(vaultSecret: string, workspaceId: string): Hex {
  return keccak256(toHex(`mapae-workspace-vault:v1:${vaultSecret}:${workspaceId}`));
}

/** Public EVM address of this workspace's isolated on-chain Mapae Vault (safe to display & receive USDC deposits). */
export function deriveWorkspaceVaultAddress(vaultSecret: string, workspaceId: string): Address {
  return privateKeyToAccount(deriveWorkspaceVaultPrivateKey(vaultSecret, workspaceId)).address;
}
