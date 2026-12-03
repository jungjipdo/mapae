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
  ccipStatus?: 'none' | 'dispatched' | 'propagated';
  hskTxHash?: string | null;
  merkleRoot?: string | null;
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
  settlementTxHash?: string;
  hskAnchorTxHash?: string;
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
