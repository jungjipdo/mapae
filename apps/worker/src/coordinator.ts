/**
 * Mapae V2 Global Coordinator — control-plane singleton.
 *
 * Production: runs inside the EXISTING `MAPAE_SIGNER` Durable Object namespace under the dedicated
 * singleton name `global:coordinator:v2` (zero new classes, zero DO migrations). Every key lives in
 * `state.storage` under the `coord:v2:` prefix.
 * Vitest: the exact same `MapaeCoordinator` class runs against `MemoryCoordinatorStorage`.
 *
 * Security invariants:
 *  - Bearer / poll / proxy / refresh tokens are only ever indexed by sha256(token).
 *  - Single-use artifacts (OAuth codes, pairing codes, SIWE nonces) are consumed atomically under a mutex.
 *  - `proxyToken` is only revealed through `pollApproval` to the holder of the matching `pollToken`.
 */
import type { HspQuote } from '@mapae/shared';
import { randomHex, sha256Hex, timingSafeEqualStr } from './crypto.js';

export const COORDINATOR_DO_NAME = 'global:coordinator:v2';
export const COORDINATOR_HEADER = 'X-Mapae-Coordinator';

export const APPROVAL_REQUEST_TTL_MS = 30 * 60 * 1000;
export const DRIFT_REQUEST_TTL_MS = 15 * 60 * 1000;
export const OAUTH_CODE_TTL_MS = 5 * 60 * 1000;
export const OAUTH_ACCESS_TTL_S = 3_600;
export const OAUTH_REFRESH_TTL_MS = 30 * 24 * 3600 * 1000;
export const PAIRING_TTL_MS = 10 * 60 * 1000;
export const SIWE_NONCE_TTL_MS = 5 * 60 * 1000;
export const QUOTE_INDEX_TTL_MS = 2 * 3600 * 1000;
export const OAUTH_SCOPE = 'mapae:payments';
/** Per-IP sliding-window write limit (generous enough for real clients; stops scripted bursts) */
export const RATE_LIMIT_MAX_WRITES = 120;
export const RATE_LIMIT_WINDOW_MS = 60 * 1000;
/** Opportunistic pruning of expired single-use / CIBA records runs at most once per interval */
export const PRUNE_INTERVAL_MS = 60 * 1000;
const PRUNE_BATCH = 200;
const PRUNE_GRACE_MS = 24 * 3600 * 1000;
const MAX_DRIFT_POLL_TOKENS = 8;

export type CibaStatus = 'pending' | 'approved' | 'rejected' | 'expired';

export interface ApprovalRequestRecord {
  requestId: string;
  pollTokenHash: string;
  sourceWorkspaceId: string;
  mandateId: string;
  assistantName: string;
  task: string;
  budgetKrw: number;
  capUsd: number;
  /** Exact requested cap in 6-decimal micro-USDC (e.g. "150000000" for $150) */
  budgetUsdcMicros?: string;
  category: string;
  allowedCategories: string[];
  ttlHours: number;
  driftThresholdBps?: number;
  disposablePassAddress: string;
  /** true ONLY when the requesting agent authenticated with an OAuth 2.1 Bearer token on `/mcp/oauth` */
  requesterVerified?: boolean;
  status: CibaStatus;
  approvedWorkspaceId?: string;
  approvedMandateId?: string;
  proxyToken?: string;
  hskIssueTxHash?: string | null;
  hskIssueTxVerified?: boolean;
  ownerWalletAddress?: string | null;
  approvedBudgetKrw?: number;
  approvedCapUsd?: number;
  mandateExpiresAt?: string;
  /** true between claim and finalize (token not minted yet) */
  finalizing?: boolean;
  createdAt: string;
  expiresAt: string;
  decidedAt?: string;
}

export interface DriftRequestRecord {
  driftId: string;
  pollTokenHash: string;
  /** Extra poll-token hashes issued to retries that were deduplicated onto this drift hold */
  altPollTokenHashes?: string[];
  workspaceId: string;
  mandateId: string;
  orderId: string;
  merchantName: string;
  quotedKrw: number;
  liveKrw: number;
  driftBps: number;
  status: CibaStatus;
  driftApprovalId?: string;
  receiptId?: string;
  receiptDecision?: string;
  createdAt: string;
  expiresAt: string;
  decidedAt?: string;
}

export interface TokenIndexEntry {
  workspaceId: string;
  mandateId: string;
  disposablePassAddress: string | null;
}

export interface QuoteIndexEntry {
  workspaceId: string;
  quote: HspQuote;
  claimedByWorkspaceId?: string;
  indexedAt: string;
}

export interface OAuthClientRecord {
  clientId: string;
  clientName: string;
  redirectUris: string[];
  createdAt: string;
}

export interface OAuthCodeRecord {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  resource: string;
  scopes: string[];
  workspaceId: string;
  accountLabel: string;
  expiresAt: number;
  /** Redeemed tombstone: a replayed code revokes the token family minted from it */
  used?: boolean;
  familyId?: string;
}

export interface OAuthAccessRecord {
  workspaceId: string;
  clientId: string;
  accountLabel: string;
  scopes: string[];
  resource: string;
  familyId?: string;
  expiresAt: number;
}

export interface OAuthRefreshRecord {
  workspaceId: string;
  clientId: string;
  accountLabel: string;
  scopes: string[];
  resource: string;
  familyId?: string;
  used?: boolean;
  expiresAt: number;
}

interface OAuthTokenFamilyRecord {
  accessKeys: string[];
  refreshKeys: string[];
}

export interface DevicePairingRecord {
  code: string;
  shortCode?: string;
  workspaceId: string;
  ownerCookieSecret: string;
  createdAt: string;
  expiresAt: string;
  claimed: boolean;
}

export interface WalletAccountRecord {
  address: string;
  workspaceId: string;
  ownerCookieSecret: string;
  createdAt: string;
}

export interface OAuthTokenPair {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  refresh_token: string;
  scope: string;
}

export class CoordinatorError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

/** Minimal async KV abstraction satisfied by both DurableObjectStorage and an in-memory Map. */
export interface CoordinatorStorage {
  get<T>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<boolean>;
  /** Optional prefix scan (bounded) used for opportunistic pruning */
  list?<T>(prefix: string, limit: number): Promise<Map<string, T>>;
}

export class MemoryCoordinatorStorage implements CoordinatorStorage {
  private readonly map = new Map<string, string>();
  async get<T>(key: string): Promise<T | undefined> {
    const raw = this.map.get(key);
    return raw === undefined ? undefined : (JSON.parse(raw) as T);
  }
  async put<T>(key: string, value: T): Promise<void> {
    this.map.set(key, JSON.stringify(value));
  }
  async delete(key: string): Promise<boolean> {
    return this.map.delete(key);
  }
  async list<T>(prefix: string, limit: number): Promise<Map<string, T>> {
    const out = new Map<string, T>();
    for (const [k, raw] of this.map) {
      if (out.size >= limit) break;
      if (k.startsWith(prefix)) out.set(k, JSON.parse(raw) as T);
    }
    return out;
  }
}

