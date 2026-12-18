import test from 'node:test';
import assert from 'node:assert/strict';
import { onRequestGet, onRequestPut } from '../functions/api/state.js';
import worker from '../worker.js';

function fakeD1() {
  const rows = new Map();
  let schemaCreated = false;
  return {
    rows,
    prepare(sql) {
      let params = [];
      const stmt = {
        bind(...args) {
          params = args;
          return stmt;
        },
        async run() {
          if (sql.includes('CREATE TABLE IF NOT EXISTS workspace_state')) {
            schemaCreated = true;
            return { success: true };
          }
          if (sql.includes('INSERT INTO workspace_state')) {
            assert.equal(schemaCreated, true);
            const [id, payload, updated_at] = params;
            rows.set(id, { id, payload, updated_at });
            return { success: true };
          }
          throw new Error(`Unexpected SQL run: ${sql}`);
        },
        async first() {
          if (sql.includes('SELECT payload, updated_at FROM workspace_state')) {
            assert.equal(schemaCreated, true);
            return rows.get(params[0]) || null;
          }
          throw new Error(`Unexpected SQL first: ${sql}`);
        },
      };
      return stmt;
    },
  };
}

test('GET /api/state returns 503 when D1 binding is missing', async () => {
  const res = await onRequestGet({ request: new Request('https://example.com/api/state'), env: {} });
  assert.equal(res.status, 503);
});

test('GET and PUT /api/state round-trip workspace state and scope by Access email', async () => {
  const DB = fakeD1();
  const emptyRes = await onRequestGet({ request: new Request('https://example.com/api/state'), env: { DB } });
  assert.equal(emptyRes.status, 200);
  assert.deepEqual(await emptyRes.json(), { state: null });

  const sample = { data: { tasks: [{ id: 't1', title: 'Deploy' }] }, prefs: { theme: 'dark' }, views: {}, collapsed: true };
  const putRes = await onRequestPut({
    request: new Request('https://example.com/api/state', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'cf-access-authenticated-user-email': 'Fahmi@example.com' },
      body: JSON.stringify(sample),
    }),
    env: { DB },
  });
  assert.equal(putRes.status, 200);
  assert.equal((await putRes.json()).ok, true);

  const otherRes = await onRequestGet({ request: new Request('https://example.com/api/state'), env: { DB } });
  assert.deepEqual(await otherRes.json(), { state: null });

  const userRes = await onRequestGet({
    request: new Request('https://example.com/api/state', {
      headers: { 'cf-access-authenticated-user-email': 'fahmi@example.com' },
    }),
    env: { DB },
  });
  const body = await userRes.json();
  assert.deepEqual(body.state, sample);
});

test('PUT /api/state rejects invalid JSON and invalid payload', async () => {
  const DB = fakeD1();
  const badJson = await onRequestPut({
    request: new Request('https://example.com/api/state', { method: 'PUT', body: '{bad' }),
    env: { DB },
  });
  assert.equal(badJson.status, 400);

  const badShape = await onRequestPut({
    request: new Request('https://example.com/api/state', { method: 'PUT', body: JSON.stringify({ data: {} }) }),
    env: { DB },
  });
  assert.equal(badShape.status, 400);
});

test('loadRemote hydrates store from /api/state and falls back when unavailable', async () => {
  const origDocument = globalThis.document;
  const origFetch = globalThis.fetch;
  globalThis.document = { querySelectorAll: () => [] };
  const { S, loadRemote } = await import('../src/core/store.js');
  try {
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          state: { data: { tasks: [{ id: 'remote-1', title: 'Synced' }] }, prefs: { theme: 'dark' }, views: { p1: 'board' }, collapsed: true },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    const ok = await loadRemote();
    assert.equal(ok, true);
    assert.equal(S.data.tasks[0].id, 'remote-1');
    assert.equal(S.prefs.theme, 'dark');
    assert.equal(S.ui.collapsed, true);

    globalThis.fetch = async () => new Response('Not Found', { status: 404 });
    const missing = await loadRemote();
    assert.equal(missing, false);
    assert.equal(S.data.tasks[0].id, 'remote-1');
  } finally {
    globalThis.fetch = origFetch;
    globalThis.document = origDocument;
  }
});

test('worker routes /api/state to D1 handlers and falls back to ASSETS', async () => {
  const DB = fakeD1();
  let assetCalls = 0;
  const ASSETS = {
    async fetch(req) {
      assetCalls += 1;
      return new Response(`asset:${new URL(req.url).pathname}`, { status: 200 });
    },
  };

  const apiGet = await worker.fetch(new Request('https://example.com/api/state'), { DB, ASSETS });
  assert.equal(apiGet.status, 200);
  assert.deepEqual(await apiGet.json(), { state: null });

  const badMethod = await worker.fetch(new Request('https://example.com/api/state', { method: 'DELETE' }), { DB, ASSETS });
  assert.equal(badMethod.status, 405);

  const staticRes = await worker.fetch(new Request('https://example.com/index.html'), { DB, ASSETS });
  assert.equal(staticRes.status, 200);
  assert.equal(await staticRes.text(), 'asset:/index.html');
  assert.equal(assetCalls, 1);
});
