import test from 'node:test';
import assert from 'node:assert/strict';
import { forwardRpc } from '../bin/mapae-mcp.mjs';

test('forwardRpc relays MCP tools/list cleanly', async () => {
  const mockFetch = async (_url, init) => {
    const parsed = JSON.parse(init.body);
    return {
      ok: true,
      status: 200,
      async json() {
        return { jsonrpc: '2.0', id: parsed.id, result: { tools: [{ name: 'mapae_request' }] } };
      },
    };
  };

  const res = await forwardRpc(
    { jsonrpc: '2.0', id: 7, method: 'tools/list' },
    'https://mapae.pages.dev/mcp',
    mockFetch,
  );
  assert.equal(res.id, 7);
  assert.equal(res.result.tools[0].name, 'mapae_request');
});

test('forwardRpc suppresses output for JSON-RPC notifications (no id)', async () => {
  const mockFetch = async () => ({ ok: true, status: 204, async json() { throw new Error('no body'); } });
  const res = await forwardRpc(
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    'https://mapae.pages.dev/mcp',
    mockFetch,
  );
  assert.equal(res, null);
});

test('forwardRpc preserves JSON-RPC batch arrays with mixed notifications and requests', async () => {
  const mockFetch = async (_url, init) => {
    const batch = JSON.parse(init.body);
    assert.equal(Array.isArray(batch), true);
    return {
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      async json() {
        return [{ jsonrpc: '2.0', id: 42, result: { ok: true } }];
      },
    };
  };
  const res = await forwardRpc(
    [
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 42, method: 'tools/list' },
    ],
    'https://mapae.web-three.net/mcp',
    mockFetch,
  );
  assert.equal(Array.isArray(res), true);
  assert.equal(res[0].id, 42);
});

test('forwardRpc parses multi-line & multi-event SSE text/event-stream responses cleanly', async () => {
  const sseBody = [
    'event: message',
    'data: {"jsonrpc":"2.0","method":"notifications/progress","params":{"progress":50}}',
    '',
    'event: message',
    'data: {"jsonrpc":"2.0",',
    'data: "id":99,"result":{"tools":[{"name":"mapae_pay"}]}}',
    '',
  ].join('\n');

  const mockFetch = async () => ({
    ok: true,
    status: 200,
    headers: new Headers({ 'content-type': 'text/event-stream' }),
    async text() {
      return sseBody;
    },
  });

  const res = await forwardRpc(
    { jsonrpc: '2.0', id: 99, method: 'tools/list' },
    'https://mapae.web-three.net/mcp',
    mockFetch,
  );
  assert.equal(res.id, 99);
  assert.equal(res.result.tools[0].name, 'mapae_pay');
});
