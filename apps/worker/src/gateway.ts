/**
 * Edge gateway shared by the production Worker and the Vitest local cluster.
 * Decides WHICH per-workspace MapaeSignerDO handles a request:
 *  - legacy routing (?ws → X-Mapae-Workspace → mapae_ws cookie → default)
 *  - OAuth bearer (`mpo_...`) → bound workspace (`/mcp/oauth` required, `/mcp` optional)
 *  - MCP `tools/call` carrying a `proxyToken` → Coordinator tokenIndex → owning workspace
 *  - CIBA drift decisions → owning workspace
 *  - CIBA approval decisions → the request's bound workspace, or (public `/mcp` requests) the caller's EXISTING
 *    owner workspace. Approval decisions NEVER bootstrap a workspace: the caller must already hold that
 *    workspace's real `mapae_owner` cookie / `X-Mapae-Owner-Session` (pair a new device first).
 *  - OAuth consent → caller's (or fresh) workspace
 * and implements the two flows that must hop workspaces (pairing claim, wallet SIWE verify).
 * Every response carries baseline security headers; anonymous write endpoints are per-IP rate limited.
 */
import { verifyMessage, type Hex } from 'viem';
import {
  COORDINATOR_HEADER,
  CoordinatorError,
  RATE_LIMIT_MAX_WRITES,
  RATE_LIMIT_WINDOW_MS,
  type CoordinatorApi,
} from './coordinator.js';
import {
  clientIpFor,
  freshWorkspaceIdentity,
  INTERNAL_BOOTSTRAP_OWNER_HEADER,
  INTERNAL_MARK_SIWE_HEADER,
  INTERNAL_WS_HEADER,
  OWNER_COOKIE,
  OWNER_COOKIE_RE,
  parseBearer,
  parseCookie,
  resolveWorkspaceRouting,
  WORKSPACE_COOKIE,
  WORKSPACE_ID_RE,
  withOwnerWorkspaceCookies,
  withSecurityHeaders,
} from './http-util.js';
import { MCP_ROUTABLE_TOKEN_TOOLS } from './mcp-server.js';
import { buildWwwAuthenticate, resourceAllowedFor } from './oauth.js';

export interface GatewayDeps {
  coordinator: CoordinatorApi;
  /** Deliver a (sanitized) request to the workspace's Signer DO. */
  forward: (workspaceId: string, request: Request, bootstrapOwnerSecret?: string) => Promise<Response>;
}

const INTERNAL_HEADERS = [
  INTERNAL_WS_HEADER,
  INTERNAL_BOOTSTRAP_OWNER_HEADER,
  INTERNAL_MARK_SIWE_HEADER,
  COORDINATOR_HEADER,
];

export function isDynamicPath(pathname: string): boolean {
  return (
    pathname.startsWith('/api/') ||
    pathname === '/mcp' ||
    pathname.startsWith('/mcp/') ||
    pathname.startsWith('/oauth/') ||
    pathname.startsWith('/merchants/') ||
    pathname.startsWith('/plugin/') ||
    pathname.startsWith('/.well-known/')
  );
}

function sanitize(request: Request, body?: BodyInit | null): Request {
  const headers = new Headers(request.headers);
  for (const h of INTERNAL_HEADERS) headers.delete(h);
  if (body !== undefined) {
    return new Request(request.url, { method: request.method, headers, body });
  }
  return new Request(request, { headers });
}

function jsonError(error: string, status: number, extra?: Record<string, unknown>): Response {
  return Response.json({ error, ...(extra ?? {}) }, { status, headers: { 'Cache-Control': 'no-store' } });
}

function withCookiesIfBootstrapped(
  res: Response,
  request: Request,
  workspaceId: string,
  bootstrapOwnerSecret: string | undefined,
): Response {
  if (bootstrapOwnerSecret && res.status < 400) {
    return withOwnerWorkspaceCookies(res, request, workspaceId, bootstrapOwnerSecret);
  }
  return res;
}

const APPROVAL_DECISION_RE = /^\/api\/v1\/approve\/(req_[a-f0-9]{32})\/decision$/;
const DRIFT_DECISION_RE = /^\/api\/v1\/approve\/drift\/(drift_[a-f0-9]{32})\/decision$/;

