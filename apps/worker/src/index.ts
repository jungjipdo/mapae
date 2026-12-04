import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import { decodeEventLog, encodePacked, keccak256, parseAbiItem, type Address, type Hex } from 'viem';
import {
  CHAINS,
  KRW_PER_USDC,
  krwToUsdcMicros,
  type ApprovalRequestSummary,
  type DriftRequestSummary,
  type SettlementMode,
} from '@mapae/shared';
import {
  COORDINATOR_HEADER,
  CoordinatorError,
  createDurableCoordinatorClient,
  createMemoryCoordinator,
  DurableCoordinatorStorage,
  handleCoordinatorRpc,
  MapaeCoordinator,
  OAUTH_SCOPE,
  type ApprovalRequestRecord,
  type CoordinatorApi,
  type DriftRequestRecord,
} from './coordinator.js';
import { deterministicBytes32, randomHex, sha256Base64Url, timingSafeEqualStr } from './crypto.js';
import {
  assertAllowedCategory,
  assertDriftThresholdBps,
  assertTtlHours,
  createEmptyState,
  MapaeEngine,
  normalizeAllowedCategories,
  normalizeOptionalAddress,
  normalizeOptionalTxHash,
  resolveCapInput,
  toPublicMapaeView,
  type MapaeEngineState,
} from './engine.js';
import { handleGatewayRequest } from './gateway.js';
import { DirectEip3009RelayerAdapter } from './direct-eip3009.js';
import { HspAdapter } from './hsp-adapter.js';
import {
  INTERNAL_BOOTSTRAP_OWNER_HEADER,
  INTERNAL_MARK_SIWE_HEADER,
  INTERNAL_WS_HEADER,
  OWNER_COOKIE,
  OWNER_COOKIE_RE,
  parseBearer,
  parseCookie,
  resolveOrigin,
  securityHeadersFor,
  withOwnerWorkspaceCookies,
  withSecurityHeaders,
} from './http-util.js';
import {
  ensurePayableQuote,
  handleMcpRpc,
  MAPAE_MCP_TOOLS,
  type JsonRpcRequest,
  type McpContext,
} from './mcp-server.js';
import { DEMO_MERCHANTS, renderPayWithMapaeCheckoutHtml } from './merchants.js';
import {
  buildAuthorizationServerMetadata,
  buildProtectedResourceMetadata,
  buildRedirect,
  buildWwwAuthenticate,
  CONSENT_SECURITY_HEADERS,
  isAllowedRedirectUri,
  normalizeResource,
  OAUTH_CSRF_COOKIE,
  PKCE_CHALLENGE_RE,
  PKCE_VERIFIER_RE,
  PROTECTED_RESOURCE_METADATA_PATH,
  renderConsentPage,
  renderOAuthErrorPage,
  resourceAllowedFor,
  type AuthorizeParams,
} from './oauth.js';
import {
  buildAiPluginJson,
  buildOpenApiSpec,
  buildPluginManifest,
  buildSkillMarkdown,
} from './plugin-assets.js';
import {
  createEmptyWorkspaceStoreState,
  createSeededEngineAndWorkspace,
  WorkspaceStore,
  type LiveOnchainChainBalance,
  type WorkspaceOnchainInfo,
  type WorkspaceStoreState,
} from './workspace-store.js';

export interface WorkerEnv {
  MAPAE_NETWORK?: 'testnet' | 'mainnet';
  HSP_MODE?: 'sandbox' | 'live';
  HSP_MCP_URL?: string;
  HSP_APP_KEY?: string;
  HSP_APP_SECRET?: string;
  HSP_SIGNER_PRIVATE_KEY?: string;
  /** Optional dedicated root secret for disposable pass derivation (falls back to a keccak of the signer key) */
  MAPAE_PASS_VAULT_SECRET?: string;
  /** Optional gasless EIP-3009 direct relayer key (sponsors testnet gas when Cloudflare egress hits HSP QA 403 WAF) */
  MAPAE_RELAYER_PRIVATE_KEY?: string;
  MAPAE_REGISTRY_ADDRESS?: string;
  MAPAE_MIRROR_ADDRESS?: string;
  ENABLE_TEST_PRICE_MUTATION?: string;
  MAPAE_SIGNER?: DurableObjectNamespace;
  ASSETS?: Fetcher;
}

// Deterministic Anvil test signer key allowed strictly in SANDBOX mode (fail-closed in LIVE mode)
export const SANDBOX_FALLBACK_KEY =
  '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d' as Hex;

const ALLOWED_CORS_ORIGINS = new Set(['https://mapae.web-three.net']);
const REQUEST_ID_PARAM_RE = /^req_[a-f0-9]{32}$/;
const DRIFT_ID_PARAM_RE = /^drift_[a-f0-9]{32}$/;

function isAllowedCorsOrigin(origin: string | undefined, requestUrl: string): boolean {
  if (!origin) return false;
  try {
    const reqParsed = new URL(requestUrl);
    if (origin === reqParsed.origin) return true;
    if (ALLOWED_CORS_ORIGINS.has(origin)) return true;
    // Allow credentialed localhost CORS strictly during local development (never against production hosts)
    const isLocalHost = reqParsed.hostname === 'localhost' || reqParsed.hostname === '127.0.0.1';
    const parsed = new URL(origin);
    if (
      isLocalHost &&
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

const timingSafeStringEqual = timingSafeEqualStr;

function toApprovalSummary(
  r: ApprovalRequestRecord,
  onchain: WorkspaceOnchainInfo,
  hspMode: SettlementMode,
): ApprovalRequestSummary {
  return {
    requestId: r.requestId,
    status: r.status === 'approved' && !r.proxyToken ? 'pending' : r.status,
    assistantName: r.assistantName,
    task: r.task,
    capUsd: r.approvedCapUsd ?? r.capUsd,
    budgetKrw: r.approvedBudgetKrw ?? r.budgetKrw,
    category: r.category,
    allowedCategories: r.allowedCategories,
    ttlHours: r.ttlHours,
    driftThresholdBps: r.driftThresholdBps ?? 500,
    disposablePassAddress: r.disposablePassAddress,
    expiresAt: r.status === 'approved' ? (r.mandateExpiresAt ?? r.expiresAt) : r.expiresAt,
    createdAt: r.createdAt,
    decidedAt: r.decidedAt ?? null,
    hskIssueTxHash: r.hskIssueTxHash ?? null,
    ownerWalletAddress: r.ownerWalletAddress ?? null,
    registryAddress: onchain.registryAddress,
    chainId: onchain.chainId,
    requesterVerified: r.requesterVerified === true,
    hspMode,
    ...(r.hskIssueTxHash && typeof r.hskIssueTxVerified === 'boolean'
      ? { hskIssueTxVerified: r.hskIssueTxVerified }
      : {}),
  };
}

export interface IssueTxVerificationInput {
  chainId: number;
  txHash: string;
  registryAddress: string;
  /** Owner wallet that must have called `issue()` (event `owner`) */
  expectedOwner?: string | null;
  /** Disposable pass address that must be the on-chain `agentSigner` */
  expectedAgentSigner: string;
  /** On-chain `budgetCap` must be > 0 and <= this approved cap (6-decimal micro-USDC) */
  maxBudgetUsdcMicros: string;
  /** Exact merchant-scope Merkle root, when the owner restricted merchants */
  expectedScopeHash?: string | null;
}

/** Verifies an owner-submitted `MapaeRegistry.issue()` tx hash. Must never throw. */
export type IssueTxVerifier = (args: IssueTxVerificationInput) => Promise<boolean>;

/** Must match `contracts/src/MapaeRegistry.sol` exactly (topic0 depends on the full signature). */
export const MAPAE_ISSUED_EVENT = parseAbiItem(
  'event MapaeIssued(bytes32 indexed mandateId, address indexed owner, address indexed agentSigner, uint8 horseGrade, uint256 budgetCap, bytes32 scopeHash, uint64 expiresAt)',
);

const ZERO_BYTES32 = `0x${'0'.repeat(64)}`;

/**
 * Merchant scope root matching `MapaeRegistry._verifyMerkleProof`: leaf = keccak256(abi.encodePacked(address)),
 * parents = keccak256(sorted pair). Leaves are sorted for determinism; an odd node is promoted unchanged.
 */
export function computeMerchantScopeHash(payTo: string[]): Hex | null {
  if (payTo.length === 0) return null;
  let layer: Hex[] = [...new Set(payTo.map((a) => a.toLowerCase()))]
    .map((a) => keccak256(encodePacked(['address'], [a as Hex])))
    .sort();
  while (layer.length > 1) {
    const next: Hex[] = [];
    for (let i = 0; i < layer.length; i += 2) {
      const left = layer[i];
      const right = layer[i + 1];
      if (!right) {
        next.push(left);
        continue;
      }
      const [a, b] = left <= right ? [left, right] : [right, left];
      next.push(keccak256(encodePacked(['bytes32', 'bytes32'], [a, b])));
    }
    layer = next;
  }
  return layer[0];
}

interface RpcLog {
  address?: string;
  topics?: string[];
  data?: string;
}

/** Pure check of a fetched receipt against the expected `MapaeIssued` terms (exported for tests). */
export function receiptMatchesMapaeIssued(
  receipt: { status?: string; to?: string | null; logs?: RpcLog[] } | null | undefined,
  input: IssueTxVerificationInput,
  nowMs = Date.now(),
): boolean {
  if (!receipt || receipt.status !== '0x1') return false;
  const registry = input.registryAddress.toLowerCase();
  if (typeof receipt.to !== 'string' || receipt.to.toLowerCase() !== registry) return false;
  for (const log of receipt.logs ?? []) {
    if (typeof log.address !== 'string' || log.address.toLowerCase() !== registry) continue;
    if (!Array.isArray(log.topics) || log.topics.length === 0) continue;
    let decoded;
    try {
      decoded = decodeEventLog({
        abi: [MAPAE_ISSUED_EVENT],
        data: (log.data ?? '0x') as Hex,
        topics: log.topics as [Hex, ...Hex[]],
        strict: true,
      });
    } catch {
      continue; // not a MapaeIssued log (e.g. MapaeRevoked / Delegated)
    }
    if (decoded.eventName !== 'MapaeIssued') continue;
    const args = decoded.args;
    if (args.agentSigner.toLowerCase() !== input.expectedAgentSigner.toLowerCase()) continue;
    if (input.expectedOwner && args.owner.toLowerCase() !== input.expectedOwner.toLowerCase()) continue;
    if (!(args.budgetCap > 0n && args.budgetCap <= BigInt(input.maxBudgetUsdcMicros))) continue;
    if (args.scopeHash.toLowerCase() === ZERO_BYTES32) continue;
    if (input.expectedScopeHash && args.scopeHash.toLowerCase() !== input.expectedScopeHash.toLowerCase()) continue;
    if (!(Number(args.expiresAt) * 1000 > nowMs)) continue;
    return true;
  }
  return false;
}

const HSK_RPC_BY_CHAIN: Record<number, string> = {
  [CHAINS.hskMainnet.chainId]: CHAINS.hskMainnet.rpcUrl,
  [CHAINS.hskTestnet.chainId]: CHAINS.hskTestnet.rpcUrl,
};

export interface DepositTxVerificationInput {
  chainId: number;
  txHash: string;
  expectedSender?: string | null;
  /** Per-workspace vault receiver address (defaults to chain fallback receiver in legacy unit tests) */
  expectedReceiver?: string | null;
}

export interface DepositTxVerificationResult {
  verified: boolean;
  amountUsd: number;
  amountMicros: string;
  from: string;
}

/** Verifies an owner-submitted ERC-20 USDC deposit transfer tx on supported EIP-3009 testnets. Must never throw. */
export type DepositTxVerifier = (args: DepositTxVerificationInput) => Promise<DepositTxVerificationResult>;

export type OnchainBalanceReader = (vaultAddress: string) => Promise<LiveOnchainChainBalance[]>;

export type LiveHspAdapterFactory = (args: { chainId: number; signerPrivateKey: Hex }) => HspAdapter;

export const ERC20_TRANSFER_EVENT = parseAbiItem(
  'event Transfer(address indexed from, address indexed to, uint256 value)',
);

export interface OnchainUsdcChainConfig {
  chainId: number;
  name: string;
  shortName: string;
  hspNetwork: string;
  rpcUrl: string;
  fallbackRpcUrl?: string;
  explorerUrl: string;
  usdcAddress: string;
  /** Legacy fallback receiver kept for backwards-compatible unit tests */
  vaultReceiver: string;
  minOrderUsd: number;
}

export const DEPOSIT_CHAIN_CONFIG: Record<number, OnchainUsdcChainConfig> = {
  11155111: {
    chainId: 11155111,
    name: 'Ethereum Sepolia',
    shortName: 'Sepolia',
    hspNetwork: 'sepolia',
    rpcUrl: 'https://ethereum-sepolia-rpc.publicnode.com',
    fallbackRpcUrl: 'https://11155111.rpc.thirdweb.com',
    explorerUrl: 'https://sepolia.etherscan.io',
    usdcAddress: '0x1c7d4b196cb0c7b01d743fbc6116a902379c7238',
    vaultReceiver: '0x5f2b9b6f3274396698cd533c20002158d9bb95e8',
    minOrderUsd: 0.03,
  },
  84532: {
    chainId: 84532,
    name: 'Base Sepolia',
    shortName: 'Base Sepolia',
    hspNetwork: 'base-sepolia',
    rpcUrl: 'https://sepolia.base.org',
    fallbackRpcUrl: 'https://84532.rpc.thirdweb.com',
    explorerUrl: 'https://sepolia.basescan.org',
    usdcAddress: '0x036cbd53842c5426634e7929541ec2318f3dcf7e',
    vaultReceiver: '0x5f2b9b6f3274396698cd533c20002158d9bb95e8',
    minOrderUsd: 0.03,
  },
  133: {
    chainId: 133,
    name: 'HashKey Chain Testnet',
    shortName: 'HSK Testnet',
    hspNetwork: 'hashkey-testnet',
    rpcUrl: CHAINS.hskTestnet.rpcUrl,
    fallbackRpcUrl: 'https://133.rpc.thirdweb.com',
    explorerUrl: CHAINS.hskTestnet.explorerUrl,
    usdcAddress: '0x8fe3cb719ee4410e236cd6b72ab1fcdc06ef53c6',
    vaultReceiver: '0x5f2b9b6f3274396698cd533c20002158d9bb95e8',
    minOrderUsd: 0.03,
  },
  421614: {
    chainId: 421614,
    name: 'Arbitrum Sepolia',
    shortName: 'Arb Sepolia',
    hspNetwork: 'arbitrum-sepolia',
    rpcUrl: 'https://sepolia-rollup.arbitrum.io/rpc',
    fallbackRpcUrl: 'https://421614.rpc.thirdweb.com',
    explorerUrl: 'https://sepolia.arbiscan.io',
    usdcAddress: '0x75faf114eafb1bdbe2f0316df893fd58ce46aa4d',
    vaultReceiver: '0x5f2b9b6f3274396698cd533c20002158d9bb95e8',
    minOrderUsd: 0.03,
  },
};

export const LIVE_EIP3009_CHAIN_ORDER = [11155111, 84532, 133, 421614] as const;

/** Read real on-chain ERC-20 USDC balanceOf(vaultAddress) across a single chain via read-only eth_call (with RPC fallback). */
export async function readSingleChainUsdcBalance(
  chainId: number,
  vaultAddress: string,
): Promise<LiveOnchainChainBalance | null> {
  const cfg = DEPOSIT_CHAIN_CONFIG[chainId];
  if (!cfg) return null;
  const padded = vaultAddress.replace(/^0x/i, '').toLowerCase().padStart(64, '0');
  const data = `0x70a08231${padded}`;
  const urls = cfg.fallbackRpcUrl ? [cfg.rpcUrl, cfg.fallbackRpcUrl] : [cfg.rpcUrl];

  for (const rpcUrl of urls) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4_000);
    try {
      const res = await fetch(rpcUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'eth_call',
          params: [{ to: cfg.usdcAddress, data }, 'latest'],
        }),
        signal: controller.signal,
      });
      if (!res.ok) continue;
      const json = (await res.json()) as { result?: string; error?: unknown };
      if (json.error || typeof json.result !== 'string' || !json.result.startsWith('0x')) continue;
      const raw = json.result.length > 2 ? BigInt(json.result) : 0n;
      const balanceUsd = Number((Number(raw) / 1_000_000).toFixed(4));
      return {
        chainId: cfg.chainId,
        name: cfg.name,
        shortName: cfg.shortName,
        hspNetwork: cfg.hspNetwork,
        usdcAddress: cfg.usdcAddress,
        explorerUrl: cfg.explorerUrl,
        balanceMicros: raw.toString(),
        balanceUsd,
        gaslessEip3009: true,
        minOrderUsd: cfg.minOrderUsd,
        rpcOk: true,
      };
    } catch {
      continue;
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    chainId: cfg.chainId,
    name: cfg.name,
    shortName: cfg.shortName,
    hspNetwork: cfg.hspNetwork,
    usdcAddress: cfg.usdcAddress,
    explorerUrl: cfg.explorerUrl,
    balanceMicros: '0',
    balanceUsd: 0,
    gaslessEip3009: true,
    minOrderUsd: cfg.minOrderUsd,
    rpcOk: false,
  };
}

