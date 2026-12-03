#!/usr/bin/env node
/**
 * Full Live End-to-End Runner for the Official 8-Tool HSP Agentic Payment QA MCP Protocol.
 *
 * Usage:
 *   node scripts/run-live-hsp-qa.mjs
 *
 * Environment (auto-loaded from .env in repo root; process.env takes precedence):
 *   DEPLOYER_PRIVATE_KEY  Required 0x-prefixed 32-byte secp256k1 private key (signs EIP-3009)
 *   HSP_MCP_URL           Optional, defaults to https://mcp-qa.hashkeymerchant.com/
 *   HSP_MERCHANT_NAME     Optional, defaults to "Mapae"
 *   HSP_AMOUNT_USD        Optional, defaults to "0.05"
 *   HSP_PAY_TO            Optional, defaults to signer/deployer address
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashTypedData, verifyTypedData } from '../apps/worker/node_modules/viem/_esm/index.js';
import { privateKeyToAccount } from '../apps/worker/node_modules/viem/_esm/accounts/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const ENV_PATH = path.join(ROOT_DIR, '.env');
const PROOF_PATH = process.env.HSP_PROOF_OUT
  ? path.resolve(ROOT_DIR, process.env.HSP_PROOF_OUT)
  : path.join(ROOT_DIR, 'docs/evidence/live-hsp-qa-proof.json');

const DEFAULT_MCP_URL = 'https://mcp-qa.hashkeymerchant.com/';
const DEFAULT_FLOW_FALLBACK_URL = 'https://merchant-qa.hashkeymerchant.com/api/v1/payment/flow';
const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';
const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const PRIVATE_KEY_RE = /^0x[0-9a-fA-F]{64}$/;

const FINALIZED_STATUSES = new Set([
  'payment-safe',
  'payment-finalized',
  'finalized',
  'settled',
  'payment-settled',
  'safe',
  'completed',
]);

const TERMINAL_FAILED_STATUSES = new Set([
  'payment-failed',
  'failed',
  'cancelled',
  'canceled',
  'expired',
  'rejected',
  'error',
]);

function loadDotEnv(filePath) {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined || process.env[key] === '') {
      process.env[key] = val;
    }
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function toBigIntValue(val, label = 'integer') {
  if (typeof val === 'bigint') return val;
  if (typeof val === 'number') {
    if (!Number.isFinite(val) || !Number.isInteger(val) || val < 0) {
      throw new Error(`Invalid ${label}: ${val}`);
    }
    return BigInt(val);
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (/^\d+$/.test(trimmed) || /^0x[0-9a-fA-F]+$/.test(trimmed)) {
      return BigInt(trimmed);
    }
  }
  throw new Error(`Invalid ${label}: ${String(val)}`);
}

function parseExpiryEpochSec(val) {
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
    const ms = Date.parse(trimmed);
    if (Number.isFinite(ms)) return BigInt(Math.floor(ms / 1000));
  }
  return null;
}

function normalizeTypedFieldValue(value, fieldType, types) {
  if (fieldType.endsWith(']')) {
    const baseType = fieldType.slice(0, fieldType.lastIndexOf('['));
    if (!Array.isArray(value)) return value;
    return value.map((item) => normalizeTypedFieldValue(item, baseType, types));
  }
  if (/^u?int\d*$/i.test(fieldType)) {
    return toBigIntValue(value, fieldType);
  }
  if (types[fieldType] && value && typeof value === 'object' && !Array.isArray(value)) {
    return normalizeTypedStruct(value, fieldType, types);
  }
  return value;
}

function normalizeTypedStruct(obj, structName, types) {
  const fields = types[structName];
  if (!Array.isArray(fields)) return { ...obj };
  const out = { ...obj };
  for (const field of fields) {
    if (field.name in out) {
      out[field.name] = normalizeTypedFieldValue(out[field.name], field.type, types);
    }
  }
  return out;
}

function normalizeTypedData(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('Missing eip712 payload');
  if (!raw.domain || typeof raw.domain !== 'object') throw new Error('Missing eip712.domain');
  if (!raw.types || typeof raw.types !== 'object') throw new Error('Missing eip712.types');
  if (!raw.message || typeof raw.message !== 'object') throw new Error('Missing eip712.message');

  const primaryType = String(raw.primaryType ?? raw.primary_type ?? '').trim();
  if (!primaryType) throw new Error('Missing eip712.primaryType');

  const domain = { ...raw.domain };
  if (domain.chainId !== undefined) {
    domain.chainId = Number(toBigIntValue(domain.chainId, 'chainId'));
  }

  const types = {};
  for (const [k, v] of Object.entries(raw.types)) {
    if (k === 'EIP712Domain') continue;
    if (Array.isArray(v)) types[k] = v;
  }

  const message = normalizeTypedStruct(raw.message, primaryType, types);
  return { domain, types, primaryType, message };
}

function extractPayableEip3009Token(data) {
  const candidates = [];
  const networkByChainId = new Map();
  if (data && typeof data === 'object' && Array.isArray(data.networks)) {
    for (const net of data.networks) {
      if (net && typeof net === 'object') {
        const cid = Number(net.chain_id ?? net.chainId);
        const name = String(net.name ?? net.network ?? '').trim();
        if (cid > 0 && name) networkByChainId.set(cid, name);
      }
    }
  }

  const visit = (node, parentCtx = {}) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item, parentCtx);
      return;
    }

    const rawChainId = node.chain_id ?? node.chainId ?? parentCtx.chain_id;
    let curChainId = parentCtx.chain_id;
    if (rawChainId !== undefined && rawChainId !== null && rawChainId !== '') {
      try {
        curChainId = Number(toBigIntValue(rawChainId, 'chain_id'));
      } catch {
        // ignore
      }
    }
    const curNetwork =
      (typeof node.network === 'string' && node.network.trim() ? node.network.trim() : undefined) ??
      (curChainId ? networkByChainId.get(curChainId) : undefined) ??
      parentCtx.network;

    const rawProto = node.payment_protocol ?? node.protocol;
    const protoList = Array.isArray(node.payment_protocols)
      ? node.payment_protocols.map((p) => String(p).toLowerCase())
      : Array.isArray(node.protocols)
        ? node.protocols.map((p) => String(p).toLowerCase())
        : [];
    const matchedProto =
      typeof rawProto === 'string' && rawProto.trim().toLowerCase() === 'eip3009'
        ? rawProto.trim()
        : protoList.includes('eip3009')
          ? 'eip3009'
          : null;

    const rawAddr = node.address ?? node.contract_address ?? node.token_address;
    const isEnabled = node.enabled !== false && node.payable !== false && node.active !== false;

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
        address: rawAddr,
        symbol: String(node.symbol ?? node.coin ?? 'USDC'),
        decimals: Number(node.decimals ?? 6),
        payment_protocol: matchedProto,
      });
    }

    for (const val of Object.values(node)) {
      if (val && typeof val === 'object') {
        visit(val, { network: curNetwork, chain_id: curChainId });
      }
    }
  };

  visit(data);
  if (candidates.length === 0) {
    throw new Error('No payable eip3009 token found in get_chain_config response');
  }
  const wantChainId = Number(process.env.HSP_CHAIN_ID || 11155111);
  return (
    candidates.find((c) => c.chain_id === wantChainId && c.symbol.toUpperCase() === 'USDC') ??
    candidates.find((c) => c.symbol.toUpperCase() === 'USDC') ??
    candidates[0]
  );
}

function extractToolPayload(result) {
  if (!result || typeof result !== 'object') return result;
  if (result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  if (Array.isArray(result.content)) {
    for (const item of result.content) {
      if (item && item.type === 'text' && typeof item.text === 'string') {
        const trimmed = item.text.trim();
        if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
          try {
            return JSON.parse(trimmed);
          } catch {
            // continue
          }
        }
      }
    }
  }
  return result;
}

async function parseSseOrJsonRpc(res, expectedId) {
  const ct = res.headers.get('content-type') ?? '';
  if (ct.includes('text/event-stream')) {
    const text = await res.text();
    const payloads = [];
    for (const block of text.split(/\r?\n\r?\n/)) {
      const dataLines = block
        .split(/\r?\n/)
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trim())
        .filter((d) => d && d !== '[DONE]');
      if (dataLines.length === 0) continue;
      try {
        payloads.push(JSON.parse(dataLines.join('\n')));
      } catch {
        for (const line of dataLines) {
          try {
            payloads.push(JSON.parse(line));
          } catch {
            // skip
          }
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

async function detectPublicIp() {
  for (const url of [
    'https://api.ipify.org?format=json',
    'https://checkip.amazonaws.com',
    'https://ifconfig.me/ip',
  ]) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(4000) });
      if (!res.ok) continue;
      const text = (await res.text()).trim();
      if (text.startsWith('{')) {
        const parsed = JSON.parse(text);
        if (parsed.ip) return String(parsed.ip).trim();
      } else if (text) {
        return text;
      }
    } catch {
      // try next IP service
    }
  }
  return null;
}

async function handleCloudflare403(mcpUrl, cfRay) {
  const ip = await detectPublicIp();
  console.error('');
  console.error('========================================================================');
  console.error('ERROR: HTTP 403 from Cloudflare WAF on HSP QA MCP endpoint');
  console.error(`  Endpoint:          ${mcpUrl}`);
  if (cfRay) console.error(`  CF-Ray:            ${cfRay}`);
  console.error(`  Current Public IP: ${ip ?? '(unavailable — check internet connectivity)'}`);
  console.error('');
  console.error('Actionable next steps:');
  console.error(
    `  1. Request HashKey / HSP team to allowlist IP ${ip ?? '<your-public-ip>'} on Cloudflare for mcp-qa.hashkeymerchant.com.`,
  );
  console.error('  2. Or run this script from an allowlisted network/egress host.');
  console.error('  3. Once allowlisted, re-run: node scripts/run-live-hsp-qa.mjs');
  console.error('========================================================================');
  console.error('');
  process.exit(1);
}

function extractErrorCode(rpcPayload, msg) {
  if (rpcPayload?.error?.code !== undefined) return rpcPayload.error.code;
  const sc = rpcPayload?.result?.structuredContent;
  if (sc && typeof sc === 'object' && sc.code !== undefined) return sc.code;
  const match = /\b(30001|10003)\b/.exec(msg);
  return match ? Number(match[1]) : undefined;
}

async function fetchFlowFallback(flowFallbackBase, flowId) {
  const url = `${flowFallbackBase.replace(/\/+$/, '')}/${encodeURIComponent(flowId)}`;
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      return { ok: false, error: `HTTP ${res.status}` };
    }
    const json = await res.json();
    const data = json?.data && typeof json.data === 'object' ? json.data : json;
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

async function main() {
  loadDotEnv(ENV_PATH);

  const privateKey = process.env.DEPLOYER_PRIVATE_KEY?.trim() ?? '';
  if (!PRIVATE_KEY_RE.test(privateKey) || /^0x0+$/.test(privateKey)) {
    console.error(`ERROR: Valid DEPLOYER_PRIVATE_KEY missing in ${ENV_PATH} or environment.`);
    process.exit(1);
  }

  let mcpUrl = (process.env.HSP_MCP_URL ?? DEFAULT_MCP_URL).trim();
  if (mcpUrl === 'https://mcp-qa.hashkeymerchant.com/mcp') {
    console.warn(
      'NOTE: .env had legacy HSP_MCP_URL=https://mcp-qa.hashkeymerchant.com/mcp; using official root endpoint https://mcp-qa.hashkeymerchant.com/',
    );
    mcpUrl = DEFAULT_MCP_URL;
  }

  const merchantName = (process.env.HSP_MERCHANT_NAME ?? 'Mapae').trim() || 'Mapae';
  const amountUsd = (process.env.HSP_AMOUNT_USD ?? '0.05').trim();
  if (!/^\d+(?:\.\d+)?$/.test(amountUsd) || Number(amountUsd) <= 0) {
    console.error(`ERROR: Invalid HSP_AMOUNT_USD="${amountUsd}"`);
    process.exit(1);
  }

  const account = privateKeyToAccount(privateKey);
  const payer = account.address;
  const payTo = (process.env.HSP_PAY_TO?.trim() || payer);
  if (!ADDRESS_RE.test(payTo)) {
    console.error(`ERROR: Invalid HSP_PAY_TO address "${payTo}"`);
    process.exit(1);
  }

  const flowFallbackBase = (
    process.env.HSP_FLOW_FALLBACK_URL ?? DEFAULT_FLOW_FALLBACK_URL
  ).trim();
  const pollIntervalMs = Math.max(500, Number(process.env.HSP_POLL_INTERVAL_MS ?? '10000'));
  const pollTimeoutMs = Math.max(pollIntervalMs, Number(process.env.HSP_POLL_TIMEOUT_MS ?? '300000'));

  console.log('=== Mapae Live HSP QA 8-Tool Runner ===');
  console.log(`MCP URL:       ${mcpUrl}`);
  console.log(`Merchant Name: ${merchantName}`);
  console.log(`Payer:         ${payer}`);
  console.log(`Pay To:        ${payTo}`);
  console.log(`Amount USD:    $${amountUsd}`);

  let sessionId = null;
  let rpcSeq = 1;
  const steps = [];

  async function postMcp(bodyObj, includeSession = true) {
    const headers = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    };
    if (includeSession && sessionId) {
      headers['mcp-session-id'] = sessionId;
    }

    const res = await fetch(mcpUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(bodyObj),
      signal: AbortSignal.timeout(20_000),
    });

    if (res.status === 403) {
      await handleCloudflare403(mcpUrl, res.headers.get('cf-ray'));
    }
    return res;
  }

  async function callTool(name, args) {
    const id = rpcSeq++;
    const res = await postMcp(
      {
        jsonrpc: '2.0',
        id,
        method: 'tools/call',
        params: { name, arguments: args },
      },
      true,
    );

    if (!res.ok) {
      const txt = await res.text();
      return { ok: false, status: res.status, error: txt };
    }

    const rpc = await parseSseOrJsonRpc(res, id);
    if (rpc?.error) {
      const msg = String(rpc.error.message ?? JSON.stringify(rpc.error));
      return {
        ok: false,
        status: 502,
        error: msg,
        errorCode: extractErrorCode(rpc, msg),
      };
    }
    if (rpc?.result?.isError) {
      const msg = String(
        rpc.result?.content?.[0]?.text ??
          (rpc.result?.structuredContent
            ? JSON.stringify(rpc.result.structuredContent)
            : `Tool ${name} returned isError`),
      );
      return {
        ok: false,
        status: 422,
        error: msg,
        errorCode: extractErrorCode(rpc, msg),
      };
    }
    return {
      ok: true,
      status: res.status,
      data: extractToolPayload(rpc?.result),
    };
  }

  // 0. Streamable HTTP MCP Session Handshake
  console.log('\n[0/8] MCP initialize + notifications/initialized...');
  const initId = rpcSeq++;
  const initRes = await postMcp(
    {
      jsonrpc: '2.0',
      id: initId,
      method: 'initialize',
      params: {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'mapae-live-hsp-qa', version: '0.2.0' },
      },
    },
    false,
  );
  if (!initRes.ok) {
    throw new Error(`initialize failed (${initRes.status}): ${await initRes.text()}`);
  }
  sessionId = initRes.headers.get('mcp-session-id')?.trim() || null;
  const initRpc = await parseSseOrJsonRpc(initRes, initId);
  if (initRpc?.error) {
    throw new Error(`initialize JSON-RPC error: ${JSON.stringify(initRpc.error)}`);
  }

  const notifRes = await postMcp(
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    true,
  );
  if (!notifRes.ok) {
    throw new Error(`notifications/initialized failed (${notifRes.status}): ${await notifRes.text()}`);
  }
  steps.push({ step: 'initialize', status: 'ok', sessionId: sessionId ?? 'stateless' });
  console.log(`  session=${sessionId ?? '(none)'}`);

  // 1. get_chain_config
  console.log('[1/8] get_chain_config...');
  const chainResp = await callTool('get_chain_config', {});
  if (!chainResp.ok) {
    throw new Error(`get_chain_config failed (${chainResp.status}): ${chainResp.error}`);
  }
  const token = extractPayableEip3009Token(chainResp.data);
  steps.push({ step: 'get_chain_config', status: 'ok', token });
  console.log(
    `  payable eip3009 token: ${token.symbol} on ${token.network} (chainId=${token.chain_id}, contract=${token.address})`,
  );

  // 2. create_order
  console.log('[2/8] create_order...');
  const now = Date.now();
  const cartId = `cart_${now.toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const detailsId = `PAY-${now.toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const cartExpiry = new Date(now + 2 * 60 * 60 * 1000).toISOString();

  const createResp = await callTool('create_order', {
    merchant_name: merchantName,
    pay_to: payTo,
    cart_mandate: {
      contents: {
        id: cartId,
        user_cart_confirmation_required: true,
        cart_expiry: cartExpiry,
        merchant_name: merchantName,
        payment_request: {
          method_data: [
            {
              supported_methods: 'https://www.x402.org/',
              data: {
                x402Version: 2,
                network: token.network,
                chain_id: token.chain_id,
                contract_address: token.address,
                coin: token.symbol,
                pay_to: payTo,
              },
            },
          ],
          details: {
            id: detailsId,
            display_items: [
              {
                label: 'Mapae Live HSP QA Verification',
                amount: { currency: 'USD', value: amountUsd },
              },
            ],
            total: {
              label: 'Total',
              amount: { currency: 'USD', value: amountUsd },
            },
          },
        },
      },
    },
  });
  if (!createResp.ok) {
    throw new Error(`create_order failed (${createResp.status}): ${createResp.error}`);
  }
  const createData = createResp.data ?? {};
  const flowId = String(createData.flow_id ?? '').trim();
  const paymentRequestId = String(createData.payment_request_id ?? '').trim();
  if (!flowId) {
    throw new Error(`create_order missing flow_id: ${JSON.stringify(createData)}`);
  }
  steps.push({ step: 'create_order', status: 'ok', flowId, paymentRequestId });
  console.log(`  flow_id=${flowId} payment_request_id=${paymentRequestId || '(none)'}`);

  // 3. get_order
  console.log('[3/8] get_order...');
  const getOrderResp = await callTool('get_order', { flow_id: flowId });
  if (!getOrderResp.ok) {
    throw new Error(`get_order failed (${getOrderResp.status}): ${getOrderResp.error}`);
  }
  const getOrderData = getOrderResp.data ?? {};
  const resolvedPrId =
    paymentRequestId || String(getOrderData.payment_request_id ?? '').trim();
  const orderPayTo = getOrderData.pay_to ?? getOrderData.payTo ?? getOrderData.to_pay_address;
  if (typeof orderPayTo === 'string' && orderPayTo.trim() && orderPayTo.trim().toLowerCase() !== payTo.toLowerCase()) {
    throw new Error(`get_order pay_to mismatch: expected=${payTo} got=${orderPayTo}`);
  }
  steps.push({ step: 'get_order', status: 'ok' });

  // 4. prepare_payment
  console.log('[4/8] prepare_payment...');
  const prepResp = await callTool('prepare_payment', {
    flow_id: flowId,
    payer,
    protocol: 'eip3009',
  });
  if (!prepResp.ok) {
    throw new Error(`prepare_payment failed (${prepResp.status}): ${prepResp.error}`);
  }
  const prep = prepResp.data ?? {};
  const {
    eip712,
    cart_hash: cartHash,
    token_total_raw: tokenTotalRaw,
    payment_payload: paymentPayload,
    payment_mandate_contents: paymentMandateContents,
    pay_to: prepPayTo,
    quote_expires_at: quoteExpiresAt,
  } = prep;

  if (
    !eip712 ||
    !cartHash ||
    tokenTotalRaw === undefined ||
    tokenTotalRaw === null ||
    paymentPayload === undefined ||
    paymentMandateContents === undefined
  ) {
    throw new Error(`prepare_payment missing required fields: ${JSON.stringify(prep)}`);
  }
  if (typeof prepPayTo === 'string' && prepPayTo.trim() && prepPayTo.trim().toLowerCase() !== payTo.toLowerCase()) {
    throw new Error(`prepare_payment pay_to mismatch: expected=${payTo} got=${prepPayTo}`);
  }
  const quoteExpSec = parseExpiryEpochSec(quoteExpiresAt);
  if (quoteExpSec !== null && quoteExpSec <= BigInt(Math.floor(Date.now() / 1000))) {
    throw new Error(`prepare_payment quote_expires_at already expired: ${quoteExpiresAt}`);
  }
  const tokenTotalBig = toBigIntValue(tokenTotalRaw, 'token_total_raw');
  if (tokenTotalBig <= 0n) {
    throw new Error(`prepare_payment non-positive token_total_raw: ${String(tokenTotalRaw)}`);
  }
  steps.push({ step: 'prepare_payment', status: 'ok', cartHash, tokenTotalRaw: tokenTotalBig.toString() });

  // 5. Fail-closed verification + normalizeTypedData + signTypedData
  console.log('[5/8] verify + normalizeTypedData + signTypedData...');
  const normalized = normalizeTypedData(eip712);
  if (normalized.primaryType !== 'TransferWithAuthorization') {
    throw new Error(`Unexpected EIP-712 primaryType: ${normalized.primaryType}`);
  }
  const msg = normalized.message;
  const dom = normalized.domain;

  if (!ADDRESS_RE.test(String(msg.to ?? '')) || String(msg.to).toLowerCase() !== payTo.toLowerCase()) {
    throw new Error(`EIP-712 message.to mismatch: expected=${payTo} got=${String(msg.to)}`);
  }
  if (!ADDRESS_RE.test(String(msg.from ?? '')) || String(msg.from).toLowerCase() !== payer.toLowerCase()) {
    throw new Error(`EIP-712 message.from mismatch: expected=${payer} got=${String(msg.from)}`);
  }
  const msgVal = toBigIntValue(msg.value, 'value');
  if (msgVal !== tokenTotalBig) {
    throw new Error(`EIP-712 message.value mismatch: ${msgVal} != ${tokenTotalBig}`);
  }
  const verifyingContract = String(dom.verifyingContract ?? '').trim();
  if (
    !ADDRESS_RE.test(verifyingContract) ||
    verifyingContract.toLowerCase() === ZERO_ADDRESS ||
    verifyingContract.toLowerCase() !== token.address.toLowerCase()
  ) {
    throw new Error(`EIP-712 verifyingContract mismatch: expected=${token.address} got=${verifyingContract}`);
  }
  if (Number(dom.chainId) !== token.chain_id) {
    throw new Error(`EIP-712 chainId mismatch: expected=${token.chain_id} got=${dom.chainId}`);
  }
  const validBefore = toBigIntValue(msg.validBefore, 'validBefore');
  if (validBefore <= BigInt(Math.floor(Date.now() / 1000))) {
    throw new Error(`EIP-712 validBefore already expired: ${validBefore}`);
  }

  const digest = hashTypedData(normalized);
  const signature = await account.signTypedData(normalized);
  const verified = await verifyTypedData({
    address: payer,
    ...normalized,
    signature,
  });
  if (!verified) {
    throw new Error('EIP-712 local self-verification failed');
  }
  steps.push({ step: 'eip712_sign', status: 'ok', digest });
  console.log(`  digest=${digest}`);

  // 6. finalize_payment
  console.log('[6/8] finalize_payment...');
  const finResp = await callTool('finalize_payment', {
    signature,
    payment_payload: paymentPayload,
    payment_mandate_contents: paymentMandateContents,
    cart_hash: cartHash,
  });
  if (!finResp.ok) {
    throw new Error(`finalize_payment failed (${finResp.status}): ${finResp.error}`);
  }
  const paymentMandateJson = finResp.data?.payment_mandate_json;
  if (paymentMandateJson === undefined || paymentMandateJson === null) {
    throw new Error(`finalize_payment missing payment_mandate_json: ${JSON.stringify(finResp.data)}`);
  }
  steps.push({ step: 'finalize_payment', status: 'ok' });

  // 7. submit_payment (NEVER resubmit on uncertain network/5xx error!)
  console.log('[7/8] submit_payment...');
  let subResp;
  try {
    subResp = await callTool('submit_payment', {
      payment_mandate_json: paymentMandateJson,
    });
  } catch (err) {
    console.error(
      `AMBIGUOUS SETTLEMENT: submit_payment threw network error; DO NOT resubmit automatically: ${err instanceof Error ? err.message : String(err)}`,
    );
    process.exit(2);
  }
  if (!subResp.ok) {
    if (subResp.status >= 500 || subResp.status === 0) {
      console.error(
        `AMBIGUOUS SETTLEMENT: submit_payment returned ${subResp.status}; DO NOT resubmit automatically: ${subResp.error}`,
      );
      process.exit(2);
    }
    throw new Error(`submit_payment failed (${subResp.status}): ${subResp.error}`);
  }
  steps.push({ step: 'submit_payment', status: 'ok' });

  // 8. Poll query_payment every 10s up to 5 min (with 30001/10003 REST flow fallback)
  console.log(`[8/8] Polling query_payment every ${pollIntervalMs / 1000}s up to ${pollTimeoutMs / 1000}s...`);
  const deadline = Date.now() + pollTimeoutMs;
  let finalQueryData = null;
  let finalStatus = '';
  let pollAttempt = 0;

  while (true) {
    pollAttempt += 1;
    const queryArgs = {
      flow_id: flowId,
      expected_merchant_name: merchantName,
    };
    if (resolvedPrId) {
      queryArgs.payment_request_id = resolvedPrId;
    }

    const qResp = await callTool('query_payment', queryArgs);
    let qData = null;

    if (!qResp.ok) {
      const isFallbackCode =
        qResp.errorCode === 30001 ||
        qResp.errorCode === 10003 ||
        /\b(30001|10003)\b/.test(qResp.error ?? '');
      if (isFallbackCode) {
        console.log(`  query_payment hit code ${qResp.errorCode ?? '30001/10003'}; trying REST flow fallback...`);
        const fb = await fetchFlowFallback(flowFallbackBase, flowId);
        if (fb.ok) {
          qData = fb.data;
        } else {
          console.warn(`  REST fallback failed: ${fb.error}`);
        }
      } else {
        console.warn(`  query_payment attempt ${pollAttempt} error (${qResp.status}): ${qResp.error}`);
      }
    } else {
      const candidate = qResp.data ?? {};
      const codeStr = String(candidate.code ?? '');
      if (codeStr === '30001' || codeStr === '10003') {
        console.log(`  query_payment returned payload code ${codeStr}; trying REST flow fallback...`);
        const fb = await fetchFlowFallback(flowFallbackBase, flowId);
        qData = fb.ok ? fb.data : candidate;
      } else {
        qData = candidate;
      }
    }

    if (qData) {
      finalQueryData = qData;
      const paymentObj = qData.payment && typeof qData.payment === 'object' ? qData.payment : {};
      finalStatus = String(qData.status ?? paymentObj.status ?? qData.payment_status ?? '').trim();
      const txSig =
        paymentObj.tx_signature ?? paymentObj.tx_hash ?? qData.tx_signature ?? qData.tx_hash ?? null;
      console.log(`  poll #${pollAttempt}: status=${finalStatus || 'empty'} tx=${txSig ?? 'pending'}`);

      if (FINALIZED_STATUSES.has(finalStatus.toLowerCase())) {
        break;
      }
      if (TERMINAL_FAILED_STATUSES.has(finalStatus.toLowerCase())) {
        throw new Error(`Payment entered terminal failed status: ${finalStatus}`);
      }
    }

    if (Date.now() >= deadline) {
      throw new Error(`Timed out after ${pollTimeoutMs / 1000}s waiting for payment-safe/payment-finalized (last status: ${finalStatus || 'none'})`);
    }
    await sleep(pollIntervalMs);
  }

  const paymentObj =
    finalQueryData?.payment && typeof finalQueryData.payment === 'object'
      ? finalQueryData.payment
      : {};
  const txHash =
    paymentObj.tx_signature ??
    paymentObj.tx_hash ??
    finalQueryData?.tx_signature ??
    finalQueryData?.tx_hash ??
    null;
  const attributionVerified =
    finalQueryData?.attribution_verified ?? paymentObj.attribution_verified ?? null;

  steps.push({
    step: 'query_payment',
    status: 'ok',
    finalStatus,
    txHash,
    attributionVerified,
  });

  const proof = {
    verifiedAt: new Date().toISOString(),
    mcpUrl,
    merchantName,
    payer,
    payTo,
    amountUsd,
    chainConfig: token,
    flowId,
    paymentRequestId: resolvedPrId || null,
    cartHash,
    tokenTotalRaw: tokenTotalBig.toString(),
    eip712Digest: digest,
    signature,
    status: finalStatus,
    txHash,
    attributionVerified,
    steps,
    queryResponse: finalQueryData,
  };

  fs.mkdirSync(path.dirname(PROOF_PATH), { recursive: true });
  fs.writeFileSync(PROOF_PATH, JSON.stringify(proof, null, 2) + '\n', 'utf8');
  console.log(`\nSUCCESS! Proof saved to ${PROOF_PATH}`);
  console.log(`  Status: ${finalStatus}`);
  console.log(`  Tx:     ${txHash ?? 'confirmed'}`);
  console.log(`  Attr:   ${attributionVerified}`);
}

main().catch((err) => {
  console.error(`\nFAILED: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
