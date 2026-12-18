/* =====================================================================
   ENTRY: styles, then every module in dependency order (several register
   global listeners or add handlers to the action table when they load), then boot.
   ===================================================================== */
import './styles/index.css';
import './core/utils.js';
import './core/icons.js';
import './core/constants.js';
import './core/store.js';
import './ui/helpers.js';
import './core/theme.js';
import './ui/toast.js';
import './ui/select.js';
import './shell/render.js';
import './shell/layout.js';
import './shell/skeletons.js';
import './shell/view-engine.js';
import './components/task-list.js';
import './pages/home.js';
import './pages/overview.js';
import './pages/my-tasks.js';
import './pages/tasks.js';
import './pages/inbox.js';
import './pages/notifications.js';
import './pages/favorites.js';
import './pages/projects.js';
import './pages/members.js';
import './pages/activity.js';
import './pages/search.js';
import './pages/errors.js';
import './pages/project.js';
import './views/project-overview.js';
import './views/board.js';
import './views/table.js';
import './views/calendar.js';
import './views/timeline.js';
import './views/files.js';
import './overlays/drawer.js';
import './overlays/modals.js';
import './overlays/popovers.js';
import './overlays/context-menu.js';
import './overlays/palette.js';
import './pages/settings.js';
import './pages/auth.js';
import './actions/actions.js';
import './actions/events.js';
import './actions/keyboard.js';
import './actions/drag-drop.js';
import './features/teams.js';
import './features/subtasks.js';
import './features/archive.js';
import './actions/teams.js';
import './actions/subtasks.js';
import './actions/archive.js';
import { D, S, _syncT, checkAuth, loadRemote } from './core/store.js';
import { A } from './actions/actions.js';
import { ROUTE_NAMES, render, go } from './shell/render.js';

window.addEventListener('tm:unauthorized', () => {
  S.ui.authUser = null;
  S.ui.auth = 'login';
  S.ui.errors = { login: 'Your session expired. Please sign in again.' };
  render();
});

window.addEventListener('tm:sync', () => {
  if (!S.ui.auth) render();
});

document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState !== 'visible' || S.ui.auth || _syncT) return;
  if (await loadRemote(S.ui.authUser)) render();
});

(async function init() {
  document.documentElement.lang = 'en';
  if (!document.getElementById('sr-live')) {
    const l = document.createElement('div');
    l.id = 'sr-live';
    l.className = 'sr';
    l.setAttribute('aria-live', 'polite');
    document.body.appendChild(l);
  }
  const auth = await checkAuth();
  if (!auth.authenticated) {
    S.ui.authUser = null;
    S.ui.authApiMissing = !!auth.apiMissing;
    S.ui.needsSetup = !!auth.needsSetup;
    S.ui.auth = auth.needsSetup ? 'setup' : 'login';
    render();
    return;
  }
  S.ui.authUser = auth.user;
  S.ui.authApiMissing = false;
  S.ui.auth = null;
  await loadRemote(auth.user);
  const h = (location.hash || '').slice(1);
  if (h.startsWith('project/')) {
    const id = h.slice(8);
    if (D().projects.some(p => p.id === id)) {
      S.ui.route = 'project';
      S.ui.params = { id, tab: S.prefs.defaultTab || 'board' };
    } else S.ui.route = S.prefs.home || 'home';
  } else if (h.startsWith('task/')) {
    const id = h.slice(5);
    S.ui.route = 'tasks';
    if (D().tasks.some(t => t.id === id)) S.ui.drawer = id;
  } else if (h && ROUTE_NAMES[h]) S.ui.route = h;
  else S.ui.route = S.prefs.home || 'home';
  render();
})();

// Dev-only handle for debugging; stripped from production builds.
if (import.meta.env.DEV) window.__tm = { S, D, A, go, render };
