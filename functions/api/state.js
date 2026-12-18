import { json, requireSession, resetSchemaCache } from './_lib.js';

function isValidState(s) {
  return Boolean(s && typeof s === 'object' && s.data && Array.isArray(s.data.tasks));
}

export async function onRequestGet({ request, env }) {
  let gate;
  try {
    gate = await requireSession(request, env);
  } catch (err) {
    resetSchemaCache(env?.DB);
    return json({ error: err?.message || 'Failed to verify session' }, 500);
  }
  if (gate.error) return gate.error;

  try {
    const row = await env.DB.prepare('SELECT payload, updated_at FROM workspace_state WHERE id = ?').bind(gate.session.user_id).first();
    if (!row) return json({ state: null });
    return json({ state: JSON.parse(row.payload), updatedAt: row.updated_at });
  } catch (err) {
    resetSchemaCache(env.DB);
    return json({ error: err?.message || 'Failed to read workspace state' }, 500);
  }
}

export async function onRequestPut({ request, env }) {
  let gate;
  try {
    gate = await requireSession(request, env);
  } catch (err) {
    resetSchemaCache(env?.DB);
    return json({ error: err?.message || 'Failed to verify session' }, 500);
  }
  if (gate.error) return gate.error;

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
    await env.DB.prepare(
      'INSERT INTO workspace_state (id, payload, updated_at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at',
    )
      .bind(gate.session.user_id, payload, updatedAt)
      .run();
    return json({ ok: true, updatedAt });
  } catch (err) {
    resetSchemaCache(env.DB);
    return json({ error: err?.message || 'Failed to save workspace state' }, 500);
  }
}