export const readAllOnchainUsdcBalances: OnchainBalanceReader = async (vaultAddress) => {
  const results = await Promise.all(
    LIVE_EIP3009_CHAIN_ORDER.map((cid) => readSingleChainUsdcBalance(cid, vaultAddress)),
  );
  return results.filter((r): r is LiveOnchainChainBalance => r !== null);
};

/** Pure check of a fetched ERC-20 receipt against Circle USDC contract + Mapae vault receiver (exported for tests). */
export function receiptMatchesUsdcDeposit(
  receipt: { status?: string; to?: string | null; logs?: RpcLog[] } | null | undefined,
  input: DepositTxVerificationInput,
): DepositTxVerificationResult {
  const fail: DepositTxVerificationResult = { verified: false, amountUsd: 0, amountMicros: '0', from: '' };
  const cfg = DEPOSIT_CHAIN_CONFIG[input.chainId];
  if (!cfg || !receipt || receipt.status !== '0x1') return fail;
  if (typeof receipt.to !== 'string' || receipt.to.toLowerCase() !== cfg.usdcAddress) return fail;
  const expectedTo = (input.expectedReceiver ?? cfg.vaultReceiver).toLowerCase();
  for (const log of receipt.logs ?? []) {
    if (typeof log.address !== 'string' || log.address.toLowerCase() !== cfg.usdcAddress) continue;
    if (!Array.isArray(log.topics) || log.topics.length === 0) continue;
    let decoded;
    try {
      decoded = decodeEventLog({
        abi: [ERC20_TRANSFER_EVENT],
        data: (log.data ?? '0x') as Hex,
        topics: log.topics as [Hex, ...Hex[]],
        strict: true,
      });
    } catch {
      continue;
    }
    if (decoded.eventName !== 'Transfer') continue;
    const { from, to, value } = decoded.args;
    if (to.toLowerCase() !== expectedTo) continue;
    if (input.expectedSender && from.toLowerCase() !== input.expectedSender.toLowerCase()) continue;
    if (value < 10_000n || value > 100_000_000_000_000n) continue; // $0.01 to $100M USDC (6 decimals)
    const amountUsd = Number((Number(value) / 1_000_000).toFixed(2));
    if (amountUsd < 0.01) continue;
    return {
      verified: true,
      amountUsd,
      amountMicros: value.toString(),
      from: from.toLowerCase(),
    };
  }
  return fail;
}

export const verifyUsdcDepositTxViaRpc: DepositTxVerifier = async (input) => {
  const fail: DepositTxVerificationResult = { verified: false, amountUsd: 0, amountMicros: '0', from: '' };
  const cfg = DEPOSIT_CHAIN_CONFIG[input.chainId];
  if (!cfg) return fail;
  // Also try fallbackRpcUrl when verifying on-chain USDC deposits on HSK Testnet / Sepolia
  const rpcUrls = cfg.fallbackRpcUrl ? [cfg.rpcUrl, cfg.fallbackRpcUrl] : [cfg.rpcUrl];
  for (let attempt = 0; attempt < RECEIPT_POLL_ATTEMPTS; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, RECEIPT_POLL_SPACING_MS));
    for (const rpcUrl of rpcUrls) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4_000);
      try {
        const res = await fetch(rpcUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_getTransactionReceipt', params: [input.txHash] }),
          signal: controller.signal,
        });
        if (!res.ok) continue;
        const json = (await res.json()) as { result?: { status?: string; to?: string | null; logs?: RpcLog[] } | null };
        if (json.result === null || json.result === undefined) continue;
        return receiptMatchesUsdcDeposit(json.result, input);
      } catch {
        continue;
      } finally {
        clearTimeout(timer);
      }
    }
  }
  return fail;
};

const RECEIPT_POLL_ATTEMPTS = 3;
const RECEIPT_POLL_SPACING_MS = 1_200;

/**
 * Read-only RPC verification of an owner `MapaeRegistry.issue()` tx: polls `eth_getTransactionReceipt`
 * (up to 3 attempts, 1.2s apart — HSK has ~1s blocks), then requires status 0x1, `to == registry`, and a
 * decoded `MapaeIssued` log from the registry binding agentSigner / owner / cap / scope / expiry.
 * 4s timeout per attempt; any error → false (never trusted as verified).
 */
export const verifyIssueTxViaRpc: IssueTxVerifier = async (input) => {
  const rpcUrl = HSK_RPC_BY_CHAIN[input.chainId];
  if (!rpcUrl) return false;
  for (let attempt = 0; attempt < RECEIPT_POLL_ATTEMPTS; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, RECEIPT_POLL_SPACING_MS));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4_000);
    try {
      const res = await fetch(rpcUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_getTransactionReceipt', params: [input.txHash] }),
        signal: controller.signal,
      });
      if (!res.ok) return false;
      const json = (await res.json()) as { result?: { status?: string; to?: string | null; logs?: RpcLog[] } | null };
      if (json.result === null || json.result === undefined) continue; // not mined yet → poll again
      return receiptMatchesMapaeIssued(json.result, input);
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }
  return false;
};

function toDriftSummary(d: DriftRequestRecord): DriftRequestSummary {
  const usd = (krw: number) => Number((krw / KRW_PER_USDC).toFixed(2));
  return {
    driftId: d.driftId,
    status: d.status,
    mandateId: d.mandateId,
    orderId: d.orderId,
    merchantName: d.merchantName,
    quotedKrw: d.quotedKrw,
    liveKrw: d.liveKrw,
    quotedUsd: usd(d.quotedKrw),
    liveUsd: usd(d.liveKrw),
    driftBps: d.driftBps,
    createdAt: d.createdAt,
    expiresAt: d.expiresAt,
    decidedAt: d.decidedAt ?? null,
    driftApprovalId: d.driftApprovalId ?? null,
    receiptDecision: d.receiptDecision ?? null,
  };
}

/** Map console UI labels to engine categories. Unknown labels are rejected (strict allowlist). */
function mapUiCategoriesToEngine(categories: string[]): string[] | undefined {
  const mapped = new Set<string>();
  for (const raw of categories) {
    const lower = raw.toLowerCase();
    if (lower === 'data api' || lower === 'review_api') mapped.add('review_api');
    else if (lower === 'cloud') mapped.add('cloud');
    else if (lower === 'commerce' || lower === 'shopping' || lower === 'subscriptions') mapped.add('shopping');
    else throw new Error('INVALID_CATEGORY');
  }
  return mapped.size > 0 ? [...mapped] : undefined;
}

const MAX_ALLOWED_MERCHANTS = 20;

/** Validate an allowedMerchants list against known merchants (accepts merchant ids or display names). */
function normalizeAllowedMerchants(raw: unknown): string[] | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!Array.isArray(raw) || raw.length > MAX_ALLOWED_MERCHANTS) throw new Error('INVALID_ALLOWED_MERCHANTS');
  const out: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'string') throw new Error('INVALID_ALLOWED_MERCHANTS');
    const byId = Object.prototype.hasOwnProperty.call(DEMO_MERCHANTS, entry) ? DEMO_MERCHANTS[entry] : undefined;
    const byName = Object.values(DEMO_MERCHANTS).find((m) => m.name === entry);
    const name = byId?.name ?? byName?.name;
    if (!name) throw new Error('UNKNOWN_MERCHANT');
    if (!out.includes(name)) out.push(name);
  }
  return out;
}

export interface CreateAppOptions {
  workspaceStore?: WorkspaceStore;
  workspaceId?: string;
  registryAddress?: string | null;
  mirrorAddress?: string | null;
  /** Enforce HttpOnly mapae_owner cookie separation from agent workspace selector (?ws / X-Mapae-Workspace) */
  enforceOwnerCookie?: boolean;
  /** Enable SANDBOX merchant price-drift mutation hook (disabled by default in public Worker DO) */
  allowPriceMutationHook?: boolean;
  /**
   * Global Coordinator client. Production DOs pass the `global:coordinator:v2` RPC client; when omitted
   * (Vitest single-app mode) an in-memory MapaeCoordinator with the exact same logic is used.
   */
  coordinator?: CoordinatorApi;
  /** Owner-submitted issue tx verifier (defaults to a read-only HSK RPC check). Injectable for tests. */
  issueTxVerifier?: IssueTxVerifier;
  /** Owner-submitted ERC-20 USDC deposit tx verifier (defaults to Sepolia / Base Sepolia / HSK Testnet / Arb Sepolia RPC check). Injectable for tests. */
  depositTxVerifier?: DepositTxVerifier;
  /** Live RPC reader for per-workspace vault USDC balances across supported EIP-3009 chains. Injectable for tests. */
  onchainBalanceReader?: OnchainBalanceReader;
  /** Live HSP Gateway MCP URL used for real on-chain EIP-3009 settlements & gasless withdrawals */
  hspMcpUrl?: string;
  hspAppKey?: string;
  hspAppSecret?: string;
  /** Gas-sponsoring relayer key for direct on-chain EIP-3009 transferWithAuthorization fallback */
  relayerPrivateKey?: Hex;
  /** Factory for per-request LIVE HspAdapter (injectable for deterministic unit tests) */
  liveHspFactory?: LiveHspAdapterFactory;
}

