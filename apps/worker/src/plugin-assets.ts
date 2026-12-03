export function buildSkillMarkdown(origin: string): string {
  return `---
name: mapae-payments
description: Task-scoped AI assistant payment skill using Mapae. Replaces credit card and wallet access with a single-mission proxy token (mpt_) enforced by HSK Chain cumulative caps, HSP 7-step settlement, and Chainlink CCIP kill-switch revocation.
version: 0.2.0
mcp_endpoint: ${origin}/mcp
openapi_url: ${origin}/plugin/openapi.json
compatible_standards:
  - MCP (Streamable HTTP / stdio)
  - OpenAPI 3.1 REST
  - Browser Pay-with-Mapae Checkout
---

# Mapae Payment Skill (\`SKILL.md\`)

This skill defines strict payment operating rules for commercial AI assistants (Claude Duet, OpenAI dots, Perplexity Computer, Gemini Spark, Grok Bot, Meta Muse, Pickle, Manus Cue, Cursor, and Claude Code):

1. **Cost Runaway Prevention**
   - Never execute open-ended paid tool loops without a mission budget.
   - Before any paid API or checkout call, call \`mapae_request(task, capUsd, category)\` to obtain a **task-scoped Mapae** with a hard on-chain cumulative cap on HSK Chain (\`MapaeRegistry.consume\` reverts with \`ExceedsMapaeCap\`).
   - Check \`mapae_status\` before large purchases and report to the user once cumulative spend crosses **80%** of the budget.

2. **Zero Credential Friction**
   - **NEVER ask the user for credit card numbers, CVV, bank credentials, or wallet private keys.**
   - Store and pass **only** the scoped proxy token (\`mpt_...\`) returned after the user's 1-tap approval in the Mapae console or mobile PWA. All EIP-712 signatures and HSP keys remain isolated inside the Mapae Signer Durable Object.

3. **No Approval Fatigue & No Unauthorized Actions**
   - Ask the user for **one single approval** when issuing the Mapae for the mission.
   - Once active, settle in-scope metered API calls within budget automatically via \`mapae_quote\` + \`mapae_pay\` without interrupting the user.
   - If \`mapae_pay\` returns \`decision: "held_price_drift"\`, send the returned \`driftApprovalUrl\` to the user, then poll \`mapae_poll_approval(driftRequestId, driftPollToken)\`.
   - If \`mapae_pay\` returns \`blocked_exceeds_cap\`, \`blocked_revoked\`, \`blocked_expired\`, \`blocked_scope\`, or \`blocked_replay\`, stop immediately and report the reason cleanly.

4. **Clean Mission Closeout**
   - When the mission completes, call \`mapae_close(proxyToken)\` to seal remaining allowance and anchor the receipt Merkle root on HSK Chain.

## Standard 6-Tool Workflow (24/7 Cloud AI CIBA)

1. \`mapae_request(task, capUsd, assistantName, category, allowedCategories, ttlHours)\` → returns \`approvalUrl\` + \`pollToken\` + disposable pass address; share \`approvalUrl\` with the user
2. \`mapae_poll_approval(requestId, pollToken)\` → once the user taps Approve on any phone/desktop, returns the scoped proxy token \`mpt_...\` (0 wallet keys in assistant context)
3. \`mapae_quote(merchantId, sku)\` → fetches authoritative HSP order terms and locks price snapshot
4. \`mapae_pay(orderId, proxyToken)\` → isolated Credential Proxy verifies policy, executes 7-step HSP settlement, and records cumulative spend on HSK Chain
5. \`mapae_status(proxyToken)\` / \`mapae_close(proxyToken)\` → check remaining cap or seal the pass (receipt Merkle root computed locally; on-chain anchoring only when live/wallet-anchored)

## Live Endpoints

- Remote Streamable HTTP MCP: \`${origin}/mcp\`
- OpenAPI 3.1 Spec: \`${origin}/plugin/openapi.json\`
- Plugin Manifest: \`${origin}/plugin/manifest.json\`
- Browser Checkout Merchant: \`${origin}/merchants/homecraft/checkout\`
`;
}

