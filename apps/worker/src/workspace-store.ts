import {
  CHAINS,
  KRW_PER_USDC,
  krwToUsdcMicros,
  type MapaeAuthorityStatus,
  type MapaePublicView,
  type MapaeRecord,
  type PaymentReceipt,
} from '@mapae/shared';
import { generateProxyToken } from './crypto.js';
import type { MapaeEngine, MapaeEngineState } from './engine.js';
import { createEmptyState } from './engine.js';
import { DEMO_MERCHANTS } from './merchants.js';

export type PaymentRailKind =
  | 'HSP Stablecoin'
  | 'EIP-3009 Gasless'
  | 'HTTP 402'
  | 'Standing Mandate'
  | 'Chainlink CCIP';

export interface WorkspaceWallet {
  id: string;
  label: string;
  kind: 'EOA' | 'Safe Multisig' | 'Session Vault';
  address: string;
  chainName: string;
  chainId: number;
  asset: 'USDC' | 'USDT' | 'HSK';
  balanceUsd: number;
  reservedUsd: number;
  /** Portion of balanceUsd backed by server-verified on-chain ERC-20 USDC Transfer receipts */
  verifiedOnchainDepositUsd?: number;
  lastDepositTxHash?: string;
  lastDepositChainId?: number;
  lastDepositSender?: string;
  supportedRails: PaymentRailKind[];
  connected: boolean;
}

export interface WorkspaceRailMetric {
  id: string;
  rail: PaymentRailKind;
  protocolLayer: 'HSP API' | 'HSP Gateway' | 'Payment Mandate' | 'MCP' | 'Chainlink CCIP';
  volumeUsd: number;
  calls: number;
  p50LatencyMs: number;
  successRate: number;
  status: 'Active' | 'Standby';
  sparkline: number[];
}

export interface WorkspaceConnection {
  id: string;
  name: string;
  vendor: string;
  surface: 'Remote MCP' | 'Plugin + SKILL' | 'REST OpenAPI' | 'Browser Pay' | 'Local npx';
  status: 'Connected' | 'Ready';
  tokenPreview: string | null;
  activePasses?: number;
  calls24h: number;
  lastCallAt: string;
  scopes: string[];
  configSnippet: string;
}

export interface WorkspaceHspStep {
  step:
    | 'create_order'
    | 'get_order'
    | 'prepare_payment'
    | 'eip712_sign'
    | 'finalize_payment'
    | 'submit_payment'
    | 'query_payment';
  status: 'ok' | 'blocked' | 'pending';
  latencyMs: number;
  detail: string;
}

export interface WorkspaceMandate {
  id: string;
  shortId: string;
  parentId: string | null;
  assistantId: string;
  assistantName: string;
  mission: string;
  walletId: string;
  capUsd: number;
  spentUsd: number;
  reservedUsd: number;
  allowedMerchants: string[];
  categories: string[];
  driftBps: number;
  expiresAt: string;
  createdAt: string;
  status: 'pending' | 'active' | 'closed' | 'revoked' | 'expired';
  proxyTokenPreview: string | null;
  hskTxHash: string | null;
  ccipMessageId: string | null;
  ccipDestinations: Array<{
    chain: string;
    /** `simulated` = SANDBOX revoke (no CCIP message sent); `mirrored` only for a real propagated message */
    status: 'none' | 'in_transit' | 'mirrored' | 'simulated';
  }>;
  disposablePassAddress?: string | null;
  requestId?: string | null;
  hskIssueTxHash?: string | null;
  ownerWalletAddress?: string | null;
  /** Non-custodial authority lifecycle (no owner funds are ever held or moved by Mapae) */
  authorityStatus?: MapaeAuthorityStatus;
  /** Unused cap authority (USD) released & sealed at close / revoke (0 while pending / active) */
  releasedAuthorityUsd?: number;
  hskIssueTxVerified?: boolean;
  /** Data provenance: 'real' = created by owner/assistant; 'sample' = opt-in Sandbox demo dataset */
  origin?: 'real' | 'sample';
}

export interface WorkspaceActivity {
  id: string;
  occurredAt: string;
  relativeTime: string;
  mandateId: string;
  assistantId: string;
  assistantName: string;
  merchant: string;
  category: 'Data API' | 'Commerce' | 'Cloud' | 'Subscriptions';
  item: string;
  rail: PaymentRailKind;
  asset: 'USDC' | 'USDT';
  amountUsd: number;
  quotedUsd: number;
  outcome: 'settled' | 'auto_settled' | 'held_drift' | 'blocked_cap' | 'blocked_revoked' | 'blocked_policy';
  env: 'Live' | 'Sandbox';
  orderId: string;
  eip712Digest: string | null;
  settlementTx: string | null;
  settlementChainId?: number | null;
  hspFlowId?: string | null;
  hskAnchorTx: string | null;
  reason: string;
  hspSteps: WorkspaceHspStep[];
  /** Data provenance: 'real' = created by owner/assistant; 'sample' = opt-in Sandbox demo dataset */
  origin?: 'real' | 'sample';
}

export interface WorkspaceMandateMeta {
  shortId: string;
  assistantId: string;
  walletId: string;
  allowedMerchants: string[];
  categories: string[];
  reservedUsd: number;
  expiresLabel?: string;
}

/** Backfill for workspaces persisted before `createdAt` existed (keeps pre-existing owners valid). */
export const LEGACY_WORKSPACE_CREATED_AT = '2020-01-01T00:00:00.000Z';

export interface LiveOnchainChainBalance {
  chainId: number;
  name: string;
  shortName: string;
  hspNetwork: string;
  usdcAddress: string;
  explorerUrl: string;
  balanceMicros: string;
  balanceUsd: number;
  gaslessEip3009: boolean;
  minOrderUsd: number;
  rpcOk: boolean;
}

export interface WorkspaceStoreState {
  seeded: boolean;
  workspaceRevision: number;
  ownerCookieSecret?: string;
  /** ISO time this owner workspace was first created (never changed by reset) */
  createdAt?: string;
  /** true once a 1-time wallet SIWE (EIP-191) signature was verified for this workspace */
  walletSiweBound?: boolean;
  /** Bound owner EOA address recorded from 1-time SIWE verification */
  ownerWalletAddress?: string;
  /** Last RPC-verified real on-chain USDC balances held by this workspace's isolated Vault EOA */
  liveOnchainBalances?: LiveOnchainChainBalance[];
  liveOnchainCheckedAt?: string;
  wallets: WorkspaceWallet[];
  railStatuses: Record<string, 'Active' | 'Standby'>;
  mandateMeta: Record<string, WorkspaceMandateMeta>;
  resolvedSeedOrders: Record<string, boolean>;
  connectionExtraCalls: Record<string, { calls: number; lastCallIso: string }>;
  /** Real per-call ISO timestamps recorded from actual MCP / API assistant invocations */
  connectionCallTimestamps?: Record<string, string[]>;
}

export interface WorkspaceOnchainInfo {
  network: 'testnet' | 'mainnet';
  chainId: number;
  chainName: string;
  explorerUrl: string;
  ccipRouter: string;
  registryAddress: string | null;
  mirrorAddress: string | null;
}