export function createAppWithEngine(
  engine: MapaeEngine,
  network: 'testnet' | 'mainnet' = 'testnet',
  options?: CreateAppOptions,
): Hono {
  const app = new Hono();
  const store = options?.workspaceStore ?? new WorkspaceStore();
  const workspaceId = options?.workspaceId ?? 'default';
  const enforceOwnerCookie = options?.enforceOwnerCookie ?? false;
  const allowPriceMutationHook = options?.allowPriceMutationHook ?? true;
  const coordinator: CoordinatorApi = options?.coordinator ?? createMemoryCoordinator();
  const issueTxVerifier: IssueTxVerifier = options?.issueTxVerifier ?? verifyIssueTxViaRpc;
  const depositTxVerifier: DepositTxVerifier = options?.depositTxVerifier ?? verifyUsdcDepositTxViaRpc;
  const onchainBalanceReader: OnchainBalanceReader = options?.onchainBalanceReader ?? readAllOnchainUsdcBalances;
  const liveHspMcpUrl = options?.hspMcpUrl ?? 'https://mcp-qa.hashkeymerchant.com/';
  const relayerPrivateKey = options?.relayerPrivateKey;
  const liveHspFactory: LiveHspAdapterFactory =
    options?.liveHspFactory ??
    (({ chainId, signerPrivateKey }) =>
      new HspAdapter({
        mode: 'LIVE',
        mcpUrl: liveHspMcpUrl,
        appKey: options?.hspAppKey,
        appSecret: options?.hspAppSecret,
        signerPrivateKey,
        chainId,
        maxQueryPolls: 8,
        queryPollIntervalMs: 1800,
      }));
  const chain = network === 'mainnet' ? CHAINS.hskMainnet : CHAINS.hskTestnet;
  const onchain: WorkspaceOnchainInfo = {
    network,
    chainId: chain.chainId,
    chainName: chain.name,
    explorerUrl: chain.explorerUrl,
    ccipRouter: chain.ccipRouter,
    registryAddress: options?.registryAddress ?? null,
    mirrorAddress: options?.mirrorAddress ?? null,
  };

  const buildWorkspace = (reqUrl: string) =>
    store.buildSnapshot(engine, resolveOrigin(reqUrl), onchain, workspaceId);

  const hasOwnerCredential = (c: { req: { header: (name: string) => string | undefined } }): boolean => {
    if (!enforceOwnerCookie) return true;
    const ownerSessionHeader = c.req.header('X-Mapae-Owner-Session');
    if (timingSafeStringEqual(ownerSessionHeader, engine.getOwnerSessionToken())) {
      return true;
    }
    const expectedSecret = store.getOwnerCookieSecret();
    if (!expectedSecret) return false;
    const cookieSecret = parseCookie(c.req.header('Cookie'), OWNER_COOKIE, OWNER_COOKIE_RE);
    if (timingSafeStringEqual(cookieSecret, expectedSecret)) return true;
    const keyHeader = c.req.header('X-Mapae-Owner-Key');
    if (timingSafeStringEqual(keyHeader, expectedSecret)) return true;
    const bootstrapHeader = c.req.header(INTERNAL_BOOTSTRAP_OWNER_HEADER);
    if (timingSafeStringEqual(bootstrapHeader, expectedSecret)) return true;
    return false;
  };

  const requireOwnerCredential = (c: { req: { header: (name: string) => string | undefined } }): void => {
    if (!hasOwnerCredential(c)) {
      throw new Error('OWNER_CREDENTIAL_REQUIRED');
    }
  };

  /** Reject cross-origin or non-JSON form POSTs on cookie-authenticated CIBA decision endpoints (CSRF guard). */
  const assertSameOriginJson = (c: { req: { url: string; header: (name: string) => string | undefined } }): Response | null => {
    const origin = c.req.header('Origin');
    if (origin) {
      let normalized = '';
      try {
        normalized = new URL(origin).origin;
      } catch {
        return Response.json({ error: 'ORIGIN_MISMATCH' }, { status: 403 });
      }
      if (normalized !== resolveOrigin(c.req.url)) {
        return Response.json({ error: 'ORIGIN_MISMATCH' }, { status: 403 });
      }
    }
    const contentType = c.req.header('Content-Type');
    if (contentType && !contentType.toLowerCase().includes('application/json')) {
      return Response.json({ error: 'UNSUPPORTED_CONTENT_TYPE' }, { status: 415 });
    }
    return null;
  };

  const mcpContext = (reqUrl: string, requesterVerified = false): McpContext => ({
    coordinator,
    origin: resolveOrigin(reqUrl),
    workspaceId,
    requesterVerified,
  });

  /** Register sha256(proxyToken) -> this workspace so /mcp can route the token from ANY entry workspace. */
  const indexProxyToken = async (record: { proxyToken: string | null; mandateId: string; disposablePassAddress?: string | null }) => {
    if (!record.proxyToken) return;
    await coordinator.indexProxyToken({
      proxyToken: record.proxyToken,
      entry: {
        workspaceId,
        mandateId: record.mandateId,
        disposablePassAddress: record.disposablePassAddress ?? null,
      },
    });
  };

  const ensureOwnerCookieSecret = (): string => {
    const existing = store.getOwnerCookieSecret();
    if (existing) return existing;
    const secret = `ownc_${randomHex(16)}`;
    store.setOwnerCookieSecret(secret);
    return secret;
  };

  // Baseline security headers on EVERY response (route-specific stricter values are preserved)
  app.use('*', async (c, next) => {
    await next();
    const baseline = securityHeadersFor(c.req.url);
    try {
      for (const [k, v] of Object.entries(baseline)) {
        if (!c.res.headers.has(k)) c.res.headers.set(k, v);
      }
    } catch {
      // Immutable upstream headers: rebuild the response
      c.res = withSecurityHeaders(c.res, c.req.url);
    }
  });

  app.use(
    '*',
    cors({
      origin: (origin, c) => (isAllowedCorsOrigin(origin, c.req.url) ? origin : null),
      credentials: true,
      allowHeaders: [
        'Content-Type',
        'Accept',
        'X-Mapae-Owner-Session',
        'X-Mapae-Owner-Key',
        'X-Mapae-Token',
        'X-Mapae-Workspace',
        'X-Mapae-Order-Id',
        'Authorization',
        'Mcp-Session-Id',
        'Mcp-Protocol-Version',
      ],
      exposeHeaders: ['WWW-Authenticate', 'Mcp-Session-Id'],
      allowMethods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
    }),
  );

  // Never cache dynamic payment, session, or MCP responses
  app.use('/api/*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
  });
  app.use('/mcp', async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
  });
  app.use('/mcp/*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
  });
  app.use('/oauth/*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
  });
  app.use('/merchants/*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
  });

  app.get('/api/v1/health', (c) => {
    const origin = resolveOrigin(c.req.url);
    return c.json({
      ok: true,
      service: 'mapae-worker',
      network,
      chainId: chain.chainId,
      explorerUrl: chain.explorerUrl,
      ccipRouter: chain.ccipRouter,
      ccipChainSelector: chain.ccipChainSelector,
      registryAddress: onchain.registryAddress,
      mirrorAddress: onchain.mirrorAddress,
      hspMode: engine.mode,
      workspaceId,
      mcpUrl: `${origin}/mcp`,
      mcpOAuthUrl: `${origin}/mcp/oauth`,
      pluginManifestUrl: `${origin}/plugin/manifest.json`,
    });
  });

  app.get('/api/v1/mcp-info', (c) => {
    const origin = resolveOrigin(c.req.url);
    return c.json({
      name: 'mapae-mcp',
      version: '0.3.0',
      protocolVersion: '2025-03-26',
      transport: 'streamable-http',
      endpoint: `${origin}/mcp`,
      skillUrl: `${origin}/plugin/SKILL.md`,
      openApiUrl: `${origin}/plugin/openapi.json`,
      tools: MAPAE_MCP_TOOLS.map((t) => ({ name: t.name, description: t.description })),
    });
  });

  // Read-only owner probe: NEVER mints a workspace and NEVER sets cookies (the gateway does not bootstrap GETs)
  app.get('/api/v1/owner/check', (c) => {
    const authenticated = workspaceId !== 'default' && hasOwnerCredential(c);
    return c.json({
      authenticated,
      workspaceId: authenticated ? workspaceId : null,
      mode: engine.mode,
      // Lets /approve/:requestId know whether this workspace pre-existed a public request (or is wallet-bound)
      createdAt: authenticated ? store.getCreatedAt() : null,
      walletSiweBound: authenticated ? store.isWalletSiweBound() : false,
    });
  });

  // Owner PWA session bootstrap — requires owner HttpOnly cookie (never grantable via agent ?ws= selector alone!)
  app.post('/api/v1/owner/session', (c) => {
    // LIVE: anonymous cookie-less bootstrap of a fresh owner workspace is forbidden (wallet SIWE required).
    // The gateway only attaches cookies on <400, so no owner cookie is ever minted here.
    if (engine.mode === 'LIVE' && c.req.header(INTERNAL_BOOTSTRAP_OWNER_HEADER)) {
      return c.json({ error: 'LIVE_SIWE_REQUIRED' }, 401);
    }
    requireOwnerCredential(c);
    return c.json({
      workspaceId,
      ownerSessionToken: engine.getOwnerSessionToken(),
    });
  });

  // Authoritative console workspace projection (owner-authenticated; proxyToken NEVER exposed)
  app.get('/api/v1/workspace', (c) => {
    requireOwnerCredential(c);
    // Gateway-internal signal after a verified wallet SIWE signature (stripped from all client requests)
    const siweMark = c.req.header(INTERNAL_MARK_SIWE_HEADER);
    if (siweMark) {
      store.markWalletSiweBound(siweMark === '1' ? undefined : siweMark);
    }
    return c.json({
      mode: engine.mode,
      network,
      workspaceId,
      revision: engine.revision + store.revision,
      onchain,
      workspace: buildWorkspace(c.req.url),
    });
  });

  // Owner state endpoint — proxyToken is ALWAYS masked (never leaked to unauthorized callers)
  app.get('/api/v1/state', (c) => {
    requireOwnerCredential(c);
    const snap = engine.snapshot();
    return c.json({
      mode: engine.mode,
      network,
      workspaceId,
      revision: engine.revision + store.revision,
      mapaes: engine.listPublicMapaes(),
      receipts: snap.receipts,
      events: snap.events,
      merchants: Object.values(DEMO_MERCHANTS),
    });
  });

  app.post('/api/v1/mapae', async (c) => {
    const body = await c.req.json();
    const isOwner = hasOwnerCredential(c);
    // Validate wallet binding BEFORE mutating engine state so failed creation never leaves an orphan mandate
    const walletId = store.assertWalletExists(body.walletId ? String(body.walletId) : undefined);
    const cap = resolveCapInput({ capUsd: body.capUsd, budgetKrw: body.budgetKrw }) ?? { budgetKrw: 150_000 };
    const assistantName = String(body.assistantName ?? 'MCP Client').slice(0, 80);
    const uiCategories = Array.isArray(body.categories)
      ? body.categories.map(String)
      : undefined;
    const allowedCategories =
      body.allowedCategories !== undefined
        ? normalizeAllowedCategories(body.allowedCategories)
        : uiCategories
          ? mapUiCategoriesToEngine(uiCategories)
          : undefined;
    const category = assertAllowedCategory(
      body.category !== undefined ? body.category : allowedCategories?.[0] ?? 'shopping',
    );
    const allowedMerchants = normalizeAllowedMerchants(body.allowedMerchants);

    let driftThresholdBps = 500;
    if (body.driftThresholdBps !== undefined) {
      const rawDriftBps = Number(body.driftThresholdBps);
      if (!Number.isFinite(rawDriftBps) || rawDriftBps < 50 || rawDriftBps > 5000) {
        return c.json({ error: 'INVALID_DRIFT_THRESHOLD' }, 400);
      }
      driftThresholdBps = Math.round(rawDriftBps);
    }

    const record = engine.requestMapae({
      assistantName,
      task: String(body.task ?? 'Mission payment').slice(0, 200),
      budgetKrw: cap.budgetKrw,
      ...(cap.budgetUsdcMicros ? { budgetUsdcMicros: cap.budgetUsdcMicros } : {}),
      category,
      allowedCategories,
      ttlHours: body.ttlHours !== undefined ? assertTtlHours(body.ttlHours) : 24,
      driftThresholdBps,
    });

    store.recordMandateMeta(record.mandateId, {
      assistantId: body.assistantId ? String(body.assistantId) : undefined,
      assistantName,
      walletId,
      allowedMerchants,
      categories: uiCategories,
    });
    // Exit sample preview AFTER recording real mandate metadata so referenced wallets stay intact and the new pass is immediately visible
    if (isOwner && store.snapshot().seeded) {
      store.applySampleMode(engine, false, network);
    }
    // Manual pass creation by the owner from the Console is NOT an external AI MCP connection
    if (!isOwner) {
      store.recordConnectionCall(assistantName);
    }

    return c.json(
      isOwner
        ? { mapae: record, workspace: buildWorkspace(c.req.url) }
        : { mapae: record },
      201,
    );
  });

  // Owner credential rotation ("Sign out all other devices"): rotates mapae_owner cookie & session token, keeping ONLY the current device signed in
  app.post('/api/v1/owner/rotate', async (c) => {
    if (workspaceId === 'default') return c.json({ error: 'OWNER_CREDENTIAL_REQUIRED' }, 401);
    requireOwnerCredential(c);
    engine.verifyOwnerSession(c.req.header('X-Mapae-Owner-Session'));
    const nextCookieSecret = `ownc_${randomHex(16)}`;
    const boundAddr = store.getOwnerWalletAddress();
    // Sync coordinator SIWE wallet binding FIRST so SIWE recovery never drifts if coordinator fails
    if (boundAddr) {
      await coordinator.updateWalletSecret({
        address: boundAddr,
        workspaceId,
        ownerCookieSecret: nextCookieSecret,
      });
    }
    store.setOwnerCookieSecret(nextCookieSecret);
    const nextSessionToken = engine.rotateOwnerSessionToken();
    const body = Response.json({
      ok: true,
      workspaceId,
      ownerSessionToken: nextSessionToken,
      workspace: buildWorkspace(c.req.url),
    });
    return withOwnerWorkspaceCookies(body, c.req.raw, workspaceId, nextCookieSecret);
  });

  app.post('/api/v1/mapae/:id/approve', async (c) => {
    const id = c.req.param('id');
    const ownerSession = c.req.header('X-Mapae-Owner-Session');
    engine.verifyOwnerSession(ownerSession);
    const body = await c.req.json().catch(() => ({}));
    const override = resolveCapInput({ capUsd: body.capUsd, budgetKrw: body.budgetKrw });
    const driftOverride = body.driftThresholdBps !== undefined ? assertDriftThresholdBps(body.driftThresholdBps) : undefined;
    const hskIssueTxHash = normalizeOptionalTxHash(body.hskIssueTxHash);
    const ownerWalletAddress = normalizeOptionalAddress(body.ownerWalletAddress);
    const existing = engine.snapshot().mapaes[id];
    if (!existing) return c.json({ error: 'MAPAE_NOT_FOUND' }, 404);

    // Compute exact expected merchant scope Merkle root matching ApprovePassPage & PendingRow
    const meta = store.snapshot().mandateMeta[id];
    const scopePayTos =
      meta?.allowedMerchants && meta.allowedMerchants.length > 0
        ? meta.allowedMerchants
            .map((name) => Object.values(DEMO_MERCHANTS).find((m) => m.name === name)?.payTo)
            .filter((a): a is NonNullable<typeof a> => Boolean(a))
        : Object.values(DEMO_MERCHANTS)
            .filter((m) => existing.allowedCategories.includes(m.category))
            .map((m) => m.payTo);
    const expectedScopeHash = computeMerchantScopeHash(scopePayTos);

    let hskIssueTxVerified: boolean | undefined;
    if (hskIssueTxHash && onchain.registryAddress) {
      try {
        hskIssueTxVerified = await issueTxVerifier({
          chainId: onchain.chainId,
          txHash: hskIssueTxHash,
          registryAddress: onchain.registryAddress,
          expectedOwner: ownerWalletAddress,
          expectedAgentSigner: existing.disposablePassAddress ?? '',
          maxBudgetUsdcMicros: override?.budgetUsdcMicros ?? existing.budgetUsdcMicros,
          expectedScopeHash,
        });
      } catch {
        hskIssueTxVerified = false;
      }
    } else if (hskIssueTxHash) {
      hskIssueTxVerified = false;
    }

    const anchorReqId = existing.requestId ?? `req_${existing.mandateId.slice(2, 34).toLowerCase()}`;
    let anchorClaimed = false;
    if (hskIssueTxHash && (hskIssueTxVerified === true || engine.mode === 'LIVE')) {
      const anchor = await coordinator.claimAnchorTx({ txHash: hskIssueTxHash, requestId: anchorReqId });
      if (!anchor.ok) return c.json({ error: 'ANCHOR_TX_ALREADY_USED' }, 409);
      anchorClaimed = true;
    }
    const releaseAnchor = async () => {
      if (anchorClaimed && hskIssueTxHash) {
        await coordinator.releaseAnchorTx({ txHash: hskIssueTxHash, requestId: anchorReqId }).catch(() => undefined);
      }
    };

    // If this pending pass originated from an external CIBA / MCP mapae_request, claim & finalize it so the polling AI assistant receives its proxyToken!
    let cibaClaimed = false;
    if (existing.requestId) {
      try {
        await coordinator.claimApproval({ requestId: existing.requestId, approvedWorkspaceId: workspaceId });
        cibaClaimed = true;
      } catch (err) {
        await releaseAnchor();
        throw err;
      }
    }

    let record;
    try {
      record = engine.approveMapae(
        ownerSession,
        id,
        override?.budgetKrw,
        override?.budgetUsdcMicros,
        undefined,
        undefined,
        driftOverride,
      );
      if (hskIssueTxHash || ownerWalletAddress) {
        engine.attachPassMetadata(id, {
          hskIssueTxHash,
          hskIssueTxVerified,
          ownerWalletAddress,
        });
      }
      await indexProxyToken(record);
    } catch (err) {
      if (cibaClaimed && existing.requestId) {
        await coordinator.releaseApproval({ requestId: existing.requestId }).catch(() => undefined);
      }
      await releaseAnchor();
      throw err;
    }

    if (cibaClaimed && existing.requestId) {
      try {
        const updatedRecord = engine.snapshot().mapaes[id] ?? record;
        await coordinator.finalizeApproval({
          requestId: existing.requestId,
          approvedWorkspaceId: workspaceId,
          mandateId: updatedRecord.mandateId,
          proxyToken: updatedRecord.proxyToken!,
          hskIssueTxHash: updatedRecord.hskIssueTxHash ?? null,
          ...(typeof updatedRecord.hskIssueTxVerified === 'boolean'
            ? { hskIssueTxVerified: updatedRecord.hskIssueTxVerified }
            : {}),
          ownerWalletAddress: updatedRecord.ownerWalletAddress ?? null,
          approvedBudgetKrw: updatedRecord.budgetKrw,
          approvedCapUsd: Number((Number(updatedRecord.budgetUsdcMicros) / 1_000_000).toFixed(2)),
          mandateExpiresAt: updatedRecord.expiresAt,
        });
      } catch (err) {
        engine.revokeAndPropagate(ownerSession, id);
        await coordinator.releaseApproval({ requestId: existing.requestId }).catch(() => undefined);
        await releaseAnchor();
        throw err;
      }
    }

    const updated = engine.snapshot().mapaes[id] ?? record;
    // External CIBA passes deliver mpt_ exclusively to the polling AI assistant (never echo raw proxyToken back to the browser)
    return c.json({
      mapae: existing.requestId ? toPublicMapaeView(updated) : updated,
      cibaDelivered: Boolean(existing.requestId),
      workspace: buildWorkspace(c.req.url),
    });
  });

  // In-app AI Assistant Purchase Simulator: owner triggers the bound AI assistant to quote & pay using its server-side scoped proxyToken (human NEVER pastes raw tokens!)
  app.post('/api/v1/mapae/:id/assistant-pay', async (c) => {
    if (engine.mode === 'LIVE') {
      return c.json({ error: 'ASSISTANT_SIM_FORBIDDEN_IN_LIVE_MODE' }, 403);
    }
    const id = c.req.param('id');
    const ownerSession = c.req.header('X-Mapae-Owner-Session');
    engine.verifyOwnerSession(ownerSession);
    const body = (await c.req.json().catch(() => ({}))) as { merchantId?: unknown; sku?: unknown };
    const merchantId = String(body.merchantId ?? 'homecraft');
    const sku = body.sku !== undefined ? String(body.sku) : undefined;
    const mandate = engine.snapshot().mapaes[id];
    if (!mandate || mandate.status !== 'active' || !mandate.proxyToken) {
      return c.json({ error: 'MANDATE_NOT_ACTIVE' }, 400);
    }
    const quote = await engine.createQuote({ merchantId, sku });
    await coordinator.indexQuote({ workspaceId, quote });
    const receipt = await engine.payWithProxyToken({
      orderId: quote.orderId,
      proxyToken: mandate.proxyToken,
    });
    return c.json({
      quote,
      receipt,
      workspace: buildWorkspace(c.req.url),
    });
  });

  // Real LIVE On-Chain Gasless EIP-3009 Settlement from this workspace's isolated Vault EOA via HashKey HSP Gateway
  app.post('/api/v1/mapae/:id/onchain-pay', async (c) => {
    const id = c.req.param('id');
    const ownerSession = c.req.header('X-Mapae-Owner-Session');
    engine.verifyOwnerSession(ownerSession);
    const body = (await c.req.json().catch(() => ({}))) as {
      merchantId?: unknown;
      sku?: unknown;
      chainId?: unknown;
    };
    const merchantId = String(body.merchantId ?? 'reviewpulse');
    const sku = body.sku !== undefined ? String(body.sku) : undefined;
    const chainId = Number(body.chainId ?? 11155111);
    const chainCfg = DEPOSIT_CHAIN_CONFIG[chainId];
    if (!Number.isSafeInteger(chainId) || !chainCfg) {
      return c.json({ error: 'UNSUPPORTED_ONCHAIN_CHAIN' }, 400);
    }

    const mandate = engine.snapshot().mapaes[id];
    if (!mandate || mandate.status !== 'active' || !mandate.proxyToken) {
      return c.json({ error: 'MANDATE_NOT_ACTIVE' }, 400);
    }
    const merchant = Object.prototype.hasOwnProperty.call(DEMO_MERCHANTS, merchantId)
      ? DEMO_MERCHANTS[merchantId]
      : undefined;
    if (!merchant) {
      return c.json({ error: 'UNKNOWN_MERCHANT' }, 400);
    }
    const item = sku ? merchant.items.find((i) => i.sku === sku) : merchant.items[0];
    if (!item) {
      return c.json({ error: 'UNKNOWN_SKU' }, 400);
    }

    // Enforce merchant allowlist & category scope BEFORE hitting live RPC or HSP Gateway
    const merchantErr = store.checkAllowedMerchant(id, merchant.name);
    if (merchantErr) {
      return c.json({ error: 'MERCHANT_NOT_IN_SCOPE', detail: merchantErr }, 403);
    }
    if (!mandate.allowedCategories.includes(merchant.category)) {
      return c.json({ error: 'CATEGORY_NOT_IN_SCOPE', category: merchant.category }, 403);
    }

    // Surge test SKU: check drift guard before dispatching live funds on-chain
    if (item.liveSurgeAmountKrw && item.liveSurgeAmountKrw > item.amountKrw) {
      const surgeDriftBps = Math.round(((item.liveSurgeAmountKrw - item.amountKrw) / item.amountKrw) * 10_000);
      if (surgeDriftBps > mandate.driftThresholdBps) {
        const quote = await engine.createQuote({ merchantId, sku: item.sku });
        await coordinator.indexQuote({ workspaceId, quote });
        const receipt = await engine.payWithProxyToken({
          orderId: quote.orderId,
          proxyToken: mandate.proxyToken,
          skipWalletPoolHook: true,
        });
        return c.json({
          ok: false,
          heldForDrift: true,
          chainId,
          quote,
          receipt,
          workspace: buildWorkspace(c.req.url),
        });
      }
    }

    // Normalize micro-SKU USD amount cleanly to 2 decimals (min $0.03 verified on HSP QA)
    const quotedUsdRaw = Number(krwToUsdcMicros(item.amountKrw)) / 1_000_000;
    const orderUsdCents = Math.max(3, Math.round(quotedUsdRaw * 100));
    const orderUsd = orderUsdCents / 100;
    const orderUsdStr = orderUsd.toFixed(2);
    const orderMicros = BigInt(orderUsdCents) * 10_000n;
    const relayerBufferMicros = orderMicros / 100n + 1_000n; // ~1% + $0.001 relayer fee headroom

    // Verify real on-chain USDC balance on the workspace's isolated Vault address BEFORE calling HSP
    const vaultAddress = engine.getWorkspaceVaultAddress(workspaceId);
    const balancesBefore = await onchainBalanceReader(vaultAddress);
    store.syncLiveOnchainBalances(balancesBefore);
    const chainBal = balancesBefore.find((b) => b.chainId === chainId);
    if (!chainBal || !chainBal.rpcOk) {
      return c.json(
        { error: 'ONCHAIN_RPC_UNAVAILABLE', chainId, workspaceVaultAddress: vaultAddress },
        502,
      );
    }
    const availableMicros = BigInt(chainBal.balanceMicros);
    if (availableMicros < orderMicros + relayerBufferMicros) {
      return c.json(
        {
          error: 'INSUFFICIENT_ONCHAIN_USDC',
          chainId,
          chainName: chainCfg.name,
          requiredUsd: Number(((Number(orderMicros + relayerBufferMicros)) / 1_000_000).toFixed(4)),
          availableUsd: chainBal.balanceUsd,
          workspaceVaultAddress: vaultAddress,
          workspace: buildWorkspace(c.req.url),
        },
        402,
      );
    }

    // Execute LIVE EIP-3009 settlement signed inside DO by this workspace's isolated Vault key.
    // Tries Official HSP QA MCP Gateway first; if Cloudflare egress hits 403 WAF and MAPAE_RELAYER_PRIVATE_KEY is configured,
    // seamlessly settles via Mapae Direct On-Chain EIP-3009 Relayer (exact same TransferWithAuthorization, 0 ETH gas on vault, 0% fee!).
    const vaultKey = engine.getWorkspaceVaultPrivateKey(workspaceId);
    let activeAdapter: HspAdapter = liveHspFactory({
      chainId,
      signerPrivateKey: vaultKey,
    });
    let liveQuote;
    let settlementChannel: 'hsp_gateway' | 'direct_eip3009' = 'hsp_gateway';
    try {
      liveQuote = await activeAdapter.createOrder({
        merchantId: merchant.id,
        merchantName: merchant.name,
        category: merchant.category,
        itemSummary: item.title,
        amountKrw: item.amountKrw,
        payTo: merchant.payTo,
        amountUsd: orderUsdStr,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'HSP_LIVE_ORDER_FAILED';
      const isHspWaf403 = msg.includes('(403)') || msg.includes('403') || msg.includes('allowlist');
      if (isHspWaf403 && relayerPrivateKey && !options?.liveHspFactory) {
        const directAdapter = new DirectEip3009RelayerAdapter({
          chainId,
          payerPrivateKey: vaultKey,
          relayerPrivateKey,
        });
        activeAdapter = directAdapter as unknown as HspAdapter;
        settlementChannel = 'direct_eip3009';
        liveQuote = await directAdapter.createOrder({
          merchantId: merchant.id,
          merchantName: merchant.name,
          category: merchant.category,
          itemSummary: item.title,
          amountKrw: item.amountKrw,
          payTo: merchant.payTo,
          amountUsd: orderUsdStr,
        });
      } else {
        return c.json({ error: msg, chainId, workspaceVaultAddress: vaultAddress }, 502);
      }
    }
    engine.importQuote(liveQuote);
    await coordinator.indexQuote({ workspaceId, quote: liveQuote });

    const receipt = await engine.payWithProxyToken({
      orderId: liveQuote.orderId,
      proxyToken: mandate.proxyToken,
      hspOverride: activeAdapter,
      skipWalletPoolHook: true,
    });

    const settled = receipt.decision === 'settled' || receipt.decision === 'auto_settled';
    if (settled) {
      store.recordConnectionCall(mandate.assistantName);
    }

    // Re-read real on-chain balance right after settlement so UI reflects actual on-chain deduction
    const balancesAfter = await onchainBalanceReader(vaultAddress);
    store.syncLiveOnchainBalances(balancesAfter);
    const afterChain = balancesAfter.find((b) => b.chainId === chainId);

    const txHash = receipt.settlementTxHash ?? null;
    const explorerTxUrl = txHash ? `${chainCfg.explorerUrl}/tx/${txHash}` : null;

    return c.json(
      {
        ok: settled,
        chainId,
        chainName: chainCfg.name,
        settlementChannel,
        workspaceVaultAddress: vaultAddress,
        quote: liveQuote,
        receipt,
        settlementTxHash: txHash,
        explorerTxUrl,
        hspFlowId: liveQuote.hspFlowId ?? liveQuote.orderId,
        remainingChainUsdcUsd: afterChain?.balanceUsd ?? chainBal.balanceUsd,
        workspace: buildWorkspace(c.req.url),
      },
      settled ? 200 : 402,
    );
  });

  // Live RPC balance read for this workspace's isolated on-chain Mapae Vault across all 4 EIP-3009 USDC chains
  app.get('/api/v1/vault/onchain-balances', async (c) => {
    requireOwnerCredential(c);
    const workspaceVaultAddress = engine.getWorkspaceVaultAddress(workspaceId);
    const chains = await onchainBalanceReader(workspaceVaultAddress);
    const checkedAt = new Date().toISOString();
    store.syncLiveOnchainBalances(chains, checkedAt);
    const totalUsdcUsd = Number(
      chains.reduce((sum, ch) => sum + (ch.rpcOk ? ch.balanceUsd : 0), 0).toFixed(4),
    );
    let hspGatewayProbe: { reachable: boolean; status: number; detail?: string } | undefined;
    if (c.req.query('probeHsp') === '1') {
      try {
        const probeRes = await fetch(liveHspMcpUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'initialize',
            params: {
              protocolVersion: '2025-03-26',
              capabilities: {},
              clientInfo: { name: 'mapae-health-probe', version: '0.2.0' },
            },
          }),
          signal: AbortSignal.timeout(8_000),
        });
        hspGatewayProbe = {
          reachable: probeRes.ok,
          status: probeRes.status,
          ...(probeRes.ok ? {} : { detail: (await probeRes.text().catch(() => '')).slice(0, 140) }),
        };
      } catch (err) {
        hspGatewayProbe = {
          reachable: false,
          status: 0,
          detail: err instanceof Error ? err.message : 'PROBE_ERROR',
        };
      }
    }
    return c.json({
      workspaceVaultAddress,
      totalUsdcUsd,
      chains,
      checkedAt,
      hspGatewayUrl: liveHspMcpUrl,
      ...(hspGatewayProbe ? { hspGatewayProbe } : {}),
      workspace: buildWorkspace(c.req.url),
    });
  });

  // Gasless 1-click EIP-3009 withdrawal from this workspace's isolated Vault back to owner's SIWE-bound wallet (0 ETH gas needed on vault!)
  app.post('/api/v1/vault/withdraw', async (c) => {
    const ownerSession = c.req.header('X-Mapae-Owner-Session');
    engine.verifyOwnerSession(ownerSession);
    const boundOwnerWallet = store.getOwnerWalletAddress();
    if (!boundOwnerWallet || !store.isWalletSiweBound()) {
      return c.json({ error: 'SIWE_REQUIRED_FOR_WITHDRAWAL' }, 403);
    }
    const body = (await c.req.json().catch(() => ({}))) as { chainId?: unknown; amountUsd?: unknown };
    const chainId = Number(body.chainId ?? 11155111);
    const chainCfg = DEPOSIT_CHAIN_CONFIG[chainId];
    if (!Number.isSafeInteger(chainId) || !chainCfg) {
      return c.json({ error: 'UNSUPPORTED_WITHDRAW_CHAIN' }, 400);
    }
    const vaultAddress = engine.getWorkspaceVaultAddress(workspaceId);
    const balancesBefore = await onchainBalanceReader(vaultAddress);
    store.syncLiveOnchainBalances(balancesBefore);
    const chainBal = balancesBefore.find((b) => b.chainId === chainId);
    if (!chainBal || !chainBal.rpcOk) {
      return c.json({ error: 'ONCHAIN_RPC_UNAVAILABLE', chainId }, 502);
    }
    const availableMicros = BigInt(chainBal.balanceMicros);
    // Leave ~0.8% + $0.0015 headroom for HSP EIP-3009 gasless relayer fee
    const maxWithdrawableMicros = availableMicros > 1_500n ? ((availableMicros - 1_500n) * 992n) / 1000n : 0n;
    const requestedUsd = body.amountUsd !== undefined ? Number(body.amountUsd) : Number(maxWithdrawableMicros) / 1_000_000;
    if (!Number.isFinite(requestedUsd) || requestedUsd < 0.03) {
      return c.json(
        {
          error: 'WITHDRAW_AMOUNT_TOO_SMALL',
          minUsd: 0.03,
          maxWithdrawableUsd: Number((Number(maxWithdrawableMicros) / 1_000_000).toFixed(2)),
        },
        400,
      );
    }
    const withdrawCents = Math.floor(requestedUsd * 100);
    const withdrawMicros = BigInt(withdrawCents) * 10_000n;
    if (withdrawMicros > maxWithdrawableMicros) {
      return c.json(
        {
          error: 'INSUFFICIENT_WITHDRAWABLE_USDC',
          availableUsd: chainBal.balanceUsd,
          maxWithdrawableUsd: Number((Number(maxWithdrawableMicros) / 1_000_000).toFixed(2)),
        },
        402,
      );
    }
    const withdrawUsd = withdrawCents / 100;
    const vaultKey = engine.getWorkspaceVaultPrivateKey(workspaceId);
    let activeWithdrawAdapter: HspAdapter = liveHspFactory({
      chainId,
      signerPrivateKey: vaultKey,
    });
    let quote;
    try {
      quote = await activeWithdrawAdapter.createOrder({
        merchantId: 'vault_withdraw',
        merchantName: 'Mapae Vault Withdrawal',
        category: 'cloud',
        itemSummary: `Withdraw ${withdrawUsd.toFixed(2)} USDC to owner wallet`,
        amountKrw: Math.max(1, Math.round(withdrawUsd * KRW_PER_USDC)),
        payTo: boundOwnerWallet as Address,
        amountUsd: withdrawUsd.toFixed(2),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'HSP_WITHDRAW_ORDER_FAILED';
      const isHspWaf403 = msg.includes('(403)') || msg.includes('403') || msg.includes('allowlist');
      if (isHspWaf403 && relayerPrivateKey && !options?.liveHspFactory) {
        const directAdapter = new DirectEip3009RelayerAdapter({
          chainId,
          payerPrivateKey: vaultKey,
          relayerPrivateKey,
        });
        activeWithdrawAdapter = directAdapter as unknown as HspAdapter;
        quote = await directAdapter.createOrder({
          merchantId: 'vault_withdraw',
          merchantName: 'Mapae Vault Withdrawal',
          category: 'cloud',
          itemSummary: `Withdraw ${withdrawUsd.toFixed(2)} USDC to owner wallet`,
          amountKrw: Math.max(1, Math.round(withdrawUsd * KRW_PER_USDC)),
          payTo: boundOwnerWallet as Address,
          amountUsd: withdrawUsd.toFixed(2),
        });
      } else {
        return c.json({ error: msg }, 502);
      }
    }
    const exec = await activeWithdrawAdapter.executeSettlement({
      mandateId: deterministicBytes32(`vault-withdraw:${workspaceId}:${quote.orderId}`),
      quote,
      driftThresholdBps: 500,
      ownerDriftApproved: false,
    });
    const balancesAfter = await onchainBalanceReader(vaultAddress);
    store.syncLiveOnchainBalances(balancesAfter);
    if (!exec.ok) {
      return c.json(
        {
          ok: false,
          error: exec.error ?? 'WITHDRAW_SETTLEMENT_FAILED',
          steps: exec.steps,
          workspace: buildWorkspace(c.req.url),
        },
        502,
      );
    }
    const txHash = exec.settlementTxHash ?? null;
    return c.json({
      ok: true,
      chainId,
      chainName: chainCfg.name,
      withdrawnUsd: withdrawUsd,
      toAddress: boundOwnerWallet,
      txHash,
      explorerTxUrl: txHash ? `${chainCfg.explorerUrl}/tx/${txHash}` : null,
      hspFlowId: quote.hspFlowId ?? quote.orderId,
      workspace: buildWorkspace(c.req.url),
    });
  });

  app.post('/api/v1/mapae/:id/approve-drift', async (c) => {
    const id = c.req.param('id');
    const ownerSession = c.req.header('X-Mapae-Owner-Session');
    const body = await c.req.json();
    const approval = engine.approvePriceDrift(ownerSession, id, String(body.orderId));
    return c.json({ approval });
  });

  // Owner 1-tap drift approval + immediate isolated EIP-712 settlement for Console Activity rows
  app.post('/api/v1/activities/:id/approve-drift', async (c) => {
    const activityId = c.req.param('id');
    const ownerSession = c.req.header('X-Mapae-Owner-Session');
    engine.verifyOwnerSession(ownerSession);

    const workspaceBefore = buildWorkspace(c.req.url);
    const target = workspaceBefore.activities.find((a) => a.id === activityId);
    if (!target || target.outcome !== 'held_drift') {
      throw new Error('HELD_ACTIVITY_NOT_FOUND');
    }

    const receipt = await engine.settleHeldOrderAsOwner(ownerSession, target.mandateId, target.orderId);
    const settled = receipt.decision === 'settled' || receipt.decision === 'auto_settled';
    if (settled) {
      store.markSeedOrderResolved(target.orderId);
    }

    return c.json(
      { receipt, workspace: buildWorkspace(c.req.url) },
      settled ? 200 : 402,
    );
  });

  app.post('/api/v1/mapae/:id/delegate', async (c) => {
    const id = c.req.param('id');
    const body = await c.req.json();
    const subAgentName = String(body.subAgentName ?? 'Manus Cue').slice(0, 80);
    const budgetKrw = (resolveCapInput({ capUsd: body.capUsd, budgetKrw: body.budgetKrw }) ?? { budgetKrw: 20_000 })
      .budgetKrw;
    const child = engine.delegateMapae(
      {
        proxyToken: c.req.header('X-Mapae-Token') ?? (body.proxyToken ? String(body.proxyToken) : undefined),
        ownerSessionToken: c.req.header('X-Mapae-Owner-Session'),
      },
      id,
      subAgentName,
      budgetKrw,
    );
    store.recordMandateMeta(child.mandateId, {
      assistantName: subAgentName,
      parentMandateId: id,
    });
    await indexProxyToken(child);
    return c.json(
      hasOwnerCredential(c)
        ? { mapae: child, workspace: buildWorkspace(c.req.url) }
        : { mapae: child },
      201,
    );
  });

  app.post('/api/v1/mapae/:id/revoke', (c) => {
    const id = c.req.param('id');
    const ownerSession = c.req.header('X-Mapae-Owner-Session');
    const record = engine.revokeAndPropagate(ownerSession, id);
    return c.json({ mapae: record, workspace: buildWorkspace(c.req.url) });
  });

  app.post('/api/v1/mapae/:id/close', async (c) => {
    const id = c.req.param('id');
    const body = await c.req.json().catch(() => ({}));
    const record = engine.closeMapae(
      {
        proxyToken: c.req.header('X-Mapae-Token') ?? (body.proxyToken ? String(body.proxyToken) : undefined),
        ownerSessionToken: c.req.header('X-Mapae-Owner-Session'),
      },
      id,
    );
    return c.json(
      hasOwnerCredential(c)
        ? { mapae: record, workspace: buildWorkspace(c.req.url) }
        : { mapae: record },
    );
  });

  // Persisted Wallet & Settlement Rail controls (Owner-authenticated)
  app.post('/api/v1/wallets/:id/connect', (c) => {
    engine.verifyOwnerSession(c.req.header('X-Mapae-Owner-Session'));
    const wallet = store.connectWallet(c.req.param('id'));
    return c.json({ wallet, workspace: buildWorkspace(c.req.url) });
  });

  app.post('/api/v1/wallets/:id/fund', async (c) => {
    engine.verifyOwnerSession(c.req.header('X-Mapae-Owner-Session'));
    const body = await c.req.json();
    const txHash = normalizeOptionalTxHash(body.txHash);

    // Path A: Real on-chain ERC-20 USDC deposit — requires SIWE-bound owner wallet & enforces Transfer.from === ownerWalletAddress (blocks cross-workspace tx front-running!)
    if (txHash) {
      const boundOwnerWallet = store.getOwnerWalletAddress();
      if (!boundOwnerWallet || !store.isWalletSiweBound()) {
        return c.json({ error: 'SIWE_REQUIRED_FOR_ONCHAIN_DEPOSIT' }, 403);
      }
      const chainId = Number(body.chainId);
      if (!Number.isSafeInteger(chainId) || !(chainId in DEPOSIT_CHAIN_CONFIG)) {
        return c.json({ error: 'UNSUPPORTED_DEPOSIT_CHAIN' }, 400);
      }
      const verified = await depositTxVerifier({
        chainId,
        txHash,
        expectedSender: boundOwnerWallet,
        expectedReceiver: engine.getWorkspaceVaultAddress(workspaceId),
      });
      if (!verified.verified) {
        return c.json({ error: 'ONCHAIN_DEPOSIT_UNVERIFIED' }, 400);
      }
      const claim = await coordinator.claimDepositTx({ chainId, txHash, workspaceId });
      if (!claim.ok) {
        return c.json({ error: 'DEPOSIT_TX_ALREADY_USED' }, 409);
      }
      try {
        const wallet = store.fundWallet(c.req.param('id'), verified.amountUsd, {
          txHash,
          chainId,
          sender: verified.from,
        });
        const refreshedBalances = await onchainBalanceReader(engine.getWorkspaceVaultAddress(workspaceId)).catch(
          () => null,
        );
        if (refreshedBalances) store.syncLiveOnchainBalances(refreshedBalances);
        return c.json({
          wallet,
          txHash,
          chainId,
          verifiedOnchain: true,
          creditedAmountUsd: verified.amountUsd,
          sender: verified.from,
          workspaceVaultAddress: engine.getWorkspaceVaultAddress(workspaceId),
          workspace: buildWorkspace(c.req.url),
        });
      } catch (err) {
        await coordinator.releaseDepositTx({ chainId, txHash, workspaceId }).catch(() => undefined);
        throw err;
      }
    }

    // Path B: Wallet-free sandbox test credit (strictly forbidden in LIVE mode)
    if (engine.mode === 'LIVE') {
      return c.json({ error: 'FUND_FORBIDDEN_IN_LIVE_MODE' }, 403);
    }
    const wallet = store.fundWallet(c.req.param('id'), Number(body.amountUsd));
    return c.json({ wallet, txHash: null, verifiedOnchain: false, workspace: buildWorkspace(c.req.url) });
  });

  app.post('/api/v1/rails/:id/toggle', (c) => {
    engine.verifyOwnerSession(c.req.header('X-Mapae-Owner-Session'));
    const railId = c.req.param('id');
    const status = store.toggleRail(railId);
    return c.json({ railId, status, workspace: buildWorkspace(c.req.url) });
  });

  app.post('/api/v1/workspace/sample', async (c) => {
    if (engine.mode === 'LIVE') {
      return c.json({ error: 'SAMPLE_FORBIDDEN_IN_LIVE_MODE' }, 403);
    }
    const ownerSession = c.req.header('X-Mapae-Owner-Session');
    engine.verifyOwnerSession(ownerSession);
    const body = await c.req.json().catch(() => ({}));
    const enabled = body?.enabled !== false;
    store.applySampleMode(engine, enabled, network);
    return c.json({ ok: true, isSampleData: enabled, workspace: buildWorkspace(c.req.url) });
  });

  app.post('/api/v1/workspace/reset', async (c) => {
    if (engine.mode === 'LIVE') {
      return c.json({ error: 'RESET_FORBIDDEN_IN_LIVE_MODE' }, 403);
    }
    const ownerSession = c.req.header('X-Mapae-Owner-Session');
    engine.verifyOwnerSession(ownerSession);
    const body = await c.req.json().catch(() => ({}));
    const resetMode = body?.mode === 'sample' ? 'sample' : 'clean';
    const prevOwnerCookieSecret = store.getOwnerCookieSecret();
    const { engineState, workspaceState } =
      resetMode === 'sample'
        ? createSeededEngineAndWorkspace(ownerSession, network)
        : (() => {
            const e = createEmptyState();
            if (ownerSession) e.ownerSessionToken = ownerSession;
            return { engineState: e, workspaceState: createEmptyWorkspaceStoreState('SANDBOX', network) };
          })();
    if (prevOwnerCookieSecret) {
      workspaceState.ownerCookieSecret = prevOwnerCookieSecret;
    }
    engine.replaceState(engineState);
    store.replaceState(workspaceState);
    return c.json({ ok: true, workspace: buildWorkspace(c.req.url) });
  });

  app.post('/api/v1/quote', async (c) => {
    const body = await c.req.json();
    const quote = await engine.createQuote({
      merchantId: String(body.merchantId),
      sku: body.sku !== undefined ? String(body.sku) : undefined,
    });
    await coordinator.indexQuote({ workspaceId, quote });
    return c.json({ quote }, 201);
  });

  app.post('/api/v1/pay', async (c) => {
    const body = await c.req.json();
    await ensurePayableQuote(engine, mcpContext(c.req.url), String(body.orderId), String(body.proxyToken));
    const receipt = await engine.payWithProxyToken({
      orderId: String(body.orderId),
      proxyToken: String(body.proxyToken),
      driftApprovalId: body.driftApprovalId ? String(body.driftApprovalId) : undefined,
      idempotencyKey:
        typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim()
          ? body.idempotencyKey.trim()
          : undefined,
    });
    const m = engine.snapshot().mapaes[receipt.mandateId];
    if (m) store.recordConnectionCall(m.assistantName);
    const statusCode =
      receipt.decision === 'settled' || receipt.decision === 'auto_settled' ? 200 : 402;
    return c.json({ receipt }, statusCode);
  });

  app.get('/api/v1/receipts.csv', (c) => {
    requireOwnerCredential(c);
    const csv = engine.exportReceiptsCsv();
    return new Response(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="mapae-expense-report.csv"',
        'Cache-Control': 'no-store',
      },
    });
  });

  // One-click live mission runner (SANDBOX + owner session)
  app.post('/api/v1/scenario/humidifier', async (c) => {
    if (engine.mode === 'LIVE') {
      return c.json({ error: 'SCENARIO_FORBIDDEN_IN_LIVE_MODE' }, 403);
    }
    const ownerSession = c.req.header('X-Mapae-Owner-Session');
    engine.verifyOwnerSession(ownerSession);

    if (store.snapshot().seeded) {
      store.applySampleMode(engine, false, network);
    }

    const wallets = store.snapshot().wallets;
    const targetWallet =
      wallets.find((w) => w.id === 'w-safe-hsk' && w.connected) ??
      wallets.find((w) => w.connected) ??
      wallets[0];
    if (!targetWallet) {
      return c.json({ error: 'WALLET_NOT_FOUND' }, 400);
    }

    const req = engine.requestMapae({
      assistantName: 'Claude Duet',
      task: 'Quiet humidifier procurement',
      budgetKrw: 150_000,
      category: 'shopping',
      allowedCategories: ['review_api', 'shopping'],
      ttlHours: 12,
    });
    store.recordMandateMeta(req.mandateId, {
      assistantId: 'conn-claude-duet',
      assistantName: 'Claude Duet',
      walletId: targetWallet.id,
      allowedMerchants: ['ReviewPulse API', 'HomeCraft Store'],
      categories: ['Data API', 'Commerce'],
    });

    const approved = engine.approveMapae(ownerSession, req.mandateId);
    const token = approved.proxyToken!;

    const receipts = [];
    for (const sku of ['reviews-top20', 'noise-bench', 'filter-tco']) {
      const q = await engine.createQuote({ merchantId: 'reviewpulse', sku });
      receipts.push(await engine.payWithProxyToken({ orderId: q.orderId, proxyToken: token }));
    }

    const humQuote = await engine.createQuote({ merchantId: 'homecraft', sku: 'hc-mist-400' });
    receipts.push(await engine.payWithProxyToken({ orderId: humQuote.orderId, proxyToken: token }));

    const filterQuote = await engine.createQuote({ merchantId: 'homecraft', sku: 'hc-filter-2p' });
    receipts.push(await engine.payWithProxyToken({ orderId: filterQuote.orderId, proxyToken: token }));

    // Console-triggered guided demo does NOT fabricate an external MCP assistant connection

    return c.json({
      mapae: engine.getStatusByProxyToken(token).mapae,
      receipts,
      workspace: buildWorkspace(c.req.url),
    });
  });

  // Remote Streamable HTTP MCP Endpoint (405 for SSE GET per MCP 2025-03-26; JSON discovery for non-SSE GET; POST JSON-RPC 2.0 single & batch)
  const mcpDiscovery = (c: Context, endpointPath: '/mcp' | '/mcp/oauth') => {
    const accept = c.req.header('Accept') ?? '';
    if (accept.includes('text/event-stream')) {
      return new Response(null, { status: 405, headers: { Allow: 'POST' } });
    }
    const origin = resolveOrigin(c.req.url);
    return c.json({
      name: 'mapae-mcp',
      version: '0.3.0',
      protocolVersion: '2025-03-26',
      transport: 'streamable-http',
      endpoint: `${origin}${endpointPath}`,
      oauthEndpoint: `${origin}/mcp/oauth`,
      skillUrl: `${origin}/plugin/SKILL.md`,
      openApiUrl: `${origin}/plugin/openapi.json`,
      tools: MAPAE_MCP_TOOLS.map((t) => ({ name: t.name, description: t.description })),
    });
  };

  const mcpPost = async (c: Context, requesterVerified = false): Promise<Response> => {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json(
        { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error: invalid JSON' } },
        400,
      );
    }
    const ctx = mcpContext(c.req.url, requesterVerified);
    const isBrowserSimulated = c.req.header('X-Mapae-Simulated-Request') === '1';

    const processSingle = async (item: JsonRpcRequest) => {
      const res = await handleMcpRpc(engine, item, ctx);
      if (res.payload && item && !('error' in res.payload)) {
        if (item.method === 'initialize' && !isBrowserSimulated) {
          const clientInfo = (item.params as { clientInfo?: { name?: unknown } } | undefined)?.clientInfo;
          const clientName =
            typeof clientInfo?.name === 'string' && clientInfo.name.trim()
              ? clientInfo.name.trim().slice(0, 80)
              : null;
          if (clientName) {
            store.recordConnectionCall(clientName);
          }
        } else if (item.method === 'tools/call') {
          const toolName = String(item.params?.name ?? '');
          const args = (item.params?.arguments ?? {}) as Record<string, unknown>;
          const resultObj = (res.payload as { result?: { structuredContent?: Record<string, unknown> } }).result
            ?.structuredContent;
          if (toolName === 'mapae_request' && resultObj && typeof resultObj.mandateId === 'string') {
            if (isBrowserSimulated && store.snapshot().seeded) {
              store.applySampleMode(engine, false, network);
            }
            const assistantName =
              typeof args.assistantName === 'string' && args.assistantName.trim()
                ? args.assistantName.trim()
                : 'MCP Client';
            store.recordMandateMeta(resultObj.mandateId, { assistantName });
            if (!isBrowserSimulated) {
              store.recordConnectionCall(assistantName);
            }
          } else if (toolName === 'mapae_pay' && resultObj && typeof resultObj.mandateId === 'string') {
            const m = engine.snapshot().mapaes[resultObj.mandateId];
            if (m && !isBrowserSimulated) store.recordConnectionCall(m.assistantName);
          } else if (
            !isBrowserSimulated &&
            (toolName === 'mapae_quote' || toolName === 'mapae_status' || toolName === 'mapae_close')
          ) {
            const proxyToken = typeof args.proxyToken === 'string' ? args.proxyToken : null;
            const mandateId = proxyToken ? engine.snapshot().tokenToMandate[proxyToken] : undefined;
            const m = mandateId ? engine.snapshot().mapaes[mandateId] : undefined;
            const attributed =
              m?.assistantName ??
              (typeof args.assistantName === 'string' && args.assistantName.trim()
                ? args.assistantName.trim().slice(0, 80)
                : null);
            if (attributed) {
              store.recordConnectionCall(attributed);
            }
          }
        }
      }
      return res;
    };

    if (Array.isArray(rawBody)) {
      if (rawBody.length === 0) {
        return c.json(
          { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Empty JSON-RPC batch' } },
          400,
        );
      }
      const replies: Record<string, unknown>[] = [];
      for (const item of rawBody) {
        const { payload } = await processSingle(item as JsonRpcRequest);
        if (payload !== null) replies.push(payload);
      }
      if (replies.length === 0) {
        return new Response(null, { status: 202 });
      }
      return c.json(replies);
    }

    const { status, payload } = await processSingle(rawBody as JsonRpcRequest);
    if (status === 202 || status === 204 || payload === null) {
      return new Response(null, { status: 202 });
    }
    return c.json(payload, status as 200 | 400);
  };

  /** RFC 6750 bearer gate for the OAuth-protected MCP resource (also re-checked here behind the gateway). */
  const oauthGate = async (c: Context): Promise<Response | null> => {
    const origin = resolveOrigin(c.req.url);
    const bearer = parseBearer(c.req.header('Authorization'));
    const rec = bearer ? await coordinator.resolveAccessToken({ accessToken: bearer }) : null;
    if (!rec || !resourceAllowedFor(origin, rec.resource, '/mcp/oauth') || !rec.scopes.includes(OAUTH_SCOPE)) {
      return c.json(
        { error: 'invalid_token', error_description: 'A valid OAuth 2.1 Bearer access token (mpo_...) is required' },
        401,
        { 'WWW-Authenticate': buildWwwAuthenticate(origin) },
      );
    }
    return null;
  };

  app.delete('/mcp', () => new Response(null, { status: 204 }));
  app.get('/mcp', (c) => mcpDiscovery(c, '/mcp'));
  app.post('/mcp', (c) => mcpPost(c));

  app.delete('/mcp/oauth', async (c) => (await oauthGate(c)) ?? new Response(null, { status: 204 }));
  app.get('/mcp/oauth', async (c) => (await oauthGate(c)) ?? mcpDiscovery(c, '/mcp/oauth'));
  // Bearer-authenticated requester: approval requests created here are marked requesterVerified=true
  app.post('/mcp/oauth', async (c) => (await oauthGate(c)) ?? mcpPost(c, true));

  // ---------------- CIBA out-of-band approval (public summary + owner decision) ----------------

  app.get('/api/v1/approve/drift/:driftId', async (c) => {
    const driftId = c.req.param('driftId');
    const d = DRIFT_ID_PARAM_RE.test(driftId) ? await coordinator.getDriftRequest({ driftId }) : null;
    if (!d) return c.json({ error: 'DRIFT_REQUEST_NOT_FOUND' }, 404);
    return c.json({ drift: toDriftSummary(d) });
  });

  app.post('/api/v1/approve/drift/:driftId/decision', async (c) => {
    const csrfErr = assertSameOriginJson(c);
    if (csrfErr) return csrfErr;
    const driftId = c.req.param('driftId');
    const body = (await c.req.json().catch(() => ({}))) as { decision?: unknown };
    const decision = body.decision;
    if (decision !== 'approve' && decision !== 'reject') throw new Error('INVALID_DECISION');
    const d = DRIFT_ID_PARAM_RE.test(driftId) ? await coordinator.getDriftRequest({ driftId }) : null;
    if (!d) return c.json({ error: 'DRIFT_REQUEST_NOT_FOUND' }, 404);
    if (d.workspaceId !== workspaceId) return c.json({ error: 'DRIFT_WORKSPACE_MISMATCH' }, 403);
    // Drift approvals spend the OWNER's pass: require that workspace's owner credential (the agent holding
    // the link cannot self-approve). Unpaired devices should use /api/v1/pair/* first.
    requireOwnerCredential(c);
    if (d.status === 'expired') return c.json({ error: 'DRIFT_REQUEST_EXPIRED' }, 410);
    if (d.status !== 'pending') return c.json({ error: `DRIFT_ALREADY_DECIDED:${d.status}` }, 409);

    if (decision === 'reject') {
      const decided = await coordinator.decideDrift({ driftId, workspaceId, decision: 'reject' });
      return c.json({ ok: true, drift: toDriftSummary(decided), workspace: buildWorkspace(c.req.url) });
    }

    const ownerToken = engine.getOwnerSessionToken();
    const approval = engine.approvePriceDrift(ownerToken, d.mandateId, d.orderId);
    const mandate = engine.snapshot().mapaes[d.mandateId];
    if (!mandate?.proxyToken) throw new Error('MANDATE_INACTIVE');
    const receipt = await engine.payWithProxyToken({
      orderId: d.orderId,
      proxyToken: mandate.proxyToken,
      driftApprovalId: approval.approvalId,
    });
    const decided = await coordinator.decideDrift({
      driftId,
      workspaceId,
      decision: 'approve',
      driftApprovalId: approval.approvalId,
      receiptId: receipt.receiptId,
      receiptDecision: receipt.decision,
    });
    return c.json({
      ok: true,
      drift: toDriftSummary(decided),
      driftApprovalId: approval.approvalId,
      receipt,
      workspace: buildWorkspace(c.req.url),
    });
  });

  app.get('/api/v1/approve/:requestId', async (c) => {
    const requestId = c.req.param('requestId');
    const r = REQUEST_ID_PARAM_RE.test(requestId) ? await coordinator.getApprovalRequest({ requestId }) : null;
    if (!r) return c.json({ error: 'APPROVAL_REQUEST_NOT_FOUND' }, 404);
    // Public, read-only safe summary: never mints cookies or approval capabilities.
    return c.json({ request: toApprovalSummary(r, onchain, engine.mode) });
  });

  app.post('/api/v1/approve/:requestId/decision', async (c) => {
    const csrfErr = assertSameOriginJson(c);
    if (csrfErr) return csrfErr;
    const requestId = c.req.param('requestId');
    if (!REQUEST_ID_PARAM_RE.test(requestId)) return c.json({ error: 'APPROVAL_REQUEST_NOT_FOUND' }, 404);
    // Only an EXISTING owner workspace holding its real owner credential may decide (never the default workspace,
    // never a freshly bootstrapped one, never a client-mintable cookie).
    if (workspaceId === 'default') return c.json({ error: 'OWNER_CREDENTIAL_REQUIRED' }, 401);
    requireOwnerCredential(c);
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const decision = body.decision;
    if (decision !== 'approve' && decision !== 'reject') throw new Error('INVALID_DECISION');

    const pre = await coordinator.getApprovalRequest({ requestId });
    if (!pre) return c.json({ error: 'APPROVAL_REQUEST_NOT_FOUND' }, 404);
    if (pre.sourceWorkspaceId !== 'default' && pre.sourceWorkspaceId !== workspaceId) {
      return c.json({ error: 'APPROVAL_WORKSPACE_MISMATCH' }, 403);
    }
    // Public /mcp requests (Sandbox demo convenience; unconditionally blocked in LIVE on line 1074):
    // the deciding workspace MUST have existed strictly BEFORE the request. Even a freshly generated throwaway
    // SIWE key created after the request cannot approve it (SIWE proves wallet key possession, not ownership
    // of an earlier unbound request). Production security uses OAuth 2.1 (/mcp/oauth) or ?ws=<ownerWs>.
    if (pre.sourceWorkspaceId === 'default') {
      const preexisting = Date.parse(store.getCreatedAt()) < Date.parse(pre.createdAt);
      if (!preexisting) {
        return c.json({ error: 'OWNER_WORKSPACE_MUST_PREEXIST' }, 403);
      }
    }

    if (decision === 'reject') {
      const rejected = await coordinator.rejectApproval({ requestId });
      return c.json({ ok: true, request: toApprovalSummary(rejected, onchain, engine.mode) });
    }

    // Validate every owner override BEFORE claiming the request — cap/TTL may tighten, never escalate above request!
    const hskIssueTxHash = normalizeOptionalTxHash(body.hskIssueTxHash);
    const ownerWalletAddress = normalizeOptionalAddress(body.ownerWalletAddress);
    if (engine.mode === 'LIVE' && (pre.sourceWorkspaceId === 'default' || !ownerWalletAddress)) {
      return c.json({ error: 'LIVE_OWNER_WALLET_REQUIRED' }, 403);
    }
    const ttlOverride = body.ttlHours !== undefined ? Number(body.ttlHours) : undefined;
    if (ttlOverride !== undefined && ttlOverride > pre.ttlHours && Number.isSafeInteger(ttlOverride)) {
      return c.json({ error: 'INVALID_TTL_EXCEEDS_REQUEST' }, 400);
    }
    if (ttlOverride !== undefined) assertTtlHours(ttlOverride);
    const budgetInput = resolveCapInput({ capUsd: body.capUsd, budgetKrw: body.budgetKrw });
    const budgetOverride = budgetInput?.budgetKrw;
    if (budgetOverride !== undefined && budgetOverride > pre.budgetKrw) {
      return c.json({ error: 'INVALID_BUDGET_EXCEEDS_REQUEST' }, 400);
    }
    const requestedDriftBps = pre.driftThresholdBps ?? 500;
    const driftOverride =
      body.driftThresholdBps !== undefined ? assertDriftThresholdBps(body.driftThresholdBps) : requestedDriftBps;
    // Optional scope tightening: categories must stay within the requested scope; merchants must be known
    const categoriesOverride = normalizeAllowedCategories(body.allowedCategories);
    if (categoriesOverride && categoriesOverride.some((cat) => !pre.allowedCategories.includes(cat))) {
      return c.json({ error: 'INVALID_CATEGORY_EXCEEDS_REQUEST' }, 400);
    }
    const merchantsOverride = normalizeAllowedMerchants(body.allowedMerchants);
    const approvedMicros =
      budgetInput?.budgetUsdcMicros ??
      (budgetOverride !== undefined ? krwToUsdcMicros(budgetOverride) : pre.budgetUsdcMicros ?? krwToUsdcMicros(pre.budgetKrw));
    const expectedScopeHash = merchantsOverride
      ? computeMerchantScopeHash(
          merchantsOverride
            .map((name) => Object.values(DEMO_MERCHANTS).find((m) => m.name === name)?.payTo)
            .filter((a): a is NonNullable<typeof a> => Boolean(a)),
        )
      : null;

    // On-chain verification of the owner's MapaeRegistry.issue() tx: full MapaeIssued event binding
    let hskIssueTxVerified: boolean | undefined;
    if (hskIssueTxHash && onchain.registryAddress) {
      try {
        hskIssueTxVerified = await issueTxVerifier({
          chainId: onchain.chainId,
          txHash: hskIssueTxHash,
          registryAddress: onchain.registryAddress,
          expectedOwner: ownerWalletAddress,
          expectedAgentSigner: pre.disposablePassAddress,
          maxBudgetUsdcMicros: approvedMicros,
          expectedScopeHash,
        });
      } catch {
        hskIssueTxVerified = false;
      }
    } else if (hskIssueTxHash) {
      hskIssueTxVerified = false;
    }
    if (engine.mode === 'LIVE' && hskIssueTxVerified !== true) {
      return c.json({ error: 'LIVE_ANCHOR_TX_UNVERIFIED' }, 403);
    }

    // 1-time anchor tx replay lock: a verified (or LIVE) issue tx can back exactly ONE approval request
    let anchorClaimed = false;
    if (hskIssueTxHash && (hskIssueTxVerified === true || engine.mode === 'LIVE')) {
      const anchor = await coordinator.claimAnchorTx({ txHash: hskIssueTxHash, requestId });
      if (!anchor.ok) return c.json({ error: 'ANCHOR_TX_ALREADY_USED' }, 409);
      anchorClaimed = true;
    }
    const releaseAnchor = async () => {
      if (anchorClaimed && hskIssueTxHash) {
        await coordinator.releaseAnchorTx({ txHash: hskIssueTxHash, requestId }).catch(() => undefined);
      }
    };

    let claimed: ApprovalRequestRecord;
    try {
      claimed = await coordinator.claimApproval({ requestId, approvedWorkspaceId: workspaceId });
    } catch (err) {
      await releaseAnchor();
      throw err;
    }
    let record;
    try {
      const ownerToken = engine.getOwnerSessionToken();
      const local = engine.snapshot().mapaes[claimed.mandateId];
      if (
        claimed.sourceWorkspaceId === workspaceId &&
        local?.status === 'pending_approval' &&
        local.requestId === requestId
      ) {
        record = engine.approveMapae(
          ownerToken,
          local.mandateId,
          budgetOverride,
          budgetInput?.budgetUsdcMicros,
          ttlOverride,
          categoriesOverride,
          driftOverride,
        );
        engine.attachPassMetadata(local.mandateId, {
          requestId,
          hskIssueTxHash,
          hskIssueTxVerified,
          ownerWalletAddress,
        });
      } else {
        const exactRequestMicros = budgetInput === undefined ? claimed.budgetUsdcMicros : undefined;
        record = engine.issueApprovedMandate({
          assistantName: claimed.assistantName,
          task: claimed.task,
          category: claimed.category,
          allowedCategories: categoriesOverride ?? claimed.allowedCategories,
          budgetKrw: budgetOverride ?? claimed.budgetKrw,
          ...(budgetInput?.budgetUsdcMicros
            ? { budgetUsdcMicros: budgetInput.budgetUsdcMicros }
            : exactRequestMicros
              ? { budgetUsdcMicros: exactRequestMicros }
              : {}),
          ttlHours: ttlOverride ?? claimed.ttlHours,
          driftThresholdBps: driftOverride,
          disposablePassAddress: claimed.disposablePassAddress || null,
          passSalt: requestId,
          requestId,
          hskIssueTxHash,
          hskIssueTxVerified,
          ownerWalletAddress,
        });
      }
      store.recordMandateMeta(record.mandateId, {
        assistantName: record.assistantName,
        ...(merchantsOverride ? { allowedMerchants: merchantsOverride } : {}),
      });
    } catch (err) {
      await coordinator.releaseApproval({ requestId });
      await releaseAnchor();
      throw err;
    }

    let finalized: ApprovalRequestRecord;
    try {
      finalized = await coordinator.finalizeApproval({
        requestId,
        approvedWorkspaceId: workspaceId,
        mandateId: record.mandateId,
        proxyToken: record.proxyToken!,
        hskIssueTxHash: record.hskIssueTxHash ?? null,
        ...(typeof record.hskIssueTxVerified === 'boolean' ? { hskIssueTxVerified: record.hskIssueTxVerified } : {}),
        ownerWalletAddress: record.ownerWalletAddress ?? null,
        approvedBudgetKrw: record.budgetKrw,
        approvedCapUsd: Number((Number(record.budgetUsdcMicros) / 1_000_000).toFixed(2)),
        mandateExpiresAt: record.expiresAt,
      });
    } catch (err) {
      // Never leave a live, un-indexed pass behind if the global claim was lost
      engine.revokeAndPropagate(engine.getOwnerSessionToken(), record.mandateId);
      await releaseAnchor();
      throw err;
    }

    // Browser receives the public pass view + workspace; ONLY the pollToken holder can fetch mpt_ via mapae_poll_approval
    return c.json({
      ok: true,
      request: toApprovalSummary(finalized, onchain, engine.mode),
      mapae: toPublicMapaeView(record),
      workspace: hasOwnerCredential(c) ? buildWorkspace(c.req.url) : undefined,
    });
  });

  // ---------------- Cross-device pairing (create; claim is handled by the edge gateway) ----------------

  app.post('/api/v1/pair/create', async (c) => {
    requireOwnerCredential(c);
    const origin = resolveOrigin(c.req.url);
    const pairing = await coordinator.createPairing({ workspaceId, ownerCookieSecret: ensureOwnerCookieSecret() });
    return c.json(
      {
        code: pairing.code,
        shortCode: pairing.shortCode ?? null,
        pairUrl: `${origin}/pair/${pairing.code}`,
        expiresAt: pairing.expiresAt,
      },
      201,
    );
  });

  // ---------------- 1-time wallet SIWE nonce (verify is handled by the edge gateway) ----------------

  app.post('/api/v1/auth/wallet-siwe/nonce', async (c) => {
    const url = new URL(c.req.url);
    const { nonce, expiresAt } = await coordinator.createSiweNonce();
    return c.json({
      nonce,
      expiresAt,
      domain: url.host,
      uri: url.origin,
      chainId: onchain.chainId,
      statement: 'Sign in to Mapae with a 1-time wallet signature. No transaction, no gas, no approval.',
      messageTemplate:
        `${url.host} wants you to sign in with your Ethereum account:\n{address}\n\n` +
        'Sign in to Mapae with a 1-time wallet signature. No transaction, no gas, no approval.\n\n' +
        `URI: ${url.origin}\nVersion: 1\nChain ID: ${onchain.chainId}\nNonce: ${nonce}\nIssued At: {issuedAt}`,
    });
  });

  // ---------------- OAuth 2.1 Authorization Server (RFC 8414 / 7591 / 7636 / 8707) ----------------

  app.get(PROTECTED_RESOURCE_METADATA_PATH, (c) => c.json(buildProtectedResourceMetadata(resolveOrigin(c.req.url))));
  app.get('/.well-known/oauth-authorization-server', (c) =>
    c.json(buildAuthorizationServerMetadata(resolveOrigin(c.req.url))),
  );

  app.post('/oauth/register', async (c) => {
    let body: Record<string, unknown>;
    try {
      body = (await c.req.json()) as Record<string, unknown>;
    } catch {
      return c.json({ error: 'invalid_client_metadata', error_description: 'JSON body required' }, 400);
    }
    const redirectUris = body.redirect_uris;
    if (
      !Array.isArray(redirectUris) ||
      redirectUris.length === 0 ||
      redirectUris.length > 10 ||
      !redirectUris.every((u) => isAllowedRedirectUri(u))
    ) {
      return c.json(
        {
          error: 'invalid_redirect_uri',
          error_description: 'redirect_uris must be https (or http loopback) absolute URIs without fragments',
        },
        400,
      );
    }
    if (body.token_endpoint_auth_method !== undefined && body.token_endpoint_auth_method !== 'none') {
      return c.json(
        { error: 'invalid_client_metadata', error_description: 'Only public clients (token_endpoint_auth_method=none) are supported' },
        400,
      );
    }
    const clientName =
      typeof body.client_name === 'string' && body.client_name.trim() ? body.client_name.trim() : 'MCP Client';
    const client = await coordinator.registerOAuthClient({ clientName, redirectUris: redirectUris as string[] });
    return c.json(
      {
        client_id: client.clientId,
        client_id_issued_at: Math.floor(Date.parse(client.createdAt) / 1000),
        client_name: client.clientName,
        redirect_uris: client.redirectUris,
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
        scope: OAUTH_SCOPE,
      },
      201,
    );
  });

  type AuthorizeValidation =
    | { ok: true; params: AuthorizeParams; clientName: string }
    | { ok: false; response: Response };

  const validateAuthorize = async (c: Context, raw: Record<string, string | undefined>): Promise<AuthorizeValidation> => {
    const origin = resolveOrigin(c.req.url);
    const htmlError = (msg: string): AuthorizeValidation => ({
      ok: false,
      response: new Response(renderOAuthErrorPage(msg), {
        status: 400,
        headers: { 'Content-Type': 'text/html; charset=utf-8', ...CONSENT_SECURITY_HEADERS },
      }),
    });
    const clientId = raw.client_id ?? '';
    const redirectUri = raw.redirect_uri ?? '';
    const client = await coordinator.getOAuthClient({ clientId });
    if (!client) return htmlError('Unknown client_id. Register the client via /oauth/register first.');
    if (!client.redirectUris.includes(redirectUri)) {
      return htmlError('redirect_uri does not exactly match a registered redirect URI.');
    }
    const state = raw.state ?? '';
    const redirectError = (error: string, description: string): AuthorizeValidation => ({
      ok: false,
      response: c.redirect(
        buildRedirect(redirectUri, { error, error_description: description, state, iss: origin }),
        302,
      ),
    });
    if ((raw.response_type ?? 'code') !== 'code') return redirectError('unsupported_response_type', 'response_type must be code');
    if (!raw.code_challenge || !PKCE_CHALLENGE_RE.test(raw.code_challenge)) {
      return redirectError('invalid_request', 'code_challenge (PKCE S256) is required');
    }
    if (raw.code_challenge_method !== 'S256') {
      return redirectError('invalid_request', 'code_challenge_method must be S256');
    }
    const resource = normalizeResource(origin, raw.resource);
    if (!resource) return redirectError('invalid_target', 'resource must be this Mapae MCP endpoint');
    const requestedScopes = (raw.scope ?? OAUTH_SCOPE).split(/\s+/).filter(Boolean);
    if (requestedScopes.some((sc) => sc !== OAUTH_SCOPE)) {
      return redirectError('invalid_scope', `Only ${OAUTH_SCOPE} is supported`);
    }
    if (state.length > 512) return redirectError('invalid_request', 'state too long');
    return {
      ok: true,
      clientName: client.clientName,
      params: {
        clientId,
        redirectUri,
        codeChallenge: raw.code_challenge,
        codeChallengeMethod: 'S256',
        state,
        resource,
        scope: OAUTH_SCOPE,
      },
    };
  };

  app.get('/oauth/authorize', async (c) => {
    const v = await validateAuthorize(c, c.req.query());
    if (!v.ok) return v.response;
    const csrf = randomHex(16);
    const secure = new URL(c.req.url).protocol === 'https:' ? '; Secure' : '';
    const html = renderConsentPage({
      clientName: v.clientName,
      params: v.params,
      csrf,
      workspaceLabel: workspaceId === 'default' ? 'A new private Mapae workspace will be created' : workspaceId,
      redirectHost: new URL(v.params.redirectUri).host,
    });
    return new Response(html, {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        ...CONSENT_SECURITY_HEADERS,
        'Set-Cookie': `${OAUTH_CSRF_COOKIE}=${csrf}; Path=/oauth; HttpOnly; SameSite=Strict; Max-Age=600${secure}`,
      },
    });
  });

  app.post('/oauth/authorize/approve', async (c) => {
    const form = await c.req.parseBody();
    const raw: Record<string, string | undefined> = {};
    for (const [k, v] of Object.entries(form)) {
      if (typeof v === 'string') raw[k] = v;
    }
    const csrfCookie = parseCookie(c.req.header('Cookie'), OAUTH_CSRF_COOKIE, /^[a-f0-9]{32}$/);
    if (!csrfCookie || !timingSafeStringEqual(csrfCookie, raw.csrf_token)) {
      return new Response(renderOAuthErrorPage('Consent form expired or CSRF check failed. Restart the connection.'), {
        status: 403,
        headers: { 'Content-Type': 'text/html; charset=utf-8', ...CONSENT_SECURITY_HEADERS },
      });
    }
    const v = await validateAuthorize(c, { ...raw, response_type: 'code' });
    if (!v.ok) return v.response;
    const origin = resolveOrigin(c.req.url);
    if (raw.action !== 'approve') {
      return c.redirect(
        buildRedirect(v.params.redirectUri, {
          error: 'access_denied',
          error_description: 'The user denied the request',
          state: v.params.state,
          iss: origin,
        }),
        302,
      );
    }
    requireOwnerCredential(c);
    const { code } = await coordinator.createAuthCode({
      clientId: v.params.clientId,
      redirectUri: v.params.redirectUri,
      codeChallenge: v.params.codeChallenge,
      resource: v.params.resource,
      scopes: [OAUTH_SCOPE],
      workspaceId,
      accountLabel: `Mapae workspace ${workspaceId}`,
    });
    store.recordConnectionCall(v.clientName);
    return c.redirect(buildRedirect(v.params.redirectUri, { code, state: v.params.state, iss: origin }), 302);
  });

  app.post('/oauth/token', async (c) => {
    const origin = resolveOrigin(c.req.url);
    const contentType = c.req.header('Content-Type') ?? '';
    let params: Record<string, string> = {};
    try {
      if (contentType.includes('application/json')) {
        const json = (await c.req.json()) as Record<string, unknown>;
        for (const [k, v] of Object.entries(json)) if (typeof v === 'string') params[k] = v;
      } else {
        const form = await c.req.parseBody();
        for (const [k, v] of Object.entries(form)) if (typeof v === 'string') params[k] = v;
      }
    } catch {
      params = {};
    }
    const oauthError = (error: string, description: string, status: 400 | 401 = 400) =>
      c.json({ error, error_description: description }, status, { Pragma: 'no-cache' });

    const clientId = params.client_id ?? '';
    const client = await coordinator.getOAuthClient({ clientId });
    if (!client) return oauthError('invalid_client', 'Unknown client_id', 401);

    let resource: string | null = null;
    if (params.resource !== undefined) {
      resource = normalizeResource(origin, params.resource);
      if (!resource) return oauthError('invalid_target', 'Unknown resource');
    }

    try {
      if (params.grant_type === 'authorization_code') {
        const verifier = params.code_verifier ?? '';
        if (!PKCE_VERIFIER_RE.test(verifier)) return oauthError('invalid_grant', 'code_verifier is required (43-128 chars)');
        const pair = await coordinator.exchangeAuthCode({
          code: params.code ?? '',
          clientId,
          redirectUri: params.redirect_uri ?? '',
          codeVerifierChallenge: await sha256Base64Url(verifier),
          resource,
        });
        const { workspaceId: _ws, ...tokens } = pair;
        return c.json(tokens, 200, { Pragma: 'no-cache' });
      }
      if (params.grant_type === 'refresh_token') {
        const pair = await coordinator.refreshOAuthToken({
          refreshToken: params.refresh_token ?? '',
          clientId,
          resource,
        });
        const { workspaceId: _ws, ...tokens } = pair;
        return c.json(tokens, 200, { Pragma: 'no-cache' });
      }
      return oauthError('unsupported_grant_type', 'Use authorization_code or refresh_token');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'invalid_grant';
      if (msg === 'invalid_target') return oauthError('invalid_target', 'resource does not match the authorized resource');
      return oauthError('invalid_grant', 'Authorization grant is invalid, expired, already used, or PKCE verification failed');
    }
  });

  // Plugin & Commercial AI Assistant Discovery Endpoints (origin-aware)
  app.get('/plugin/SKILL.md', (c) => {
    return new Response(buildSkillMarkdown(resolveOrigin(c.req.url)), {
      status: 200,
      headers: { 'Content-Type': 'text/markdown; charset=utf-8' },
    });
  });

  app.get('/plugin/manifest.json', (c) => {
    return c.json(buildPluginManifest(resolveOrigin(c.req.url)));
  });

  app.get('/plugin/openapi.json', (c) => {
    return c.json(buildOpenApiSpec(resolveOrigin(c.req.url)));
  });

  app.get('/.well-known/ai-plugin.json', (c) => {
    return c.json(buildAiPluginJson(resolveOrigin(c.req.url)));
  });

  // Cloud MCP OAuth discovery (RFC 9728 / 8414) must receive 404 JSON — never SPA HTML 200
  app.all('/.well-known/*', (c) => {
    return c.json({ error: 'not_found' }, 404);
  });

  // Merchant A: ReviewPulse HTTP 402 Paid Data API (strict SKU binding + same-mandate idempotent retry recovery)
  app.get('/merchants/reviewpulse/:sku', async (c) => {
    const sku = c.req.param('sku');
    const matchedItem = DEMO_MERCHANTS.reviewpulse.items.find((item) => item.sku === sku);
    if (!matchedItem) {
      return c.json({ error: 'UNKNOWN_SKU', sku }, 404);
    }

    const proxyToken = c.req.header('X-Mapae-Token');
    const existingOrderId = c.req.query('orderId') ?? c.req.header('X-Mapae-Order-Id');
    const snapBefore = engine.snapshot();

    // Paid HTTP 402 requests MUST reference an existing 402 challenge orderId so network retries can NEVER double-charge
    if (proxyToken && !existingOrderId) {
      return c.json(
        {
          error: 'ORDER_ID_REQUIRED',
          instruction:
            'Request this endpoint without X-Mapae-Token first to obtain a 402 challenge orderId, then retry with X-Mapae-Order-Id and X-Mapae-Token',
        },
        400,
      );
    }

    let quote;
    if (existingOrderId) {
      const existingQuote = snapBefore.quotes[existingOrderId];
      if (!existingQuote) {
        return c.json({ error: 'QUOTE_NOT_FOUND', orderId: existingOrderId }, 404);
      }
      if (existingQuote.merchantId !== 'reviewpulse' || existingQuote.itemSummary !== matchedItem.title) {
        return c.json(
          { error: 'QUOTE_SKU_MISMATCH', orderId: existingOrderId, expectedSku: sku },
          400,
        );
      }
      quote = existingQuote;
    } else {
      quote = await engine.createQuote({ merchantId: 'reviewpulse', sku });
    }

    if (!proxyToken) {
      return c.json(
        {
          error: 'PAYMENT_REQUIRED',
          protocol: 'HSP-x402',
          quote,
          instruction: `Retry with X-Mapae-Token and X-Mapae-Order-Id: ${quote.orderId} or settle via mapae_pay MCP tool`,
        },
        402,
      );
    }

    const payloadData = {
      topPick: 'HomeCraft Low-Noise Humidifier 4.2L',
      rating: 4.8,
      nightNoiseDb: 28.4,
      priceUsd: 100.08,
      priceKrw: 139_000,
    };

    // Idempotent retry recovery: if this exact orderId was already settled by the SAME mandate, return cached receipt + data
    if (existingOrderId && snapBefore.consumedOrders[quote.orderId]) {
      const callerMandateId = snapBefore.tokenToMandate[proxyToken];
      const settledReceipt = snapBefore.receipts.find(
        (r) =>
          r.orderId === quote.orderId &&
          (r.decision === 'settled' || r.decision === 'auto_settled'),
      );
      if (callerMandateId && settledReceipt && settledReceipt.mandateId === callerMandateId) {
        return c.json({
          ok: true,
          idempotentRetry: true,
          sku,
          receipt: settledReceipt,
          data: payloadData,
        });
      }
    }

    const receipt = await engine.payWithProxyToken({ orderId: quote.orderId, proxyToken });
    const m = engine.snapshot().mapaes[receipt.mandateId];
    if (m) store.recordConnectionCall(m.assistantName);
    if (receipt.decision !== 'settled' && receipt.decision !== 'auto_settled') {
      return c.json({ error: receipt.decision, receipt }, 402);
    }

    return c.json({
      ok: true,
      sku,
      receipt,
      data: payloadData,
    });
  });

  // Merchant B: HomeCraft Store HTML Checkout + server-side price mutation hook (SANDBOX only)
  app.get('/merchants/homecraft/checkout', (c) => {
    return c.html(renderPayWithMapaeCheckoutHtml(''));
  });

  app.post('/merchants/homecraft/update-price', async (c) => {
    if (!allowPriceMutationHook) {
      return c.json({ error: 'PRICE_MUTATION_DISABLED' }, 403);
    }
    requireOwnerCredential(c);
    engine.verifyOwnerSession(c.req.header('X-Mapae-Owner-Session'));
    const body = await c.req.json();
    const quote = engine.simulateMerchantPriceChange(String(body.orderId), Number(body.newAmountKrw));
    await coordinator.indexQuote({ workspaceId, quote });
    return c.json({ quote });
  });

  app.onError((err, c) => {
    const msg = err.message || 'INTERNAL_ERROR';
    if (err instanceof CoordinatorError) {
      return c.json({ error: msg }, err.status as 400);
    }
    const status =
      msg === 'OWNER_AUTH_REQUIRED' ||
      msg === 'OWNER_CREDENTIAL_REQUIRED' ||
      msg.startsWith('UNAUTHORIZED')
        ? 401
        : msg === 'PRICE_MUTATION_SANDBOX_ONLY' || msg === 'PRICE_MUTATION_MERCHANT_FORBIDDEN'
          ? 403
          : msg === 'QUOTE_NOT_FOUND' || msg === 'UNKNOWN_SKU'
            ? 404
            : msg === 'OPERATION_IN_FLIGHT'
              ? 409
              : 400;
    return c.json({ error: msg }, status);
  });

  return app;
}

