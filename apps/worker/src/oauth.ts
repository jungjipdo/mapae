/**
 * OAuth 2.1 helpers for the `/mcp/oauth` protected MCP resource
 * (RFC 9728 protected-resource metadata, RFC 8414 AS metadata, RFC 7591 DCR, RFC 7636 PKCE S256, RFC 8707 resource).
 */
import { OAUTH_SCOPE } from './coordinator.js';

export const OAUTH_RESOURCE_PATH = '/mcp/oauth';
export const PROTECTED_RESOURCE_METADATA_PATH = '/.well-known/oauth-protected-resource/mcp/oauth';
export const OAUTH_CSRF_COOKIE = 'mapae_oauth_csrf';
export const PKCE_VERIFIER_RE = /^[A-Za-z0-9\-._~]{43,128}$/;
export const PKCE_CHALLENGE_RE = /^[A-Za-z0-9\-_]{43}$/;

export function oauthResourceUrl(origin: string): string {
  return `${origin}${OAUTH_RESOURCE_PATH}`;
}

export function buildWwwAuthenticate(origin: string): string {
  return `Bearer resource_metadata="${origin}${PROTECTED_RESOURCE_METADATA_PATH}", scope="${OAUTH_SCOPE}"`;
}

export function buildProtectedResourceMetadata(origin: string) {
  return {
    resource: oauthResourceUrl(origin),
    authorization_servers: [origin],
    bearer_methods_supported: ['header'],
    scopes_supported: [OAUTH_SCOPE],
    resource_name: 'Mapae MCP (OAuth 2.1)',
    resource_documentation: `${origin}/plugin/SKILL.md`,
  };
}

export function buildAuthorizationServerMetadata(origin: string) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/oauth/token`,
    registration_endpoint: `${origin}/oauth/register`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    scopes_supported: [OAUTH_SCOPE],
    authorization_response_iss_parameter_supported: true,
  };
}

/**
 * Normalize an RFC 8707 `resource` indicator. ONLY the protected `/mcp/oauth` resource is accepted
 * (the No-Auth `/mcp` endpoint and the bare origin are rejected). Missing → canonical `/mcp/oauth`.
 * Anything else → null (invalid_target).
 */
export function normalizeResource(origin: string, raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined || raw === '') return oauthResourceUrl(origin);
  const trimmed = raw.replace(/\/+$/, '');
  return trimmed === oauthResourceUrl(origin) ? trimmed : null;
}

/**
 * Is a stored token resource acceptable on the given endpoint? Tokens are ONLY ever audience-bound to
 * `${origin}/mcp/oauth` (legacy `/mcp` or bare-origin audiences are rejected everywhere).
 */
export function resourceAllowedFor(origin: string, tokenResource: string, _endpoint: '/mcp' | '/mcp/oauth'): boolean {
  return tokenResource === oauthResourceUrl(origin);
}

/** OAuth 2.1 redirect URI policy: https anywhere, http only on loopback, no fragments, no credentials. */
export function isAllowedRedirectUri(raw: unknown): raw is string {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 2048) return false;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.hash || u.username || u.password) return false;
  if (u.protocol === 'https:') return true;
  if (u.protocol === 'http:') {
    return u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]';
  }
  return false;
}

export function escapeHtml(raw: string): string {
  return raw
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export interface AuthorizeParams {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  state: string;
  resource: string;
  scope: string;
}

export function buildRedirect(redirectUri: string, params: Record<string, string | undefined>): string {
  const u = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') u.searchParams.set(k, v);
  }
  return u.toString();
}

export function renderConsentPage(opts: {
  clientName: string;
  params: AuthorizeParams;
  csrf: string;
  workspaceLabel: string;
  redirectHost: string;
}): string {
  const p = opts.params;
  const hidden = (name: string, value: string) =>
    `<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(value)}">`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Authorize ${escapeHtml(opts.clientName)} · Mapae</title>
