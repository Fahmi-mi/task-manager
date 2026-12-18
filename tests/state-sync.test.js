import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';
import worker from '../worker.js';

function fakeD1() {
  const users = new Map();
  const sessions = new Map();
  const states = new Map();
  const created = new Set();

  return {
    users,
    sessions,
    states,
    prepare(sql) {
      let params = [];
      const stmt = {
        bind(...args) {
          params = args;
          return stmt;
        },
        async run() {
          if (sql.includes('CREATE TABLE IF NOT EXISTS users')) {
            created.add('users');
            return { success: true };
          }
          if (sql.includes('CREATE TABLE IF NOT EXISTS sessions')) {
            created.add('sessions');
            return { success: true };
          }
          if (sql.includes('CREATE TABLE IF NOT EXISTS workspace_state')) {
            created.add('workspace_state');
            return { success: true };
          }
          if (sql.includes('INSERT INTO users')) {
            assert.equal(created.has('users'), true);
            const [id, email, name, password_hash, salt, created_at] = params;
            users.set(id, { id, email, name, password_hash, salt, created_at });
            return { success: true };
          }
          if (sql.includes('UPDATE users SET password_hash')) {
            const [password_hash, salt, id] = params;
            const u = users.get(id);
            if (u) Object.assign(u, { password_hash, salt });
            return { success: true };
          }
          if (sql.includes('INSERT INTO sessions')) {
            assert.equal(created.has('sessions'), true);
            const [token, user_id, user_agent, created_at, expires_at] = params;
            sessions.set(token, { token, user_id, user_agent, created_at, expires_at });
            return { success: true };
          }
          if (sql.includes('DELETE FROM sessions WHERE token = ?')) {
            sessions.delete(params[0]);
            return { success: true };
          }
          if (sql.includes('DELETE FROM sessions WHERE user_id = ? AND substr(token, 1, 12) = ? AND token != ?')) {
            const [uid, prefix, cur] = params;
            for (const [k, v] of sessions) {
              if (v.user_id === uid && k.startsWith(prefix) && k !== cur) sessions.delete(k);
            }
            return { success: true };
          }
          if (sql.includes('DELETE FROM sessions WHERE user_id = ? AND token != ?')) {
            const [uid, cur] = params;
            for (const [k, v] of sessions) {
              if (v.user_id === uid && k !== cur) sessions.delete(k);
            }
            return { success: true };
          }
          if (sql.includes('INSERT INTO workspace_state')) {
            assert.equal(created.has('workspace_state'), true);
            const [id, payload, updated_at] = params;
            states.set(id, { id, payload, updated_at });
            return { success: true };
          }
          throw new Error(`Unexpected SQL run: ${sql}`);
        },
        async first() {
          if (sql.includes('SELECT id FROM users LIMIT 1')) {
            const first = users.values().next().value;
            return first ? { id: first.id } : null;
          }
          if (sql.includes('SELECT id, email, name, password_hash, salt FROM users WHERE email = ?')) {
            for (const u of users.values()) if (u.email === params[0]) return u;
            return null;
          }
          if (sql.includes('SELECT id, password_hash, salt FROM users WHERE id = ?')) {
            return users.get(params[0]) || null;
          }
          if (sql.includes('FROM sessions s JOIN users u')) {
            const [token, now] = params;
            const s = sessions.get(token);
            if (!s || s.expires_at <= now) return null;
            const u = users.get(s.user_id);
            if (!u) return null;
            return { token: s.token, user_id: s.user_id, expires_at: s.expires_at, email: u.email, name: u.name };
          }
          if (sql.includes('SELECT payload, updated_at FROM workspace_state WHERE id = ?')) {
            return states.get(params[0]) || null;
          }
          throw new Error(`Unexpected SQL first: ${sql}`);
        },
        async all() {
          if (sql.includes('FROM sessions WHERE user_id = ?')) {
            const [uid, now] = params;
            const results = [...sessions.values()].filter(s => s.user_id === uid && s.expires_at > now).sort((a, b) => b.created_at - a.created_at);
            return { results };
          }
          throw new Error(`Unexpected SQL all: ${sql}`);
        },
      };
      return stmt;
    },
  };
}

function cookiePair(res) {
  const raw = res.headers.get('set-cookie') || '';
  return raw.split(';')[0];
}