export interface WorkspaceRuntimeConfig {
  network: 'testnet' | 'mainnet';
  mode: SettlementMode;
  hspMcpUrl: string;
  hspAppKey?: string;
  hspAppSecret?: string;
  signerPrivateKey: Hex;
  passVaultSecret: string;
  relayerPrivateKey?: Hex;
  registryAddress: string | null;
  mirrorAddress: string | null;
  enforceOwnerCookie: boolean;
  allowPriceMutationHook: boolean;
  coordinator: CoordinatorApi;
  issueTxVerifier?: IssueTxVerifier;
  depositTxVerifier?: DepositTxVerifier;
  onchainBalanceReader?: OnchainBalanceReader;
  liveHspFactory?: LiveHspAdapterFactory;
}

export interface WorkspaceRuntime {
  engine: MapaeEngine;
  workspaceStore: WorkspaceStore;
  app: Hono;
}

/** Resolve persisted (or fresh) engine + workspace states exactly like the production Signer DO. */
export function prepareWorkspaceStates(
  mode: SettlementMode,
  persistedEngine: MapaeEngineState | undefined,
  persistedWorkspace: WorkspaceStoreState | undefined,
  bootstrapOwnerSecret?: string,
  network: 'mainnet' | 'testnet' = 'mainnet',
): { engineState: MapaeEngineState; workspaceState: WorkspaceStoreState; needsPersist: boolean } {
  let engineState = persistedEngine;
  let workspaceState = persistedWorkspace;
  let needsPersist = false;
  if (!engineState || !workspaceState) {
    // Clean by default in BOTH Sandbox and LIVE: zero fake connected assistants, zero fake spend!
    // Users/judges can opt in to the Sandbox sample dataset via POST /api/v1/workspace/sample.
    engineState = engineState ?? createEmptyState();
    workspaceState = workspaceState ?? createEmptyWorkspaceStoreState(mode === 'LIVE' ? 'LIVE' : 'SANDBOX', network);
    needsPersist = true;
  }
  if (!workspaceState.ownerCookieSecret) {
    workspaceState.ownerCookieSecret = bootstrapOwnerSecret ?? `ownc_${randomHex(16)}`;
    needsPersist = true;
  }
  return { engineState, workspaceState, needsPersist };
}

