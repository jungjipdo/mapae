import {
  hashTypedData,
  verifyTypedData,
  type Address,
  type Hex,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import {
  KRW_PER_USDC,
  krwToUsdcMicros,
  type HspQuote,
  type HspStepName,
  type SettlementMode,
} from '@mapae/shared';
import { deterministicBytes32, randomHex, signPaymentMandate } from './crypto.js';

export const DEFAULT_HSP_MCP_URL = 'https://mcp-qa.hashkeymerchant.com/';
export const DEFAULT_HSP_FLOW_FALLBACK_BASE_URL =
  'https://merchant-qa.hashkeymerchant.com/api/v1/payment/flow';

export interface HspAdapterConfig {
  mode: SettlementMode;
  mcpUrl: string;
  appKey?: string;
  appSecret?: string;
  signerPrivateKey: Hex;
  chainId: number;
  /** Optional REST flow status fallback prefix when MCP query_payment hits 30001/10003 */
  flowFallbackBaseUrl?: string;
  /** Max query_payment polling attempts in LIVE mode (default 3) */
  maxQueryPolls?: number;
  /** Delay between query_payment polls in ms in LIVE mode (default 1500) */
  queryPollIntervalMs?: number;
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
  /** Real on-chain settlement tx hash (LIVE only — never synthesized) */
  settlementTxHash?: Hex;
  /** Real HSK anchor tx hash (LIVE only — never synthesized) */
  hskAnchorTxHash?: Hex;
  /** SANDBOX-only deterministic simulation reference (NOT a transaction hash) */
  sandboxSettlementRef?: string;
  /** SANDBOX-only deterministic simulation reference (NOT a transaction hash) */
  sandboxAnchorRef?: string;
  /** Address that produced the EIP-712 signature */
  signerAddress?: Address;
  attributionVerified?: boolean;
  error?: string;
  /** True when submit_payment was already dispatched remotely and finalization outcome is uncertain */
  ambiguousSettlement?: boolean;
}

export interface PayableEip3009Token {
  network: string;
  chain_id: number;
  address: Address;
  symbol: string;
  decimals: number;
  payment_protocol: string;
}

interface McpCallResponse {
  ok: boolean;
  status: number;
  data?: unknown;
  error?: string;
  errorCode?: number | string;
}

const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';
const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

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
  'payment-safe',
  'payment-finalized',
  'finalized',
  'settled',
  'payment-settled',
  'safe',
  'completed',
]);

const TERMINAL_FAILED_STATUS = new Set([
  'payment-failed',
  'failed',
  'cancelled',
  'canceled',
  'expired',
  'rejected',
  'error',
]);

function isFinalizedHspStatus(status: string): boolean {
  return FINALIZED_STATUS_EXACT.has(status.trim().toLowerCase());
}

