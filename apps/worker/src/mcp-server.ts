import { KRW_PER_USDC } from '@mapae/shared';
import type { MapaeEngine } from './engine.js';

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
      'Request a task-scoped Mapae payment mandate from the user phone PWA. Never ask the user for credit card numbers or wallet private keys.',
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
        capUsd: { type: 'number', description: 'Maximum cumulative spend cap in USD' },
        budgetKrw: { type: 'number', description: 'Optional cumulative spend cap in KRW (converted when capUsd is omitted)' },
        category: { type: 'string', default: 'shopping' },
        allowedCategories: { type: 'array', items: { type: 'string' } },
        ttlHours: { type: 'number', default: 12 },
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
      },
      required: ['orderId', 'proxyToken'],
    },
  },
  {
    name: 'mapae_status',
    title: 'Check Pass Allowance & Receipts',
    description: 'Inspect remaining Mapae allowance, folded micro-API spend, and settlement receipts.',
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
      },
      required: ['proxyToken'],
    },
  },
  {
    name: 'mapae_close',
    title: 'Close Pass & Anchor Merkle Root',
    description: 'Seal remaining allowance when the mission finishes and anchor receipt Merkle root on HSK Chain.',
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
] as const;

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
          serverInfo: { name: 'mapae-mcp', version: '0.2.0' },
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
          const task = requireNonEmptyString(args, 'task');
          const budgetKrw =
            args.capUsd !== undefined
              ? Math.round(Number(args.capUsd) * KRW_PER_USDC)
              : Number(args.budgetKrw ?? 150_000);
          data = engine.requestMapae({
            assistantName:
              typeof args.assistantName === 'string' && args.assistantName.trim()
                ? args.assistantName.trim()
                : 'Claude Duet',
            task,
            budgetKrw,
            category: typeof args.category === 'string' && args.category.trim() ? args.category.trim() : 'shopping',
            allowedCategories: Array.isArray(args.allowedCategories)
              ? args.allowedCategories.map(String)
              : ['review_api', 'shopping', 'cloud'],
            ttlHours: args.ttlHours !== undefined ? Number(args.ttlHours) : 12,
          });
          break;
        }
        case 'mapae_quote': {
          const merchantId = requireNonEmptyString(args, 'merchantId');
          data = await engine.createQuote({
            merchantId,
            sku: typeof args.sku === 'string' && args.sku.trim() ? args.sku.trim() : undefined,
          });
          break;
        }
        case 'mapae_pay': {
          const orderId = requireNonEmptyString(args, 'orderId');
          const proxyToken = requireNonEmptyString(args, 'proxyToken');
          data = await engine.payWithProxyToken({
            orderId,
            proxyToken,
            driftApprovalId:
              typeof args.driftApprovalId === 'string' && args.driftApprovalId.trim()
                ? args.driftApprovalId.trim()
                : undefined,
          });
          break;
        }
        case 'mapae_status': {
          const proxyToken = requireNonEmptyString(args, 'proxyToken');
          data = engine.getStatusByProxyToken(proxyToken);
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