/** Anonymous write endpoints guarded by the per-IP sliding-window limiter. */
const RATE_LIMITED_POST_PATHS = new Set([
  // Anonymous owner-workspace creation (cookie-less POST bootstraps a fresh workspace)
  '/api/v1/owner/session',
  '/oauth/register',
  '/api/v1/auth/wallet-siwe/nonce',
  '/api/v1/pair/create',
  '/api/v1/pair/claim',
]);

/**
 * Record `hits` write(s) for the caller IP. Returns a 429 response when over the limit, else null.
 * Requests without a resolvable client IP (local dev / in-process tests) are not limited.
 */
async function enforceRateLimit(rawRequest: Request, deps: GatewayDeps, hits = 1): Promise<Response | null> {
  const ip = clientIpFor(rawRequest);
  if (!ip || hits <= 0) return null;
  for (let i = 0; i < hits; i++) {
    const verdict = await deps.coordinator.hitRateLimit({
      bucket: `write:${ip}`,
      limit: RATE_LIMIT_MAX_WRITES,
      windowMs: RATE_LIMIT_WINDOW_MS,
    });
    if (!verdict.allowed) {
      return Response.json(
        { error: 'RATE_LIMITED', retryAfterSeconds: verdict.retryAfterS },
        { status: 429, headers: { 'Retry-After': String(verdict.retryAfterS), 'Cache-Control': 'no-store' } },
      );
    }
  }
  return null;
}

/** Returns null for non-dynamic paths (caller serves static assets). */
export async function handleGatewayRequest(rawRequest: Request, deps: GatewayDeps): Promise<Response | null> {
  const url = new URL(rawRequest.url);
  if (!isDynamicPath(url.pathname)) return null;
  const res = await routeGatewayRequest(rawRequest, deps, url);
  return withSecurityHeaders(res, rawRequest.url);
}

async function routeGatewayRequest(rawRequest: Request, deps: GatewayDeps, url: URL): Promise<Response> {
  const path = url.pathname;

  if (rawRequest.method === 'POST' && RATE_LIMITED_POST_PATHS.has(path)) {
    const limited = await enforceRateLimit(rawRequest, deps);
    if (limited) return limited;
    // Extra strict per-IP brute-force guard for 6-digit numeric pairing claims (max 20/min)
    if (path === '/api/v1/pair/claim') {
      const ip = clientIpFor(rawRequest);
      if (ip) {
        const verdict = await deps.coordinator.hitRateLimit({
          bucket: `pair_claim:${ip}`,
          limit: 20,
          windowMs: RATE_LIMIT_WINDOW_MS,
        });
        if (!verdict.allowed) {
          return Response.json(
            { error: 'RATE_LIMITED', retryAfterSeconds: verdict.retryAfterS },
            { status: 429, headers: { 'Retry-After': String(verdict.retryAfterS), 'Cache-Control': 'no-store' } },
          );
        }
      }
    }
  }

  if (rawRequest.method === 'POST' && path === '/api/v1/pair/claim') {
    return handlePairClaim(rawRequest, deps);
  }
  if (rawRequest.method === 'POST' && path === '/api/v1/auth/wallet-siwe/verify') {
    return handleSiweVerify(rawRequest, deps);
  }

  if (path === '/mcp' || path === '/mcp/oauth') {
    return handleMcpGateway(rawRequest, deps, path);
  }

  const driftMatch = rawRequest.method === 'POST' ? DRIFT_DECISION_RE.exec(path) : null;
  if (driftMatch) {
    const drift = await deps.coordinator.getDriftRequest({ driftId: driftMatch[1] });
    if (!drift) return jsonError('DRIFT_REQUEST_NOT_FOUND', 404);
    return deps.forward(drift.workspaceId, sanitize(rawRequest));
  }

  const approvalMatch = rawRequest.method === 'POST' ? APPROVAL_DECISION_RE.exec(path) : null;
  if (approvalMatch) {
    const approvalReq = await deps.coordinator.getApprovalRequest({ requestId: approvalMatch[1] });
    if (!approvalReq) return jsonError('APPROVAL_REQUEST_NOT_FOUND', 404);
    // Bound requests (OAuth /mcp/oauth or workspace ?ws=) MUST be decided exclusively by that owning workspace
    // (the workspace DO then requires its own owner credential). Never bootstrap.
    if (approvalReq.sourceWorkspaceId !== 'default') {
      return deps.forward(approvalReq.sourceWorkspaceId, sanitize(rawRequest));
    }
    // Public No-Auth /mcp requests (sourceWorkspaceId === 'default'): ONLY an EXISTING owner workspace may decide.
    // No cookie / unknown workspace → 401 immediately (an agent holding the approval link can never self-approve,
    // and no client-mintable "CSRF" cookie can bootstrap a fresh owner workspace). Forwarding without a bootstrap
    // secret means the DO still verifies the caller's real mapae_owner cookie / X-Mapae-Owner-Session.
    const { workspaceId } = resolveWorkspaceRouting(rawRequest, { allowBootstrap: false });
    if (workspaceId === 'default') {
      return jsonError('OWNER_CREDENTIAL_REQUIRED', 401);
    }
    return deps.forward(workspaceId, sanitize(rawRequest));
  }

  const allowBootstrap = rawRequest.method === 'POST' && path === '/oauth/authorize/approve';
  const { workspaceId, bootstrapOwnerSecret } = resolveWorkspaceRouting(rawRequest, { allowBootstrap });
  const res = await deps.forward(workspaceId, sanitize(rawRequest), bootstrapOwnerSecret);
  return withCookiesIfBootstrapped(res, rawRequest, workspaceId, bootstrapOwnerSecret);
}