function isTerminalFailedHspStatus(status: string): boolean {
  return TERMINAL_FAILED_STATUS.has(status.trim().toLowerCase());
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function microsToUsdString(micros: string): string {
  const n = BigInt(micros);
  const whole = n / 1_000_000n;
  const fracRaw = (n % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '');
  const frac = fracRaw.length < 2 ? fracRaw.padEnd(2, '0') : fracRaw;
  return `${whole}.${frac}`;
}

function usdToMicros(usd: unknown): string | null {
  if (typeof usd !== 'string' && typeof usd !== 'number') return null;
  const s = String(usd).trim();
  if (!/^\d+(?:\.\d+)?$/.test(s)) return null;
  const [wholePart, fracPart = ''] = s.split('.');
  const paddedFrac = (fracPart + '000000').slice(0, 6);
  const micros = BigInt(wholePart) * 1_000_000n + BigInt(paddedFrac);
  return micros.toString();
}

function rawTokenToUsdcMicros(raw: bigint, decimals = 6): string {
  if (decimals === 6) return raw.toString();
  if (decimals > 6) {
    return (raw / 10n ** BigInt(decimals - 6)).toString();
  }
  return (raw * 10n ** BigInt(6 - decimals)).toString();
}

function toBigIntValue(val: unknown, label = 'integer'): bigint {
  if (typeof val === 'bigint') return val;
  if (typeof val === 'number') {
    if (!Number.isFinite(val) || !Number.isInteger(val) || val < 0) {
      throw new Error(`INVALID_${label.toUpperCase()}`);
    }
    return BigInt(val);
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (/^\d+$/.test(trimmed) || /^0x[0-9a-fA-F]+$/.test(trimmed)) {
      return BigInt(trimmed);
    }
  }
  throw new Error(`INVALID_${label.toUpperCase()}`);
}

function parseExpiryEpochSec(val: unknown): bigint | null {
  if (val === undefined || val === null || val === '') return null;
  if (typeof val === 'bigint') {
    return val > 1_000_000_000_000n ? val / 1000n : val;
  }
  if (typeof val === 'number' && Number.isFinite(val)) {
    return BigInt(val > 1_000_000_000_000 ? Math.floor(val / 1000) : Math.floor(val));
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (/^\d+$/.test(trimmed) || /^0x[0-9a-fA-F]+$/.test(trimmed)) {
      const n = BigInt(trimmed);
      return n > 1_000_000_000_000n ? n / 1000n : n;
    }
    const parsedMs = Date.parse(trimmed);
    if (Number.isFinite(parsedMs)) {
      return BigInt(Math.floor(parsedMs / 1000));
    }
  }
  return null;
}

type TypedDataField = { name: string; type: string };

function normalizeTypedFieldValue(
  value: unknown,
  fieldType: string,
  types: Record<string, TypedDataField[]>,
): unknown {
  if (fieldType.endsWith(']')) {
    const baseType = fieldType.slice(0, fieldType.lastIndexOf('['));
    if (!Array.isArray(value)) return value;
    return value.map((item) => normalizeTypedFieldValue(item, baseType, types));
  }
  if (/^u?int\d*$/i.test(fieldType)) {
    return toBigIntValue(value, fieldType);
  }
  if (types[fieldType] && value && typeof value === 'object' && !Array.isArray(value)) {
    return normalizeTypedStruct(value as Record<string, unknown>, fieldType, types);
  }
  return value;
}

function normalizeTypedStruct(
  obj: Record<string, unknown>,
  structName: string,
  types: Record<string, TypedDataField[]>,
): Record<string, unknown> {
  const fields = types[structName];
  if (!Array.isArray(fields)) return { ...obj };
  const out: Record<string, unknown> = { ...obj };
  for (const field of fields) {
    if (field.name in out) {
      out[field.name] = normalizeTypedFieldValue(out[field.name], field.type, types);
    }
  }
  return out;
}

export function normalizeEip712TypedData(raw: unknown): {
  domain: Record<string, unknown>;
  types: Record<string, TypedDataField[]>;
  primaryType: string;
  message: Record<string, unknown>;
} {
  if (!raw || typeof raw !== 'object') {
    throw new Error('EIP712_MISSING');
  }
  const obj = raw as Record<string, unknown>;
  if (!obj.domain || typeof obj.domain !== 'object') {
    throw new Error('EIP712_DOMAIN_MISSING');
  }
  if (!obj.types || typeof obj.types !== 'object') {
    throw new Error('EIP712_TYPES_MISSING');
  }
  if (!obj.message || typeof obj.message !== 'object') {
    throw new Error('EIP712_MESSAGE_MISSING');
  }

  const primaryType = String(obj.primaryType ?? obj.primary_type ?? '').trim();
  if (!primaryType) {
    throw new Error('EIP712_PRIMARY_TYPE_MISSING');
  }

  const rawDomain = obj.domain as Record<string, unknown>;
  const domain: Record<string, unknown> = { ...rawDomain };
  if (domain.chainId !== undefined) {
    domain.chainId = Number(toBigIntValue(domain.chainId, 'chainId'));
  }

  const rawTypes = obj.types as Record<string, unknown>;
  const types: Record<string, TypedDataField[]> = {};
  for (const [k, v] of Object.entries(rawTypes)) {
    if (k === 'EIP712Domain') continue;
    if (Array.isArray(v)) {
      types[k] = v as TypedDataField[];
    }
  }

  const message = normalizeTypedStruct(obj.message as Record<string, unknown>, primaryType, types);
  return { domain, types, primaryType, message };
}

function extractPayableEip3009Token(
  data: unknown,
  preferredChainId?: number,
): PayableEip3009Token {
  const candidates: PayableEip3009Token[] = [];
  const networkByChainId = new Map<number, string>();
  if (data && typeof data === 'object' && Array.isArray((data as Record<string, unknown>).networks)) {
    for (const net of (data as Record<string, unknown>).networks as unknown[]) {
      if (net && typeof net === 'object') {
        const rec = net as Record<string, unknown>;
        const cid = Number(rec.chain_id ?? rec.chainId);
        const name = String(rec.name ?? rec.network ?? '').trim();
        if (cid > 0 && name) networkByChainId.set(cid, name);
      }
    }
  }

  const visit = (
    node: unknown,
    parentCtx?: { network?: string; chain_id?: number },
  ): void => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item, parentCtx);
      return;
    }

    const rec = node as Record<string, unknown>;
    const rawChainId = rec.chain_id ?? rec.chainId ?? parentCtx?.chain_id;
    let curChainId: number | undefined;
    if (rawChainId !== undefined && rawChainId !== null && rawChainId !== '') {
      try {
        curChainId = Number(toBigIntValue(rawChainId, 'chain_id'));
      } catch {
        curChainId = parentCtx?.chain_id;
      }
    }
    const curNetwork =
      (typeof rec.network === 'string' && rec.network.trim() ? rec.network.trim() : undefined) ??
      (curChainId ? networkByChainId.get(curChainId) : undefined) ??
      parentCtx?.network;

    const rawProto = rec.payment_protocol ?? rec.protocol;
    const protoList = Array.isArray(rec.payment_protocols)
      ? rec.payment_protocols.map((p) => String(p).toLowerCase())
      : Array.isArray(rec.protocols)
        ? rec.protocols.map((p) => String(p).toLowerCase())
        : [];
    const matchedProto =
      typeof rawProto === 'string' && rawProto.trim().toLowerCase() === 'eip3009'
        ? rawProto.trim()
        : protoList.includes('eip3009')
          ? 'eip3009'
          : null;

    const rawAddr = rec.address ?? rec.contract_address ?? rec.token_address;
    const isEnabled =
      rec.enabled !== false && rec.payable !== false && rec.active !== false;

    if (
      matchedProto &&
      isEnabled &&
      typeof rawAddr === 'string' &&
      ADDRESS_RE.test(rawAddr) &&
      rawAddr.toLowerCase() !== ZERO_ADDRESS &&
      curNetwork &&
      curChainId &&
      curChainId > 0
    ) {
      candidates.push({
        network: curNetwork,
        chain_id: curChainId,
        address: rawAddr as Address,
        symbol: String(rec.symbol ?? rec.coin ?? 'USDC'),
        decimals: Number(rec.decimals ?? 6),
        payment_protocol: matchedProto,
      });
    }

    for (const val of Object.values(rec)) {
      if (val && typeof val === 'object') {
        visit(val, { network: curNetwork, chain_id: curChainId });
      }
    }
  };

  visit(data);

  if (candidates.length === 0) {
    throw new Error('NO_PAYABLE_EIP3009_TOKEN_IN_CHAIN_CONFIG');
  }

  if (preferredChainId) {
    const byChain = candidates.find(
      (c) => c.chain_id === preferredChainId && c.symbol.toUpperCase() === 'USDC',
    ) ?? candidates.find((c) => c.chain_id === preferredChainId);
    if (byChain) return byChain;
  }

  return candidates.find((c) => c.symbol.toUpperCase() === 'USDC') ?? candidates[0];
}

