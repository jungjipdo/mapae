export type AppView = 'overview' | 'activity' | 'mandates' | 'wallets' | 'connections';

export type DateRangePreset = '24h' | '7d';

export type EnvironmentTag = 'Live' | 'Sandbox';

export type PaymentRailKind =
  | 'HSP Stablecoin'
  | 'EIP-3009 Gasless'
  | 'HTTP 402'
  | 'Standing Mandate'
  | 'Chainlink CCIP';

export type WalletKind = 'EOA' | 'Safe Multisig' | 'Session Vault';

export type MandateLifecycleStatus = 'pending' | 'active' | 'closed' | 'revoked' | 'expired';

export type PaymentOutcome =
  | 'settled'
  | 'auto_settled'
  | 'held_drift'
  | 'blocked_cap'
  | 'blocked_revoked'
  | 'blocked_policy';

export type CcipPropagationStatus = 'none' | 'in_transit' | 'mirrored' | 'simulated';

export interface WalletAccount {
  id: string;
  label: string;
  kind: WalletKind;
  address: string;
  chainName: string;
  chainId: number;
  asset: 'USDC' | 'USDT' | 'HSK';
  balanceUsd: number;
  reservedUsd: number;
  verifiedOnchainDepositUsd?: number;
  lastDepositTxHash?: string;
  lastDepositChainId?: number;
  lastDepositSender?: string;
  supportedRails: PaymentRailKind[];
  connected: boolean;
}

export interface PaymentRailMetric {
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

export interface AssistantConnection {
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

export interface HspStepTrace {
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

export interface MandateItem {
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
  status: MandateLifecycleStatus;
  proxyTokenPreview: string | null;
  hskTxHash: string | null;
  ccipMessageId: string | null;
  ccipDestinations: Array<{
    chain: string;
    status: CcipPropagationStatus;
  }>;
  /** V2 1-time scoped spending authority pass (non-custodial cap & reservation) */
  disposablePassAddress?: string | null;
  requestId?: string | null;
  hskIssueTxHash?: string | null;
  ownerWalletAddress?: string | null;
  /** Authority lifecycle of the non-custodial pass (sealing releases the reservation; no token transfer). */
  authorityStatus?: MandateAuthorityStatus;
  releasedAuthorityUsd?: number;
  /** True only when the Worker verified the owner's MapaeRegistry.issue() tx on HSK; false = recorded but unverified. */
  hskIssueTxVerified?: boolean;
  origin?: 'real' | 'sample';
}

export type MandateAuthorityStatus = 'pending' | 'active' | 'sealed_closed' | 'sealed_revoked' | 'expired';

export type ApprovalRequestStatus = 'pending' | 'approved' | 'rejected' | 'expired';

export interface ApprovalRequestSummary {
  requestId: string;
  status: ApprovalRequestStatus;
  assistantName: string;
  task: string;
  capUsd: number;
  budgetKrw: number;
  category: string;
  allowedCategories: string[];
  ttlHours: number;
  driftThresholdBps?: number;
  disposablePassAddress: string;
  expiresAt: string;
  createdAt: string;
  decidedAt: string | null;
  hskIssueTxHash: string | null;
  ownerWalletAddress: string | null;
  registryAddress: string | null;
  chainId: number;
  /** True only for requests created by an OAuth/Bearer-authenticated assistant; otherwise the name is self-declared. */
  requesterVerified: boolean;
  hspMode: 'LIVE' | 'SANDBOX';
  hskIssueTxVerified?: boolean;
}

export interface PublicPassView {
  mandateId?: string;
  assistantName?: string;
  task?: string;
  disposablePassAddress?: string | null;
  hasProxyToken?: boolean;
  proxyTokenPreview?: string | null;
  hskIssueTxHash?: string | null;
  ownerWalletAddress?: string | null;
  expiresAt?: string;
}

export interface DriftRequestSummary {
  driftId: string;
  status: ApprovalRequestStatus;
  mandateId: string;
  orderId: string;
  merchantName: string;
  quotedKrw: number;
  liveKrw: number;
  quotedUsd: number;
  liveUsd: number;
  driftBps: number;
  createdAt: string;
  expiresAt: string;
  decidedAt: string | null;
  driftApprovalId: string | null;
  receiptDecision: string | null;
}

export interface SiweNonceResponse {
  nonce: string;
  expiresAt: string;
  domain: string;
  uri: string;
  chainId: number;
  statement: string;
  messageTemplate: string;
}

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

export interface ActivityRecord {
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
  outcome: PaymentOutcome;
  env: EnvironmentTag;
  orderId: string;
  eip712Digest: string | null;
  settlementTx: string | null;
  settlementChainId?: number | null;
  hspFlowId?: string | null;
  hskAnchorTx: string | null;
  reason: string;
  hspSteps: HspStepTrace[];
  origin?: 'real' | 'sample';
}

export interface DailySpendPoint {
  date: string;
  label: string;
  settledUsd: number;
  prevSettledUsd: number;
  calls: number;
  blocked: number;
  isPartial?: boolean;
}

export interface HeatmapRow {
  assistant: string;
  cells: Array<{
    day: string;
    utilizationPct: number;
    spentUsd: number;
    capUsd: number;
    flagged: boolean;
  }>;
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

export interface WorkspaceSnapshot {
  workspaceId?: string;
  revision?: number;
  workspaceName: string;
  env: EnvironmentTag;
  networkLabel: string;
  updatedAt: string;
  monthlyBudgetUsd: number;
  availablePassAllowanceUsd?: number;
  activePassCount?: number;
  pendingApprovalCount?: number;
  heldDriftCount?: number;
  ownerWalletAddress?: string | null;
  walletSiweBound?: boolean;
  workspaceVaultAddress?: string;
  liveOnchainBalances?: LiveOnchainChainBalance[];
  liveOnchainTotalUsd?: number;
  liveOnchainCheckedAt?: string | null;
  dailySpend: DailySpendPoint[];
  heatmapDays: Array<{ short: string; day: string; iso: string }>;
  heatmapRows: HeatmapRow[];
  wallets: WalletAccount[];
  rails: PaymentRailMetric[];
  connections: AssistantConnection[];
  mandates: MandateItem[];
  activities: ActivityRecord[];
  onchain?: WorkspaceOnchainInfo;
  /** True when the workspace is seeded illustrative sandbox data (never real settlements). */
  isSampleData?: boolean;
}
