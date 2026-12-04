import type {
  ActivityRecord,
  ApprovalRequestSummary,
  DriftRequestSummary,
  LiveOnchainChainBalance,
  MandateItem,
  PublicPassView,
  SiweNonceResponse,
  WorkspaceSnapshot,
} from '../domain/types';
import {
  buildHspSteps,
  deriveDailySpend,
  deriveHeatmapRows,
  deriveRailMetrics,
  INITIAL_SNAPSHOT,
} from './fixtures';

const API_BASE = '';

export interface CreateMandateInput {
  assistantId: string;
  assistantName: string;
  walletId: string;
  mission: string;
  capUsd: number;
  categories: string[];
  driftBps?: number;
}

export interface IssuedProxyTokenHandoff {
  mandateId: string;
  assistantName: string;
  mission: string;
  proxyToken: string;
}

/**
 * Non-throwing HTTP result for V2 approval / pairing surfaces.
 * Pages branch on `status` (401 unpaired, 404 unknown, 409 already decided, 410 expired) instead of catching.
 */
export type ApiResult<T> =
  | { ok: true; status: number; data: T }
  | { ok: false; status: number; error: string };

export interface ApprovalDecisionPayload {
  decision: 'approve' | 'reject';
  capUsd?: number;
  budgetKrw?: number;
  ttlHours?: number;
  driftThresholdBps?: number;
  hskIssueTxHash?: string;
  ownerWalletAddress?: string;
  /** Optional scope tightening (engine category ids; must stay within the request). */
  allowedCategories?: string[];
  /** Optional merchant allowlist (merchant ids or display names known to the Worker). */
  allowedMerchants?: string[];
}

export interface OwnerCheckResponse {
  authenticated: boolean;
  workspaceId: string | null;
  mode: 'LIVE' | 'SANDBOX';
  createdAt?: string | null;
  walletSiweBound?: boolean;
}

export interface ApprovalDecisionResponse {
  ok: boolean;
  request: ApprovalRequestSummary;
  mapae?: PublicPassView;
  workspace?: WorkspaceSnapshot;
}

export interface DriftDecisionResponse {
  ok: boolean;
  drift: DriftRequestSummary;
  driftApprovalId?: string;
  receipt?: { receiptId?: string; decision?: string; amountKrw?: number };
  workspace?: WorkspaceSnapshot;
}

export interface PairingCreateResponse {
  code: string;
  shortCode?: string | null;
  pairUrl: string;
  expiresAt: string;
}

export interface LiveOnchainBalancesResponse {
  workspaceVaultAddress: string;
  totalUsdcUsd: number;
  chains: LiveOnchainChainBalance[];
  checkedAt: string;
  hspGatewayUrl: string;
  workspace?: WorkspaceSnapshot;
}

export interface OnchainPayResult {
  ok: boolean;
  heldForDrift?: boolean;
  error?: string;
  chainId: number;
  chainName?: string;
  requiredUsd?: number;
  availableUsd?: number;
  workspaceVaultAddress?: string;
  settlementTxHash?: string | null;
  explorerTxUrl?: string | null;
  hspFlowId?: string | null;
  remainingChainUsdcUsd?: number;
  receipt?: {
    receiptId: string;
    decision: string;
    reason: string;
    merchantName: string;
    itemSummary: string;
    amountUsdcMicros: string;
    orderId: string;
    settlementTxHash?: string;
    settlementChainId?: number;
    hspFlowId?: string;
  };
  workspace?: WorkspaceSnapshot;
}

export interface VaultWithdrawResult {
  ok: boolean;
  error?: string;
  chainId?: number;
  chainName?: string;
  withdrawnUsd?: number;
  toAddress?: string;
  txHash?: string | null;
  explorerTxUrl?: string | null;
  hspFlowId?: string | null;
  maxWithdrawableUsd?: number;
  workspace?: WorkspaceSnapshot;
}

export interface PairingClaimResponse {
  ok: boolean;
  workspaceId: string;
  workspace?: WorkspaceSnapshot;
}

export interface SiweVerifyPayload {
  address: string;
  message: string;
  signature: string;
  nonce: string;
}

export interface SiweVerifyResponse {
  ok: boolean;
  workspaceId: string;
  address: string;
  created: boolean;
  workspace?: WorkspaceSnapshot;
}