function extractToolPayload(result: unknown): unknown {
  if (!result || typeof result !== 'object') return result;
  const r = result as Record<string, unknown>;
  if (r.structuredContent && typeof r.structuredContent === 'object') {
    return r.structuredContent;
  }
  if (Array.isArray(r.content)) {
    for (const item of r.content) {
      if (item && typeof item === 'object' && (item as Record<string, unknown>).type === 'text') {
        const text = (item as Record<string, unknown>).text;
        if (typeof text === 'string') {
          const trimmed = text.trim();
          if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
            try {
              return JSON.parse(trimmed);
            } catch {
              // continue checking remaining content items
            }
          }
        }
      }
    }
  }
  return r;
}

async function parseSseOrJsonRpc(res: Response, expectedId?: number): Promise<any> {
  const contentType = res.headers.get('content-type') ?? '';
  if (contentType.includes('text/event-stream')) {
    const text = await res.text();
    const payloads: any[] = [];
    const blocks = text.split(/\r?\n\r?\n/);
    for (const block of blocks) {
      const dataLines = block
        .split(/\r?\n/)
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trim())
        .filter((d) => Boolean(d) && d !== '[DONE]');
      if (dataLines.length === 0) continue;
      const joined = dataLines.join('\n');
      try {
        payloads.push(JSON.parse(joined));
      } catch {
        for (const line of dataLines) {
          try {
            payloads.push(JSON.parse(line));
          } catch {
            // skip malformed non-JSON line
          }
        }
      }
    }
    if (payloads.length === 0) {
      const fallbackLines = text
        .split(/\r?\n/)
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trim())
        .filter((d) => Boolean(d) && d !== '[DONE]');
      for (const line of fallbackLines) {
        try {
          payloads.push(JSON.parse(line));
        } catch {
          // skip
        }
      }
    }
    if (expectedId !== undefined) {
      const exact = payloads.find((p) => p && typeof p === 'object' && p.id === expectedId);
      if (exact) return exact;
    }
    const rpcMatch = [...payloads]
      .reverse()
      .find((p) => p && typeof p === 'object' && ('result' in p || 'error' in p));
    return rpcMatch ?? payloads[payloads.length - 1] ?? {};
  }

  const rawText = await res.text();
  if (!rawText.trim()) return {};
  return JSON.parse(rawText);
}

function extractErrorCode(rpcPayload: any, errText: string): number | string | undefined {
  if (rpcPayload?.error?.code !== undefined) {
    return rpcPayload.error.code;
  }
  const structured = rpcPayload?.result?.structuredContent;
  if (structured && typeof structured === 'object' && structured.code !== undefined) {
    return structured.code;
  }
  const match = /\b(30001|10003)\b/.exec(errText);
  if (match) return Number(match[1]);
  return undefined;
}

function isFlowFallbackError(resp: McpCallResponse): boolean {
  if (resp.errorCode === 30001 || resp.errorCode === 10003) return true;
  if (String(resp.errorCode ?? '') === '30001' || String(resp.errorCode ?? '') === '10003') return true;
  return /\b(30001|10003)\b/.test(resp.error ?? '');
}

/**
 * Official 8-tool HSP Agentic Payment MCP pipeline:
 * get_chain_config -> create_order -> get_order -> prepare_payment -> eip712_sign (TransferWithAuthorization)
 * -> finalize_payment -> submit_payment -> query_payment (with 30001/10003 REST flow fallback).
 *
 * Hardened against GPT Astra & Claude Opus adversarial audit:
 * - Proper Streamable HTTP MCP session handshake (initialize -> mcp-session-id -> notifications/initialized -> tools/call).
 * - Fail-closed pre-sign verification on EIP-712 TransferWithAuthorization (to, from, value, verifyingContract, chainId, validBefore).
 * - Re-validates authoritative LIVE amount, payee, quote expiry, and ancestor cap BEFORE signing.
 * - Never treats empty query_payment status as finalized; accepts both "payment-safe" and "payment-finalized".
 * - Flags ambiguous post-submit failures without retrying submit_payment.
 */
