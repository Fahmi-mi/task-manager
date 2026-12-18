import { handleLogin, handleLogout, handleMe, handlePassword, handleSessions, handleSetup } from './functions/api/auth.js';
import { onRequestGet, onRequestPut } from './functions/api/state.js';

const methodNotAllowed = allow => new Response('Method Not Allowed', { status: 405, headers: { Allow: allow } });

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    const m = request.method;

    if (pathname === '/api/state') {
      if (m === 'GET') return onRequestGet({ request, env });
      if (m === 'PUT') return onRequestPut({ request, env });
      return methodNotAllowed('GET, PUT');
    }
    if (pathname === '/api/auth/me') return m === 'GET' ? handleMe({ request, env }) : methodNotAllowed('GET');
    if (pathname === '/api/auth/setup') return m === 'POST' ? handleSetup({ request, env }) : methodNotAllowed('POST');
    if (pathname === '/api/auth/login') return m === 'POST' ? handleLogin({ request, env }) : methodNotAllowed('POST');
    if (pathname === '/api/auth/logout') return m === 'POST' ? handleLogout({ request, env }) : methodNotAllowed('POST');
    if (pathname === '/api/auth/password') return m === 'POST' ? handlePassword({ request, env }) : methodNotAllowed('POST');
    if (pathname === '/api/auth/sessions') return handleSessions({ request, env });

    return env.ASSETS.fetch(request);
  },
};