<style>
  :root { color-scheme: dark light; }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #0f0e0c; color: #f3eee3;
         font: 15px/1.5 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; padding: 24px; }
  main { width: 100%; max-width: 420px; background: #181613; border: 1px solid #2e2a24; border-radius: 16px; padding: 28px; }
  .brand { display: inline-flex; align-items: center; gap: 9px; letter-spacing: .12em; text-transform: uppercase; font-size: 12px; font-weight: 600; color: #f3eee3; margin: 0 0 18px; }
  .brand svg { display: block; flex-shrink: 0; border-radius: 999px; }
  h1 { font-size: 20px; margin: 0 0 8px; font-weight: 600; }
  p { margin: 0 0 14px; color: #cfc6b4; }
  dl { margin: 18px 0; padding: 14px 16px; background: #12110f; border: 1px solid #2a2620; border-radius: 12px; font-size: 13px; }
  dt { color: #8e8576; } dd { margin: 0 0 8px; word-break: break-all; color: #f3eee3; }
  dd:last-child { margin-bottom: 0; }
  .actions { display: grid; gap: 10px; margin-top: 20px; }
  button { font: inherit; border-radius: 10px; padding: 12px 14px; cursor: pointer; border: 1px solid transparent; }
  .primary { background: #f3eee3; color: #12110f; font-weight: 600; }
  .secondary { background: transparent; color: #cfc6b4; border-color: #3a352d; }
  small { display: block; margin-top: 16px; color: #8e8576; font-size: 12px; }
</style>
</head>
<body>
<main>
  <p class="brand"><svg width="26" height="26" viewBox="0 0 64 64" fill="none" aria-hidden="true"><defs><clipPath id="mc"><circle cx="32" cy="32" r="27"/></clipPath></defs><circle cx="32" cy="32" r="30" fill="#f3eee3"/><g clip-path="url(#mc)"><g transform="translate(2 1)"><path d="M17.6 66 L17 57 L15.5 49 L11.5 46 L16 42 L13 37.5 L18.5 34.5 L16.5 30 L22 28 L20.5 23.5 L25.5 22.5 L24.5 12.5 L29 19 L31.5 11 L34 19.5 C39.5 21.5 44.5 27.5 48.5 35 C50.3 38.6 49.2 43 45.2 43.2 C41.8 43.4 38.8 41 36.6 38.4 C34.6 44 34.6 50.5 36.5 57 L37.4 66 Z" fill="#181613"/><circle cx="34.6" cy="27" r="1.9" fill="#f3eee3"/><circle cx="46" cy="39.2" r="1.2" fill="#f3eee3"/></g></g></svg>Mapae</p>
  <h1>Link ${escapeHtml(opts.clientName)} to your Mapae workspace</h1>
  <p>This assistant will be able to request scoped, capped payment passes. Every pass still needs your out-of-band approval, and no wallet key ever leaves the Mapae signer.</p>
  <dl>
    <dt>Workspace</dt><dd>${escapeHtml(opts.workspaceLabel)}</dd>
    <dt>Scope</dt><dd>${escapeHtml(p.scope)}</dd>
    <dt>Resource</dt><dd>${escapeHtml(p.resource)}</dd>
    <dt>Returns to</dt><dd>${escapeHtml(opts.redirectHost)}</dd>
  </dl>
  <form method="post" action="/oauth/authorize/approve">
    ${hidden('csrf_token', opts.csrf)}
    ${hidden('client_id', p.clientId)}
    ${hidden('redirect_uri', p.redirectUri)}
    ${hidden('code_challenge', p.codeChallenge)}
    ${hidden('code_challenge_method', p.codeChallengeMethod)}
    ${hidden('state', p.state)}
    ${hidden('resource', p.resource)}
    ${hidden('scope', p.scope)}
    <div class="actions">
      <button class="primary" type="submit" name="action" value="approve">Authorize &amp; Link My Mapae Workspace</button>
      <button class="secondary" type="submit" name="action" value="deny">Cancel</button>
    </div>
  </form>
  <small>OAuth 2.1 · PKCE S256 · Access tokens expire after 1 hour and refresh tokens rotate on every use.</small>
</main>
</body>
</html>`;
}

export function renderOAuthErrorPage(message: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Mapae · Authorization error</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0f0e0c;color:#f3eee3;font:15px/1.5 system-ui,sans-serif;padding:24px}main{max-width:420px;background:#181613;border:1px solid #2e2a24;border-radius:16px;padding:28px}h1{font-size:18px;margin:0 0 8px}p{color:#cfc6b4;margin:0}</style></head>
<body><main><h1>Authorization request rejected</h1><p>${escapeHtml(message)}</p></main></body></html>`;
}

export const CONSENT_SECURITY_HEADERS: Record<string, string> = {
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
};