/** Build one per-workspace runtime (engine + wallet policy hooks + Hono app). Shared by the DO and the Vitest cluster. */
export function createWorkspaceRuntime(
  cfg: WorkspaceRuntimeConfig,
  workspaceId: string,
  engineState: MapaeEngineState,
  workspaceState: WorkspaceStoreState,
): WorkspaceRuntime {
  const chainId = cfg.network === 'mainnet' ? CHAINS.hskMainnet.chainId : CHAINS.hskTestnet.chainId;
  const hsp = new HspAdapter({
    mode: cfg.mode,
    mcpUrl: cfg.hspMcpUrl,
    appKey: cfg.hspAppKey,
    appSecret: cfg.hspAppSecret,
    signerPrivateKey: cfg.signerPrivateKey,
    chainId,
  });
  const wsStore = new WorkspaceStore(workspaceState);
  const engine = new MapaeEngine(
    hsp,
    engineState,
    {
      reservePayment: ({ mandateId, quote, amountUsd }) =>
        wsStore.reserveWalletPayment(mandateId, quote.merchantId, quote.merchantName, quote.category, amountUsd),
      commitPayment: ({ mandateId, reservedUsd, settledUsd }) =>
        wsStore.commitWalletPayment(mandateId, reservedUsd, settledUsd),
      releasePayment: ({ mandateId, reservedUsd }) => wsStore.releaseWalletPayment(mandateId, reservedUsd),
    },
    { passVaultSecret: cfg.passVaultSecret },
  );
  const app = createAppWithEngine(engine, cfg.network, {
    workspaceStore: wsStore,
    workspaceId,
    registryAddress: cfg.registryAddress,
    mirrorAddress: cfg.mirrorAddress,
    enforceOwnerCookie: cfg.enforceOwnerCookie,
    allowPriceMutationHook: cfg.allowPriceMutationHook,
    coordinator: cfg.coordinator,
    issueTxVerifier: cfg.issueTxVerifier,
    depositTxVerifier: cfg.depositTxVerifier,
    onchainBalanceReader: cfg.onchainBalanceReader,
    liveHspFactory: cfg.liveHspFactory,
    hspMcpUrl: cfg.hspMcpUrl,
    hspAppKey: cfg.hspAppKey,
    hspAppSecret: cfg.hspAppSecret,
    relayerPrivateKey: cfg.relayerPrivateKey,
  });
  return { engine, workspaceStore: wsStore, app };
}

