import { KRW_PER_USDC, type PaymentReceipt } from '@mapae/shared';
import type { CoordinatorApi } from './coordinator.js';
import { randomHex } from './crypto.js';
import {
  assertAllowedCategory,
  assertDriftThresholdBps,
  assertTtlHours,
  normalizeAllowedCategories,
  resolveCapInput,
  type MapaeEngine,
} from './engine.js';

/** Workspace-level context giving MCP tools access to the Global Coordinator (CIBA, token & quote indexes). */
export interface McpContext {
  coordinator: CoordinatorApi;
  origin: string;
  workspaceId: string;
  /** true ONLY when the caller authenticated with an OAuth 2.1 Bearer token on `/mcp/oauth` */
  requesterVerified?: boolean;
}

export interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export const MAPAE_MCP_TOOLS = [
  {
    name: 'mapae_request',
    title: 'Request Scoped Payment Pass',
    description:
      'Request a task-scoped Mapae 1-time spending authority pass (non-custodial cap + isolated signer proxy). Returns approvalUrl + pollToken: share approvalUrl with the user, then call mapae_poll_approval(requestId, pollToken) to receive the scoped mpt_ proxy token. Never ask the user for credit card numbers or wallet private keys. Security boundary: public No-Auth /mcp creates an unbound Sandbox demo request; for strict cryptographic owner-binding in production, authenticate via OAuth 2.1 on /mcp/oauth or workspace-bound /mcp?ws=<id>.',
    annotations: {
      title: 'Request Scoped Payment Pass',
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
    inputSchema: {
      type: 'object',
      properties: {
        assistantName: { type: 'string', default: 'Claude Duet' },
        task: { type: 'string', description: 'Short mission description, e.g. Quiet humidifier procurement' },
        capUsd: { type: 'number', minimum: 0.01, maximum: 10000, description: 'Maximum cumulative spend cap in USD (0.01 – 10,000)' },
        budgetKrw: { type: 'number', description: 'Optional cumulative spend cap in KRW (converted when capUsd is omitted)' },
        category: { type: 'string', enum: ['review_api', 'shopping', 'cloud'], default: 'shopping' },
        allowedCategories: {
          type: 'array',
          items: { type: 'string', enum: ['review_api', 'shopping', 'cloud'] },
          description: 'Defaults to [category] (shopping also allows review_api)',
        },
        ttlHours: { type: 'integer', minimum: 1, maximum: 168, default: 12 },
        driftThresholdBps: {
          type: 'integer',
          minimum: 50,
          maximum: 5000,
          default: 500,
          description: 'Optional custom price-drift hold threshold in basis points (50 = ±0.5% to 5000 = ±50%, default 500 = ±5%)',
        },
      },
      required: ['task'],
    },
  },
  {
    name: 'mapae_quote',
    title: 'Fetch Merchant HSP Quote',
    description: 'Fetch authoritative HSP order terms from a merchant and lock the price snapshot.',
    annotations: {
      title: 'Fetch Merchant HSP Quote',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
    inputSchema: {
      type: 'object',
      properties: {
        merchantId: {
          type: 'string',
          description: 'Registered merchant identifier (reviewpulse, homecraft, drpc, subgraph, modal, tradelens)',
        },
        sku: { type: 'string' },
        proxyToken: {
          type: 'string',
          description: 'Optional scoped proxy token; routes the quote to the workspace that owns the pass',
        },
      },
      required: ['merchantId'],
    },
  },
  {
    name: 'mapae_pay',
    title: 'Execute 7-Step HSP Payment',
    description:
      'Execute the 7-step HSP payment through the isolated Mapae Signer proxy using only the scoped proxy token (mpt_...). Authoritative price is fetched by the gateway, never from agent text.',
    annotations: {
      title: 'Execute 7-Step HSP Payment',
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
    inputSchema: {
      type: 'object',
      properties: {
        orderId: { type: 'string' },
        proxyToken: { type: 'string' },
        driftApprovalId: {
          type: 'string',
          description: 'Optional one-time approval ID issued by owner PWA after a PriceDriftHeld pause',
        },
        idempotencyKey: {
          type: 'string',
          description:
            'Optional client retry key: retrying mapae_pay with the same orderId + proxyToken + idempotencyKey returns the original settled receipt without double-charging.',
        },
      },
      required: ['orderId', 'proxyToken'],
    },
  },
  {
    name: 'mapae_status',
    title: 'Check Pass Allowance & Receipts',
    description:
      'Inspect remaining Mapae allowance, folded micro-API spend, and settlement receipts. Accepts { proxyToken } or { requestId, pollToken }.',
    annotations: {
      title: 'Check Pass Allowance & Receipts',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: 'object',
      properties: {
        proxyToken: { type: 'string' },
        requestId: { type: 'string', description: 'CIBA request ID (req_...) returned by mapae_request' },
        pollToken: { type: 'string', description: 'Poll token (mpp_...) returned by mapae_request' },
      },
    },
  },
  {
    name: 'mapae_close',
    title: 'Close Pass & Anchor Merkle Root',
    description:
      'Seal the 1-time spending authority pass when the mission finishes: unused cap authority is released & sealed so no further charges can execute, and the receipt Merkle root is computed locally (on-chain anchoring occurs only when live/wallet-anchored).',
    annotations: {
      title: 'Close Pass & Anchor Merkle Root',
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: true,
    },
    inputSchema: {
      type: 'object',
      properties: {
        proxyToken: { type: 'string', description: 'Scoped proxy token authorizing closeout of its own Mapae' },
      },
      required: ['proxyToken'],
    },
  },
  {
    name: 'mapae_poll_approval',
    title: 'Poll Out-of-Band Owner Approval',
    description:
      'Poll a CIBA out-of-band approval created by mapae_request (req_...) or a price-drift hold from mapae_pay (drift_...). Returns status pending | approved | rejected | expired. When approved, returns the scoped proxyToken (mpt_...) for the disposable pass (or driftApprovalId / settled receipt for drift).',
    annotations: {
      title: 'Poll Out-of-Band Owner Approval',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: 'object',
      properties: {
        requestId: { type: 'string', description: 'req_... from mapae_request or drift_... from mapae_pay' },
        pollToken: { type: 'string', description: 'mpp_... poll token held only by the requesting agent' },
      },
      required: ['requestId', 'pollToken'],
    },
  },
] as const;

export const MCP_ROUTABLE_TOKEN_TOOLS = new Set(['mapae_pay', 'mapae_status', 'mapae_close', 'mapae_quote']);

function optionalString(args: Record<string, unknown>, key: string): string | undefined {
  const val = args[key];
  return typeof val === 'string' && val.trim() ? val.trim() : undefined;
}

function requireCtx(ctx: McpContext | undefined): McpContext {
  if (!ctx) throw new Error('COORDINATOR_UNAVAILABLE');
  return ctx;
}

/**
 * Make an orderId payable in THIS workspace: claims the quote globally (cross-workspace replay guard)
 * and imports the server-authoritative quote from the Coordinator quoteIndex when it was created elsewhere.
 */
export async function ensurePayableQuote(
  engine: MapaeEngine,
  ctx: McpContext | undefined,
  orderId: string,
  proxyToken: string,
): Promise<void> {
  if (!ctx || !engine.isKnownProxyToken(proxyToken)) return;
  const claim = await ctx.coordinator.claimQuote({ orderId, workspaceId: ctx.workspaceId });
  if (!claim.ok) throw new Error('ORDER_ALREADY_CLAIMED_BY_ANOTHER_PASS');
  if (!engine.hasQuote(orderId) && claim.entry) {
    engine.importQuote(claim.entry.quote);
  }
}

function approvalUrlFor(origin: string, requestId: string): string {
  return `${origin}/approve/${requestId}`;
}

export function driftApprovalUrlFor(origin: string, driftId: string): string {
  return `${origin}/approve/drift/${driftId}`;
}

/** Register a global CIBA drift approval for a held receipt; returns the agent-facing extension fields. */
export async function registerDriftHold(
  engine: MapaeEngine,
  ctx: McpContext,
  receipt: PaymentReceipt,
): Promise<{ driftRequestId: string; driftApprovalUrl: string; driftPollToken: string; driftExpiresAt: string }> {
  const quote = engine.getQuote(receipt.orderId);
  const quotedKrw = quote?.amountKrw ?? receipt.amountKrw;
  const liveKrw = quote?.liveMerchantAmountKrw ?? receipt.amountKrw;
  const driftBps = quotedKrw > 0 ? Math.round(((liveKrw - quotedKrw) / quotedKrw) * 10_000) : 0;
  const driftId = `drift_${randomHex(16)}`;
  const driftPollToken = `mpp_${randomHex(24)}`;
  // The coordinator deduplicates on (workspace, mandate, order): a repeated hold returns the existing pending
  // drift record (this poll token is accepted for it too), so always echo the record's driftId.
  const rec = await ctx.coordinator.createDriftRequest({
    workspaceId: ctx.workspaceId,
    mandateId: receipt.mandateId,
    orderId: receipt.orderId,
    merchantName: receipt.merchantName,
    quotedKrw,
    liveKrw,
    driftBps,
    driftId,
    pollToken: driftPollToken,
  });
  return {
    driftRequestId: rec.driftId,
    driftApprovalUrl: driftApprovalUrlFor(ctx.origin, rec.driftId),
    driftPollToken,
    driftExpiresAt: rec.expiresAt,
  };
}

async function pollApprovalPayload(ctx: McpContext, requestId: string, pollToken: string): Promise<Record<string, unknown>> {
  if (requestId.startsWith('drift_')) {
    const d = await ctx.coordinator.pollDrift({ driftId: requestId, pollToken });
    if (d.status === 'pending') {
      return {
        status: 'pending',
        requestId,
        driftApprovalUrl: driftApprovalUrlFor(ctx.origin, d.driftId),
        orderId: d.orderId,
        expiresAt: d.expiresAt,
      };
    }
    if (d.status === 'approved') {
      return {
        status: 'approved',
        requestId,
        orderId: d.orderId,
        mandateId: d.mandateId,
        driftApprovalId: d.driftApprovalId ?? null,
        receiptId: d.receiptId ?? null,
        receiptDecision: d.receiptDecision ?? null,
        settled: d.receiptDecision === 'settled' || d.receiptDecision === 'auto_settled',
      };
    }
    return { status: d.status, requestId };
  }

  const r = await ctx.coordinator.pollApproval({ requestId, pollToken });
  if (r.status === 'pending' || (r.status === 'approved' && !r.proxyToken)) {
    return {
      status: 'pending',
      requestId,
      approvalUrl: approvalUrlFor(ctx.origin, r.requestId),
      disposablePassAddress: r.disposablePassAddress,
      expiresAt: r.expiresAt,
    };
  }
  if (r.status === 'approved') {
    return {
      status: 'approved',
      requestId,
      mandateId: r.approvedMandateId,
      proxyToken: r.proxyToken,
      disposablePassAddress: r.disposablePassAddress,
      budgetKrw: r.approvedBudgetKrw ?? r.budgetKrw,
      capUsd: r.approvedCapUsd ?? r.capUsd,
      hskIssueTxHash: r.hskIssueTxHash ?? null,
      expiresAt: r.mandateExpiresAt ?? r.expiresAt,
    };
  }
  return { status: r.status, requestId };
}

function requireNonEmptyString(args: Record<string, unknown>, key: string): string {
  const val = args[key];
  if (typeof val !== 'string' || val.trim().length === 0) {
    throw new Error(`INVALID_PARAMS: Missing required string argument '${key}'`);
  }
  return val.trim();
}

export async function handleMcpRpc(
  engine: MapaeEngine,
  body: JsonRpcRequest,
  ctx?: McpContext,
): Promise<{ status: number; payload: Record<string, unknown> | null }> {
  if (!body || typeof body !== 'object' || typeof body.method !== 'string') {
    return {
      status: 400,
      payload: {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32600, message: 'Invalid JSON-RPC request' },
      },
    };
  }

  // MCP 2025-03-26 Streamable HTTP: accepted JSON-RPC notifications MUST return 202 Accepted with empty body
  if (body.id === undefined || body.method.startsWith('notifications/')) {
    return { status: 202, payload: null };
  }

  const id = body.id;

  if (body.method === 'initialize') {
    return {
      status: 200,
      payload: {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2025-03-26',
          serverInfo: { name: 'mapae-mcp', version: '0.3.0' },
          capabilities: { tools: {} },
        },
      },
    };
  }

  if (body.method === 'tools/list') {
    return {
      status: 200,
      payload: {
        jsonrpc: '2.0',
        id,
        result: { tools: MAPAE_MCP_TOOLS },
      },
    };
  }

  if (body.method === 'tools/call') {
    const name = String(body.params?.name ?? '');
    const args = (body.params?.arguments ?? {}) as Record<string, unknown>;

    try {
      let data: unknown;
      switch (name) {
        case 'mapae_request': {
          const task = requireNonEmptyString(args, 'task').slice(0, 200);
          const cap = resolveCapInput({ capUsd: args.capUsd, budgetKrw: args.budgetKrw }) ?? { budgetKrw: 150_000 };
          const budgetKrw = cap.budgetKrw;
          const assistantName =
            typeof args.assistantName === 'string' && args.assistantName.trim()
              ? args.assistantName.trim().slice(0, 80)
              : 'MCP Client';
          const category = assertAllowedCategory(
            typeof args.category === 'string' && args.category.trim() ? args.category.trim() : 'shopping',
          );
          const allowedCategories = normalizeAllowedCategories(args.allowedCategories);
          const ttlHours = args.ttlHours !== undefined ? assertTtlHours(args.ttlHours) : 12;
          const driftThresholdBps =
            args.driftThresholdBps !== undefined ? assertDriftThresholdBps(args.driftThresholdBps) : 500;
          const requestId = ctx ? `req_${randomHex(16)}` : null;
          const mandate = engine.requestMapae({
            assistantName,
            task,
            budgetKrw,
            ...(cap.budgetUsdcMicros ? { budgetUsdcMicros: cap.budgetUsdcMicros } : {}),
            category,
            allowedCategories,
            ttlHours,
            driftThresholdBps,
            ...(requestId ? { requestId, passSalt: requestId } : {}),
          });
          if (!ctx || !requestId) {
            data = mandate;
            break;
          }
          const pollToken = `mpp_${randomHex(24)}`;
          const capUsd = Number((Number(mandate.budgetUsdcMicros) / 1_000_000).toFixed(2)) || Number((budgetKrw / KRW_PER_USDC).toFixed(2));
          const approval = await ctx.coordinator.createApprovalRequest({
            requestId,
            pollToken,
            sourceWorkspaceId: ctx.workspaceId,
            mandateId: mandate.mandateId,
            assistantName,
            task: mandate.task,
            budgetKrw: mandate.budgetKrw,
            capUsd,
            budgetUsdcMicros: mandate.budgetUsdcMicros,
            category,
            allowedCategories: mandate.allowedCategories,
            ttlHours,
            driftThresholdBps,
            disposablePassAddress: mandate.disposablePassAddress ?? '',
            requesterVerified: ctx.requesterVerified === true,
          });
          data = {
            ...mandate,
            requestId,
            approvalUrl: approvalUrlFor(ctx.origin, requestId),
            pollToken,
            requesterVerified: ctx.requesterVerified === true,
            disposablePassAddress: mandate.disposablePassAddress,
            approvalExpiresAt: approval.expiresAt,
            nextStep:
              'Share approvalUrl with the user so they can approve on mobile or desktop, then call mapae_poll_approval(requestId, pollToken).',
          };
          break;
        }
        case 'mapae_quote': {
          const merchantId = requireNonEmptyString(args, 'merchantId');
          const quote = await engine.createQuote({
            merchantId,
            sku: typeof args.sku === 'string' && args.sku.trim() ? args.sku.trim() : undefined,
          });
          if (ctx) {
            await ctx.coordinator.indexQuote({ workspaceId: ctx.workspaceId, quote });
          }
          data = quote;
          break;
        }
        case 'mapae_pay': {
          const orderId = requireNonEmptyString(args, 'orderId');
          const proxyToken = requireNonEmptyString(args, 'proxyToken');
          await ensurePayableQuote(engine, ctx, orderId, proxyToken);
          const receipt = await engine.payWithProxyToken({
            orderId,
            proxyToken,
            driftApprovalId:
              typeof args.driftApprovalId === 'string' && args.driftApprovalId.trim()
                ? args.driftApprovalId.trim()
                : undefined,
            idempotencyKey:
              typeof args.idempotencyKey === 'string' && args.idempotencyKey.trim()
                ? args.idempotencyKey.trim()
                : undefined,
          });
          if (ctx && receipt.decision === 'held_price_drift') {
            const drift = await registerDriftHold(engine, ctx, receipt);
            data = {
              ...receipt,
              ...drift,
              nextStep:
                'Price drift held. Send driftApprovalUrl to the user for a 1-tap decision, then call mapae_poll_approval(driftRequestId, driftPollToken).',
            };
          } else {
            data = receipt;
          }
          break;
        }
        case 'mapae_status': {
          const proxyToken = optionalString(args, 'proxyToken');
          if (proxyToken) {
            data = engine.getStatusByProxyToken(proxyToken);
            break;
          }
          const requestId = optionalString(args, 'requestId');
          const pollToken = optionalString(args, 'pollToken');
          if (!requestId || !pollToken) {
            throw new Error("INVALID_PARAMS: Provide 'proxyToken' or both 'requestId' and 'pollToken'");
          }
          const approval = await pollApprovalPayload(requireCtx(ctx), requestId, pollToken);
          const token = typeof approval.proxyToken === 'string' ? approval.proxyToken : null;
          data =
            token && engine.isKnownProxyToken(token)
              ? { approval, ...engine.getStatusByProxyToken(token) }
              : { approval };
          break;
        }
        case 'mapae_poll_approval': {
          const requestId = requireNonEmptyString(args, 'requestId');
          const pollToken = requireNonEmptyString(args, 'pollToken');
          data = await pollApprovalPayload(requireCtx(ctx), requestId, pollToken);
          break;
        }
        case 'mapae_close': {
          const proxyToken = requireNonEmptyString(args, 'proxyToken');
          data = engine.closeMapae({ proxyToken });
          break;
        }
        default:
          return {
            status: 200,
            payload: {
              jsonrpc: '2.0',
              id,
              error: { code: -32601, message: `Unknown tool: ${name}` },
            },
          };
      }

      return {
        status: 200,
        payload: {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(data) }],
            structuredContent: data,
          },
        },
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const code = msg.startsWith('INVALID_PARAMS:') ? -32602 : -32000;
      return {
        status: 200,
        payload: {
          jsonrpc: '2.0',
          id,
          error: { code, message: msg },
        },
      };
    }
  }

  return {
    status: 200,
    payload: {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${body.method}` },
    },
  };
}
