export type HorseGrade = 1 | 2 | 3 | 4 | 5;

export type MapaeStatus =
  | 'pending_approval'
  | 'active'
  | 'closed'
  | 'revoked'
  | 'expired';

export type SettlementMode = 'LIVE' | 'SANDBOX';

export type HspStepName =
  | 'create_order'
  | 'get_order'
  | 'prepare_payment'
  | 'eip712_sign'
  | 'finalize_payment'
  | 'submit_payment'
  | 'query_payment';

export type PaymentDecision =
  | 'settled'
  | 'auto_settled'
  | 'held_price_drift'
  | 'blocked_exceeds_cap'
  | 'blocked_revoked'
  | 'blocked_scope'
  | 'blocked_expired'
  | 'blocked_replay'
  | 'failed_hsp';

export interface MapaeRecord {
  mandateId: string;           // bytes32 hex (keccak256)
  proxyToken: string | null;   // mpt_... — NEVER exposed in public state listing
  assistantName: string;       // e.g. "Claude Desktop"
  task: string;                // e.g. "가습기 구매"
  category: string;            // e.g. "shopping"
  allowedCategories: string[]; // e.g. ["review_api", "shopping"]
  horseGrade: HorseGrade;      // 1~5필 (한도 등급)
  budgetKrw: number;           // e.g. 150000
  budgetUsdcMicros: string;    // 6-decimal USDC raw string
  spentKrw: number;
  spentUsdcMicros: string;
  driftThresholdBps: number;   // default 500 (5%)
  createdAt: string;
  expiresAt: string;
  status: MapaeStatus;
  parentMandateId?: string | null;
  revokedAt?: string | null;
  ccipMessageId?: string | null;
  /**
   * `simulated` = SANDBOX revoke: no Chainlink CCIP message was sent (no fake message ID is ever minted).
   * `dispatched` / `propagated` are reserved for a real CCIP send.
   */
  ccipStatus?: 'none' | 'dispatched' | 'propagated' | 'simulated';
  hskTxHash?: string | null;
  merkleRoot?: string | null;
  /**
   * Disposable 1-time Pass Vault address (EVM). Derived inside MapaeSignerDO from a server-held secret;
   * the private key is NEVER persisted, returned, or logged. Optional only for legacy persisted records —
   * the engine backfills it on load so every live mandate exposes one.
   */
  disposablePassAddress?: string | null;
  /** Global CIBA approval request (`req_...`) that produced this mandate, if any */
  requestId?: string | null;
  /** Optional HSK Mainnet 177 `MapaeRegistry.issue()` tx hash anchored by the owner's 1-time wallet sign */
  hskIssueTxHash?: string | null;
  /** Optional owner wallet address that anchored the pass (wallet disconnects right after signing) */
  ownerWalletAddress?: string | null;
  /**
   * Non-custodial spending-authority lifecycle. Mapae never holds owner funds: closing / revoking a pass
   * only seals the unused cap AUTHORITY (no value is moved anywhere).
   */
  authorityStatus?: MapaeAuthorityStatus;
  /** Unused cap authority (KRW) released & sealed at close / revoke time (0 while pending / active). */
  releasedAuthorityKrw?: number;
  /** Whether the owner-submitted `hskIssueTxHash` was verified on-chain (receipt.status=0x1 to the registry). */
  hskIssueTxVerified?: boolean;
}

export type MapaeAuthorityStatus = 'pending' | 'active' | 'sealed_closed' | 'sealed_revoked' | 'expired';

/** Alias used by V2 docs/UI: a Mapae mandate == MapaeRecord */
export type MapaeMandate = MapaeRecord;

export type CibaRequestStatus = 'pending' | 'approved' | 'rejected' | 'expired';

/** Public (safe) projection of a global CIBA approval request — never contains proxyToken or pollToken */
export interface ApprovalRequestSummary {
  requestId: string;
  status: CibaRequestStatus;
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
  /** true ONLY when the requesting agent authenticated via an OAuth 2.1 Bearer token on `/mcp/oauth` */
  requesterVerified: boolean;
  /** Settlement mode of the workspace serving this summary */
  hspMode: SettlementMode;
  /** Whether `hskIssueTxHash` was verified on-chain (absent when no tx hash was submitted) */
  hskIssueTxVerified?: boolean;
}

/** Public (safe) projection of a global CIBA price-drift approval — never contains driftPollToken */
export interface DriftRequestSummary {
  driftId: string;
  status: CibaRequestStatus;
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

export type MapaePublicView = Omit<MapaeRecord, 'proxyToken'> & {
  hasProxyToken: boolean;
  proxyTokenPreview: string | null;
};

export interface HspQuote {
  orderId: string;
  merchantId: string;
  merchantName: string;
  category: string;
  itemSummary: string;
  amountKrw: number;
  amountUsdcMicros: string;
  /** Server-side authoritative current price (updated only by merchant endpoint, never agent input) */
  liveMerchantAmountKrw?: number;
  payTo: string;
  quotedAt: string;
  expiresAt: string;
  mode: SettlementMode;
  hspFlowId?: string;
  hspPaymentRequestId?: string;
  hspNetwork?: string;
  hspChainId?: number;
  hspTokenAddress?: string;
  hspTokenDecimals?: number;
  hspCoin?: string;
}

export interface PaymentReceipt {
  receiptId: string;
  mandateId: string;
  orderId: string;
  merchantId: string;
  merchantName: string;
  category: string;
  itemSummary: string;
  amountKrw: number;
  amountUsdcMicros: string;
  decision: PaymentDecision;
  reason: string;
  mode: SettlementMode;
  hspSteps: Array<{
    step: HspStepName;
    status: 'ok' | 'blocked' | 'skipped';
    detail: string;
    at: string;
  }>;
  eip712Digest?: string;
  /** Real on-chain settlement tx hash (LIVE only). NEVER populated with simulated values. */
  settlementTxHash?: string;
  /** On-chain settlement chainId (e.g. 11155111 Sepolia, 84532 Base Sepolia, 133 HSK Testnet, 421614 Arbitrum Sepolia) */
  settlementChainId?: number;
  /** HSP Gateway order flow_id for live on-chain settlements */
  hspFlowId?: string;
  /** Real HSK anchor tx hash (LIVE only). NEVER populated with simulated values. */
  hskAnchorTxHash?: string;
  /** true only when the settlement was actually anchored on-chain */
  onchainAnchored?: boolean;
  /** SANDBOX-only deterministic simulation reference (not a transaction hash) */
  sandboxSettlementRef?: string;
  /** SANDBOX-only deterministic simulation reference (not a transaction hash) */
  sandboxAnchorRef?: string;
  idempotencyKey?: string;
  idempotentReplay?: boolean;
  createdAt: string;
  microFoldable: boolean;
}

export interface ArchitectureEvent {
  id: string;
  at: string;
  lane: 'assistant' | 'plugin_proxy' | 'hsp_gateway' | 'hsk_ccip';
  title: string;
  detail: string;
  status: 'ok' | 'warn' | 'blocked';
  txRef?: string;
}

export interface MapaeIssueRequest {
  assistantName: string;
  task: string;
  category: string;
  allowedCategories?: string[];
  budgetKrw: number;
  ttlHours?: number;
  driftThresholdBps?: number;
}
