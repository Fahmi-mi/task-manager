/* ---------- ACTIVITY ---------- */
import { dayBucket } from '../core/utils.js';
import { D, S, proj } from '../core/store.js';
import { empty } from '../ui/helpers.js';
import { actHtml } from '../components/task-list.js';

export function pageActivity() {
  const f = S.ui.actFilter || 'all';
  let as = D().activity.filter(a => !a.project || proj(a.project));
  if (f !== 'all')
    as = as.filter(a =>
      f === 'comments'
        ? a.verb.includes('comment') || a.verb.includes('note')
        : f === 'status'
          ? /moved|completed|reopened/.test(a.verb)
          : f === 'projects'
            ? a.verb.includes('project')
            : true,
    );
  const b = {};
  as.forEach(a => (b[dayBucket(a.at)] ||= []).push(a));
  return `<div class="page" style="max-width:820px">
    <div class="ph"><div><h1>Activity</h1><p>Everything that's changed across the workspace.</p></div></div>
    <div class="row" style="gap:8px;margin-bottom:6px;flex-wrap:wrap"><div class="seg">${[
      ['all', 'All'],
      ['status', 'Status changes'],
      ['comments', 'Notes'],
      ['projects', 'Projects'],
    ]
      .map(([k, n]) => `<button class="${f === k ? 'on' : ''}" data-a="set" data-k="actFilter" data-v="${k}">${n}</button>`)
      .join('')}</div></div>
    ${
      as.length
        ? Object.entries(b)
            .map(([k, list]) => `<div class="day-h">${k}</div><div class="feed lined">${list.map(a => actHtml(a, { proj: true })).join('')}</div>`)
            .join('')
        : empty('activity', 'No activity yet', 'Changes to tasks and projects will appear here.')
    }
  </div>`;
}
