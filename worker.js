import { onRequestGet, onRequestPut } from './functions/api/state.js';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/state') {
      if (request.method === 'GET') return onRequestGet({ request, env });
      if (request.method === 'PUT') return onRequestPut({ request, env });
      return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET, PUT' } });
    }
    return env.ASSETS.fetch(request);
  },
};