test('full D1 auth lifecycle: setup, single-owner lock, login, sessions, password change, state protection, logout', async () => {
  const DB = fakeD1();
  const ASSETS = { fetch: async () => new Response('asset', { status: 200 }) };
  const env = { DB, ASSETS };

  // 1. Initially needsSetup = true and /api/state returns 401
  const me0 = await worker.fetch(new Request('https://app.test/api/auth/me'), env);
  assert.deepEqual(await me0.json(), { authenticated: false, needsSetup: true });
  const unauthState = await worker.fetch(new Request('https://app.test/api/state'), env);
  assert.equal(unauthState.status, 401);

  // 2. Weak password rejected
  const weak = await worker.fetch(
    new Request('https://app.test/api/auth/setup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Fahmi', email: 'fahmi@example.com', password: 'short' }),
    }),
    env,
  );
  assert.equal(weak.status, 400);

  // 3. Setup owner account creates hashed password & session cookie
  const setupRes = await worker.fetch(
    new Request('https://app.test/api/auth/setup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'user-agent': 'Laptop Chrome' },
      body: JSON.stringify({ name: 'Fahmi', email: 'Fahmi@example.com', password: 'Password123!' }),
    }),
    env,
  );
  assert.equal(setupRes.status, 201);
  const setupJson = await setupRes.json();
  assert.equal(setupJson.user.email, 'fahmi@example.com');
  const cookie1 = cookiePair(setupRes);
  assert.match(cookie1, /^tm_session=.+/);
  assert.match(setupRes.headers.get('set-cookie'), /HttpOnly/);
  assert.match(setupRes.headers.get('set-cookie'), /Secure/);

  // Stored password is PBKDF2 hash, never plaintext
  const storedUser = DB.users.get(setupJson.user.id);
  assert.notEqual(storedUser.password_hash, 'Password123!');
  assert.equal(storedUser.password_hash.length, 64);

  // 4. Second setup attempt is blocked (409)
  const setup2 = await worker.fetch(
    new Request('https://app.test/api/auth/setup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Other', email: 'other@example.com', password: 'Password123!' }),
    }),
    env,
  );
  assert.equal(setup2.status, 409);

  // 5. Authenticated /api/state read & write works
  const emptyStateRes = await worker.fetch(new Request('https://app.test/api/state', { headers: { cookie: cookie1 } }), env);
  assert.deepEqual(await emptyStateRes.json(), { state: null });

  const sample = { data: { tasks: [{ id: 't1', title: 'Real task' }] }, prefs: { theme: 'dark' }, views: {}, collapsed: true };
  const putRes = await worker.fetch(
    new Request('https://app.test/api/state', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', cookie: cookie1 },
      body: JSON.stringify(sample),
    }),
    env,
  );
  assert.equal(putRes.status, 200);

  const gotState = await worker.fetch(new Request('https://app.test/api/state', { headers: { cookie: cookie1 } }), env);
  assert.deepEqual((await gotState.json()).state, sample);

  // 6. Login from second device + wrong password rejected
  const badLogin = await worker.fetch(
    new Request('https://app.test/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'fahmi@example.com', password: 'WrongPassword1!' }),
    }),
    env,
  );
  assert.equal(badLogin.status, 401);

  const login2 = await worker.fetch(
    new Request('https://app.test/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'user-agent': 'iPhone Safari' },
      body: JSON.stringify({ email: 'fahmi@example.com', password: 'Password123!' }),
    }),
    env,
  );
  assert.equal(login2.status, 200);
  const cookie2 = cookiePair(login2);

  // 7. Sessions list & revoke other session
  const sessRes = await worker.fetch(new Request('https://app.test/api/auth/sessions', { headers: { cookie: cookie2 } }), env);
  const sessJson = await sessRes.json();
  assert.equal(sessJson.sessions.length, 2);
  const otherSess = sessJson.sessions.find(s => !s.cur);
  assert.ok(otherSess);

  const revRes = await worker.fetch(
    new Request(`https://app.test/api/auth/sessions?id=${otherSess.id}`, { method: 'DELETE', headers: { cookie: cookie2 } }),
    env,
  );
  assert.equal(revRes.status, 200);

  // Revoked cookie1 can no longer access /api/state
  const revokedState = await worker.fetch(new Request('https://app.test/api/state', { headers: { cookie: cookie1 } }), env);
  assert.equal(revokedState.status, 401);

  // 8. Password change rejects wrong current password, updates hash, and works on login
  const badPw = await worker.fetch(
    new Request('https://app.test/api/auth/password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie: cookie2 },
      body: JSON.stringify({ currentPassword: 'Wrong1234!', newPassword: 'NewPassword123!' }),
    }),
    env,
  );
  assert.equal(badPw.status, 401);

  const okPw = await worker.fetch(
    new Request('https://app.test/api/auth/password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie: cookie2 },
      body: JSON.stringify({ currentPassword: 'Password123!', newPassword: 'NewPassword123!' }),
    }),
    env,
  );
  assert.equal(okPw.status, 200);

  // 9. Logout clears session
  const logoutRes = await worker.fetch(new Request('https://app.test/api/auth/logout', { method: 'POST', headers: { cookie: cookie2 } }), env);
  assert.equal(logoutRes.status, 200);
  assert.match(logoutRes.headers.get('set-cookie'), /Max-Age=0/);
  const afterLogout = await worker.fetch(new Request('https://app.test/api/state', { headers: { cookie: cookie2 } }), env);
  assert.equal(afterLogout.status, 401);
});

