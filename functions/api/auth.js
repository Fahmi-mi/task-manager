import { ensureSchema, getSession, hashPassword, json, randomToken, requireSession, resetSchemaCache, sessionCookie, verifyPassword } from './_lib.js';

const EMAIL_RE = /^\S+@\S+\.\S+$/;

function isStrongPassword(pw) {
  return typeof pw === 'string' && pw.length >= 10 && /[0-9\W]/.test(pw);
}

async function createSession(request, db, userId, remember = true) {
  const token = randomToken(24);
  const now = Date.now();
  const maxAge = remember ? 30 * 86400 : 86400;
  const expiresAt = now + maxAge * 1000;
  const ua = (request.headers.get('user-agent') || 'Browser').slice(0, 180);
  await db
    .prepare('INSERT INTO sessions (token, user_id, user_agent, created_at, expires_at) VALUES (?, ?, ?, ?, ?)')
    .bind(token, userId, ua, now, expiresAt)
    .run();
  return { token, maxAge };
}

export async function handleMe({ request, env }) {
  if (!env?.DB) return json({ error: 'D1 binding "DB" is not configured' }, 503);
  try {
    await ensureSchema(env.DB);
    const session = await getSession(request, env.DB);
    if (session) return json({ authenticated: true, user: { id: session.user_id, email: session.email, name: session.name } });
    const existing = await env.DB.prepare('SELECT id FROM users LIMIT 1').first();
    return json({ authenticated: false, needsSetup: !existing });
  } catch (err) {
    resetSchemaCache(env.DB);
    return json({ error: err?.message || 'Auth check failed' }, 500);
  }
}

export async function handleSetup({ request, env }) {
  if (!env?.DB) return json({ error: 'D1 binding "DB" is not configured' }, 503);
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Invalid JSON body' }, 400);
  }
  const name = String(body?.name || '').trim();
  const email = String(body?.email || '')
    .trim()
    .toLowerCase();
  const password = String(body?.password || '');
  if (!name) return json({ error: 'Enter your name', field: 'name' }, 400);
  if (!EMAIL_RE.test(email)) return json({ error: 'Enter a valid email address', field: 'email' }, 400);
  if (!isStrongPassword(password)) return json({ error: 'Use at least 10 characters with a number or symbol', field: 'pw' }, 400);

  try {
    await ensureSchema(env.DB);
    const existing = await env.DB.prepare('SELECT id FROM users LIMIT 1').first();
    if (existing) return json({ error: 'Owner account already exists. Please sign in.' }, 409);

    const id = randomToken(12);
    const { hash, salt } = await hashPassword(password);
    await env.DB.prepare('INSERT INTO users (id, email, name, password_hash, salt, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(id, email, name, hash, salt, Date.now())
      .run();

    const { token, maxAge } = await createSession(request, env.DB, id, true);
    return json({ ok: true, user: { id, email, name } }, 201, { 'Set-Cookie': sessionCookie(request, token, maxAge) });
  } catch (err) {
    resetSchemaCache(env.DB);
    return json({ error: err?.message || 'Failed to create account' }, 500);
  }
}

export async function handleLogin({ request, env }) {
  if (!env?.DB) return json({ error: 'D1 binding "DB" is not configured' }, 503);
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Invalid JSON body' }, 400);
  }
  const email = String(body?.email || '')
    .trim()
    .toLowerCase();
  const password = String(body?.password || '');
  const remember = body?.remember !== false;
  if (!EMAIL_RE.test(email)) return json({ error: 'Enter a valid email address', field: 'email' }, 400);
  if (!password) return json({ error: 'Enter your password', field: 'pw' }, 400);

  try {
    await ensureSchema(env.DB);
    const user = await env.DB.prepare('SELECT id, email, name, password_hash, salt FROM users WHERE email = ?').bind(email).first();
    if (!user || !(await verifyPassword(password, user.password_hash, user.salt))) {
      return json({ error: 'Invalid email or password' }, 401);
    }
    const { token, maxAge } = await createSession(request, env.DB, user.id, remember);
    return json({ ok: true, user: { id: user.id, email: user.email, name: user.name } }, 200, {
      'Set-Cookie': sessionCookie(request, token, maxAge),
    });
  } catch (err) {
    resetSchemaCache(env.DB);
    return json({ error: err?.message || 'Sign in failed' }, 500);
  }
}

export async function handleLogout({ request, env }) {
  if (!env?.DB) return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie(request, '', 0) });
  try {
    await ensureSchema(env.DB);
    const session = await getSession(request, env.DB);
    if (session) await env.DB.prepare('DELETE FROM sessions WHERE token = ?').bind(session.token).run();
  } catch {
    /* still clear cookie */
  }
  return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie(request, '', 0) });
}

export async function handlePassword({ request, env }) {
  const gate = await requireSession(request, env);
  if (gate.error) return gate.error;
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Invalid JSON body' }, 400);
  }
  const cur = String(body?.currentPassword || '');
  const next = String(body?.newPassword || '');
  if (!cur) return json({ error: 'Enter your current password', field: 'pwCur' }, 400);
  if (!isStrongPassword(next)) return json({ error: 'Use at least 10 characters with a number or symbol', field: 'pwNew' }, 400);

  const user = await env.DB.prepare('SELECT id, password_hash, salt FROM users WHERE id = ?').bind(gate.session.user_id).first();
  if (!user || !(await verifyPassword(cur, user.password_hash, user.salt))) {
    return json({ error: 'Current password is incorrect', field: 'pwCur' }, 401);
  }
  const { hash, salt } = await hashPassword(next);
  await env.DB.prepare('UPDATE users SET password_hash = ?, salt = ? WHERE id = ?').bind(hash, salt, user.id).run();
  return json({ ok: true });
}

export async function handleSessions({ request, env }) {
  const gate = await requireSession(request, env);
  if (gate.error) return gate.error;
  const { session } = gate;

  if (request.method === 'GET') {
    const res = await env.DB.prepare(
      'SELECT token, user_agent, created_at, expires_at FROM sessions WHERE user_id = ? AND expires_at > ? ORDER BY created_at DESC',
    )
      .bind(session.user_id, Date.now())
      .all();
    const list = (res?.results || []).map(r => ({
      id: r.token.slice(0, 12),
      userAgent: r.user_agent || 'Browser',
      createdAt: r.created_at,
      cur: r.token === session.token,
    }));
    return json({ sessions: list });
  }

  if (request.method === 'DELETE') {
    const url = new URL(request.url);
    const id = url.searchParams.get('id');
    if (id) {
      await env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND substr(token, 1, 12) = ? AND token != ?').bind(session.user_id, id, session.token).run();
    } else {
      await env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND token != ?').bind(session.user_id, session.token).run();
    }
    return json({ ok: true });
  }

  return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET, DELETE' } });
}