export function derivePassVaultSecret(env: Pick<WorkerEnv, 'MAPAE_PASS_VAULT_SECRET' | 'HSP_SIGNER_PRIVATE_KEY'>): string {
  if (env.MAPAE_PASS_VAULT_SECRET) return env.MAPAE_PASS_VAULT_SECRET;
  return deterministicBytes32(`mapae-pass-vault:v1:${env.HSP_SIGNER_PRIVATE_KEY ?? SANDBOX_FALLBACK_KEY}`);
}

function runtimeConfigFromEnv(env: WorkerEnv, coordinator: CoordinatorApi): WorkspaceRuntimeConfig {
  const network = env.MAPAE_NETWORK === 'mainnet' ? 'mainnet' : 'testnet';
  const mode: SettlementMode = env.HSP_MODE === 'live' ? 'LIVE' : 'SANDBOX';
  return {
    network,
    mode,
    hspMcpUrl: env.HSP_MCP_URL ?? 'https://mcp-qa.hashkeymerchant.com/',
    hspAppKey: env.HSP_APP_KEY,
    hspAppSecret: env.HSP_APP_SECRET,
    signerPrivateKey: (env.HSP_SIGNER_PRIVATE_KEY as Hex | undefined) ?? SANDBOX_FALLBACK_KEY,
    passVaultSecret: derivePassVaultSecret(env),
    relayerPrivateKey:
      typeof env.MAPAE_RELAYER_PRIVATE_KEY === 'string' && /^0x[0-9a-fA-F]{64}$/.test(env.MAPAE_RELAYER_PRIVATE_KEY.trim())
        ? (env.MAPAE_RELAYER_PRIVATE_KEY.trim() as Hex)
        : undefined,
    registryAddress: env.MAPAE_REGISTRY_ADDRESS ?? null,
    mirrorAddress: env.MAPAE_MIRROR_ADDRESS ?? null,
    enforceOwnerCookie: true,
    allowPriceMutationHook: env.ENABLE_TEST_PRICE_MUTATION === 'true',
    coordinator,
  };
}

