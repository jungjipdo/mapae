import type { Address, Hex } from 'viem';
import {
  krwToUsdcMicros,
  type HspQuote,
  type HspStepName,
  type SettlementMode,
} from '@mapae/shared';
import { deterministicBytes32, signPaymentMandate } from './crypto.js';

export interface HspAdapterConfig {
  mode: SettlementMode;
  mcpUrl: string;
  appKey?: string;
  appSecret?: string;
  signerPrivateKey: Hex;
  chainId: number;
}

export interface HspExecutionResult {
  ok: boolean;
  mode: SettlementMode;
  steps: Array<{
    step: HspStepName;
    status: 'ok' | 'blocked' | 'skipped';
    detail: string;
    at: string;
  }>;
  settledAmountKrw?: number;
  settledAmountUsdcMicros?: string;
  eip712Digest?: Hex;
  signature?: Hex;
  settlementTxHash?: Hex;
  hskAnchorTxHash?: Hex;
  error?: string;
  /** True when submit_payment was already dispatched remotely and finalization outcome is uncertain */
  ambiguousSettlement?: boolean;
}

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, '0')).join('');
}

const FINALIZED_STATUS_EXACT = new Set([
  'payment-finalized',
  'finalized',
  'settled',
  'payment-settled',
  'safe',
  'completed',
]);

function isFinalizedHspStatus(status: string): boolean {
  return FINALIZED_STATUS_EXACT.has(status.trim().toLowerCase());
}

/**
 * Official 7-step HSP Agentic Payment pipeline:
 * create_order -> get_order -> prepare_payment -> eip712_sign -> finalize_payment -> submit_payment -> query_payment
 *
 * Hardened against GPT Astra & Claude Opus adversarial audit:
 * - Re-validates authoritative LIVE amount, payee, quote expiry, and ancestor cap BEFORE eip712_sign.
 * - Never treats empty query_payment status as finalized.
 * - Flags ambiguous post-submit failures so engine preserves reservation for reconciliation.
 */
export class HspAdapter {
  private readonly cfg: HspAdapterConfig;

  constructor(cfg: HspAdapterConfig) {
    this.cfg = cfg;
  }

  get mode(): SettlementMode {
    return this.cfg.mode;
  }

