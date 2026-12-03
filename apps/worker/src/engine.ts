import type { Hex } from 'viem';
import {
  horseGradeForBudgetKrw,
  krwToUsdcMicros,
  type ArchitectureEvent,
  type HspQuote,
  type MapaeIssueRequest,
  type MapaePublicView,
  type MapaeRecord,
  type PaymentReceipt,
  type SettlementMode,
} from '@mapae/shared';
import {
  computeMerkleRoot,
  deriveDisposablePassAddress,
  deterministicBytes32,
  generateProxyToken,
  randomHex,
} from './crypto.js';
import { HspAdapter } from './hsp-adapter.js';
import { DEMO_MERCHANTS } from './merchants.js';

export const MAX_DELEGATION_DEPTH = 4;

export interface DriftApproval {
  approvalId: string;
  mandateId: string;
  orderId: string;
  approvedAmountKrw: number;
  approvedAmountUsdcMicros: string;
  approvedPayTo: string;
  approvedAt: string;
  expiresAt: string;
  used: boolean;
}

export interface PendingReconciliation {
  orderId: string;
  mandateId: string;
  amountKrw: number;
  amountUsdcMicros: string;
  error: string;
  recordedAt: string;
}

export interface MapaeEngineState {
  revision: number;
  ownerSessionToken: string;
  mapaes: Record<string, MapaeRecord>;
  tokenToMandate: Record<string, string>;
  quotes: Record<string, HspQuote>;
  /** Global replay protection by orderId across the entire delegation tree */
  consumedOrders: Record<string, boolean>;
  /** Orders whose remote submit succeeded or timed out ambiguously (keeps budget reserved) */
  pendingReconciliations: Record<string, PendingReconciliation>;
  driftApprovals: Record<string, DriftApproval>;
  receipts: PaymentReceipt[];
  events: ArchitectureEvent[];
  revokedOnMirror: Record<string, string>;
  /** Private per-workspace fallback vault seed (used only when no server vault secret is injected). NEVER exposed. */
  passVaultSeed?: string;
  /** mandateId -> derivation salt for its disposable pass key (salt alone is useless without the vault secret) */
  passSalts?: Record<string, string>;
}

export interface MapaeEngineOptions {
  /** Server-held secret for deterministic disposable pass derivation (shared by every Signer DO). */
  passVaultSecret?: string;
}

export interface ApprovedIssueParams extends MapaeIssueRequest {
  disposablePassAddress?: string | null;
  passSalt?: string;
  requestId?: string | null;
  hskIssueTxHash?: string | null;
  ownerWalletAddress?: string | null;
}

const TX_HASH_RE = /^0x[0-9a-fA-F]{64}$/;
const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

export function normalizeOptionalTxHash(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !TX_HASH_RE.test(value)) throw new Error('INVALID_HSK_TX_HASH');
  return value.toLowerCase();
}

export function normalizeOptionalAddress(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !EVM_ADDRESS_RE.test(value)) throw new Error('INVALID_OWNER_WALLET_ADDRESS');
  return value.toLowerCase();
}

function sweepStatusFor(status: MapaeRecord['status']): NonNullable<MapaeRecord['sweepStatus']> {
  if (status === 'revoked') return 'revoked_swept';
  if (status === 'closed') return 'swept_to_owner';
  return 'active';
}

export interface PaymentPolicyHooks {
  /** Atomically validate & reserve wallet/rail balance BEFORE async settlement. Returns error reason or null. */
  reservePayment?: (ctx: { mandateId: string; quote: HspQuote; amountUsd: number }) => string | null;
  /** Commit reservation on confirmed settlement */
  commitPayment?: (ctx: { mandateId: string; quote: HspQuote; reservedUsd: number; settledUsd: number }) => void;
  /** Release reservation on confirmed non-ambiguous failure/hold */
  releasePayment?: (ctx: { mandateId: string; quote: HspQuote; reservedUsd: number }) => void;
}

export function createEmptyState(): MapaeEngineState {
  return {
    revision: 1,
    ownerSessionToken: `own_${randomHex(16)}`,
    mapaes: {},
    tokenToMandate: {},
    quotes: {},
    consumedOrders: {},
    pendingReconciliations: {},
    driftApprovals: {},
    receipts: [],
    events: [],
    revokedOnMirror: {},
  };
}

function assertPositiveSafeInt(value: unknown, code: string): number {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n <= 0) {
    throw new Error(code);
  }
  return n;
}

/**
 * Formula-injection safe CSV cell serialization (handles leading BOM, whitespace, CR/LF, and control chars).
 */
export function escapeCsvCell(raw: string): string {
  const strippedLeading = raw.replace(/^[\uFEFF\s\x00-\x1F]+/, '');
  const safe = /^[=+\-@]/.test(strippedLeading) ? `'${raw}` : raw;
  return `"${safe.replaceAll('"', '""')}"`;
}

export function toPublicMapaeView(m: MapaeRecord): MapaePublicView {
  const { proxyToken, ...rest } = m;
  return {
    ...rest,
    hasProxyToken: Boolean(proxyToken),
    proxyTokenPreview: proxyToken ? `${proxyToken.slice(0, 7)}••••` : null,
  };
}

/**
 * Hardened Isolated Credential Proxy & Policy Enforcement Engine.
 * - Enforces MAX_DELEGATION_DEPTH = 4 (matching MapaeRegistry.sol) with cycle & broken-link rejection.
 * - Rejects unknown SKUs, expired quotes, and expired pending mandates.
 * - Binds drift approvals immutably to amount, payee, and 5-minute TTL.
 * - Re-validates authoritative LIVE HSP amounts & unrevoked status immediately before EIP-712 signing.
 * - Preserves reservations on ambiguous post-submit network failures to prevent double-spend retries.
 */