// ---------------- MCP routing ----------------

interface RpcItem {
  id?: unknown;
  method?: unknown;
  params?: { name?: unknown; arguments?: Record<string, unknown> };
}

function isMapaeRequestCall(item: unknown): boolean {
  if (!item || typeof item !== 'object') return false;
  const rpc = item as RpcItem;
  return rpc.method === 'tools/call' && rpc.params?.name === 'mapae_request';
}

async function routeRpcItem(item: unknown, deps: GatewayDeps): Promise<string | null> {
  if (!item || typeof item !== 'object') return null;
  const rpc = item as RpcItem;
  if (rpc.method !== 'tools/call') return null;
  const name = typeof rpc.params?.name === 'string' ? rpc.params.name : '';
  const args = rpc.params?.arguments && typeof rpc.params.arguments === 'object' ? rpc.params.arguments : {};
  if (MCP_ROUTABLE_TOKEN_TOOLS.has(name) && typeof args.proxyToken === 'string') {
    const entry = await deps.coordinator.lookupProxyToken({ proxyToken: args.proxyToken });
    if (entry && WORKSPACE_ID_RE.test(entry.workspaceId)) return entry.workspaceId;
  }
  if (name === 'mapae_status' && typeof args.requestId === 'string' && args.requestId.startsWith('req_')) {
    const req = await deps.coordinator.getApprovalRequest({ requestId: args.requestId });
    if (req?.status === 'approved' && req.approvedWorkspaceId) return req.approvedWorkspaceId;
  }
  return null;
}

async function handleMcpGateway(rawRequest: Request, deps: GatewayDeps, path: '/mcp' | '/mcp/oauth'): Promise<Response> {
  const origin = new URL(rawRequest.url).origin;
  let baseWorkspace: string | null = null;

  if (rawRequest.method !== 'OPTIONS') {
    const bearer = parseBearer(rawRequest.headers.get('Authorization'));
    const rec = bearer?.startsWith('mpo_') ? await deps.coordinator.resolveAccessToken({ accessToken: bearer }) : null;
    const valid = rec && resourceAllowedFor(origin, rec.resource, path) ? rec : null;
    if (path === '/mcp/oauth' && !valid) {
      return Response.json(
        { error: 'invalid_token', error_description: 'A valid OAuth 2.1 Bearer access token (mpo_...) is required' },
        { status: 401, headers: { 'WWW-Authenticate': buildWwwAuthenticate(origin), 'Cache-Control': 'no-store' } },
      );
    }
    if (valid) baseWorkspace = valid.workspaceId;
  }

  if (!baseWorkspace) {
    baseWorkspace = resolveWorkspaceRouting(rawRequest).workspaceId;
  }

  if (rawRequest.method !== 'POST') {
    return deps.forward(baseWorkspace, sanitize(rawRequest));
  }

  const text = await rawRequest.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return deps.forward(baseWorkspace, sanitize(rawRequest, text));
  }

  const requestCount = (Array.isArray(parsed) ? parsed : [parsed]).filter(isMapaeRequestCall).length;
  if (requestCount > 0) {
    const limited = await enforceRateLimit(rawRequest, deps, requestCount);
    if (limited) return limited;
  }

  if (!Array.isArray(parsed)) {
    const target = (await routeRpcItem(parsed, deps)) ?? baseWorkspace;
    return deps.forward(target, sanitize(rawRequest, text));
  }

  const targets = await Promise.all(parsed.map(async (item) => (await routeRpcItem(item, deps)) ?? baseWorkspace!));
  if (parsed.length === 0 || targets.every((t) => t === targets[0])) {
    return deps.forward(targets[0] ?? baseWorkspace, sanitize(rawRequest, text));
  }

  // Mixed-workspace JSON-RPC batch: split per item, preserve order, drop notification replies
  const replies: unknown[] = [];
  for (let i = 0; i < parsed.length; i++) {
    const res = await deps.forward(targets[i], sanitize(rawRequest, JSON.stringify(parsed[i])));
    if (res.status === 202 || res.status === 204) continue;
    const body = await res.text();
    if (!body) continue;
    try {
      replies.push(JSON.parse(body));
    } catch {
      replies.push({ jsonrpc: '2.0', id: (parsed[i] as RpcItem)?.id ?? null, error: { code: -32603, message: 'Upstream error' } });
    }
  }
  if (replies.length === 0) return new Response(null, { status: 202 });
  return Response.json(replies, { headers: { 'Cache-Control': 'no-store' } });
}

