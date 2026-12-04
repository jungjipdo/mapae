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

// ---------------- Pure-TS Keccak-256 (Ethereum, pre-NIST padding 0x01) ----------------

const KECCAK_RC: bigint[] = [
  0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n,
  0x000000000000808bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n,
  0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
  0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
  0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an,
  0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n,
];
const KECCAK_ROT = [
  [0, 36, 3, 41, 18],
  [1, 44, 10, 45, 2],
  [62, 6, 43, 15, 61],
  [28, 55, 25, 21, 56],
  [27, 20, 39, 8, 14],
];
const MASK64 = (1n << 64n) - 1n;

function rotl64(x: bigint, n: number): bigint {
  if (n === 0) return x;
  const s = BigInt(n);
  return ((x << s) | (x >> (64n - s))) & MASK64;
}

function keccakF(state: bigint[]): void {
  for (let round = 0; round < 24; round++) {
    const c: bigint[] = [];
    for (let x = 0; x < 5; x++) c[x] = state[x] ^ state[x + 5] ^ state[x + 10] ^ state[x + 15] ^ state[x + 20];
    for (let x = 0; x < 5; x++) {
      const d = c[(x + 4) % 5] ^ rotl64(c[(x + 1) % 5], 1);
      for (let y = 0; y < 5; y++) state[x + 5 * y] ^= d;
    }
    const b: bigint[] = new Array(25).fill(0n);
    for (let x = 0; x < 5; x++) {
      for (let y = 0; y < 5; y++) {
        b[y + 5 * ((2 * x + 3 * y) % 5)] = rotl64(state[x + 5 * y], KECCAK_ROT[x][y]);
      }
    }
    for (let x = 0; x < 5; x++) {
      for (let y = 0; y < 5; y++) {
        state[x + 5 * y] = b[x + 5 * y] ^ (~b[((x + 1) % 5) + 5 * y] & MASK64 & b[((x + 2) % 5) + 5 * y]);
      }
    }
    state[0] ^= KECCAK_RC[round];
  }
}