test('UI & store work with zero seed data, Task Manager branding, normal login only, and task creation on empty workspace', async () => {
  const origDocument = globalThis.document;
  const origWindow = globalThis.window;
  const origFetch = globalThis.fetch;
  const origAddEventListener = globalThis.addEventListener;
  const origMatchMedia = globalThis.matchMedia;
  const origCSS = globalThis.CSS;
  const origLocation = globalThis.location;

  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === 'virtual:icons') return { shortCircuit: true, url: 'virtual:icons' };
      return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
      if (url === 'virtual:icons') return { shortCircuit: true, format: 'module', source: 'export const ICONS = {};' };
      return nextLoad(url, context);
    },
  });

  const domBoxes = { '#app': { innerHTML: '' }, '#layer': { innerHTML: '' }, '#toasts': { appendChild() {} } };
  globalThis.document = {
    querySelectorAll: () => [],
    querySelector: s => domBoxes[s] || null,
    getElementById: () => null,
    createElement: () => ({ className: '', setAttribute() {}, querySelector: () => ({}), innerHTML: '' }),
    documentElement: { removeAttribute() {}, setAttribute() {} },
    body: { appendChild() {} },
    addEventListener() {},
  };
  globalThis.window = { matchMedia: () => ({ matches: false }), addEventListener() {}, dispatchEvent() {} };
  globalThis.addEventListener = () => {};
  globalThis.matchMedia = () => ({ matches: false });
  globalThis.CSS = { escape: s => s };
  globalThis.location = { origin: 'https://app.test', hash: '' };

  try {
    const store = await import('../src/core/store.js');
    const { LOGO } = await import('../src/core/icons.js');
    const { renderAuth } = await import('../src/pages/auth.js');
    const { pageHome } = await import('../src/pages/home.js');
    const { pageOverview } = await import('../src/pages/overview.js');
    const { pageProjects } = await import('../src/pages/projects.js');
    const { pageTasks } = await import('../src/pages/tasks.js');
    const { pageMyTasks } = await import('../src/pages/my-tasks.js');
    const { pageInbox } = await import('../src/pages/inbox.js');
    const { pageNotifications } = await import('../src/pages/notifications.js');
    const { pageFavorites } = await import('../src/pages/favorites.js');
    const { pageActivity } = await import('../src/pages/activity.js');
    const { pageSearch } = await import('../src/pages/search.js');
    const { pageWsCalendar } = await import('../src/views/calendar.js');
    const { pageWsTimeline } = await import('../src/views/timeline.js');
    const { SET_NAV, pageSettings } = await import('../src/pages/settings.js');
    const { renderSidebar, renderTopbar, renderBottomNav } = await import('../src/shell/layout.js');
    const { pageProject, PTABS } = await import('../src/pages/project.js');
    const { commands } = await import('../src/overlays/palette.js');
    const { A, createProject, createTask } = await import('../src/actions/actions.js');

    // Empty workspace starts clean without demo seed data
    store.resetStore({ id: 'u1', name: 'Fahmi', email: 'fahmi@example.com' });
    assert.equal(store.D().projects.length, 0);
    assert.equal(store.D().tasks.length, 0);
    assert.equal(store.D().ws.name, 'Task Manager');

    // Auth renders normal setup/login only, branded as Task Manager without checkmark SVG
    assert.match(LOGO(), /Task Manager/);
    assert.doesNotMatch(LOGO(), /<svg/i);
    store.S.ui.auth = 'setup';
    const setupHtml = renderAuth();
    assert.match(setupHtml, /Task Manager/);
    assert.doesNotMatch(setupHtml, /Gr8r|Google|Microsoft|Apple/i);

    store.S.ui.auth = 'login';
    const loginHtml = renderAuth();
    assert.match(loginHtml, /Sign in to Task Manager/);
    assert.doesNotMatch(loginHtml, /Gr8r|Google|Microsoft|Apple/i);

    // Every page renders cleanly on an empty workspace (0 projects, 0 tasks)
    store.S.ui.auth = null;
    for (const fn of [
      pageHome,
      pageOverview,
      pageProjects,
      pageTasks,
      pageMyTasks,
      pageInbox,
      pageNotifications,
      pageFavorites,
      pageActivity,
      pageSearch,
      pageWsCalendar,
      pageWsTimeline,
      renderSidebar,
      renderTopbar,
      renderBottomNav,
      commands,
    ]) {
      const out = fn();
      assert.ok(out !== undefined);
    }

    // All Settings sections render cleanly without Billing or 2FA
    const navKeys = SET_NAV.flatMap(g => g[1].map(x => x[0]));
    assert.equal(navKeys.includes('plan'), false);
    assert.equal(navKeys.includes('2fa'), false);
    for (const sec of navKeys) {
      store.S.ui.params = { sec };
      const html = pageSettings();
      assert.ok(html.length > 0);
    }

    // Opening newTask modal & creating a task with 0 projects auto-creates Personal project without crashing
    A.newTask({});
    assert.equal(store.S.ui.modals.length, 1);
    const created = createTask({ title: 'First personal task' });
    assert.equal(created.key, 'PER-201');
    assert.equal(store.D().projects.length, 1);
    assert.equal(store.D().projects[0].name, 'Personal');
    assert.match(pageHome(), /First personal task/);
    assert.match(pageTasks(), /First personal task/);
    assert.match(pageProjects(), /Personal/);

    // Every project view tab renders cleanly on the newly created project
    const p2 = createProject({ name: 'Work', desc: 'Work project', icon: 'code', color: 'blue', team: '', lead: 'm1', due: '2026-12-31' }, 'software');
    assert.ok(p2.id);
    for (const [tab] of PTABS) {
      store.S.ui.params = { id: p2.id, tab };
      assert.ok(pageProject().length > 0);
    }
    await new Promise(r => setTimeout(r, 50));

    // loadRemote initializes D1 when server returns { state: null }
    let putCalled = false;
    globalThis.fetch = async (_url, init) => {
      if (init?.method === 'PUT') {
        putCalled = true;
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response(JSON.stringify({ state: null }), { status: 200 });
    };
    const synced = await store.loadRemote({ id: 'u1', name: 'Fahmi', email: 'fahmi@example.com' });
    assert.equal(synced, true);
    assert.equal(putCalled, true);
    assert.equal(store.D().tasks.length, 0);

    // saveRemote toggles syncError on 500 and clears it on recovery
    globalThis.fetch = async () => new Response('Server error', { status: 500 });
    assert.equal(await store.saveRemote(), false);
    assert.equal(store.S.ui.syncError, true);

    globalThis.fetch = async () => new Response(JSON.stringify({ ok: true }), { status: 200 });
    assert.equal(await store.saveRemote(), true);
    assert.equal(store.S.ui.syncError, false);
  } finally {
    globalThis.fetch = origFetch;
    globalThis.document = origDocument;
    globalThis.window = origWindow;
    globalThis.addEventListener = origAddEventListener;
    globalThis.matchMedia = origMatchMedia;
    globalThis.CSS = origCSS;
    globalThis.location = origLocation;
  }
});