// ---------------- Workspace snapshot fetch helper ----------------

async function fetchWorkspaceSnapshot(
  deps: GatewayDeps,
  origin: string,
  workspaceId: string,
  ownerCookieSecret: string,
  opts?: { markWalletSiweBound?: boolean; siweAddress?: string },
): Promise<{ ok: boolean; status: number; workspace?: unknown }> {
  const headers: Record<string, string> = { 'X-Mapae-Owner-Key': ownerCookieSecret, 'X-Mapae-Workspace': workspaceId };
  // Internal-only header: built here by the gateway, never forwarded from clients (sanitize() strips it)
  if (opts?.markWalletSiweBound) headers[INTERNAL_MARK_SIWE_HEADER] = opts.siweAddress ?? '1';
  const req = new Request(`${origin}/api/v1/workspace`, { method: 'GET', headers });
  const res = await deps.forward(workspaceId, req, ownerCookieSecret);
  if (!res.ok) return { ok: false, status: res.status };
  const json = (await res.json()) as { workspace?: unknown };
  return { ok: true, status: res.status, workspace: json.workspace };
}

// ---------------- Cross-device pairing claim ----------------

async function handlePairClaim(rawRequest: Request, deps: GatewayDeps): Promise<Response> {
  const origin = new URL(rawRequest.url).origin;
  let body: { code?: unknown };
  try {
    body = (await rawRequest.json()) as { code?: unknown };
  } catch {
    return jsonError('INVALID_JSON', 400);
  }
  if (typeof body.code !== 'string') return jsonError('PAIRING_CODE_REQUIRED', 400);
  let pairing;
  try {
    pairing = await deps.coordinator.claimPairing({ code: body.code });
  } catch (err) {
    const status = err instanceof CoordinatorError ? err.status : 400;
    return jsonError(err instanceof Error ? err.message : 'PAIRING_FAILED', status);
  }
  const snap = await fetchWorkspaceSnapshot(deps, origin, pairing.workspaceId, pairing.ownerCookieSecret);
  if (!snap.ok) return jsonError('PAIRED_WORKSPACE_UNAVAILABLE', 502);
  const res = Response.json(
    { ok: true, workspaceId: pairing.workspaceId, workspace: snap.workspace },
    { headers: { 'Cache-Control': 'no-store' } },
  );
  return withOwnerWorkspaceCookies(res, rawRequest, pairing.workspaceId, pairing.ownerCookieSecret);
}

// ---------------- 1-time wallet SIWE (EIP-191 personal_sign) ----------------

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const SIGNATURE_RE = /^0x[0-9a-fA-F]{130,}$/;