export class DurableCoordinatorStorage implements CoordinatorStorage {
  constructor(private readonly storage: DurableObjectStorage) {}
  get<T>(key: string): Promise<T | undefined> {
    return this.storage.get<T>(key);
  }
  put<T>(key: string, value: T): Promise<void> {
    return this.storage.put(key, value);
  }
  delete(key: string): Promise<boolean> {
    return this.storage.delete(key);
  }
  list<T>(prefix: string, limit: number): Promise<Map<string, T>> {
    return this.storage.list<T>({ prefix, limit });
  }
}

const K = {
  approval: (id: string) => `coord:v2:approval:${id}`,
  drift: (id: string) => `coord:v2:drift:${id}`,
  token: (hash: string) => `coord:v2:token:${hash}`,
  quote: (orderId: string) => `coord:v2:quote:${orderId}`,
  client: (id: string) => `coord:v2:oauth_client:${id}`,
  code: (hash: string) => `coord:v2:oauth_code:${hash}`,
  access: (hash: string) => `coord:v2:oauth_access:${hash}`,
  refresh: (hash: string) => `coord:v2:oauth_refresh:${hash}`,
  pair: (code: string) => `coord:v2:pair:${code}`,
  pairShort: (shortCode: string) => `coord:v2:pair_short:${shortCode}`,
  wallet: (addr: string) => `coord:v2:wallet:${addr}`,
  nonce: (nonce: string) => `coord:v2:siwe_nonce:${nonce}`,
  driftIdx: (workspaceId: string, mandateId: string, orderId: string) =>
    `coord:v2:drift_idx:${workspaceId}:${mandateId}:${orderId}`,
  rate: (bucket: string) => `coord:v2:rl:${bucket}`,
  /** claimedAnchorTxs: txHash (lowercase) → requestId (1-time owner anchor tx replay lock) */
  anchorTx: (txHash: string) => `coord:v2:anchor_tx:${txHash}`,
  /** claimedDepositTxs: (chainId, txHash) → workspaceId (1-time on-chain USDC deposit replay lock) */
  depositTx: (chainId: number, txHash: string) => `coord:v2:deposit_tx:${chainId}:${txHash}`,
};

const TX_HASH_RE = /^0x[0-9a-f]{64}$/;

const PREFIX = {
  approval: 'coord:v2:approval:',
  drift: 'coord:v2:drift:',
  pair: 'coord:v2:pair:',
  nonce: 'coord:v2:siwe_nonce:',
  code: 'coord:v2:oauth_code:',
  rate: 'coord:v2:rl:',
};