export class MapaeEngine {
  private state: MapaeEngineState;
  private readonly hsp: HspAdapter;
  private readonly policyHooks?: PaymentPolicyHooks;
  private dirty = false;
  private inFlightPayments = 0;
  private readonly passVaultSecretOverride?: string;

  constructor(
    hsp: HspAdapter,
    initialState?: MapaeEngineState,
    policyHooks?: PaymentPolicyHooks,
    options?: MapaeEngineOptions,
  ) {
    this.hsp = hsp;
    this.policyHooks = policyHooks;
    this.passVaultSecretOverride = options?.passVaultSecret;
    this.state = initialState ?? createEmptyState();
    this.normalizeState();
  }

  private normalizeState(): void {
    if (!this.state.ownerSessionToken) {
      this.state.ownerSessionToken = `own_${randomHex(16)}`;
    }
    if (!this.state.driftApprovals) {
      this.state.driftApprovals = {};
    }
    if (!this.state.pendingReconciliations) {
      this.state.pendingReconciliations = {};
    }
    if (!Number.isFinite(this.state.revision)) {
      this.state.revision = 1;
    }
    if (!this.state.passSalts) {
      this.state.passSalts = {};
    }
    if (!this.passVaultSecretOverride && !this.state.passVaultSeed) {
      this.state.passVaultSeed = `pvs_${randomHex(32)}`;
    }
    // Backfill disposable pass vault fields on legacy / seeded records (no revision bump: derived data only)
    for (const m of Object.values(this.state.mapaes)) {
      if (!m.disposablePassAddress) {
        m.disposablePassAddress = this.derivePassAddress(this.state.passSalts[m.mandateId] ?? m.mandateId);
      }
      if (!m.sweepStatus) {
        m.sweepStatus = sweepStatusFor(m.status);
        if (m.sweepStatus !== 'active' && m.sweptAmountKrw === undefined) {
          m.sweptAmountKrw = Math.max(0, m.budgetKrw - m.spentKrw);
        }
      }
    }
  }

  private derivePassAddress(salt: string): string {
    const secret = this.passVaultSecretOverride ?? this.state.passVaultSeed ?? 'mapae-ephemeral';
    return deriveDisposablePassAddress(secret, salt);
  }

  /** Derive a fresh disposable pass address for a salt (e.g. a CIBA requestId). Key never leaves this process. */
  previewDisposablePassAddress(salt: string): string {
    return this.derivePassAddress(salt);
  }

  isKnownProxyToken(proxyToken: string): boolean {
    return Object.prototype.hasOwnProperty.call(this.state.tokenToMandate, proxyToken);
  }

  hasQuote(orderId: string): boolean {
    return Boolean(this.state.quotes[orderId]);
  }

  getQuote(orderId: string): HspQuote | undefined {
    return this.state.quotes[orderId];
  }

  /** Import a server-authoritative quote replicated via the Global Coordinator quoteIndex (never agent input). */
  importQuote(quote: HspQuote): void {
    if (this.state.quotes[quote.orderId]) return;
    this.state.quotes[quote.orderId] = { ...quote };
    this.markDirty();
  }

  snapshot(): MapaeEngineState {
    return this.state;
  }

  get revision(): number {
    return this.state.revision;
  }

  replaceState(nextState: MapaeEngineState): void {
    if (this.inFlightPayments > 0) {
      throw new Error('OPERATION_IN_FLIGHT');
    }
    const nextRev = this.state.revision + 1;
    const prevSeed = this.state.passVaultSeed;
    this.state = {
      ...nextState,
      revision: nextRev,
      ...(prevSeed && !nextState.passVaultSeed ? { passVaultSeed: prevSeed } : {}),
    };
    this.normalizeState();
    this.dirty = true;
  }

  consumeDirtyFlag(): boolean {
    const wasDirty = this.dirty;
    this.dirty = false;
    return wasDirty;
  }

  get mode(): SettlementMode {
    return this.hsp.mode;
  }

  getOwnerSessionToken(): string {
    return this.state.ownerSessionToken;
  }

  verifyOwnerSession(token: string | undefined | null): void {
    if (!token || token !== this.state.ownerSessionToken) {
      throw new Error('OWNER_AUTH_REQUIRED');
    }
  }

  listPublicMapaes(): MapaePublicView[] {
    return Object.values(this.state.mapaes).map(toPublicMapaeView);
  }

  private markDirty(): void {
    this.state.revision += 1;
    this.dirty = true;
  }