async function handleSiweVerify(rawRequest: Request, deps: GatewayDeps): Promise<Response> {
  const url = new URL(rawRequest.url);
  let body: { address?: unknown; message?: unknown; signature?: unknown; nonce?: unknown };
  try {
    body = (await rawRequest.json()) as typeof body;
  } catch {
    return jsonError('INVALID_JSON', 400);
  }
  const { address, message, signature, nonce } = body;
  if (
    typeof address !== 'string' ||
    !ADDRESS_RE.test(address) ||
    typeof message !== 'string' ||
    message.length > 4096 ||
    typeof signature !== 'string' ||
    !SIGNATURE_RE.test(signature) ||
    typeof nonce !== 'string'
  ) {
    return jsonError('INVALID_SIWE_PAYLOAD', 400);
  }
  // Full EIP-4361 binding: exact host header, signing address, URI, Version, Chain ID, Nonce, and fresh Issued At (±10m)
  const lines = message.split('\n');
  const headerOk = lines[0] === `${url.host} wants you to sign in with your Ethereum account:`;
  const addressOk = (lines[1] ?? '').trim().toLowerCase() === address.toLowerCase();
  const uriLine = lines.find((l) => l.startsWith('URI: '));
  const versionLine = lines.find((l) => l.startsWith('Version: '));
  const chainIdLine = lines.find((l) => l.startsWith('Chain ID: '));
  const nonceLine = lines.find((l) => l.startsWith('Nonce: '));
  const issuedAtLine = lines.find((l) => l.startsWith('Issued At: '));
  const uriOk = uriLine === `URI: ${url.origin}`;
  const versionOk = versionLine === 'Version: 1';
  const chainIdOk = Boolean(chainIdLine && /^Chain ID: \d+$/.test(chainIdLine));
  const nonceOk = nonceLine === `Nonce: ${nonce}`;
  const issuedAtMs = issuedAtLine ? Date.parse(issuedAtLine.slice('Issued At: '.length).trim()) : Number.NaN;
  const issuedAtOk = Number.isFinite(issuedAtMs) && Math.abs(Date.now() - issuedAtMs) <= 10 * 60 * 1000;
  if (!headerOk || !addressOk || !uriOk || !versionOk || !chainIdOk || !nonceOk || !issuedAtOk) {
    return jsonError('SIWE_MESSAGE_BINDING_MISMATCH', 400);
  }

  // Consume the nonce FIRST (single-use even when the signature turns out invalid)
  const consumed = await deps.coordinator.consumeSiweNonce({ nonce });
  if (!consumed) return jsonError('SIWE_NONCE_INVALID_OR_REPLAYED', 410);

  let valid = false;
  try {
    valid = await verifyMessage({ address: address as Hex, message, signature: signature as Hex });
  } catch {
    valid = false;
  }
  if (!valid) return jsonError('SIWE_SIGNATURE_INVALID', 401);

  // Propose the caller's current (verified) owner workspace, else a fresh one
  let proposal = freshWorkspaceIdentity();
  const cookieHeader = rawRequest.headers.get('Cookie');
  const cookieWs = parseCookie(cookieHeader, WORKSPACE_COOKIE, WORKSPACE_ID_RE);
  const cookieOwner = parseCookie(cookieHeader, OWNER_COOKIE, OWNER_COOKIE_RE);
  if (cookieWs && cookieWs !== 'default' && cookieOwner) {
    const probe = await deps.forward(
      cookieWs,
      new Request(`${url.origin}/api/v1/workspace`, { headers: { 'X-Mapae-Owner-Key': cookieOwner } }),
    );
    if (probe.ok) proposal = { workspaceId: cookieWs, bootstrapOwnerSecret: cookieOwner };
  }

  const binding = await deps.coordinator.bindWallet({
    address,
    proposedWorkspaceId: proposal.workspaceId,
    proposedOwnerCookieSecret: proposal.bootstrapOwnerSecret,
  });
  // Signature verified above → mark the bound workspace as wallet-SIWE-bound (may approve public requests)
  const snap = await fetchWorkspaceSnapshot(deps, url.origin, binding.workspaceId, binding.ownerCookieSecret, {
    markWalletSiweBound: true,
    siweAddress: address,
  });
  if (!snap.ok) return jsonError('WALLET_WORKSPACE_UNAVAILABLE', 502);
  const res = Response.json(
    {
      ok: true,
      workspaceId: binding.workspaceId,
      address: binding.address,
      created: binding.created,
      workspace: snap.workspace,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
  return withOwnerWorkspaceCookies(res, rawRequest, binding.workspaceId, binding.ownerCookieSecret);
}
