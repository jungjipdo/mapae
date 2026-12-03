#!/usr/bin/env node
/**
 * mapae-mcp — Zero-key local stdio MCP shim.
 * Proxies JSON-RPC 2.0 lines over stdin/stdout to MAPAE_MCP_URL (Remote Streamable HTTP MCP).
 * Hardened for MCP 2025-03-26: timeout, JSON + SSE text/event-stream parsing, 202/204 notification silence,
 * and strict JSON-RPC id preservation on transport/parse errors.
 */
import readline from 'node:readline';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ENDPOINT = process.env.MAPAE_MCP_URL || 'https://mapae.web-three.net/mcp';
const TIMEOUT_MS = Number(process.env.MAPAE_MCP_TIMEOUT_MS || 15_000);

function parseSseMessages(text) {
  const blocks = text.split(/\r?\n\r?\n/);
  const messages = [];
  for (const block of blocks) {
    const dataLines = block
      .split(/\r?\n/)
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).replace(/^ /, ''));
    if (dataLines.length === 0) continue;
    const joined = dataLines.join('\n').trim();
    if (!joined) continue;
    messages.push(JSON.parse(joined));
  }
  return messages;
}

export async function forwardRpc(payload, endpoint = ENDPOINT, fetchImpl = fetch) {
  const isBatch = Array.isArray(payload);
  const isNotification = isBatch
    ? payload.length > 0 && payload.every((item) => item?.id === undefined)
    : payload?.id === undefined;
  let res;
  try {
    res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify(payload),
      signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(TIMEOUT_MS) : undefined,
    });
  } catch (err) {
    if (isNotification) return null;
    return {
      jsonrpc: '2.0',
      id: isBatch ? null : (payload?.id ?? null),
      error: {
        code: -32002,
        message: `Mapae Remote MCP transport error: ${err instanceof Error ? err.message : String(err)}`,
      },
    };
  }

  if (isNotification || res.status === 202 || res.status === 204) {
    return null;
  }

  if (!res.ok) {
    return {
      jsonrpc: '2.0',
      id: isBatch ? null : (payload?.id ?? null),
      error: { code: -32001, message: `Mapae Remote MCP HTTP ${res.status}` },
    };
  }

  const contentType = res.headers?.get?.('content-type') || '';
  try {
    if (contentType.includes('text/event-stream')) {
      const text = await res.text();
      const messages = parseSseMessages(text);
      if (messages.length === 0) {
        return {
          jsonrpc: '2.0',
          id: isBatch ? null : (payload?.id ?? null),
          error: { code: -32003, message: 'Empty SSE response from Mapae Remote MCP' },
        };
      }
      if (isBatch) {
        return messages.length === 1 && Array.isArray(messages[0]) ? messages[0] : messages;
      }
      const matching = messages.find((m) => m && m.id === payload?.id);
      return matching ?? messages[messages.length - 1];
    }
    return await res.json();
  } catch (err) {
    return {
      jsonrpc: '2.0',
      id: isBatch ? null : (payload?.id ?? null),
      error: {
        code: -32003,
        message: `Invalid remote response: ${err instanceof Error ? err.message : String(err)}`,
      },
    };
  }
}

function isDirectCliRun() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isDirectCliRun()) {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let parsed = null;
    try {
      parsed = JSON.parse(trimmed);
      const reply = await forwardRpc(parsed);
      if (reply !== null) {
        process.stdout.write(JSON.stringify(reply) + '\n');
      }
    } catch (err) {
      if (parsed && parsed.id === undefined) return;
      process.stdout.write(
        JSON.stringify({
          jsonrpc: '2.0',
          id: parsed?.id ?? null,
          error: { code: -32700, message: err instanceof Error ? err.message : String(err) },
        }) + '\n',
      );
    }
  });
}