export function buildPluginManifest(origin: string) {
  return {
    schema_version: '1.0',
    name: 'mapae',
    display_name: 'Mapae — AI Assistant Payment Mandate',
    tagline: 'Give your AI assistant a scoped pass, never your wallet',
    version: '0.2.0',
    category: 'payments',
    homepage: origin,
    console_url: `${origin}/app`,
    skill: `${origin}/plugin/SKILL.md`,
    openapi: `${origin}/plugin/openapi.json`,
    connection_paths: {
      remote_mcp: {
        transport: 'streamable-http',
        endpoint: `${origin}/mcp`,
        oauth_endpoint: `${origin}/mcp/oauth`,
        tools: ['mapae_request', 'mapae_poll_approval', 'mapae_quote', 'mapae_pay', 'mapae_status', 'mapae_close'],
      },
      rest_api: {
        base_url: `${origin}/api/v1`,
        spec: `${origin}/plugin/openapi.json`,
      },
      browser_checkout: {
        merchant_url: `${origin}/merchants/homecraft/checkout`,
        button_selector: '[data-mapae-merchant]',
      },
      local_stdio: {
        command: 'npx',
        args: ['-y', 'mapae-mcp'],
        env: {
          MAPAE_MCP_URL: `${origin}/mcp`,
        },
      },
    },
    security_model: {
      keys_in_assistant_vm: 0,
      credential_proxy: 'Cloudflare Durable Object (MapaeSignerDO)',
      onchain_authority: 'MapaeRegistry on HSK Chain (Testnet 133 / Mainnet 177)',
      cross_chain_kill_switch: 'Chainlink CCIP -> MapaeMirror (Sepolia / Base)',
    },
    compatibility: {
      commercial_assistants: [
        'Claude Duet',
        'OpenAI dots',
        'Perplexity Computer',
        'Gemini Spark',
        'Grok Bot',
        'Meta Muse',
        'Pickle',
        'Manus Cue',
      ],
      developer_agents: ['Cursor', 'Claude Code'],
    },
  };
}

const ID_PATH_PARAM = {
  name: 'id',
  in: 'path',
  required: true,
  schema: { type: 'string' },
  description: 'Resource identifier (mandateId bytes32 hex or activityId)',
};