const REQUEST_ID_RE = /^req_[a-f0-9]{32}$/;
const DRIFT_ID_RE = /^drift_[a-f0-9]{32}$/;
const PAIR_CODE_RE = /^pair_[a-f0-9]{24}$/;
const PAIR_SHORT_RE = /^\d{6}$/;
const PAIR_URL_EXTRACT_RE = /\/pair\/(pair_[a-f0-9]{24})(?:[/?#]|$)/i;
const WORKSPACE_ID_RE = /^[a-zA-Z0-9_-]{3,48}$/;
const ADDRESS_RE = /^0x[0-9a-f]{40}$/;

function nowIso(): string {
  return new Date().toISOString();
}

/** Everything the coordinator can do — the DO RPC client mirrors this interface exactly. */
export interface CoordinatorApi {
  createApprovalRequest(args: {
    sourceWorkspaceId: string;
    mandateId: string;
    assistantName: string;
    task: string;
    budgetKrw: number;
    capUsd: number;
    category: string;
    allowedCategories: string[];
    ttlHours: number;
    driftThresholdBps?: number;
    disposablePassAddress: string;
    requestId: string;
    pollToken: string;
    requesterVerified?: boolean;
    budgetUsdcMicros?: string;
  }): Promise<ApprovalRequestRecord>;
  getApprovalRequest(args: { requestId: string }): Promise<ApprovalRequestRecord | null>;
  claimApproval(args: { requestId: string; approvedWorkspaceId: string }): Promise<ApprovalRequestRecord>;
  releaseApproval(args: { requestId: string }): Promise<void>;
  finalizeApproval(args: {
    requestId: string;
    approvedWorkspaceId: string;
    mandateId: string;
    proxyToken: string;
    hskIssueTxHash: string | null;
    hskIssueTxVerified?: boolean;
    ownerWalletAddress: string | null;
    approvedBudgetKrw: number;
    approvedCapUsd: number;
    mandateExpiresAt: string;
  }): Promise<ApprovalRequestRecord>;
  rejectApproval(args: { requestId: string }): Promise<ApprovalRequestRecord>;
  pollApproval(args: { requestId: string; pollToken: string }): Promise<ApprovalRequestRecord>;

  createDriftRequest(args: {
    workspaceId: string;
    mandateId: string;
    orderId: string;
    merchantName: string;
    quotedKrw: number;
    liveKrw: number;
    driftBps: number;
    driftId: string;
    pollToken: string;
  }): Promise<DriftRequestRecord>;
  getDriftRequest(args: { driftId: string }): Promise<DriftRequestRecord | null>;
  decideDrift(args: {
    driftId: string;
    workspaceId: string;
    decision: 'approve' | 'reject';
    driftApprovalId?: string;
    receiptId?: string;
    receiptDecision?: string;
  }): Promise<DriftRequestRecord>;
  pollDrift(args: { driftId: string; pollToken: string }): Promise<DriftRequestRecord>;

  indexProxyToken(args: { proxyToken: string; entry: TokenIndexEntry }): Promise<void>;
  lookupProxyToken(args: { proxyToken: string }): Promise<TokenIndexEntry | null>;

  indexQuote(args: { workspaceId: string; quote: HspQuote }): Promise<void>;
  getQuote(args: { orderId: string }): Promise<QuoteIndexEntry | null>;
  claimQuote(args: { orderId: string; workspaceId: string }): Promise<{ ok: boolean; entry: QuoteIndexEntry | null }>;

  registerOAuthClient(args: { clientName: string; redirectUris: string[] }): Promise<OAuthClientRecord>;
  getOAuthClient(args: { clientId: string }): Promise<OAuthClientRecord | null>;
  createAuthCode(args: Omit<OAuthCodeRecord, 'expiresAt'>): Promise<{ code: string; expiresAt: number }>;
  exchangeAuthCode(args: {
    code: string;
    clientId: string;
    redirectUri: string;
    codeVerifierChallenge: string;
    resource: string | null;
  }): Promise<OAuthTokenPair & { workspaceId: string }>;
  refreshOAuthToken(args: {
    refreshToken: string;
    clientId: string;
    resource: string | null;
  }): Promise<OAuthTokenPair & { workspaceId: string }>;
  resolveAccessToken(args: { accessToken: string }): Promise<OAuthAccessRecord | null>;

  createPairing(args: { workspaceId: string; ownerCookieSecret: string }): Promise<DevicePairingRecord>;
  claimPairing(args: { code: string }): Promise<DevicePairingRecord>;

  createSiweNonce(): Promise<{ nonce: string; expiresAt: string }>;
  consumeSiweNonce(args: { nonce: string }): Promise<boolean>;
  bindWallet(args: {
    address: string;
    proposedWorkspaceId: string;
    proposedOwnerCookieSecret: string;
  }): Promise<WalletAccountRecord & { created: boolean }>;

  /** Atomically bind an owner anchor tx hash to exactly ONE approval request (replay lock). */
  claimAnchorTx(args: { txHash: string; requestId: string }): Promise<{ ok: boolean; existingRequestId?: string }>;
  /** Release an anchor tx claim held by `requestId` (rollback before finalize). */
  releaseAnchorTx(args: { txHash: string; requestId: string }): Promise<void>;

  /** Atomically bind a verified on-chain USDC deposit tx hash to exactly ONE vault credit (replay lock). */
  claimDepositTx(args: { chainId: number; txHash: string; workspaceId: string }): Promise<{ ok: boolean; existingWorkspaceId?: string }>;
  /** Release a deposit tx claim held by `workspaceId` on rollback. */
  releaseDepositTx(args: { chainId: number; txHash: string; workspaceId: string }): Promise<void>;

  /** Keep a SIWE-bound wallet record synced when an owner rotates workspace credentials (sign out all devices). */
  updateWalletSecret(args: { address: string; workspaceId: string; ownerCookieSecret: string }): Promise<boolean>;

  /** Sliding-window rate limit: records one hit for `bucket` and reports whether it is within `limit`. */
  hitRateLimit(args: { bucket: string; limit?: number; windowMs?: number }): Promise<{ allowed: boolean; retryAfterS: number }>;
}

/**
 * Storage-agnostic coordinator. All mutating ops run under a single async mutex so that
 * read-check-write sequences are atomic in both memory and DO storage (DO input gates already
 * serialize storage I/O; the mutex guarantees the same semantics in Vitest).
 */
export class MapaeCoordinator implements CoordinatorApi {
  private lock: Promise<unknown> = Promise.resolve();

  private lastPruneAt = 0;

  constructor(private readonly storage: CoordinatorStorage) {}

  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.lock.then(fn, fn);
    this.lock = run.catch(() => undefined);
    return run;
  }

  /**
   * Opportunistically delete expired single-use / CIBA artifacts (bounded batch, at most once per interval).
   * Must be called from inside `exclusive`. Best-effort: never throws.
   */
  private async maybePrune(): Promise<void> {
    const now = Date.now();
    if (!this.storage.list || now - this.lastPruneAt < PRUNE_INTERVAL_MS) return;
    this.lastPruneAt = now;
    try {
      const del: string[] = [];
      const approvals = await this.storage.list<ApprovalRequestRecord>(PREFIX.approval, PRUNE_BATCH);
      for (const [k, r] of approvals) {
        const horizon =
          r.status === 'approved' ? Date.parse(r.mandateExpiresAt ?? r.expiresAt) : Date.parse(r.expiresAt);
        if (!r.finalizing && Number.isFinite(horizon) && horizon + PRUNE_GRACE_MS <= now) del.push(k);
      }
      const drifts = await this.storage.list<DriftRequestRecord>(PREFIX.drift, PRUNE_BATCH);
      for (const [k, d] of drifts) {
        if (Date.parse(d.expiresAt) + PRUNE_GRACE_MS <= now) {
          del.push(k, K.driftIdx(d.workspaceId, d.mandateId, d.orderId));
        }
      }
      const pairs = await this.storage.list<DevicePairingRecord>(PREFIX.pair, PRUNE_BATCH);
      for (const [k, p] of pairs) {
        if (Date.parse(p.expiresAt) + 3600 * 1000 <= now) {
          del.push(k);
          if (p.shortCode) del.push(K.pairShort(p.shortCode));
        }
      }
      const nonces = await this.storage.list<{ expiresAt: string }>(PREFIX.nonce, PRUNE_BATCH);
      for (const [k, n] of nonces) {
        if (Date.parse(n.expiresAt) <= now) del.push(k);
      }
      const codes = await this.storage.list<OAuthCodeRecord>(PREFIX.code, PRUNE_BATCH);
      for (const [k, c] of codes) {
        // Keep redeemed tombstones for a while so late replays still revoke the minted family
        if (c.expiresAt + (c.used ? PRUNE_GRACE_MS : 0) <= now) del.push(k);
      }
      const rates = await this.storage.list<{ hits: number[] }>(PREFIX.rate, PRUNE_BATCH);
      for (const [k, r] of rates) {
        const last = r.hits[r.hits.length - 1] ?? 0;
        if (last + RATE_LIMIT_WINDOW_MS <= now) del.push(k);
      }
      await Promise.all(del.map((k) => this.storage.delete(k)));
    } catch {
      // pruning is best-effort
    }
  }

  // ---------------- 1-time owner anchor tx replay lock ----------------

  claimAnchorTx(args: { txHash: string; requestId: string }): Promise<{ ok: boolean; existingRequestId?: string }> {
    return this.exclusive(async () => {
      const txHash = typeof args.txHash === 'string' ? args.txHash.toLowerCase() : '';
      if (!TX_HASH_RE.test(txHash)) throw new CoordinatorError('INVALID_HSK_TX_HASH');
      if (!REQUEST_ID_RE.test(args.requestId)) throw new CoordinatorError('INVALID_REQUEST_ID');
      const existing = await this.storage.get<string>(K.anchorTx(txHash));
      if (existing && existing !== args.requestId) return { ok: false, existingRequestId: existing };
      if (!existing) await this.storage.put(K.anchorTx(txHash), args.requestId);
      return { ok: true };
    });
  }

  releaseAnchorTx(args: { txHash: string; requestId: string }): Promise<void> {
    return this.exclusive(async () => {
      const txHash = typeof args.txHash === 'string' ? args.txHash.toLowerCase() : '';
      if (!TX_HASH_RE.test(txHash)) return;
      const existing = await this.storage.get<string>(K.anchorTx(txHash));
      if (existing === args.requestId) await this.storage.delete(K.anchorTx(txHash));
    });
  }

  claimDepositTx(args: { chainId: number; txHash: string; workspaceId: string }): Promise<{ ok: boolean; existingWorkspaceId?: string }> {
    return this.exclusive(async () => {
      const txHash = typeof args.txHash === 'string' ? args.txHash.toLowerCase() : '';
      if (!TX_HASH_RE.test(txHash)) throw new CoordinatorError('INVALID_DEPOSIT_TX_HASH');
      if (!Number.isSafeInteger(args.chainId) || args.chainId <= 0) throw new CoordinatorError('INVALID_CHAIN_ID');
      if (!WORKSPACE_ID_RE.test(args.workspaceId)) throw new CoordinatorError('INVALID_WORKSPACE_ID');
      const key = K.depositTx(args.chainId, txHash);
      const existing = await this.storage.get<string>(key);
      if (existing) return { ok: false, existingWorkspaceId: existing };
      await this.storage.put(key, args.workspaceId);
      return { ok: true };
    });
  }

  releaseDepositTx(args: { chainId: number; txHash: string; workspaceId: string }): Promise<void> {
    return this.exclusive(async () => {
      const txHash = typeof args.txHash === 'string' ? args.txHash.toLowerCase() : '';
      if (!TX_HASH_RE.test(txHash)) return;
      const key = K.depositTx(args.chainId, txHash);
      const existing = await this.storage.get<string>(key);
      if (existing === args.workspaceId) await this.storage.delete(key);
    });
  }

  // ---------------- Per-IP rate limiting ----------------

  hitRateLimit(args: { bucket: string; limit?: number; windowMs?: number }): Promise<{ allowed: boolean; retryAfterS: number }> {
    return this.exclusive(async () => {
      const bucket = typeof args.bucket === 'string' ? args.bucket.slice(0, 160) : 'unknown';
      const limit = Number.isSafeInteger(args.limit) && args.limit! > 0 ? args.limit! : RATE_LIMIT_MAX_WRITES;
      const windowMs = Number.isSafeInteger(args.windowMs) && args.windowMs! > 0 ? args.windowMs! : RATE_LIMIT_WINDOW_MS;
      const now = Date.now();
      const key = K.rate(bucket);
      const rec = (await this.storage.get<{ hits: number[] }>(key)) ?? { hits: [] };
      const hits = rec.hits.filter((t) => t > now - windowMs);
      if (hits.length >= limit) {
        await this.storage.put(key, { hits });
        const retryAfterS = Math.max(1, Math.ceil((hits[0] + windowMs - now) / 1000));
        return { allowed: false, retryAfterS };
      }
      hits.push(now);
      await this.storage.put(key, { hits });
      await this.maybePrune();
      return { allowed: true, retryAfterS: 0 };
    });
  }

  // ---------------- CIBA approval requests ----------------

  createApprovalRequest(args: Parameters<CoordinatorApi['createApprovalRequest']>[0]): Promise<ApprovalRequestRecord> {
    return this.exclusive(async () => {
      if (!REQUEST_ID_RE.test(args.requestId)) throw new CoordinatorError('INVALID_REQUEST_ID');
      if (!args.pollToken.startsWith('mpp_')) throw new CoordinatorError('INVALID_POLL_TOKEN');
      const now = Date.now();
      const record: ApprovalRequestRecord = {
        requestId: args.requestId,
        pollTokenHash: await sha256Hex(args.pollToken),
        sourceWorkspaceId: args.sourceWorkspaceId,
        mandateId: args.mandateId,
        assistantName: args.assistantName,
        task: args.task,
        budgetKrw: args.budgetKrw,
        capUsd: args.capUsd,
        category: args.category,
        allowedCategories: [...args.allowedCategories],
        ttlHours: args.ttlHours,
        ...(args.driftThresholdBps !== undefined ? { driftThresholdBps: args.driftThresholdBps } : {}),
        disposablePassAddress: args.disposablePassAddress,
        requesterVerified: args.requesterVerified === true,
        ...(typeof args.budgetUsdcMicros === 'string' && /^[1-9][0-9]{0,15}$/.test(args.budgetUsdcMicros)
          ? { budgetUsdcMicros: args.budgetUsdcMicros }
          : {}),
        status: 'pending',
        createdAt: new Date(now).toISOString(),
        expiresAt: new Date(now + APPROVAL_REQUEST_TTL_MS).toISOString(),
      };
      await this.storage.put(K.approval(record.requestId), record);
      await this.maybePrune();
      return record;
    });
  }

  private async loadApproval(requestId: string): Promise<ApprovalRequestRecord | null> {
    if (!REQUEST_ID_RE.test(requestId)) return null;
    const rec = await this.storage.get<ApprovalRequestRecord>(K.approval(requestId));
    if (!rec) return null;
    if (rec.status === 'pending' && !rec.finalizing && Date.parse(rec.expiresAt) <= Date.now()) {
      rec.status = 'expired';
      await this.storage.put(K.approval(requestId), rec);
    }
    return rec;
  }

  getApprovalRequest(args: { requestId: string }): Promise<ApprovalRequestRecord | null> {
    return this.exclusive(() => this.loadApproval(args.requestId));
  }

  claimApproval(args: { requestId: string; approvedWorkspaceId: string }): Promise<ApprovalRequestRecord> {
    return this.exclusive(async () => {
      const rec = await this.loadApproval(args.requestId);
      if (!rec) throw new CoordinatorError('APPROVAL_REQUEST_NOT_FOUND', 404);
      if (rec.status === 'expired') throw new CoordinatorError('APPROVAL_REQUEST_EXPIRED', 410);
      if (rec.status !== 'pending' || rec.finalizing) {
        throw new CoordinatorError(`APPROVAL_ALREADY_DECIDED:${rec.status}`, 409);
      }
      rec.finalizing = true;
      rec.approvedWorkspaceId = args.approvedWorkspaceId;
      await this.storage.put(K.approval(rec.requestId), rec);
      return rec;
    });
  }

  releaseApproval(args: { requestId: string }): Promise<void> {
    return this.exclusive(async () => {
      const rec = await this.storage.get<ApprovalRequestRecord>(K.approval(args.requestId));
      if (!rec || rec.status !== 'pending') return;
      rec.finalizing = false;
      delete rec.approvedWorkspaceId;
      await this.storage.put(K.approval(rec.requestId), rec);
    });
  }

  finalizeApproval(args: Parameters<CoordinatorApi['finalizeApproval']>[0]): Promise<ApprovalRequestRecord> {
    return this.exclusive(async () => {
      const rec = await this.storage.get<ApprovalRequestRecord>(K.approval(args.requestId));
      if (!rec) throw new CoordinatorError('APPROVAL_REQUEST_NOT_FOUND', 404);
      if (rec.status !== 'pending' || !rec.finalizing || rec.approvedWorkspaceId !== args.approvedWorkspaceId) {
        throw new CoordinatorError('APPROVAL_CLAIM_MISMATCH', 409);
      }
      rec.status = 'approved';
      rec.finalizing = false;
      rec.approvedMandateId = args.mandateId;
      rec.proxyToken = args.proxyToken;
      rec.hskIssueTxHash = args.hskIssueTxHash;
      if (args.hskIssueTxHash && typeof args.hskIssueTxVerified === 'boolean') {
        rec.hskIssueTxVerified = args.hskIssueTxVerified;
      }
      rec.ownerWalletAddress = args.ownerWalletAddress;
      rec.approvedBudgetKrw = args.approvedBudgetKrw;
      rec.approvedCapUsd = args.approvedCapUsd;
      rec.mandateExpiresAt = args.mandateExpiresAt;
      rec.decidedAt = nowIso();
      await this.storage.put(K.approval(rec.requestId), rec);
      await this.storage.put<TokenIndexEntry>(K.token(await sha256Hex(args.proxyToken)), {
        workspaceId: args.approvedWorkspaceId,
        mandateId: args.mandateId,
        disposablePassAddress: rec.disposablePassAddress,
      });
      return rec;
    });
  }

  rejectApproval(args: { requestId: string }): Promise<ApprovalRequestRecord> {
    return this.exclusive(async () => {
      const rec = await this.loadApproval(args.requestId);
      if (!rec) throw new CoordinatorError('APPROVAL_REQUEST_NOT_FOUND', 404);
      if (rec.status === 'expired') throw new CoordinatorError('APPROVAL_REQUEST_EXPIRED', 410);
      if (rec.status !== 'pending' || rec.finalizing) {
        throw new CoordinatorError(`APPROVAL_ALREADY_DECIDED:${rec.status}`, 409);
      }
      rec.status = 'rejected';
      rec.decidedAt = nowIso();
      await this.storage.put(K.approval(rec.requestId), rec);
      return rec;
    });
  }

  pollApproval(args: { requestId: string; pollToken: string }): Promise<ApprovalRequestRecord> {
    return this.exclusive(async () => {
      if (typeof args.pollToken !== 'string' || !args.pollToken.startsWith('mpp_')) {
        throw new CoordinatorError('INVALID_POLL_TOKEN', 401);
      }
      const rec = await this.loadApproval(args.requestId);
      const presented = await sha256Hex(args.pollToken);
      // Compare against a dummy hash when missing so unknown IDs and wrong tokens take the same path
      const expected = rec?.pollTokenHash ?? '0'.repeat(64);
      if (!timingSafeEqualStr(presented, expected) || !rec) {
        throw new CoordinatorError('INVALID_POLL_TOKEN', 401);
      }
      return rec;
    });
  }

  // ---------------- CIBA drift approvals ----------------

  createDriftRequest(args: Parameters<CoordinatorApi['createDriftRequest']>[0]): Promise<DriftRequestRecord> {
    return this.exclusive(async () => {
      if (!DRIFT_ID_RE.test(args.driftId)) throw new CoordinatorError('INVALID_DRIFT_ID');
      if (!args.pollToken.startsWith('mpp_')) throw new CoordinatorError('INVALID_POLL_TOKEN');
      const now = Date.now();
      // Deduplicate: a retry that is held again on the same (workspace, mandate, order) joins the existing
      // pending hold (its poll token is accepted too) instead of spawning parallel drift approvals.
      const idxKey = K.driftIdx(args.workspaceId, args.mandateId, args.orderId);
      const existingId = await this.storage.get<string>(idxKey);
      if (existingId) {
        const existing = await this.loadDrift(existingId);
        if (existing && existing.status === 'pending') {
          const alt = existing.altPollTokenHashes ?? [];
          existing.altPollTokenHashes = [...alt, await sha256Hex(args.pollToken)].slice(-MAX_DRIFT_POLL_TOKENS);
          await this.storage.put(K.drift(existing.driftId), existing);
          return existing;
        }
      }
      const rec: DriftRequestRecord = {
        driftId: args.driftId,
        pollTokenHash: await sha256Hex(args.pollToken),
        workspaceId: args.workspaceId,
        mandateId: args.mandateId,
        orderId: args.orderId,
        merchantName: args.merchantName,
        quotedKrw: args.quotedKrw,
        liveKrw: args.liveKrw,
        driftBps: args.driftBps,
        status: 'pending',
        createdAt: new Date(now).toISOString(),
        expiresAt: new Date(now + DRIFT_REQUEST_TTL_MS).toISOString(),
      };
      await this.storage.put(K.drift(rec.driftId), rec);
      await this.storage.put(idxKey, rec.driftId);
      await this.maybePrune();
      return rec;
    });
  }

  private async loadDrift(driftId: string): Promise<DriftRequestRecord | null> {
    if (!DRIFT_ID_RE.test(driftId)) return null;
    const rec = await this.storage.get<DriftRequestRecord>(K.drift(driftId));
    if (!rec) return null;
    if (rec.status === 'pending' && Date.parse(rec.expiresAt) <= Date.now()) {
      rec.status = 'expired';
      await this.storage.put(K.drift(driftId), rec);
    }
    return rec;
  }

  getDriftRequest(args: { driftId: string }): Promise<DriftRequestRecord | null> {
    return this.exclusive(() => this.loadDrift(args.driftId));
  }

  decideDrift(args: Parameters<CoordinatorApi['decideDrift']>[0]): Promise<DriftRequestRecord> {
    return this.exclusive(async () => {
      const rec = await this.loadDrift(args.driftId);
      if (!rec) throw new CoordinatorError('DRIFT_REQUEST_NOT_FOUND', 404);
      if (rec.workspaceId !== args.workspaceId) throw new CoordinatorError('DRIFT_WORKSPACE_MISMATCH', 403);
      if (rec.status === 'expired') throw new CoordinatorError('DRIFT_REQUEST_EXPIRED', 410);
      if (rec.status !== 'pending') throw new CoordinatorError(`DRIFT_ALREADY_DECIDED:${rec.status}`, 409);
      rec.status = args.decision === 'approve' ? 'approved' : 'rejected';
      rec.decidedAt = nowIso();
      if (args.driftApprovalId) rec.driftApprovalId = args.driftApprovalId;
      if (args.receiptId) rec.receiptId = args.receiptId;
      if (args.receiptDecision) rec.receiptDecision = args.receiptDecision;
      await this.storage.put(K.drift(rec.driftId), rec);
      return rec;
    });
  }

  pollDrift(args: { driftId: string; pollToken: string }): Promise<DriftRequestRecord> {
    return this.exclusive(async () => {
      if (typeof args.pollToken !== 'string' || !args.pollToken.startsWith('mpp_')) {
        throw new CoordinatorError('INVALID_POLL_TOKEN', 401);
      }
      const rec = await this.loadDrift(args.driftId);
      const presented = await sha256Hex(args.pollToken);
      let match = timingSafeEqualStr(presented, rec?.pollTokenHash ?? '0'.repeat(64));
      for (const alt of rec?.altPollTokenHashes ?? []) {
        if (timingSafeEqualStr(presented, alt)) match = true;
      }
      if (!match || !rec) {
        throw new CoordinatorError('INVALID_POLL_TOKEN', 401);
      }
      return rec;
    });
  }

  // ---------------- Proxy token + quote routing indexes ----------------

  indexProxyToken(args: { proxyToken: string; entry: TokenIndexEntry }): Promise<void> {
    return this.exclusive(async () => {
      if (!args.proxyToken.startsWith('mpt_')) throw new CoordinatorError('INVALID_PROXY_TOKEN');
      if (!WORKSPACE_ID_RE.test(args.entry.workspaceId)) throw new CoordinatorError('INVALID_WORKSPACE_ID');
      await this.storage.put(K.token(await sha256Hex(args.proxyToken)), args.entry);
    });
  }

  async lookupProxyToken(args: { proxyToken: string }): Promise<TokenIndexEntry | null> {
    if (typeof args.proxyToken !== 'string' || !args.proxyToken.startsWith('mpt_')) return null;
    return (await this.storage.get<TokenIndexEntry>(K.token(await sha256Hex(args.proxyToken)))) ?? null;
  }

  indexQuote(args: { workspaceId: string; quote: HspQuote }): Promise<void> {
    return this.exclusive(async () => {
      const prev = await this.storage.get<QuoteIndexEntry>(K.quote(args.quote.orderId));
      if (prev && prev.workspaceId !== args.workspaceId) return; // first writer (origin workspace) wins
      await this.storage.put<QuoteIndexEntry>(K.quote(args.quote.orderId), {
        workspaceId: args.workspaceId,
        quote: args.quote,
        claimedByWorkspaceId: prev?.claimedByWorkspaceId,
        indexedAt: prev?.indexedAt ?? nowIso(),
      });
    });
  }

  async getQuote(args: { orderId: string }): Promise<QuoteIndexEntry | null> {
    if (typeof args.orderId !== 'string' || args.orderId.length > 128) return null;
    const entry = await this.storage.get<QuoteIndexEntry>(K.quote(args.orderId));
    if (!entry) return null;
    if (Date.parse(entry.indexedAt) + QUOTE_INDEX_TTL_MS <= Date.now()) return null;
    return entry;
  }

  /** Globally bind an indexed quote to exactly ONE paying workspace (cross-workspace replay guard). */
  claimQuote(args: { orderId: string; workspaceId: string }): Promise<{ ok: boolean; entry: QuoteIndexEntry | null }> {
    return this.exclusive(async () => {
      const entry = await this.storage.get<QuoteIndexEntry>(K.quote(args.orderId));
      if (!entry) return { ok: true, entry: null };
      if (entry.claimedByWorkspaceId && entry.claimedByWorkspaceId !== args.workspaceId) {
        return { ok: false, entry };
      }
      if (!entry.claimedByWorkspaceId) {
        entry.claimedByWorkspaceId = args.workspaceId;
        await this.storage.put(K.quote(args.orderId), entry);
      }
      return { ok: true, entry };
    });
  }

  // ---------------- OAuth 2.1 (DCR + PKCE S256 + RFC 8707) ----------------

  registerOAuthClient(args: { clientName: string; redirectUris: string[] }): Promise<OAuthClientRecord> {
    return this.exclusive(async () => {
      const rec: OAuthClientRecord = {
        clientId: `mpc_${randomHex(16)}`,
        clientName: args.clientName.slice(0, 120),
        redirectUris: [...args.redirectUris],
        createdAt: nowIso(),
      };
      await this.storage.put(K.client(rec.clientId), rec);
      return rec;
    });
  }

  async getOAuthClient(args: { clientId: string }): Promise<OAuthClientRecord | null> {
    if (typeof args.clientId !== 'string' || !/^mpc_[a-f0-9]{32}$/.test(args.clientId)) return null;
    return (await this.storage.get<OAuthClientRecord>(K.client(args.clientId))) ?? null;
  }

  createAuthCode(args: Omit<OAuthCodeRecord, 'expiresAt'>): Promise<{ code: string; expiresAt: number }> {
    return this.exclusive(async () => {
      const code = `mpa_${randomHex(24)}`;
      const expiresAt = Date.now() + OAUTH_CODE_TTL_MS;
      await this.storage.put<OAuthCodeRecord>(K.code(await sha256Hex(code)), { ...args, expiresAt });
      return { code, expiresAt };
    });
  }

  private async revokeTokenFamily(familyId: string): Promise<void> {
    const famKey = `coord:v2:ofam:${familyId}`;
    const fam = await this.storage.get<OAuthTokenFamilyRecord>(famKey);
    if (!fam) return;
    await Promise.all([
      ...fam.accessKeys.map((k) => this.storage.delete(k)),
      ...fam.refreshKeys.map((k) => this.storage.delete(k)),
      this.storage.delete(famKey),
    ]);
  }

  private async mintTokenPair(
    base: Omit<OAuthAccessRecord, 'expiresAt' | 'familyId'>,
    existingFamilyId?: string,
  ): Promise<OAuthTokenPair> {
    const familyId = existingFamilyId ?? randomHex(12);
    const accessToken = `mpo_${randomHex(24)}`;
    const refreshToken = `mpr_${randomHex(24)}`;
    const accessKey = K.access(await sha256Hex(accessToken));
    const refreshKey = K.refresh(await sha256Hex(refreshToken));
    const famKey = `coord:v2:ofam:${familyId}`;
    const prevFam = (await this.storage.get<OAuthTokenFamilyRecord>(famKey)) ?? {
      accessKeys: [],
      refreshKeys: [],
    };
    await this.storage.put<OAuthAccessRecord>(accessKey, {
      ...base,
      familyId,
      expiresAt: Date.now() + OAUTH_ACCESS_TTL_S * 1000,
    });
    await this.storage.put<OAuthRefreshRecord>(refreshKey, {
      ...base,
      familyId,
      used: false,
      expiresAt: Date.now() + OAUTH_REFRESH_TTL_MS,
    });
    await this.storage.put<OAuthTokenFamilyRecord>(famKey, {
      accessKeys: [...prevFam.accessKeys.slice(-24), accessKey],
      refreshKeys: [...prevFam.refreshKeys.slice(-24), refreshKey],
    });
    return {
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: OAUTH_ACCESS_TTL_S,
      refresh_token: refreshToken,
      scope: base.scopes.join(' '),
    };
  }

  exchangeAuthCode(args: Parameters<CoordinatorApi['exchangeAuthCode']>[0]): Promise<OAuthTokenPair & { workspaceId: string }> {
    return this.exclusive(async () => {
      if (typeof args.code !== 'string' || !args.code.startsWith('mpa_')) {
        throw new CoordinatorError('invalid_grant');
      }
      const key = K.code(await sha256Hex(args.code));
      const rec = await this.storage.get<OAuthCodeRecord>(key);
      if (!rec) throw new CoordinatorError('invalid_grant');
      // OAuth 2.1 §4.1.2: a replayed code revokes every token previously minted from it
      if (rec.used) {
        if (rec.familyId) await this.revokeTokenFamily(rec.familyId);
        throw new CoordinatorError('invalid_grant');
      }
      // Single-use: the code is burned (tombstoned) on the FIRST redemption attempt, success or failure
      await this.storage.put<OAuthCodeRecord>(key, { ...rec, used: true });
      if (rec.expiresAt <= Date.now()) throw new CoordinatorError('invalid_grant');
      if (!timingSafeEqualStr(rec.clientId, args.clientId)) throw new CoordinatorError('invalid_grant');
      if (rec.redirectUri !== args.redirectUri) throw new CoordinatorError('invalid_grant');
      if (args.resource !== null && args.resource !== rec.resource) throw new CoordinatorError('invalid_target');
      if (!timingSafeEqualStr(args.codeVerifierChallenge, rec.codeChallenge)) {
        throw new CoordinatorError('invalid_grant');
      }
      const familyId = randomHex(12);
      const pair = await this.mintTokenPair(
        {
          workspaceId: rec.workspaceId,
          clientId: rec.clientId,
          accountLabel: rec.accountLabel,
          scopes: rec.scopes,
          resource: rec.resource,
        },
        familyId,
      );
      await this.storage.put<OAuthCodeRecord>(key, { ...rec, used: true, familyId });
      return { ...pair, workspaceId: rec.workspaceId };
    });
  }

  refreshOAuthToken(args: Parameters<CoordinatorApi['refreshOAuthToken']>[0]): Promise<OAuthTokenPair & { workspaceId: string }> {
    return this.exclusive(async () => {
      if (typeof args.refreshToken !== 'string' || !args.refreshToken.startsWith('mpr_')) {
        throw new CoordinatorError('invalid_grant');
      }
      const key = K.refresh(await sha256Hex(args.refreshToken));
      const rec = await this.storage.get<OAuthRefreshRecord>(key);
      if (!rec) throw new CoordinatorError('invalid_grant');
      // OAuth 2.1 reuse detection: replaying a rotated refresh token revokes the entire token family!
      if (rec.used) {
        if (rec.familyId) await this.revokeTokenFamily(rec.familyId);
        await this.storage.delete(key);
        throw new CoordinatorError('invalid_grant');
      }
      if (rec.expiresAt <= Date.now()) {
        await this.storage.delete(key);
        throw new CoordinatorError('invalid_grant');
      }
      if (!timingSafeEqualStr(rec.clientId, args.clientId)) throw new CoordinatorError('invalid_grant');
      if (args.resource !== null && args.resource !== rec.resource) throw new CoordinatorError('invalid_target');
      // Mark old refresh token as used tombstone (so replay triggers family revocation)
      await this.storage.put<OAuthRefreshRecord>(key, { ...rec, used: true });
      const pair = await this.mintTokenPair(
        {
          workspaceId: rec.workspaceId,
          clientId: rec.clientId,
          accountLabel: rec.accountLabel,
          scopes: rec.scopes,
          resource: rec.resource,
        },
        rec.familyId,
      );
      return { ...pair, workspaceId: rec.workspaceId };
    });
  }

  async resolveAccessToken(args: { accessToken: string }): Promise<OAuthAccessRecord | null> {
    if (typeof args.accessToken !== 'string' || !/^mpo_[a-f0-9]{48}$/.test(args.accessToken)) return null;
    const rec = await this.storage.get<OAuthAccessRecord>(K.access(await sha256Hex(args.accessToken)));
    if (!rec || rec.expiresAt <= Date.now()) return null;
    return rec;
  }

  // ---------------- Cross-device pairing ----------------

  private async mintUniqueShortCode(): Promise<string> {
    for (let attempt = 0; attempt < 16; attempt++) {
      const buf = new Uint32Array(1);
      crypto.getRandomValues(buf);
      const candidate = String(buf[0] % 1_000_000).padStart(6, '0');
      const existingCode = await this.storage.get<string>(K.pairShort(candidate));
      if (!existingCode) return candidate;
      const existingRec = await this.storage.get<DevicePairingRecord>(K.pair(existingCode));
      if (!existingRec || existingRec.claimed || Date.parse(existingRec.expiresAt) <= Date.now()) {
        return candidate;
      }
    }
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    return String(buf[0] % 1_000_000).padStart(6, '0');
  }

  createPairing(args: { workspaceId: string; ownerCookieSecret: string }): Promise<DevicePairingRecord> {
    return this.exclusive(async () => {
      if (!WORKSPACE_ID_RE.test(args.workspaceId)) throw new CoordinatorError('INVALID_WORKSPACE_ID');
      const now = Date.now();
      await this.maybePrune();
      const shortCode = await this.mintUniqueShortCode();
      const rec: DevicePairingRecord = {
        code: `pair_${randomHex(12)}`,
        shortCode,
        workspaceId: args.workspaceId,
        ownerCookieSecret: args.ownerCookieSecret,
        createdAt: new Date(now).toISOString(),
        expiresAt: new Date(now + PAIRING_TTL_MS).toISOString(),
        claimed: false,
      };
      await this.storage.put(K.pair(rec.code), rec);
      await this.storage.put(K.pairShort(shortCode), rec.code);
      return rec;
    });
  }

  claimPairing(args: { code: string }): Promise<DevicePairingRecord> {
    return this.exclusive(async () => {
      if (typeof args.code !== 'string') {
        throw new CoordinatorError('PAIRING_NOT_FOUND', 404);
      }
      const trimmed = args.code.trim();
      let resolvedCode = '';
      const urlMatch = PAIR_URL_EXTRACT_RE.exec(trimmed);
      if (urlMatch) {
        resolvedCode = urlMatch[1].toLowerCase();
      } else if (PAIR_CODE_RE.test(trimmed.toLowerCase())) {
        resolvedCode = trimmed.toLowerCase();
      } else {
        const compactDigits = trimmed.replace(/[\s-]+/g, '');
        if (PAIR_SHORT_RE.test(compactDigits)) {
          const mapped = await this.storage.get<string>(K.pairShort(compactDigits));
          if (mapped && PAIR_CODE_RE.test(mapped)) {
            resolvedCode = mapped;
          }
        }
      }
      if (!resolvedCode || !PAIR_CODE_RE.test(resolvedCode)) {
        throw new CoordinatorError('PAIRING_NOT_FOUND', 404);
      }
      const rec = await this.storage.get<DevicePairingRecord>(K.pair(resolvedCode));
      if (!rec) throw new CoordinatorError('PAIRING_NOT_FOUND', 404);
      if (rec.claimed) throw new CoordinatorError('PAIRING_ALREADY_CLAIMED', 410);
      if (Date.parse(rec.expiresAt) <= Date.now()) {
        if (rec.ownerCookieSecret) {
          await this.storage.put(K.pair(rec.code), { ...rec, ownerCookieSecret: '' });
        }
        throw new CoordinatorError('PAIRING_EXPIRED', 410);
      }
      const returned: DevicePairingRecord = { ...rec, claimed: true };
      await this.storage.put(K.pair(rec.code), {
        ...returned,
        ownerCookieSecret: '',
      });
      return returned;
    });
  }

  // ---------------- 1-time wallet SIWE ----------------

  createSiweNonce(): Promise<{ nonce: string; expiresAt: string }> {
    return this.exclusive(async () => {
      await this.maybePrune();
      const nonce = randomHex(16);
      const expiresAt = new Date(Date.now() + SIWE_NONCE_TTL_MS).toISOString();
      await this.storage.put(K.nonce(nonce), { expiresAt });
      return { nonce, expiresAt };
    });
  }

  consumeSiweNonce(args: { nonce: string }): Promise<boolean> {
    return this.exclusive(async () => {
      if (typeof args.nonce !== 'string' || !/^[a-f0-9]{32}$/.test(args.nonce)) return false;
      const rec = await this.storage.get<{ expiresAt: string }>(K.nonce(args.nonce));
      if (!rec) return false;
      await this.storage.delete(K.nonce(args.nonce));
      return Date.parse(rec.expiresAt) > Date.now();
    });
  }

  bindWallet(args: Parameters<CoordinatorApi['bindWallet']>[0]): Promise<WalletAccountRecord & { created: boolean }> {
    return this.exclusive(async () => {
      const address = args.address.toLowerCase();
      if (!ADDRESS_RE.test(address)) throw new CoordinatorError('INVALID_ADDRESS');
      const existing = await this.storage.get<WalletAccountRecord>(K.wallet(address));
      if (existing) return { ...existing, created: false };
      if (!WORKSPACE_ID_RE.test(args.proposedWorkspaceId)) throw new CoordinatorError('INVALID_WORKSPACE_ID');
      const rec: WalletAccountRecord = {
        address,
        workspaceId: args.proposedWorkspaceId,
        ownerCookieSecret: args.proposedOwnerCookieSecret,
        createdAt: nowIso(),
      };
      await this.storage.put(K.wallet(address), rec);
      return { ...rec, created: true };
    });
  }

  updateWalletSecret(args: { address: string; workspaceId: string; ownerCookieSecret: string }): Promise<boolean> {
    return this.exclusive(async () => {
      const address = args.address.toLowerCase();
      if (!ADDRESS_RE.test(address)) return false;
      const existing = await this.storage.get<WalletAccountRecord>(K.wallet(address));
      if (!existing || existing.workspaceId !== args.workspaceId) return false;
      existing.ownerCookieSecret = args.ownerCookieSecret;
      await this.storage.put(K.wallet(address), existing);
      return true;
    });
  }
}

// ---------------- RPC transport (DO <-> Worker / workspace DOs) ----------------

const COORDINATOR_OPS = new Set<keyof CoordinatorApi>([
  'createApprovalRequest',
  'getApprovalRequest',
  'claimApproval',
  'releaseApproval',
  'finalizeApproval',
  'rejectApproval',
  'pollApproval',
  'createDriftRequest',
  'getDriftRequest',
  'decideDrift',
  'pollDrift',
  'indexProxyToken',
  'lookupProxyToken',
  'indexQuote',
  'getQuote',
  'claimQuote',
  'registerOAuthClient',
  'getOAuthClient',
  'createAuthCode',
  'exchangeAuthCode',
  'refreshOAuthToken',
  'resolveAccessToken',
  'createPairing',
  'claimPairing',
  'createSiweNonce',
  'consumeSiweNonce',
  'bindWallet',
  'hitRateLimit',
  'claimAnchorTx',
  'releaseAnchorTx',
  'claimDepositTx',
  'releaseDepositTx',
  'updateWalletSecret',
]);

/** Server side of the coordinator RPC (invoked inside MapaeSignerDO when X-Mapae-Coordinator: 1). */
export async function handleCoordinatorRpc(coordinator: MapaeCoordinator, request: Request): Promise<Response> {
  if (request.method !== 'POST') return Response.json({ ok: false, error: 'METHOD_NOT_ALLOWED', status: 405 }, { status: 405 });
  let body: { op?: string; args?: unknown };
  try {
    body = (await request.json()) as { op?: string; args?: unknown };
  } catch {
    return Response.json({ ok: false, error: 'BAD_RPC', status: 400 }, { status: 400 });
  }
  const op = body.op as keyof CoordinatorApi;
  if (!op || !COORDINATOR_OPS.has(op)) {
    return Response.json({ ok: false, error: 'UNKNOWN_OP', status: 400 }, { status: 400 });
  }
  try {
    const fn = coordinator[op] as (a: unknown) => Promise<unknown>;
    const result = await fn.call(coordinator, body.args ?? {});
    return Response.json({ ok: true, result: result ?? null });
  } catch (err) {
    const status = err instanceof CoordinatorError ? err.status : 500;
    const message = err instanceof Error ? err.message : 'COORDINATOR_ERROR';
    return Response.json({ ok: false, error: message, status }, { status: 200 });
  }
}

/** Client side: typed proxy that forwards every CoordinatorApi call to the singleton DO. */
export function createDurableCoordinatorClient(namespace: DurableObjectNamespace): CoordinatorApi {
  const stub = namespace.get(namespace.idFromName(COORDINATOR_DO_NAME));
  const call = async (op: string, args: unknown): Promise<unknown> => {
    const res = await stub.fetch('https://coordinator.internal/rpc', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', [COORDINATOR_HEADER]: '1' },
      body: JSON.stringify({ op, args: args ?? {} }),
    });
    const json = (await res.json()) as { ok: boolean; result?: unknown; error?: string; status?: number };
    if (!json.ok) throw new CoordinatorError(json.error ?? 'COORDINATOR_ERROR', json.status ?? 500);
    return json.result;
  };
  return new Proxy({} as CoordinatorApi, {
    get(_target, prop: string) {
      if (!COORDINATOR_OPS.has(prop as keyof CoordinatorApi)) return undefined;
      return (args?: unknown) => call(prop, args);
    },
  });
}

export function createMemoryCoordinator(): MapaeCoordinator {
  return new MapaeCoordinator(new MemoryCoordinatorStorage());
}