export class HspAdapter {
  private readonly cfg: HspAdapterConfig;
  private mcpSessionId: string | null = null;
  private mcpSessionReady = false;
  private mcpInitPromise: Promise<{ ok: boolean; status: number; error?: string }> | null = null;
  private rpcSeq = 1;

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
    amountUsd?: string;
  }): Promise<HspQuote> {
    if (!Number.isSafeInteger(params.amountKrw) || params.amountKrw <= 0) {
      throw new Error('INVALID_AMOUNT_KRW');
    }

    const now = Date.now();
    let orderId = `hsp_ord_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    let amountUsdcMicros = params.amountUsd
      ? usdToMicros(params.amountUsd) ?? krwToUsdcMicros(params.amountKrw)
      : krwToUsdcMicros(params.amountKrw);
    let expiresAt = new Date(now + 15 * 60 * 1000).toISOString();

    let hspFlowId: string | undefined;
    let hspPaymentRequestId: string | undefined;
    let hspNetwork: string | undefined;
    let hspChainId: number | undefined;
    let hspTokenAddress: string | undefined;
    let hspTokenDecimals: number | undefined;
    let hspCoin: string | undefined;

    if (this.cfg.mode === 'LIVE') {
      const chainResp = await this.callLiveHspMcp('get_chain_config', {});
      if (!chainResp.ok) {
        throw new Error(`HSP_LIVE_CHAIN_CONFIG_FAILED(${chainResp.status}): ${chainResp.error}`);
      }
      const chainToken = extractPayableEip3009Token(chainResp.data, this.cfg.chainId);

      const cartId = `cart_${now.toString(36)}_${randomHex(4)}`;
      const detailsId = `PAY-${now.toString(36).toUpperCase()}-${randomHex(3).toUpperCase()}`;
      const cartExpiryIso = new Date(now + 2 * 60 * 60 * 1000).toISOString();
      const amountUsdStr = params.amountUsd ?? microsToUsdString(amountUsdcMicros);

      const cartMandate = {
        contents: {
          id: cartId,
          user_cart_confirmation_required: true,
          cart_expiry: cartExpiryIso,
          merchant_name: params.merchantName,
          payment_request: {
            method_data: [
              {
                supported_methods: 'https://www.x402.org/',
                data: {
                  x402Version: 2,
                  network: chainToken.network,
                  chain_id: chainToken.chain_id,
                  contract_address: chainToken.address,
                  coin: chainToken.symbol,
                  pay_to: params.payTo,
                },
              },
            ],
            details: {
              id: detailsId,
              display_items: [
                {
                  label: params.itemSummary,
                  amount: {
                    currency: 'USD',
                    value: amountUsdStr,
                  },
                },
              ],
              total: {
                label: 'Total',
                amount: {
                  currency: 'USD',
                  value: amountUsdStr,
                },
              },
            },
          },
        },
      };

      const liveResp = await this.callLiveHspMcp('create_order', {
        merchant_name: params.merchantName,
        pay_to: params.payTo,
        cart_mandate: cartMandate,
      });
      if (!liveResp.ok) {
        throw new Error(`HSP_LIVE_CREATE_ORDER_FAILED(${liveResp.status}): ${liveResp.error}`);
      }

      const payload = (liveResp.data ?? {}) as Record<string, unknown>;
      const flowId =
        typeof payload.flow_id === 'string' && payload.flow_id.trim()
          ? payload.flow_id.trim()
          : typeof payload.order_id === 'string' && payload.order_id.trim()
            ? payload.order_id.trim()
            : '';
      if (!flowId) {
        throw new Error('HSP_LIVE_CREATE_ORDER_MISSING_FLOW_ID');
      }

      orderId = flowId;
      hspFlowId = flowId;
      if (typeof payload.payment_request_id === 'string' && payload.payment_request_id.trim()) {
        hspPaymentRequestId = payload.payment_request_id.trim();
      }
      hspNetwork = chainToken.network;
      hspChainId = chainToken.chain_id;
      hspTokenAddress = chainToken.address;
      hspTokenDecimals = chainToken.decimals;
      hspCoin = chainToken.symbol;

      if (typeof payload.token_total_raw === 'string' && /^\d+$/.test(payload.token_total_raw)) {
        amountUsdcMicros = rawTokenToUsdcMicros(BigInt(payload.token_total_raw), chainToken.decimals);
      }
      const returnedExpiry = parseExpiryEpochSec(payload.expires_at ?? payload.quote_expires_at);
      if (returnedExpiry && returnedExpiry > BigInt(Math.floor(now / 1000))) {
        expiresAt = new Date(Number(returnedExpiry) * 1000).toISOString();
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
      expiresAt,
      mode: this.cfg.mode,
      ...(hspFlowId ? { hspFlowId } : {}),
      ...(hspPaymentRequestId ? { hspPaymentRequestId } : {}),
      ...(hspNetwork ? { hspNetwork } : {}),
      ...(hspChainId !== undefined ? { hspChainId } : {}),
      ...(hspTokenAddress ? { hspTokenAddress } : {}),
      ...(hspTokenDecimals !== undefined ? { hspTokenDecimals } : {}),
      ...(hspCoin ? { hspCoin } : {}),
    };
  }

  async executeSettlement(params: {
    mandateId: Hex;
    quote: HspQuote;
    driftThresholdBps: number;
    ownerDriftApproved: boolean;
    /**
     * Per-mandate isolated disposable pass key (SANDBOX EIP-712 signing). In-process only — never logged,
     * persisted, or returned. Falls back to the configured signer when omitted.
     */
    passSignerKey?: Hex;
    /** Pre-sign authoritative check (verifies cap, active/unrevoked state, and drift terms against live amount/payee) */
    beforeSignCheck?: (terms: {
      liveAmountMicros: string;
      liveAmountKrw: number;
      livePayTo: Address;
    }) => string | null;
  }): Promise<HspExecutionResult> {
    const steps: HspExecutionResult['steps'] = [];
    const nowIso = () => new Date().toISOString();
    const flowId = params.quote.hspFlowId ?? params.quote.orderId;
    let paymentRequestId = params.quote.hspPaymentRequestId;
    const tokenDecimals = params.quote.hspTokenDecimals ?? 6;

    // 1. create_order (issued during quote)
    steps.push({
      step: 'create_order',
      status: 'ok',
      detail: `Order ${flowId} (${params.quote.amountUsdcMicros} micro-USDC${params.quote.hspNetwork ? ` · ${params.quote.hspNetwork}` : ''})`,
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
        flow_id: flowId,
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
      if (!paymentRequestId && typeof orderObj.payment_request_id === 'string' && orderObj.payment_request_id.trim()) {
        paymentRequestId = orderObj.payment_request_id.trim();
      }
      if (orderObj.token_total_raw !== undefined && orderObj.token_total_raw !== null) {
        try {
          const rawBig = toBigIntValue(orderObj.token_total_raw, 'token_total_raw');
          const scaled = rawTokenToUsdcMicros(rawBig, tokenDecimals);
          if (scaled !== liveAmountMicros) {
            liveAmountMicros = scaled;
            liveAmountKrw = Math.max(1, Math.round((Number(scaled) / 1_000_000) * KRW_PER_USDC));
          }
        } catch {
          // ignore non-numeric token_total_raw on get_order if prepare_payment supplies it
        }
      } else {
        const totalAmt = (orderObj as any)?.cart_mandate?.contents?.payment_request?.details?.total?.amount?.value;
        const parsedMicros = usdToMicros(totalAmt);
        if (parsedMicros && parsedMicros !== liveAmountMicros) {
          liveAmountMicros = parsedMicros;
          liveAmountKrw = Math.max(1, Math.round((Number(parsedMicros) / 1_000_000) * KRW_PER_USDC));
        }
      }

      const candidatePayTo = orderObj.pay_to ?? orderObj.payTo ?? orderObj.to_pay_address;
      if (typeof candidatePayTo === 'string' && candidatePayTo.trim()) {
        if (!ADDRESS_RE.test(candidatePayTo.trim())) {
          steps.push({
            step: 'get_order',
            status: 'blocked',
            detail: `Invalid pay_to from get_order: ${candidatePayTo}`,
            at: nowIso(),
          });
          return { ok: false, mode: 'LIVE', steps, error: 'PAYEE_MISMATCH' };
        }
        livePayTo = candidatePayTo.trim() as Address;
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

    const computeDriftBps = (quotedMicrosStr: string, liveMicrosStr: string): number => {
      const q = Number(quotedMicrosStr);
      const l = Number(liveMicrosStr);
      return q > 0 ? Math.round((Math.abs(l - q) / q) * 10_000) : 0;
    };

    let driftBps = computeDriftBps(params.quote.amountUsdcMicros, liveAmountMicros);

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

    // 3. prepare_payment + 4. eip712_sign
    if (this.cfg.mode === 'LIVE') {
      const account = privateKeyToAccount(this.cfg.signerPrivateKey);
      const payer = account.address;

      const prepResp = await this.callLiveHspMcp('prepare_payment', {
        flow_id: flowId,
        payer,
        protocol: 'eip3009',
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

      const prepData = (prepResp.data ?? {}) as Record<string, unknown>;
      const cartHash = typeof prepData.cart_hash === 'string' ? prepData.cart_hash.trim() : '';
      const rawTokenTotal = prepData.token_total_raw;
      const paymentPayload = prepData.payment_payload;
      const paymentMandateContents = prepData.payment_mandate_contents;
      const rawEip712 = prepData.eip712;

      if (
        !rawEip712 ||
        !cartHash ||
        rawTokenTotal === undefined ||
        rawTokenTotal === null ||
        paymentPayload === undefined ||
        paymentMandateContents === undefined
      ) {
        steps.push({
          step: 'prepare_payment',
          status: 'blocked',
          detail: 'HSP LIVE prepare_payment missing required fields (eip712/cart_hash/token_total_raw/payload)',
          at: nowIso(),
        });
        return { ok: false, mode: 'LIVE', steps, error: 'HSP_LIVE_PREPARE_INCOMPLETE' };
      }

      if (typeof prepData.pay_to === 'string' && prepData.pay_to.trim()) {
        if (prepData.pay_to.trim().toLowerCase() !== livePayTo.toLowerCase()) {
          steps.push({
            step: 'prepare_payment',
            status: 'blocked',
            detail: `prepare_payment pay_to mismatch: expected=${livePayTo} got=${prepData.pay_to}`,
            at: nowIso(),
          });
          return { ok: false, mode: 'LIVE', steps, error: 'PAYEE_MISMATCH' };
        }
      }

      let tokenTotalBig: bigint;
      try {
        tokenTotalBig = toBigIntValue(rawTokenTotal, 'token_total_raw');
      } catch {
        steps.push({
          step: 'prepare_payment',
          status: 'blocked',
          detail: `Invalid token_total_raw from prepare_payment: ${String(rawTokenTotal)}`,
          at: nowIso(),
        });
        return { ok: false, mode: 'LIVE', steps, error: 'HSP_LIVE_INVALID_TOKEN_TOTAL' };
      }
      if (tokenTotalBig <= 0n) {
        steps.push({
          step: 'prepare_payment',
          status: 'blocked',
          detail: 'Non-positive token_total_raw from prepare_payment',
          at: nowIso(),
        });
        return { ok: false, mode: 'LIVE', steps, error: 'HSP_LIVE_INVALID_TOKEN_TOTAL' };
      }

      const prepMicros = rawTokenToUsdcMicros(tokenTotalBig, tokenDecimals);
      if (prepMicros !== liveAmountMicros) {
        liveAmountMicros = prepMicros;
        liveAmountKrw =
          prepMicros === params.quote.amountUsdcMicros
            ? params.quote.amountKrw
            : Math.max(1, Math.round((Number(prepMicros) / 1_000_000) * KRW_PER_USDC));
      }

      driftBps = computeDriftBps(params.quote.amountUsdcMicros, liveAmountMicros);
      if (driftBps > params.driftThresholdBps && !params.ownerDriftApproved) {
        steps.push({
          step: 'prepare_payment',
          status: 'blocked',
          detail: `Price drift +${(driftBps / 100).toFixed(1)}% after prepare_payment exceeds ${params.driftThresholdBps / 100}% threshold`,
          at: nowIso(),
        });
        return {
          ok: false,
          mode: 'LIVE',
          steps,
          settledAmountKrw: liveAmountKrw,
          settledAmountUsdcMicros: liveAmountMicros,
          error: `PRICE_DRIFT_HELD:${driftBps}`,
        };
      }

      const nowSec = BigInt(Math.floor(Date.now() / 1000));
      const quoteExpiresSec = parseExpiryEpochSec(prepData.quote_expires_at ?? params.quote.expiresAt);
      if (quoteExpiresSec !== null && quoteExpiresSec <= nowSec) {
        steps.push({
          step: 'prepare_payment',
          status: 'blocked',
          detail: `Quote expired before signing (quote_expires_at=${String(prepData.quote_expires_at ?? params.quote.expiresAt)})`,
          at: nowIso(),
        });
        return { ok: false, mode: 'LIVE', steps, error: 'QUOTE_EXPIRED' };
      }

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
            mode: 'LIVE',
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
        detail: `Prepared eip3009 authorization (token_total_raw=${tokenTotalBig.toString()})`,
        at: nowIso(),
      });

      // Fail-closed pre-sign verification & normalization of TransferWithAuthorization
      let normalizedTypedData: ReturnType<typeof normalizeEip712TypedData>;
      try {
        normalizedTypedData = normalizeEip712TypedData(rawEip712);
        if (normalizedTypedData.primaryType !== 'TransferWithAuthorization') {
          throw new Error(`UNEXPECTED_PRIMARY_TYPE:${normalizedTypedData.primaryType}`);
        }
        const msg = normalizedTypedData.message;
        const dom = normalizedTypedData.domain;

        const msgTo = String(msg.to ?? '').trim();
        if (!ADDRESS_RE.test(msgTo) || msgTo.toLowerCase() !== livePayTo.toLowerCase()) {
          throw new Error(`PAYEE_MISMATCH:${msgTo}`);
        }
        const msgFrom = String(msg.from ?? '').trim();
        if (!ADDRESS_RE.test(msgFrom) || msgFrom.toLowerCase() !== payer.toLowerCase()) {
          throw new Error(`PAYER_MISMATCH:${msgFrom}`);
        }
        const msgVal = toBigIntValue(msg.value, 'value');
        if (msgVal !== tokenTotalBig || msgVal <= 0n) {
          throw new Error(`VALUE_MISMATCH:${msgVal.toString()}!=${tokenTotalBig.toString()}`);
        }
        const verifyingContract = String(dom.verifyingContract ?? '').trim();
        if (!ADDRESS_RE.test(verifyingContract) || verifyingContract.toLowerCase() === ZERO_ADDRESS) {
          throw new Error('INVALID_VERIFYING_CONTRACT');
        }
        if (
          params.quote.hspTokenAddress &&
          verifyingContract.toLowerCase() !== params.quote.hspTokenAddress.toLowerCase()
        ) {
          throw new Error(`VERIFYING_CONTRACT_MISMATCH:${verifyingContract}`);
        }
        const domChainId = Number(dom.chainId);
        if (!Number.isSafeInteger(domChainId) || domChainId <= 0) {
          throw new Error(`INVALID_DOMAIN_CHAIN_ID:${String(dom.chainId)}`);
        }
        if (params.quote.hspChainId !== undefined && domChainId !== params.quote.hspChainId) {
          throw new Error(`CHAIN_ID_MISMATCH:${domChainId}!=${params.quote.hspChainId}`);
        }
        const validBefore = toBigIntValue(msg.validBefore, 'validBefore');
        if (validBefore <= BigInt(Math.floor(Date.now() / 1000))) {
          throw new Error('AUTHORIZATION_EXPIRED');
        }
        if (msg.validAfter !== undefined) {
          const validAfter = toBigIntValue(msg.validAfter, 'validAfter');
          if (validAfter > validBefore) {
            throw new Error('INVALID_VALIDITY_WINDOW');
          }
        }
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        steps.push({
          step: 'eip712_sign',
          status: 'blocked',
          detail: `Fail-closed EIP-712 pre-sign check failed: ${reason}`,
          at: nowIso(),
        });
        return { ok: false, mode: 'LIVE', steps, error: `EIP712_PRE_SIGN_REJECTED:${reason}` };
      }

      const typedPayload = {
        domain: normalizedTypedData.domain as any,
        types: normalizedTypedData.types as any,
        primaryType: normalizedTypedData.primaryType as 'TransferWithAuthorization',
        message: normalizedTypedData.message as any,
      };
      const digest = hashTypedData(typedPayload);
      const signature = await account.signTypedData(typedPayload);
      const verified = await verifyTypedData({
        address: account.address,
        ...typedPayload,
        signature,
      });
      if (!verified) {
        steps.push({
          step: 'eip712_sign',
          status: 'blocked',
          detail: 'EIP-712 self-verification failed',
          at: nowIso(),
        });
        return { ok: false, mode: 'LIVE', steps, error: 'SIGN_VERIFY_FAILED' };
      }

      steps.push({
        step: 'eip712_sign',
        status: 'ok',
        detail: `Signed TransferWithAuthorization by ${account.address.slice(0, 10)}… digest=${digest.slice(0, 12)}…`,
        at: nowIso(),
      });

      // 5. finalize_payment
      const finResp = await this.callLiveHspMcp('finalize_payment', {
        signature,
        payment_payload: paymentPayload,
        payment_mandate_contents: paymentMandateContents,
        cart_hash: cartHash,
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
      const finData = (finResp.data ?? {}) as Record<string, unknown>;
      const paymentMandateJson = finData.payment_mandate_json;
      if (paymentMandateJson === undefined || paymentMandateJson === null) {
        steps.push({
          step: 'finalize_payment',
          status: 'blocked',
          detail: 'HSP LIVE finalize_payment missing payment_mandate_json',
          at: nowIso(),
        });
        return { ok: false, mode: 'LIVE', steps, error: 'HSP_LIVE_FINALIZE_MISSING_MANDATE_JSON' };
      }
      steps.push({
        step: 'finalize_payment',
        status: 'ok',
        detail: 'HSP finalize_payment bound payment_mandate_json',
        at: nowIso(),
      });

      // 6. submit_payment (NEVER resubmit on uncertain network/5xx error!)
      const subResp = await this.callLiveHspMcp('submit_payment', {
        payment_mandate_json: paymentMandateJson,
      });
      if (!subResp.ok) {
        steps.push({
          step: 'submit_payment',
          status: 'blocked',
          detail: `HSP LIVE submit_payment failed (${subResp.status}): ${subResp.error}`,
          at: nowIso(),
        });
        const ambiguous = subResp.status >= 500 || subResp.status === 0;
        return {
          ok: false,
          mode: 'LIVE',
          steps,
          error: `HSP_LIVE_SUBMIT_${subResp.status}`,
          ambiguousSettlement: ambiguous,
        };
      }
      steps.push({
        step: 'submit_payment',
        status: 'ok',
        detail: 'HSP submit_payment dispatched',
        at: nowIso(),
      });

      // 7. query_payment (with 30001/10003 REST flow fallback + nested payment extraction)
      const maxPolls = Math.max(1, this.cfg.maxQueryPolls ?? 3);
      const pollIntervalMs = Math.max(0, this.cfg.queryPollIntervalMs ?? 1500);
      let finalStatus = '';
      let finalTxRaw: unknown;
      let finalAttribution: boolean | undefined;
      let lastQueryError = '';

      for (let attempt = 0; attempt < maxPolls; attempt++) {
        if (attempt > 0) {
          await sleep(pollIntervalMs);
        }

        const queryArgs: Record<string, unknown> = {
          flow_id: flowId,
          expected_merchant_name: params.quote.merchantName,
        };
        if (paymentRequestId) {
          queryArgs.payment_request_id = paymentRequestId;
        }

        const queryResp = await this.callLiveHspMcp('query_payment', queryArgs);
        let qPayload: Record<string, unknown> | null = null;

        if (!queryResp.ok) {
          if (isFlowFallbackError(queryResp)) {
            const fallback = await this.fetchPaymentFlowFallback(flowId);
            if (fallback.ok && fallback.data) {
              qPayload = fallback.data;
            } else {
              lastQueryError = fallback.error ?? queryResp.error ?? `HSP_LIVE_QUERY_${queryResp.status}`;
            }
          } else {
            lastQueryError = `HSP_LIVE_QUERY_${queryResp.status}: ${queryResp.error ?? ''}`;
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
        } else {
          const candidate = (queryResp.data ?? {}) as Record<string, unknown>;
          const codeStr = String(candidate.code ?? '');
          if (codeStr === '30001' || codeStr === '10003') {
            const fallback = await this.fetchPaymentFlowFallback(flowId);
            qPayload = fallback.ok && fallback.data ? fallback.data : candidate;
          } else {
            qPayload = candidate;
          }
        }

        if (qPayload) {
          const paymentObj =
            qPayload.payment && typeof qPayload.payment === 'object'
              ? (qPayload.payment as Record<string, unknown>)
              : undefined;
          finalStatus = String(
            qPayload.status ?? paymentObj?.status ?? qPayload.payment_status ?? '',
          ).trim();
          finalTxRaw =
            paymentObj?.tx_signature ??
            paymentObj?.tx_hash ??
            qPayload.tx_signature ??
            qPayload.tx_hash;
          const rawAttr = qPayload.attribution_verified ?? paymentObj?.attribution_verified;
          if (typeof rawAttr === 'boolean') {
            finalAttribution = rawAttr;
          }

          if (isFinalizedHspStatus(finalStatus)) {
            break;
          }
          if (isTerminalFailedHspStatus(finalStatus)) {
            lastQueryError = `TERMINAL_STATUS:${finalStatus}`;
            break;
          }
        }
      }

      if (!isFinalizedHspStatus(finalStatus)) {
        const reason = finalStatus || lastQueryError || 'empty_status';
        steps.push({
          step: 'query_payment',
          status: 'blocked',
          detail: `HSP payment not finalized: ${reason}`,
          at: nowIso(),
        });
        return {
          ok: false,
          mode: 'LIVE',
          steps,
          error: `HSP_LIVE_NOT_FINALIZED:${reason}`,
          ambiguousSettlement: true,
        };
      }

      const liveTx =
        typeof finalTxRaw === 'string' && /^0x[0-9a-fA-F]+$/.test(finalTxRaw.trim())
          ? (finalTxRaw.trim() as Hex)
          : undefined;
      const txLabel = typeof finalTxRaw === 'string' && finalTxRaw.trim() ? finalTxRaw.trim() : 'confirmed';

      steps.push({
        step: 'query_payment',
        status: 'ok',
        detail: `Status: ${finalStatus} tx=${txLabel} attribution_verified=${finalAttribution ?? 'n/a'}`,
        at: nowIso(),
      });

      return {
        ok: true,
        mode: 'LIVE',
        steps,
        settledAmountKrw: liveAmountKrw,
        settledAmountUsdcMicros: liveAmountMicros,
        eip712Digest: digest,
        signature,
        settlementTxHash: liveTx,
        attributionVerified: finalAttribution,
      };
    }

    // SANDBOX mode: real local EIP-712 PaymentMandate signature by the isolated pass signer + simulation refs
    // (simulation refs are NEVER exposed as transaction hashes)
    const validBefore = BigInt(Math.floor(Date.parse(params.quote.expiresAt) / 1000));
    if (validBefore <= BigInt(Math.floor(Date.now() / 1000))) {
      steps.push({
        step: 'prepare_payment',
        status: 'blocked',
        detail: 'Quote validBefore elapsed before signing',
        at: nowIso(),
      });
      return { ok: false, mode: 'SANDBOX', steps, error: 'QUOTE_EXPIRED' };
    }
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
          mode: 'SANDBOX',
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

    const signed = await signPaymentMandate(
      params.passSignerKey ?? this.cfg.signerPrivateKey,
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
      return { ok: false, mode: 'SANDBOX', steps, error: 'SIGN_VERIFY_FAILED' };
    }

    steps.push({
      step: 'eip712_sign',
      status: 'ok',
      detail: `Signed by isolated pass signer ${signed.signerAddress.slice(0, 10)}… (sandbox EIP-712) digest=${signed.digest.slice(0, 12)}…`,
      at: nowIso(),
    });

    // Deterministic simulation references (prefixed so they can never be mistaken for tx hashes)
    const sandboxSettlementRef = `sim_settle_${deterministicBytes32(`sandbox-settlement:${params.quote.orderId}:${signed.digest}`).slice(2, 26)}`;
    const sandboxAnchorRef = `sim_anchor_${deterministicBytes32(`sandbox-hsk-consume:${params.mandateId}:${params.quote.orderId}`).slice(2, 26)}`;

    steps.push({
      step: 'finalize_payment',
      status: 'ok',
      detail: 'Payment Mandate bound locally (sandbox simulation · no HSP gateway call)',
      at: nowIso(),
    });
    steps.push({
      step: 'submit_payment',
      status: 'ok',
      detail: `Sandbox simulation ref=${sandboxSettlementRef} (off-chain · no transaction broadcast)`,
      at: nowIso(),
    });
    steps.push({
      step: 'query_payment',
      status: 'ok',
      detail: 'Status: simulated-finalized (sandbox · not anchored on-chain)',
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
      signerAddress: signed.signerAddress,
      sandboxSettlementRef,
      sandboxAnchorRef,
    };
  }

  private async buildMcpHeaders(bodyStr: string, includeSession = true): Promise<Record<string, string>> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    };
    if (includeSession && this.mcpSessionId) {
      headers['mcp-session-id'] = this.mcpSessionId;
    }
    if (this.cfg.appKey && this.cfg.appKey.trim().length > 0) {
      const ts = String(Date.now());
      headers['X-Access-Key'] = this.cfg.appKey;
      headers['X-Timestamp'] = ts;
      if (this.cfg.appSecret) {
        headers['X-Signature'] = await hmacSha256Hex(this.cfg.appSecret, `${ts}\n${bodyStr}`);
      }
    }
    return headers;
  }

  private async ensureMcpSession(): Promise<{ ok: boolean; status: number; error?: string }> {
    if (this.mcpSessionReady) {
      return { ok: true, status: 200 };
    }
    if (this.mcpInitPromise) {
      return this.mcpInitPromise;
    }

    this.mcpInitPromise = (async () => {
      const initId = this.rpcSeq++;
      const initBody = JSON.stringify({
        jsonrpc: '2.0',
        id: initId,
        method: 'initialize',
        params: {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: { name: 'mapae-hsp-adapter', version: '0.2.0' },
        },
      });
      const initHeaders = await this.buildMcpHeaders(initBody, false);

      let initRes: Response;
      try {
        initRes = await fetch(this.cfg.mcpUrl || DEFAULT_HSP_MCP_URL, {
          method: 'POST',
          headers: initHeaders,
          body: initBody,
          signal: AbortSignal.timeout(15_000),
        });
      } catch (err) {
        return {
          ok: false,
          status: 0,
          error: err instanceof Error ? err.message : 'NETWORK_ERROR',
        };
      }

      if (!initRes.ok) {
        return {
          ok: false,
          status: initRes.status,
          error:
            initRes.status === 403
              ? 'Cloudflare IP allowlist required on HSP QA'
              : await initRes.text(),
        };
      }

      const sessionHeader = initRes.headers.get('mcp-session-id');
      this.mcpSessionId = sessionHeader ? sessionHeader.trim() : null;

      try {
        const initRpc = await parseSseOrJsonRpc(initRes, initId);
        if (initRpc?.error) {
          return {
            ok: false,
            status: 502,
            error: String(initRpc.error.message ?? JSON.stringify(initRpc.error)),
          };
        }
      } catch (err) {
        return {
          ok: false,
          status: 502,
          error: `INVALID_HSP_INIT_JSON: ${err instanceof Error ? err.message : String(err)}`,
        };
      }

      // Send notifications/initialized per Streamable HTTP MCP handshake
      const notifBody = JSON.stringify({
        jsonrpc: '2.0',
        method: 'notifications/initialized',
      });
      const notifHeaders = await this.buildMcpHeaders(notifBody, true);
      let notifRes: Response;
      try {
        notifRes = await fetch(this.cfg.mcpUrl || DEFAULT_HSP_MCP_URL, {
          method: 'POST',
          headers: notifHeaders,
          body: notifBody,
          signal: AbortSignal.timeout(15_000),
        });
      } catch (err) {
        return {
          ok: false,
          status: 0,
          error: err instanceof Error ? err.message : 'NETWORK_ERROR',
        };
      }

      if (!notifRes.ok) {
        return {
          ok: false,
          status: notifRes.status,
          error:
            notifRes.status === 403
              ? 'Cloudflare IP allowlist required on HSP QA'
              : await notifRes.text(),
        };
      }

      this.mcpSessionReady = true;
      return { ok: true, status: 200 };
    })();

    try {
      return await this.mcpInitPromise;
    } finally {
      this.mcpInitPromise = null;
    }
  }

  private async fetchPaymentFlowFallback(
    flowId: string,
  ): Promise<{ ok: boolean; data?: Record<string, unknown>; error?: string }> {
    const base = (this.cfg.flowFallbackBaseUrl ?? DEFAULT_HSP_FLOW_FALLBACK_BASE_URL).replace(/\/+$/, '');
    const url = `${base}/${encodeURIComponent(flowId)}`;
    try {
      const res = await fetch(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) {
        return { ok: false, error: `FLOW_FALLBACK_HTTP_${res.status}` };
      }
      const json = (await res.json()) as Record<string, unknown>;
      const inner =
        json.data && typeof json.data === 'object' ? (json.data as Record<string, unknown>) : json;
      return { ok: true, data: inner };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'FLOW_FALLBACK_NETWORK_ERROR',
      };
    }
  }

  private async callLiveHspMcp(
    toolName: string,
    args: Record<string, unknown>,
    allowReinit = true,
  ): Promise<McpCallResponse> {
    const sessionInit = await this.ensureMcpSession();
    if (!sessionInit.ok) {
      return { ok: false, status: sessionInit.status, error: sessionInit.error };
    }

    const reqId = this.rpcSeq++;
    const bodyStr = JSON.stringify({
      jsonrpc: '2.0',
      id: reqId,
      method: 'tools/call',
      params: { name: toolName, arguments: args },
    });
    const headers = await this.buildMcpHeaders(bodyStr, true);

    let res: Response;
    try {
      res = await fetch(this.cfg.mcpUrl || DEFAULT_HSP_MCP_URL, {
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

    if (res.status === 404 && allowReinit && toolName !== 'submit_payment') {
      this.mcpSessionReady = false;
      this.mcpSessionId = null;
      return this.callLiveHspMcp(toolName, args, false);
    }

    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: res.status === 403 ? 'Cloudflare IP allowlist required on HSP QA' : await res.text(),
      };
    }

    let rpcPayload: any;
    try {
      rpcPayload = await parseSseOrJsonRpc(res, reqId);
    } catch (err) {
      return {
        ok: false,
        status: 502,
        error: `INVALID_HSP_RESPONSE_JSON: ${err instanceof Error ? err.message : String(err)}`,
      };
    }

    if (rpcPayload?.error) {
      const msg = String(rpcPayload.error.message ?? JSON.stringify(rpcPayload.error));
      return {
        ok: false,
        status: 502,
        error: msg,
        errorCode: extractErrorCode(rpcPayload, msg),
      };
    }
    if (rpcPayload?.result?.isError) {
      const msg = String(
        rpcPayload.result?.content?.[0]?.text ??
          (rpcPayload.result?.structuredContent
            ? JSON.stringify(rpcPayload.result.structuredContent)
            : 'HSP tool returned isError'),
      );
      return {
        ok: false,
        status: 422,
        error: msg,
        errorCode: extractErrorCode(rpcPayload, msg),
      };
    }

    return {
      ok: true,
      status: res.status,
      data: extractToolPayload(rpcPayload?.result),
    };
  }
}
