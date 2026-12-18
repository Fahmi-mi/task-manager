/* ---------- store ---------- */
import { TODAY, diffD, iso, parse, uid } from './utils.js';
import { PCOLORS } from './constants.js';

export const STORE_KEY = 'taskmanager.v1';
export const DEFAULT_PREFS = {
  theme: 'system',
  accent: 'indigo',
  side: 'comfortable',
  density: 'comfortable',
  weekStart: 1,
  dateFmt: 'MMM d',
  tz: '(GMT+07:00) Jakarta',
  motion: 'system',
  home: 'home',
  openTasks: 'drawer',
  name: 'Owner',
  title: '',
};

export function emptyState(user = {}) {
  const name = user.name || 'Owner';
  const email = user.email || '';
  return {
    ws: { name: 'Task Manager', url: 'personal', c: '#1D1C1A', brand: true },
    workspaces: [{ id: 'w1', name: 'Task Manager', c: '#1D1C1A', plan: 'Personal', brand: true }],
    me: 'm1',
    members: [
      {
        id: 'm1',
        name,
        email,
        role: 'Owner',
        team: '',
        title: '',
        c: '#5A67D8',
        status: 'active',
        last: 0,
        tz: '',
      },
    ],
    teams: [],
    projects: [],
    tasks: [],
    comments: [],
    activity: [],
    notifs: [],
    files: [],
    events: [],
    projOrder: [],
    savedViews: [],
    recentSearches: [],
    notifPrefs: {},
  };
}

export function load() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) {
      const j = JSON.parse(raw);
      if (j && j.data && Array.isArray(j.data.tasks)) return j;
    }
  } catch {
    /* storage blocked or corrupt: start empty */
  }
  return null;
}

export const saved = load();
export const S = {
  data: saved?.data || emptyState(),
  prefs: Object.assign({}, DEFAULT_PREFS, saved?.prefs || {}),
  views: saved?.views || {},
  ui: {
    fx: {},
    auth: null,
    authUser: null,
    authApiMissing: false,
    needsSetup: false,
    route: 'home',
    params: {},
    history: [],
    collapsed: !!saved?.collapsed,
    mnav: false,
    expanded: {},
    drawer: null,
    drawerFull: false,
    drawerTab: 'comments',
    modals: [],
    pop: null,
    palette: null,
    loading: false,
    offline: false,
    syncError: false,
    sel: new Set(),
    composer: null,
    editCell: null,
    openTasks: {},
    collapsedGroups: {},
    calDate: iso(TODAY),
    calMode: 'month',
    tlZoom: 'week',
    tlGroup: 'status',
    fileView: 'grid',
    projView: 'grid',
    homeTab: 'upcoming',
    inboxCat: 'all',
    inboxUnread: false,
    inboxSel: null,
    notifFilter: 'all',
    settings: 'appearance',
    searchQ: '',
    searchCat: 'all',
    myView: 'list',
    membersTab: 'members',
    collapsedCols: {},
    errors: {},
    drafts: {},
    sessions: null,
  },
};

export let _saveT;
export let _syncT;

export function snapshot() {
  return { data: S.data, prefs: S.prefs, views: S.views, collapsed: S.ui.collapsed };
}

export function applySnapshot(j) {
  if (!j || !j.data || !Array.isArray(j.data.tasks)) return false;
  S.data = j.data;
  S.prefs = Object.assign({}, DEFAULT_PREFS, j.prefs || {});
  S.views = j.views || {};
  S.ui.collapsed = !!j.collapsed;
  return true;
}

export function resetStore(user = S.ui.authUser || {}) {
  S.data = emptyState(user);
  S.prefs = Object.assign({}, DEFAULT_PREFS, user?.name ? { name: user.name } : {});
  S.views = {};
  S.ui.collapsed = false;
  S.ui.expanded = {};
  S.ui.drawer = null;
  S.ui.sel.clear();
  saveLocal();
}

export function clearLocalCache() {
  try {
    localStorage.removeItem(STORE_KEY);
  } catch {
    /* ignore */
  }
}

function saveLocal() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(snapshot()));
  } catch {
    /* storage full or blocked: keep working in memory */
  }
}