export function buildOpenApiSpec(origin: string) {
  return {
    openapi: '3.1.0',
    info: {
      title: 'Mapae Agent Payment API',
      version: '0.2.0',
      description:
        'Direct REST interface for commercial AI assistants and agent runtimes. All signing keys stay inside the isolated Mapae Signer Credential Proxy.',
    },
    servers: [{ url: origin }],
    components: {
      securitySchemes: {
        OwnerSession: {
          type: 'apiKey',
          in: 'header',
          name: 'X-Mapae-Owner-Session',
          description: 'Owner PWA session token authorizing approval, drift override, revocation, and wallet controls',
        },
        ProxyToken: {
          type: 'apiKey',
          in: 'header',
          name: 'X-Mapae-Token',
          description: 'Task-scoped assistant proxy token (mpt_...) with zero private keys',
        },
      },
    },
    paths: {
      '/api/v1/health': {
        get: {
          summary: 'Check network, CCIP router, deployed contracts, and HSP adapter mode',
          responses: { '200': { description: 'Service health' } },
        },
      },
      '/api/v1/workspace': {
        get: {
          summary: 'Fetch authoritative isolated console workspace snapshot',
          responses: { '200': { description: 'Workspace snapshot' } },
        },
      },
      '/api/v1/owner/session': {
        post: {
          summary: 'Bootstrap an isolated owner workspace session token',
          responses: { '200': { description: 'Owner session token and isolated workspace cookie' } },
        },
      },
      '/api/v1/mapae': {
        post: {
          summary: 'Request a task-scoped Mapae payment mandate (returns pending_approval without proxyToken)',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['task'],
                  properties: {
                    assistantName: { type: 'string' },
                    task: { type: 'string' },
                    capUsd: { type: 'number', minimum: 0.01 },
                    budgetKrw: { type: 'integer', minimum: 1 },
                    category: { type: 'string' },
                    allowedCategories: { type: 'array', items: { type: 'string' } },
                    walletId: { type: 'string' },
                    ttlHours: { type: 'integer', minimum: 1 },
                  },
                },
              },
            },
          },
          responses: { '201': { description: 'Pending Mapae created' } },
        },
      },
      '/api/v1/mapae/{id}/approve': {
        post: {
          summary: 'Owner 1-tap approval; mints scoped mpt_ proxy token once',
          security: [{ OwnerSession: [] }],
          parameters: [ID_PATH_PARAM],
          requestBody: {
            required: false,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    capUsd: { type: 'number', minimum: 0.01 },
                    budgetKrw: { type: 'integer', minimum: 1 },
                  },
                },
              },
            },
          },
          responses: {
            '200': { description: 'Active Mapae with one-time proxyToken' },
            '401': { description: 'Owner session required' },
          },
        },
      },
      '/api/v1/mapae/{id}/delegate': {
        post: {
          summary: 'Delegate a bounded child Mapae to a sub-agent',
          security: [{ ProxyToken: [] }, { OwnerSession: [] }],
          parameters: [ID_PATH_PARAM],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['subAgentName'],
                  properties: {
                    subAgentName: { type: 'string' },
                    capUsd: { type: 'number', minimum: 0.01 },
                    budgetKrw: { type: 'integer', minimum: 1 },
                  },
                },
              },
            },
          },
          responses: { '201': { description: 'Child Mapae created' } },
        },
      },
      '/api/v1/quote': {
        post: {
          summary: 'Create an authoritative HSP order quote and lock the price snapshot',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['merchantId'],
                  properties: {
                    merchantId: { type: 'string' },
                    sku: { type: 'string' },
                  },
                },
              },
            },
          },
          responses: { '201': { description: 'HSP quote' } },
        },
      },
      '/api/v1/pay': {
        post: {
          summary: 'Execute 7-step HSP settlement using a scoped proxyToken (mpt_...)',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['orderId', 'proxyToken'],
                  properties: {
                    orderId: { type: 'string' },
                    proxyToken: { type: 'string' },
                    driftApprovalId: { type: 'string' },
                  },
                },
              },
            },
          },
          responses: {
            '200': { description: 'Settled receipt' },
            '402': { description: 'Blocked or held (cap exceeded, drift, revoked, scope, expired, replay)' },
          },
        },
      },
      '/api/v1/mapae/{id}/approve-drift': {
        post: {
          summary: 'Owner 1-tap price-drift confirmation bound immutably to current price and payee',
          security: [{ OwnerSession: [] }],
          parameters: [ID_PATH_PARAM],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['orderId'],
                  properties: { orderId: { type: 'string' } },
                },
              },
            },
          },
          responses: { '200': { description: 'One-time drift approval token' } },
        },
      },
      '/api/v1/activities/{id}/approve-drift': {
        post: {
          summary: 'Owner 1-tap drift approval and immediate isolated EIP-712 settlement for a held activity',
          security: [{ OwnerSession: [] }],
          parameters: [ID_PATH_PARAM],
          responses: {
            '200': { description: 'Settled receipt and updated workspace' },
            '402': { description: 'Settlement blocked by cap or policy' },
          },
        },
      },
      '/api/v1/mapae/{id}/revoke': {
        post: {
          summary: 'Owner emergency revoke on HSK Chain + Chainlink CCIP kill-switch propagation',
          security: [{ OwnerSession: [] }],
          parameters: [ID_PATH_PARAM],
          responses: { '200': { description: 'Revoked Mapae with CCIP message ID' } },
        },
      },
      '/api/v1/mapae/{id}/close': {
        post: {
          summary: 'Close mission Mapae and anchor receipt Merkle root on HSK Chain',
          security: [{ ProxyToken: [] }, { OwnerSession: [] }],
          parameters: [ID_PATH_PARAM],
          responses: { '200': { description: 'Closed Mapae with Merkle root' } },
        },
      },
      '/api/v1/scenario/humidifier': {
        post: {
          summary: 'Run end-to-end commercial assistant mission (HTTP 402 lookups + HSP 7-step checkout + cap guard)',
          security: [{ OwnerSession: [] }],
          responses: { '200': { description: 'Mission receipts and updated workspace' } },
        },
      },
      '/api/v1/receipts.csv': {
        get: {
          summary: 'Download formula-safe expense report CSV',
          responses: { '200': { description: 'CSV attachment' } },
        },
      },
    },
  };
}

export function buildAiPluginJson(origin: string) {
  return {
    schema_version: 'v1',
    name_for_human: 'Mapae',
    name_for_model: 'mapae',
    description_for_human: 'Task-scoped payment passes with on-chain spend caps and one-tap revocation for AI assistants',
    description_for_model:
      'Request task-scoped payment mandates, fetch authoritative HSP quotes, settle within budget using scoped mpt_ proxy tokens without handling card or private key credentials, and seal missions with a locally computed receipt Merkle root (on-chain anchoring only when live/wallet-anchored)',
    auth: { type: 'none' },
    api: {
      type: 'openapi',
      url: `${origin}/plugin/openapi.json`,
    },
    mcp: {
      transport: 'streamable-http',
      url: `${origin}/mcp`,
    },
    skill_url: `${origin}/plugin/SKILL.md`,
    logo_url: `${origin}/icon-512.png`,
    contact_email: 'ops@mapae.dev',
    legal_info_url: `${origin}/`,
  };
}