test('every data-a, data-in, data-submit, and data-key-* in src has a registered handler', () => {
  const files = [];
  const walk = d => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (p.endsWith('.js')) files.push(p);
    }
  };
  walk(new URL('../src', import.meta.url).pathname);
  const defs = { A: new Set(), IN: new Set(), KEY: new Set() };
  const refs = { A: [], IN: [], SUB: [], KEY: [] };
  for (const f of files) {
    const s = fs.readFileSync(f, 'utf8');
    for (const m of s.matchAll(/\b(A|IN|KEY)\.([A-Za-z0-9_]+)\s*=/g)) defs[m[1]].add(m[2]);
    for (const m of s.matchAll(/data-a="([A-Za-z0-9_]+)"/g)) refs.A.push([m[1], f]);
    for (const m of s.matchAll(/data-in="([A-Za-z0-9_]+)"/g)) refs.IN.push([m[1], f]);
    for (const m of s.matchAll(/data-submit="([A-Za-z0-9_]+)"/g)) refs.SUB.push([m[1], f]);
    for (const m of s.matchAll(/data-key-[a-z-]+="([A-Za-z0-9_]+)"/g)) refs.KEY.push([m[1], f]);
  }
  const missing = [
    ...refs.A.filter(([n]) => !defs.A.has(n)).map(([n, f]) => `A.${n} in ${path.basename(f)}`),
    ...refs.IN.filter(([n]) => !defs.IN.has(n)).map(([n, f]) => `IN.${n} in ${path.basename(f)}`),
    ...refs.SUB.filter(([n]) => !defs.A.has(n)).map(([n, f]) => `submit A.${n} in ${path.basename(f)}`),
    ...refs.KEY.filter(([n]) => !defs.KEY.has(n)).map(([n, f]) => `KEY.${n} in ${path.basename(f)}`),
  ];
  assert.deepEqual(missing, []);
});
