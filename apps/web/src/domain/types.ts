export type AppView = 'overview' | 'activity' | 'mandates' | 'wallets' | 'connections';

export type DateRangePreset = '24h' | '7d' | '30d';

export type EnvironmentTag = 'Live' | 'Sandbox';

export type PaymentRailKind =
  | 'HSP Stablecoin'
  | 'EIP-3009 Gasless'
  | 'HTTP 402'
  | 'Standing Mandate'
  | 'Chainlink CCIP';

export type WalletKind = 'EOA' | 'Safe Multisig' | 'Session Vault';

export type MandateLifecycleStatus = 'pending' | 'active' | 'closed' | 'revoked' | 'expired';

export type PaymentOutcome = 'settled' | 'auto_settled' | 'held_drift' | 'blocked_cap' | 'blocked_revoked';

export type CcipPropagationStatus = 'none' | 'in_transit' | 'mirrored';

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
  hskAnchorTx: string | null;
  reason: string;
  hspSteps: HspStepTrace[];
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
  dailySpend: DailySpendPoint[];
  heatmapDays: Array<{ short: string; day: string; iso: string }>;
  heatmapRows: HeatmapRow[];
  wallets: WalletAccount[];
  rails: PaymentRailMetric[];
  connections: AssistantConnection[];
  mandates: MandateItem[];
  activities: ActivityRecord[];
  onchain?: WorkspaceOnchainInfo;
}