export async function checkAuth() {
  if (typeof fetch !== 'function') return { authenticated: false, apiMissing: true };
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), 4000) : null;
  try {
    const res = await fetch('/api/auth/me', ctrl ? { signal: ctrl.signal } : undefined);
    if (res.status === 404 || res.status === 503) return { authenticated: false, apiMissing: true };
    if (!res.ok) return { authenticated: false };
    return await res.json();
  } catch {
    return { authenticated: false, apiMissing: true };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function saveRemote() {
  if (S.ui.auth || typeof fetch !== 'function') return false;
  try {
    const res = await fetch('/api/state', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(snapshot()),
    });
    if (res.status === 401 && typeof window !== 'undefined') {
      window.dispatchEvent?.(new CustomEvent('tm:unauthorized'));
      return false;
    }
    const nextErr = !res.ok;
    if (S.ui.syncError !== nextErr) {
      S.ui.syncError = nextErr;
      if (typeof window !== 'undefined') window.dispatchEvent?.(new CustomEvent('tm:sync'));
    }
    return res.ok;
  } catch {
    if (!S.ui.syncError) {
      S.ui.syncError = true;
      if (typeof window !== 'undefined') window.dispatchEvent?.(new CustomEvent('tm:sync'));
    }
    return false;
  }
}

export async function loadRemote(user = S.ui.authUser) {
  if (typeof fetch !== 'function') return false;
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), 4000) : null;
  try {
    const res = await fetch('/api/state', ctrl ? { signal: ctrl.signal } : undefined);
    if (res.status === 401) {
      if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('tm:unauthorized'));
      return false;
    }
    if (!res.ok) return false;
    const body = await res.json();
    if (body?.state && applySnapshot(body.state)) {
      if (user?.email && me()) {
        me().email = user.email;
        if (user.name && !me().name) me().name = user.name;
      }
      saveLocal();
      return true;
    }
    if (body && body.state === null) {
      resetStore(user || {});
      await saveRemote();
      return true;
    }
    return false;
  } catch {
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function save() {
  clearTimeout(_saveT);
  _saveT = setTimeout(saveLocal, 150);
  if (!S.ui.auth && !S.ui.offline) {
    clearTimeout(_syncT);
    _syncT = setTimeout(saveRemote, 500);
  }
}

/* ---------- lookups ---------- */
export const D = () => S.data;
export const me = () => D().members.find(m => m.id === D().me);
export const mem = id => D().members.find(m => m.id === id);
export const proj = id => D().projects.find(p => p.id === id);
export const task = id => D().tasks.find(t => t.id === id);
export const pColor = p => PCOLORS[p?.color] || PCOLORS.slate;
export const visibleProjects = () =>
  D()
    .projOrder.map(proj)
    .filter(Boolean)
    .filter(p => !p.archived);
export const canSee = p => Boolean(p) && (!p.private || p.members.includes(D().me));
export const tasksOf = pid => D().tasks.filter(t => t.project === pid && !t.archived);
export const allTasks = () => D().tasks.filter(t => !t.archived && canSee(proj(t.project)));
export const isOver = t => t.due && t.status !== 'done' && diffD(parse(t.due), TODAY) < 0;
export const commentsOf = tid => D().comments.filter(c => c.task === tid);
export function progressOf(pid) {
  const ts = tasksOf(pid);
  if (!ts.length) return 0;
  return Math.round((ts.filter(t => t.status === 'done').length / ts.length) * 100);
}
export function taskProg(t) {
  if (t.status === 'done') return 100;
  if (t.subtasks.length) return Math.round((t.subtasks.filter(s => s.done).length / t.subtasks.length) * 100);
  return { backlog: 0, todo: 5, progress: 45, review: 80 }[t.status] || 0;
}

/* ---------- activity + notification helpers ---------- */
export function logAct(verb, t, extra = '') {
  D().activity.unshift({ id: uid('a'), by: D().me, verb, task: t?.id || null, project: t?.project || null, at: Date.now(), extra });
  if (t) t.updated = Date.now();
}

/* ---------- teams ---------- */
export const NO_TEAM = { id: '', name: 'No team', icon: 'users', c: '#8A867E', desc: '' };
export function teamsList() {
  const d = D();
  if (!d.teams) d.teams = [];
  return d.teams;
}
export function team(id) {
  return teamsList().find(t => t.id === id) || null;
}
export const TM = new Proxy({}, { get: (_, k) => team(k) || NO_TEAM });
