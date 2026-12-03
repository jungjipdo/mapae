import { CHAINS } from '@mapae/shared';

export interface Eip1193Provider {
  request: (args: { method: string; params?: unknown[] | Record<string, unknown> }) => Promise<unknown>;
}

export interface DiscoveredWallet {
  uuid: string;
  name: string;
  rdns: string;
  icon?: string;
  provider: Eip1193Provider;
}

interface Eip6963AnnounceEvent extends Event {
  detail?: {
    info?: { uuid?: string; name?: string; rdns?: string; icon?: string };
    provider?: Eip1193Provider;
  };
}

const HSK_MAINNET_CHAIN_HEX = '0xb1'; // 177
const HSK_TESTNET_CHAIN_HEX = '0x85'; // 133
const ISSUE_SELECTOR = '0xbbf9a91a'; // issue(bytes32,address,uint8,uint256,bytes32,uint64)
const REVOKE_SELECTOR = '0xb75c7dc6'; // revoke(bytes32)
const ZERO_BYTES32 = '00'.repeat(32);

/**
 * EIP-6963 multi-wallet discovery with safe window.ethereum fallback.
 * Never keeps a persistent wallet session open; used strictly for 1-time anchoring or SIWE binding.
 */
export async function discoverWallets(timeoutMs = 180): Promise<DiscoveredWallet[]> {
  if (typeof window === 'undefined') return [];
  const found = new Map<string, DiscoveredWallet>();

  const onAnnounce = (ev: Event) => {
    const detail = (ev as Eip6963AnnounceEvent).detail;
    if (!detail?.provider || !detail.info?.uuid) return;
    found.set(detail.info.uuid, {
      uuid: detail.info.uuid,
      name: detail.info.name || 'Browser Wallet',
      rdns: detail.info.rdns || 'injected',
      icon: detail.info.icon,
      provider: detail.provider,
    });
  };

  window.addEventListener('eip6963:announceProvider', onAnnounce);
  window.dispatchEvent(new Event('eip6963:requestProvider'));

  await new Promise((resolve) => window.setTimeout(resolve, timeoutMs));
  window.removeEventListener('eip6963:announceProvider', onAnnounce);

  if (found.size === 0) {
    const injected = (window as unknown as { ethereum?: Eip1193Provider }).ethereum;
    if (injected && typeof injected.request === 'function') {
      found.set('legacy-injected', {
        uuid: 'legacy-injected',
        name: 'Browser Wallet',
        rdns: 'window.ethereum',
        provider: injected,
      });
    }
  }

  return Array.from(found.values());
}

function pad32Hex(hexNoPrefix: string): string {
  return hexNoPrefix.replace(/^0x/i, '').toLowerCase().padStart(64, '0');
}

function uintToWord(value: bigint): string {
  if (value < 0n) throw new Error('Negative uint value');
  return value.toString(16).padStart(64, '0');
}

function randomBytes32Hex(): string {
  const buf = new Uint8Array(32);
  crypto.getRandomValues(buf);
  return '0x' + Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('');
}

function utf8ToHex(text: string): string {
  const bytes = new TextEncoder().encode(text);
  return '0x' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function encodeMapaeIssueCall(params: {
  salt?: string;
  agentSigner: string;
  horseGrade: 1 | 2 | 3;
  capUsdcMicros: bigint;
  merchantMerkleRoot?: string;
  expiresAtSec: bigint;
}): { data: string; salt: string } {
  const salt = params.salt && /^0x[0-9a-fA-F]{64}$/.test(params.salt) ? params.salt : randomBytes32Hex();
  const root =
    params.merchantMerkleRoot && /^0x[0-9a-fA-F]{64}$/.test(params.merchantMerkleRoot)
      ? pad32Hex(params.merchantMerkleRoot)
      : ZERO_BYTES32;
  const data =
    ISSUE_SELECTOR +
    pad32Hex(salt) +
    pad32Hex(params.agentSigner) +
    uintToWord(BigInt(params.horseGrade)) +
    uintToWord(params.capUsdcMicros) +
    root +
    uintToWord(params.expiresAtSec);
  return { data, salt };
}

export function encodeMapaeRevokeCall(mandateId: string): string {
  return REVOKE_SELECTOR + pad32Hex(mandateId);
}

async function ensureHashKeyChain(provider: Eip1193Provider, chainId: 177 | 133): Promise<void> {
  const targetHex = chainId === 177 ? HSK_MAINNET_CHAIN_HEX : HSK_TESTNET_CHAIN_HEX;
  const cfg = chainId === 177 ? CHAINS.hskMainnet : CHAINS.hskTestnet;
  try {
    await provider.request({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: targetHex }],
    });
  } catch (err: unknown) {
    const code = (err as { code?: number })?.code;
    if (code === 4902 || code === -32603) {
      await provider.request({
        method: 'wallet_addEthereumChain',
        params: [
          {
            chainId: targetHex,
            chainName: cfg.name,
            nativeCurrency: { name: 'HSK', symbol: 'HSK', decimals: 18 },
            rpcUrls: [cfg.rpcUrl],
            blockExplorerUrls: [cfg.explorerUrl],
          },
        ],
      });
    } else {
      throw err;
    }
  }
}