async function apiJson<T>(url: string, init?: RequestInit, timeoutMs = 8000): Promise<ApiResult<T>> {
  try {
    const res = await fetch(`${API_BASE}${url}`, {
      ...init,
      credentials: 'same-origin',
      cache: 'no-store',
      headers: {
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        ...(init?.headers as Record<string, string> | undefined),
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const body = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
    if (!res.ok) {
      return { ok: false, status: res.status, error: body?.error ?? res.statusText ?? `HTTP_${res.status}` };
    }
    if (body === null) return { ok: false, status: res.status, error: 'INVALID_JSON' };
    return { ok: true, status: res.status, data: body };
  } catch (err) {
    return { ok: false, status: 0, error: err instanceof Error ? err.message : 'NETWORK_ERROR' };
  }
}

export class MapaeClient {
  private ownerSession: string | null = null;
  private workerLive = false;
  private hasConnectedWorker = false;
  private readonly issuedTokens = new Map<string, IssuedProxyTokenHandoff>();

  private mustFailClosed(): boolean {
    return (
      this.hasConnectedWorker ||
      (typeof window !== 'undefined' &&
        window.location.protocol === 'https:' &&
        window.location.hostname !== 'localhost' &&
        window.location.hostname !== '127.0.0.1')
    );
  }

  private assertFailClosedOffline(action: string): void {
    if (this.mustFailClosed()) {
      throw new Error(`Mapae signer unreachable — ${action} aborted`);
    }
  }

  takeIssuedToken(mandateId: string): IssuedProxyTokenHandoff | null {
    const found = this.issuedTokens.get(mandateId) ?? null;
    if (found) this.issuedTokens.delete(mandateId);
    return found;
  }

  private async requestOwnerSession(): Promise<Response> {
    let sess = await fetch(`${API_BASE}/api/v1/owner/session`, {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      signal: AbortSignal.timeout(2500),
    });
    if (sess.status === 401) {
      // Cleanly migrate browsers holding a stale pre-upgrade workspace cookie without mapae_owner
      sess = await fetch(`${API_BASE}/api/v1/owner/session?fresh=1`, {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        signal: AbortSignal.timeout(2500),
      });
    }
    return sess;
  }

  async probeWorker(): Promise<boolean> {
    try {
      const res = await fetch(`${API_BASE}/api/v1/health`, {
        credentials: 'same-origin',
        cache: 'no-store',
        signal: AbortSignal.timeout(2500),
      });
      if (!res.ok) return false;
      this.hasConnectedWorker = true;
      const sess = await this.requestOwnerSession();
      if (sess.ok) {
        const j = (await sess.json()) as { ownerSessionToken?: string };
        this.ownerSession = j.ownerSessionToken ?? null;
        this.workerLive = Boolean(this.ownerSession);
        return this.workerLive;
      }
      this.ownerSession = null;
      this.workerLive = false;
      return false;
    } catch {
      this.workerLive = false;
      return false;
    }
  }

  async fetchWorkspace(): Promise<WorkspaceSnapshot | null> {
    try {
      const res = await fetch(`${API_BASE}/api/v1/workspace`, {
        credentials: 'same-origin',
        cache: 'no-store',
        signal: AbortSignal.timeout(3000),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { workspace?: WorkspaceSnapshot };
      if (!data.workspace) return null;
      this.hasConnectedWorker = true;
      this.workerLive = true;
      return data.workspace;
    } catch {
      return null;
    }
  }

  async bootstrap(): Promise<WorkspaceSnapshot | null> {
    const live = await this.probeWorker();
    if (!live) return null;
    return this.fetchWorkspace();
  }

  get isWorkerLive(): boolean {
    return this.workerLive;
  }

  private async ensureOwnerSession(forceRefresh = false): Promise<string> {
    if (this.ownerSession && !forceRefresh) return this.ownerSession;
    const sess = await this.requestOwnerSession();
    if (!sess.ok) {
      this.ownerSession = null;
      throw new Error('Owner session unavailable');
    }
    const j = (await sess.json()) as { ownerSessionToken?: string };
    if (!j.ownerSessionToken) {
      this.ownerSession = null;
      throw new Error('Owner session token missing');
    }
    this.ownerSession = j.ownerSessionToken;
    this.hasConnectedWorker = true;
    this.workerLive = true;
    return this.ownerSession;
  }

  private async ownerFetch(url: string, init: RequestInit): Promise<Response> {
    const token = await this.ensureOwnerSession();
    const doReq = (sessToken: string) =>
      fetch(url, {
        ...init,
        credentials: 'same-origin',
        cache: 'no-store',
        headers: {
          ...(init.headers as Record<string, string> | undefined),
          'X-Mapae-Owner-Session': sessToken,
        },
      });
    let res = await doReq(token);
    if (res.status === 401) {
      // Self-heal once if workspace cookie rotated or session refreshed
      const refreshed = await this.ensureOwnerSession(true);
      res = await doReq(refreshed);
    }
    return res;
  }

  async createMandate(
    snapshot: WorkspaceSnapshot,
    input: CreateMandateInput,
  ): Promise<WorkspaceSnapshot> {
    if (!this.workerLive) await this.probeWorker();
    if (this.workerLive) {
      const res = await fetch(`${API_BASE}/api/v1/mapae`, {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          assistantId: input.assistantId,
          assistantName: input.assistantName,
          walletId: input.walletId,
          task: input.mission,
          capUsd: input.capUsd,
          categories: input.categories,
          ...(typeof input.driftBps === 'number' ? { driftThresholdBps: input.driftBps } : {}),
        }),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => res.statusText);
        throw new Error(`Mandate creation failed (${res.status}): ${errText}`);
      }
      const data = (await res.json()) as { workspace?: WorkspaceSnapshot };
      if (data.workspace) return data.workspace;
      const refreshed = await this.fetchWorkspace();
      if (refreshed) return refreshed;
      throw new Error('Failed to sync created mandate from server');
    }

    this.assertFailClosedOffline('mandate creation');

    const hex = Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join('');
    const now = new Date();
    const expiry = new Date(now);
    expiry.setUTCDate(expiry.getUTCDate() + 1);
    const mandate: MandateItem = {
      id: `0x${hex}`,
      shortId: `mp_${hex.slice(-4)}`,
      parentId: null,
      assistantId: input.assistantId,
      assistantName: input.assistantName,
      mission: input.mission,
      walletId: input.walletId,
      capUsd: input.capUsd,
      spentUsd: 0,
      reservedUsd: 0,
      allowedMerchants: [],
      categories: input.categories,
      driftBps: input.driftBps ?? 500,
      expiresAt: expiry.toISOString().slice(0, 16).replace('T', ' ') + ' UTC',
      createdAt: now.toISOString(),
      status: 'pending',
      proxyTokenPreview: null,
      hskTxHash: null,
      ccipMessageId: null,
      ccipDestinations: [
        { chain: 'Ethereum Sepolia', status: 'none' },
        { chain: 'Base Sepolia', status: 'none' },
      ],
    };
    return { ...snapshot, updatedAt: 'Updated just now', mandates: [mandate, ...snapshot.mandates] };
  }

  async approveMandate(
    snapshot: WorkspaceSnapshot,
    mandateId: string,
    capUsd?: number,
    anchor?: { hskIssueTxHash?: string; ownerWalletAddress?: string },
  ): Promise<WorkspaceSnapshot> {
    if (!this.workerLive) await this.probeWorker();
    if (this.workerLive) {
      const payload: Record<string, unknown> = {};
      if (capUsd) payload.capUsd = capUsd;
      if (anchor?.hskIssueTxHash) payload.hskIssueTxHash = anchor.hskIssueTxHash;
      if (anchor?.ownerWalletAddress) payload.ownerWalletAddress = anchor.ownerWalletAddress;
      const res = await this.ownerFetch(`${API_BASE}/api/v1/mapae/${mandateId}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => res.statusText);
        throw new Error(`Approval rejected (${res.status}): ${errText}`);
      }
      const data = (await res.json().catch(() => ({}))) as {
        mapae?: { mandateId?: string; assistantName?: string; task?: string; proxyToken?: string };
        workspace?: WorkspaceSnapshot;
      };
      if (data.mapae?.proxyToken) {
        this.issuedTokens.set(mandateId, {
          mandateId,
          assistantName: data.mapae.assistantName ?? 'AI Assistant',
          mission: data.mapae.task ?? 'Payment mandate',
          proxyToken: data.mapae.proxyToken,
        });
      }
      if (data.workspace) return data.workspace;
      const refreshed = await this.fetchWorkspace();
      if (refreshed) return refreshed;
      throw new Error('Failed to sync approval from server');
    }

    this.assertFailClosedOffline('mandate approval');

    const tokenStub = `mpt_${Math.random().toString(16).slice(2, 6)}••••${Math.random().toString(16).slice(2, 6)}`;
    return {
      ...snapshot,
      updatedAt: 'Updated just now',
      mandates: snapshot.mandates.map((m) =>
        m.id === mandateId
          ? {
              ...m,
              capUsd: capUsd ?? m.capUsd,
              status: 'active',
              proxyTokenPreview: tokenStub,
              // Offline sandbox: never fabricate an on-chain tx hash
              hskTxHash: m.hskTxHash ?? null,
            }
          : m,
      ),
    };
  }

  async revokeMandate(snapshot: WorkspaceSnapshot, mandateId: string): Promise<WorkspaceSnapshot> {
    if (!this.workerLive) await this.probeWorker();
    if (this.workerLive) {
      const res = await this.ownerFetch(`${API_BASE}/api/v1/mapae/${mandateId}/revoke`, {
        method: 'POST',
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => res.statusText);
        throw new Error(`Revocation rejected (${res.status}): ${errText}`);
      }
      const data = (await res.json().catch(() => ({}))) as { workspace?: WorkspaceSnapshot };
      if (data.workspace) return data.workspace;
      const refreshed = await this.fetchWorkspace();
      if (refreshed) return refreshed;
      throw new Error('Failed to sync revocation from server');
    }

    this.assertFailClosedOffline('mandate revocation');

    const cascadeIds = new Set<string>([mandateId]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const m of snapshot.mandates) {
        if (m.parentId && cascadeIds.has(m.parentId) && !cascadeIds.has(m.id)) {
          cascadeIds.add(m.id);
          grew = true;
        }
      }
    }

    return {
      ...snapshot,
      updatedAt: 'Updated just now',
      mandates: snapshot.mandates.map((m) =>
        cascadeIds.has(m.id)
          ? {
              ...m,
              status: 'revoked',
              authorityStatus: 'sealed_revoked',
              releasedAuthorityUsd: Math.max(0, Number((m.capUsd - m.spentUsd).toFixed(2))),
              // Offline sandbox: CCIP propagation is simulated, never a real message id
              ccipMessageId: null,
              ccipDestinations: m.ccipDestinations.map((d) => ({ ...d, status: 'simulated' as const })),
            }
          : m,
      ),
    };
  }

  async approveDriftActivity(snapshot: WorkspaceSnapshot, activityId: string): Promise<WorkspaceSnapshot> {
    const target = snapshot.activities.find((a) => a.id === activityId);
    if (!target || target.outcome !== 'held_drift') return snapshot;

    if (!this.workerLive) await this.probeWorker();
    if (this.workerLive) {
      const res = await this.ownerFetch(
        `${API_BASE}/api/v1/activities/${encodeURIComponent(activityId)}/approve-drift`,
        { method: 'POST' },
      );
      if (!res.ok) {
        const errText = await res.text().catch(() => res.statusText);
        throw new Error(`Drift approval rejected (${res.status}): ${errText}`);
      }
      const data = (await res.json().catch(() => ({}))) as { workspace?: WorkspaceSnapshot };
      if (data.workspace) return data.workspace;
      const refreshed = await this.fetchWorkspace();
      if (refreshed) return refreshed;
      throw new Error('Failed to sync drift settlement from server');
    }

    this.assertFailClosedOffline('drift settlement');

    const settledActivity: ActivityRecord = {
      ...target,
      outcome: 'settled',
      relativeTime: 'Just now',
      reason: 'Owner approved drift · Settled via HSP (Sandbox simulation)',
      eip712Digest: null,
      // Offline sandbox: never fabricate settlement / anchor tx hashes
      settlementTx: null,
      hskAnchorTx: null,
      hspSteps: buildHspSteps(target.orderId, target.amountUsd, target.asset, null),
    };

    const nextActivities = snapshot.activities.map((a) => (a.id === activityId ? settledActivity : a));

    return {
      ...snapshot,
      updatedAt: 'Updated just now',
      dailySpend: deriveDailySpend(nextActivities),
      heatmapRows: deriveHeatmapRows(nextActivities),
      rails: deriveRailMetrics(nextActivities, snapshot.rails),
      mandates: snapshot.mandates.map((m) => {
        if (m.id !== target.mandateId) return m;
        const nextSpent = Number((m.spentUsd + target.amountUsd).toFixed(2));
        const maxRemaining = Math.max(0, Number((m.capUsd - nextSpent).toFixed(2)));
        return {
          ...m,
          spentUsd: nextSpent,
          reservedUsd: Math.min(m.reservedUsd, maxRemaining),
        };
      }),
      activities: nextActivities,
    };
  }

  async connectWallet(snapshot: WorkspaceSnapshot, walletId: string): Promise<WorkspaceSnapshot> {
    if (!this.workerLive) await this.probeWorker();
    if (this.workerLive) {
      const res = await this.ownerFetch(`${API_BASE}/api/v1/wallets/${encodeURIComponent(walletId)}/connect`, {
        method: 'POST',
      });
      if (!res.ok) throw new Error(`Wallet connect failed (${res.status})`);
      const data = (await res.json()) as { workspace?: WorkspaceSnapshot };
      if (data.workspace) return data.workspace;
      throw new Error('Missing workspace after wallet connect');
    }

    this.assertFailClosedOffline('wallet connection');

    return {
      ...snapshot,
      updatedAt: 'Updated just now',
      wallets: snapshot.wallets.map((w) => (w.id === walletId ? { ...w, connected: true } : w)),
    };
  }

  async fundWallet(
    snapshot: WorkspaceSnapshot,
    walletId: string,
    amountUsd: number,
    onchainProof?: { txHash?: string; chainId?: number; asset?: string; senderAddress?: string },
  ): Promise<WorkspaceSnapshot> {
    if (!this.workerLive) await this.probeWorker();
    if (this.workerLive) {
      const res = await this.ownerFetch(`${API_BASE}/api/v1/wallets/${encodeURIComponent(walletId)}/fund`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amountUsd,
          ...(onchainProof?.txHash ? { txHash: onchainProof.txHash } : {}),
          ...(onchainProof?.chainId ? { chainId: onchainProof.chainId } : {}),
          ...(onchainProof?.asset ? { asset: onchainProof.asset } : {}),
          ...(onchainProof?.senderAddress ? { senderAddress: onchainProof.senderAddress } : {}),
        }),
      });
      if (!res.ok) throw new Error(`Wallet top-up failed (${res.status})`);
      const data = (await res.json()) as { workspace?: WorkspaceSnapshot };
      if (data.workspace) return data.workspace;
      throw new Error('Missing workspace after wallet top-up');
    }

    this.assertFailClosedOffline('wallet funding');

    const cents = Math.round(amountUsd * 100);
    return {
      ...snapshot,
      updatedAt: 'Updated just now',
      wallets: snapshot.wallets.map((entry) =>
        entry.id === walletId
          ? { ...entry, balanceUsd: (Math.round(entry.balanceUsd * 100) + cents) / 100 }
          : entry,
      ),
    };
  }

  async toggleRail(snapshot: WorkspaceSnapshot, railId: string): Promise<WorkspaceSnapshot> {
    if (!this.workerLive) await this.probeWorker();
    if (this.workerLive) {
      const res = await this.ownerFetch(`${API_BASE}/api/v1/rails/${encodeURIComponent(railId)}/toggle`, {
        method: 'POST',
      });
      if (!res.ok) throw new Error(`Rail toggle failed (${res.status})`);
      const data = (await res.json()) as { workspace?: WorkspaceSnapshot };
      if (data.workspace) return data.workspace;
      throw new Error('Missing workspace after rail toggle');
    }

    this.assertFailClosedOffline('rail status toggle');

    return {
      ...snapshot,
      updatedAt: 'Updated just now',
      rails: snapshot.rails.map((rail) =>
        rail.id === railId
          ? { ...rail, status: rail.status === 'Active' ? 'Standby' : 'Active' }
          : rail,
      ),
    };
  }

  async runAssistantTestRequest(
    snapshot: WorkspaceSnapshot,
    assistantId: string,
    mission: string,
    capUsd: number,
  ): Promise<{ snapshot: WorkspaceSnapshot; created: MandateItem }> {
    const conn = snapshot.connections.find((c) => c.id === assistantId) ?? snapshot.connections[0];
    if (!this.workerLive) await this.probeWorker();
    if (this.workerLive) {
      const res = await fetch(`${API_BASE}/mcp`, {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: {
          'Content-Type': 'application/json',
          'X-Mapae-Simulated-Request': '1',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: Date.now(),
          method: 'tools/call',
          params: {
            name: 'mapae_request',
            arguments: {
              assistantName: conn.name,
              task: mission,
              capUsd,
            },
          },
        }),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => res.statusText);
        throw new Error(`MCP request failed (${res.status}): ${errText}`);
      }
      const rpc = (await res.json()) as {
        result?: { structuredContent?: { mandateId?: string } };
        error?: { message?: string };
      };
      if (rpc.error) {
        throw new Error(rpc.error.message ?? 'MCP tool returned error');
      }
      const createdId = rpc.result?.structuredContent?.mandateId;
      const refreshed = await this.fetchWorkspace();
      if (refreshed) {
        const created =
          refreshed.mandates.find((m) => m.id === createdId) ?? refreshed.mandates[0];
        if (created) {
          return { snapshot: refreshed, created };
        }
      }
      throw new Error('Failed to hydrate created MCP mandate');
    }

    this.assertFailClosedOffline('assistant MCP request');

    const suffix = Math.random().toString(16).slice(2, 6);
    const created: MandateItem = {
      id: `0x94a1f82e3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4${suffix}`,
      shortId: `mp_${suffix}`,
      parentId: null,
      assistantId: conn.id,
      assistantName: conn.name,
      mission,
      walletId: snapshot.wallets[0].id,
      capUsd,
      spentUsd: 0,
      reservedUsd: 0,
      allowedMerchants: ['ReviewPulse API', 'HomeCraft Store'],
      categories: conn.scopes.length > 0 ? conn.scopes : ['Data API', 'Commerce'],
      driftBps: 500,
      expiresAt: 'Today 23:59 UTC',
      createdAt: new Date().toISOString(),
      status: 'pending',
      proxyTokenPreview: null,
      hskTxHash: null,
      ccipMessageId: null,
      ccipDestinations: [
        { chain: 'Ethereum Sepolia', status: 'none' },
        { chain: 'Base Sepolia', status: 'none' },
      ],
    };

    const nextSnapshot: WorkspaceSnapshot = {
      ...snapshot,
      updatedAt: 'Updated just now',
      mandates: [created, ...snapshot.mandates],
    };
    return { snapshot: nextSnapshot, created };
  }

  async runLiveMissionWithSummary(snapshot: WorkspaceSnapshot): Promise<{
    workspace: WorkspaceSnapshot;
    autoCount: number;
    settledCount: number;
    blockedCount: number;
    heldCount: number;
  }> {
    if (!this.workerLive) await this.probeWorker();
    if (!this.workerLive) {
      throw new Error('Live Worker unavailable');
    }
    const res = await this.ownerFetch(`${API_BASE}/api/v1/scenario/humidifier`, {
      method: 'POST',
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => res.statusText);
      throw new Error(`Mission runner failed (${res.status}): ${errText}`);
    }
    const data = (await res.json()) as {
      receipts?: Array<{ decision?: string }>;
      workspace?: WorkspaceSnapshot;
    };
    const receipts = Array.isArray(data.receipts) ? data.receipts : [];
    const autoCount = receipts.filter((r) => r.decision === 'auto_settled').length;
    const settledCount = receipts.filter((r) => r.decision === 'settled').length;
    const heldCount = receipts.filter((r) => r.decision === 'held_price_drift').length;
    const blockedCount = receipts.length - autoCount - settledCount - heldCount;
    const workspace = data.workspace ?? (await this.fetchWorkspace()) ?? snapshot;
    return { workspace, autoCount, settledCount, blockedCount, heldCount };
  }

  async runAssistantOrderTest(
    snapshot: WorkspaceSnapshot,
    mandateId: string,
    merchantId: string,
    sku: string,
  ): Promise<{
    workspace: WorkspaceSnapshot;
    receipt: {
      receiptId: string;
      orderId: string;
      decision: string;
      reason: string;
      merchantName: string;
      itemSummary: string;
      amountUsdcMicros: string;
      eip712Digest?: string | null;
    };
  }> {
    if (!this.workerLive) await this.probeWorker();
    if (!this.workerLive) {
      throw new Error('Live Worker unavailable');
    }
    const res = await this.ownerFetch(`${API_BASE}/api/v1/mapae/${encodeURIComponent(mandateId)}/assistant-pay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ merchantId, sku }),
    });
    if (!res.ok) {
      const errBody = (await res.json().catch(() => null)) as { error?: string } | null;
      throw new Error(errBody?.error ?? `Assistant payment test failed (${res.status})`);
    }
    const data = (await res.json()) as {
      receipt: {
        receiptId: string;
        orderId: string;
        decision: string;
        reason: string;
        merchantName: string;
        itemSummary: string;
        amountUsdcMicros: string;
        eip712Digest?: string | null;
      };
      workspace?: WorkspaceSnapshot;
    };
    return {
      workspace: data.workspace ?? (await this.fetchWorkspace()) ?? snapshot,
      receipt: data.receipt,
    };
  }

  async runLiveMission(snapshot: WorkspaceSnapshot): Promise<WorkspaceSnapshot> {
    const result = await this.runLiveMissionWithSummary(snapshot);
    return result.workspace;
  }

  async resetWorkspace(snapshot: WorkspaceSnapshot, mode: 'clean' | 'sample' = 'clean'): Promise<WorkspaceSnapshot> {
    if (!this.workerLive) await this.probeWorker();
    if (!this.workerLive) {
      this.assertFailClosedOffline('workspace reset');
      return INITIAL_SNAPSHOT;
    }
    const res = await this.ownerFetch(`${API_BASE}/api/v1/workspace/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode }),
    });
    if (!res.ok) throw new Error(`Workspace reset failed (${res.status})`);
    const data = (await res.json()) as { workspace?: WorkspaceSnapshot };
    return data.workspace ?? snapshot;
  }

  async setSampleMode(snapshot: WorkspaceSnapshot, enabled: boolean): Promise<WorkspaceSnapshot> {
    if (!this.workerLive) await this.probeWorker();
    if (!this.workerLive) {
      this.assertFailClosedOffline('sample mode toggle');
      return snapshot;
    }
    const res = await this.ownerFetch(`${API_BASE}/api/v1/workspace/sample`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled }),
    });
    if (!res.ok) throw new Error(`Sample mode toggle failed (${res.status})`);
    const data = (await res.json()) as { workspace?: WorkspaceSnapshot };
    return data.workspace ?? snapshot;
  }

  // ---------------- V2: CIBA out-of-band approval, cross-device pairing, 1-time wallet SIWE ----------------

  /** Read-only owner probe: never mints a workspace or sets cookies. */
  checkOwnerSession(): Promise<ApiResult<OwnerCheckResponse>> {
    return apiJson<OwnerCheckResponse>('/api/v1/owner/check', undefined, 4000);
  }

  getApprovalRequest(requestId: string): Promise<ApiResult<{ request: ApprovalRequestSummary }>> {
    return apiJson<{ request: ApprovalRequestSummary }>(`/api/v1/approve/${encodeURIComponent(requestId)}`);
  }

  async decideApprovalRequest(
    requestId: string,
    payload: ApprovalDecisionPayload,
  ): Promise<ApiResult<ApprovalDecisionResponse>> {
    const res = await apiJson<ApprovalDecisionResponse>(`/api/v1/approve/${encodeURIComponent(requestId)}/decision`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }, 15_000);
    if (res.ok && res.data.workspace) this.markLiveFromCookies();
    return res;
  }

  getDriftRequest(driftId: string): Promise<ApiResult<{ drift: DriftRequestSummary }>> {
    return apiJson(`/api/v1/approve/drift/${encodeURIComponent(driftId)}`);
  }

  decideDriftRequest(driftId: string, decision: 'approve' | 'reject'): Promise<ApiResult<DriftDecisionResponse>> {
    return apiJson(`/api/v1/approve/drift/${encodeURIComponent(driftId)}/decision`, {
      method: 'POST',
      body: JSON.stringify({ decision }),
    }, 15_000);
  }

  async createPairingCode(): Promise<ApiResult<PairingCreateResponse>> {
    let res = await apiJson<PairingCreateResponse>('/api/v1/pair/create', { method: 'POST' });
    if (!res.ok && res.status === 401) {
      // Self-heal once: ensure this browser holds its HttpOnly owner cookie, then retry
      await this.probeWorker();
      res = await apiJson<PairingCreateResponse>('/api/v1/pair/create', { method: 'POST' });
    }
    return res;
  }

  async claimPairingCode(code: string): Promise<ApiResult<PairingClaimResponse>> {
    const res = await apiJson<PairingClaimResponse>('/api/v1/pair/claim', {
      method: 'POST',
      body: JSON.stringify({ code: code.trim() }),
    });
    if (res.ok) this.markLiveFromCookies();
    return res;
  }

  requestSiweNonce(): Promise<ApiResult<SiweNonceResponse>> {
    return apiJson('/api/v1/auth/wallet-siwe/nonce', { method: 'POST' });
  }

  async verifySiwe(payload: SiweVerifyPayload): Promise<ApiResult<SiweVerifyResponse>> {
    const res = await apiJson<SiweVerifyResponse>('/api/v1/auth/wallet-siwe/verify', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (res.ok) this.markLiveFromCookies();
    return res;
  }

  async fetchLiveOnchainBalances(): Promise<ApiResult<LiveOnchainBalancesResponse>> {
    let res = await apiJson<LiveOnchainBalancesResponse>('/api/v1/vault/onchain-balances', undefined, 12_000);
    if (!res.ok && res.status === 401) {
      await this.probeWorker();
      res = await apiJson<LiveOnchainBalancesResponse>('/api/v1/vault/onchain-balances', undefined, 12_000);
    }
    return res;
  }

  async runOnchainAssistantOrder(
    snapshot: WorkspaceSnapshot,
    mandateId: string,
    merchantId: string,
    sku: string,
    chainId: number,
  ): Promise<OnchainPayResult> {
    if (!this.workerLive) await this.probeWorker();
    if (!this.workerLive) {
      throw new Error('Live Worker unavailable');
    }
    const res = await this.ownerFetch(`${API_BASE}/api/v1/mapae/${encodeURIComponent(mandateId)}/onchain-pay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ merchantId, sku, chainId }),
      signal: AbortSignal.timeout(45_000),
    });
    const data = (await res.json().catch(() => ({}))) as OnchainPayResult;
    if (!res.ok && !data.receipt && !data.error) {
      throw new Error(`On-chain payment failed (${res.status})`);
    }
    return {
      ...data,
      workspace: data.workspace ?? snapshot,
    };
  }

  async withdrawVaultUsdc(
    snapshot: WorkspaceSnapshot,
    chainId: number,
    amountUsd?: number,
  ): Promise<VaultWithdrawResult> {
    if (!this.workerLive) await this.probeWorker();
    if (!this.workerLive) {
      throw new Error('Live Worker unavailable');
    }
    const res = await this.ownerFetch(`${API_BASE}/api/v1/vault/withdraw`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chainId, ...(amountUsd !== undefined ? { amountUsd } : {}) }),
      signal: AbortSignal.timeout(45_000),
    });
    const data = (await res.json().catch(() => ({}))) as VaultWithdrawResult;
    return {
      ...data,
      ok: res.ok && data.ok === true,
      workspace: data.workspace ?? snapshot,
    };
  }

  async rotateOwnerCredentials(snapshot: WorkspaceSnapshot): Promise<WorkspaceSnapshot> {
    if (!this.workerLive) await this.probeWorker();
    if (!this.workerLive) {
      throw new Error('Live Worker unavailable');
    }
    const res = await this.ownerFetch(`${API_BASE}/api/v1/owner/rotate`, {
      method: 'POST',
    });
    if (!res.ok) {
      throw new Error(`Credential rotation failed (${res.status})`);
    }
    const data = (await res.json()) as { ownerSessionToken?: string; workspace?: WorkspaceSnapshot };
    if (data.ownerSessionToken) {
      this.ownerSession = data.ownerSessionToken;
    } else {
      this.markLiveFromCookies();
    }
    return data.workspace ?? (await this.fetchWorkspace()) ?? snapshot;
  }

  /** New HttpOnly owner cookies were issued: drop any cached owner session so the next mutation re-derives it. */
  private markLiveFromCookies(): void {
    this.ownerSession = null;
    this.hasConnectedWorker = true;
  }

  exportActivitiesCsv(activities: ActivityRecord[]): void {
    const esc = (v: string) => {
      const stripped = v.replace(/^[\uFEFF\s\x00-\x1F]+/, '');
      const safe = /^[=+\-@]/.test(stripped) ? `'${v}` : v;
      return `"${safe.replaceAll('"', '""')}"`;
    };
    const header = 'time,assistant,merchant,item,rail,asset,amount_usd,outcome,env,order_id,settlement_tx,hsk_anchor_tx';
    const rows = activities.map((a) =>
      [
        esc(a.occurredAt),
        esc(a.assistantName),
        esc(a.merchant),
        esc(a.item),
        esc(a.rail),
        esc(a.asset),
        a.amountUsd.toFixed(2),
        esc(a.outcome),
        esc(a.env),
        esc(a.orderId),
        esc(a.settlementTx ?? ''),
        esc(a.hskAnchorTx ?? ''),
      ].join(','),
    );
    const blob = new Blob([[header, ...rows].join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'mapae-settlement-ledger.csv';
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export const mapaeClient = new MapaeClient();
export { INITIAL_SNAPSHOT };