  private logEvent(
    lane: ArchitectureEvent['lane'],
    title: string,
    detail: string,
    status: ArchitectureEvent['status'] = 'ok',
    txRef?: string,
  ): void {
    this.state.events.unshift({
      id: `evt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      at: new Date().toISOString(),
      lane,
      title,
      detail,
      status,
      txRef,
    });
    if (this.state.events.length > 80) {
      this.state.events.length = 80;
    }
    this.markDirty();
  }

  requestMapae(req: MapaeIssueRequest | ApprovedIssueParams): MapaePublicView {
    return toPublicMapaeView(this.createPendingRecord(req));
  }

  private createPendingRecord(req: MapaeIssueRequest | ApprovedIssueParams): MapaeRecord {
    const extra = req as ApprovedIssueParams;
    const hskIssueTxHash = normalizeOptionalTxHash(extra.hskIssueTxHash);
    const ownerWalletAddress = normalizeOptionalAddress(extra.ownerWalletAddress);
    if (extra.disposablePassAddress !== undefined && extra.disposablePassAddress !== null) {
      if (!EVM_ADDRESS_RE.test(extra.disposablePassAddress)) throw new Error('INVALID_DISPOSABLE_PASS_ADDRESS');
    }
    const budgetKrw = assertPositiveSafeInt(req.budgetKrw, 'INVALID_BUDGET_KRW');
    const ttlHours = req.ttlHours !== undefined ? assertPositiveSafeInt(req.ttlHours, 'INVALID_TTL') : 12;
    const driftThresholdBps =
      req.driftThresholdBps !== undefined ? assertPositiveSafeInt(req.driftThresholdBps, 'INVALID_DRIFT_BPS') : 500;

    const now = Date.now();
    const mandateId = deterministicBytes32(`mapae:${req.assistantName}:${req.task}:${now}:${randomHex(8)}`);
    const horseGrade = horseGradeForBudgetKrw(budgetKrw);
    const budgetUsdcMicros = krwToUsdcMicros(budgetKrw);
    const allowedCategories =
      req.allowedCategories && req.allowedCategories.length > 0
        ? req.allowedCategories
        : [req.category, 'review_api'];

    const passSalt = extra.passSalt ?? mandateId;
    const record: MapaeRecord = {
      mandateId,
      proxyToken: null,
      assistantName: req.assistantName,
      task: req.task,
      category: req.category,
      allowedCategories,
      horseGrade,
      budgetKrw,
      budgetUsdcMicros,
      spentKrw: 0,
      spentUsdcMicros: '0',
      driftThresholdBps,
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + ttlHours * 3600 * 1000).toISOString(),
      status: 'pending_approval',
      parentMandateId: null,
      revokedAt: null,
      ccipMessageId: null,
      ccipStatus: 'none',
      hskTxHash: null,
      merkleRoot: null,
      disposablePassAddress: extra.disposablePassAddress ?? this.derivePassAddress(passSalt),
      requestId: extra.requestId ?? null,
      hskIssueTxHash,
      ownerWalletAddress,
      sweepStatus: 'active',
    };

    this.state.mapaes[mandateId] = record;
    this.state.passSalts![mandateId] = passSalt;
    this.logEvent(
      'assistant',
      `${req.assistantName} 마패 발급 요청`,
      `${req.task} · 말 ${horseGrade}필 · 한도 ₩${budgetKrw.toLocaleString('ko-KR')}`,
      'ok',
    );
    return record;
  }

  /**
   * CIBA out-of-band approval: create + approve a mandate in THIS (owner's) workspace in one atomic step.
   * Returns the raw record (with proxyToken) for internal use only — callers must never echo it to browsers.
   */
  issueApprovedMandate(params: ApprovedIssueParams): MapaeRecord {
    const pending = this.createPendingRecord(params);
    return this.approveMapae(this.state.ownerSessionToken, pending.mandateId);
  }

  /** Attach CIBA / 1-time wallet anchoring metadata to an existing mandate (owner-side). */
  attachPassMetadata(
    mandateId: string,
    meta: { requestId?: string | null; hskIssueTxHash?: unknown; ownerWalletAddress?: unknown },
  ): MapaeRecord {
    const m = this.state.mapaes[mandateId];
    if (!m) throw new Error('MAPAE_NOT_FOUND');
    if (meta.requestId !== undefined) m.requestId = meta.requestId;
    const tx = normalizeOptionalTxHash(meta.hskIssueTxHash);
    if (tx) m.hskIssueTxHash = tx;
    const addr = normalizeOptionalAddress(meta.ownerWalletAddress);
    if (addr) m.ownerWalletAddress = addr;
    this.markDirty();
    return m;
  }

  /**
   * Owner-only 1-tap approval. Returns the scoped mpt_ proxy token ONCE.
   */
  approveMapae(
    ownerSessionToken: string | undefined,
    mandateId: string,
    overrideBudgetKrw?: number,
  ): MapaeRecord {
    this.verifyOwnerSession(ownerSessionToken);
    const m = this.state.mapaes[mandateId];
    if (!m) throw new Error('MAPAE_NOT_FOUND');
    if (m.status !== 'pending_approval') throw new Error(`INVALID_STATE:${m.status}`);
    if (Date.parse(m.expiresAt) <= Date.now()) {
      m.status = 'expired';
      this.markDirty();
      throw new Error('MAPAE_EXPIRED');
    }

    if (overrideBudgetKrw !== undefined) {
      const validOverride = assertPositiveSafeInt(overrideBudgetKrw, 'INVALID_BUDGET_KRW');
      m.budgetKrw = validOverride;
      m.horseGrade = horseGradeForBudgetKrw(validOverride);
      m.budgetUsdcMicros = krwToUsdcMicros(validOverride);
    }

    const proxyToken = generateProxyToken();
    m.proxyToken = proxyToken;
    m.status = 'active';
    m.hskTxHash = deterministicBytes32(`hsk-issue:${mandateId}:${m.budgetUsdcMicros}`);
    this.state.tokenToMandate[proxyToken] = mandateId;
    this.markDirty();

    this.logEvent(
      'plugin_proxy',
      '모바일 1탭 승인 및 대리 토큰 발급',
      `비서 VM 키 0개 · 대리 토큰 ${proxyToken.slice(0, 10)}•••• 발급`,
      'ok',
      m.hskTxHash,
    );
    this.logEvent(
      'hsk_ccip',
      'MapaeRegistry.issue 온체인 기록',
      `말 ${m.horseGrade}필 · 누적 한도 ${m.budgetUsdcMicros} micro-USDC`,
      'ok',
      m.hskTxHash,
    );
    return m;
  }

  /**
   * Owner-only 1-tap confirmation bound immutably to the exact current price, payee, and 5-minute TTL.
   */
  approvePriceDrift(
    ownerSessionToken: string | undefined,
    mandateId: string,
    orderId: string,
  ): DriftApproval {
    this.verifyOwnerSession(ownerSessionToken);
    const m = this.state.mapaes[mandateId];
    if (!m) throw new Error('MAPAE_NOT_FOUND');
    const quote = this.state.quotes[orderId];
    if (!quote) throw new Error('QUOTE_NOT_FOUND');
    if (Date.parse(quote.expiresAt) <= Date.now()) {
      throw new Error('QUOTE_EXPIRED');
    }

    const approvedAmountKrw = quote.liveMerchantAmountKrw ?? quote.amountKrw;
    const approvedAmountUsdcMicros =
      approvedAmountKrw === quote.amountKrw ? quote.amountUsdcMicros : krwToUsdcMicros(approvedAmountKrw);
    const now = Date.now();
    const approvalId = `drift_${randomHex(12)}`;
    const approval: DriftApproval = {
      approvalId,
      mandateId,
      orderId,
      approvedAmountKrw,
      approvedAmountUsdcMicros,
      approvedPayTo: quote.payTo,
      approvedAt: new Date(now).toISOString(),
      expiresAt: new Date(now + 5 * 60 * 1000).toISOString(),
      used: false,
    };
    this.state.driftApprovals[approvalId] = approval;
    this.markDirty();
    this.logEvent('plugin_proxy', '가격 드리프트 1탭 재승인', `주문 ${orderId} 승인됨`, 'ok');
    return approval;
  }

  /**
   * Owner-only 1-tap drift confirmation + immediate isolated settlement inside Signer DO.
   */
  async settleHeldOrderAsOwner(
    ownerSessionToken: string | undefined,
    mandateId: string,
    orderId: string,
  ): Promise<PaymentReceipt> {
    const approval = this.approvePriceDrift(ownerSessionToken, mandateId, orderId);
    const m = this.state.mapaes[mandateId];
    if (!m?.proxyToken) {
      throw new Error('MANDATE_INACTIVE');
    }
    return this.payWithProxyToken({
      orderId,
      proxyToken: m.proxyToken,
      driftApprovalId: approval.approvalId,
    });
  }

  /**
   * Delegate a bounded child Mapae. Enforces MAX_DELEGATION_DEPTH = 4 (matching MapaeRegistry.sol).
   */
  delegateMapae(
    auth: { proxyToken?: string; ownerSessionToken?: string },
    parentMandateId: string,
    subAgentName: string,
    subBudgetKrw: number,
  ): MapaeRecord {
    const validSubBudget = assertPositiveSafeInt(subBudgetKrw, 'INVALID_BUDGET_KRW');
    const parent = this.state.mapaes[parentMandateId];
    if (!parent) throw new Error('PARENT_NOT_FOUND');

    const tokenMatchesParent =
      Boolean(auth.proxyToken) && this.state.tokenToMandate[auth.proxyToken!] === parentMandateId;
    const ownerMatches =
      Boolean(auth.ownerSessionToken) && auth.ownerSessionToken === this.state.ownerSessionToken;
    if (!tokenMatchesParent && !ownerMatches) {
      throw new Error('UNAUTHORIZED_DELEGATE');
    }

    const parentChain = this.getAncestorChain(parentMandateId);
    const parentDepth = parentChain.length - 1;
    if (parentDepth + 1 > MAX_DELEGATION_DEPTH) {
      throw new Error('DELEGATION_DEPTH_EXCEEDED');
    }

    if (!this.isEffectiveActive(parentMandateId)) throw new Error('PARENT_INACTIVE');

    const parentRemainingKrw = parent.budgetKrw - parent.spentKrw;
    if (validSubBudget > parentRemainingKrw) {
      throw new Error('EXCEEDS_PARENT_REMAINING_CAP');
    }

    const now = Date.now();
    const childId = deterministicBytes32(`child:${parentMandateId}:${subAgentName}:${now}:${randomHex(6)}`);
    const proxyToken = generateProxyToken();
    const child: MapaeRecord = {
      mandateId: childId,
      proxyToken,
      assistantName: subAgentName,
      task: `${parent.task} (위임)`,
      category: parent.category,
      allowedCategories: [...parent.allowedCategories],
      horseGrade: horseGradeForBudgetKrw(validSubBudget),
      budgetKrw: validSubBudget,
      budgetUsdcMicros: krwToUsdcMicros(validSubBudget),
      spentKrw: 0,
      spentUsdcMicros: '0',
      driftThresholdBps: parent.driftThresholdBps,
      createdAt: new Date(now).toISOString(),
      expiresAt: parent.expiresAt,
      status: 'active',
      parentMandateId,
      revokedAt: null,
      ccipMessageId: null,
      ccipStatus: 'none',
      hskTxHash: deterministicBytes32(`hsk-delegate:${parentMandateId}:${childId}`),
      merkleRoot: null,
      disposablePassAddress: this.derivePassAddress(childId),
      requestId: null,
      hskIssueTxHash: null,
      ownerWalletAddress: parent.ownerWalletAddress ?? null,
      sweepStatus: 'active',
    };

    this.state.mapaes[childId] = child;
    this.state.passSalts![childId] = childId;
    this.state.tokenToMandate[proxyToken] = childId;
    this.markDirty();
    this.logEvent(
      'hsk_ccip',
      'MapaeRegistry.delegate 하위 마패 위임',
      `${subAgentName} · 한도 ₩${validSubBudget.toLocaleString('ko-KR')}`,
      'ok',
      child.hskTxHash ?? undefined,
    );
    return child;
  }

  async createQuote(params: { merchantId: string; sku?: string }): Promise<HspQuote> {
    const merchant = DEMO_MERCHANTS[params.merchantId];
    if (!merchant) throw new Error(`UNKNOWN_MERCHANT:${params.merchantId}`);

    let item = merchant.items[0];
    if (params.sku !== undefined && params.sku !== '') {
      const matched = merchant.items.find((i) => i.sku === params.sku);
      if (!matched) {
        throw new Error(`UNKNOWN_SKU:${params.sku}`);
      }
      item = matched;
    }

    const quote = await this.hsp.createOrder({
      merchantId: merchant.id,
      merchantName: merchant.name,
      category: merchant.category,
      itemSummary: item.title,
      amountKrw: item.amountKrw,
      payTo: merchant.payTo,
    });

    if (this.hsp.mode === 'SANDBOX' && item.liveSurgeAmountKrw) {
      quote.liveMerchantAmountKrw = item.liveSurgeAmountKrw;
    }

    this.state.quotes[quote.orderId] = quote;
    this.markDirty();
    this.logEvent(
      'hsp_gateway',
      `HSP 견적 생성 (${merchant.name})`,
      `${item.title} · ₩${item.amountKrw.toLocaleString('ko-KR')}`,
      'ok',
      quote.orderId,
    );
    return quote;
  }

  /**
   * Server-side merchant price mutation hook (SANDBOX + HomeCraft orders only).
   */
  simulateMerchantPriceChange(orderId: string, newAmountKrw: number): HspQuote {
    if (this.hsp.mode !== 'SANDBOX') {
      throw new Error('PRICE_MUTATION_SANDBOX_ONLY');
    }
    const valid = assertPositiveSafeInt(newAmountKrw, 'INVALID_AMOUNT_KRW');
    const quote = this.state.quotes[orderId];
    if (!quote) throw new Error('QUOTE_NOT_FOUND');
    if (quote.merchantId !== 'homecraft') {
      throw new Error('PRICE_MUTATION_MERCHANT_FORBIDDEN');
    }
    quote.liveMerchantAmountKrw = valid;
    this.markDirty();
    return quote;
  }

  async payWithProxyToken(params: {
    orderId: string;
    proxyToken: string;
    driftApprovalId?: string;
    idempotencyKey?: string;
  }): Promise<PaymentReceipt> {
    const normalizedIdempotencyKey =
      typeof params.idempotencyKey === 'string' && params.idempotencyKey.trim().length > 0
        ? params.idempotencyKey.trim().slice(0, 128)
        : undefined;
    const mandateId = this.state.tokenToMandate[params.proxyToken];
    if (!mandateId) throw new Error('INVALID_PROXY_TOKEN');
    const m = this.state.mapaes[mandateId];
    if (!m) throw new Error('MAPAE_NOT_FOUND');

    const quote = this.state.quotes[params.orderId];
    if (!quote) throw new Error('QUOTE_NOT_FOUND');

    const merchant = DEMO_MERCHANTS[quote.merchantId];
    const microFoldable =
      merchant?.items.some((i) => i.title === quote.itemSummary && i.microFoldable) ??
      quote.category === 'review_api';

    const effectiveAmountKrw = quote.liveMerchantAmountKrw ?? quote.amountKrw;
    const effectiveAmountMicros =
      effectiveAmountKrw === quote.amountKrw
        ? quote.amountUsdcMicros
        : krwToUsdcMicros(effectiveAmountKrw);

    const makeBlockedReceipt = (
      decision: PaymentReceipt['decision'],
      reason: string,
      hspSteps: PaymentReceipt['hspSteps'] = [],
    ): PaymentReceipt => {
      const receipt: PaymentReceipt = {
        receiptId: `rcpt_${Date.now().toString(36)}_${randomHex(3)}`,
        mandateId,
        orderId: quote.orderId,
        merchantId: quote.merchantId,
        merchantName: quote.merchantName,
        category: quote.category,
        itemSummary: quote.itemSummary,
        amountKrw: effectiveAmountKrw,
        amountUsdcMicros: effectiveAmountMicros,
        decision,
        reason,
        mode: this.hsp.mode,
        hspSteps,
        createdAt: new Date().toISOString(),
        microFoldable: false,
      };
      this.state.receipts.unshift(receipt);
      this.markDirty();
      return receipt;
    };

    // 1. Strict ancestor chain & expiration check
    const chain = this.getAncestorChain(mandateId);
    const now = Date.now();
    if (chain.some((node) => node.status === 'expired' || Date.parse(node.expiresAt) <= now)) {
      const reason = 'MapaeExpired · validity window elapsed';
      this.logEvent('hsk_ccip', '만료 마패 결제 차단', reason, 'blocked');
      return makeBlockedReceipt('blocked_expired', reason);
    }

    if (Date.parse(quote.expiresAt) <= now) {
      const reason = 'QuoteExpired · request a fresh quote';
      this.logEvent('hsp_gateway', '만료 견적 차단', reason, 'blocked');
      return makeBlockedReceipt('blocked_expired', reason);
    }

    // 2. Revocation & closed check across ancestor chain AND CCIP mirror
    const closedNode = chain.find((node) => node.status === 'closed');
    const revokedNode = chain.find(
      (node) => node.status === 'revoked' || Boolean(this.state.revokedOnMirror[node.mandateId]),
    );
    if (revokedNode || closedNode) {
      const reason = revokedNode
        ? 'MandateRevokedOnHSK · blocked on mirror'
        : 'MandateClosed · spending authority sealed';
      this.logEvent('hsk_ccip', revokedNode ? '회수 마패 결제 차단' : '종료 마패 결제 차단', reason, 'blocked');
      return makeBlockedReceipt('blocked_revoked', reason);
    }

    // 3. Scope check
    if (!m.allowedCategories.includes(quote.category)) {
      const reason = `ScopeMismatch · category ${quote.category} not permitted`;
      this.logEvent('plugin_proxy', '허용 범위 이탈 차단', reason, 'blocked');
      return makeBlockedReceipt('blocked_scope', reason);
    }

    // 4. Strict idempotent retry recovery (same mandateId + orderId + idempotencyKey) & global order replay guard
    if (normalizedIdempotencyKey) {
      const priorSettled = this.state.receipts.find(
        (r) =>
          r.mandateId === mandateId &&
          r.orderId === quote.orderId &&
          r.idempotencyKey === normalizedIdempotencyKey &&
          (r.decision === 'settled' || r.decision === 'auto_settled'),
      );
      if (priorSettled) {
        return { ...priorSettled, idempotentReplay: true };
      }
    }
    if (this.state.consumedOrders[quote.orderId] || this.state.pendingReconciliations[quote.orderId]) {
      const reason = `OrderAlreadyConsumed · duplicate order ${quote.orderId}`;
      this.logEvent('hsk_ccip', '중복 주문 차단', reason, 'blocked');
      return makeBlockedReceipt('blocked_replay', reason);
    }

    // 5. Verify one-time owner drift approval bound immutably to amount, payee, and TTL
    let ownerDriftApproved = false;
    let usedApproval: DriftApproval | null = null;
    if (params.driftApprovalId) {
      const cand = this.state.driftApprovals[params.driftApprovalId];
      if (
        cand &&
        !cand.used &&
        cand.mandateId === mandateId &&
        cand.orderId === quote.orderId &&
        Date.parse(cand.expiresAt) > now &&
        cand.approvedAmountUsdcMicros === effectiveAmountMicros &&
        cand.approvedPayTo.toLowerCase() === quote.payTo.toLowerCase()
      ) {
        ownerDriftApproved = true;
        usedApproval = cand;
      }
    }

    // 6. Atomic pre-await budget & wallet reservation across full ancestor chain
    for (const node of chain) {
      const nextSpentMicros = BigInt(node.spentUsdcMicros) + BigInt(effectiveAmountMicros);
      if (nextSpentMicros > BigInt(node.budgetUsdcMicros) || node.spentKrw + effectiveAmountKrw > node.budgetKrw) {
        const remainingKrw = Math.max(0, node.budgetKrw - node.spentKrw);
        const reason = `ExceedsMapaeCap · remaining ₩${remainingKrw.toLocaleString('ko-KR')} < ₩${effectiveAmountKrw.toLocaleString('ko-KR')}`;
        this.logEvent('hsk_ccip', 'MapaeRegistry.consume 한도 초과 차단', reason, 'blocked');
        return makeBlockedReceipt('blocked_exceeds_cap', reason);
      }
    }

    const effectiveAmountUsd = Number((Number(effectiveAmountMicros) / 1_000_000).toFixed(2));
    if (this.policyHooks?.reservePayment) {
      const policyErr = this.policyHooks.reservePayment({
        mandateId,
        quote,
        amountUsd: effectiveAmountUsd,
      });
      if (policyErr) {
        this.logEvent('plugin_proxy', '지갑·레일 정책 차단', policyErr, 'blocked');
        return makeBlockedReceipt('blocked_scope', policyErr);
      }
    }

    // Reserve synchronously BEFORE awaiting async HSP settlement
    let reservedMicros = BigInt(effectiveAmountMicros);
    let reservedKrw = effectiveAmountKrw;
    const reservedWalletUsd = effectiveAmountUsd;
    for (const node of chain) {
      node.spentKrw += reservedKrw;
      node.spentUsdcMicros = (BigInt(node.spentUsdcMicros) + reservedMicros).toString();
    }
    this.state.consumedOrders[quote.orderId] = true;
    this.markDirty();
    this.inFlightPayments += 1;

    const rollbackReservation = () => {
      for (const node of chain) {
        node.spentKrw -= reservedKrw;
        node.spentUsdcMicros = (BigInt(node.spentUsdcMicros) - reservedMicros).toString();
      }
      delete this.state.consumedOrders[quote.orderId];
      this.policyHooks?.releasePayment?.({
        mandateId,
        quote,
        reservedUsd: reservedWalletUsd,
      });
      this.markDirty();
    };

    let exec;
    try {
      exec = await this.hsp.executeSettlement({
        mandateId: mandateId as Hex,
        quote,
        driftThresholdBps: m.driftThresholdBps,
        ownerDriftApproved,
        beforeSignCheck: ({ liveAmountMicros, liveAmountKrw, livePayTo }) => {
          // Re-verify no ancestor was revoked/closed/expired during async get_order!
          const tsNow = Date.now();
          for (const node of chain) {
            if (node.status === 'revoked' || Boolean(this.state.revokedOnMirror[node.mandateId])) {
              return 'MANDATE_REVOKED_IN_FLIGHT';
            }
            if (node.status === 'closed') return 'MANDATE_CLOSED_IN_FLIGHT';
            if (Date.parse(node.expiresAt) <= tsNow) return 'MAPAE_EXPIRED_IN_FLIGHT';
          }
          // If drift approval was used, confirm authoritative LIVE amount/payee still match approved terms
          if (usedApproval) {
            if (
              usedApproval.approvedAmountUsdcMicros !== liveAmountMicros ||
              usedApproval.approvedPayTo.toLowerCase() !== livePayTo.toLowerCase() ||
              Date.parse(usedApproval.expiresAt) <= tsNow
            ) {
              return 'DRIFT_APPROVAL_TERMS_CHANGED';
            }
          }
          // If LIVE get_order returned a larger authoritative amount than initially reserved, check delta against cap!
          const liveMicrosBig = BigInt(liveAmountMicros);
          if (liveMicrosBig > reservedMicros) {
            const deltaMicros = liveMicrosBig - reservedMicros;
            const deltaKrw = Math.max(0, liveAmountKrw - reservedKrw);
            for (const node of chain) {
              if (
                BigInt(node.spentUsdcMicros) + deltaMicros > BigInt(node.budgetUsdcMicros) ||
                node.spentKrw + deltaKrw > node.budgetKrw
              ) {
                return 'EXCEEDS_MAPAE_CAP_ON_LIVE_QUOTE';
              }
            }
            for (const node of chain) {
              node.spentUsdcMicros = (BigInt(node.spentUsdcMicros) + deltaMicros).toString();
              node.spentKrw += deltaKrw;
            }
            reservedMicros = liveMicrosBig;
            reservedKrw = liveAmountKrw;
            this.markDirty();
          }
          return null;
        },
      });
    } catch (err) {
      rollbackReservation();
      const msg = err instanceof Error ? err.message : 'HSP_EXCEPTION';
      this.logEvent('hsp_gateway', 'HSP 정산 예외', msg, 'blocked');
      return makeBlockedReceipt('failed_hsp', msg);
    } finally {
      this.inFlightPayments = Math.max(0, this.inFlightPayments - 1);
    }

    if (!exec.ok) {
      if (exec.ambiguousSettlement) {
        // Keep reservation & order lock intact for reconciliation to prevent double-spend retries!
        this.state.pendingReconciliations[quote.orderId] = {
          orderId: quote.orderId,
          mandateId,
          amountKrw: reservedKrw,
          amountUsdcMicros: reservedMicros.toString(),
          error: exec.error ?? 'AMBIGUOUS_SETTLEMENT',
          recordedAt: new Date().toISOString(),
        };
        this.markDirty();
        this.logEvent('hsp_gateway', '정산 결과 대조 보류', exec.error ?? 'AMBIGUOUS', 'warn');
        return makeBlockedReceipt('failed_hsp', `PendingReconciliation · ${exec.error ?? 'AMBIGUOUS'}`, exec.steps);
      }

      rollbackReservation();

      if (exec.error?.startsWith('PRICE_DRIFT_HELD:')) {
        const bps = Number(exec.error.split(':')[1] ?? '0');
        const reason = `PriceDriftHeld · +${(bps / 100).toFixed(1)}% above quote`;
        this.logEvent('hsp_gateway', '가격 드리프트 감지 · 결제 보류', reason, 'warn');
        return makeBlockedReceipt('held_price_drift', reason, exec.steps);
      }
      if (exec.error === 'EXCEEDS_MAPAE_CAP_ON_LIVE_QUOTE') {
        return makeBlockedReceipt('blocked_exceeds_cap', 'ExceedsMapaeCap · live merchant quote exceeded cap', exec.steps);
      }
      if (exec.error === 'MANDATE_REVOKED_IN_FLIGHT') {
        return makeBlockedReceipt('blocked_revoked', 'MandateRevokedOnHSK · revoked before signing', exec.steps);
      }
      if (exec.error === 'QUOTE_EXPIRED' || exec.error === 'MAPAE_EXPIRED_IN_FLIGHT') {
        return makeBlockedReceipt('blocked_expired', exec.error, exec.steps);
      }
      this.logEvent('hsp_gateway', 'HSP 정산 실패', exec.error ?? 'UNKNOWN', 'blocked');
      return makeBlockedReceipt('failed_hsp', exec.error ?? 'HSP_FAILED', exec.steps);
    }

    if (usedApproval) {
      usedApproval.used = true;
    }

    // Reconcile downward if settled amount was smaller than reserved
    const finalMicros = BigInt(exec.settledAmountUsdcMicros ?? reservedMicros.toString());
    const finalKrw = exec.settledAmountKrw ?? reservedKrw;
    if (finalMicros < reservedMicros) {
      const refundMicros = reservedMicros - finalMicros;
      const refundKrw = Math.max(0, reservedKrw - finalKrw);
      for (const node of chain) {
        node.spentUsdcMicros = (BigInt(node.spentUsdcMicros) - refundMicros).toString();
        node.spentKrw = Math.max(0, node.spentKrw - refundKrw);
      }
    }

    const decision: PaymentReceipt['decision'] = microFoldable ? 'auto_settled' : 'settled';
    const receipt: PaymentReceipt = {
      receiptId: `rcpt_${Date.now().toString(36)}_${randomHex(3)}`,
      mandateId,
      orderId: quote.orderId,
      merchantId: quote.merchantId,
      merchantName: quote.merchantName,
      category: quote.category,
      itemSummary: quote.itemSummary,
      amountKrw: finalKrw,
      amountUsdcMicros: finalMicros.toString(),
      decision,
      reason: microFoldable
        ? 'Auto-settled within delegated cap'
        : 'Settled via HSP · HSK anchored',
      mode: exec.mode,
      hspSteps: exec.steps,
      eip712Digest: exec.eip712Digest,
      settlementTxHash: exec.settlementTxHash,
      hskAnchorTxHash: exec.hskAnchorTxHash,
      ...(normalizedIdempotencyKey ? { idempotencyKey: normalizedIdempotencyKey } : {}),
      createdAt: new Date().toISOString(),
      microFoldable,
    };
    this.state.receipts.unshift(receipt);
    this.policyHooks?.commitPayment?.({
      mandateId,
      quote,
      reservedUsd: reservedWalletUsd,
      settledUsd: Number((Number(finalMicros) / 1_000_000).toFixed(2)),
    });
    this.markDirty();

    this.logEvent(
      'hsp_gateway',
      `${quote.merchantName} 정산 완료 (${exec.mode})`,
      `₩${receipt.amountKrw.toLocaleString('ko-KR')} · 7단계 통과`,
      'ok',
      exec.settlementTxHash,
    );
    this.logEvent(
      'hsk_ccip',
      'MapaeRegistry.consume 누적 기록',
      `누적 ₩${m.spentKrw.toLocaleString('ko-KR')} / ₩${m.budgetKrw.toLocaleString('ko-KR')}`,
      'ok',
      exec.hskAnchorTxHash,
    );

    return receipt;
  }

  closeMapae(auth: { proxyToken?: string; ownerSessionToken?: string }, mandateId?: string): MapaePublicView {
    if (this.inFlightPayments > 0) {
      throw new Error('OPERATION_IN_FLIGHT');
    }
    let targetId = mandateId;
    if (auth.proxyToken) {
      const fromToken = this.state.tokenToMandate[auth.proxyToken];
      if (!fromToken) throw new Error('INVALID_PROXY_TOKEN');
      if (targetId && targetId !== fromToken) throw new Error('UNAUTHORIZED_CLOSE');
      targetId = fromToken;
    } else {
      this.verifyOwnerSession(auth.ownerSessionToken);
    }

    if (!targetId) throw new Error('MAPAE_NOT_FOUND');
    const m = this.state.mapaes[targetId];
    if (!m) throw new Error('MAPAE_NOT_FOUND');
    if (m.status !== 'active') throw new Error(`INVALID_STATE:${m.status}`);

    const settled = this.state.receipts.filter(
      (r) => r.mandateId === targetId && (r.decision === 'settled' || r.decision === 'auto_settled'),
    );
    const merkleRoot = computeMerkleRoot(
      settled.map((r) => `${r.receiptId}:${r.orderId}:${r.amountUsdcMicros}:${r.settlementTxHash ?? ''}`),
    );
    m.status = 'closed';
    m.merkleRoot = merkleRoot;
    m.sweepStatus = 'swept_to_owner';
    m.sweptAmountKrw = Math.max(0, m.budgetKrw - m.spentKrw);
    this.markDirty();

    this.logEvent(
      'hsk_ccip',
      'MapaeRegistry.anchorReceipts & close',
      `영수증 ${settled.length}건 Merkle Root ${merkleRoot.slice(0, 12)}… 앵커링`,
      'ok',
      merkleRoot,
    );
    return toPublicMapaeView(m);
  }

  /**
   * Owner-only emergency revoke + Chainlink CCIP kill-switch propagation (BFS cascade to all descendants).
   */
  revokeAndPropagate(ownerSessionToken: string | undefined, mandateId: string): MapaePublicView {
    this.verifyOwnerSession(ownerSessionToken);
    const rootTarget = this.state.mapaes[mandateId];
    if (!rootTarget) throw new Error('MAPAE_NOT_FOUND');
    if (rootTarget.status === 'revoked') throw new Error('ALREADY_REVOKED');
    if (rootTarget.status === 'closed') throw new Error('ALREADY_CLOSED');

    const nowIso = new Date().toISOString();
    const ccipMessageId = deterministicBytes32(`ccip-revoke:${mandateId}:${nowIso}`);

    const queue = [mandateId];
    const visited = new Set<string>();
    while (queue.length > 0) {
      const currentId = queue.shift()!;
      if (visited.has(currentId)) continue;
      visited.add(currentId);

      const node = this.state.mapaes[currentId];
      if (!node) continue;
      const wasSealed = node.status === 'closed' || node.status === 'revoked';
      node.status = 'revoked';
      node.revokedAt = nowIso;
      if (!wasSealed) {
        node.sweepStatus = 'revoked_swept';
        node.sweptAmountKrw = Math.max(0, node.budgetKrw - node.spentKrw);
      }
      node.ccipMessageId = ccipMessageId;
      node.ccipStatus = this.hsp.mode === 'LIVE' ? 'dispatched' : 'propagated';
      this.state.revokedOnMirror[currentId] = ccipMessageId;

      for (const candidate of Object.values(this.state.mapaes)) {
        if (candidate.parentMandateId === currentId && !visited.has(candidate.mandateId)) {
          queue.push(candidate.mandateId);
        }
      }
    }

    this.markDirty();
    this.logEvent(
      'hsk_ccip',
      'MapaeRegistry.revokeAndPropagate → Chainlink CCIP',
      `HSK 회수 완료 (하위 ${visited.size - 1}건 연쇄 차단) → Sepolia MapaeMirror 전파 (${ccipMessageId.slice(0, 12)}…)`,
      'warn',
      ccipMessageId,
    );
    return toPublicMapaeView(rootTarget);
  }

  getStatusByProxyToken(proxyToken: string): { mapae: MapaePublicView; receipts: PaymentReceipt[] } {
    const mandateId = this.state.tokenToMandate[proxyToken];
    if (!mandateId) throw new Error('INVALID_PROXY_TOKEN');
    const mapae = this.state.mapaes[mandateId];
    if (!mapae) throw new Error('MAPAE_NOT_FOUND');
    const receipts = this.state.receipts.filter((r) => r.mandateId === mandateId);
    return { mapae: toPublicMapaeView(mapae), receipts };
  }

  exportReceiptsCsv(): string {
    const header = [
      'created_at',
      'mandate_id',
      'merchant',
      'item',
      'amount_krw',
      'amount_usdc',
      'decision',
      'mode',
      'settlement_tx',
      'hsk_anchor_tx',
    ].join(',');
    const rows = this.state.receipts.map((r) => {
      const usdc = (Number(r.amountUsdcMicros) / 1_000_000).toFixed(4);
      return [
        escapeCsvCell(r.createdAt),
        escapeCsvCell(r.mandateId),
        escapeCsvCell(r.merchantName),
        escapeCsvCell(r.itemSummary),
        String(r.amountKrw),
        usdc,
        escapeCsvCell(r.decision),
        escapeCsvCell(r.mode),
        escapeCsvCell(r.settlementTxHash ?? ''),
        escapeCsvCell(r.hskAnchorTxHash ?? ''),
      ].join(',');
    });
    return [header, ...rows].join('\n');
  }

  private getAncestorChain(mandateId: string): MapaeRecord[] {
    const chain: MapaeRecord[] = [];
    const seen = new Set<string>();
    let cursor: string | null | undefined = mandateId;
    while (cursor) {
      if (seen.has(cursor)) {
        throw new Error('DELEGATION_CYCLE_DETECTED');
      }
      if (chain.length > MAX_DELEGATION_DEPTH) {
        throw new Error('DELEGATION_DEPTH_EXCEEDED');
      }
      const node: MapaeRecord | undefined = this.state.mapaes[cursor];
      if (!node) {
        throw new Error('BROKEN_DELEGATION_CHAIN');
      }
      seen.add(cursor);
      chain.push(node);
      cursor = node.parentMandateId;
    }
    return chain;
  }

  private isEffectiveActive(mandateId: string): boolean {
    const chain = this.getAncestorChain(mandateId);
    if (chain.length === 0) return false;
    const now = Date.now();
    return chain.every((node) => node.status === 'active' && Date.parse(node.expiresAt) > now);
  }
}