export function keccak256Bytes(input: Uint8Array): Uint8Array {
  const rate = 136;
  const padded = new Uint8Array(Math.ceil((input.length + 1) / rate) * rate);
  padded.set(input);
  padded[input.length] ^= 0x01;
  padded[padded.length - 1] ^= 0x80;
  const state: bigint[] = new Array(25).fill(0n);
  for (let off = 0; off < padded.length; off += rate) {
    for (let i = 0; i < rate / 8; i++) {
      let lane = 0n;
      for (let k = 7; k >= 0; k--) lane = (lane << 8n) | BigInt(padded[off + i * 8 + k]);
      state[i] ^= lane;
    }
    keccakF(state);
  }
  const out = new Uint8Array(32);
  for (let i = 0; i < 4; i++) {
    let lane = state[i];
    for (let k = 0; k < 8; k++) {
      out[i * 8 + k] = Number(lane & 0xffn);
      lane >>= 8n;
    }
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/^0x/i, '');
  if (clean.length % 2 !== 0 || /[^0-9a-fA-F]/.test(clean)) throw new Error('INVALID_HEX');
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  return '0x' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function keccak256Hex(hexInput: string): string {
  return bytesToHex(keccak256Bytes(hexToBytes(hexInput)));
}

/**
 * Solidity-compatible merchant scope root for `MapaeRegistry.issue()`:
 * leaf = keccak256(abi.encodePacked(address)); parents hash the sorted pair (matches `_verifyMerkleProof`);
 * an odd node is promoted unchanged. Returns bytes32(0) only for an empty list (unrestricted scope).
 */
export function computeMerchantMerkleRoot(addresses: string[]): string {
  const unique = Array.from(
    new Set(
      addresses.map((a) => {
        if (!/^0x[0-9a-fA-F]{40}$/.test(a)) throw new Error('INVALID_MERCHANT_ADDRESS');
        return a.toLowerCase();
      }),
    ),
  );
  if (unique.length === 0) return `0x${ZERO_BYTES32}`;
  let level = unique.map((a) => keccak256Bytes(hexToBytes(a))).sort(compareBytes);
  while (level.length > 1) {
    const next: Uint8Array[] = [];
    for (let i = 0; i < level.length; i += 2) {
      const left = level[i];
      const right = level[i + 1];
      if (!right) {
        next.push(left);
        continue;
      }
      const [lo, hi] = compareBytes(left, right) <= 0 ? [left, right] : [right, left];
      const joined = new Uint8Array(64);
      joined.set(lo, 0);
      joined.set(hi, 32);
      next.push(keccak256Bytes(joined));
    }
    level = next;
  }
  return bytesToHex(level[0]);
}

function compareBytes(a: Uint8Array, b: Uint8Array): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return a.length - b.length;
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
  /** Merchant scope root (see `computeMerchantMerkleRoot`); omitted/zero only when no merchants are selected. */
  merchantMerkleRoot?: string;
}): Promise<{ ownerAddress: string; txHash: string; salt: string }> {
  if (params.merchantMerkleRoot !== undefined && !/^0x[0-9a-fA-F]{64}$/.test(params.merchantMerkleRoot)) {
    throw new Error('INVALID_MERCHANT_MERKLE_ROOT');
  }
  const ownerAddress = await requestAccountOnce(params.wallet.provider);
  await ensureHashKeyChain(params.wallet.provider, params.chainId);

  const capUsdcMicros = BigInt(Math.max(10_000, Math.round(params.capUsd * 1_000_000)));
  const expiresAtSec = BigInt(Math.floor(Date.now() / 1000) + Math.max(1, Math.round(params.ttlHours)) * 3600);
  const { data, salt } = encodeMapaeIssueCall({
    agentSigner: params.agentSigner,
    horseGrade: params.horseGrade ?? 2,
    capUsdcMicros,
    merchantMerkleRoot: params.merchantMerkleRoot,
    expiresAtSec,
  });

  // Pre-simulate via eth_call so a reverting issue() fails cleanly with 0 gas spent
  await params.wallet.provider.request({
    method: 'eth_call',
    params: [{ from: ownerAddress, to: params.registryAddress, data }, 'latest'],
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

  // Wait for on-chain receipt (up to 30s) so the server's RPC verifier sees the confirmed MapaeIssued log
  let confirmed = false;
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const receipt = (await params.wallet.provider
      .request({ method: 'eth_getTransactionReceipt', params: [txHash] })
      .catch(() => null)) as { status?: string } | null;
    if (receipt && typeof receipt === 'object') {
      if (receipt.status !== '0x1') {
        throw new Error('WALLET_TX_REVERTED');
      }
      confirmed = true;
      break;
    }
    await new Promise((resolve) => window.setTimeout(resolve, 1000));
  }
  if (!confirmed) {
    throw new Error(`WALLET_TX_PENDING:${txHash}`);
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

// ---------------- Multi-chain Live Balance Inspection & Real On-Chain ERC-20 Vault Deposit ----------------

export type SupportedDepositChainId = 11155111 | 84532 | 133 | 421614 | 177;
export type SupportedEip3009UsdcChainId = 11155111 | 84532 | 133 | 421614;

export interface DepositNetworkConfig {
  chainId: SupportedDepositChainId;
  chainHex: string;
  name: string;
  shortName: string;
  nativeSymbol: string;
  rpcUrl: string;
  explorerUrl: string;
  usdcAddress: string | null;
  usdcSymbol: string;
  usdcDecimals: number;
  gaslessEip3009: boolean;
  /** Legacy default receiver; real deposits ALWAYS pass the workspace's own `workspaceVaultAddress` */
  vaultReceiver: string;
}

export const SUPPORTED_DEPOSIT_NETWORKS: readonly DepositNetworkConfig[] = [
  {
    chainId: 11155111,
    chainHex: '0xaa36a7',
    name: 'Ethereum Sepolia',
    shortName: 'Sepolia',
    nativeSymbol: 'ETH',
    rpcUrl: 'https://ethereum-sepolia-rpc.publicnode.com',
    explorerUrl: 'https://sepolia.etherscan.io',
    // Official Circle Sepolia USDC (verified live on HSP QA EIP-3009)
    usdcAddress: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238',
    usdcSymbol: 'USDC',
    usdcDecimals: 6,
    gaslessEip3009: true,
    vaultReceiver: '0x5F2B9B6f3274396698cD533c20002158D9bB95e8',
  },
  {
    chainId: 84532,
    chainHex: '0x14a34',
    name: 'Base Sepolia',
    shortName: 'Base Sepolia',
    nativeSymbol: 'ETH',
    rpcUrl: 'https://sepolia.base.org',
    explorerUrl: 'https://sepolia.basescan.org',
    usdcAddress: '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
    usdcSymbol: 'USDC',
    usdcDecimals: 6,
    gaslessEip3009: true,
    vaultReceiver: '0x5F2B9B6f3274396698cD533c20002158D9bB95e8',
  },
  {
    chainId: 133,
    chainHex: HSK_TESTNET_CHAIN_HEX,
    name: 'HashKey Chain Testnet',
    shortName: 'HSK Testnet',
    nativeSymbol: 'HSK',
    rpcUrl: CHAINS.hskTestnet.rpcUrl,
    explorerUrl: CHAINS.hskTestnet.explorerUrl,
    usdcAddress: '0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6',
    usdcSymbol: 'USDC',
    usdcDecimals: 6,
    gaslessEip3009: true,
    vaultReceiver: '0x5F2B9B6f3274396698cD533c20002158D9bB95e8',
  },
  {
    chainId: 421614,
    chainHex: '0x66eee',
    name: 'Arbitrum Sepolia',
    shortName: 'Arb Sepolia',
    nativeSymbol: 'ETH',
    rpcUrl: 'https://sepolia-rollup.arbitrum.io/rpc',
    explorerUrl: 'https://sepolia.arbiscan.io',
    usdcAddress: '0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d',
    usdcSymbol: 'USDC',
    usdcDecimals: 6,
    gaslessEip3009: true,
    vaultReceiver: '0x5F2B9B6f3274396698cD533c20002158D9bB95e8',
  },
  {
    chainId: 177,
    chainHex: HSK_MAINNET_CHAIN_HEX,
    name: 'HashKey Chain Mainnet',
    shortName: 'HSK 177',
    nativeSymbol: 'HSK',
    rpcUrl: CHAINS.hskMainnet.rpcUrl,
    explorerUrl: CHAINS.hskMainnet.explorerUrl,
    usdcAddress: null,
    usdcSymbol: 'HSK',
    usdcDecimals: 18,
    gaslessEip3009: false,
    vaultReceiver: '0x3a8460060904Fe4009C8dFde18D6F1c95Ab1e3D3',
  },
] as const;

export function explorerTxUrlForChain(chainId: number | null | undefined, txHash: string): string {
  const net = SUPPORTED_DEPOSIT_NETWORKS.find((n) => n.chainId === chainId);
  const base = net?.explorerUrl ?? 'https://sepolia.etherscan.io';
  return `${base}/tx/${txHash}`;
}

export function explorerAddressUrlForChain(chainId: number | null | undefined, address: string): string {
  const net = SUPPORTED_DEPOSIT_NETWORKS.find((n) => n.chainId === chainId);
  const base = net?.explorerUrl ?? 'https://sepolia.etherscan.io';
  return `${base}/address/${address}`;
}

const ERC20_BALANCE_OF_SELECTOR = '0x70a08231'; // balanceOf(address)
const ERC20_TRANSFER_SELECTOR = '0xa9059cbb'; // transfer(address,uint256)

export interface OnchainWalletSnapshot {
  address: string;
  walletName: string;
  chainId: SupportedDepositChainId;
  networkName: string;
  nativeSymbol: string;
  nativeBalance: string;
  usdcSymbol: string;
  usdcBalance: number | null;
  usdcAddress: string | null;
  explorerUrl: string;
}

function formatUnitsDecimal(raw: bigint, decimals: number, maxFrac = 4): string {
  const base = 10n ** BigInt(decimals);
  const whole = raw / base;
  const frac = raw % base;
  const fracStr = frac.toString().padStart(decimals, '0').slice(0, maxFrac).replace(/0+$/, '');
  return fracStr ? `${whole}.${fracStr}` : whole.toString();
}

export async function ensureDepositNetwork(provider: Eip1193Provider, net: DepositNetworkConfig): Promise<void> {
  try {
    await provider.request({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: net.chainHex }],
    });
  } catch (err: unknown) {
    const code = (err as { code?: number })?.code;
    if (code === 4902 || code === -32603) {
      await provider.request({
        method: 'wallet_addEthereumChain',
        params: [
          {
            chainId: net.chainHex,
            chainName: net.name,
            nativeCurrency: { name: net.nativeSymbol, symbol: net.nativeSymbol, decimals: 18 },
            rpcUrls: [net.rpcUrl],
            blockExplorerUrls: [net.explorerUrl],
          },
        ],
      });
    } else {
      throw err;
    }
  }
}

/**
 * Connects to a real browser wallet (EIP-6963 / MetaMask), switches to the selected network,
 * and reads live on-chain native & ERC-20 USDC balances directly from RPC.
 */
export async function connectWalletAndReadBalances(
  wallet: DiscoveredWallet,
  chainId: SupportedDepositChainId,
): Promise<OnchainWalletSnapshot> {
  const net = SUPPORTED_DEPOSIT_NETWORKS.find((n) => n.chainId === chainId) ?? SUPPORTED_DEPOSIT_NETWORKS[0];
  const address = await requestAccountOnce(wallet.provider);
  await ensureDepositNetwork(wallet.provider, net);

  const nativeHex = (await wallet.provider.request({
    method: 'eth_getBalance',
    params: [address, 'latest'],
  })) as string;
  const nativeRaw = typeof nativeHex === 'string' && nativeHex.startsWith('0x') ? BigInt(nativeHex) : 0n;
  const nativeBalance = formatUnitsDecimal(nativeRaw, 18, 4);

  let usdcBalance: number | null = null;
  if (net.usdcAddress) {
    const data = ERC20_BALANCE_OF_SELECTOR + pad32Hex(address);
    const balHex = (await wallet.provider
      .request({
        method: 'eth_call',
        params: [{ to: net.usdcAddress, data }, 'latest'],
      })
      .catch(() => null)) as string | null;
    if (balHex && balHex.startsWith('0x') && balHex.length > 2) {
      const raw = BigInt(balHex);
      usdcBalance = Number(formatUnitsDecimal(raw, net.usdcDecimals, 2));
    } else {
      usdcBalance = 0;
    }
  }

  return {
    address,
    walletName: wallet.name,
    chainId: net.chainId,
    networkName: net.name,
    nativeSymbol: net.nativeSymbol,
    nativeBalance,
    usdcSymbol: net.usdcSymbol,
    usdcBalance,
    usdcAddress: net.usdcAddress,
    explorerUrl: net.explorerUrl,
  };
}

/**
 * Broadcasts a REAL on-chain ERC-20 USDC deposit transfer from the user's connected wallet
 * to this workspace's isolated Mapae Vault address on any supported EIP-3009 testnet, waits for receipt, and returns the live tx hash.
 */
export async function depositUsdcToVaultOnchain(params: {
  wallet: DiscoveredWallet;
  chainId: SupportedEip3009UsdcChainId;
  amountUsd: number;
  vaultReceiver: string;
}): Promise<{ ownerAddress: string; txHash: string; explorerTxUrl: string; chainId: SupportedEip3009UsdcChainId }> {
  const net = SUPPORTED_DEPOSIT_NETWORKS.find((n) => n.chainId === params.chainId);
  if (!net || !net.usdcAddress) {
    throw new Error('UNSUPPORTED_DEPOSIT_NETWORK');
  }
  if (!/^0x[0-9a-fA-F]{40}$/.test(params.vaultReceiver)) {
    throw new Error('INVALID_VAULT_RECEIVER');
  }
  const amountMicros = BigInt(Math.round(params.amountUsd * 1_000_000));
  if (amountMicros <= 0n) throw new Error('INVALID_AMOUNT');

  const ownerAddress = await requestAccountOnce(params.wallet.provider);
  await ensureDepositNetwork(params.wallet.provider, net);

  const data = ERC20_TRANSFER_SELECTOR + pad32Hex(params.vaultReceiver) + uintToWord(amountMicros);

  // Pre-simulate via eth_call so insufficient USDC fails immediately with 0 gas wasted
  await params.wallet.provider.request({
    method: 'eth_call',
    params: [{ from: ownerAddress, to: net.usdcAddress, data }, 'latest'],
  });

  const txHash = (await params.wallet.provider.request({
    method: 'eth_sendTransaction',
    params: [
      {
        from: ownerAddress,
        to: net.usdcAddress,
        data,
        value: '0x0',
      },
    ],
  })) as string;

  if (!txHash || !/^0x[0-9a-fA-F]{64}$/.test(txHash)) {
    throw new Error('WALLET_TX_NOT_RETURNED');
  }

  let confirmed = false;
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    const receipt = (await params.wallet.provider
      .request({ method: 'eth_getTransactionReceipt', params: [txHash] })
      .catch(() => null)) as { status?: string } | null;
    if (receipt && typeof receipt === 'object') {
      if (receipt.status !== '0x1') throw new Error('WALLET_TX_REVERTED');
      confirmed = true;
      break;
    }
    await new Promise((resolve) => window.setTimeout(resolve, 1200));
  }
  if (!confirmed) {
    throw new Error(`WALLET_TX_PENDING:${txHash}`);
  }

  return {
    ownerAddress,
    txHash,
    explorerTxUrl: `${net.explorerUrl}/tx/${txHash}`,
    chainId: params.chainId,
  };
}
