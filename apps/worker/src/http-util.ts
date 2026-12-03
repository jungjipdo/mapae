import { randomHex } from './crypto.js';

export const WORKSPACE_COOKIE = 'mapae_ws';
export const OWNER_COOKIE = 'mapae_owner';
export const WORKSPACE_ID_RE = /^[a-zA-Z0-9_-]{3,48}$/;
export const OWNER_COOKIE_RE = /^ownc_[a-f0-9]{16,64}$/;
export const INTERNAL_WS_HEADER = 'X-Mapae-Resolved-Workspace';
export const INTERNAL_BOOTSTRAP_OWNER_HEADER = 'X-Mapae-Bootstrap-Owner-Secret';
/** Gateway-only signal (stripped from every external request) that a wallet SIWE signature was verified. */
export const INTERNAL_MARK_SIWE_HEADER = 'X-Mapae-Internal-Mark-Siwe';

export function parseCookie(header: string | null | undefined, name: string, pattern: RegExp): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === name) {
      try {
        const val = decodeURIComponent(rest.join('=').trim());
        return pattern.test(val) ? val : null;
      } catch {
        return null;
      }
    }
  }
  return null;
}

export function freshWorkspaceIdentity(): { workspaceId: string; bootstrapOwnerSecret: string } {
  return {
    workspaceId: `ws_${randomHex(8)}`,
    bootstrapOwnerSecret: `ownc_${randomHex(16)}`,
  };
}

/**
 * Legacy workspace routing (?ws= → X-Mapae-Workspace → mapae_ws cookie → default).
 * `allowBootstrap` routes cookie-less browser callers to a freshly minted owner workspace
 * (used by owner session bootstrap, CIBA approval decisions, and OAuth consent).
 */
export function resolveWorkspaceRouting(
  request: Request,
  opts?: { allowBootstrap?: boolean },
): {
  workspaceId: string;
  bootstrapOwnerSecret?: string;
} {
  const url = new URL(request.url);
  const queryWs = url.searchParams.get('ws');
  if (queryWs && WORKSPACE_ID_RE.test(queryWs)) {
    return { workspaceId: queryWs };
  }
  const headerWs = request.headers.get('X-Mapae-Workspace');
  if (headerWs && WORKSPACE_ID_RE.test(headerWs)) {
    return { workspaceId: headerWs };
  }

  const isOwnerSessionPost = request.method === 'POST' && url.pathname === '/api/v1/owner/session';
  if (isOwnerSessionPost && url.searchParams.get('fresh') === '1') {
    return freshWorkspaceIdentity();
  }

  const cookieWs = parseCookie(request.headers.get('Cookie'), WORKSPACE_COOKIE, WORKSPACE_ID_RE);
  if (cookieWs) {
    return { workspaceId: cookieWs };
  }

  if (isOwnerSessionPost || opts?.allowBootstrap) {
    return freshWorkspaceIdentity();
  }

  return { workspaceId: 'default' };
}

export function withOwnerWorkspaceCookies(
  response: Response,
  request: Request,
  workspaceId: string,
  ownerCookieSecret: string,
): Response {
  const url = new URL(request.url);
  const secure = url.protocol === 'https:' ? '; Secure' : '';
  const headers = new Headers(response.headers);
  headers.append(
    'Set-Cookie',
    `${WORKSPACE_COOKIE}=${encodeURIComponent(workspaceId)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800${secure}`,
  );
  headers.append(
    'Set-Cookie',
    `${OWNER_COOKIE}=${encodeURIComponent(ownerCookieSecret)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800${secure}`,
  );
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export function resolveOrigin(reqUrl: string): string {
  try {
    return new URL(reqUrl).origin;
  } catch {
    return 'http://127.0.0.1:8787';
  }
}

export function parseBearer(header: string | null | undefined): string | null {
  if (!header) return null;
  const m = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return m ? m[1] : null;
}

/** Baseline security headers applied to EVERY dynamic and static response. */
export function securityHeadersFor(requestUrl: string): Record<string, string> {
  const headers: Record<string, string> = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'X-Frame-Options': 'DENY',
  };
  try {
    if (new URL(requestUrl).protocol === 'https:') {
      headers['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains';
    }
  } catch {
    // ignore malformed URLs
  }
  return headers;
}

/**
 * Return a response carrying the baseline security headers. Existing values set by a route (e.g. the
 * stricter consent-page `Referrer-Policy: no-referrer`) are preserved. Always copies headers so immutable
 * upstream (Durable Object / ASSETS) responses are handled safely.
 */
export function withSecurityHeaders(response: Response, requestUrl: string): Response {
  if (response.status === 101) return response;
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(securityHeadersFor(requestUrl))) {
    if (!headers.has(k)) headers.set(k, v);
  }
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

/** Best-effort client IP for rate limiting (Cloudflare edge header first). Null when unknown (local/tests). */
export function clientIpFor(request: Request): string | null {
  const cf = request.headers.get('CF-Connecting-IP');
  if (cf && cf.trim()) return cf.trim().slice(0, 64);
  const xff = request.headers.get('X-Forwarded-For');
  if (xff) {
    const first = xff.split(',')[0]?.trim();
    if (first) return first.slice(0, 64);
  }
  return null;
}