/**
 * Isolated Signer & Policy Durable Object (Per-Workspace Credential Proxy boundary on Cloudflare Workers).
 * Namespaces storage by (mode, network) and NEVER seeds sandbox fixtures in LIVE mode.
 * The singleton instance named `global:coordinator:v2` additionally serves Global Coordinator RPC
 * (X-Mapae-Coordinator: 1) from its own storage — same class, same binding, zero DO migrations.
 */
export class MapaeSignerDO implements DurableObject {
  private readonly state: DurableObjectState;
  private readonly env: WorkerEnv;
  private engine: MapaeEngine | null = null;
  private workspaceStore: WorkspaceStore | null = null;
  private app: Hono | null = null;
  private storagePrefix = '';
  private coordinator: MapaeCoordinator | null = null;

  constructor(state: DurableObjectState, env: WorkerEnv) {
    this.state = state;
    this.env = env;
  }

  private async ensureInitialized(
    workspaceId: string,
    bootstrapOwnerSecret?: string,
  ): Promise<WorkspaceRuntime> {
    if (this.engine && this.workspaceStore && this.app) {
      return { engine: this.engine, workspaceStore: this.workspaceStore, app: this.app };
    }

    await this.state.blockConcurrencyWhile(async () => {
      if (this.engine && this.workspaceStore && this.app) return;

      const network = this.env.MAPAE_NETWORK === 'mainnet' ? 'mainnet' : 'testnet';
      const mode: SettlementMode = this.env.HSP_MODE === 'live' ? 'LIVE' : 'SANDBOX';
      this.storagePrefix = `${mode}:${network}:`;

      if (mode === 'LIVE' && !this.env.HSP_SIGNER_PRIVATE_KEY) {
        throw new Error('HSP_SIGNER_PRIVATE_KEY is required in LIVE mode (fail-closed)');
      }

      const engineKey = `${this.storagePrefix}engine_state`;
      const wsKey = `${this.storagePrefix}workspace_state`;

      const prepared = prepareWorkspaceStates(
        mode,
        await this.state.storage.get<MapaeEngineState>(engineKey),
        await this.state.storage.get<WorkspaceStoreState>(wsKey),
        bootstrapOwnerSecret,
        network,
      );

      if (prepared.needsPersist) {
        await Promise.all([
          this.state.storage.put(engineKey, prepared.engineState),
          this.state.storage.put(wsKey, prepared.workspaceState),
        ]);
      }

      const coordinatorClient = this.env.MAPAE_SIGNER
        ? createDurableCoordinatorClient(this.env.MAPAE_SIGNER)
        : createMemoryCoordinator();
      const runtime = createWorkspaceRuntime(
        runtimeConfigFromEnv(this.env, coordinatorClient),
        workspaceId,
        prepared.engineState,
        prepared.workspaceState,
      );
      this.workspaceStore = runtime.workspaceStore;
      this.engine = runtime.engine;
      this.app = runtime.app;
    });

    return { engine: this.engine!, workspaceStore: this.workspaceStore!, app: this.app! };
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get(COORDINATOR_HEADER) === '1') {
      if (!this.coordinator) {
        this.coordinator = new MapaeCoordinator(new DurableCoordinatorStorage(this.state.storage));
      }
      return handleCoordinatorRpc(this.coordinator, request);
    }