export interface WorkspaceSnapshotPayload {
  workspaceId: string;
  revision: number;
  workspaceName: string;
  env: 'Live' | 'Sandbox';
  networkLabel: string;
  /** true when the workspace shows seeded SANDBOX sample data (never true in LIVE mode) */
  isSampleData: boolean;
  updatedAt: string;
  monthlyBudgetUsd: number;
  /** Exact remaining USD allowance currently spendable across active passes (capped by connected pool balance) */
  availablePassAllowanceUsd: number;
  /** Exact count of currently active passes */
  activePassCount: number;
  /** Exact count of pending pass approvals waiting for owner decision */
  pendingApprovalCount: number;
  /** Exact count of held price-drift orders waiting for owner decision */
  heldDriftCount: number;
  /** Bound owner EOA address when verified via 1-time SIWE sign-in */
  ownerWalletAddress?: string | null;
  walletSiweBound?: boolean;
  /** Dedicated per-workspace on-chain Vault EVM address (holds real testnet USDC for live gasless EIP-3009 settlement) */
  workspaceVaultAddress?: string;
  /** Live RPC-verified real on-chain USDC balances across supported EIP-3009 chains */
  liveOnchainBalances?: LiveOnchainChainBalance[];
  liveOnchainTotalUsd?: number;
  liveOnchainCheckedAt?: string | null;
  dailySpend: Array<{
    date: string;
    label: string;
    settledUsd: number;
    prevSettledUsd: number;
    calls: number;
    blocked: number;
    isPartial?: boolean;
  }>;
  heatmapDays: Array<{ short: string; day: string; iso: string }>;
  heatmapRows: Array<{
    assistant: string;
    cells: Array<{
      day: string;
      utilizationPct: number;
      spentUsd: number;
      capUsd: number;
      flagged: boolean;
    }>;
  }>;
  wallets: WorkspaceWallet[];
  rails: WorkspaceRailMetric[];
  connections: WorkspaceConnection[];
  mandates: WorkspaceMandate[];
  activities: WorkspaceActivity[];
  onchain: WorkspaceOnchainInfo;
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const SHORT_WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'] as const;
const PREV_DAY_SPEND = [118.0, 162.5, 145.0, 174.0, 158.2, 204.8, 138.4] as const;

const CANONICAL_IDS = {
  claudeHumidifier: '0x94a1f82e3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c40001',
  manusDelegated: '0x94a1f82e3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c40002',
  openaiRpc: '0x94a1f82e3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c40003',
  perplexityPending: '0x94a1f82e3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c40004',
  grokRevoked: '0x94a1f82e3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c40005',
} as const;

export const CANONICAL_SAMPLE_IDS = new Set<string>(Object.values(CANONICAL_IDS));

interface ConnectionTemplate {
  id: string;
  name: string;
  vendor: string;
  surface: WorkspaceConnection['surface'];
  scopes: string[];
  buildSnippet: (origin: string) => string;
}

const CONNECTION_TEMPLATES: readonly ConnectionTemplate[] = [
  {
    id: 'conn-claude-duet',
    name: 'Claude Duet',
    vendor: 'Anthropic',
    surface: 'Remote MCP',
    scopes: ['Commerce', 'Data API'],
    buildSnippet: (origin) =>
      `"mcpServers": {\n  "mapae": {\n    "type": "http",\n    "url": "${origin}/mcp"\n  }\n}`,
  },
  {
    id: 'conn-openai-dots',
    name: 'OpenAI dots',
    vendor: 'OpenAI',
    surface: 'Remote MCP',
    scopes: ['Cloud', 'Data API'],
    buildSnippet: (origin) =>
      `"mcpServers": {\n  "mapae": {\n    "type": "http",\n    "url": "${origin}/mcp"\n  }\n}`,
  },
  {
    id: 'conn-perplexity-computer',
    name: 'Perplexity Computer',
    vendor: 'Perplexity',
    surface: 'Plugin + SKILL',
    scopes: ['Cloud', 'Data API'],
    buildSnippet: (origin) => `MCP Endpoint: ${origin}/mcp\nSkill URL: ${origin}/plugin/SKILL.md`,
  },
  {
    id: 'conn-gemini-spark',
    name: 'Gemini Spark',
    vendor: 'Google',
    surface: 'Browser Pay',
    scopes: ['Commerce', 'Data API'],
    buildSnippet: (origin) =>
      `<button data-mapae-merchant="homecraft" data-mapae-sku="hc-mist-400" data-mapae-endpoint="${origin}">\n  Pay with Mapae\n</button>`,
  },
  {
    id: 'conn-grok-bot',
    name: 'Grok Bot',
    vendor: 'xAI',
    surface: 'Remote MCP',
    scopes: ['Data API', 'Commerce'],
    buildSnippet: (origin) => `MCP Endpoint: ${origin}/mcp\nSkill URL: ${origin}/plugin/SKILL.md`,
  },
  {
    id: 'conn-meta-muse',
    name: 'Meta Muse',
    vendor: 'Meta',
    surface: 'Browser Pay',
    scopes: ['Commerce', 'Subscriptions'],
    buildSnippet: (origin) => `MCP Endpoint: ${origin}/mcp\nOpenAPI: ${origin}/plugin/openapi.json`,
  },
  {
    id: 'conn-pickle',
    name: 'Pickle',
    vendor: 'Pickle',
    surface: 'Plugin + SKILL',
    scopes: ['Commerce', 'Data API'],
    buildSnippet: (origin) => `Skill URL: ${origin}/plugin/SKILL.md\nManifest: ${origin}/plugin/manifest.json`,
  },
  {
    id: 'conn-manus-cue',
    name: 'Manus Cue',
    vendor: 'Manus',
    surface: 'REST OpenAPI',
    scopes: ['Data API', 'Commerce'],
    buildSnippet: (origin) =>
      `curl -X POST ${origin}/api/v1/mapae \\\n  -H "Content-Type: application/json" \\\n  -d '{"assistantName":"Manus Cue","task":"Research lookups","capUsd":25}'`,
  },
  {
    id: 'conn-cursor',
    name: 'Cursor',
    vendor: 'Anysphere',
    surface: 'Local npx',
    scopes: ['Cloud', 'Data API'],
    buildSnippet: (origin) =>
      `"mcpServers": {\n  "mapae": {\n    "command": "npx",\n    "args": ["-y", "mapae-mcp"],\n    "env": { "MAPAE_MCP_URL": "${origin}/mcp" }\n  }\n}`,
  },
  {
    id: 'conn-claude-code',
    name: 'Claude Code',
    vendor: 'Anthropic',
    surface: 'Plugin + SKILL',
    scopes: ['Cloud', 'Data API'],
    buildSnippet: (origin) =>
      `claude mcp add --transport http mapae ${origin}/mcp\n# Skill: ${origin}/plugin/SKILL.md`,
  },
];

const BASE_RAIL_CONFIGS: readonly Omit<WorkspaceRailMetric, 'volumeUsd' | 'calls' | 'successRate' | 'sparkline' | 'status'>[] = [
  { id: 'rail-hsp', rail: 'HSP Stablecoin', protocolLayer: 'HSP Gateway', p50LatencyMs: 310 },
  { id: 'rail-3009', rail: 'EIP-3009 Gasless', protocolLayer: 'HSP API', p50LatencyMs: 240 },
  { id: 'rail-402', rail: 'HTTP 402', protocolLayer: 'MCP', p50LatencyMs: 95 },
  { id: 'rail-standing', rail: 'Standing Mandate', protocolLayer: 'Payment Mandate', p50LatencyMs: 280 },
  { id: 'rail-ccip', rail: 'Chainlink CCIP', protocolLayer: 'Chainlink CCIP', p50LatencyMs: 1420 },
];

export function createInitialWallets(
  network: 'mainnet' | 'testnet' = 'mainnet',
  includeSamplePools = false,
): WorkspaceWallet[] {
  const hskChainId = network === 'mainnet' ? 177 : 133;
  if (!includeSamplePools) {
    return [
      {
        id: 'w-safe-hsk',
        label: 'Mapae Vault',
        kind: 'Session Vault',
        address: '0x5F2B9B6f3274396698cD533c20002158D9bB95e8',
        chainName: 'Ethereum Sepolia · HSK 177',
        chainId: hskChainId,
        asset: 'USDC',
        balanceUsd: 2000.0,
        reservedUsd: 0,
        verifiedOnchainDepositUsd: 0,
        supportedRails: ['HSP Stablecoin', 'EIP-3009 Gasless', 'HTTP 402', 'Standing Mandate', 'Chainlink CCIP'],
        connected: true,
      },
      {
        id: 'w-base-reserve',
        label: 'Reserve Vault',
        kind: 'Session Vault',
        address: '0x5F2B9B6f3274396698cD533c20002158D9bB95e8',
        chainName: 'Base Sepolia',
        chainId: 84532,
        asset: 'USDC',
        balanceUsd: 2150.0,
        reservedUsd: 0,
        verifiedOnchainDepositUsd: 0,
        supportedRails: ['EIP-3009 Gasless', 'Chainlink CCIP'],
        connected: false,
      },
    ];
  }
  return [
    {
      id: 'w-safe-hsk',
      label: 'Treasury Safe 2/3',
      kind: 'Safe Multisig',
      address: '0x8432…0b00',
      chainName: 'HashKey Chain',
      chainId: hskChainId,
      asset: 'USDC',
      balanceUsd: 4820.5,
      reservedUsd: 640.0,
      supportedRails: ['HSP Stablecoin', 'EIP-3009 Gasless', 'Standing Mandate', 'Chainlink CCIP'],
      connected: true,
    },
    {
      id: 'w-session-hsk',
      label: 'Agent Session Vault',
      kind: 'Session Vault',
      address: '0x7099…79C8',
      chainName: 'HashKey Chain',
      chainId: hskChainId,
      asset: 'USDT',
      balanceUsd: 1290.0,
      reservedUsd: 248.0,
      supportedRails: ['HSP Stablecoin', 'HTTP 402', 'Standing Mandate'],
      connected: true,
    },
    {
      id: 'w-eoa-sepolia',
      label: 'Operations EOA',
      kind: 'EOA',
      address: '0x3C44…93BC',
      chainName: 'Ethereum Sepolia',
      chainId: 11155111,
      asset: 'USDC',
      balanceUsd: 842.15,
      reservedUsd: 108.0,
      supportedRails: ['HSP Stablecoin', 'EIP-3009 Gasless', 'Chainlink CCIP'],
      connected: true,
    },
    {
      id: 'w-base-reserve',
      label: 'Base Settlement Pool',
      kind: 'Safe Multisig',
      address: '0x90F7…b906',
      chainName: 'Base Sepolia',
      chainId: 84532,
      asset: 'USDC',
      balanceUsd: 2150.0,
      reservedUsd: 0,
      supportedRails: ['EIP-3009 Gasless', 'Chainlink CCIP'],
      connected: false,
    },
  ];
}

export function createEmptyWorkspaceStoreState(
  mode: 'SANDBOX' | 'LIVE' = 'SANDBOX',
  network: 'mainnet' | 'testnet' = 'mainnet',
): WorkspaceStoreState {
  const wallets =
    mode === 'LIVE'
      ? createInitialWallets(network, false).map((w) => ({ ...w, balanceUsd: 0, reservedUsd: 0, connected: false }))
      : createInitialWallets(network, false);
  return {
    seeded: false,
    workspaceRevision: 1,
    createdAt: new Date().toISOString(),
    walletSiweBound: false,
    wallets,
    railStatuses: {
      'rail-hsp': 'Active',
      'rail-3009': 'Active',
      'rail-402': 'Active',
      'rail-standing': 'Active',
      'rail-ccip': 'Active',
    },
    mandateMeta: {},
    resolvedSeedOrders: {},
    connectionExtraCalls: {},
    connectionCallTimestamps: {},
  };
}

function buildHspSteps(orderId: string, amountUsd: number, asset: string, digest: string): WorkspaceHspStep[] {
  const shortDigest = `${digest.slice(0, 6)}…${digest.slice(-4)}`;
  return [
    { step: 'create_order', status: 'ok', latencyMs: 42, detail: `${orderId} · $${amountUsd.toFixed(2)} ${asset}` },
    { step: 'get_order', status: 'ok', latencyMs: 38, detail: 'payTo 0xca32…d139 · 0 bps drift' },
    { step: 'prepare_payment', status: 'ok', latencyMs: 29, detail: 'AP2 PaymentMandate · validBefore +15m' },
    { step: 'eip712_sign', status: 'ok', latencyMs: 18, detail: `Isolated Signer DO · ${shortDigest}` },
    { step: 'finalize_payment', status: 'ok', latencyMs: 61, detail: 'Mandate bound on HSP Gateway' },
    { step: 'submit_payment', status: 'ok', latencyMs: 114, detail: 'EIP-3009 transferWithAuthorization' },
    { step: 'query_payment', status: 'ok', latencyMs: 52, detail: 'simulated-finalized (sandbox sample · not anchored on-chain)' },
  ];
}

interface RollingDay {
  date: string;
  label: string;
  short: string;
  day: string;
  prevSettledUsd: number;
  isPartial?: boolean;
}

function buildRollingDays(now = new Date()): RollingDay[] {
  const todayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const days: RollingDay[] = [];
  for (let offset = 6; offset >= 0; offset -= 1) {
    const d = new Date(todayUtc.getTime() - offset * 86_400_000);
    const iso = d.toISOString().slice(0, 10);
    const mon = SHORT_MONTHS[d.getUTCMonth()];
    const dayNum = d.getUTCDate();
    const wk = SHORT_WEEKDAYS[d.getUTCDay()];
    days.push({
      date: iso,
      label: `${mon} ${dayNum}`,
      short: wk,
      day: String(dayNum),
      prevSettledUsd: PREV_DAY_SPEND[6 - offset],
      isPartial: offset === 0 ? true : undefined,
    });
  }
  return days;
}

function isoAtDayOffset(days: RollingDay[], offsetFromToday: number, hhmmss: string): string {
  const idx = Math.max(0, Math.min(days.length - 1, days.length - 1 - offsetFromToday));
  return `${days[idx].date}T${hhmmss}Z`;
}

/** Honest relabel for seeded sample rows: no fake tx hashes, reasons explicitly marked as sandbox samples. */
function toHonestSampleActivity(a: WorkspaceActivity): WorkspaceActivity {
  const reason = a.reason
    .replace(/\s*·\s*HSK anchored/gi, '')
    .replace(/\s*·\s*Mirrored on Sepolia/gi, ' · CCIP simulated');
  return {
    ...a,
    origin: 'sample',
    settlementTx: null,
    hskAnchorTx: null,
    reason: /\(sandbox sample\)$/.test(reason) ? reason : `${reason} (sandbox sample)`,
  };
}

function buildSeededActivities(days: RollingDay[], envTag: 'Live' | 'Sandbox'): WorkspaceActivity[] {
  return buildRawSeededActivities(days, envTag).map(toHonestSampleActivity);
}

function buildRawSeededActivities(days: RollingDay[], envTag: 'Live' | 'Sandbox'): WorkspaceActivity[] {
  const mk = (
    offset: number,
    hhmmss: string,
    relativeTime: string,
    base: Omit<WorkspaceActivity, 'occurredAt' | 'relativeTime' | 'env' | 'hspSteps'> & {
      hspSteps?: WorkspaceHspStep[];
    },
  ): WorkspaceActivity => ({
    ...base,
    occurredAt: isoAtDayOffset(days, offset, hhmmss),
    relativeTime,
    env: envTag,
    hspSteps:
      base.hspSteps ??
      (base.eip712Digest ? buildHspSteps(base.orderId, base.amountUsd, base.asset, base.eip712Digest) : []),
  });

  return [
    // Today (offset 0)
    mk(0, '00:22:10', '2m ago', {
      id: 'act-101',
      mandateId: CANONICAL_IDS.claudeHumidifier,
      assistantId: 'conn-claude-duet',
      assistantName: 'Claude Duet',
      merchant: 'HomeCraft Store',
      category: 'Commerce',
      item: 'Replacement Filter 2-Pack',
      rail: 'HSP Stablecoin',
      asset: 'USDC',
      amountUsd: 23.04,
      quotedUsd: 23.04,
      outcome: 'blocked_cap',
      orderId: 'ord_hsp_94a2c',
      eip712Digest: null,
      settlementTx: null,
      hskAnchorTx: null,
      reason: 'ExceedsMapaeCap · $7.83 remaining',
      hspSteps: [
        { step: 'create_order', status: 'ok', latencyMs: 36, detail: 'ord_hsp_94a2c · $23.04 USDC' },
        { step: 'get_order', status: 'blocked', latencyMs: 12, detail: 'ExceedsMapaeCap ($100.17 + $23.04 > $108.00)' },
      ],
    }),
    mk(0, '00:20:42', '4m ago', {
      id: 'act-102',
      mandateId: CANONICAL_IDS.claudeHumidifier,
      assistantId: 'conn-claude-duet',
      assistantName: 'Claude Duet',
      merchant: 'HomeCraft Store',
      category: 'Commerce',
      item: 'HomeCraft Low-Noise Humidifier 4.2L',
      rail: 'HSP Stablecoin',
      asset: 'USDC',
      amountUsd: 100.08,
      quotedUsd: 100.08,
      outcome: 'settled',
      orderId: 'ord_hsp_94a1f',
      eip712Digest: '0x9f3b8c2a10d4e5f678901234567890abcdef1234567890abcdef1234567841e2',
      settlementTx: '0x9aa8df91e8bcf1c87478b1abecfc9488b7ae69d358e211223344556677889900',
      hskAnchorTx: '0x62d046f09aa8df91e8bcf1c87478b1abecfc9488b7ae69d358e2000111223344',
      reason: 'Settled via HSP · HSK anchored',
    }),
    mk(0, '00:19:15', '5m ago', {
      id: 'act-103',
      mandateId: CANONICAL_IDS.manusDelegated,
      assistantId: 'conn-manus-cue',
      assistantName: 'Manus Cue',
      merchant: 'ReviewPulse API',
      category: 'Data API',
      item: '3 metered lookups (reviews, dB bench, filter TCO)',
      rail: 'HTTP 402',
      asset: 'USDC',
      amountUsd: 0.09,
      quotedUsd: 0.09,
      outcome: 'auto_settled',
      orderId: 'ord_402_batch3',
      eip712Digest: '0x4a118c2a10d4e5f678901234567890abcdef1234567890abcdef123456780099',
      settlementTx: '0x11c8df91e8bcf1c87478b1abecfc9488b7ae69d358e211223344556677881122',
      hskAnchorTx: '0x22d046f09aa8df91e8bcf1c87478b1abecfc9488b7ae69d358e2000111222233',
      reason: 'Auto-settled within delegated cap',
    }),
    mk(0, '00:12:00', '32m ago', {
      id: 'act-104',
      mandateId: CANONICAL_IDS.openaiRpc,
      assistantId: 'conn-openai-dots',
      assistantName: 'OpenAI dots',
      merchant: 'dRPC Gateway',
      category: 'Cloud',
      item: 'Dedicated Trace Add-on (Burst)',
      rail: 'EIP-3009 Gasless',
      asset: 'USDT',
      amountUsd: 64.2,
      quotedUsd: 56.0,
      outcome: 'held_drift',
      orderId: 'ord_hsp_c819d',
      eip712Digest: null,
      settlementTx: null,
      hskAnchorTx: null,
      reason: 'Price drift +14.6% (>5% threshold)',
      hspSteps: [
        { step: 'create_order', status: 'ok', latencyMs: 41, detail: 'ord_hsp_c819d · quoted $56.00 USDT' },
        { step: 'get_order', status: 'blocked', latencyMs: 39, detail: 'Live quote $64.20 (+14.6%) · Held for owner approval' },
      ],
    }),
    // Yesterday (offset 1)
    mk(1, '22:10:00', 'Yesterday', {
      id: 'act-105',
      mandateId: CANONICAL_IDS.openaiRpc,
      assistantId: 'conn-openai-dots',
      assistantName: 'OpenAI dots',
      merchant: 'dRPC Gateway',
      category: 'Cloud',
      item: 'Mainnet Archive Compute Pack',
      rail: 'EIP-3009 Gasless',
      asset: 'USDT',
      amountUsd: 108.0,
      quotedUsd: 108.0,
      outcome: 'settled',
      orderId: 'ord_hsp_c814a',
      eip712Digest: '0x4a119d0b10d4e5f678901234567890abcdef1234567890abcdef1234567877a9',
      settlementTx: '0x88c8df91e8bcf1c87478b1abecfc9488b7ae69d358e211223344556677888811',
      hskAnchorTx: '0x89d046f09aa8df91e8bcf1c87478b1abecfc9488b7ae69d358e2000111228911',
      reason: 'Settled via EIP-3009 · HSK anchored',
    }),
    mk(1, '20:15:00', 'Yesterday', {
      id: 'act-106',
      mandateId: CANONICAL_IDS.openaiRpc,
      assistantId: 'conn-openai-dots',
      assistantName: 'OpenAI dots',
      merchant: 'Subgraph Studio',
      category: 'Data API',
      item: 'Monthly Query Plan (Standing)',
      rail: 'Standing Mandate',
      asset: 'USDC',
      amountUsd: 49.0,
      quotedUsd: 49.0,
      outcome: 'settled',
      orderId: 'ord_std_771a',
      eip712Digest: '0x771a8c2a10d4e5f678901234567890abcdef1234567890abcdef12345678771a',
      settlementTx: '0x55a8df91e8bcf1c87478b1abecfc9488b7ae69d358e211223344556677885566',
      hskAnchorTx: '0x66d046f09aa8df91e8bcf1c87478b1abecfc9488b7ae69d358e2000111226677',
      reason: 'Recurring mandate settled',
    }),
    mk(1, '19:45:00', 'Yesterday', {
      id: 'act-107',
      mandateId: CANONICAL_IDS.grokRevoked,
      assistantId: 'conn-grok-bot',
      assistantName: 'Grok Bot',
      merchant: 'TradeLens Data',
      category: 'Data API',
      item: 'Batch Supplier Quote Call',
      rail: 'Chainlink CCIP',
      asset: 'USDC',
      amountUsd: 14.5,
      quotedUsd: 14.5,
      outcome: 'blocked_revoked',
      orderId: 'ord_hsp_e119',
      eip712Digest: null,
      settlementTx: null,
      hskAnchorTx: null,
      reason: 'MandateRevokedOnHSK · Mirrored on Sepolia',
      hspSteps: [
        { step: 'create_order', status: 'ok', latencyMs: 33, detail: 'ord_hsp_e119 · $14.50 USDC' },
        { step: 'get_order', status: 'blocked', latencyMs: 14, detail: 'MapaeMirror.assertChainActive reverted' },
      ],
    }),
    mk(1, '16:12:00', 'Yesterday', {
      id: 'act-108',
      mandateId: CANONICAL_IDS.openaiRpc,
      assistantId: 'conn-openai-dots',
      assistantName: 'OpenAI dots',
      merchant: 'Subgraph Studio',
      category: 'Data API',
      item: '4 metered trace queries',
      rail: 'HTTP 402',
      asset: 'USDC',
      amountUsd: 1.4,
      quotedUsd: 1.4,
      outcome: 'auto_settled',
      orderId: 'ord_402_c814b',
      eip712Digest: '0x33a18c2a10d4e5f678901234567890abcdef1234567890abcdef1234567833a1',
      settlementTx: '0x33c8df91e8bcf1c87478b1abecfc9488b7ae69d358e211223344556677883311',
      hskAnchorTx: '0x34d046f09aa8df91e8bcf1c87478b1abecfc9488b7ae69d358e2000111223411',
      reason: 'Auto-settled within cap',
    }),
    mk(1, '11:30:00', 'Yesterday', {
      id: 'act-109',
      mandateId: CANONICAL_IDS.claudeHumidifier,
      assistantId: 'conn-claude-duet',
      assistantName: 'Claude Duet',
      merchant: 'HomeCraft Store',
      category: 'Commerce',
      item: 'Acoustic Desk Mat & Cable Tray',
      rail: 'HSP Stablecoin',
      asset: 'USDC',
      amountUsd: 86.4,
      quotedUsd: 86.4,
      outcome: 'settled',
      orderId: 'ord_hsp_d101a',
      eip712Digest: '0x51a18c2a10d4e5f678901234567890abcdef1234567890abcdef1234567851a1',
      settlementTx: '0x51c8df91e8bcf1c87478b1abecfc9488b7ae69d358e211223344556677885111',
      hskAnchorTx: '0x52d046f09aa8df91e8bcf1c87478b1abecfc9488b7ae69d358e2000111225211',
      reason: 'Settled via HSP · HSK anchored',
    }),
    // -2d
    mk(2, '18:40:00', '1d ago', {
      id: 'act-110',
      mandateId: CANONICAL_IDS.perplexityPending,
      assistantId: 'conn-perplexity-computer',
      assistantName: 'Perplexity Computer',
      merchant: 'Modal Compute',
      category: 'Cloud',
      item: 'A100 Static Verification Run (2h)',
      rail: 'HSP Stablecoin',
      asset: 'USDC',
      amountUsd: 94.5,
      quotedUsd: 94.5,
      outcome: 'settled',
      orderId: 'ord_hsp_n30a',
      eip712Digest: '0x61a18c2a10d4e5f678901234567890abcdef1234567890abcdef1234567861a1',
      settlementTx: '0x61c8df91e8bcf1c87478b1abecfc9488b7ae69d358e211223344556677886111',
      hskAnchorTx: '0x62d046f09aa8df91e8bcf1c87478b1abecfc9488b7ae69d358e2000111226211',
      reason: 'Settled via HSP · HSK anchored',
    }),
    mk(2, '14:22:00', '1d ago', {
      id: 'act-111',
      mandateId: CANONICAL_IDS.openaiRpc,
      assistantId: 'conn-openai-dots',
      assistantName: 'OpenAI dots',
      merchant: 'dRPC Gateway',
      category: 'Cloud',
      item: 'Sepolia Fork Replay Credits',
      rail: 'EIP-3009 Gasless',
      asset: 'USDT',
      amountUsd: 68.4,
      quotedUsd: 68.4,
      outcome: 'settled',
      orderId: 'ord_hsp_n30b',
      eip712Digest: '0x63a18c2a10d4e5f678901234567890abcdef1234567890abcdef1234567863a1',
      settlementTx: '0x63c8df91e8bcf1c87478b1abecfc9488b7ae69d358e211223344556677886311',
      hskAnchorTx: '0x64d046f09aa8df91e8bcf1c87478b1abecfc9488b7ae69d358e2000111226411',
      reason: 'Settled via EIP-3009 · HSK anchored',
    }),
    mk(2, '10:05:00', '1d ago', {
      id: 'act-112',
      mandateId: CANONICAL_IDS.perplexityPending,
      assistantId: 'conn-perplexity-computer',
      assistantName: 'Perplexity Computer',
      merchant: 'Slither Cloud',
      category: 'Data API',
      item: '6 metered AST invariant scans',
      rail: 'HTTP 402',
      asset: 'USDC',
      amountUsd: 18.6,
      quotedUsd: 18.6,
      outcome: 'auto_settled',
      orderId: 'ord_402_n30c',
      eip712Digest: '0x65a18c2a10d4e5f678901234567890abcdef1234567890abcdef1234567865a1',
      settlementTx: '0x65c8df91e8bcf1c87478b1abecfc9488b7ae69d358e211223344556677886511',
      hskAnchorTx: '0x66d046f09aa8df91e8bcf1c87478b1abecfc9488b7ae69d358e2000111226611',
      reason: 'Auto-settled within cap',
    }),
    // -3d
    mk(3, '19:15:00', '2d ago', {
      id: 'act-113',
      mandateId: CANONICAL_IDS.grokRevoked,
      assistantId: 'conn-grok-bot',
      assistantName: 'Grok Bot',
      merchant: 'TradeLens Data',
      category: 'Data API',
      item: 'Verified Supplier Quote Pack',
      rail: 'HSP Stablecoin',
      asset: 'USDC',
      amountUsd: 72.0,
      quotedUsd: 72.0,
      outcome: 'settled',
      orderId: 'ord_hsp_e110a',
      eip712Digest: '0x71e80b4f10d4e5f678901234567890abcdef1234567890abcdef1234567820c1',
      settlementTx: '0x71c8df91e8bcf1c87478b1abecfc9488b7ae69d358e211223344556677887111',
      hskAnchorTx: '0x72d046f09aa8df91e8bcf1c87478b1abecfc9488b7ae69d358e2000111227211',
      reason: 'Settled via HSP · HSK anchored',
    }),
    mk(3, '18:50:00', '2d ago', {
      id: 'act-114',
      mandateId: CANONICAL_IDS.grokRevoked,
      assistantId: 'conn-grok-bot',
      assistantName: 'Grok Bot',
      merchant: 'TradeLens Data',
      category: 'Data API',
      item: '4 regional price index checks',
      rail: 'HTTP 402',
      asset: 'USDC',
      amountUsd: 1.2,
      quotedUsd: 1.2,
      outcome: 'auto_settled',
      orderId: 'ord_402_e110b',
      eip712Digest: '0x73a18c2a10d4e5f678901234567890abcdef1234567890abcdef1234567873a1',
      settlementTx: '0x73c8df91e8bcf1c87478b1abecfc9488b7ae69d358e211223344556677887311',
      hskAnchorTx: '0x74d046f09aa8df91e8bcf1c87478b1abecfc9488b7ae69d358e2000111227411',
      reason: 'Auto-settled within cap',
    }),
    mk(3, '15:10:00', '2d ago', {
      id: 'act-115',
      mandateId: CANONICAL_IDS.claudeHumidifier,
      assistantId: 'conn-claude-duet',
      assistantName: 'Claude Duet',
      merchant: 'HomeCraft Store',
      category: 'Commerce',
      item: 'HEPA Air Quality Monitor Pro',
      rail: 'HSP Stablecoin',
      asset: 'USDC',
      amountUsd: 124.8,
      quotedUsd: 124.8,
      outcome: 'settled',
      orderId: 'ord_hsp_n29c',
      eip712Digest: '0x75a18c2a10d4e5f678901234567890abcdef1234567890abcdef1234567875a1',
      settlementTx: '0x75c8df91e8bcf1c87478b1abecfc9488b7ae69d358e211223344556677887511',
      hskAnchorTx: '0x76d046f09aa8df91e8bcf1c87478b1abecfc9488b7ae69d358e2000111227611',
      reason: 'Settled via HSP · HSK anchored',
    }),
    mk(3, '12:04:00', '2d ago', {
      id: 'act-116',
      mandateId: CANONICAL_IDS.grokRevoked,
      assistantId: 'conn-grok-bot',
      assistantName: 'Grok Bot',
      merchant: 'TradeLens Data',
      category: 'Data API',
      item: 'Extra Regional Feed Expansion',
      rail: 'HSP Stablecoin',
      asset: 'USDC',
      amountUsd: 24.0,
      quotedUsd: 24.0,
      outcome: 'blocked_cap',
      orderId: 'ord_hsp_e110c',
      eip712Digest: null,
      settlementTx: null,
      hskAnchorTx: null,
      reason: 'ExceedsMapaeCap · $16.80 remaining',
      hspSteps: [
        { step: 'create_order', status: 'ok', latencyMs: 31, detail: 'ord_hsp_e110c · $24.00 USDC' },
        { step: 'get_order', status: 'blocked', latencyMs: 11, detail: 'ExceedsMapaeCap ($73.20 + $24.00 > $90.00)' },
      ],
    }),
    // -4d
    mk(4, '17:30:00', '3d ago', {
      id: 'act-117',
      mandateId: CANONICAL_IDS.openaiRpc,
      assistantId: 'conn-openai-dots',
      assistantName: 'OpenAI dots',
      merchant: 'dRPC Gateway',
      category: 'Cloud',
      item: 'Index Backfill Compute Unit',
      rail: 'EIP-3009 Gasless',
      asset: 'USDT',
      amountUsd: 82.5,
      quotedUsd: 82.5,
      outcome: 'settled',
      orderId: 'ord_hsp_n28a',
      eip712Digest: '0x81a18c2a10d4e5f678901234567890abcdef1234567890abcdef1234567881a1',
      settlementTx: '0x81c8df91e8bcf1c87478b1abecfc9488b7ae69d358e211223344556677888111',
      hskAnchorTx: '0x82d046f09aa8df91e8bcf1c87478b1abecfc9488b7ae69d358e2000111228211',
      reason: 'Settled via EIP-3009 · HSK anchored',
    }),
    mk(4, '11:20:00', '3d ago', {
      id: 'act-118',
      mandateId: CANONICAL_IDS.claudeHumidifier,
      assistantId: 'conn-gemini-spark',
      assistantName: 'Gemini Spark',
      merchant: 'HomeCraft Store',
      category: 'Commerce',
      item: 'USB-C Studio Dock',
      rail: 'HSP Stablecoin',
      asset: 'USDC',
      amountUsd: 78.0,
      quotedUsd: 78.0,
      outcome: 'settled',
      orderId: 'ord_hsp_n28b',
      eip712Digest: '0x83a18c2a10d4e5f678901234567890abcdef1234567890abcdef1234567883a1',
      settlementTx: '0x83c8df91e8bcf1c87478b1abecfc9488b7ae69d358e211223344556677888311',
      hskAnchorTx: '0x84d046f09aa8df91e8bcf1c87478b1abecfc9488b7ae69d358e2000111228411',
      reason: 'Settled via HSP · HSK anchored',
    }),
    // -5d
    mk(5, '16:45:00', '4d ago', {
      id: 'act-119',
      mandateId: CANONICAL_IDS.perplexityPending,
      assistantId: 'conn-perplexity-computer',
      assistantName: 'Perplexity Computer',
      merchant: 'Modal Compute',
      category: 'Cloud',
      item: 'Fuzzing Runner Burst (3h)',
      rail: 'HSP Stablecoin',
      asset: 'USDC',
      amountUsd: 112.0,
      quotedUsd: 112.0,
      outcome: 'settled',
      orderId: 'ord_hsp_n27a',
      eip712Digest: '0x91a18c2a10d4e5f678901234567890abcdef1234567890abcdef1234567891a1',
      settlementTx: '0x91c8df91e8bcf1c87478b1abecfc9488b7ae69d358e211223344556677889111',
      hskAnchorTx: '0x92d046f09aa8df91e8bcf1c87478b1abecfc9488b7ae69d358e2000111229211',
      reason: 'Settled via HSP · HSK anchored',
    }),
    mk(5, '13:10:00', '4d ago', {
      id: 'act-120',
      mandateId: CANONICAL_IDS.openaiRpc,
      assistantId: 'conn-gemini-spark',
      assistantName: 'Gemini Spark',
      merchant: 'Subgraph Studio',
      category: 'Data API',
      item: 'Standing Schema Sync Plan',
      rail: 'Standing Mandate',
      asset: 'USDC',
      amountUsd: 56.0,
      quotedUsd: 56.0,
      outcome: 'settled',
      orderId: 'ord_std_n27b',
      eip712Digest: '0x93a18c2a10d4e5f678901234567890abcdef1234567890abcdef1234567893a1',
      settlementTx: '0x93c8df91e8bcf1c87478b1abecfc9488b7ae69d358e211223344556677889311',
      hskAnchorTx: '0x94d046f09aa8df91e8bcf1c87478b1abecfc9488b7ae69d358e2000111229411',
      reason: 'Recurring mandate settled',
    }),
    mk(5, '09:40:00', '4d ago', {
      id: 'act-121',
      mandateId: CANONICAL_IDS.manusDelegated,
      assistantId: 'conn-manus-cue',
      assistantName: 'Manus Cue',
      merchant: 'ReviewPulse API',
      category: 'Data API',
      item: '14 metered product telemetry queries',
      rail: 'HTTP 402',
      asset: 'USDC',
      amountUsd: 24.4,
      quotedUsd: 24.4,
      outcome: 'auto_settled',
      orderId: 'ord_402_n27c',
      eip712Digest: '0x95a18c2a10d4e5f678901234567890abcdef1234567890abcdef1234567895a1',
      settlementTx: '0x95c8df91e8bcf1c87478b1abecfc9488b7ae69d358e211223344556677889511',
      hskAnchorTx: '0x96d046f09aa8df91e8bcf1c87478b1abecfc9488b7ae69d358e2000111229611',
      reason: 'Auto-settled within delegated cap',
    }),
    // -6d
    mk(6, '18:10:00', '5d ago', {
      id: 'act-122',
      mandateId: CANONICAL_IDS.claudeHumidifier,
      assistantId: 'conn-claude-duet',
      assistantName: 'Claude Duet',
      merchant: 'HomeCraft Store',
      category: 'Commerce',
      item: 'Ergonomic Desk Lamp Pro',
      rail: 'HSP Stablecoin',
      asset: 'USDC',
      amountUsd: 88.2,
      quotedUsd: 88.2,
      outcome: 'settled',
      orderId: 'ord_hsp_n26a',
      eip712Digest: '0xa1a18c2a10d4e5f678901234567890abcdef1234567890abcdef12345678a1a1',
      settlementTx: '0xa1c8df91e8bcf1c87478b1abecfc9488b7ae69d358e21122334455667788a111',
      hskAnchorTx: '0xa2d046f09aa8df91e8bcf1c87478b1abecfc9488b7ae69d358e200011122a211',
      reason: 'Settled via HSP · HSK anchored',
    }),
    mk(6, '14:25:00', '5d ago', {
      id: 'act-123',
      mandateId: CANONICAL_IDS.openaiRpc,
      assistantId: 'conn-cursor',
      assistantName: 'Cursor',
      merchant: 'dRPC Gateway',
      category: 'Cloud',
      item: 'Testnet Trace Node Bundle',
      rail: 'EIP-3009 Gasless',
      asset: 'USDT',
      amountUsd: 54.2,
      quotedUsd: 54.2,
      outcome: 'settled',
      orderId: 'ord_hsp_n26b',
      eip712Digest: '0xa3a18c2a10d4e5f678901234567890abcdef1234567890abcdef12345678a3a1',
      settlementTx: '0xa3c8df91e8bcf1c87478b1abecfc9488b7ae69d358e21122334455667788a311',
      hskAnchorTx: '0xa4d046f09aa8df91e8bcf1c87478b1abecfc9488b7ae69d358e200011122a411',
      reason: 'Settled via EIP-3009 · HSK anchored',
    }),
  ];
}

export function createSeededEngineAndWorkspace(
  existingOwnerToken?: string,
  network: 'mainnet' | 'testnet' = 'mainnet',
): {
  engineState: MapaeEngineState;
  workspaceState: WorkspaceStoreState;
} {
  const engineState = createEmptyState();
  if (existingOwnerToken) {
    engineState.ownerSessionToken = existingOwnerToken;
  }
  const now = Date.now();
  const in24h = new Date(now + 24 * 3600 * 1000).toISOString();
  const in7d = new Date(now + 7 * 24 * 3600 * 1000).toISOString();
  const in3d = new Date(now + 3 * 24 * 3600 * 1000).toISOString();
  const ago2d = new Date(now - 2 * 24 * 3600 * 1000).toISOString();

  const claudeToken = generateProxyToken();
  const manusToken = generateProxyToken();
  const openaiToken = generateProxyToken();
  const grokToken = generateProxyToken();

  const seededMapaes: MapaeRecord[] = [
    {
      mandateId: CANONICAL_IDS.claudeHumidifier,
      proxyToken: claudeToken,
      assistantName: 'Claude Duet',
      task: 'Quiet humidifier procurement',
      category: 'shopping',
      allowedCategories: ['review_api', 'shopping'],
      horseGrade: 2,
      budgetKrw: Math.round(108 * KRW_PER_USDC),
      budgetUsdcMicros: '108000000',
      spentKrw: Math.round(100.17 * KRW_PER_USDC),
      spentUsdcMicros: '100170000',
      driftThresholdBps: 500,
      createdAt: new Date(now - 3 * 3600 * 1000).toISOString(),
      expiresAt: in24h,
      status: 'active',
      parentMandateId: null,
      revokedAt: null,
      ccipMessageId: null,
      ccipStatus: 'none',
      hskTxHash: null,
      merkleRoot: null,
    },
    {
      mandateId: CANONICAL_IDS.manusDelegated,
      proxyToken: manusToken,
      assistantName: 'Manus Cue',
      task: 'Delegated review lookups',
      category: 'review_api',
      allowedCategories: ['review_api'],
      horseGrade: 1,
      budgetKrw: Math.round(12 * KRW_PER_USDC),
      budgetUsdcMicros: '12000000',
      spentKrw: Math.round(0.09 * KRW_PER_USDC),
      spentUsdcMicros: '90000',
      driftThresholdBps: 200,
      createdAt: new Date(now - 2.8 * 3600 * 1000).toISOString(),
      expiresAt: in24h,
      status: 'active',
      parentMandateId: CANONICAL_IDS.claudeHumidifier,
      revokedAt: null,
      ccipMessageId: null,
      ccipStatus: 'none',
      hskTxHash: null,
      merkleRoot: null,
    },
    {
      mandateId: CANONICAL_IDS.openaiRpc,
      proxyToken: openaiToken,
      assistantName: 'OpenAI dots',
      task: 'RPC & indexer metered credits',
      category: 'cloud',
      allowedCategories: ['cloud', 'review_api'],
      horseGrade: 3,
      budgetKrw: Math.round(240 * KRW_PER_USDC),
      budgetUsdcMicros: '240000000',
      spentKrw: Math.round(158.4 * KRW_PER_USDC),
      spentUsdcMicros: '158400000',
      driftThresholdBps: 500,
      createdAt: new Date(now - 22 * 3600 * 1000).toISOString(),
      expiresAt: in7d,
      status: 'active',
      parentMandateId: null,
      revokedAt: null,
      ccipMessageId: null,
      ccipStatus: 'none',
      hskTxHash: null,
      merkleRoot: null,
    },
    {
      mandateId: CANONICAL_IDS.perplexityPending,
      proxyToken: null,
      assistantName: 'Perplexity Computer',
      task: 'CI GPU runners & audit feeds',
      category: 'cloud',
      allowedCategories: ['cloud', 'review_api'],
      horseGrade: 3,
      budgetKrw: Math.round(180 * KRW_PER_USDC),
      budgetUsdcMicros: '180000000',
      spentKrw: 0,
      spentUsdcMicros: '0',
      driftThresholdBps: 300,
      createdAt: new Date(now - 20 * 60 * 1000).toISOString(),
      expiresAt: in3d,
      status: 'pending_approval',
      parentMandateId: null,
      revokedAt: null,
      ccipMessageId: null,
      ccipStatus: 'none',
      hskTxHash: null,
      merkleRoot: null,
    },
    {
      mandateId: CANONICAL_IDS.grokRevoked,
      proxyToken: grokToken,
      assistantName: 'Grok Bot',
      task: 'Supplier quote outreach',
      category: 'review_api',
      allowedCategories: ['review_api'],
      horseGrade: 2,
      budgetKrw: Math.round(90 * KRW_PER_USDC),
      budgetUsdcMicros: '90000000',
      spentKrw: Math.round(73.2 * KRW_PER_USDC),
      spentUsdcMicros: '73200000',
      driftThresholdBps: 500,
      createdAt: ago2d,
      expiresAt: in24h,
      status: 'revoked',
      parentMandateId: null,
      revokedAt: new Date(now - 6 * 3600 * 1000).toISOString(),
      // Sandbox sample: revoke enforced locally, no CCIP message was ever sent
      ccipMessageId: null,
      ccipStatus: 'simulated',
      hskTxHash: null,
      merkleRoot: null,
    },
  ];

  for (const m of seededMapaes) {
    engineState.mapaes[m.mandateId] = m;
    if (m.proxyToken) {
      engineState.tokenToMandate[m.proxyToken] = m.mandateId;
    }
  }
  engineState.revokedOnMirror[CANONICAL_IDS.grokRevoked] = 'sandbox-simulated-revoke:sample';

  // Seed live held price-drift quote so clicking "Approve drift" executes real EIP-712 signing inside Signer DO!
  engineState.quotes['ord_hsp_c819d'] = {
    orderId: 'ord_hsp_c819d',
    merchantId: 'drpc',
    merchantName: DEMO_MERCHANTS.drpc.name,
    category: 'cloud',
    itemSummary: 'Dedicated Trace Add-on (Burst)',
    amountKrw: Math.round(56.0 * KRW_PER_USDC),
    amountUsdcMicros: '56000000',
    liveMerchantAmountKrw: Math.round(64.2 * KRW_PER_USDC),
    payTo: DEMO_MERCHANTS.drpc.payTo,
    quotedAt: new Date(now - 32 * 60 * 1000).toISOString(),
    expiresAt: new Date(now + 24 * 3600 * 1000).toISOString(),
    mode: 'SANDBOX',
  };

  const workspaceState = createEmptyWorkspaceStoreState('SANDBOX', network);
  workspaceState.wallets = createInitialWallets(network, true);
  workspaceState.seeded = true;
  workspaceState.mandateMeta = {
    [CANONICAL_IDS.claudeHumidifier]: {
      shortId: 'mp_94a1',
      assistantId: 'conn-claude-duet',
      walletId: 'w-eoa-sepolia',
      allowedMerchants: ['ReviewPulse API', 'HomeCraft Store'],
      categories: ['Data API', 'Commerce'],
      reservedUsd: 0,
      expiresLabel: 'Today 23:59 UTC',
    },
    [CANONICAL_IDS.manusDelegated]: {
      shortId: 'mp_94a2',
      assistantId: 'conn-manus-cue',
      walletId: 'w-eoa-sepolia',
      allowedMerchants: ['ReviewPulse API'],
      categories: ['Data API'],
      reservedUsd: 0,
      expiresLabel: 'Today 23:59 UTC',
    },
    [CANONICAL_IDS.openaiRpc]: {
      shortId: 'mp_c814',
      assistantId: 'conn-openai-dots',
      walletId: 'w-session-hsk',
      allowedMerchants: ['dRPC Gateway', 'Subgraph Studio'],
      categories: ['Cloud', 'Data API'],
      reservedUsd: 18.0,
    },
    [CANONICAL_IDS.perplexityPending]: {
      shortId: 'mp_f039',
      assistantId: 'conn-perplexity-computer',
      walletId: 'w-safe-hsk',
      allowedMerchants: ['Modal Compute', 'Slither Cloud'],
      categories: ['Cloud'],
      reservedUsd: 0,
    },
    [CANONICAL_IDS.grokRevoked]: {
      shortId: 'mp_e110',
      assistantId: 'conn-grok-bot',
      walletId: 'w-safe-hsk',
      allowedMerchants: ['TradeLens Data'],
      categories: ['Data API'],
      reservedUsd: 0,
    },
  };

  return { engineState, workspaceState };
}

function resolveAssistantId(assistantName: string): string {
  const lower = assistantName.toLowerCase();
  const exact = CONNECTION_TEMPLATES.find((c) => c.name.toLowerCase() === lower);
  if (exact) return exact.id;
  if (lower.includes('claude code') || lower.includes('claude-code') || lower.includes('claude_code')) {
    return 'conn-claude-code';
  }
  if (lower.includes('claude')) return 'conn-claude-duet';
  if (lower.includes('openai') || /\bdots\b/.test(lower) || lower.includes('chatgpt') || lower.includes('codex')) {
    return 'conn-openai-dots';
  }
  if (lower.includes('perplexity')) return 'conn-perplexity-computer';
  if (lower.includes('gemini') || /\bspark\b/.test(lower)) return 'conn-gemini-spark';
  if (lower.includes('grok')) return 'conn-grok-bot';
  if (lower.includes('meta muse') || /\bmeta\b/.test(lower)) return 'conn-meta-muse';
  if (lower.includes('pickle')) return 'conn-pickle';
  if (lower.includes('manus')) return 'conn-manus-cue';
  if (lower.includes('cursor')) return 'conn-cursor';
  return 'conn-custom';
}

function mapCategoryLabel(raw: string): WorkspaceActivity['category'] {
  const lower = raw.toLowerCase();
  if (lower === 'review_api' || lower === 'data api' || lower === 'data') return 'Data API';
  if (lower === 'cloud' || lower === 'compute' || lower === 'rpc') return 'Cloud';
  if (lower === 'subscriptions' || lower === 'subscription') return 'Subscriptions';
  return 'Commerce';
}

function mapRailForReceipt(r: PaymentReceipt): PaymentRailKind {
  if (r.decision === 'blocked_revoked') return 'Chainlink CCIP';
  if (r.microFoldable || r.merchantId === 'reviewpulse') return 'HTTP 402';
  if (r.merchantId === 'drpc') return 'EIP-3009 Gasless';
  if (r.merchantId === 'subgraph' && !r.microFoldable) return 'Standing Mandate';
  return 'HSP Stablecoin';
}

function mapOutcomeForReceipt(d: PaymentReceipt['decision']): WorkspaceActivity['outcome'] {
  if (d === 'settled') return 'settled';
  if (d === 'auto_settled') return 'auto_settled';
  if (d === 'held_price_drift') return 'held_drift';
  if (d === 'blocked_revoked') return 'blocked_revoked';
  if (d === 'blocked_exceeds_cap') return 'blocked_cap';
  return 'blocked_policy';
}

function mapStatusForMandate(s: MapaePublicView['status']): WorkspaceMandate['status'] {
  if (s === 'pending_approval') return 'pending';
  return s;
}

function formatExpiryLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const mon = SHORT_MONTHS[d.getUTCMonth()];
  const day = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${mon} ${day} ${hh}:${mm} UTC`;
}

function microsToUsd(micros: string): number {
  const n = Number(micros) / 1_000_000;
  return Number.isFinite(n) ? Number(n.toFixed(2)) : 0;
}

function formatRelativeFromIso(iso: string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000));
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  const days = Math.floor(diffSec / 86400);
  return days === 1 ? 'Yesterday' : `${days}d ago`;
}

function receiptToActivity(r: PaymentReceipt, engine: MapaeEngine, envTag: 'Live' | 'Sandbox'): WorkspaceActivity {
  const mapae = engine.snapshot().mapaes[r.mandateId];
  const quote = engine.snapshot().quotes[r.orderId];
  const assistantName = mapae?.assistantName ?? 'MCP Client';
  const amountUsd = microsToUsd(r.amountUsdcMicros);
  const quotedUsd = quote ? microsToUsd(quote.amountUsdcMicros) : amountUsd;
  const asset: 'USDC' | 'USDT' = r.mode === 'LIVE' ? 'USDC' : (r.merchantId === 'drpc' ? 'USDT' : 'USDC');
  const stepLatencies = [38, 34, 26, 17, 54, 108, 46];
  const hspSteps: WorkspaceHspStep[] = r.hspSteps.map((s, idx) => ({
    step: s.step,
    status: s.status === 'skipped' ? 'pending' : s.status,
    latencyMs: stepLatencies[idx] ?? 40,
    detail: s.detail,
  }));
  return {
    id: r.receiptId,
    occurredAt: r.createdAt,
    relativeTime: formatRelativeFromIso(r.createdAt),
    mandateId: r.mandateId,
    assistantId: resolveAssistantId(assistantName),
    assistantName,
    merchant: r.merchantName,
    category: mapCategoryLabel(r.category),
    item: r.itemSummary,
    rail: r.mode === 'LIVE' ? 'EIP-3009 Gasless' : mapRailForReceipt(r),
    asset,
    amountUsd,
    quotedUsd,
    outcome: mapOutcomeForReceipt(r.decision),
    env: r.mode === 'LIVE' ? 'Live' : envTag,
    orderId: r.orderId,
    eip712Digest: r.eip712Digest ?? null,
    settlementTx: r.settlementTxHash ?? null,
    settlementChainId: r.settlementChainId ?? quote?.hspChainId ?? null,
    hspFlowId: r.hspFlowId ?? quote?.hspFlowId ?? null,
    hskAnchorTx: r.hskAnchorTxHash ?? null,
    reason: r.reason.replace(/\.$/, ''),
    hspSteps,
    origin: CANONICAL_SAMPLE_IDS.has(r.mandateId) ? 'sample' : 'real',
  };
}

export class WorkspaceStore {
  private state: WorkspaceStoreState;
  private dirty = false;

  constructor(initial?: WorkspaceStoreState) {
    this.state = initial ?? createEmptyWorkspaceStoreState();
    if (!Number.isFinite(this.state.workspaceRevision)) {
      this.state.workspaceRevision = 1;
    }
    if (!this.state.createdAt || !Number.isFinite(Date.parse(this.state.createdAt))) {
      this.state.createdAt = LEGACY_WORKSPACE_CREATED_AT;
      this.dirty = true;
    }
  }

  /** ISO creation time of this owner workspace */
  getCreatedAt(): string {
    return this.state.createdAt ?? LEGACY_WORKSPACE_CREATED_AT;
  }

  isWalletSiweBound(): boolean {
    return this.state.walletSiweBound === true;
  }

  getOwnerWalletAddress(): string | null {
    return this.state.ownerWalletAddress ?? null;
  }

  markWalletSiweBound(address?: string): void {
    const normalized = address && /^0x[0-9a-fA-F]{40}$/.test(address) ? address : undefined;
    if (this.state.walletSiweBound === true && (!normalized || this.state.ownerWalletAddress === normalized)) {
      return;
    }
    this.state.walletSiweBound = true;
    if (normalized) {
      this.state.ownerWalletAddress = normalized;
    }
    this.markDirty();
  }

  private markDirty(): void {
    this.state.workspaceRevision += 1;
    this.dirty = true;
  }

  get revision(): number {
    return this.state.workspaceRevision;
  }

  getOwnerCookieSecret(): string | undefined {
    return this.state.ownerCookieSecret;
  }

  setOwnerCookieSecret(secret: string): void {
    this.state.ownerCookieSecret = secret;
    this.markDirty();
  }

  snapshot(): WorkspaceStoreState {
    return this.state;
  }

  replaceState(next: WorkspaceStoreState): void {
    const prevSecret = this.state.ownerCookieSecret;
    const nextRev = this.state.workspaceRevision + 1;
    const prevCreatedAt = this.state.createdAt;
    const prevSiwe = this.state.walletSiweBound === true;
    const prevOwnerAddr = this.state.ownerWalletAddress;
    // Preserve verified on-chain USDC deposits across sandbox test-record resets so claimed tx credits are never lost
    const prevVerifiedById = new Map(
      this.state.wallets
        .filter((w) => (w.verifiedOnchainDepositUsd ?? 0) > 0)
        .map((w) => [w.id, w]),
    );
    const mergedWallets = next.wallets.map((w) => {
      const prev = prevVerifiedById.get(w.id);
      if (!prev || (w.verifiedOnchainDepositUsd ?? 0) > 0) return w;
      const verifiedUsd = prev.verifiedOnchainDepositUsd ?? 0;
      const nextCents = Math.round(w.balanceUsd * 100) + Math.round(verifiedUsd * 100);
      return {
        ...w,
        balanceUsd: nextCents / 100,
        verifiedOnchainDepositUsd: verifiedUsd,
        lastDepositTxHash: prev.lastDepositTxHash,
        lastDepositChainId: prev.lastDepositChainId,
        lastDepositSender: prev.lastDepositSender,
      };
    });
    this.state = {
      ...next,
      wallets: mergedWallets,
      ownerCookieSecret: next.ownerCookieSecret ?? prevSecret,
      // Workspace identity (age + wallet binding + live on-chain cache) survives a sandbox data reset
      createdAt: prevCreatedAt ?? next.createdAt ?? LEGACY_WORKSPACE_CREATED_AT,
      walletSiweBound: prevSiwe || next.walletSiweBound === true,
      ownerWalletAddress: next.ownerWalletAddress ?? prevOwnerAddr,
      liveOnchainBalances: this.state.liveOnchainBalances,
      liveOnchainCheckedAt: this.state.liveOnchainCheckedAt,
      workspaceRevision: nextRev,
    };
    this.dirty = true;
  }

  /** Persist latest live RPC-verified USDC balances for this workspace's isolated Vault EOA. */
  syncLiveOnchainBalances(chains: LiveOnchainChainBalance[], checkedAt = new Date().toISOString()): void {
    this.state.liveOnchainBalances = chains;
    this.state.liveOnchainCheckedAt = checkedAt;
    const sepoliaBal = chains.find((c) => c.chainId === 11155111 && c.rpcOk)?.balanceUsd;
    const baseBal = chains.find((c) => c.chainId === 84532 && c.rpcOk)?.balanceUsd;
    const hskBal = chains.find((c) => c.chainId === 133 && c.rpcOk)?.balanceUsd;
    const arbBal = chains.find((c) => c.chainId === 421614 && c.rpcOk)?.balanceUsd;
    const primaryVerified = Number(((sepoliaBal ?? 0) + (hskBal ?? 0) + (arbBal ?? 0)).toFixed(2));
    for (const w of this.state.wallets) {
      if (w.id === 'w-safe-hsk' && (sepoliaBal !== undefined || hskBal !== undefined)) {
        w.verifiedOnchainDepositUsd = primaryVerified;
      } else if (w.id === 'w-base-reserve' && baseBal !== undefined) {
        w.verifiedOnchainDepositUsd = Number(baseBal.toFixed(2));
      }
    }
    this.markDirty();
  }

  /** Validate merchant allowlist for live on-chain payments (without reserving sandbox pool credit). */
  checkAllowedMerchant(mandateId: string, merchantName: string): string | null {
    const meta = this.state.mandateMeta[mandateId];
    if (meta && meta.allowedMerchants.length > 0 && !meta.allowedMerchants.includes(merchantName)) {
      return `MerchantNotInScope · ${merchantName} not in mandate allowlist`;
    }
    return null;
  }

  consumeDirtyFlag(): boolean {
    const was = this.dirty;
    this.dirty = false;
    return was;
  }

  assertWalletExists(walletId?: string): string {
    const resolved = walletId ?? 'w-safe-hsk';
    if (!this.state.wallets.some((w) => w.id === resolved)) {
      throw new Error('WALLET_NOT_FOUND');
    }
    return resolved;
  }

  getMandateMeta(mandateId: string): WorkspaceMandateMeta | undefined {
    return this.state.mandateMeta[mandateId];
  }

  recordMandateMeta(
    mandateId: string,
    meta: Partial<WorkspaceMandateMeta> & { assistantName?: string; parentMandateId?: string },
  ): void {
    const prev = this.state.mandateMeta[mandateId];
    const parent = meta.parentMandateId ? this.state.mandateMeta[meta.parentMandateId] : undefined;
    const assistantId = meta.assistantId ?? prev?.assistantId ?? resolveAssistantId(meta.assistantName ?? 'MCP Client');
    const shortId = meta.shortId ?? prev?.shortId ?? `mp_${mandateId.slice(-4)}`;
    const walletId = meta.walletId ?? prev?.walletId ?? parent?.walletId ?? 'w-safe-hsk';
    if (!this.state.wallets.some((w) => w.id === walletId)) {
      throw new Error('WALLET_NOT_FOUND');
    }
    this.state.mandateMeta[mandateId] = {
      shortId,
      assistantId,
      walletId,
      allowedMerchants:
        meta.allowedMerchants !== undefined
          ? meta.allowedMerchants
          : prev?.allowedMerchants ?? (parent ? [...parent.allowedMerchants] : []),
      categories:
        meta.categories !== undefined
          ? meta.categories
          : prev?.categories ?? (parent ? [...parent.categories] : []),
      reservedUsd: meta.reservedUsd ?? prev?.reservedUsd ?? 0,
      expiresLabel: meta.expiresLabel ?? prev?.expiresLabel,
    };
    this.markDirty();
  }

  recordConnectionCall(assistantName: string): void {
    const connId = resolveAssistantId(assistantName);
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const cutoff24h = nowMs - 24 * 3600 * 1000;
    const prev = this.state.connectionExtraCalls[connId]?.calls ?? 0;
    this.state.connectionExtraCalls[connId] = {
      calls: prev + 1,
      lastCallIso: nowIso,
    };
    if (!this.state.connectionCallTimestamps) {
      this.state.connectionCallTimestamps = {};
    }
    const existing = (this.state.connectionCallTimestamps[connId] ?? []).filter(
      (ts) => Number.isFinite(Date.parse(ts)) && Date.parse(ts) >= cutoff24h,
    );
    existing.push(nowIso);
    this.state.connectionCallTimestamps[connId] = existing.slice(-5000);
    this.markDirty();
  }

  /**
   * Non-destructively enable or disable the opt-in Sandbox sample showcase while strictly preserving
   * every real owner-created pass and receipt.
   */
  applySampleMode(engine: MapaeEngine, enabled: boolean, network: 'mainnet' | 'testnet' = 'mainnet'): void {
    const curEngine = engine.snapshot();
    if (enabled) {
      const seeded = createSeededEngineAndWorkspace(curEngine.ownerSessionToken, network);
      const nextMapaes = { ...curEngine.mapaes };
      const nextTokenToMandate = { ...curEngine.tokenToMandate };
      for (const [id, rec] of Object.entries(seeded.engineState.mapaes)) {
        if (!nextMapaes[id]) {
          nextMapaes[id] = rec;
          if (rec.proxyToken) nextTokenToMandate[rec.proxyToken] = id;
        }
      }
      const nextQuotes = { ...seeded.engineState.quotes, ...curEngine.quotes };
      const nextRevokedOnMirror = { ...seeded.engineState.revokedOnMirror, ...curEngine.revokedOnMirror };
      engine.replaceState({
        ...curEngine,
        mapaes: nextMapaes,
        tokenToMandate: nextTokenToMandate,
        quotes: nextQuotes,
        revokedOnMirror: nextRevokedOnMirror,
      });

      const existingWalletIds = new Set(this.state.wallets.map((w) => w.id));
      for (const sw of seeded.workspaceState.wallets) {
        if (!existingWalletIds.has(sw.id)) {
          this.state.wallets.push(sw);
        }
      }
      for (const [id, meta] of Object.entries(seeded.workspaceState.mandateMeta)) {
        if (!this.state.mandateMeta[id]) {
          this.state.mandateMeta[id] = meta;
        }
      }
      this.state.seeded = true;
      this.markDirty();
      return;
    }

    // Disable sample mode: strip ONLY canonical sample records; preserve all real user passes & receipts!
    const nextMapaes: Record<string, MapaeRecord> = {};
    const nextTokenToMandate: Record<string, string> = {};
    for (const [id, rec] of Object.entries(curEngine.mapaes)) {
      if (CANONICAL_SAMPLE_IDS.has(id)) continue;
      nextMapaes[id] = rec;
      if (rec.proxyToken) nextTokenToMandate[rec.proxyToken] = id;
    }
    const nextQuotes = { ...curEngine.quotes };
    delete nextQuotes['ord_hsp_c819d'];
    const nextRevokedOnMirror = { ...curEngine.revokedOnMirror };
    for (const sampleId of CANONICAL_SAMPLE_IDS) {
      delete nextRevokedOnMirror[sampleId];
      delete this.state.mandateMeta[sampleId];
    }
    engine.replaceState({
      ...curEngine,
      mapaes: nextMapaes,
      tokenToMandate: nextTokenToMandate,
      quotes: nextQuotes,
      revokedOnMirror: nextRevokedOnMirror,
    });

    // Drop sample-only wallets unless referenced by a real mandate
    const realWalletIds = new Set(Object.values(this.state.mandateMeta).map((m) => m.walletId));
    this.state.wallets = this.state.wallets.filter(
      (w) => w.id === 'w-safe-hsk' || w.id === 'w-base-reserve' || realWalletIds.has(w.id),
    );
    if (!this.state.wallets.some((w) => w.id === 'w-safe-hsk')) {
      this.state.wallets.unshift(...createInitialWallets(network, false).filter((w) => w.id === 'w-safe-hsk'));
    }
    this.state.seeded = false;
    this.state.resolvedSeedOrders = {};
    this.markDirty();
  }

  markSeedOrderResolved(orderId: string): void {
    this.state.resolvedSeedOrders[orderId] = true;
    this.markDirty();
  }

  connectWallet(walletId: string): WorkspaceWallet {
    const target = this.state.wallets.find((w) => w.id === walletId);
    if (!target) throw new Error('WALLET_NOT_FOUND');
    target.connected = true;
    this.markDirty();
    return target;
  }

  fundWallet(
    walletId: string,
    amountUsd: number,
    onchainProof?: { txHash: string; chainId: number; sender: string },
  ): WorkspaceWallet {
    const cents = Math.round(Number(amountUsd) * 100);
    if (!Number.isSafeInteger(cents) || cents < 1) {
      throw new Error('INVALID_AMOUNT_USD');
    }
    const target = this.state.wallets.find((w) => w.id === walletId);
    if (!target) throw new Error('WALLET_NOT_FOUND');
    if (!target.connected) throw new Error('WALLET_NOT_CONNECTED');
    const nextCents = Math.round(target.balanceUsd * 100) + cents;
    if (!Number.isSafeInteger(nextCents) || nextCents > 100_000_000_00) {
      throw new Error('AMOUNT_OUT_OF_RANGE');
    }
    target.balanceUsd = nextCents / 100;
    if (onchainProof) {
      const prevVerifiedCents = Math.round((target.verifiedOnchainDepositUsd ?? 0) * 100);
      target.verifiedOnchainDepositUsd = (prevVerifiedCents + cents) / 100;
      target.lastDepositTxHash = onchainProof.txHash;
      target.lastDepositChainId = onchainProof.chainId;
      target.lastDepositSender = onchainProof.sender;
    }
    this.markDirty();
    return target;
  }

  toggleRail(railId: string): 'Active' | 'Standby' {
    if (!(railId in this.state.railStatuses)) {
      throw new Error('RAIL_NOT_FOUND');
    }
    const next = this.state.railStatuses[railId] === 'Active' ? 'Standby' : 'Active';
    this.state.railStatuses[railId] = next;
    this.markDirty();
    return next;
  }

  private railIdForMerchant(merchantId: string, category: string): string {
    if (merchantId === 'reviewpulse' || category === 'review_api') return 'rail-402';
    if (merchantId === 'drpc') return 'rail-3009';
    return 'rail-hsp';
  }

  /**
   * Atomically validates rail status, allowedMerchants, wallet existence/connectivity, and available
   * balance (balance - reserved), then reserves integer cents synchronously BEFORE async HSP I/O.
   */
  reserveWalletPayment(
    mandateId: string,
    merchantId: string,
    merchantName: string,
    category: string,
    amountUsd: number,
  ): string | null {
    const railId = this.railIdForMerchant(merchantId, category);
    if (this.state.railStatuses[railId] === 'Standby') {
      return `RailStandby · ${railId} is paused in Wallets & Rails`;
    }
    const meta = this.state.mandateMeta[mandateId];
    if (!meta) {
      return `MandatePolicyMetaMissing · no wallet binding for ${mandateId}`;
    }

    if (meta.allowedMerchants.length > 0 && !meta.allowedMerchants.includes(merchantName)) {
      return `MerchantNotInScope · ${merchantName} not in mandate allowlist`;
    }

    const wallet = this.state.wallets.find((w) => w.id === meta.walletId);
    if (!wallet) {
      return `WalletNotFound · ${meta.walletId}`;
    }
    if (!wallet.connected) {
      return `WalletDisconnected · connect ${wallet.label} before settling`;
    }

    const amountCents = Math.round(amountUsd * 100);
    const balCents = Math.round(wallet.balanceUsd * 100);
    const resCents = Math.round(wallet.reservedUsd * 100);
    const availableCents = balCents - resCents;
    if (availableCents < amountCents) {
      return `InsufficientWalletBalance · ${wallet.label} available $${(Math.max(0, availableCents) / 100).toFixed(2)}`;
    }

    wallet.reservedUsd = (resCents + amountCents) / 100;
    this.markDirty();
    return null;
  }

  commitWalletPayment(mandateId: string, reservedUsd: number, settledUsd: number): void {
    const meta = this.state.mandateMeta[mandateId];
    if (!meta) return;
    const wallet = this.state.wallets.find((w) => w.id === meta.walletId);
    if (!wallet) return;
    const resCents = Math.round(reservedUsd * 100);
    const settledCents = Math.round(settledUsd * 100);
    wallet.reservedUsd = Math.max(0, Math.round(wallet.reservedUsd * 100) - resCents) / 100;
    wallet.balanceUsd = Math.max(0, Math.round(wallet.balanceUsd * 100) - settledCents) / 100;
    if (meta.reservedUsd > 0) {
      meta.reservedUsd = Math.max(0, Number((meta.reservedUsd - settledUsd).toFixed(2)));
    }
    this.markDirty();
  }

  releaseWalletPayment(mandateId: string, reservedUsd: number): void {
    const meta = this.state.mandateMeta[mandateId];
    if (!meta) return;
    const wallet = this.state.wallets.find((w) => w.id === meta.walletId);
    if (!wallet) return;
    const resCents = Math.round(reservedUsd * 100);
    wallet.reservedUsd = Math.max(0, Math.round(wallet.reservedUsd * 100) - resCents) / 100;
    this.markDirty();
  }

  buildSnapshot(
    engine: MapaeEngine,
    origin: string,
    onchain: WorkspaceOnchainInfo,
    workspaceId = 'default',
  ): WorkspaceSnapshotPayload {
    const days = buildRollingDays();
    const envTag: 'Live' | 'Sandbox' = engine.mode === 'LIVE' ? 'Live' : 'Sandbox';
    const cleanOrigin = origin.replace(/\/+$/, '');
    const mcpSuffix = workspaceId && workspaceId !== 'default' ? `?ws=${encodeURIComponent(workspaceId)}` : '';
    const snippetOrigin = cleanOrigin;

    // 1. Strict single-origin isolation: Sample mode shows ONLY sample records; Real mode shows ONLY real records!
    const nowMs = Date.now();
    const showSample = envTag === 'Sandbox' && this.state.seeded === true;
    const allLiveReceipts = engine.snapshot().receipts.map((r) => receiptToActivity(r, engine, envTag));
    const liveReceipts = allLiveReceipts.filter((a) => (showSample ? a.origin === 'sample' : a.origin !== 'sample'));
    const liveOrderIds = new Set(liveReceipts.map((a) => a.orderId));
    const seededBaseline = showSample
      ? buildSeededActivities(days, envTag).filter(
          (a) => !this.state.resolvedSeedOrders[a.orderId] && !liveOrderIds.has(a.orderId),
        )
      : [];

    const activities = [...liveReceipts, ...seededBaseline].sort((a, b) =>
      b.occurredAt.localeCompare(a.occurredAt),
    );

    const isSettled = (o: WorkspaceActivity['outcome']) => o === 'settled' || o === 'auto_settled';
    const isAttention = (o: WorkspaceActivity['outcome']) =>
      o === 'blocked_cap' || o === 'blocked_revoked' || o === 'blocked_policy' || o === 'held_drift';

    // 2. Daily spend across rolling 7 days (ZERO synthetic prior-period deltas on clean workspaces!)
    const dailySpend = days.map((base) => {
      const onDay = activities.filter((a) => a.occurredAt.startsWith(base.date));
      const settledUsd = Number(
        onDay
          .filter((a) => isSettled(a.outcome))
          .reduce((sum, a) => sum + a.amountUsd, 0)
          .toFixed(2),
      );
      return {
        date: base.date,
        label: base.label,
        settledUsd,
        prevSettledUsd: showSample ? base.prevSettledUsd : 0,
        calls: onDay.length,
        blocked: onDay.filter((a) => isAttention(a.outcome)).length,
        isPartial: base.isPartial,
      };
    });

    // 3. Mandates projected from MapaeEngine + metadata (strict single-origin + effective expiry check!)
    const publicMapaes = engine
      .listPublicMapaes()
      .filter((m) => (showSample ? CANONICAL_SAMPLE_IDS.has(m.mandateId) : !CANONICAL_SAMPLE_IDS.has(m.mandateId)));
    const mandates: WorkspaceMandate[] = publicMapaes
      .map((m): WorkspaceMandate => {
        const meta = this.state.mandateMeta[m.mandateId];
        const assistantId = meta?.assistantId ?? resolveAssistantId(m.assistantName);
        const categories =
          meta?.categories && meta.categories.length > 0
            ? meta.categories
            : Array.from(new Set(m.allowedCategories.map((c) => mapCategoryLabel(c))));
        const capUsd = microsToUsd(m.budgetUsdcMicros);
        const spentUsd = microsToUsd(m.spentUsdcMicros);
        const expiresMs = Date.parse(m.expiresAt);
        const isExpired =
          m.status === 'expired' ||
          ((m.status === 'active' || m.status === 'pending_approval') &&
            Number.isFinite(expiresMs) &&
            expiresMs <= nowMs);
        const effectiveStatus: WorkspaceMandate['status'] = isExpired ? 'expired' : mapStatusForMandate(m.status);
        const effectiveAuthorityStatus: MapaeAuthorityStatus = isExpired
          ? 'expired'
          : (m.authorityStatus ?? 'active');
        const ccipStatus: 'none' | 'in_transit' | 'mirrored' | 'simulated' =
          m.ccipStatus === 'simulated' || (envTag === 'Sandbox' && m.ccipStatus === 'propagated')
            ? 'simulated'
            : m.ccipStatus === 'propagated'
              ? 'mirrored'
              : m.ccipStatus === 'dispatched'
                ? 'in_transit'
                : 'none';
        const dests =
          m.parentMandateId !== null && m.parentMandateId !== undefined
            ? [{ chain: 'Ethereum Sepolia', status: ccipStatus }]
            : [
                { chain: 'Ethereum Sepolia', status: ccipStatus },
                { chain: 'Base Sepolia', status: ccipStatus },
              ];
        return {
          id: m.mandateId,
          shortId: meta?.shortId ?? `mp_${m.mandateId.slice(-4)}`,
          parentId: m.parentMandateId ?? null,
          assistantId,
          assistantName: m.assistantName,
          mission: m.task,
          walletId: meta?.walletId ?? 'w-safe-hsk',
          capUsd,
          spentUsd,
          reservedUsd:
            effectiveStatus === 'active'
              ? Math.min(meta?.reservedUsd ?? 0, Math.max(0, Number((capUsd - spentUsd).toFixed(2))))
              : 0,
          allowedMerchants:
            meta?.allowedMerchants && meta.allowedMerchants.length > 0
              ? meta.allowedMerchants
              : Object.values(DEMO_MERCHANTS)
                  .filter((dm) => m.allowedCategories.includes(dm.category))
                  .map((dm) => dm.name),
          categories,
          driftBps: m.driftThresholdBps,
          expiresAt: meta?.expiresLabel ?? formatExpiryLabel(m.expiresAt),
          createdAt: m.createdAt,
          status: effectiveStatus,
          proxyTokenPreview: effectiveStatus === 'expired' ? null : m.proxyTokenPreview,
          // NEVER surface an unverified owner-submitted tx as the anchor hash
          hskTxHash: m.hskIssueTxVerified === true ? (m.hskIssueTxHash ?? null) : (m.hskTxHash ?? null),
          ccipMessageId: m.ccipMessageId ?? null,
          ccipDestinations: dests,
          disposablePassAddress: m.disposablePassAddress ?? null,
          requestId: m.requestId ?? null,
          hskIssueTxHash: m.hskIssueTxHash ?? null,
          ownerWalletAddress: m.ownerWalletAddress ?? null,
          authorityStatus: effectiveAuthorityStatus,
          releasedAuthorityUsd:
            (effectiveAuthorityStatus === 'sealed_closed' || effectiveAuthorityStatus === 'sealed_revoked') &&
            typeof m.releasedAuthorityKrw === 'number'
              ? Number((m.releasedAuthorityKrw / KRW_PER_USDC).toFixed(2))
              : 0,
          ...(typeof m.hskIssueTxVerified === 'boolean' ? { hskIssueTxVerified: m.hskIssueTxVerified } : {}),
          origin: CANONICAL_SAMPLE_IDS.has(m.mandateId) ? 'sample' : 'real',
        };
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    // 4. Heatmap (Sample showcase rows in Sample Mode; dynamic real-assistant rows ONLY in Clean/Real Mode)
    const heatmapDays = days.map((d) => ({ short: d.short, day: d.day, iso: d.date }));
    const todayIso = days[days.length - 1].date;
    const sampleHeatmapConfigs = [
      { assistant: 'Claude Duet', capUsd: 150 },
      { assistant: 'OpenAI dots', capUsd: 200 },
      { assistant: 'Perplexity Computer', capUsd: 150 },
      { assistant: 'Gemini Spark', capUsd: 120 },
      { assistant: 'Grok Bot', capUsd: 90 },
    ] as const;

    const realHeatmapConfigs = (() => {
      const byAssistant = new Map<string, number>();
      for (const m of mandates) {
        byAssistant.set(m.assistantName, Number(((byAssistant.get(m.assistantName) ?? 0) + m.capUsd).toFixed(2)));
      }
      for (const a of activities) {
        if (!byAssistant.has(a.assistantName)) {
          byAssistant.set(a.assistantName, Math.max(100, a.amountUsd));
        }
      }
      return Array.from(byAssistant.entries()).map(([assistant, capUsd]) => ({ assistant, capUsd }));
    })();

    const heatmapConfigs = showSample ? sampleHeatmapConfigs : realHeatmapConfigs;
    const heatmapRows = heatmapConfigs.map(({ assistant, capUsd }) => ({
      assistant,
      cells: days.map((base) => {
        const dayCap = showSample && assistant === 'Claude Duet' && base.date === todayIso ? 108 : capUsd;
        const spentUsd = Number(
          activities
            .filter(
              (a) =>
                a.occurredAt.startsWith(base.date) &&
                a.assistantName === assistant &&
                isSettled(a.outcome),
            )
            .reduce((sum, a) => sum + a.amountUsd, 0)
            .toFixed(2),
        );
        const utilizationPct = dayCap > 0 ? Math.min(100, Math.round((spentUsd / dayCap) * 100)) : 0;
        return {
          day: base.label,
          utilizationPct,
          spentUsd,
          capUsd: dayCap,
          flagged: utilizationPct >= 85,
        };
      }),
    }));

    // 5. Rails (honest zero-call state: 0ms latency & 0% measured rate when 0 calls observed)
    const rails: WorkspaceRailMetric[] = BASE_RAIL_CONFIGS.map((cfg) => {
      const matched = activities.filter((a) => a.rail === cfg.rail);
      const settled = matched.filter((a) => isSettled(a.outcome));
      const volumeUsd = Number(settled.reduce((sum, a) => sum + a.amountUsd, 0).toFixed(2));
      const calls = matched.length;
      const sparkline = days.map((base) => {
        const dayMatches = matched.filter((a) => a.occurredAt.startsWith(base.date));
        if (cfg.rail === 'Chainlink CCIP') return dayMatches.length;
        return Number(
          dayMatches
            .filter((a) => isSettled(a.outcome))
            .reduce((sum, a) => sum + a.amountUsd, 0)
            .toFixed(2),
        );
      });
      // Policy blocks (cap/scope/revoked/drift) are successful guardrail enforcement, not transport failures
      const successRate = calls === 0 ? 0 : 100;
      return {
        ...cfg,
        p50LatencyMs: calls === 0 ? 0 : cfg.p50LatencyMs,
        volumeUsd,
        calls,
        successRate,
        status: this.state.railStatuses[cfg.id] ?? 'Active',
        sparkline,
      };
    });

    // 6. Connections — 100% honest & strict single-origin (ZERO mixing sample calls with real calls!)
    const cutoff24h = nowMs - 24 * 3600 * 1000;
    const projectConnection = (tpl: ConnectionTemplate): WorkspaceConnection => {
      const recordedTimestamps = !showSample
        ? (this.state.connectionCallTimestamps?.[tpl.id] ?? []).filter(
            (ts) => Number.isFinite(Date.parse(ts)) && Date.parse(ts) >= cutoff24h,
          )
        : [];
      const legacyExtra = !showSample ? this.state.connectionExtraCalls[tpl.id] : undefined;
      const legacyWithin24h =
        !showSample &&
        recordedTimestamps.length === 0 &&
        legacyExtra &&
        Number.isFinite(Date.parse(legacyExtra.lastCallIso)) &&
        Date.parse(legacyExtra.lastCallIso) >= cutoff24h
          ? legacyExtra.calls
          : 0;
      const sampleRecentActivities = showSample
        ? activities.filter(
            (a) =>
              a.origin === 'sample' &&
              a.assistantId === tpl.id &&
              Number.isFinite(Date.parse(a.occurredAt)) &&
              Date.parse(a.occurredAt) >= cutoff24h,
          )
        : [];
      const calls24h = showSample
        ? sampleRecentActivities.length
        : recordedTimestamps.length + legacyWithin24h;

      const activeMandates = mandates.filter((m) => m.assistantId === tpl.id && m.status === 'active');
      const activeToken = activeMandates.find((m) => m.proxyTokenPreview)?.proxyTokenPreview ?? null;

      const latestIso = showSample
        ? sampleRecentActivities[0]?.occurredAt
        : recordedTimestamps[recordedTimestamps.length - 1] ??
          (legacyWithin24h > 0 ? legacyExtra?.lastCallIso : undefined);

      const everConnected = !showSample && (legacyExtra?.calls ?? 0) > 0;
      return {
        id: tpl.id,
        name: tpl.name,
        vendor: tpl.vendor,
        surface: tpl.surface,
        status: calls24h > 0 || everConnected ? 'Connected' : 'Ready',
        tokenPreview: activeToken,
        activePasses: activeMandates.length,
        calls24h,
        lastCallAt: latestIso ? formatRelativeFromIso(latestIso) : 'Not called',
        scopes: [...tpl.scopes],
        configSnippet: tpl.buildSnippet(snippetOrigin).replaceAll(`${snippetOrigin}/mcp`, `${snippetOrigin}/mcp${mcpSuffix}`),
      };
    };

    const connections: WorkspaceConnection[] = CONNECTION_TEMPLATES.map(projectConnection);
    // Append dynamic Custom MCP Client row ONLY when an unmatched external client actually interacted
    const customHasActivity =
      !showSample &&
      ((this.state.connectionExtraCalls['conn-custom']?.calls ?? 0) > 0 ||
        (this.state.connectionCallTimestamps?.['conn-custom'] ?? []).some(
          (ts) => Number.isFinite(Date.parse(ts)) && Date.parse(ts) >= cutoff24h,
        ) ||
        mandates.some((m) => m.assistantId === 'conn-custom'));
    if (customHasActivity) {
      connections.push(
        projectConnection({
          id: 'conn-custom',
          name: 'Custom MCP Client',
          vendor: 'External MCP',
          surface: 'Remote MCP',
          scopes: ['Commerce', 'Data API'],
          buildSnippet: (orig) =>
            `"mcpServers": {\n  "mapae": {\n    "type": "http",\n    "url": "${orig}/mcp"\n  }\n}`,
        }),
      );
    }

    // 7. Honest real-time allowance & attention aggregates
    const activeMandatesAll = mandates.filter((m) => m.status === 'active');
    const passRemainingUsd = Number(
      activeMandatesAll
        .reduce((sum, m) => sum + Math.max(0, m.capUsd - m.spentUsd - m.reservedUsd), 0)
        .toFixed(2),
    );
    const connectedWallets = this.state.wallets.filter((w) => w.connected);
    const poolAvailableUsd = Number(
      connectedWallets
        .reduce((sum, w) => sum + Math.max(0, w.balanceUsd - w.reservedUsd), 0)
        .toFixed(2),
    );
    const availablePassAllowanceUsd =
      connectedWallets.length > 0
        ? Number(Math.min(passRemainingUsd, poolAvailableUsd).toFixed(2))
        : passRemainingUsd;
    const activePassCount = activeMandatesAll.length;
    const pendingApprovalCount = mandates.filter((m) => m.status === 'pending').length;
    const heldDriftCount = activities.filter((a) => a.outcome === 'held_drift').length;

    const chainCfg = onchain.network === 'mainnet' ? CHAINS.hskMainnet : CHAINS.hskTestnet;
    const networkLabel = `${onchain.network === 'mainnet' ? 'HSK Mainnet' : 'HSK Testnet'} ${chainCfg.chainId} · ${
      envTag === 'Sandbox' ? 'Sandbox' : 'Live'
    }`;
    const isSampleData = showSample;
    const workspaceVaultAddress = engine.getWorkspaceVaultAddress(workspaceId);
    const liveOnchainBalances = this.state.liveOnchainBalances ?? [];
    const liveOnchainTotalUsd = Number(
      liveOnchainBalances.reduce((sum, c) => sum + (c.rpcOk ? c.balanceUsd : 0), 0).toFixed(4),
    );
    const projectedWallets = showSample
      ? this.state.wallets
      : this.state.wallets.map((w) =>
          w.id === 'w-safe-hsk' || w.id === 'w-base-reserve'
            ? { ...w, address: workspaceVaultAddress }
            : w,
        );

    return {
      workspaceId,
      revision: engine.revision + this.state.workspaceRevision,
      workspaceName: 'Mapae Workspace',
      env: envTag,
      networkLabel,
      isSampleData,
      updatedAt: 'Updated just now',
      monthlyBudgetUsd: 2000,
      availablePassAllowanceUsd,
      activePassCount,
      pendingApprovalCount,
      heldDriftCount,
      ownerWalletAddress: this.state.ownerWalletAddress ?? null,
      walletSiweBound: this.state.walletSiweBound === true,
      workspaceVaultAddress,
      liveOnchainBalances,
      liveOnchainTotalUsd,
      liveOnchainCheckedAt: this.state.liveOnchainCheckedAt ?? null,
      dailySpend,
      heatmapDays,
      heatmapRows,
      wallets: projectedWallets,
      rails,
      connections,
      mandates,
      activities,
      onchain,
    };
  }
}

export function buildUsdToKrw(capUsd: number): number {
  return Math.max(1, Math.round(capUsd * KRW_PER_USDC));
}

export { krwToUsdcMicros };
