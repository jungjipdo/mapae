import { randomHex } from './crypto.js';

export const WORKSPACE_COOKIE = 'mapae_ws';
export const OWNER_COOKIE = 'mapae_owner';
export const WORKSPACE_ID_RE = /^[a-zA-Z0-9_-]{3,48}$/;
export const OWNER_COOKIE_RE = /^ownc_[a-f0-9]{16,64}$/;
export const INTERNAL_WS_HEADER = 'X-Mapae-Resolved-Workspace';
export const INTERNAL_BOOTSTRAP_OWNER_HEADER = 'X-Mapae-Bootstrap-Owner-Secret';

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