  async createOrder(params: {
    merchantId: string;
    merchantName: string;
    category: string;
    itemSummary: string;
    amountKrw: number;
    payTo: Address;
  }): Promise<HspQuote> {
    if (!Number.isSafeInteger(params.amountKrw) || params.amountKrw <= 0) {
      throw new Error('INVALID_AMOUNT_KRW');
    }

    const now = Date.now();
    let orderId = `hsp_ord_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    let amountUsdcMicros = krwToUsdcMicros(params.amountKrw);

    if (this.cfg.mode === 'LIVE') {
      const liveResp = await this.callLiveHspMcp('create_order', {
        merchant_id: params.merchantId,
        amount_raw: amountUsdcMicros,
        pay_to: params.payTo,
        description: params.itemSummary,
      });
      if (!liveResp.ok) {
        throw new Error(`HSP_LIVE_CREATE_ORDER_FAILED(${liveResp.status}): ${liveResp.error}`);
      }
      const payload = liveResp.data as Record<string, unknown> | undefined;
      if (typeof payload?.order_id === 'string' && payload.order_id.length > 0) {
        orderId = payload.order_id;
      }
      if (typeof payload?.token_total_raw === 'string' && /^\d+$/.test(payload.token_total_raw)) {
        amountUsdcMicros = payload.token_total_raw;
      }
    }

    return {
      orderId,
      merchantId: params.merchantId,
      merchantName: params.merchantName,
      category: params.category,
      itemSummary: params.itemSummary,
      amountKrw: params.amountKrw,
      amountUsdcMicros,
      payTo: params.payTo,
      quotedAt: new Date(now).toISOString(),
      expiresAt: new Date(now + 15 * 60 * 1000).toISOString(),
      mode: this.cfg.mode,
    };
  }

  async executeSettlement(params: {
    mandateId: Hex;
    quote: HspQuote;
    driftThresholdBps: number;
    ownerDriftApproved: boolean;
    /** Pre-sign authoritative check (verifies cap, active/unrevoked state, and drift terms against live amount/payee) */
    beforeSignCheck?: (terms: {
      liveAmountMicros: string;
      liveAmountKrw: number;
      livePayTo: Address;
    }) => string | null;
  }): Promise<HspExecutionResult> {
    const steps: HspExecutionResult['steps'] = [];
    const nowIso = () => new Date().toISOString();

    // 1. create_order (issued during quote)
    steps.push({
      step: 'create_order',
      status: 'ok',
      detail: `Order ${params.quote.orderId} (${params.quote.amountUsdcMicros} micro-USDC)`,
      at: params.quote.quotedAt,
    });

    // Reject expired quotes strictly BEFORE any remote call or signing
    if (Date.parse(params.quote.expiresAt) <= Date.now()) {
      steps.push({
        step: 'get_order',
        status: 'blocked',
        detail: `Quote expired at ${params.quote.expiresAt}`,
        at: nowIso(),
      });
      return { ok: false, mode: this.cfg.mode, steps, error: 'QUOTE_EXPIRED' };
    }

    // 2. get_order — authoritative re-fetch
    let liveAmountKrw = params.quote.liveMerchantAmountKrw ?? params.quote.amountKrw;
    let liveAmountMicros =
      liveAmountKrw === params.quote.amountKrw
        ? params.quote.amountUsdcMicros
        : krwToUsdcMicros(liveAmountKrw);
    let livePayTo = params.quote.payTo as Address;

    if (this.cfg.mode === 'LIVE') {
      const getOrderResp = await this.callLiveHspMcp('get_order', {
        order_id: params.quote.orderId,
      });
      if (!getOrderResp.ok) {
        steps.push({
          step: 'get_order',
          status: 'blocked',
          detail: `HSP LIVE get_order failed (${getOrderResp.status}): ${getOrderResp.error}`,
          at: nowIso(),
        });
        return { ok: false, mode: 'LIVE', steps, error: `HSP_LIVE_GET_ORDER_${getOrderResp.status}` };
      }
      const orderObj = (getOrderResp.data ?? {}) as Record<string, unknown>;
      if (typeof orderObj.token_total_raw === 'string' && /^\d+$/.test(orderObj.token_total_raw)) {
        liveAmountMicros = orderObj.token_total_raw;
      }
      if (typeof orderObj.pay_to === 'string' && orderObj.pay_to.startsWith('0x')) {
        livePayTo = orderObj.pay_to as Address;
      }
      if (livePayTo.toLowerCase() !== params.quote.payTo.toLowerCase()) {
        steps.push({
          step: 'get_order',
          status: 'blocked',
          detail: `Payee swap detected: quoted=${params.quote.payTo} live=${livePayTo}`,
          at: nowIso(),
        });
        return { ok: false, mode: 'LIVE', steps, error: 'PAYEE_MISMATCH' };
      }
    }

    const quotedNum = Number(params.quote.amountUsdcMicros);
    const liveNum = Number(liveAmountMicros);
    const driftBps = quotedNum > 0 ? Math.round((Math.abs(liveNum - quotedNum) / quotedNum) * 10_000) : 0;

    if (driftBps > params.driftThresholdBps && !params.ownerDriftApproved) {
      steps.push({
        step: 'get_order',
        status: 'blocked',
        detail: `Price drift +${(driftBps / 100).toFixed(1)}% exceeds ${params.driftThresholdBps / 100}% threshold`,
        at: nowIso(),
      });
      return {
        ok: false,
        mode: this.cfg.mode,
        steps,
        settledAmountKrw: liveAmountKrw,
        settledAmountUsdcMicros: liveAmountMicros,
        error: `PRICE_DRIFT_HELD:${driftBps}`,
      };
    }

    // Re-validate authoritative live terms against ancestor cap & active mandate state BEFORE signing!
    if (params.beforeSignCheck) {
      const rejectCode = params.beforeSignCheck({ liveAmountMicros, liveAmountKrw, livePayTo });
      if (rejectCode) {
        steps.push({
          step: 'get_order',
          status: 'blocked',
          detail: `Pre-sign policy guard rejected: ${rejectCode}`,
          at: nowIso(),
        });
        return {
          ok: false,
          mode: this.cfg.mode,
          steps,
          settledAmountKrw: liveAmountKrw,
          settledAmountUsdcMicros: liveAmountMicros,
          error: rejectCode,
        };
      }
    }

    steps.push({
      step: 'get_order',
      status: 'ok',
      detail: `Verified payTo=${livePayTo.slice(0, 10)}… amount=${liveAmountMicros} (drift ${driftBps}bps)`,
      at: nowIso(),
    });

    // 3. prepare_payment
    if (this.cfg.mode === 'LIVE') {
      const prepResp = await this.callLiveHspMcp('prepare_payment', {
        order_id: params.quote.orderId,
      });
      if (!prepResp.ok) {
        steps.push({
          step: 'prepare_payment',
          status: 'blocked',
          detail: `HSP LIVE prepare_payment failed (${prepResp.status}): ${prepResp.error}`,
          at: nowIso(),
        });
        return { ok: false, mode: 'LIVE', steps, error: `HSP_LIVE_PREPARE_${prepResp.status}` };
      }
    }
    const validBefore = BigInt(Math.floor(Date.parse(params.quote.expiresAt) / 1000));
    if (validBefore <= BigInt(Math.floor(Date.now() / 1000))) {
      steps.push({
        step: 'prepare_payment',
        status: 'blocked',
        detail: 'Quote validBefore elapsed before signing',
        at: nowIso(),
      });
      return { ok: false, mode: this.cfg.mode, steps, error: 'QUOTE_EXPIRED' };
    }
    // Re-check mandate unrevoked/unexpired/terms immediately before EIP-712 signing (after async prepare_payment!)
    if (params.beforeSignCheck) {
      const postPrepReject = params.beforeSignCheck({ liveAmountMicros, liveAmountKrw, livePayTo });
      if (postPrepReject) {
        steps.push({
          step: 'prepare_payment',
          status: 'blocked',
          detail: `Pre-sign re-verification rejected: ${postPrepReject}`,
          at: nowIso(),
        });
        return {
          ok: false,
          mode: this.cfg.mode,
          steps,
          settledAmountKrw: liveAmountKrw,
          settledAmountUsdcMicros: liveAmountMicros,
          error: postPrepReject,
        };
      }
    }
    steps.push({
      step: 'prepare_payment',
      status: 'ok',
      detail: `Prepared EIP-712 PaymentMandate (validBefore=${validBefore})`,
      at: nowIso(),
    });

    // 4. Isolated EIP-712 signing inside Credential Proxy Signer (zero keys in assistant VM)
    const signed = await signPaymentMandate(
      this.cfg.signerPrivateKey,
      {
        mandateId: params.mandateId,
        orderId: params.quote.orderId,
        payTo: livePayTo,
        amountUsdcMicros: BigInt(liveAmountMicros),
        validBefore,
      },
      this.cfg.chainId,
    );

    if (!signed.verified) {
      steps.push({
        step: 'eip712_sign',
        status: 'blocked',
        detail: 'EIP-712 self-verification failed',
        at: nowIso(),
      });
      return { ok: false, mode: this.cfg.mode, steps, error: 'SIGN_VERIFY_FAILED' };
    }

    steps.push({
      step: 'eip712_sign',
      status: 'ok',
      detail: `Signed by isolated Signer ${signed.signerAddress.slice(0, 10)}… digest=${signed.digest.slice(0, 12)}…`,
      at: nowIso(),
    });

    // 5. finalize_payment -> 6. submit_payment -> 7. query_payment
    if (this.cfg.mode === 'LIVE') {
      const finResp = await this.callLiveHspMcp('finalize_payment', {
        order_id: params.quote.orderId,
        signature: signed.signature,
      });
      if (!finResp.ok) {
        steps.push({
          step: 'finalize_payment',
          status: 'blocked',
          detail: `HSP LIVE finalize_payment failed (${finResp.status}): ${finResp.error}`,
          at: nowIso(),
        });
        return { ok: false, mode: 'LIVE', steps, error: `HSP_LIVE_FINALIZE_${finResp.status}` };
      }
      steps.push({ step: 'finalize_payment', status: 'ok', detail: 'HSP finalize_payment confirmed', at: nowIso() });

      const subResp = await this.callLiveHspMcp('submit_payment', {
        order_id: params.quote.orderId,
      });
      if (!subResp.ok) {
        steps.push({
          step: 'submit_payment',
          status: 'blocked',
          detail: `HSP LIVE submit_payment failed (${subResp.status}): ${subResp.error}`,
          at: nowIso(),
        });
        // Network/5xx submit errors may have executed remotely — flag ambiguous to avoid double-spend retry!
        const ambiguous = subResp.status >= 500 || subResp.status === 0;
        return {
          ok: false,
          mode: 'LIVE',
          steps,
          error: `HSP_LIVE_SUBMIT_${subResp.status}`,
          ambiguousSettlement: ambiguous,
        };
      }
      steps.push({ step: 'submit_payment', status: 'ok', detail: 'HSP submit_payment dispatched', at: nowIso() });

      const queryResp = await this.callLiveHspMcp('query_payment', {
        order_id: params.quote.orderId,
      });
      if (!queryResp.ok) {
        steps.push({
          step: 'query_payment',
          status: 'blocked',
          detail: `HSP LIVE query_payment failed (${queryResp.status}): ${queryResp.error}`,
          at: nowIso(),
        });
        return {
          ok: false,
          mode: 'LIVE',
          steps,
          error: `HSP_LIVE_QUERY_${queryResp.status}`,
          ambiguousSettlement: true,
        };
      }
      const qData = (queryResp.data ?? {}) as Record<string, unknown>;
      const statusStr = String(qData.status ?? '').trim();
      const liveTx =
        typeof qData.tx_hash === 'string' && /^0x[0-9a-fA-F]{64}$/.test(qData.tx_hash)
          ? (qData.tx_hash as Hex)
          : undefined;
      if (!isFinalizedHspStatus(statusStr)) {
        steps.push({
          step: 'query_payment',
          status: 'blocked',
          detail: `HSP payment not finalized: ${statusStr || 'empty_status'}`,
          at: nowIso(),
        });
        return {
          ok: false,
          mode: 'LIVE',
          steps,
          error: `HSP_LIVE_NOT_FINALIZED:${statusStr || 'empty_status'}`,
          ambiguousSettlement: true,
        };
      }
      steps.push({
        step: 'query_payment',
        status: 'ok',
        detail: `Status: ${statusStr} tx=${liveTx ?? 'confirmed'}`,
        at: nowIso(),
      });

      return {
        ok: true,
        mode: 'LIVE',
        steps,
        settledAmountKrw: liveAmountKrw,
        settledAmountUsdcMicros: liveAmountMicros,
        eip712Digest: signed.digest,
        signature: signed.signature,
        settlementTxHash: liveTx,
      };
    }

    // SANDBOX mode: deterministic reference hashes explicitly labeled SANDBOX
    const settlementTxHash = deterministicBytes32(`sandbox-settlement:${params.quote.orderId}:${signed.digest}`);
    const hskAnchorTxHash = deterministicBytes32(`sandbox-hsk-consume:${params.mandateId}:${params.quote.orderId}`);

    steps.push({
      step: 'finalize_payment',
      status: 'ok',
      detail: 'Payment Mandate bound to HSP gateway (SANDBOX)',
      at: nowIso(),
    });
    steps.push({
      step: 'submit_payment',
      status: 'ok',
      detail: `Submitted SANDBOX settlement ref=${settlementTxHash.slice(0, 14)}…`,
      at: nowIso(),
    });
    steps.push({
      step: 'query_payment',
      status: 'ok',
      detail: 'Status: payment-finalized (SANDBOX)',
      at: nowIso(),
    });

    return {
      ok: true,
      mode: 'SANDBOX',
      steps,
      settledAmountKrw: liveAmountKrw,
      settledAmountUsdcMicros: liveAmountMicros,
      eip712Digest: signed.digest,
      signature: signed.signature,
      settlementTxHash,
      hskAnchorTxHash,
    };
  }

  private async callLiveHspMcp(
    toolName: string,
    args: Record<string, unknown>,
  ): Promise<{ ok: boolean; status: number; data?: unknown; error?: string }> {
    const bodyStr = JSON.stringify({
      jsonrpc: '2.0',
      id: Date.now(),
      method: 'tools/call',
      params: { name: toolName, arguments: args },
    });

    const ts = String(Date.now());
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    };
    if (this.cfg.appKey) {
      headers['X-Access-Key'] = this.cfg.appKey;
      headers['X-Timestamp'] = ts;
      if (this.cfg.appSecret) {
        headers['X-Signature'] = await hmacSha256Hex(this.cfg.appSecret, `${ts}\n${bodyStr}`);
      }
    }

    let res: Response;
    try {
      res = await fetch(this.cfg.mcpUrl, {
        method: 'POST',
        headers,
        body: bodyStr,
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err) {
      return {
        ok: false,
        status: 0,
        error: err instanceof Error ? err.message : 'NETWORK_ERROR',
      };
    }

    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: res.status === 403 ? 'Cloudflare IP allowlist required on HSP QA' : await res.text(),
      };
    }

    const contentType = res.headers.get('content-type') ?? '';
    let rpcPayload: any;
    try {
      if (contentType.includes('text/event-stream')) {
        const text = await res.text();
        const dataLines = text
          .split('\n')
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.slice(5).trim())
          .filter(Boolean);
        const last = dataLines[dataLines.length - 1];
        rpcPayload = last ? JSON.parse(last) : {};
      } else {
        rpcPayload = await res.json();
      }
    } catch (err) {
      return {
        ok: false,
        status: 502,
        error: `INVALID_HSP_RESPONSE_JSON: ${err instanceof Error ? err.message : String(err)}`,
      };
    }

    if (rpcPayload?.error) {
      return {
        ok: false,
        status: 502,
        error: String(rpcPayload.error.message ?? JSON.stringify(rpcPayload.error)),
      };
    }
    if (rpcPayload?.result?.isError) {
      return {
        ok: false,
        status: 422,
        error: String(rpcPayload.result?.content?.[0]?.text ?? 'HSP tool returned isError'),
      };
    }

    return {
      ok: true,
      status: res.status,
      data: rpcPayload?.result?.structuredContent ?? rpcPayload?.result,
    };
  }
}
