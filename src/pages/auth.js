/* ---------------- AUTH ---------------- */
import { esc } from '../core/utils.js';
import { LOGO, ic } from '../core/icons.js';
import { S } from '../core/store.js';
import { effectiveDark } from '../core/theme.js';
import { strengthMeter } from './settings.js';

export function authShell(inner, topRight = '') {
  return `<div class="auth"><div class="auth-top"><span class="brand">${LOGO(22)}</span><div class="row">${topRight}<button class="ibtn" data-a="toggleDark" data-tip="Toggle theme" aria-label="Toggle theme">${ic(effectiveDark() ? 'sun' : 'moon', 16)}</button></div></div>
    <div class="auth-c">${inner}</div>
    <div class="auth-foot" style="padding:18px;font-size:12px"><span class="faint">Task Manager</span></div></div>`;
}

export const ferr = k => (S.ui.errors[k] ? `<span class="err" id="${k}-err">${ic('circle-alert', 12)}${S.ui.errors[k]}</span>` : '');
export const icls = k => (S.ui.errors[k] ? 'is-error' : '');

export function renderAuth() {
  const s = S.ui.auth;
  const e = S.ui.errors;
  const f = S.ui.af || (S.ui.af = { email: '', name: '' });
  const apiWarn = S.ui.authApiMissing
    ? `<div class="alert warn" role="alert">${ic('triangle-alert', 15)}<span>Auth API is unreachable. Make sure you are running with Cloudflare Workers / D1.</span></div>`
    : '';

  if (s === 'setup') {
    return authShell(
      `<form class="auth-card${S.ui.fx.auth ? ' fx-auth' : ''}" data-submit="doSetup" novalidate>
      <div style="display:flex;justify-content:center">${LOGO(26)}</div>
      <h1>Create your account</h1>
      <p class="sub">Set up your personal Task Manager credentials.</p>
      ${apiWarn}
      ${e.setup ? `<div class="alert danger" role="alert">${ic('circle-alert', 15)}<span>${esc(e.setup)}</span></div>` : ''}
      <div class="field"><label class="label" for="s-name">Name</label><input class="input input-lg ${icls('name')}" id="s-name" value="${esc(f.name)}" autocomplete="name" placeholder="Your name">${ferr('name')}</div>
      <div class="field"><label class="label" for="s-email">Email</label><input class="input input-lg ${icls('email')}" id="s-email" type="email" value="${esc(f.email)}" autocomplete="email" placeholder="you@example.com">${ferr('email')}</div>
      <div class="field"><label class="label" for="s-pw">Password</label><input class="input input-lg ${icls('pw')}" id="s-pw" type="password" data-in="pwStrength" value="${esc(S.ui.pwNew || '')}" autocomplete="new-password">${strengthMeter(S.ui.pwNew || '')}${ferr('pw') || '<span class="hint">At least 10 characters with a number or symbol.</span>'}</div>
      <button class="btn btn-primary btn-lg btn-block" data-a="doSetup" id="setup-btn">Create account</button>
    </form>`,
    );
  }

  return authShell(
    `<form class="auth-card${S.ui.fx.auth ? ' fx-auth' : ''}" data-submit="doLogin" novalidate>
    <div style="display:flex;justify-content:center">${LOGO(26)}</div>
    <h1>Welcome back</h1>
    <p class="sub">Sign in to Task Manager</p>
    ${apiWarn}
    ${e.login ? `<div class="alert danger" role="alert">${ic('circle-alert', 15)}<span>${esc(e.login)}</span></div>` : ''}
    <div class="field"><label class="label" for="l-email">Email</label><input class="input input-lg ${icls('email')}" id="l-email" type="email" value="${esc(f.email)}" autocomplete="email" placeholder="you@example.com" aria-invalid="${!!e.email}" aria-describedby="email-err">${ferr('email')}</div>
    <div class="field"><label class="label" for="l-pw">Password</label>
      <div class="inwrap"><input class="input input-lg ${icls('pw')}" id="l-pw" type="${S.ui.showPw ? 'text' : 'password'}" autocomplete="current-password" style="padding-right:38px" aria-invalid="${!!e.pw}"><button type="button" class="ibtn ibtn-sm" style="position:absolute;right:5px" data-a="toggleShowPw" aria-label="${S.ui.showPw ? 'Hide' : 'Show'} password">${ic(S.ui.showPw ? 'eye-off' : 'eye', 15)}</button></div>${ferr('pw')}</div>
    <label class="row" style="font-size:13px;gap:8px;cursor:pointer"><input type="checkbox" class="check" id="l-rem" checked>Remember me for 30 days</label>
    <button class="btn btn-primary btn-lg btn-block" data-a="doLogin" id="login-btn">Sign in</button>
  </form>`,
  );
}