async function requestAccountOnce(provider: Eip1193Provider): Promise<string> {
  const accounts = (await provider.request({ method: 'eth_requestAccounts' })) as string[];
  const address = accounts?.[0];
  if (!address || !/^0x[0-9a-fA-F]{40}$/.test(address)) {
    throw new Error('WALLET_ACCOUNT_UNAVAILABLE');
  }
  return address;
}

/**
 * 1-Time Wallet Action: connect -> switch to HashKey Chain -> broadcast MapaeRegistry.issue() -> release wallet immediately.
 */
export async function anchorPassOnHashKeyOnce(params: {
  wallet: DiscoveredWallet;
  registryAddress: string;
  chainId: 177 | 133;
  agentSigner: string;
  capUsd: number;
  ttlHours: number;
  horseGrade?: 1 | 2 | 3;
}): Promise<{ ownerAddress: string; txHash: string; salt: string }> {
  const ownerAddress = await requestAccountOnce(params.wallet.provider);
  await ensureHashKeyChain(params.wallet.provider, params.chainId);

  const capUsdcMicros = BigInt(Math.max(10_000, Math.round(params.capUsd * 1_000_000)));
  const expiresAtSec = BigInt(Math.floor(Date.now() / 1000) + Math.max(1, Math.round(params.ttlHours)) * 3600);
  const { data, salt } = encodeMapaeIssueCall({
    agentSigner: params.agentSigner,
    horseGrade: params.horseGrade ?? 2,
    capUsdcMicros,
    expiresAtSec,
  });

  const txHash = (await params.wallet.provider.request({
    method: 'eth_sendTransaction',
    params: [
      {
        from: ownerAddress,
        to: params.registryAddress,
        data,
        value: '0x0',
      },
    ],
  })) as string;

  if (!txHash || !/^0x[0-9a-fA-F]{64}$/.test(txHash)) {
    throw new Error('WALLET_TX_NOT_RETURNED');
  }
  // Never persist provider/account globally: wallet is immediately released after 1-time anchoring
  return { ownerAddress, txHash, salt };
}

/**
 * 1-Time Wallet SIWE Sign-In: connect -> sign single-use EIP-4361 message -> release wallet immediately.
 */
export async function signWorkspaceSiweOnce(params: {
  wallet: DiscoveredWallet;
  nonce: string;
  domain: string;
  uri?: string;
  chainId?: number;
  messageTemplate?: string;
}): Promise<{ address: string; message: string; signature: string }> {
  const address = await requestAccountOnce(params.wallet.provider);
  const issuedAt = new Date().toISOString();
  const message = params.messageTemplate
    ? params.messageTemplate.replaceAll('{address}', address).replaceAll('{issuedAt}', issuedAt)
    : [
        `${params.domain} wants you to sign in with your Ethereum account:`,
        address,
        '',
        'Sign in to Mapae with a 1-time wallet signature. No transaction, no gas, no approval.',
        '',
        `URI: ${params.uri ?? `https://${params.domain}`}`,
        'Version: 1',
        `Chain ID: ${params.chainId ?? 177}`,
        `Nonce: ${params.nonce}`,
        `Issued At: ${issuedAt}`,
      ].join('\n');

  const signature = (await params.wallet.provider.request({
    method: 'personal_sign',
    params: [utf8ToHex(message), address],
  })) as string;

  if (!signature || !signature.startsWith('0x')) {
    throw new Error('SIWE_SIGNATURE_REJECTED');
  }
  return { address, message, signature };
}
