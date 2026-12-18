const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS workspace_state (
  id TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  updated_at INTEGER NOT NULL
)`;

const readyDbs = new WeakSet();

async function ensureSchema(db) {
  if (readyDbs.has(db)) return;
  await db.prepare(SCHEMA_SQL).run();
  readyDbs.add(db);
}

function workspaceId(request) {
  const email = request.headers.get('cf-access-authenticated-user-email');
  return email ? email.trim().toLowerCase() : 'default';
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

function isValidState(s) {
  return Boolean(s && typeof s === 'object' && s.data && Array.isArray(s.data.tasks));
}

export async function onRequestGet({ request, env }) {
  if (!env?.DB) return json({ error: 'D1 binding "DB" is not configured' }, 503);
  try {
    await ensureSchema(env.DB);
    const id = workspaceId(request);
    const row = await env.DB.prepare('SELECT payload, updated_at FROM workspace_state WHERE id = ?').bind(id).first();
    if (!row) return json({ state: null });
    return json({ state: JSON.parse(row.payload), updatedAt: row.updated_at });
  } catch (err) {
    readyDbs.delete(env.DB);
    return json({ error: err?.message || 'Failed to read workspace state' }, 500);
  }
}

export async function onRequestPut({ request, env }) {
  if (!env?.DB) return json({ error: 'D1 binding "DB" is not configured' }, 503);
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Invalid JSON body' }, 400);
  }
  if (!isValidState(body)) return json({ error: 'Invalid workspace payload' }, 400);
  const payload = JSON.stringify({ data: body.data, prefs: body.prefs || {}, views: body.views || {}, collapsed: Boolean(body.collapsed) });
  const updatedAt = Date.now();
  try {
    await ensureSchema(env.DB);
    const id = workspaceId(request);
    await env.DB.prepare(
      'INSERT INTO workspace_state (id, payload, updated_at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at',
    )
      .bind(id, payload, updatedAt)
      .run();
    return json({ ok: true, updatedAt });
  } catch (err) {
    readyDbs.delete(env.DB);
    return json({ error: err?.message || 'Failed to save workspace state' }, 500);
  }
}