    const workspaceId = request.headers.get(INTERNAL_WS_HEADER) || 'default';
    const bootstrapOwnerSecret = request.headers.get(INTERNAL_BOOTSTRAP_OWNER_HEADER) || undefined;
    const { engine, workspaceStore, app } = await this.ensureInitialized(
      workspaceId,
      bootstrapOwnerSecret,
    );
    const response = await app.fetch(request);

    const engineDirty = engine.consumeDirtyFlag();
    const workspaceDirty = workspaceStore.consumeDirtyFlag();
    if (engineDirty || workspaceDirty) {
      const writes: Promise<void>[] = [];
      if (engineDirty) {
        writes.push(this.state.storage.put(`${this.storagePrefix}engine_state`, engine.snapshot()));
      }
      if (workspaceDirty) {
        writes.push(this.state.storage.put(`${this.storagePrefix}workspace_state`, workspaceStore.snapshot()));
      }
      await Promise.all(writes);
    }
    return response;
  }
}

export function workspaceDoName(env: WorkerEnv, workspaceId: string): string {
  const modeTag = env.HSP_MODE === 'live' ? 'LIVE' : 'SANDBOX';
  const netTag = env.MAPAE_NETWORK === 'mainnet' ? 'mainnet' : 'testnet';
  return `${modeTag}:${netTag}:${workspaceId}`;
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    if (env.MAPAE_SIGNER) {
      const ns = env.MAPAE_SIGNER;
      const res = await handleGatewayRequest(request, {
        coordinator: createDurableCoordinatorClient(ns),
        forward: (workspaceId, forwardedRequest, bootstrapOwnerSecret) => {
          const stub = ns.get(ns.idFromName(workspaceDoName(env, workspaceId)));
          const headers = new Headers(forwardedRequest.headers);
          // Internal routing headers are always (re)written by the gateway, never trusted from clients
          headers.delete(INTERNAL_WS_HEADER);
          headers.delete(INTERNAL_BOOTSTRAP_OWNER_HEADER);
          headers.delete(COORDINATOR_HEADER);
          headers.set(INTERNAL_WS_HEADER, workspaceId);
          if (bootstrapOwnerSecret) headers.set(INTERNAL_BOOTSTRAP_OWNER_HEADER, bootstrapOwnerSecret);
          return stub.fetch(new Request(forwardedRequest, { headers }));
        },
      });
      if (res) return res;
    }

    if (env.ASSETS) {
      return withSecurityHeaders(await env.ASSETS.fetch(request), request.url);
    }

    return withSecurityHeaders(
      new Response('Mapae Worker running. Mount /api/v1/health or /mcp.', { status: 200 }),
      request.url,
    );
  },
};
