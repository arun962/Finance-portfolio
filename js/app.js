import * as F from './finance.js';
import * as Store from './store.js';
import { ASSET_CLASSES, HOLDING_TYPES, uid } from './store.js';
import { LESSONS, lessonForToday } from './lessons.js';
import * as I from './importers.js';
import * as T from './tasks.js';
import * as L from './ledger.js';
import * as St from './statements.js';
import * as M from './money.js';
import * as A from './audit.js';
import * as N from './navs.js';
import * as An from './analytics.js';
import * as R from './remind.js';
import * as G from './guide.js';
import * as Gn from './gains.js';
import { icon } from './icons.js';
import { parseFolio } from './folio.js';
import { disguise } from './layout.js';
import * as Vault from './vault.js';
import * as Bk from './backup.js';
import * as Rp from './repair.js';
import { showLock, autoLock } from './lock.js';
import { candidatePasswords, PASSWORD_RULES } from './passwords.js';
import { summary, hasCost, holdingValue, holdingXirr, goalStatus, upcoming, insights } from './insights.js';

const VERSION = '27'; // shown under More; the same number as the cache in sw.js
if (Vault.exists()) {
  // fetch a new version while the PIN is being typed, and move onto it before anything is open
  if ('serviceWorker' in navigator) {
    const before = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.getRegistration().then((r) => r?.update()).catch(() => {});
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (before && !Vault.isOpen()) location.reload(); });
  }
}
if (Vault.exists()) await showLock(true); // nothing below runs until the PIN is right
let state = Store.load();
const $ = (sel, root = document) => root.querySelector(sel);
const main = $('#main');

// ---------- helpers ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sym = () => (state.profile.currency === 'INR' ? '₹' : state.profile.currency + ' ');
const hidden = () => state.settings.hideAmounts;
const money = (n, dp = 0) => (hidden() && Number.isFinite(+n) ? '₹••••' : Number.isFinite(+n) ? `${+n < 0 ? '−' : ''}${sym()}${Math.abs(+n).toLocaleString('en-IN', { maximumFractionDigits: dp, minimumFractionDigits: dp })}` : '—');
/** For sentences written elsewhere: masks the rupee figures in them while amounts are hidden. */
const veil = (t) => (hidden() ? String(t).replace(/₹\s?[\d,.]*\d/g, '₹••••') : t);
function short(n) {
  if (!Number.isFinite(+n)) return '—';
  if (hidden()) return '₹••••';
  const a = Math.abs(n), s = n < 0 ? '−' : '';
  if (state.profile.currency === 'INR') {
    if (a >= 1e7) return `${s}₹${(a / 1e7).toFixed(2)} Cr`;
    if (a >= 1e5) return `${s}₹${(a / 1e5).toFixed(2)} L`;
    return `${s}₹${Math.round(a).toLocaleString('en-IN')}`;
  }
  if (a >= 1e6) return `${s}${sym()}${(a / 1e6).toFixed(2)}M`;
  if (a >= 1e3) return `${s}${sym()}${(a / 1e3).toFixed(1)}k`;
  return `${s}${sym()}${Math.round(a)}`;
}
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const inDaysWords = (d) => (d < 0 ? `${plural(-d, 'day')} ago` : d === 0 ? 'today' : d === 1 ? 'tomorrow' : `in ${plural(d, 'day')}`);
const agoWords = (iso) => { if (!iso) return 'never'; const d = F.daysBetween(iso, todayIso()); return d <= 0 ? 'today' : d === 1 ? 'yesterday' : `${plural(d, 'day')} ago`; };
const pct = (n, dp = 1) => (Number.isFinite(n) ? `${n.toFixed(dp)}%` : '—');
const signCls = (n) => (n > 0 ? 'pos' : n < 0 ? 'neg' : '');
const today = () => new Date();
const todayIso = () => F.isoDate(today());
const fmtDate = (d) => (d ? F.parseDate(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const SERIES = ['--series-1', '--series-2', '--series-3', '--series-4', '--series-5', '--series-6'];
const classColor = (k) => `var(${SERIES[Object.keys(ASSET_CLASSES).indexOf(k)] || '--series-6'})`;
const STATUS_LABEL = { critical: 'Act now', serious: 'Important', warning: 'Watch', info: 'Tip', good: 'On track' };

// Keys starting with _ are transient UI state (calculator inputs, filters) and are never saved.
function persist() {
  if (Vault.isLooking()) return;
  if (state._result && !batch) state._result.snap = null; // something else changed since: undoing would lose it
  A.learn(state, todayIso());
  snapshotHistory();
  if (state.holdings.length || state.cards.length || state.liabilities.length) L.snapshotMonth(state, todayIso());
  if (state.settings.notifications) R.publish(state, true).catch(() => {});
  Store.save(Object.fromEntries(Object.entries(state).filter(([k]) => !k.startsWith('_'))));
  backupSoon();
}
function snapshotHistory() {
  if (!state.holdings.length) return;
  const s = summary(state);
  const d = todayIso();
  const last = state.history[state.history.length - 1];
  if (last && last.date === d) { last.netWorth = Math.round(s.netWorth); last.invested = Math.round(s.invested); }
  else state.history.push({ date: d, netWorth: Math.round(s.netWorth), invested: Math.round(s.invested) });
  if (state.history.length > 1500) state.history = state.history.slice(-1500);
}
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), 2200);
}

// ---------- modal forms ----------
function fieldHtml(f, value, prefix = 'f') {
  const id = `${prefix}-${f.key}`;
  const v = value ?? f.default ?? '';
  let input;
  if (f.type === 'select') {
    input = `<select id="${id}" name="${f.key}">${Object.entries(f.options).map(([k, lab]) => `<option value="${esc(k)}" ${String(k) === String(v) ? 'selected' : ''}>${esc(lab)}</option>`).join('')}</select>`;
  } else if (f.type === 'textarea') {
    input = `<textarea id="${id}" name="${f.key}" placeholder="${esc(f.placeholder || '')}">${esc(v)}</textarea>`;
  } else if (f.type === 'checkbox') {
    return `<label class="field" style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="${id}" name="${f.key}" ${v ? 'checked' : ''}> <span style="margin:0">${esc(f.label)}</span></label>`;
  } else {
    input = `<input id="${id}" name="${f.key}" type="${f.type || 'text'}" ${f.type === 'number' ? `step="${f.step || 'any'}"` : ''} ${f.required ? 'required' : ''} value="${esc(v)}" placeholder="${esc(f.placeholder || '')}">`;
  }
  return `<label class="field" ${f.wide ? 'style="grid-column:1/-1"' : ''}><span>${esc(f.label)}</span>${input}${f.hint ? `<div class="hint">${esc(f.hint)}</div>` : ''}</label>`;
}

function openForm(title, fields, values = {}, { okLabel = 'Save', extraHtml = '' } = {}) {
  const dlg = $('#modal');
  $('#modal-title').textContent = title;
  $('#modal-ok').textContent = okLabel;
  $('#modal-body').innerHTML = `<div class="form-grid">${fields.map((f) => fieldHtml(f, values[f.key])).join('')}</div>${extraHtml}`;
  dlg.returnValue = ''; // the last form's answer must not count for this one when it is dismissed with Back
  $('#modal-cancel').onclick = () => dlg.close('cancel');
  dlg.showModal();
  return new Promise((resolve) => {
    dlg.addEventListener('close', function onClose() {
      dlg.removeEventListener('close', onClose);
      if (dlg.returnValue !== 'ok') return resolve(null);
      const out = {};
      for (const f of fields) {
        const el = $(`#f-${f.key}`, dlg);
        if (f.type === 'checkbox') out[f.key] = el.checked;
        else if (f.type === 'number') out[f.key] = el.value === '' ? '' : +el.value;
        else out[f.key] = el.value.trim();
      }
      if (fields.some((f) => f.type === 'password')) $('#modal-body').innerHTML = '';
      resolve(out);
    });
  });
}

// ---------- tooltip ----------
const tip = $('#tooltip');
function showTip(html, x, y) {
  tip.innerHTML = html;
  tip.hidden = false;
  const r = tip.getBoundingClientRect();
  tip.style.left = `${Math.min(x + 14, innerWidth - r.width - 8)}px`;
  tip.style.top = `${Math.max(8, y - r.height - 10)}px`;
}
const hideTip = () => (tip.hidden = true);
document.addEventListener('pointerover', (e) => {
  const t = e.target.closest('[data-tip]');
  if (t) showTip(t.dataset.tip, e.clientX, e.clientY);
});
document.addEventListener('pointermove', (e) => {
  const t = e.target.closest('[data-tip]');
  if (t) showTip(t.dataset.tip, e.clientX, e.clientY);
});
document.addEventListener('pointerout', (e) => { if (e.target.closest('[data-tip]')) hideTip(); });

// ---------- charts ----------
function stackBar(values, total) {
  if (!total) return '<div class="stack"><div class="seg" style="flex:1;background:var(--surface-2)"></div></div>';
  return `<div class="stack" role="img" aria-label="Allocation">${Object.entries(values)
    .filter(([, v]) => v > 0)
    .map(([k, v]) => `<div class="seg" style="flex:${v};background:${classColor(k)}" data-tip="<b>${esc(ASSET_CLASSES[k])}</b><br>${short(v)} · ${pct((v / total) * 100)}"></div>`)
    .join('')}</div>`;
}

function lineChart(points, { height = 200, empty = 'The net-worth trend appears after a few days of use (one snapshot per day).' } = {}) {
  if (points.length < 2) return `<div class="empty">${empty}</div>`;
  const W = Math.max(280, Math.min(640, innerWidth < 820 ? innerWidth - 66 : 640)), H = height, L = 58, R = 12, T = 10, B = 26;
  const xs = points.map((p) => F.parseDate(p.date).getTime());
  const ys = points.map((p) => p.netWorth);
  const x0 = Math.min(...xs), x1 = Math.max(...xs);
  let y0 = Math.min(...ys), y1 = Math.max(...ys);
  const pad = (y1 - y0) * 0.1 || Math.abs(y1) * 0.1 || 1;
  y0 -= pad; y1 += pad;
  const sx = (x) => L + ((x - x0) / (x1 - x0 || 1)) * (W - L - R);
  const sy = (y) => T + (1 - (y - y0) / (y1 - y0)) * (H - T - B);
  const ticks = 4;
  const grid = Array.from({ length: ticks + 1 }, (_, i) => y0 + ((y1 - y0) * i) / ticks)
    .map((v) => `<line class="gridline" x1="${L}" x2="${W - R}" y1="${sy(v)}" y2="${sy(v)}"/><text x="${L - 8}" y="${sy(v) + 4}" text-anchor="end">${short(v)}</text>`).join('');
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${sx(xs[i]).toFixed(1)},${sy(ys[i]).toFixed(1)}`).join('');
  const area = `${path}L${sx(xs[xs.length - 1])},${H - B}L${sx(xs[0])},${H - B}Z`;
  const fmtX = (t) => new Date(t).toLocaleDateString('en-IN', { month: 'short', year: '2-digit' });
  const xl = [0, Math.floor(points.length / 2), points.length - 1].map((i, k) => `<text x="${sx(xs[i])}" y="${H - 6}" text-anchor="${k === 0 ? 'start' : k === 2 ? 'end' : 'middle'}">${fmtX(xs[i])}</text>`).join('');
  const data = esc(JSON.stringify(points.map((p, i) => [sx(xs[i]), sy(ys[i]), p.date, p.netWorth])));
  return `<div class="chart" data-line="${data}" data-w="${W}" data-h="${H}" data-b="${B}" data-t="${T}">
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Net worth over time">
      <g class="axis">${grid}${xl}</g>
      <path class="area" d="${area}"/><path class="line" d="${path}"/>
      <line class="crosshair" x1="0" x2="0" y1="${T}" y2="${H - B}" visibility="hidden"/>
      <circle class="dot" r="5" visibility="hidden"/>
      <rect x="${L}" y="${T}" width="${W - L - R}" height="${H - T - B}" fill="transparent" class="hit"/>
    </svg></div>`;
}
document.addEventListener('pointermove', (e) => {
  const hit = e.target.closest('.chart .hit');
  if (!hit) return;
  const wrap = hit.closest('.chart');
  const svg = wrap.querySelector('svg');
  const pts = JSON.parse(wrap.dataset.line);
  const rect = svg.getBoundingClientRect();
  const x = ((e.clientX - rect.left) / rect.width) * +wrap.dataset.w;
  let best = pts[0];
  for (const p of pts) if (Math.abs(p[0] - x) < Math.abs(best[0] - x)) best = p;
  const ch = svg.querySelector('.crosshair'), dot = svg.querySelector('.dot');
  ch.setAttribute('x1', best[0]); ch.setAttribute('x2', best[0]); ch.setAttribute('visibility', 'visible');
  dot.setAttribute('cx', best[0]); dot.setAttribute('cy', best[1]); dot.setAttribute('visibility', 'visible');
  showTip(`${fmtDate(best[2])}<br><b>${money(best[3])}</b>`, e.clientX, e.clientY);
});
document.addEventListener('pointerout', (e) => {
  const hit = e.target.closest?.('.chart .hit');
  if (!hit) return;
  const svg = hit.closest('svg');
  svg.querySelector('.crosshair').setAttribute('visibility', 'hidden');
  svg.querySelector('.dot').setAttribute('visibility', 'hidden');
  hideTip();
});

/** Money in and spending per month: grouped columns, tap or hover for figures, table underneath. */
function flowChart(months) {
  const rows = months.map((m) => { const v = L.monthView(state, m); return { m, in: v.moneyIn, out: v.spending }; });
  const top = Math.max(...rows.flatMap((r) => [r.in, r.out]), 1), mag = 10 ** Math.floor(Math.log10(top / 3));
  const step = [1, 2, 5, 10].map((k) => k * mag).find((k) => k * 3 >= top) || 10 * mag, max = step * Math.ceil(top / step);
  const W = innerWidth < 820 ? Math.max(280, innerWidth - 66) : 520, H = 190, X = 46, B = 24, T = 8, band = (W - X) / rows.length, bw = Math.min(20, band * 0.3);
  const y = (v) => T + (1 - v / max) * (H - T - B);
  const ax = (v) => (hidden() ? '' : v >= 1e5 ? `${+(v / 1e5).toFixed(1)}L` : v >= 1000 ? `${+(v / 1000).toFixed(1)}K` : v);
  const col = (x, v, c) => { const h = H - B - y(v), r = Math.min(4, h); return h > 0 ? `<path fill="var(${c})" d="M${x},${H - B}V${y(v) + r}q0,${-r} ${r},${-r}h${bw - 2 * r}q${r},0 ${r},${r}V${H - B}z"/>` : ''; };
  const grid = Array.from({ length: Math.round(max / step) + 1 }, (_, i) => i * step).map((v) => `<line class="gridline" x1="${X}" x2="${W}" y1="${y(v)}" y2="${y(v)}"/><text x="${X - 8}" y="${y(v) + 4}" text-anchor="end">${ax(v)}</text>`).join('');
  return `<div class="legend"><span><i style="background:var(--series-1)"></i>Came in</span><span><i style="background:var(--series-2)"></i>Spent</span></div>
    <div class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Money in and spent by month"><g class="axis">${grid}${rows.map((r, i) => `<text x="${X + band * (i + 0.5)}" y="${H - 6}" text-anchor="middle">${L.monthLabel(r.m).split(' ')[0]}</text>`).join('')}</g>
    ${rows.map((r, i) => { const c = X + band * (i + 0.5); return `${col(c - bw - 1, r.in, '--series-1')}${col(c + 1, r.out, '--series-2')}<rect class="colhit" x="${c - band / 2}" y="0" width="${band}" height="${H}" fill="transparent" data-tip="<b>${L.monthLabel(r.m)}</b><br>Came in ${money(r.in)}<br>Spent ${money(r.out)}"/>`; }).join('')}</svg></div>
    <details class="small"><summary>Show as a table</summary><table><thead><tr><th>Month</th><th class="r">Came in</th><th class="r">Spent</th></tr></thead><tbody>${rows.map((r) => `<tr><td>${L.monthLabel(r.m)}</td><td class="r">${money(r.in)}</td><td class="r">${money(r.out)}</td></tr>`).join('')}</tbody></table></details>`;
}

const meter = (frac, tipText = '', cls = '') => `<div class="meter ${cls}" ${tipText ? `data-tip="${esc(tipText)}"` : ''}><span style="width:${Math.max(0, Math.min(1, frac)) * 100}%"></span></div>`;
const statusTag = (level) => `<span class="status ${level}"><span class="ink">${STATUS_LABEL[level]}</span></span>`;

function insightList(items, limit = 99) {
  if (!items.length) return '<div class="empty">Nothing to flag. Nice.</div>';
  return `<ul class="list">${items.slice(0, limit).map((i) => `<li><div style="width:92px;flex:none">${statusTag(i.level)}</div><div class="grow"><b>${esc(veil(i.title))}</b><div class="muted small">${esc(veil(i.detail))}</div></div>${i.tab ? `<a class="btn small" href="#${i.tab}">Open</a>` : ''}</li>`).join('')}</ul>`;
}

function upcomingButton(u) {
  if (u.kind.startsWith('sip')) return `<button class="btn small" data-action="sip-paid" data-id="${u.ref.id}">Mark paid</button>`;
  if (u.kind === 'card') return `<button class="btn small" data-action="card-paid" data-id="${u.ref.id}">Paid in full</button>`;
  if (u.kind === 'emi') return `<button class="btn small" data-action="emi-paid" data-id="${u.ref.id}">Paid</button>`;
  if (u.kind === 'custom') return `<span class="pair"><button class="btn small" data-action="rem-done" data-id="${u.ref.id}">Done</button><button class="btn small ghost" data-action="rem-edit" data-id="${u.ref.id}">Edit</button></span>`;
  if (u.kind === 'premium') return `<button class="btn small" data-action="premium-paid" data-id="${u.ref.id}">Premium paid</button>`;
  return `<a class="btn small" href="#holdings">View</a>`;
}
function upcomingList(items) {
  if (!items.length) return '<div class="muted">Nothing due in the next 30 days.</div>';
  return `<ul class="list">${items.map((u) => `<li><div class="grow"><b>${esc(u.title)}</b><div class="muted small">${fmtDate(F.isoDate(u.date))} · ${inDaysWords(u.inDays)}${u.amount ? ` · ${money(u.amount)}` : ''}</div></div>
    ${upcomingButton(u)}</li>`).join('')}</ul>`;
}

// ---------- pages ----------
const pages = {};

const greet = () => { const h = today().getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; };
const EMOJI = { '🏠': 'house', '🏢': 'building-2', '🏦': 'landmark', '💰': 'wallet', '💳': 'credit-card', '📈': 'chart-pie', '📊': 'trending-up', '🔁': 'repeat', '🔒': 'lock', '🛡️': 'umbrella', '🧓': 'piggy-bank', '🪙': 'coins', '🧾': 'receipt', '📄': 'file-text' };
const chip = (n, cls = '') => `<span class="chip ${cls}">${icon(EMOJI[n] || n)}</span>`;
const CAT_ICON = { 'Credit card bill': 'credit-card', 'Food & dining': 'utensils', Groceries: 'shopping-basket', Education: 'book-open', 'Family & friends': 'heart-pulse', 'Bank charges': 'landmark', Interest: 'piggy-bank', Shopping: 'shopping-bag', 'Bills & recharges': 'receipt', 'Travel & fuel': 'fuel', 'Rent & housing': 'house', Health: 'heart-pulse', Entertainment: 'clapperboard', Insurance: 'umbrella', 'EMI & loans': 'landmark', 'Cash withdrawals': 'banknote', 'Transfers & UPI': 'arrow-left-right', Investments: 'trending-up', 'Card payments': 'credit-card', 'Own transfer': 'repeat', Income: 'wallet', Refunds: 'undo-2', 'Money in (other)': 'arrow-down-left' };
const infoTip = (text) => `<button type="button" class="info" data-tip="${esc(text)}" aria-label="${esc(text)}">i</button>`;
const LEVEL_WORD = { critical: 'Urgent', serious: 'Important', warning: 'Soon', info: 'To do', good: 'Done' };

function todoButton(t) {
  if (['sip-paid', 'card-paid', 'premium-paid', 'emi-paid', 'rem-done'].includes(t.action)) return `<button class="btn small primary" data-action="${t.action}" data-id="${t.ref}">${t.label}</button>`;
  const dismiss = /^(part|dup|fee|miss|up|high|gap|sip):/.test(t.id) ? `<button class="btn small ghost" data-action="audit-ok" data-id="${esc(t.id)}">${t.action === 'sip-from' ? 'No' : 'It\'s fine'}</button>` : '';
  if (t.action === 'set-pin') return `<span class="pair"><button class="btn small primary" data-action="set-pin">Set a PIN</button><button class="btn small ghost" data-action="audit-ok" data-id="gap:lock">Not now</button></span>`;
  if (t.action === 'backup') return `<span class="pair"><button class="btn small primary" data-action="share-backup">${Bk.isOn() ? 'Send' : 'Set up'}</button><button class="btn small ghost" data-action="audit-ok" data-id="gap:backup:${t.month}">Not now</button></span>`;
  if (t.action === 'gains') return `<span class="pair"><a class="btn small" href="#gains">See</a><button class="btn small ghost" data-action="audit-ok" data-id="${esc(t.id)}">Not now</button></span>`;
  if (t.action === 'see-txns') return `<span class="pair"><button class="btn small" data-action="see-txns" data-q="${esc(t.q || '')}" data-cat="${esc(t.cat || '')}" data-month="${t.month}">See</button>${dismiss}</span>`;
  if (t.action === 'sip-from') return `<span class="pair"><button class="btn small primary" data-action="sip-from" data-id="${esc(t.key)}">Yes</button>${dismiss}</span>`;
  if (dismiss) return `<span class="pair"><a class="btn small" href="#${t.action === 'add' ? 'add' : 'cards'}">${t.action === 'add' ? 'Add' : 'See'}</a>${dismiss}</span>`;
  if (t.action === 'profile') return `<button class="btn small" data-action="edit-profile">${t.label}</button>`;
  const href = { setup: '#setup', update: '#update', add: '#add', open: `#${t.tab}` }[t.action] || '#dashboard';
  return `<a class="btn small" href="${href}">${t.label}</a>`;
}
function todoHtml(items) {
  if (!items.length) return '<div class="allclear">✓ You\'re all caught up. Nothing due in the next few days.</div>';
  return `<ul class="list todo">${items.map((t) => `<li><span class="dot ${t.level}" title="${LEVEL_WORD[t.level]}"></span><div class="grow"><b>${esc(veil(t.title))}</b><div class="muted small">${esc(veil(t.detail))}</div></div>${todoButton(t)}</li>`).join('')}</ul>`;
}

function allocationMini(S) {
  const total = Object.values(S.byClass).reduce((a, b) => a + b, 0);
  if (!total) return '';
  return `<div class="legend" style="margin-top:14px">${Object.keys(ASSET_CLASSES).filter((k) => S.byClass[k] > 0).map((k) => `<span><i style="background:${classColor(k)}"></i>${esc(ASSET_CLASSES[k])} ${pct((S.byClass[k] / total) * 100, 0)}</span>`).join('')}</div>${stackBar(S.byClass, total)}`;
}

/** The year so far, first thing on Home: months side by side, and where the money went. */
function sinceApril() {
  const now = todayIso(); let rows = An.monthOnMonth(state, An.fyStart(now), now), word = `Since April ${An.fyStart(now).slice(0, 4)}`;
  if (rows.length < 2) { rows = An.monthOnMonth(state, `${An.monthAfter(now, -5)}-01`, now); word = 'Last 6 months'; }
  if (!rows.length) return '';
  const sum = (k) => rows.reduce((a, r) => a + r[k], 0), tot = {}, gaps = [...new Set(rows.flatMap((r) => r.missing))];
  for (const r of rows) for (const [c, x] of r.cats) tot[c] = (tot[c] || 0) + x;
  const cats = Object.entries(tot).sort((a, b) => b[1] - a[1]).slice(0, 5), all = sum('spent'), left = sum('left');
  return `<section class="card" id="since"><div class="row-between"><h2>${word}</h2><a class="more-link" href="#monthly" data-action="trends">Analytics</a></div>
    <div class="sums"><div><small>Came in</small><b>${short(sum('in'))}</b></div><div><small>Spent</small><b>${short(all)}</b></div><div><small>Invested</small><b>${short(sum('invested'))}</b></div><div><small>Left over</small><b class="${signCls(left)}">${short(left)}</b></div></div>
    ${rows.length > 1 ? `<h3>Spent each month</h3>${monthBars(rows.slice(-12), 'spent', '--series-2', 'Spent')}${sum('invested') ? `<h3>Invested each month</h3>${monthBars(rows.slice(-12), 'invested', '--series-1', 'Invested')}` : ''}` : ''}
    ${gaps.length ? `<p class="small muted">Some months have no statement for ${esc(gaps.join(' and '))}. <a href="#monthly" data-action="trends">See which</a></p>` : ''}</section>
  ${cats.length ? `<section class="card"><h2>Where most of it went</h2><ul class="bars">${cats.map(([k, x]) => `<li class="catbar">${chip(CAT_ICON[k] || 'circle-ellipsis')}<div class="grow"><span class="bar-head"><span>${esc(k)} <small class="muted">${pct((x / all) * 100, 0)}</small></span><b>${money(x)}</b></span>${meter(x / cats[0][1])}</div></li>`).join('')}</ul></section>` : ''}`;
}
pages.dashboard = () => {
  const name = state.profile.name ? `, ${esc(state.profile.name.split(' ')[0])}` : '';
  if (!state.holdings.length && !state.cards.length && !state.sips.length) {
    return `
    <div class="page-head"><div><h1>${greet()}${name}</h1><div class="muted">${fmtDate(todayIso())}</div></div></div>
    <div class="card welcome"><h2>Welcome to Wealth OS 👋</h2>
      <p>See everything you own in one place, get a reminder before every SIP, bill and premium, and a short to-do list so you don't have to think about it.</p>
      <ol class="steps"><li><b>Pick what you have</b> (mutual funds, EPF, FDs, cards…)</li><li><b>Add each one</b>: statements import in one tap, the rest is a short form</li><li><b>Once a month</b>, a 2-minute update keeps it accurate</li></ol>
      <a class="btn primary big" href="#setup">Set up my accounts · 5 min</a>
      <label class="btn big">I have a backup<input type="file" data-import hidden></label>
      <button class="btn big ghost" data-action="load-demo">Look around with demo data first</button>
      <p class="small muted">Everything stays on this phone. Nothing is uploaded.</p></div>`;
  }
  const S = summary(state);
  const todos = T.todoList(state, today());
  if (!Vault.isOpen() && !state.audit?.ok?.['gap:lock']) todos.push({ id: 'gap:lock', level: 'info', title: 'Lock the app with a PIN', detail: 'Encrypts your records on this phone. Takes 20 seconds.', action: 'set-pin' });
  const prog = T.setupProgress(state);
  const ahead = Math.max(3, +state.settings.remindDaysAhead || 3);
  const later = upcoming(state, 30).filter((u) => u.inDays > ahead);
  const hist = state.history.slice(-365);
  const lesson = lessonForToday(state.learning.completed);
  const chk = A.audit(state, todayIso());
  const now = todayIso().slice(0, 7);
  const flows = L.ledgerMonths(state, todayIso()).filter(monthHasFlows), rc = S.assets > 0 ? reachNow() : null;
  const m = flows.includes(now) ? now : flows[flows.length - 1] || now;
  const mv = L.monthView(state, m), prev = L.monthView(state, L.prevMonth(m)), nw = L.monthView(state, now);
  const recent = [...state.txns].sort((x, y) => (x.date < y.date ? 1 : -1)).slice(0, 5);
  const gainPct = S.invested ? (S.gain / S.invested) * 100 : NaN;
  const bill = upcoming(state, 45).find((u) => u.kind === 'card');
  const pc = m === now ? An.pace(state, todayIso()) : null, base = pc ? pc.lastByNow : prev.spending, diff = (pc ? pc.soFar : mv.spending) - base;
  const gained = S.gain + S.bankInterest;
  const tile = (href, ic, label, value, sub) => `<a class="kpi card" href="#${href}">${chip(ic)}<span class="label">${label}</span><b class="value">${value}</b><span class="sub">${sub}</span></a>`;
  const own = Object.keys(ASSET_CLASSES).filter((k) => S.byClass[k] > 0), ownTotal = own.reduce((x, k) => x + S.byClass[k], 0);
  const top = mv.spendCats.slice(0, 5), topMax = Math.max(1, ...top.map(([, x]) => x));
  const mon = L.monthLabel(m).split(' ')[0];
  return `
  <div class="page-head home-head"><div><h1>${greet()}${name}</h1><div class="muted">${F.parseDate(todayIso()).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}</div></div>
    <a class="btn primary desktop-only" href="#add">Add</a></div>
  <div class="dash">
  <section class="card hero" aria-label="Net worth">
    <div class="row-between"><span class="label">Net worth</span><button class="iconbtn" data-action="hide-amounts" aria-label="${hidden() ? 'Show amounts' : 'Hide amounts'}" aria-pressed="${!!hidden()}">${icon(hidden() ? 'eye-off' : 'eye')}</button></div>
    <div class="big">${short(S.netWorth)}</div>
    <div class="delta">${nw.change ? `${nw.change > 0 ? '▲' : '▼'} ${short(Math.abs(nw.change))} ${nw.change > 0 ? 'up' : 'down'} on last month` : 'What you own minus what you owe'}</div>
    <div class="hero-row"><div><small>Investments</small><b>${short(S.assets - S.byClass.cash)}</b></div><div><small>In the bank</small><b>${short(S.byClass.cash)}</b></div><div><small>You owe</small><b>${short(S.loans + S.cardDebt)}</b></div></div>
  </section>
  ${resultHtml()}
  ${repairCard()}
  ${sinceApril()}
  ${rc ? `<section class="card lesson-mini">${chip('target')}<div class="grow"><b>${short(rc.target)}: ${whenText(An.monthsTo(rc.target, rc.plan))}</b><div class="muted small">at ${money(rc.plan.monthly)} invested a month</div></div><a class="btn small" href="#monthly" data-action="trends">Change</a></section>` : ''}
  ${!state.settings.guideSeen ? `<section class="card lesson-mini">${chip('compass')}<div class="grow"><b>New: a quick tour and guide</b><div class="muted small">See what each screen does in a minute</div></div><span class="pair"><button class="btn small primary" data-action="tour">Start</button><button class="btn small ghost" data-action="guide-off">Hide</button></span></section>` : ''}
  <section class="card needs"><h2>${todos.length ? `Needs you <span class="count">${todos.length}</span>` : 'Nothing needs you'}</h2>
    ${todos.length ? todoHtml(todos) : ''}
    ${chk.count ? `<details class="small checked"><summary>${icon('circle-check')} ${plural(chk.count, 'transaction')} checked</summary><p class="muted">${fmtDate(chk.from)} to ${fmtDate(chk.to)}</p><ul>${chk.passed.map((x) => `<li>✓ ${esc(veil(x))}</li>`).join('')}</ul></details>` : '<p class="muted small">Add a bank or card statement and the app checks it for double charges, fees, missed SIPs and unpaid bills.</p>'}</section>
  <section class="tiles4">
    ${tile('monthly', 'shopping-bag', `Spent in ${mon}`, flows.length ? short(mv.spending) : '—', flows.length ? (base && Math.abs(diff) < 1 ? 'same as last month' : base ? `${short(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'} than ${pc ? 'by this day in ' : ''}${L.monthLabel(L.prevMonth(m)).split(' ')[0]}` : `${short(mv.moneyIn)} came in`) : 'Add a statement')}
    ${tile('monthly', 'piggy-bank', `Left over in ${mon}`, flows.length ? short(mv.moneyIn - mv.spending - mv.invested) : '—', flows.length ? `after ${short(mv.invested)} invested` : 'Add a statement')}
    ${tile('holdings', 'trending-up', 'Gains and interest', S.invested || S.bankInterest ? `<span class="${signCls(gained)}">${short(gained)}</span>` : '—', S.bankInterest ? `with ${short(S.bankInterest)} bank interest` : S.invested ? `${Number.isFinite(S.portfolioXirr) ? `${pct(S.portfolioXirr)} a year` : `${pct(gainPct)} on ${short(S.invested)}`}` : 'Add investments')}
    ${tile('cards', 'credit-card', 'Next card bill', bill ? short(bill.amount) : state.cards.length ? 'All paid' : '—', bill ? `due ${F.parseDate(bill.date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}` : state.cards.length ? 'nothing due' : 'Add a card bill')}
  </section>
  ${ownTotal ? `<section class="card"><div class="row-between"><h2>What you own</h2><a class="more-link" href="#holdings">Details</a></div>${stackBar(S.byClass, ownTotal)}
    <ul class="own">${own.map((k) => `<li><i class="sw" style="background:${classColor(k)}"></i><span class="grow">${esc(ASSET_CLASSES[k])}</span><span class="muted">${pct((S.byClass[k] / ownTotal) * 100, 0)}</span><b>${short(S.byClass[k])}</b></li>`).join('')}</ul></section>` : ''}
  ${recent.length ? `<section class="card"><div class="row-between"><h2>Latest transactions</h2><a class="more-link" href="#monthly">All</a></div><ul class="txns">${recent.map(txnRow).join('')}</ul></section>` : ''}
  ${state.setup?.have?.length && prog.next && prog.total ? `<section class="card"><div class="row-between"><div><b>${prog.done} of ${prog.total} accounts added</b><div class="muted small">Next: ${esc(prog.next.label)}</div></div><a class="btn small" href="#setup">Continue</a></div>${meter(prog.done / prog.total)}</section>` : ''}
  ${later.length ? `<section class="card"><h2>Coming up</h2>${upcomingList(later)}</section>` : ''}
  ${state.goals.length ? `<section class="card"><div class="row-between"><h2>Goals</h2><a class="more-link" href="#planner">Plan</a></div>${state.goals.map((g) => { const st = goalStatus(g); return `<div style="margin-bottom:12px"><div class="bar-head small"><span><b>${esc(g.name)}</b> <span class="muted">by ${g.targetYear}</span></span><b>${pct(st.pct * 100, 0)}</b></div>${meter(st.pct, `Projected ${short(st.projected)} of ${short(st.future)}`, st.pct < 0.8 ? 'warn' : '')}</div>`; }).join('')}</section>` : ''}
  ${hist.length >= 2 ? `<section class="card"><h2>Net worth over time</h2>${lineChart(hist, { height: 180 })}</section>` : ''}
  <section class="card lesson-mini">${chip('book-open')}<div class="grow"><b>${esc(lesson.title)}</b><div class="muted small">Today's 5-minute lesson</div></div><a class="btn small" href="#learn">Read</a></section>
  </div>
  <details class="card more"><summary><b>Suggestions and target mix</b></summary>
    <div style="margin-top:12px">${insightList(insights(state), 20)}</div>
    <h3 style="margin-top:16px">Your mix vs your target ${infoTip('Target mix is set in Settings. Drift of a few points is fine; rebalance once a year.')}</h3>
    ${allocTable(S)}
  </details>
  <p class="disclaimer"><a href="#privacy">Your data stays on this phone</a>. Suggestions are educational rules, not personal investment, tax or legal advice.</p>`;
};

function allocTable(S) {
  const tgt = state.profile.targetAllocation;
  const total = Object.values(S.byClass).reduce((a, b) => a + b, 0);
  return `<table><thead><tr><th>Type</th><th class="r">Value</th><th class="r">Now</th><th class="r">Target</th></tr></thead><tbody>
    ${Object.keys(ASSET_CLASSES).filter((k) => S.byClass[k] > 0 || tgt[k] > 0).map((k) => `<tr><td><i class="sw" style="background:${classColor(k)}"></i>${esc(ASSET_CLASSES[k])}</td><td class="r">${short(S.byClass[k])}</td><td class="r">${total ? pct((S.byClass[k] / total) * 100, 0) : '—'}</td><td class="r">${pct(+tgt[k] || 0, 0)}</td></tr>`).join('')}
  </tbody></table>`;
}

const GROUPS = [
  ['Mutual funds', ['mutual_fund']], ['Stocks & ETFs', ['stock', 'etf']], ['Retirement (EPF, PPF, NPS)', ['epf', 'ppf', 'nps']],
  ['Deposits & savings', ['fd', 'rd', 'cash', 'bond']], ['Insurance policies', ['insurance']], ['Gold, property & other', ['gold', 'real_estate', 'crypto', 'other']],
];
const schemeName = (n) => (n.match(/SCHEME\s*-?\s*([A-Z]{1,2})\b/i) ? ({ E: 'Equity (E)', C: 'Corporate debt (C)', G: 'Government bonds (G)', A: 'Alternatives (A)' }[n.match(/SCHEME\s*-?\s*([A-Z]{1,2})\b/i)[1].toUpperCase()] || n) : n || 'Scheme');
const unitsNav = (x) => `${(+x.units).toLocaleString('en-IN', { maximumFractionDigits: 4 })} units × ${money(x.nav, 4)}`;
const npsDetail = (h) => `${h.schemes?.length ? `<ul class="list small">${h.schemes.map((x) => `<li><div class="grow"><b>${esc(schemeName(x.name))}</b><div class="muted">${unitsNav(x)}</div></div><b>${money(x.value)}</b></li>`).join('')}</ul>` : ''}
  ${h.ledger?.length ? `<details class="small"><summary>${plural(h.ledger.length, 'transaction')}</summary><ul class="list">${h.ledger.map((c) => `<li><div class="grow">${esc(c.what)}<div class="muted">${fmtDate(c.date)}</div></div><b>${c.type === 'interest' ? `<span class="pos">+${money(c.amount)}</span>` : c.type === 'charge' ? `Charge ${money(c.amount, 2)}` : c.type === 'out' ? `Taken out ${money(c.amount)}` : money(c.amount)}</b></li>`).join('')}</ul></details>` : ''}`;
function holdingRow(h, assets) {
  const v = holdingValue(h), inv = +h.invested || 0, g = v - inv, x = holdingXirr(h);
  const sub = [h.account, h.folio ? `folio ${h.folio}` : '', h.maturityDate ? `matures ${fmtDate(h.maturityDate)}` : '', h.premiumDue ? `premium ${fmtDate(h.premiumDue)}` : ''].filter(Boolean).join(' · ');
  const fact = (k, val) => `<div><div class="label">${k}</div><b>${val}</b></div>`;
  const e = An.earnings({ ...state, holdings: [h] }, todayIso()), acc = e.epf[0]?.accruing;
  return `<li><details class="hrow"><summary><div class="grow"><b>${esc(h.name)}</b>${sub ? `<div class="muted small">${esc(sub)}</div>` : ''}</div>
      <div class="r"><b>${money(v)}</b><div class="small ${signCls(g)}">${h.type === 'cash' ? (e.bankTotal ? `+${money(e.bankTotal)} interest` : '') : hasCost(h) ? `${g >= 0 ? '+' : ''}${pct((g / inv) * 100)}` : '<span class="muted">cost unknown</span>'}</div></div></summary>
    <div class="facts">${+h.units ? fact('Units', (+h.units).toLocaleString('en-IN', { maximumFractionDigits: 3 })) : ''}${+h.price ? fact('Price / NAV', money(h.price, 2) + (h.navDate ? ` <span class="muted small">${fmtDate(h.navDate)}</span>` : '')) : ''}
      ${hasCost(h) ? fact(h.type === 'epf' ? 'Paid in' : 'Invested', money(inv)) + fact(h.type === 'epf' ? 'Interest so far' : 'Gain', `<span class="${signCls(g)}">${money(g)}</span>`) + (Number.isFinite(x) ? fact('Yearly return', pct(x)) : '') : ''}${h.type === 'cash' && e.bank[0] ? fact(`Interest ${e.fy}`, money(e.bankFy)) + fact('Interest so far', money(e.bankTotal)) : ''}${acc ? fact('Building up', `about ${money(acc.amount)}`) : ''}${fact('Share of total', assets ? pct((v / assets) * 100) : '—')}</div>
    ${h.type === 'epf' && h.ledger?.length ? `<p class="small muted">${acc ? `Interest since ${L.monthLabel(acc.since)} is an estimate at ${acc.rate}% a year. It joins your balance after EPFO credits it. ` : ''}Interest is counted from ${L.monthLabel(h.ledger[h.ledger.length - 1].date.slice(0, 7))}, the start of your oldest passbook. Add earlier years' passbooks to count more.</p>` : ''}
    ${npsDetail(h)}
    ${h.costUnknown && h.type === 'insurance' ? '<div class="small muted">This statement covers only part of the policy, so the gain is not shown. Tap Edit and enter all the premiums you have paid so far as Invested.</div>' : h.costUnknown ? '<div class="small muted">No buy cost on record, so the gain shows as zero. Import your broker\'s holdings report or edit the holding to add it.</div>' : ''}
    <div class="toolbar" style="margin-top:8px">${h.type === 'insurance' ? `<button class="btn small" data-action="premium-paid" data-id="${h.id}">Premium paid</button>` : ''}<button class="btn small" data-action="buy-holding" data-id="${h.id}">+ Add money</button><button class="btn small" data-action="edit-holding" data-id="${h.id}">Edit</button><button class="btn small danger" data-action="del-holding" data-id="${h.id}">Delete</button></div>
  </details></li>`;
}

/** Market gain, EPF interest and bank interest side by side. */
function earnedCard() {
  const e = An.earnings(state, todayIso());
  const row = (ic, label, sub, v) => `<li>${chip(ic)}<div class="grow"><b>${label}</b>${sub ? `<div class="muted small">${sub}</div>` : ''}</div><b class="${signCls(v)}">${v == null ? '—' : signed(v)}</b></li>`;
  const acc = e.epf.reduce((a, x) => a + (x.accruing?.amount || 0), 0), rows = [
    e.market != null ? row('trending-up', 'Funds, shares, NPS and policies', 'Value today against what you put in', e.market) : '',
    e.epf.length ? row('building-2', 'EPF interest', e.epf.some((x) => x.known) ? `Credited so far${acc ? `. About ${money(acc)} more is building up` : ''}` : 'Add your passbook PDF to see it', e.epf.some((x) => x.known) ? e.epfTotal : null) : '',
    e.bank.length ? row('piggy-bank', 'Savings account interest', e.bankTotal ? `${money(e.bankFy)} of it in ${e.fy}` : 'None in your statements yet. Banks usually pay it every 3 months', e.bankTotal || null) : '',
    e.deposits != null ? row('lock', 'FD, RD and PPF', 'Value today against what you put in', e.deposits) : ''].filter(Boolean);
  return rows.length ? `<div class="card"><div class="row-between"><h2>What your money earned</h2><b class="${signCls(e.total)}">${signed(e.total)}</b></div><ul class="list">${rows.join('')}</ul>${e.bankFy ? '<p class="small muted">Savings interest counts as income: include it in your tax return.</p>' : ''}</div>` : '';
}

pages.holdings = () => {
  const S = summary(state);
  const known = new Set(GROUPS.flatMap(([, t]) => t));
  const groups = GROUPS.map(([label, types]) => [label, state.holdings.filter((h) => types.includes(h.type) || (label.startsWith('Gold') && !known.has(h.type)))]).filter(([, hs]) => hs.length);
  const liab = state.liabilities.map((l) => `<li><div class="grow"><b>${esc(l.name)}</b><div class="muted small">${+l.rate ? `${pct(+l.rate)} interest` : ''}${+l.emi ? ` · EMI ${money(l.emi)}${l.emiDay ? ` on the ${ordinal(+l.emiDay)}` : ''}` : ''}</div></div><div class="r"><b>${money(l.outstanding)}</b><div class="toolbar"><button class="btn small" data-action="edit-liab" data-id="${l.id}">Edit</button><button class="btn small danger" data-action="del-liab" data-id="${l.id}" aria-label="Delete">✕</button></div></div></li>`).join('');
  return `
  <div class="page-head"><h1>Investments</h1>
    <div class="toolbar"><a class="btn" href="#update">Update balances</a><a class="btn primary" href="#add">Add</a></div></div>
  ${state.holdings.length ? `<div class="card hero monthly-hero"><div class="label">Total value</div><div class="big">${short(S.assets)}</div>
    <div class="hero-row"><div><small>You put in</small><b>${short(S.invested)}</b></div><div><small>Gains and interest</small><b class="${signCls(S.gain + S.bankInterest)}">${short(S.gain + S.bankInterest)}</b></div><div><small>${Number.isFinite(S.portfolioXirr) ? 'Yearly return' : 'In the bank'}</small><b>${Number.isFinite(S.portfolioXirr) ? pct(S.portfolioXirr) : short(S.byClass.cash)}</b></div></div></div>` : ''}
  ${earnedCard()}
  ${state.holdings.some((h) => ['mutual_fund', 'stock', 'etf'].includes(h.type)) ? '<a class="btn block" href="#gains">Capital gains: what you can book tax-free</a>' : ''}
  ${groups.length ? groups.map(([label, hs]) => {
    const tot = hs.reduce((a, h) => a + holdingValue(h), 0), hc = hs.filter(hasCost), inv = hc.length, gain = hc.reduce((a, h) => a + holdingValue(h) - +h.invested, 0);
    return `<div class="card"><div class="row-between"><h2 style="margin:0">${esc(label)}</h2><div class="r"><b>${short(tot)}</b><div class="small ${signCls(gain)}">${inv ? `${gain >= 0 ? '+' : ''}${short(gain)}` : ''}</div></div></div>
      <ul class="list">${hs.map((h) => holdingRow(h, S.assets)).join('')}</ul></div>`;
  }).join('') : '<div class="empty">Nothing here yet. <a href="#setup">Add your accounts</a>.</div>'}
  <div class="card"><div class="row-between"><h2 style="margin:0">Loans</h2><button class="btn small" data-action="add-liab">+ Add loan</button></div>
    ${liab ? `<ul class="list">${liab}</ul>` : '<div class="muted small" style="margin-top:8px">No loans. Credit-card balances are under Credit cards.</div>'}</div>
  <details class="card"><summary><b>Add a mutual fund by name</b> <span class="muted small">(prices then update automatically)</span></summary>
    <div class="toolbar" style="margin-top:10px"><input id="mf-q" placeholder="e.g. parag parikh flexi direct growth" style="max-width:420px"><button class="btn" data-action="mf-search">Search</button></div>
    <div id="mf-results" class="small" style="margin-top:8px"></div>
    <div class="toolbar" style="margin-top:10px"><button class="btn small" data-action="refresh-navs">Refresh fund prices now</button><button class="btn small" data-action="add-holding">Add any holding by hand</button></div></details>`;
};

pages.sips = () => {
  const ym = todayIso().slice(0, 7);
  const rows = [...state.sips].sort((a, b) => a.day - b.day).map((s) => {
    const next = F.nextMonthlyOccurrence(+s.day, today());
    const h = state.holdings.find((x) => x.id === s.holdingId);
    const paid = s.lastPaid === ym;
    return `<li><div class="grow"><b>${esc(s.name)}</b><div class="muted small">${money(s.amount)} on the ${ordinal(+s.day)} · next ${fmtDate(F.isoDate(next))}${+s.stepUpPct ? ` · +${pct(+s.stepUpPct, 0)} every year` : ''}${s.active === false ? ' · paused' : ''}${h ? '' : ' · not linked to a holding'}</div>
      ${paid ? '<span class="status good"><span class="ink">Paid this month</span></span>' : ''}</div>
      <div class="toolbar">${paid ? '' : `<button class="btn small primary" data-action="sip-paid" data-id="${s.id}">Mark paid</button>`}<button class="btn small" data-action="edit-sip" data-id="${s.id}">Edit</button><button class="btn small danger" data-action="del-sip" data-id="${s.id}" aria-label="Delete">✕</button></div></li>`;
  }).join('');
  const total = state.sips.filter((s) => s.active !== false && s.kind !== 'rd').reduce((a, s) => a + (+s.amount || 0), 0);
  const cash = T.cashCheck(state, today()), auto = An.regular(state, todayIso()).filter((r) => r.cat !== 'Investments' && !state.liabilities.some((l) => l.emiDay && Math.abs(l.emi - r.amount) < 1) && !(state.reminders || []).some((x) => x.name === r.name));
  const cal = state.settings.calendar, calOld = cal && cal.sig !== R.signature(state, today());
  const avgStep = state.sips.length ? state.sips.reduce((a, s) => a + (+s.stepUpPct || 0), 0) / state.sips.length : 0;
  return `
  <div class="page-head"><div><h1>Reminders</h1><div class="muted">Payments found in your statements tick themselves off.</div></div>
    <div class="toolbar"><button class="btn primary" data-action="rem-add">+ Reminder</button><button class="btn" data-action="add-sip">+ SIP</button></div></div>
  ${cash?.items.length ? `<div class="card ${cash.short ? 'alert' : ''}"><div class="row-between"><div><b>${cash.short ? `${money(cash.short)} short for the next ${cash.days} days` : `Enough for the next ${cash.days} days`}</b><div class="muted small">${money(cash.need)} due, ${money(cash.have)} in your bank at last update</div></div>${chip('landmark')}</div></div>` : ''}
  <div class="card"><h2>Next 30 days</h2>${upcomingList(upcoming(state, 30))}</div>
  <div class="card"><h2>Your SIPs ${total ? `<span class="muted small">· ${money(total)} a month</span>` : ''}</h2>${rows ? `<ul class="list">${rows}</ul>` : '<div class="muted small">No SIPs yet. Add each one with its debit date and you\'ll be reminded every month.</div>'}</div>
  ${auto.length ? `<div class="card"><h2>Other monthly payments <span class="muted small">· ${money(auto.reduce((a, r) => a + r.amount, 0))} a month</span></h2><p class="small muted">Found in your statements. Tap Remind for the ones you pay yourself.</p>
    <ul class="list">${auto.map((r) => `<li>${chip(CAT_ICON[r.cat] || 'circle-ellipsis')}<div class="grow"><b>${esc(r.name)}</b><div class="muted small">${money(r.amount)} around the ${ordinal(r.day)}</div></div><button class="btn small" data-action="rem-from" data-id="${esc(r.key)}">Remind</button></li>`).join('')}</ul></div>` : ''}
  <div class="card" data-tour="calendar"><h2>Alerts when the app is closed</h2>
    ${calOld ? '<div class="callout warn small">Your reminders changed since you added them to the calendar. Add them again.</div>' : cal ? `<div class="callout small">Added to your calendar ${agoWords(cal.on)}.</div>` : ''}
    <p class="small">Puts a year of 9 am events in your phone's calendar: 3 days before a card bill and on the day, 1 day before a SIP, 2 before an EMI, 7 before a premium.</p>
    <label class="check small"><input type="checkbox" data-calnames ${state.settings.calNames ? 'checked' : ''}> Show names such as the card or fund. Leave this off if your calendar syncs to Google. Amounts are never included.</label>
    <div class="toolbar"><button class="btn primary" data-action="export-ics">${cal ? 'Add again' : 'Add to my calendar'}</button><button class="btn" data-action="enable-notify">${state.settings.notifications ? 'Turn off app alerts' : 'Turn on app alerts'}</button></div>
    <details class="small"><summary>How do I open the calendar file?</summary><ol><li>Tap the button; a file called <i>wealth-os-reminders.ics</i> downloads.</li><li>Open it from your notifications or the Files app and choose your calendar app.</li><li>Tap <b>Add all</b>. Adding again updates the same events. To remove something you deleted here, search your calendar for <i>Wealth OS</i>.</li></ol></details>
    <p class="small muted">App alerts show when you open the app. If it is installed on your home screen, Chrome may also show them in the background, at times it chooses, so use the calendar for anything important.</p></div>
  ${total ? `<div class="card"><h2>Where your SIPs can take you</h2><p class="muted small">${money(total)} a month with a ${pct(avgStep, 0)} yearly step-up, at an assumed 12% a year (not guaranteed).</p>
    <div class="hero-row">${[10, 15, 20].map((y) => `<div><div class="label">${y} years</div><b>${short(F.sipFutureValue(total, 12, y, avgStep))}</b></div>`).join('')}</div></div>` : ''}`;
};
const ordinal = (n) => `${n}${[11, 12, 13].includes(n % 100) ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th')}`;

// ---------- guided setup ----------
const IMPORT_HELP = {
  'import-cas': {
    title: 'Get your mutual-fund holdings',
    steps: ['Open the <b>Groww</b> app → profile → <b>Reports</b> → <b>Mutual funds</b> → download the <b>holdings statement</b> (.xlsx).', 'Come back here and tap the button below.', 'Funds held outside Groww (for example bought on the SBI MF site)? Add them from <b>Investments → + Add</b>, or later pick a CAMS/KFintech statement PDF if you ever get one; both work.'],
    button: 'Pick the holdings file', note: 'Re-importing next month updates the same funds instead of adding them twice.',
  },
  'import-broker': {
    title: 'Get your stock holdings report',
    steps: ['Open the <b>Groww</b> app → tap your profile → <b>Reports</b> (names change now and then).', 'Download the <b>Stocks holdings statement</b> (.xlsx).', 'Come back here and tap the button below.'],
    button: 'Pick the holdings file', note: 'Zerodha, Upstox and others work the same way: download the holdings report as Excel or CSV.',
  },
};
const cardSetupFields = () => [
  { key: 'name', label: 'Card name', required: true, default: `SBI Card ${state.cards.length + 1}` },
  { key: 'limit', label: 'Credit limit', type: 'number' },
  { key: 'statementDay', label: 'Statement date (day of month)', type: 'number', required: true, default: 1, hint: 'Printed on your card statement' },
  { key: 'dueDay', label: 'Payment due date (day of month)', type: 'number', required: true, default: 20 },
  { key: 'outstanding', label: 'Amount you owe right now', type: 'number', default: 0 },
  { key: 'annualFee', label: 'Annual fee', type: 'number', default: 0 },
];
const loanFields = () => [{ key: 'name', label: 'Loan', required: true, placeholder: 'Home loan' }, { key: 'outstanding', label: 'Outstanding', type: 'number' }, { key: 'rate', label: 'Interest % / yr', type: 'number' }, { key: 'emi', label: 'EMI', type: 'number' }, { key: 'emiDay', label: 'EMI day of the month', type: 'number', hint: 'To be reminded' }];
const setupFields = (a) => (a.how === 'card' ? cardSetupFields() : a.how === 'loan' ? loanFields() : quickForms[a.how].fields);

function setupList() {
  return T.ACCOUNTS.filter((a) => state.setup.have.includes(a.id));
}
function addedFor(a) {
  if (a.id === 'cards') return state.cards.map((c) => c.name);
  if (a.id === 'loans') return state.liabilities.map((l) => l.name);
  const types = { mf: ['mutual_fund'], stocks: ['stock', 'etf'], epf: ['epf'], nps: ['nps'], ppf: ['ppf'], fd: ['fd'], rd: ['rd'], savings: ['cash'], insurance: ['insurance'], gold: ['gold', 'real_estate', 'other', 'crypto', 'bond'] }[a.id] || [];
  return state.holdings.filter((h) => types.includes(h.type)).map((h) => `${h.name} · ${short(holdingValue(h))}`);
}

pages.setup = () => {
  const list = setupList();
  const firstOpen = list.findIndex((x) => !x.has(state) && !state.setup.skipped.includes(x.id));
  const step = state._setupStep ?? (!list.length ? 0 : firstOpen === -1 ? list.length + 1 : firstOpen + 1);
  state._setupStep = step; // stay on this step while adding several (e.g. two cards)
  if (step === 0 || !list.length) {
    const chosen = new Set(state.setup.have.length ? state.setup.have : T.ACCOUNTS.filter((a) => a.has(state)).map((a) => a.id));
    return `
    <div class="page-head"><div><h1>What do you have?</h1><div class="muted">Tap everything that applies. We'll go through them one at a time.</div></div></div>
    <div class="tiles">${T.ACCOUNTS.map((a) => `<label class="tile"><input type="checkbox" data-have="${a.id}" ${chosen.has(a.id) ? 'checked' : ''}>${chip(a.icon)}<span><b>${esc(a.label)}</b><small>${esc(a.sub)}</small></span>${a.has(state) ? '<span class="badge">added</span>' : ''}</label>`).join('')}</div>
    <div class="sticky-actions"><button class="btn primary big" data-action="setup-start">Continue</button></div>`;
  }
  if (step > list.length) {
    return `
    <div class="page-head"><div><h1>You're set up 🎉</h1><div class="muted">From now on, Home shows what needs doing. Once a month, open <b>Update</b>.</div></div></div>
    <div class="card"><ul class="list">${list.map((a) => `<li>${chip(a.icon)}<div class="grow"><b>${esc(a.label)}</b><div class="muted small">${a.has(state) ? esc(addedFor(a).slice(0, 3).join(', ')) : 'Skipped. Add it any time.'}</div></div>${a.has(state) ? '<span class="status good"><span class="ink">Added</span></span>' : `<button class="btn small" data-action="setup-goto" data-i="${list.indexOf(a) + 1}">Add now</button>`}</li>`).join('')}</ul></div>
    <div class="card"><h2>One last thing: reminders</h2><p class="small">Put every SIP, card due date and premium in your phone's calendar so you're reminded even when this app is closed.</p>
      <button class="btn primary" data-action="export-ics">Add to my calendar</button></div>
    <div class="sticky-actions"><a class="btn primary big" href="#dashboard" data-action="setup-finish">Go to Home</a><button class="btn ghost" data-action="setup-goto" data-i="0">Change my list</button></div>`;
  }
  const a = list[step - 1];
  const added = addedFor(a);
  const head = `<div class="setup-head"><div class="muted small">Step ${step} of ${list.length}</div>${meter((step - 1) / list.length)}<h1>${esc(a.label)}</h1></div>`;
  const nav = `<div class="sticky-actions"><button class="btn primary big" data-action="setup-goto" data-i="${step + 1}">${added.length ? 'Next' : 'Skip for now'}</button>${step > 1 ? `<button class="btn ghost" data-action="setup-goto" data-i="${step - 1}">Back</button>` : `<button class="btn ghost" data-action="setup-goto" data-i="0">Back</button>`}</div>`;
  const addedHtml = added.length ? `<div class="card done-card"><b>✓ Added</b><ul class="small">${added.slice(0, 8).map((x) => `<li>${esc(x)}</li>`).join('')}${added.length > 8 ? `<li>and ${added.length - 8} more</li>` : ''}</ul></div>` : '';
  if (a.how.startsWith('import')) {
    const help = IMPORT_HELP[a.how];
    return `${head}${addedHtml}${pending ? previewHtml() : `
      <div class="card"><h2>${help.title}</h2><ol class="steps">${help.steps.map((s) => `<li>${s}</li>`).join('')}</ol>
      <label class="btn primary big">${help.button}<input type="file" accept=".pdf,.xlsx,.xls,.csv,.json,application/pdf" data-importfile multiple hidden></label>
      <p class="small muted">${help.note} The file is read on this phone; nothing is uploaded.</p>
      ${a.id === 'mf' ? '<details class="small"><summary>No statement yet? Add funds by name instead</summary><p>Go to <a href="#holdings">Investments</a> → <i>Add a mutual fund by name</i>. You\'ll need to type units and amount invested yourself.</p></details>' : ''}</div>`}${nav}`;
  }
  const showForm = !added.length || state._setupAnother;
  const where = a.where ? `<p class="small muted">Where to find it: ${esc(a.where)}</p>` : '';
  return `${head}${addedHtml}${showForm ? `
    <div class="card"><h2>${added.length ? 'Add another' : `Add your ${esc(a.label.toLowerCase())}`}</h2>${where}
      <form data-setupform="${a.id}" class="form-grid">${setupFields(a).map((f) => fieldHtml(f, undefined, 's')).join('')}</form>
      <div class="toolbar"><button class="btn primary" data-action="setup-save" data-id="${a.id}">Save</button>${added.length ? '<button class="btn ghost" data-action="setup-another" data-on="0">Cancel</button>' : ''}</div></div>`
    : (a.multi ? `<button class="btn" data-action="setup-another" data-on="1">+ Add another ${esc(a.label.toLowerCase().replace(/s$/, ''))}</button>` : '')}${nav}`;
};

// ---------- monthly update ----------
// ---------- statements from your apps (bank, card, EPF, NPS, insurance), read on the device ----------
const APP_SOURCES = [
  { id: 'yono', icon: '🏦', name: 'SBI savings (YONO)', log: 'bank:SBI', steps: ['Open <b>YONO SBI</b> → <b>Accounts</b> → tap your savings account.', 'Tap <b>Account statement</b> (or "Download statement"), choose <b>last month</b> or a date range.', 'Download as <b>PDF</b>. It is password-protected: when you pick it here, enter the password, or fill in your birth date and mobile digits and the usual formats are tried for you.', 'Come back and tap <b>Pick files</b>.'] },
  { id: 'canara', icon: '🏦', name: 'Canara Bank (ai1)', log: 'bank:Canara Bank', steps: ['Open <b>Canara ai1</b> → <b>Accounts</b> → your account → <b>Statement</b>.', 'Choose the period (last month) and <b>Download</b> the PDF. If it is protected, the app tries the usual passwords for you.', 'Come back and tap <b>Pick files</b>.'] },
  { id: 'card', icon: '💳', name: 'SBI credit card bills', log: 'card:', steps: ['Open the <b>SBI Card</b> app → <b>Statements</b> → pick the month → <b>Download</b>. The same PDF also arrives by email each month.', 'It is password-protected; the password rule is printed in the statement email.', 'Pick it here. Do this for each card; the bill, due date and spends by category are read.'] },
  { id: 'epf', icon: '🏢', name: 'EPF passbook', log: 'epf:', steps: ['Open <b>UMANG</b> → EPFO → <b>View Passbook</b> → your member ID → <b>Download</b>. Or sign in at <b>passbook.epfindia.gov.in</b> and download the passbook PDF.', 'Pick it here. Every month\'s contribution is recorded separately.'] },
  { id: 'nps', icon: '🧓', name: 'NPS (Protean)', log: 'nps:', steps: ['Open the <b>NPS by Protean</b> app → <b>Transaction statement</b>, choose the period, download (or email) the PDF.', 'Pick it here. The value and units of each scheme, and every contribution, are read.'] },
  { id: 'sbilife', icon: '🛡️', name: 'SBI Life (Smart Care)', log: 'insurance:SBI Life', steps: ['Open <b>SBI Life Smart Care</b> → your policy → <b>Transaction cum unit statement</b> (for ULIPs) or <b>Premium paid certificate</b> → download the PDF.', 'Pick it here. Fund value, next due date and premiums are read.'] },
  { id: 'lic', icon: '🛡️', name: 'LIC (LIC Digital)', log: 'insurance:LIC', steps: ['Open <b>LIC Digital</b> → your policy → <b>Premium paid statement</b> or <b>Policy status</b> → download the PDF.', 'For a market-linked policy, pick the <b>Statement of Product Value</b> instead: it has the fund value, units, cover and everything you have paid.', 'Pick it here.'] },
  { id: 'sbimf', icon: '📈', name: 'SBI Mutual Fund (YONO)', log: 'sbimf', steps: ['Open <b>YONO</b> → <b>Investments</b> → <b>Mutual funds</b> → <b>Statement</b>, and download the folio statement PDF.', 'Pick it here. Units, value, cost and each purchase are read for every fund in the folio.'] },
  { id: 'groww', icon: '📈', name: 'Groww stocks & mutual funds', log: 'groww', steps: ['Open <b>Groww</b> → profile → <b>Reports</b>.', 'Download the <b>Stocks holdings</b> and the <b>Mutual funds holdings</b> statements (.xlsx).', 'Pick each here. Holdings are updated, not added twice.', 'For <a href="#gains">capital gains</a>, also download the <b>Order history</b> from your first purchase. Once is enough, then again after you buy or sell.'] },
];

let stmt = null; // {fileName, parsed, target}
const STMT_TYPES = { bank: ['cash'], epf: ['epf'], nps: ['nps'], insurance: ['insurance'] };
const stmtLogKey = (p) => `${p.kind}:${p.bank || p.issuer || p.insurer || ''}`;

const tierOf = (h) => h.tier || (/tier\s*-?\s*(II|2)\b/i.test(h.name) ? 'II' : 'I');
const npsParts = (p) => state.holdings.filter((h) => h.type === 'nps' && tierOf(h) === (p.tier || 'I'));
function stmtTargets(p) {
  if (p.kind === 'card') return state.cards.map((c) => ({ key: `c:${c.id}`, name: c.name, match: !!p.last4 && c.last4 === p.last4 }));
  const hs = p.kind === 'nps' ? npsParts(p) : state.holdings.filter((h) => (STMT_TYPES[p.kind] || []).includes(h.type));
  const out = hs.map((h) => ({ key: `h:${h.id}`, name: h.name,
    match: (!!p.last4 && h.last4 === p.last4) || (!!p.policyNo && h.policyNo === p.policyNo) || (!!p.pran && h.pran === p.pran) || (!!p.memberId && h.memberId === p.memberId) }));
  if (p.kind === 'nps' && hs.length > 1) out.unshift({ key: 'nps:all', name: `All NPS parts together (${hs.length})`, match: true });
  return out;
}
function defaultTarget(p) {
  const t = stmtTargets(p);
  const m = t.find((x) => x.match);
  if (m) return m.key;
  if (p.kind === 'insurance') { // same insurer, and not a policy known by another number
    const fits = t.filter((x) => { const h = state.holdings.find((y) => `h:${y.id}` === x.key), who = `${h.account} ${h.name}`; return !(h.policyNo && p.policyNo) && (!p.insurer || new RegExp(p.insurer.split(' ')[0] === 'LIC' ? '\\bLIC\\b' : 'sbi', 'i').test(who)); });
    return fits.length === 1 ? fits[0].key : 'new';
  }
  if (p.kind === 'bank') { // never put one bank's statement into another bank's account
    const bankOf = (h) => h.account && St.bankIdentity(h.account).bank || St.bankIdentity(h.name).bank;
    const fits = t.filter((x) => { const h = state.holdings.find((y) => `h:${y.id}` === x.key); return !h.last4 && (!p.bank || !bankOf(h) || bankOf(h) === p.bank); });
    return fits.length === 1 && (p.bank || t.length === 1) ? fits[0].key : 'new';
  }
  if (t.length === 1 && !(p.kind === 'bank' && p.last4 && state.holdings.find((h) => h.id === t[0].key.slice(2))?.last4)) return t[0].key;
  if (p.kind === 'card' && t.length) return t.find((x) => !state.cards.find((c) => `c:${c.id}` === x.key)?.last4)?.key || 'new';
  return t.length && p.kind !== 'bank' && p.kind !== 'card' ? t[0].key : 'new';
}
function newAccountName(p) {
  if (p.kind === 'bank') return `${p.bank || 'Bank'} savings${p.last4 ? ` ••${p.last4}` : ''}`;
  if (p.kind === 'card') return `${p.issuer || 'Credit card'}${p.last4 ? ` ••${p.last4}` : ''}`;
  if (p.kind === 'epf') return 'EPF';
  if (p.kind === 'nps') return `NPS Tier ${p.tier || 'I'}`;
  return `${p.insurer || 'Insurance'} policy${p.policyNo ? ` ${p.policyNo}` : ''}`;
}

// ---------- intake: any number of files, picked or shared from another app ----------
// Files that read cleanly and belong to an account you already have are saved without asking.
// Anything doubtful waits for you, one at a time, after the rest are done.
let batch = null; // {files, review, saved: [], left: [], snap, facts}
let pumping = false;
const persisted = () => JSON.stringify(Object.fromEntries(Object.entries(state).filter(([k]) => !k.startsWith('_'))));
const reviewing = () => !!(stmt || pending || pasted);

function intake(files) {
  if (!batch) batch = { files: [], review: [], saved: [], left: [], snap: persisted(), facts: null };
  batch.files.push(...files);
  return pump();
}
async function pump() {
  if (pumping || !batch || reviewing()) return;
  pumping = true;
  try {
    while (batch.files.length) {
      const f = batch.files.shift();
      toast(`Reading ${f.name}…`);
      try { await readFile(f); } catch (e) { console.error(e); batch.left.push({ name: f.name, why: e.message || 'could not be read' }); }
    }
    while (batch.review.length) {
      const r = batch.review.shift();
      if (batch.saved.length) persist(); // what is already in stays in, even if the app is closed during a review
      if (r.parsed && canAutoSave(r.parsed)) { storeStatement(r.fileName, r.parsed, defaultTarget(r.parsed)); continue; }
      if (r.parsed) stmt = { fileName: r.fileName, parsed: r.parsed, target: defaultTarget(r.parsed) };
      else { pending = r.pending; recomputePending(); }
      if (location.hash !== '#add') location.hash = '#add'; else render();
      return scrollTo(0, 0);
    }
  } finally { pumping = false; }
  finishBatch();
}
function finishBatch() {
  const b = batch;
  if (b.saved.length) persist();
  batch = null;
  if (!b.saved.length && !b.left.length) return render();
  state._result = { saved: b.saved, left: b.left, snap: b.saved.length ? b.snap : null };
  if (location.hash && location.hash !== '#dashboard') location.hash = '#dashboard'; else render();
  scrollTo(0, 0);
}
/** Safe to save unseen: known account, no warnings, and the figures inside the file agree with each other. */
function canAutoSave(p) {
  if (p.warnings?.length) return false;
  const t = stmtTargets(p), known = t.some((x) => x.match);
  if (p.kind === 'bank') return known && !!p.current && p.txns.length > 1 && p.consistency >= 0.99;
  if (p.kind === 'card') return known && p.summary.bill != null && !!p.summary.dueDate && p.txns.length > 0;
  if (p.kind === 'nps' && !p.verified) return false;
  if (p.kind === 'epf' || p.kind === 'nps') return !!p.current && (known || t.length === 1);
  return p.kind === 'insurance' && known && (p.verified || (!p.current && !p.sample && p.premiums.length > 0));
}
function openStatement(fileName, parsed) {
  if (canAutoSave(parsed)) storeStatement(fileName, parsed, defaultTarget(parsed));
  else batch.review.push({ fileName, parsed });
}
function saveOrders(p) {
  const had = new Set((state.orders || []).map((o) => o.id)), n = Gn.addOrders(state, p.fresh, uid), r = followOrders(state.orders.filter((o) => !had.has(o.id)));
  batch.saved.push(`${p.source || 'Orders'}: ${plural(n, 'order')} added${r.made.length ? `, ${plural(r.made.length, 'investment')} created from them` : ''}${r.updated.length ? `, ${plural(r.updated.length, 'holding')} updated` : ''}${r.ask.length ? `. ${plural(r.ask.length, 'question')} waiting under Capital gains` : ''}`);
  if (r.made.length) refreshNavs(true);
}
function openHoldings(p) {
  if (p.kind === 'trades' && p.rows) p.kind = 'orders'; // the Trading journal is a choice in the preview
  pending = p; recomputePending(); pending = null;
  if (p.kind === 'orders' && p.parsed.items.length && !p.parsed.unread) {
    if (!p.fresh.length) return batch.saved.push(`${p.source || 'Orders'}: nothing new, all ${plural(p.parsed.items.length, 'order')} were already here`);
    if (Gn.orderGroups(state, p.fresh).every((g) => g.holding)) return saveOrders(p);
  }
  const sure = !p.ask && p.kind === 'holdings' && p.plan.length && p.plan.every((r) => r.action === 'update' && r.item.units > 0 && r.item.price > 0) && new Set(p.plan.map((r) => r.match)).size === p.plan.length;
  if (!sure) return batch.review.push({ pending: p });
  I.applyImport(state, p.plan, p.kind, uid);
  batch.saved.push(`${p.source || 'Holdings'}: ${plural(p.plan.length, 'holding')} updated`);
}
function undoBatch() {
  const snap = state._result?.snap;
  if (!snap) return;
  state = Store.importJson(snap); Store.save(state); render(); toast('Undone.');
}
function resultHtml() {
  const r = state._result;
  if (!r) return '';
  return `<div class="card" id="intake-result"><h2>${r.saved.length ? `Added ${plural(r.saved.length, 'file')}` : 'Nothing added'}</h2>
    <ul class="list">${r.saved.map((x) => `<li><span>✓</span><div class="grow">${esc(x)}</div></li>`).join('')}${r.left.map((x) => `<li><div class="grow"><b>${esc(x.name)}</b><div class="small neg">Not added: ${esc(x.why)}</div></div></li>`).join('')}</ul>
    ${r.left.length ? '<a class="btn" href="#add">Try again</a> ' : ''}${r.snap ? '<button class="btn" data-action="intake-undo">Undo</button> ' : ''}${r.saved.length && Bk.isOn() && !Bk.isAuto() ? '<button class="btn primary" data-action="share-backup">Send backup to Drive</button> ' : ''}<button class="btn" data-action="intake-done">OK</button></div>`;
}

/** Files or text sent here with the phone's Share button (the service worker leaves them in a private cache). */
async function openShared() {
  if (!('caches' in window)) return;
  const box = await caches.open('wealth-os-inbox'), keys = await box.keys(), files = [];
  let text = '';
  for (const k of keys) {
    const res = await box.match(k), name = decodeURIComponent(res.headers.get('x-name') || '');
    if (name) files.push(new File([await res.blob()], name, { type: res.headers.get('content-type') || '' })); else text = await res.text();
    await box.delete(k);
  }
  if (files.length) return intake(files);
  if (text) readPaste(text);
}

function stmtSummaryHtml(p) {
  const s = p.summary || {};
  const li = (k, v) => (v == null || v === '' ? '' : `<li><div class="grow">${k}</div><b>${v}</b></li>`);
  if (p.kind === 'bank') return li('Bank', esc(p.bank || '—')) + li('Account ending', esc(p.last4 || '—')) + li('Transactions', p.txns.length) + li('Closing balance', p.current ? `${money(p.current.value, 2)} <small class="muted">on ${fmtDate(p.current.date)}</small>` : null);
  if (p.kind === 'card') return li('Card ending', esc(p.last4 || '—')) + li('Total due', money(s.bill, 2)) + li('Minimum due', money(s.minDue, 2)) + li('Pay by', s.dueDate ? fmtDate(s.dueDate) : null) + li('Spent this bill', money(s.spend)) + li('Credit limit', s.limit ? money(s.limit) : null);
  if (p.kind === 'epf') return li('Balance', money(s.balance)) + li('Your share', money(s.employee)) + li("Employer's share", money(s.employer)) + li('Interest credited in this file', s.interest ? money(s.interest) : 'none yet') + li('Months', Object.keys(p.months).length);
  if (p.kind === 'nps') return li('PRAN', p.pran ? `••${esc(p.pran.slice(-4))}` : null) + li('Value', s.value != null ? `${money(s.value, 2)} <small class="muted">${s.date ? `on ${fmtDate(s.date)}` : ''}</small>` : null) + li('Total contributed', s.contributions != null ? money(s.contributions) : null)
    + (p.schemes || []).map((x) => li(`${esc(schemeName(x.name))}<div class="muted small">${unitsNav(x)}</div>`, money(x.value, 2))).join('')
    + li('Contributions in this file', p.contribs?.length ? `${p.contribs.length}, ${money(p.contribs.reduce((a, c) => a + c.amount, 0))}` : 'none found');
  return li('Insurer', esc(p.insurer || '—')) + li('Policy', esc(p.policyNo || '—')) + li('Fund value', s.fundValue != null ? money(s.fundValue, 2) : null) + li(p.premiumsCounted ? `Premiums paid so far (${p.premiumsCounted} counted from the dates)` : 'Total premiums paid so far', s.paidToDate ? money(s.paidToDate, 2) : null) + li('Next premium due', s.nextDue ? fmtDate(s.nextDue) : null) + li('Sum assured', s.sumAssured ? money(s.sumAssured) : null) + (p.schemes || []).map((x) => li(`${esc(schemeName(x.name))}<div class="muted small">${unitsNav(x)}</div>`, money(x.value, 2))).join('') + li(p.netPremiums ? 'Invested from premiums, after charges' : 'Premiums in this document', p.premiums?.length ? money(p.premiums.reduce((a, x) => a + x.amount, 0)) : null);
}
function stmtMonthsHtml(p) {
  const ms = Object.keys(p.months || {}).sort();
  if (!ms.length) return '';
  const cell = (m) => {
    const x = p.months[m];
    if (p.kind === 'bank') return `in ${money(x.credits)} · out ${money(x.debits)}${x.end != null ? ` · closing <b>${money(x.end)}</b>` : ''}`;
    if (p.kind === 'card') return `bill <b>${money(x.bill)}</b> · spent ${money(x.spend)}`;
    return `${x.added ? `put in <b>${money(x.added)}</b>` : ''}${x.interest ? `${x.added ? ' · ' : ''}interest <b>${money(x.interest)}</b>` : ''}${(x.added || x.interest) && x.end != null ? ' · ' : ''}${x.end != null ? `value ${money(x.end)}` : ''}` || '—';
  };
  const have = (m) => (stmt.target && stmt.target !== 'new' && L.ensureLedger(state).months[m]?.[stmt.target]?.src === 'statement');
  return `<h3>Month by month</h3><ul class="list">${ms.map((m) => `<li><div class="grow"><b style="white-space:nowrap">${L.monthLabel(m)}</b>${have(m) ? '<div class="muted small">replaces saved</div>' : ''}</div><div class="r small">${cell(m)}</div></li>`).join('')}</ul>`;
}
function stmtPreviewHtml() {
  const p = stmt.parsed;
  const targets = stmtTargets(p);
  const saveable = Object.keys(p.months || {}).length > 0 || (p.kind === 'insurance' && !!(p.summary.paidToDate || p.summary.nextDue));
  return `<div class="card" id="stmt-preview"><h2>${esc(St.KIND_LABEL[p.kind] || 'Statement')}${saveable ? '' : ' — nothing could be read'}</h2>
    <div class="muted small">${esc(stmt.fileName)} · read on this phone, nothing uploaded</div>
    ${(p.warnings || []).map((w) => `<div class="callout warn small">${esc(w)}</div>`).join('')}
    <ul class="list facts">${stmtSummaryHtml(p)}</ul>
    ${stmtMonthsHtml(p)}
    ${p.txns?.length ? `<details class="small"><summary>See all ${p.txns.length} transactions</summary><ul class="txns">${p.txns.map((t) => `<li class="txn"><span class="grow"><b>${esc(M.payee(t.desc))}</b><small class="muted">${fmtDate(t.date)}</small></span><b class="${t.amount > 0 ? 'pos' : ''}">${t.amount > 0 ? '+' : ''}${money(Math.abs(t.amount), 2)}</b></li>`).join('')}</ul></details>` : ''}
    ${p.sample ? `<details class="small" open><summary>What the reader saw in this file</summary>
      <p class="muted">Numbers show as 9 and names as Xxxx, so it can be sent for fixing. Look through it first.</p>
      <button class="btn small primary" data-action="stmt-copy">Copy</button> ${p.kind === 'bank' || p.kind === 'card' || p.kind === 'unknown' ? '<button class="btn small" data-action="to-paste">Paste the text instead</button>' : ''}
      <pre class="sample" id="stmt-sample">${esc(p.sample.length ? p.sample.join('\n') : '(no text found: the PDF may be a scanned image)')}</pre>
      </details>` : ''}
    ${p.kind === 'insurance' && p.tableUnproved && !p.current ? '<label class="field"><span>Fund value shown in the Smart Care app (optional)</span><input id="stmt-fundvalue" type="number" inputmode="decimal" min="0" step="any" placeholder="₹"></label>' : ''}
    ${saveable ? `<label class="field"><span>Save to</span><select data-stmttarget>
      ${targets.map((t) => `<option value="${t.key}" ${stmt.target === t.key ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}
      <option value="new" ${stmt.target === 'new' ? 'selected' : ''}>New account: ${esc(newAccountName(p))}</option></select>
      <div class="hint">Each month is kept separately. Saving a month again replaces it; nothing is added up twice.</div></label>` : ''}
    <div class="sticky-actions"><button class="btn" data-action="stmt-cancel">${saveable ? 'Cancel' : 'Close'}</button> ${saveable ? '<button class="btn primary big" data-action="stmt-save">Save</button>' : ''}</div></div>`;
}

function createAccountFor(p) {
  const s = p.summary || {};
  const base = { id: uid(), units: 0, price: 0, txns: [], updatedAt: '', startDate: '' };
  if (p.kind === 'card') {
    const c = { id: uid(), name: newAccountName(p), bank: p.issuer || 'Card', last4: p.last4 || '', limit: s.limit || 0, outstanding: 0, statementDay: 1, dueDays: 20,
      rewards: /sbi/i.test(p.issuer || '') ? 'online:2.5, other:1' : 'other:1', feeWaiverSpend: 0, spendYTD: 0, revolving: false };
    state.cards.push(c); return `c:${c.id}`;
  }
  let h;
  if (p.kind === 'bank') h = { ...base, name: newAccountName(p), type: 'cash', assetClass: 'cash', account: p.bank || '', last4: p.last4 || '', value: 0, invested: 0 };
  else if (p.kind === 'epf') h = { ...base, name: 'EPF', type: 'epf', assetClass: 'debt', account: 'EPFO', memberId: p.memberId || '', value: 0, invested: 0 };
  else if (p.kind === 'nps') h = { ...base, name: newAccountName(p), type: 'nps', assetClass: 'equity', account: 'NPS', tier: p.tier || 'I', pran: p.pran || '', value: 0, invested: s.contributions || 0 };
  else h = { ...base, name: newAccountName(p), type: 'insurance', assetClass: s.fundValue != null ? 'equity' : 'debt', account: p.insurer || '', policyNo: p.policyNo || '', policyKind: s.fundValue != null ? 'ulip' : 'endowment',
    value: 0, invested: s.paidToDate || 0, costUnknown: !s.paidToDate, premium: s.premium || 0, premiumFreq: 12, premiumDue: '', sumAssured: s.sumAssured || 0 };
  state.holdings.push(h); return `h:${h.id}`;
}

/** Apply the statement's latest figures to the account itself (only if they are newer than what it has). */
function updateAccountFrom(key, p, share = 1) {
  const s = p.summary || {};
  const cur = p.current;
  const newer = (obj) => !obj.updatedAt || !cur?.date || cur.date >= obj.updatedAt;
  if (key.startsWith('c:')) {
    const c = state.cards.find((x) => `c:${x.id}` === key);
    if (!c) return;
    if (p.last4 && !c.last4) c.last4 = p.last4;
    if (s.limit) c.limit = s.limit;
    if (s.statementDate) {
      c.statementDay = +s.statementDate.slice(8, 10);
      if (s.dueDate) c.dueDay = +s.dueDate.slice(8, 10);
      if (s.dueDate) c.dueDays = Math.max(1, F.daysBetween(s.statementDate, s.dueDate));
    }
    const again = c.lastBill?.settled && c.lastBill.date === s.statementDate; // the same bill picked again after it was paid
    if (s.bill != null && newer(c) && !again) { c.outstanding = Math.max(0, s.bill); c.updatedAt = s.statementDate || todayIso(); c.lastBill = { bill: s.bill, minDue: s.minDue, dueDate: s.dueDate, date: s.statementDate }; }
    return;
  }
  const h = state.holdings.find((x) => `h:${x.id}` === key);
  if (!h) return;
  if (p.kind === 'bank' && p.bank && h.account !== p.bank && (!h.account || (h.last4 && h.last4 === p.last4))) { // the bank was misread before
    const was = newAccountName({ kind: 'bank', bank: h.account, last4: h.last4 });
    h.account = p.bank;
    if (h.name === was || /^(SBI|Bank) savings\b/.test(h.name)) h.name = newAccountName(p);
  }
  if (p.last4 && !h.last4) { h.last4 = p.last4; if (p.kind === 'bank' && !h.name.includes(p.last4)) h.name += ` ••${p.last4}`; }
  if (p.pran && !h.pran) h.pran = p.pran;
  if (p.policyNo && !h.policyNo) h.policyNo = p.policyNo;
  if (p.memberId && !h.memberId) h.memberId = p.memberId;
  // a value typed by hand in the last few days gives way to the statement, whose date is always a little behind
  const typedGain = p.kind === 'epf' && !h.ledger?.length && (!h.memberId || h.memberId === p.memberId && h.costUnknown === false) && hasCost(h) && holdingValue(h) > +h.invested ? { amount: holdingValue(h) - h.invested, date: h.updatedAt || todayIso() } : null;
  const used = !!cur && (newer(h) || (p.kind === 'epf' && cur.date.slice(0, 7) >= String(h.updatedAt).slice(0, 7)) || (['nps', 'insurance'].includes(p.kind) && !h.schemes?.length && h.updatedAt && F.daysBetween(cur.date, h.updatedAt) <= 10));
  if (cur && !used && ['nps', 'insurance'].includes(p.kind)) toast(`This ${p.kind === 'nps' ? 'NPS' : 'policy'} statement is older than the value you have, so the value was kept.`);
  if (used) { h.value = Math.round(cur.value * share * 100) / 100; h.units = 0; h.updatedAt = cur.date || todayIso(); }
  if (p.kind === 'nps') {
    h.tier = p.tier || 'I';
    if (used && s.contributions) h.invested = Math.round((s.contributions - (s.withdrawn || 0)) * share);
    if (used) h.schemes = p.schemes || [];
    if (p.contribs?.length) { // this statement replaces what an earlier one said about the same dates
      const one = (c, type) => ({ ...c, type, amount: Math.round(c.amount * share * 100) / 100 });
      h.ledger = L.mergeRows(h.ledger, [...p.contribs.map((c) => one(c, 'in')), ...(p.charges || []).map((c) => one(c, 'charge'))]);
      const paid = h.ledger.filter((c) => c.type === 'in');
      if (Math.abs(paid.reduce((a, c) => a + c.amount, 0) - h.invested) <= Math.max(2, h.invested * 0.001)) h.txns = paid.map((c) => ({ date: c.date, amount: c.amount, units: 0 })); // complete history: a true yearly return
    }
  }
  if (p.kind === 'epf' && s.employee != null) {
    h.ledger = L.mergeRows(h.ledger, p.rows || []);
    if (p.interestUpto > (h.interestUpto || '')) h.interestUpto = p.interestUpto;
    if (typedGain) h.typedGain = typedGain;
    epfCost(h);
  }
  if (p.kind === 'insurance') {
    if (s.nextDue && (!h.premiumDue || s.nextDue > h.premiumDue)) h.premiumDue = s.nextDue;
    if (s.sumAssured) h.sumAssured = s.sumAssured;
    if (s.premium && !+h.premium) h.premium = s.premium;
    if (used && p.schemes?.length) { h.schemes = p.schemes; h.policyKind = 'ulip'; }
    const rows = [...(p.premiums || []).map((c) => ({ ...c, what: p.netPremiums ? 'Premium invested, after charges' : 'Premium', type: 'in' })), ...(p.charges || []).map((c) => ({ ...c, type: 'charge' }))];
    if (rows.length) {
      const same = (a, b) => a.date === b.date && a.type === b.type && a.what === b.what;
      h.ledger = [...(h.ledger || []).filter((c) => !rows.some((r) => same(r, c))), ...rows].sort((a, b) => (a.date < b.date ? 1 : -1));
      const paid = h.ledger.filter((c) => c.type === 'in' && c.what === 'Premium');
      const t = paid.reduce((a, c) => a + c.amount, 0);
      if (paid.length && Math.abs(t - h.invested) <= 2) h.txns = paid.map((c) => ({ date: c.date, amount: c.amount, units: 0 })); // every premium is here: a true yearly return
    }
    if (s.paidToDate > (+h.invested || 0)) { h.invested = Math.round(s.paidToDate); h.costUnknown = false; }
  }
}

/** EPF: what was paid in = balance minus the interest credited. A gain you typed yourself covers the time before the passbooks. */
function epfCost(h) {
  const credits = (h.ledger || []).filter((c) => c.type === 'interest'), sum = (l) => l.reduce((a, c) => a + c.amount, 0), t = h.typedGain;
  h.invested = Math.max(0, Math.round((holdingValue(h) - sum(credits) - (t ? Math.max(0, t.amount - sum(credits.filter((c) => c.date <= t.date))) : 0)) * 100) / 100);
}

const scaleMonths = (months, k) => Object.fromEntries(Object.entries(months).map(([m, x]) => [m, Object.fromEntries(Object.entries(x).map(([f, v]) => [f, typeof v === 'number' ? Math.round(v * k * 100) / 100 : v]))]));

function saveStatement() {
  const { fileName, parsed, target } = stmt;
  const typed = +($('#stmt-fundvalue')?.value || 0);
  if (typed > 0) { const date = todayIso(); parsed.current = { value: typed, date }; Object.assign(parsed.summary, { fundValue: typed, date }); (parsed.months[date.slice(0, 7)] ||= { added: 0 }).end = typed; }
  stmt = null;
  storeStatement(fileName, parsed, target);
  pump();
}
function storeStatement(fileName, p, key) {
  if (key === 'new') key = createAccountFor(p);
  p.itemised = !!p.txns?.length;
  let months;
  if (key === 'nps:all') {
    const hs = npsParts(p), tot = hs.reduce((a, h) => a + holdingValue(h), 0) || hs.length;
    // the statement says how much is in equity and in debt; use that when each part is one of them
    const sch = p.schemes || [], total = sch.reduce((a, x) => a + x.value, 0), clsOf = (x) => x.cls || 'equity';
    const exact = total > 0 && sch.every((x) => hs.filter((h) => h.assetClass === clsOf(x)).length === 1);
    for (const h of hs) {
      const mine = sch.filter((x) => clsOf(x) === h.assetClass);
      const k = exact ? mine.reduce((a, x) => a + x.value, 0) / total : tot === hs.length ? 1 / hs.length : holdingValue(h) / tot;
      months = L.applyStatement(state, `h:${h.id}`, { ...p, months: scaleMonths(p.months, k) });
      updateAccountFrom(`h:${h.id}`, { ...p, schemes: exact ? mine : [] }, k);
      L.refreshAdded(state, `h:${h.id}`, h.ledger, months);
    }
  } else {
    if (p.kind === 'bank' && p.txns?.length) M.moveMisfiled(state, key, p.txns, state.holdings.filter((h) => h.type === 'cash').map((h) => `h:${h.id}`));
    months = L.applyStatement(state, key, p);
    updateAccountFrom(key, p);
    if (['nps', 'insurance', 'epf'].includes(p.kind)) L.refreshAdded(state, key, state.holdings.find((h) => `h:${h.id}` === key)?.ledger, months);
  }
  const nT = p.itemised ? M.addStatementTxns(state, key, p.txns, uid) : 0;
  if (nT) M.markInvestments(state);
  (state.settings.lastStatement ||= {})[stmtLogKey(p)] = todayIso();
  const n = months?.length || 0;
  if (n && ['bank', 'card'].includes(p.kind)) state._month = nT ? p.txns.map((t) => t.date.slice(0, 7)).sort().pop() : [...months].sort().pop();
  state._cat = ''; state._q = '';
  (state.settings.stmtOn ||= {})[key] = todayIso();
  const who = key === 'nps:all' ? 'NPS' : L.accounts(state).find((x) => x.key === key)?.name || fileName;
  batch.saved.push(`${who}${n ? `, ${n > 2 ? `${L.monthLabel([...months].sort()[0])} to ${L.monthLabel([...months].sort().pop())}` : [...months].sort().map((m) => L.monthLabel(m)).join(', ')}` : ''}${nT ? `: ${plural(nT, 'transaction')}` : ''}`);
}

async function readXlsLike(file) {
  const buf = await file.arrayBuffer();
  const head = new Uint8Array(buf.slice(0, 8));
  if (head[0] === 0xd0 && head[1] === 0xcf && head[2] === 0x11 && head[3] === 0xe0) {
    throw new Error('This is an old binary Excel (.xls) file. Use the PDF download from the app instead.');
  }
  const text = new TextDecoder().decode(buf);
  return /^\s*</.test(text) ? St.rowsFromHtml(text) : I.parseCsv(text);
}

// ---------- update ----------
pages.update = () => {
  // accounts a statement keeps current don't need typing; they sit folded away in case of a correction
  const led = L.ensureLedger(state).months;
  const fed = (m) => Object.values(led).some((r) => r[`${m.kind === 'holding' ? 'h' : m.kind === 'card' ? 'c' : 'l'}:${m.id}`]?.src === 'statement');
  const all = T.manualItems(state, today());
  const items = all.filter((m) => !fed(m));
  const fromStmt = all.filter(fed);
  const ago = agoWords;
  const fundsAuto = state.holdings.filter((h) => h.schemeCode).length;
  return `
  <div class="page-head"><div><h1>Balances</h1><div class="muted">For accounts without a statement.${fundsAuto ? ` Prices for ${plural(fundsAuto, 'fund')} update by themselves.` : ''}</div></div></div>
  <div class="card">
    ${items.length ? `<p class="small muted">Type today's figure. Leave a box as it is if it hasn't changed.</p>
    <div class="upd-list">${items.map((m) => `<label class="field upd ${m.stale ? 'stale' : ''}"><span><b>${esc(m.name)}</b> <small class="muted">· ${m.last ? `updated ${ago(m.last)}` : 'not updated yet'}</small></span>
      <input type="number" inputmode="decimal" step="any" data-upd="${m.kind}:${m.id}" value="${Math.round(m.value * 100) / 100}">${m.where ? `<div class="hint">${esc(m.where)}</div>` : ''}</label>`).join('')}</div>
    <div class="sticky-actions"><button class="btn primary big" data-action="update-save">Save balances</button></div>`
    : '<div class="muted small">Nothing to type in by hand.</div>'}
    ${fromStmt.length ? `<details class="small"><summary>${fromStmt.length} kept current by statements</summary><p class="muted">${fromStmt.map((m) => `${esc(m.name.replace(/ — .*/, ''))} (${money(m.value)})`).join(', ')}. To correct one, edit it under Investments or Credit cards.</p></details>` : ''}</div>
  <a class="btn block" href="#add">Pick a statement instead</a>`;
};

// ---------- money: every transaction, month by month ----------
const signed = (n) => (n == null ? '—' : `${n > 0 ? '+' : ''}${money(n)}`);
const acctName = (k) => (k === 'cash' ? 'Cash' : L.accounts(state).find((a) => a.key === k)?.name || 'Removed account');
const payAccounts = () => [...L.accounts(state).filter((a) => a.type === 'cash' || a.type === 'card').map((a) => [a.key, a.name]), ['cash', 'Cash']];
const srcWord = { stmt: 'statement', sms: 'SMS', hand: 'typed' };
const monthHasFlows = (m) => state.txns.some((t) => t.date.startsWith(m)) || Object.values(L.ensureLedger(state).months[m] || {}).some((e) => e.src === 'statement' && (e.credits != null || e.bill != null));
function shownMonth() {
  const ms = L.ledgerMonths(state, todayIso());
  if (ms.includes(state._month)) return state._month;
  const now = todayIso().slice(0, 7);
  return monthHasFlows(now) ? now : [...ms].reverse().find(monthHasFlows) || now;
}
function txnRow(t) {
  return `<li><button class="txn" data-action="txn-edit" data-id="${t.id}">${chip(CAT_ICON[t.cat] || 'circle-ellipsis')}<span class="grow"><b>${esc(M.payee(t.desc))}</b><small class="muted">${esc(t.cat)} · ${esc(acctName(t.acct))}${t.note ? ` · ${esc(t.note)}` : ''}</small></span><b class="${t.amount > 0 ? 'pos' : ''}">${t.amount > 0 ? '+' : ''}${money(Math.abs(t.amount), t.amount % 1 ? 2 : 0)}</b></button></li>`;
}
function txnListHtml(m) {
  const q = (state._q || '').toLowerCase();
  const pool = state._acct ? An.accountView(state, state._acct, m).list : state.txns.filter((t) => t.date.startsWith(m));
  const hit = pool.filter((t) => (!state._cat || ((t.cat === state._cat || (state._cat === L.CARD_BILL && t.cat === 'Card payments')) && t.amount < 0) || (t.cat === 'Refunds' && M.refundOf(t) === state._cat)) && (!q || `${t.desc} ${t.note || ''} ${t.cat} ${acctName(t.acct)} ${Math.abs(t.amount)}`.toLowerCase().includes(q)))
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  if (!hit.length) return `<div class="muted small">${q || state._cat ? 'Nothing matches.' : 'No transactions in this month yet.'}</div>`;
  const cap = state._allTxns ? hit.length : 60;
  let day = '', out = '';
  for (const t of hit.slice(0, cap)) {
    if (t.date !== day) { day = t.date; out += `<li class="day">${F.parseDate(day).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}</li>`; }
    out += txnRow(t);
  }
  return `<ul class="txns">${out}</ul>${hit.length > cap ? `<button class="btn block" data-action="txn-all">Show all ${hit.length}</button>` : ''}`;
}
const moneyHead = () => `<div class="page-head"><h1>Money</h1><div class="chips" role="group" aria-label="View">${[['month', 'Month'], ['trends', 'Analytics']].map(([k, l]) => `<button data-action="money-view" data-view="${k}" aria-pressed="${(state._view || 'month') === k}">${l}</button>`).join('')}</div></div>`;
const monthNav = (months, m, idx) => `<div class="month-nav">
    <button class="btn" data-action="month-step" data-dir="-1" ${idx <= 0 ? 'disabled' : ''} aria-label="Previous month">‹</button>
    <select data-month aria-label="Month">${months.slice().reverse().map((x) => `<option value="${x}" ${x === m ? 'selected' : ''}>${L.monthLabel(x, true)}</option>`).join('')}</select>
    <button class="btn" data-action="month-step" data-dir="1" ${idx >= months.length - 1 ? 'disabled' : ''} aria-label="Next month">›</button>
  </div>`;
/** One statement on its own: a bank account for the month, or a card for the days its bill covers. */
function accountPage(key, m, a) {
  const v = An.accountView(state, key, m), top = Math.max(1, ...v.spendCats.map(([, x]) => x)), dm = (d) => F.parseDate(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
  const fact = (k, x) => `<div><small>${k}</small><b>${x}</b></div>`;
  return `<div class="card hero monthly-hero"><div class="label">Spent from ${esc(a.name)}</div><div class="big">${money(v.spending)}</div>
    <div class="muted small">${v.cycle ? `Bill period ${dm(v.cycle.from)} to ${dm(v.cycle.to)}` : L.monthLabel(m, true)}</div>
    <div class="hero-row">${v.cycle ? fact('Bill', money(v.cycle.bill)) + (v.cycle.dueDate ? fact('Pay by', dm(v.cycle.dueDate)) : '') : key.startsWith('c:') ? '' : fact('Came in', money(v.moneyIn)) + fact('Invested', money(v.invested))}${fact('Transactions', v.list.length)}</div></div>
  ${v.spendCats.length ? `<div class="card"><h2>Where it went</h2><ul class="bars">${v.spendCats.map(([k, x]) => `<li><button class="barbtn" data-action="cat-filter" data-cat="${esc(k)}" aria-pressed="${state._cat === k}"><span class="bar-head"><span>${esc(k)} <small class="muted">${pct((x / v.spending) * 100, 0)}</small></span><b>${money(x)}</b></span>${meter(x / top)}</button></li>`).join('')}</ul></div>` : ''}
  <div class="card" id="txns"><div class="row-between"><h2>Transactions</h2>${state._cat ? `<button class="btn small" data-action="cat-filter" data-cat="${esc(state._cat)}">${esc(state._cat)} ✕</button>` : ''}</div>
    <input type="search" data-txnq placeholder="Search payee, amount" aria-label="Search transactions" value="${esc(state._q || '')}"><div id="txn-list">${txnListHtml(m)}</div></div>`;
}
/** Several months side by side. */
/** One measure per month as columns; the highest and the latest carry their figure, the table has them all. */
function monthBars(rows, key, color, label) {
  const top = Math.max(...rows.map((r) => r[key]), 1), W = innerWidth < 820 ? Math.max(280, innerWidth - 66) : 520, H = 150, B = 22, T = 20, band = W / rows.length, bw = Math.min(26, band * 0.55);
  const peak = rows.reduce((a, r, i) => (r[key] > rows[a][key] ? i : a), 0);
  return `<div class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${label} by month"><line class="gridline" x1="0" x2="${W}" y1="${H - B}" y2="${H - B}"/><g class="axis">${rows.map((r, i) => {
    const c = band * (i + 0.5), h = (r[key] / top) * (H - T - B), y = H - B - h, k = Math.min(4, h), x = c - bw / 2;
    return `${h > 0.5 ? `<path fill="var(${color})" ${r.running || r.missing.length ? 'opacity=".5"' : ''} d="M${x},${H - B}V${y + k}q0,${-k} ${k},${-k}h${bw - 2 * k}q${k},0 ${k},${k}V${H - B}z"/>` : ''}<text x="${c}" y="${H - 6}" text-anchor="middle">${L.monthLabel(r.m).split(' ')[0]}</text>${(i === peak || i === rows.length - 1) && r[key] ? `<text x="${Math.min(W - 24, Math.max(24, c))}" y="${y - 6}" text-anchor="middle" style="font-weight:600;fill:var(--text-primary)">${short(r[key])}</text>` : ''}<rect x="${c - band / 2}" y="0" width="${band}" height="${H}" fill="transparent" data-tip="<b>${L.monthLabel(r.m)}</b><br>${label} ${money(r[key])}"/>`;
  }).join('')}</g></svg></div>`;
}
/** What you own now, split into money that grows and money in the bank. */
function reachNow() {
  const S = summary(state), rows = An.monthOnMonth(state, An.fyStart(todayIso()), todayIso()), inv = An.pattern(rows, 'invested'), epf = An.pattern(rows, 'epf'), left = An.pattern(rows, 'left'), r = state.settings.reach || {};
  const cash = state.holdings.filter((h) => h.type === 'cash').reduce((a, h) => a + holdingValue(h), 0), bankOn = r.bank !== false, auto = Math.round(inv.recent + epf.recent);
  const plan = { invested: Math.max(0, S.assets - cash), monthly: r.monthly === '' || r.monthly == null ? auto : +r.monthly, rate: r.rate ?? 10, step: r.step ?? 0, bank: bankOn ? cash : 0, saved: bankOn ? Math.max(0, Math.round(left.recent)) : 0 };
  const have = plan.invested + plan.bank, target = +r.target || An.MILESTONES.find((x) => x > have) || have * 2;
  return { plan, have, target, auto, bankOn, known: inv.n > 0 };
}
const whenText = (n) => (n == null ? 'not within 60 years' : n === 0 ? 'already there' : L.monthLabel(An.monthAfter(todayIso(), n), true));
const spanText = (n) => (n == null || n === 0 ? '' : `${n >= 12 ? plural(Math.floor(n / 12), 'year') : ''}${n >= 12 && n % 12 ? ' ' : ''}${n % 12 ? plural(n % 12, 'month') : ''}`);
function reachCard() {
  const { plan, have, target, auto, bankOn, known } = reachNow(), n = An.monthsTo(target, plan), field = (k, l, v, ph = '') => `<label class="field"><span>${l}</span><input type="number" inputmode="decimal" step="any" min="0" data-reach="${k}" value="${v}" placeholder="${ph}"></label>`;
  const alt = (label, x) => { const k = An.monthsTo(target, { ...plan, ...x }); return `<li><div class="grow">${label}</div><b>${whenText(k)}</b></li>`; };
  const more = Math.max(1000, Math.round((plan.monthly * 0.2) / 500) * 500), marks = An.MILESTONES.filter((x) => x > have && x !== target).slice(0, 4);
  return `<div class="card" id="reach"><h2>When will I reach it?</h2>
    <label class="field"><span>Amount to reach (₹)</span><input type="number" inputmode="numeric" min="0" step="any" data-reach="target" value="${target}"></label>
    <div class="hero-row reach"><div><small>${short(target)} by</small><b>${whenText(n)}</b></div>${spanText(n) ? `<div><small>That is</small><b>${spanText(n)}</b></div>` : ''}</div>
    ${meter(Math.min(1, have / target), `${short(have)} now`)}
    <p class="small muted">Investing ${money(plan.monthly)} a month${known && plan.monthly === auto ? ', your recent average' : ''}${plan.saved ? `, with ${money(plan.saved)} left in the bank each month` : ''}, growing ${plan.rate}% a year. Real returns go up and down, so this is a guide, not a promise.</p>
    <ul class="list">${alt(`Invest ${money(more)} more a month`, { monthly: plan.monthly + more })}${alt(`Returns of ${Math.max(0, plan.rate - 3)}%`, { rate: Math.max(0, plan.rate - 3) })}${alt(`Returns of ${+plan.rate + 2}%`, { rate: +plan.rate + 2 })}</ul>
    <details class="small"><summary>Change the assumptions</summary><div class="form-grid">${field('monthly', 'Invested each month', state.settings.reach?.monthly ?? '', String(auto))}${field('rate', 'Growth % a year', plan.rate)}${field('step', 'Raise it each year by %', plan.step)}</div>
      <label class="check"><input type="checkbox" data-reach="bank" ${bankOn ? 'checked' : ''}> Count money in the bank too</label></details>
    ${marks.length ? `<h3>Next milestones</h3><ul class="list">${marks.map((x) => `<li><div class="grow">${short(x)}</div><b>${whenText(An.monthsTo(x, plan))}</b></li>`).join('')}</ul>` : ''}</div>`;
}
const KIND_ICON = { 'Mutual funds': 'chart-pie', Shares: 'chart-candlestick', 'Groww or broker': 'trending-up', NPS: 'landmark', 'PPF and small savings': 'piggy-bank', 'Recurring deposit': 'repeat', 'Fixed deposit': 'lock', Gold: 'coins' };
/** Investments by kind, from the bank statements. */
function investCard(months) {
  const list = M.investSplit(state, months), all = list.reduce((a, x) => a + x.put, 0);
  if (!list.length) return '';
  const prem = state.txns.filter((t) => t.cat === 'Insurance' && t.amount < 0 && months.includes(t.date.slice(0, 7))).reduce((a, t) => a - t.amount, 0);
  return `<div class="card"><h2>Where you invested</h2><ul class="bars">${list.map((x) => `<li class="catbar">${chip(KIND_ICON[x.kind] || 'trending-up')}<div class="grow"><span class="bar-head"><span>${esc(x.kind)} <small class="muted">${all && x.put ? pct((x.put / all) * 100, 0) : ''}</small></span><b>${money(x.put)}</b></span>${meter(all ? x.put / Math.max(1, list[0].put) : 0)}${x.back ? `<small class="muted">${money(x.back)} came back to your bank</small>` : ''}</div></li>`).join('')}</ul><p class="small muted">Read from your bank payments.${prem ? ` Insurance premiums (${money(prem)}) are counted under spending.` : ''} If a kind is wrong, tap that payment under Month to change it.</p></div>`;
}
function trendsPage() {
  const now = todayIso(), span = state._span || 'fy', from = span === 'fy' ? An.fyStart(now) : span === 'all' ? '2000-01-01' : `${An.monthAfter(now, -5)}-01`;
  const rows = An.monthOnMonth(state, from, now), reg = An.regular(state, now), sm = (m) => L.monthLabel(m).split(' ')[0];
  const head = `${moneyHead()}<div class="chips" role="group" aria-label="Period">${[['fy', `Since Apr ${An.fyStart(now).slice(0, 4)}`], ['6', 'Last 6 months'], ['all', 'All']].map(([k, l]) => `<button data-action="span" data-span="${k}" aria-pressed="${span === k}">${l}</button>`).join('')}</div>`;
  if (!rows.length) return `${head}<div class="card"><h2>Nothing in this period yet</h2><p class="muted">Pick your bank statements from April till today, all together. Each month is worked out by itself.</p><a class="btn primary" href="#add">Add statements</a></div>${state.holdings.length ? reachCard() : ''}`;
  const shown = rows.slice(-12), P = Object.fromEntries(['in', 'spent', 'invested', 'left'].map((k) => [k, An.pattern(rows, k)])), tot = {}, months = rows.map((r) => r.m);
  for (const r of rows) for (const [c, x] of r.cats) tot[c] = (tot[c] || 0) + x;
  const cats = Object.entries(tot).sort((a, b) => b[1] - a[1]), all = cats.reduce((a, [, x]) => a + x, 0), who = An.topPayees(state, months, 8), gaps = rows.filter((r) => r.missing.length);
  const e = An.earnings(state, now), t = An.categoryTrend(state, now, 12), hs = t.months.filter((m) => m >= from.slice(0, 7)), at = t.months.length - hs.length;
  const change = (i, k) => { const a = rows[i - 1], b = rows[i]; if (!a || !(a[k] > 0) || b.running || b.missing.length || a.missing.length) return ''; const d = ((b[k] - a[k]) / a[k]) * 100; return Math.abs(d) < 1 ? '' : `<small class="muted">${d > 0 ? '▲' : '▼'}${Math.abs(d) > 999 ? '999+' : Math.abs(d).toFixed(0)}%</small>`; };
  const scale = (k, name) => { const p = P[k]; if (p.perMonth == null) return ''; const flat = Math.abs(p.perMonth) < Math.max(50, p.avg * 0.01); return `<li><div class="grow">${name}<div class="muted small">average ${money(p.avg)} a month</div></div><b>${flat ? 'Steady' : `${p.perMonth > 0 ? '▲' : '▼'} ${money(Math.abs(p.perMonth))} a month`}</b></li>`; };
  return `${head}
  <div class="card hero monthly-hero"><div class="label">Average spent a month</div><div class="big">${money(P.spent.avg)}</div><div class="muted small">${plural(P.spent.n, 'full month')} counted</div>
    <div class="hero-row"><div><small>Came in</small><b>${money(P.in.avg)}</b></div><div><small>Invested</small><b>${money(P.invested.avg)}</b></div><div><small>Left over</small><b class="${signCls(P.left.avg)}">${money(P.left.avg)}</b></div></div></div>
  ${gaps.length ? `<div class="callout warn small"><b>Statements missing</b>, so these months are left out of the averages:<ul>${[...new Set(gaps.flatMap((g) => g.missing))].map((b) => `<li>${esc(b)}: ${gaps.filter((g) => g.missing.includes(b)).map((g) => sm(g.m)).join(', ')}</li>`).join('')}</ul><a class="btn small" href="#add">Add them</a></div>` : ''}
  <div class="card"><h2>Spent each month</h2>${monthBars(shown, 'spent', '--series-2', 'Spent')}</div>
  <div class="card"><h2>Invested each month</h2>${rows.some((r) => r.invested) ? monthBars(shown, 'invested', '--series-1', 'Invested') : '<p class="muted small">No investments found in these months. If you did invest, tap that payment under Month and set its category to Investments.</p>'}</div>
  <div class="card"><h2>Month by month</h2><div class="scroll-x"><table class="year mom"><thead><tr><th>Month</th><th class="r">In</th><th class="r">Spent</th><th class="r">Invested</th><th class="r">Left</th></tr></thead><tbody>${rows.map((r, i) => `<tr><th><button class="linkbtn" data-action="open-month" data-month="${r.m}">${L.monthLabel(r.m)}</button>${r.running ? '<small class="muted"> so far</small>' : ''}</th><td class="r">${short(r.in)}</td><td class="r">${short(r.spent)}<br>${change(i, 'spent')}</td><td class="r">${r.invested ? short(r.invested) : '–'}<br>${change(i, 'invested')}</td><td class="r ${signCls(r.left)}">${short(r.left)}</td></tr>`).join('')}</tbody></table></div><p class="small muted">▲▼ compares with the month before. Tap a month to open it.</p></div>
  ${P.spent.perMonth != null ? `<div class="card"><h2>How it is scaling</h2><ul class="list">${scale('in', 'Money in')}${scale('spent', 'Spending')}${scale('invested', 'Investing')}</ul><p class="small muted">The usual rise or fall from one full month to the next.</p></div>` : ''}
  ${reachCard()}
  ${investCard(months)}
  ${tot[L.CARD_BILL] ? `<div class="callout small"><b>Credit card bills are counted as one lump.</b> Add the card's bill PDFs to see what the ${money(tot[L.CARD_BILL])} was spent on. Nothing is counted twice.</div>` : ''}
  ${cats.length ? `<div class="card"><h2>Where most of it went</h2><ul class="bars">${cats.slice(0, 8).map(([k, x]) => `<li class="catbar">${chip(CAT_ICON[k] || 'circle-ellipsis')}<div class="grow"><span class="bar-head"><span>${esc(k)} <small class="muted">${pct((x / all) * 100, 0)}</small></span><b>${money(x)}</b></span>${meter(x / cats[0][1])}</div></li>`).join('')}</ul></div>` : ''}
  ${who.length ? `<div class="card"><h2>Who you paid most</h2><ul class="bars">${who.map((p) => `<li><span class="bar-head"><span>${esc(p.name)} <small class="muted">${plural(p.count, 'payment')}</small></span><b>${money(p.total)}</b></span>${meter(p.total / who[0].total)}</li>`).join('')}</ul></div>` : ''}
  ${hs.length > 1 ? `<div class="card"><h2>Each category, each month</h2><div class="scroll-x"><table class="heat"><thead><tr><th>Category</th>${hs.map((m) => `<th>${sm(m)}</th>`).join('')}</tr></thead><tbody>${t.cats.filter((c) => c.by.slice(at).some(Boolean)).map((c) => { const by = c.by.slice(at), top = Math.max(1, ...by); return `<tr><th>${esc(c.cat)}</th>${by.map((x) => `<td><i style="opacity:${(0.32 * x / top).toFixed(2)}"></i><span>${x ? short(x) : '–'}</span></td>`).join('')}</tr>`; }).join('')}</tbody></table></div><p class="small muted">Darker means higher for that category.</p></div>` : ''}
  ${reg.length ? `<div class="card"><h2>Regular payments <span class="muted small">· about ${short(reg.reduce((a, r) => a + r.amount, 0) * 12)} a year</span></h2><ul class="list">${reg.map((r) => `<li>${chip(CAT_ICON[r.cat] || 'circle-ellipsis')}<div class="grow"><b>${esc(r.name)}</b><div class="muted small">around the ${ordinal(r.day)}, ${esc(acctName(r.acct))}</div></div><b>${money(r.amount)}</b></li>`).join('')}</ul></div>` : ''}
  ${e.bank.length || e.epf.length ? earnedCard() : ''}`;
}
/** Investments follow the order history, and purchases explain bank payments. Quiet when there is nothing to do. */
let orderAsk = [];
function followOrders(added = []) {
  const r = Gn.syncOrders(state, uid, added); orderAsk = r.ask; M.markInvestments(state);
  return r;
}
pages.monthly = () => {
  const now = todayIso(), months = L.ledgerMonths(state, now), m = shownMonth(), idx = months.indexOf(m);
  const v = L.monthView(state, m), before = L.monthView(state, L.prevMonth(m));
  const txns = state.txns.filter((t) => t.date.startsWith(m));
  const left = v.moneyIn - v.spending - v.invested;
  if (state._view === 'trends') return trendsPage();
  const accts = An.byAccount(state, m), pickable = [...accts, ...v.bills.length ? state.cards.filter((c) => !accts.some((a) => a.key === `c:${c.id}`) && An.accountView(state, `c:${c.id}`, m).list.length).map((c) => ({ key: `c:${c.id}`, name: c.name, type: 'card' })) : []];
  if (state._acct && !pickable.some((a) => a.key === state._acct)) state._acct = '';
  const nav = moneyHead() + monthNav(months, m, idx) + (pickable.length > 1 ? `<div class="chips" role="group" aria-label="Statement">${[{ key: '', name: 'All' }, ...pickable].map((a) => `<button data-action="acct-pick" data-key="${a.key}" aria-pressed="${(state._acct || '') === a.key}">${esc(a.name)}</button>`).join('')}</div>` : '');
  if (state._acct) return nav + accountPage(state._acct, m, pickable.find((a) => a.key === state._acct));
  const pc = m === now.slice(0, 7) ? An.pace(state, now) : null, loose = An.unsorted(state, m);
  const limits = Object.entries(state.budgets).filter(([, x]) => +x > 0);
  const spent = Object.fromEntries(v.spendCats);
  const cats = [...v.spendCats, ...limits.filter(([k]) => !spent[k]).map(([k]) => [k, 0])];
  const max = Math.max(1, ...cats.map(([, x]) => x));
  const limTotal = limits.reduce((a, [, x]) => a + +x, 0), limSpent = limits.reduce((a, [k]) => a + (spent[k] || 0), 0);
  const series = L.netWorthByMonth(state, now);
  const firstFull = series.findIndex((x) => x.complete);
  const rows = v.rows.filter((r) => r.end != null);
  return `
  ${nav}
  ${v.moneyIn || v.spending || v.invested ? `<div class="card hero monthly-hero">
    <div class="label">Spent in ${L.monthLabel(m, true)}</div><div class="big">${money(v.spending)}</div>
    ${pc ? `<div class="muted small">${pc.lastByNow ? `${money(Math.abs(pc.soFar - pc.lastByNow))} ${pc.soFar > pc.lastByNow ? 'more' : 'less'} than by the ${ordinal(pc.day)} last month` : ''}${pc.projected > pc.soFar * 1.02 ? `${pc.lastByNow ? '. ' : ''}Heading for about ${money(Math.round(pc.projected / 100) * 100)}` : ''}</div>` : before.spending ? `<div class="muted small">${money(Math.abs(v.spending - before.spending))} ${v.spending > before.spending ? 'more' : 'less'} than ${L.monthLabel(L.prevMonth(m))}</div>` : ''}
    <div class="hero-row"><div><small>Came in</small><b>${money(v.moneyIn)}</b></div><div><small>Invested</small><b>${money(v.invested)}</b></div><div><small>Left over</small><b class="${signCls(left)}">${money(left)}</b></div></div></div>`
    : `<div class="card"><h2>Nothing recorded for ${L.monthLabel(m, true)}</h2><p class="muted">Add a spend, paste your bank SMS, or pick a statement.</p><a class="btn primary big" href="#add">＋ Add</a></div>`}
  ${accts.length > 1 ? `<div class="card"><h2>By statement</h2><ul class="bars">${accts.map((a) => `<li><button class="barbtn" data-action="acct-pick" data-key="${a.key}"><span class="bar-head"><span>${esc(a.name)} <small class="muted">${plural(a.count, 'transaction')}</small></span><b>${money(a.spending)}</b></span>${meter(a.spending / Math.max(1, accts[0].spending))}</button></li>`).join('')}</ul></div>` : ''}
  ${loose.groups.length && loose.total >= 200 ? `<div class="card"><h2>What were these for?</h2><p class="small muted">${money(loose.total)} of payments has no category yet${loose.share >= 0.01 ? `, ${pct(loose.share * 100, 0)} of your spending` : ''}. Choose once and the app remembers.</p>
    <ul class="list">${loose.groups.map((g) => `<li><div class="grow"><b>${esc(g.name)}</b><div class="muted small">${money(g.total)}${g.count > 1 ? ` in ${g.count} payments` : ''}</div></div><select data-sortcat="${g.id}" aria-label="Category for ${esc(g.name)}"><option value="">Choose</option>${M.SPEND_CATS.concat(['Investments', 'Own transfer']).filter((c) => !['Transfers & UPI', 'Cash withdrawals'].includes(c)).map((c) => `<option>${esc(c)}</option>`).join('')}</select></li>`).join('')}</ul>${loose.more ? `<p class="small muted">${loose.more} more after these.</p>` : ''}</div>` : ''}
  ${cats.length ? `<div class="card"><div class="row-between"><h2>Where it went</h2><button class="btn small" data-action="set-limits">${limits.length ? 'Edit limits' : 'Set limits'}</button></div>
    ${limits.length ? `<div class="small ${limSpent > limTotal ? 'neg' : 'muted'}">${limSpent > limTotal ? `${money(limSpent - limTotal)} over` : `${money(limTotal - limSpent)} left of`} your ${money(limTotal)} limits</div>` : ''}
    <ul class="bars">${cats.map(([k, x]) => { const lim = +state.budgets[k] || 0; const f = lim ? x / lim : x / max; return `<li><button class="barbtn" data-action="cat-filter" data-cat="${esc(k)}" aria-pressed="${state._cat === k}"><span class="bar-head"><span>${esc(k)}</span><b>${money(x)}${lim ? `<small class="muted"> of ${money(lim)}</small>` : ''}</b></span>${meter(f, '', lim && f > 1 ? 'bad' : lim && f > 0.8 ? 'warn' : '')}${lim && f > 1 ? `<small class="neg">Over by ${money(x - lim)}</small>` : ''}</button></li>`; }).join('')}</ul></div>` : ''}
  ${investCard([m])}
  ${v.bills.length ? `<div class="card"><h2>Card bills</h2><ul class="list">${v.bills.map((b) => `<li><div class="grow"><b>${esc(b.name)}</b><div class="muted small">${b.dueDate ? `pay by ${fmtDate(b.dueDate)}` : ''}${b.minDue ? ` · minimum ${money(b.minDue)}` : ''}</div></div><b>${money(b.bill)}</b></li>`).join('')}</ul></div>` : ''}
  <div class="card" id="txns"><div class="row-between"><h2>Transactions${txns.length ? ` <span class="muted small">${txns.length}</span>` : ''}</h2>${state._cat ? `<button class="btn small" data-action="cat-filter" data-cat="${esc(state._cat)}">${esc(state._cat)} ✕</button>` : ''}</div>
    ${txns.length ? `<input type="search" data-txnq placeholder="Search payee, amount, account" aria-label="Search transactions" value="${esc(state._q || '')}"><p class="muted small">Tap one to change its category.</p>` : ''}
    ${!txns.length && monthHasFlows(m) ? '<div class="callout small">This month was imported before the app kept individual transactions. <a href="#add">Pick the same statement again</a> to see them here. Nothing is counted twice.</div>' : `<div id="txn-list">${txnListHtml(m)}</div>`}</div>
  <details class="card more"><summary><b>Net worth this month</b> <span class="muted">${v.netWorth == null ? '' : short(v.netWorth)}</span></summary>
    ${v.change != null ? `<div class="hero-row"><div><small>Bank and cards</small><b class="${signCls(v.cashChange)}">${signed(v.cashChange)}</b></div><div><small>Put into investments</small><b>${money(v.putInLike)}</b></div><div><small>Investment growth</small><b class="${signCls(v.growth)}">${signed(v.growth)}</b></div></div>` : '<p class="muted small">Needs figures for the month before as well.</p>'}
    ${v.newlyTracked ? `<p class="muted small">Accounts first added this month are left out of the change.</p>` : ''}
    <ul class="list">${rows.map((r) => `<li><div class="grow"><b>${esc(r.name)}</b><div class="muted small">${r.carried ? 'same as the last figure you gave' : ''}</div></div><div class="r"><b>${r.owed && r.end ? '−' : ''}${money(r.end)}</b>${r.change ? `<div class="small ${signCls(r.change)}">${signed(r.change)}</div>` : ''}</div></li>`).join('')}</ul>
    ${lineChart((firstFull < 0 ? [] : series.slice(firstFull)).map((x) => ({ date: `${x.month}-28`, netWorth: x.netWorth })), { empty: 'The trend starts once every account has figures for two months.' })}
  </details>`;
};

// ---------- add: a spend, a statement, or pasted messages ----------
let pasted = null; // {items, to: {last digits: account key}}
const catOptions = (cats, sel) => cats.map((c) => `<option ${c === sel ? 'selected' : ''}>${esc(c)}</option>`).join('');
/** One choice of account per set of last digits found in the messages. */
function matchAccount(last, card) {
  const all = L.accounts(state).filter((a) => a.type === 'cash' || a.type === 'card');
  if (last) return all.find((a) => a.ref.last4 && (String(a.ref.last4).endsWith(last) || last.endsWith(String(a.ref.last4))))?.key || 'new';
  return all.find((a) => (a.type === 'card') === card)?.key || 'new';
}
function pastedHtml() {
  const opts = payAccounts().filter(([k]) => k !== 'cash');
  const lasts = Object.keys(pasted.to);
  return `<div class="card" id="pasted"><h2>Found ${plural(pasted.items.length, 'transaction')}</h2>
    <ul class="txns">${pasted.items.slice(0, 40).map((t) => `<li class="txn"><span class="grow"><b>${esc(M.payee(t.desc))}</b><small class="muted">${fmtDate(t.date)} · ${esc(M.guessCategory(state, t.desc, t.amount))}${t.last ? ` · ••${esc(t.last)}` : ''}</small></span><b class="${t.amount > 0 ? 'pos' : ''}">${t.amount > 0 ? '+' : ''}${money(Math.abs(t.amount), t.amount % 1 ? 2 : 0)}</b></li>`).join('')}</ul>
    ${pasted.items.length > 40 ? `<p class="muted small">and ${pasted.items.length - 40} more</p>` : ''}
    ${lasts.map((l) => `<label class="field"><span>${l ? `Account ending ${esc(l)}` : 'Which account?'}</span><select data-pasteacct="${esc(l)}">${[...opts, ['new', `New ${isCardLast(l) ? 'card' : 'bank account'}${l ? ` ••${l}` : ''}`]].map(([k, n]) => `<option value="${k}" ${k === pasted.to[l] ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>`).join('')}
    <div class="sticky-actions"><button class="btn" data-action="paste-cancel">Cancel</button> <button class="btn primary big" data-action="paste-save">Save</button></div></div>`;
}
const isCardLast = (l) => pasted.items.some((t) => t.last === l && t.card);
pages.add = () => {
  if (stmt) return `<div class="page-head"><div><h1>Check and save</h1></div></div>${stmtPreviewHtml()}`;
  if (pending) return `<div class="page-head"><div><h1>Check and save</h1></div></div>${previewHtml()}`;
  if (pasted) return `<div class="page-head"><div><h1>Check and save</h1></div></div>${pastedHtml()}`;
  const accts = payAccounts(), last = state.settings.payFrom || accts[0][0];
  return `
  <div class="page-head"><div><h1>Add</h1></div></div>
  <form class="card" id="spend-form">
    <div class="seg2" role="radiogroup" aria-label="Kind"><label><input type="radio" name="dir" value="out" checked><span>Spent</span></label><label><input type="radio" name="dir" value="in"><span>Received</span></label></div>
    <label class="field"><span>Amount</span><input class="amt" name="amount" type="number" inputmode="decimal" step="any" min="0.01" required placeholder="0"></label>
    <label class="field"><span>What for</span><input name="desc" placeholder="Swiggy, petrol, rent" autocomplete="off"></label>
    <label class="field"><span>Category</span><select name="cat"><option value="">Choose for me</option>${catOptions(M.SPEND_CATS)}</select></label>
    <div class="two-up"><label class="field"><span>Date</span><input name="date" type="date" max="${todayIso()}" value="${todayIso()}" required></label>
    <label class="field"><span>Paid from</span><select name="acct">${accts.map(([k, l]) => `<option value="${k}" ${k === last ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label></div>
    <button class="btn primary big" type="submit">Save</button>
  </form>
  <div class="card" data-tour="files"><h2>Add statements</h2>
    <p class="muted small">Pick all your PDFs together: bank, card, EPF, NPS, insurance, Groww. Ones from accounts you already have are saved by themselves.</p>
    <label class="btn big block">Pick files<input type="file" accept=".pdf,.xlsx,.xls,.csv,.json,application/pdf" data-importfile multiple hidden></label>
    ${/Android/i.test(navigator.userAgent) ? '<p class="small"><b>Quicker:</b> open the statement in Gmail or Files, tap <b>Share</b> and choose <b>Wealth OS</b>. The app must be on your home screen.</p>' : ''}
    <details class="small"><summary>Where to download each one</summary><ul class="list sources">${APP_SOURCES.map((src) => `<li><details><summary>${chip(src.icon)}<span class="grow"><b>${src.name}</b></span></summary><ol class="small">${src.steps.map((s) => `<li>${s}</li>`).join('')}</ol></details></li>`).join('')}</ul></details></div>
  <div class="card" id="paste-card"><h2>Paste bank SMS or statement text</h2>
    <p class="muted small">Use this if a PDF won't read. Copy your bank messages, or open the PDF, select everything and copy.</p>
    <textarea id="paste-text" rows="4" placeholder="A/C X1234 debited by 640.0 on date 03Nov26 trf to SWIGGY…"></textarea>
    <button class="btn big block" data-action="paste-read">Read it</button></div>
  ${layoutCard()}
  <a class="btn block" href="#update">Update a balance (FD, RD, PPF, loan)</a>
  <a class="btn block" href="#setup">Add an account</a>`;
};

async function editTxn(id) {
  const t = state.txns.find((x) => x.id === id);
  if (!t) return;
  const same = state.txns.filter((x) => M.payee(x.desc) === M.payee(t.desc) && x.amount > 0 === t.amount > 0).length;
  const cats = [...new Set([...(t.amount > 0 ? M.IN_CATS : [...M.SPEND_CATS, ...M.MOVE_CATS]), t.cat])];
  const typed = t.src !== 'stmt';
  const v = await openForm(`${M.payee(t.desc)} · ${money(Math.abs(t.amount), t.amount % 1 ? 2 : 0)}`, [
    { key: 'cat', label: 'Category', type: 'select', options: Object.fromEntries(cats.map((c) => [c, M.MOVE_CATS.includes(c) ? `${c} (not counted as spending)` : c])) },
    { key: 'all', label: `Use this for every ${M.payee(t.desc)} payment, now and later${same > 1 ? ` (${same} so far)` : ''}`, type: 'checkbox', default: true },
    ...(typed ? [{ key: 'amount', label: 'Amount', type: 'number', required: true }, { key: 'date', label: 'Date', type: 'date', required: true }] : []),
    ...(t.cat === 'Investments' ? [{ key: 'kind', label: 'Kind of investment', type: 'select', options: Object.fromEntries(M.INVEST_KINDS.map((k) => [k, k])) }] : []),
    { key: 'note', label: 'Note', wide: true }],
  { kind: M.investKind(state, t), cat: t.cat, amount: Math.abs(t.amount), date: t.date, note: t.note || '' }, { extraHtml: `<p class="muted small">${fmtDate(t.date)} · ${esc(acctName(t.acct))} · from ${srcWord[t.src] || t.src}<br>${esc(t.desc)}</p><button type="button" data-action="modal-delete" class="btn danger">Delete</button>` });
  if (!v) {
    if ($('#modal').returnValue !== 'delete') return;
    state.txns = state.txns.filter((x) => x !== t); persist(); render(); return toast('Deleted.');
  }
  t.note = v.note;
  if (v.kind && v.kind !== M.investKind(state, t)) M.setInvestKind(state, t, v.kind);
  if (typed) { t.amount = Math.sign(t.amount) * Math.abs(+v.amount || t.amount); t.date = v.date || t.date; }
  const n = v.cat !== t.cat || v.all ? M.setCategory(state, id, v.cat, v.all) : 0;
  persist(); render(); toast(n > 1 ? `${n} transactions set to ${v.cat}.` : 'Saved.');
}
async function setLimits() {
  const v = L.monthView(state, shownMonth()), spent = Object.fromEntries(v.spendCats);
  const r = await openForm('Monthly limits', M.SPEND_CATS.map((c) => ({ key: c.replace(/\W/g, ''), label: c, type: 'number', placeholder: 'no limit', hint: spent[c] ? `${money(spent[c])} in ${L.monthLabel(v.month)}` : '' })),
    Object.fromEntries(M.SPEND_CATS.map((c) => [c.replace(/\W/g, ''), state.budgets[c] || ''])));
  if (!r) return;
  state.budgets = Object.fromEntries(M.SPEND_CATS.map((c) => [c, +r[c.replace(/\W/g, '')] || 0]).filter(([, x]) => x > 0));
  persist(); render(); toast('Limits saved.');
}
function saveSpend(form) {
  const d = Object.fromEntries(new FormData(form));
  const amount = (d.dir === 'in' ? 1 : -1) * Math.abs(+d.amount);
  if (!amount) return;
  const desc = d.desc.trim() || (d.dir === 'in' ? 'Money received' : d.cat || 'Spend');
  M.addLoose(state, [{ date: d.date, desc, amount, acct: d.acct, src: 'hand', cat: d.dir === 'in' ? '' : d.cat }], uid);
  state.settings.payFrom = d.acct; state._month = d.date.slice(0, 7);
  persist(); render(); toast(`${money(Math.abs(amount))} saved under ${state.txns[state.txns.length - 1].cat}.`);
}
function readPaste(text = $('#paste-text').value) {
  const items = M.parsePasted(text, todayIso()).items;
  if (!items.length) return toast('No transactions found in that text.');
  pasted = { items, to: {} };
  for (const t of items) pasted.to[t.last] ??= matchAccount(t.last, !!t.card);
  render(); scrollTo(0, 0);
}
function savePaste() {
  for (const [last, k] of Object.entries(pasted.to)) {
    if (k === 'new') pasted.to[last] = createAccountFor({ kind: isCardLast(last) ? 'card' : 'bank', bank: '', issuer: '', last4: last, summary: {} });
    else if (last) { const ref = L.accounts(state).find((a) => a.key === k)?.ref; if (ref && !ref.last4) ref.last4 = last; } // recognised next time
  }
  const n = M.addLoose(state, pasted.items.map((t) => ({ ...t, acct: pasted.to[t.last], src: 'sms' })), uid), skipped = pasted.items.length - n;
  state._month = pasted.items.map((t) => t.date.slice(0, 7)).sort().pop();
  pasted = null; persist(); location.hash = '#monthly';
  toast(`${plural(n, 'transaction')} saved${skipped ? `, ${skipped} already there` : ''}.`);
}

// ---------- more ----------
pages.more = () => {
  const groups = [
    ['Everyday', [['sips', 'bell', 'Reminders', 'SIPs, card dues, premiums'], ['cards', 'credit-card', 'Credit cards', 'Best card to use, due dates'], ['update', 'pencil', 'Balances', 'FD, RD, PPF and loans'], ['setup', 'landmark', 'Accounts', 'Add or change what you have'], ['guide', 'compass', 'Guide', 'How everything works, with a tour']]],
    ['Plan and learn', [['year', 'chart-pie', 'Year', 'April to March, tax-time figures'], ['gains', 'coins', 'Capital gains', 'Profit you can book tax-free'], ['planner', 'target', 'Goals', 'How much SIP each goal needs'], ['learn', 'book-open', 'Learn', 'A 5-minute lesson a day'], ['journal', 'notebook-pen', 'Notes', 'Ideas and monthly reviews'], ['trading', 'chart-candlestick', 'Trading', 'Trades, position size, rules']]],
    ['Your data', [['privacy', 'shield-check', 'Privacy and safety', 'Where your data is, who can see it'], ['family', 'umbrella', 'Family sheet', 'Accounts and nominees on one page'], ['settings', 'settings', 'Settings and backup', 'Profile, targets, export'], ['import', 'file-down', 'Import files', 'Broker reports and backups']]],
  ];
  return `<div class="page-head"><h1>More</h1></div>
  ${groups.map(([g, items]) => `<section class="card menu"><h2>${g}</h2><ul class="list">${items.map(([t, i, l, d]) => `<li><a href="#${t}">${chip(i)}<span class="grow"><b>${l}</b><small class="muted">${d}</small></span>${icon('chevron-right', 'go')}</a></li>`).join('')}</ul></section>`).join('')}`;
};

let storageKept = false; // Chrome promised not to clear this site's data on its own

/** April to March on one page. */
pages.year = () => {
  const ys = An.years(state, todayIso()), from = ys.includes(state._fy) ? state._fy : ys[0], v = An.yearView(state, from, todayIso());
  const kept = v.moneyIn > 0 ? ((v.moneyIn - v.spending) / v.moneyIn) * 100 : NaN, top = Math.max(1, ...v.cats.map(([, x]) => x)), any = v.moneyIn || v.spending || v.invested;
  const line = (l, x, sub) => `<li><div class="grow">${l}${sub ? `<div class="muted small">${sub}</div>` : ''}</div><b>${money(x)}</b></li>`;
  const tax = [...v.interest.map((i) => line(`Interest from ${esc(i.name)}`, i.amount, 'Counts as income')), v.epfIn ? line('Paid into EPF', v.epfIn, 'Your share and your employer\'s') : '', v.epfInterest ? line('EPF interest credited', v.epfInterest) : '', v.premiums ? line('Insurance premiums', v.premiums, 'All payments filed under Insurance') : ''].filter(Boolean);
  const head = `<div class="page-head"><h1>Year</h1><select data-fy aria-label="Financial year" style="width:auto">${ys.map((y) => `<option value="${y}" ${y === from ? 'selected' : ''}>${An.fyLabel(y)}</option>`).join('')}</select></div>`;
  if (!any && !tax.length) return `${head}<div class="card"><h2>Nothing recorded for ${v.label}</h2><p class="muted">Add statements from that year to see it here.</p><a class="btn primary" href="#add">Add</a></div>`;
  return `${head}
  <div class="card hero monthly-hero"><div class="label">Spent in ${v.label}</div><div class="big">${money(v.spending)}</div>
    <div class="hero-row"><div><small>Came in</small><b>${short(v.moneyIn)}</b></div><div><small>Invested</small><b>${short(v.invested)}</b></div><div><small>Not spent</small><b>${pct(kept, 0)}</b></div></div></div>
  ${v.empty.length ? `<div class="callout small">No statements for ${v.empty.map((m) => L.monthLabel(m).split(' ')[0]).join(', ')}, so the totals leave those months out.</div>` : ''}
  ${tax.length ? `<div class="card"><h2>Useful at tax time</h2><ul class="list">${tax.join('')}</ul><p class="small muted">From the statements you have added. What is taxed or deductible depends on your tax regime, so check with your Form 26AS, AIS or a tax adviser.</p></div>` : ''}
  <a class="btn block" href="#gains">Capital gains and the tax-free limit</a>
  <div class="card"><h2>Month by month</h2><div class="scroll-x"><table class="year"><thead><tr><th>Month</th><th class="r">In</th><th class="r">Spent</th><th class="r">Invested</th></tr></thead><tbody>${v.byMonth.map((m) => `<tr><th>${L.monthLabel(m.month).split(' ')[0]}</th>${[m.moneyIn, m.spending, m.invested].map((x) => `<td class="r">${x ? short(x) : '–'}</td>`).join('')}</tr>`).join('')}</tbody></table></div></div>
  ${v.cats.length ? `<div class="card"><h2>Where it went</h2><ul class="bars">${v.cats.map(([k, x]) => `<li><span class="bar-head"><span>${esc(k)} <small class="muted">${pct((x / v.spending) * 100, 0)}</small></span><b>${money(x)}</b></span>${meter(x / top)}</li>`).join('')}</ul></div>` : ''}
  <div class="toolbar"><button class="btn" data-action="export-csv">Download transactions</button><button class="btn" data-action="print-page">Print or save as PDF</button></div>`;
};

/** What exists and where, for someone who has to find it without you. No passwords, no amounts unless asked. */
const unitsText = (n) => (+n).toLocaleString('en-IN', { maximumFractionDigits: 3 });
pages.gains = () => {
  const v = Gn.gainsView(state, todayIso()), n = v.now, used = v.limit - v.room;
  const steps = `<ol class="small"><li>Open <b>Groww</b> → profile → <b>Reports</b> → <b>Order history</b> for mutual funds (and stocks, if you hold any).</li><li>Choose dates from your <b>first purchase</b> until today, and download the Excel file.</li><li>Tap <b>Pick file</b> here.</li></ol><p class="small muted">For SBI Mutual Fund, pick the YONO folio statement again with the longest period it offers. Names in the menus may differ a little.</p>`;
  const pick = `<label class="btn primary">Pick file<input type="file" accept=".pdf,.csv,.xlsx,.xls,application/pdf,text/csv" data-importfile multiple hidden></label>`;
  const row = (i) => {
    const { h } = i, name = `<b>${esc(h.name)}</b>`;
    if (i.kind === 'ask') return `<li><div class="grow">${name}<div class="muted small">Is this taxed as an equity fund? Funds with at least 65% in Indian shares are. The fund's page or factsheet says so.</div><span class="pair" style="margin-top:6px"><button class="btn small" data-action="tax-kind" data-id="${esc(h.id)}" data-kind="equity">Yes, equity</button><button class="btn small" data-action="tax-kind" data-id="${esc(h.id)}" data-kind="other">No</button></span></div></li>`;
    if (i.kind === 'other') return `<li><div class="grow">${name}<div class="muted small">Taxed by other rules, so it does not use this limit.</div></div>${UNSURE_KIND(h)}</li>`;
    if (i.status === 'none') return `<li><div class="grow">${name}<div class="muted small">Purchase dates missing. Add its order history.</div></div></li>`;
    if (i.status === 'gap') return `<li><div class="grow">${name}<div class="small neg">Purchases don't add up</div><div class="muted small">You hold ${unitsText(h.units)} units, but the purchases on record leave ${unitsText(i.held)}. Add a file that starts from your first purchase and ends today.</div></div></li>`;
    const parts = [i.next ? `${unitsText(i.next.units)} units pass 12 months after ${fmtDate(i.next.date)}` : '', i.unknown > 0.0005 ? `${unitsText(i.unknown)} older units have no purchase date: add an earlier statement or order history` : '', i.older ? `orders start ${fmtDate(i.first)}, so older units use your average cost` : i.est ? 'cost of the oldest units is an average' : '', i.split ? 'adjusted for a split or bonus' : '', i.stale ? 'price is from your last order' : ''].filter(Boolean);
    return `<li><div class="grow">${name}<div class="muted small">${parts.join(' · ') || 'All units held over 12 months'}</div>${UNSURE_KIND(h)}</div><div class="r small" style="text-align:right"><div>Over 12 months <b class="${signCls(i.long)}">${money(i.long)}</b></div><div>Under 12 <b class="${signCls(i.short)}">${money(i.short)}</b></div></div></li>`;
  };
  const sales = (y) => `<ul class="list">${y.list.slice().sort((a, b) => (a.date < b.date ? 1 : -1)).map((s) => `<li><div class="grow"><b>${esc(s.name)}</b><div class="muted small">${unitsText(s.units)} units · sold ${fmtDate(s.date)} · ${s.before ? 'bought before the first statement' : `bought ${fmtDate(s.buyDate)}`}${s.kind === 'other' ? ' · other tax rules' : s.kind === 'ask' ? ' · tax type not chosen' : ''}</div></div><div style="text-align:right">${s.gain == null ? '<b>—</b>' : `<b class="${signCls(s.gain)}">${money(s.gain)}</b>`}<div class="muted small">${s.long == null ? '' : s.long ? 'long-term' : 'short-term'}</div></div></li>`).join('')}</ul>`;
  const early = v.items.some((i) => i.lots?.some((l) => !l.before && l.date < '2018-02-01'));
  const waiting = v.items.filter((i) => i.kind === 'equity' && i.status === 'ok').length;
  return `<div class="page-head"><h1>Capital gains</h1></div>
  <div class="card hero"><div class="label">Tax-free profit left in ${v.label}</div><div class="big">${money(v.room)}</div>${meter(Math.min(1, Math.max(0, used / v.limit)))}
    <div class="hero-row"><div><small>Yearly limit</small><b>${money(v.limit)}</b></div><div><small>Used</small><b>${money(Math.max(0, used))}</b></div><div><small>Resets after</small><b>${fmtDate(v.until)}</b></div></div></div>
  ${v.rulesOld ? '<div class="callout warn small">These tax rates were checked for 2026-27. Confirm this year\'s rates before you act.</div>' : ''}
  ${!v.has ? `<div class="card"><h2>Add your purchase history</h2><p class="small">To work out gains, the app needs the date and price of every purchase. A holdings file has only the totals.</p>${steps}${pick}</div>` : ''}
  ${v.has ? `<div class="card"><h2>You could book now</h2>${v.plan.length ? `<p class="small">About <b>${money(v.booked)}</b> of profit, with no capital gains tax, by selling:</p>
    <ul class="list">${v.plan.map((p) => `<li><div class="grow"><b>${esc(p.h.name)}</b><div class="muted small">${unitsText(p.units)} units, about ${money(p.value)}${p.est ? ' · estimate' : ''}</div></div><div style="text-align:right"><b class="pos">${money(p.gain)}</b><div class="muted small">profit</div></div></li>`).join('')}</ul>
    <p class="small">To stay invested, buy the same amount back afterwards. Your purchase price becomes today's, so there is less profit to tax later.</p>
    <details class="small"><summary>Check before you sell</summary><ul><li>It mostly helps if your profits will one day pass the limit in a single year.</li><li><b>Exit load:</b> some funds charge about 1% on units sold early. Look at the fund's page.</li><li>The price can move between selling and buying back, and the money takes a few days to arrive.</li><li>New units start a fresh 12 months. ELSS units are locked again for 3 years.</li><li>If you have a separate folio for the fund, sell from the one shown here. The oldest units in a folio always go first.</li></ul></details>`
    : `<p class="small muted">${v.room < 1 ? 'This year\'s limit is used up.' : waiting ? 'None of your units held over 12 months are in profit, unlocked and first in line to be sold.' : 'Nothing can be worked out yet. See your funds below.'}</p>`}</div>` : ''}
  ${v.items.length ? `<div class="card"><h2>Profit you haven't booked</h2><ul class="list">${v.items.map(row).join('')}</ul></div>` : ''}
  <div class="card"><h2>Booked in ${v.label}</h2><ul class="list"><li><div class="grow">Long-term<div class="muted small">held over 12 months, 12.5% above the limit</div></div><b class="${signCls(n.long)}">${money(n.long)}</b></li><li><div class="grow">Short-term<div class="muted small">12 months or less, 20%</div></div><b class="${signCls(n.short)}">${money(n.short)}</b></li><li><div class="grow">Estimated tax<div class="muted small">before the 4% cess</div></div><b>${money(v.tax)}</b></li></ul>
    ${v.other ? `<p class="small muted">Includes ${money(v.other)} you entered yourself.</p>` : ''}${n.unclear ? `<p class="small muted">${plural(n.unclear, 'sale')} left out: the cost, date or tax type is not known.</p>` : ''}
    ${n.list.length ? `<details><summary class="small">See ${plural(n.list.length, 'sale')}</summary>${sales(n)}</details>` : ''}
    <button class="btn small" style="margin-top:10px" data-action="other-gains">Sold something the app can't see?</button></div>
  ${v.past.length ? `<div class="card"><h2>Earlier years</h2>${v.past.map((y) => `<details><summary>${y.label} <span class="muted small">long-term ${money(y.long)}, short-term ${money(y.short)}</span></summary>${sales(y)}</details>`).join('')}</div>` : ''}
  ${orderAsk.length ? `<div class="card"><h2>Same fund?</h2><ul class="list">${orderAsk.map((q) => `<li><div class="grow">Your orders say <b>${esc(q.name)}</b>. Is that <b>${esc(q.like)}</b> in your investments?<span class="pair" style="margin-top:6px"><button class="btn small primary" data-action="order-same" data-id="${esc(q.id)}" data-key="${esc(q.key)}">Yes, same</button><button class="btn small" data-action="order-new" data-key="${esc(q.key)}">No, add it</button></span></div></li>`).join('')}</ul></div>` : ''}
  ${v.strangers.length ? `<div class="callout small"><b>Not matched:</b><ul>${v.strangers.map((x) => `<li>${esc(x.name)}: ${x.why}.</li>`).join('')}</ul></div>` : ''}
  ${v.has ? `<div class="card"><h2>Add more history</h2>${steps}${pick}${state.orders.length ? ` <button class="btn" data-action="clear-orders">Remove order history</button>` : ''}</div>` : ''}
  <p class="small muted">An estimate for a resident individual, not tax advice. One limit covers all your shares and equity funds together. Short-term losses are taken off long-term profit; losses carried from earlier years are not included.${early ? ' Units bought before 1 February 2018 have a special price rule, so their taxable profit may be lower than shown.' : ''} Your broker's capital gains report is the figure to use in your tax return.</p>`;
};
/** A way back when the tax type was chosen by hand. */
const UNSURE_KIND = (h) => (state.settings.taxKinds?.[h.id] ? `<button class="btn small ghost" data-action="tax-kind" data-id="${esc(h.id)}" data-kind="">Change tax type</button>` : '');

pages.family = () => {
  const f = state.family || {}, show = state._famValues, own = state.holdings, missing = own.filter((h) => !h.nominee).length;
  const idOf = (h) => (h.policyNo ? `Policy ${esc(h.policyNo)}` : h.last4 ? `Account ending ${esc(h.last4)}` : h.pran ? `PRAN ending ${esc(h.pran.slice(-4))}` : h.memberId ? `Member ID ending ${esc(h.memberId.slice(-4))}` : '');
  const area = (k, l, ph) => `<label class="field"><span>${l}</span><textarea data-family="${k}" rows="3" placeholder="${ph}">${esc(f[k] || '')}</textarea></label><p class="print-only pre">${esc(f[k] || '')}</p>`;
  return `<div class="page-head"><div><h1>Family sheet</h1><div class="muted">What you have and where it is, for someone who may need to find it one day.</div></div></div>
  ${own.length ? `<div class="card"><h2>Accounts</h2>${missing ? `<p class="small muted no-print">${plural(missing, 'account')} without a nominee written here. Check the real nominee in each app or with the bank.</p>` : ''}
    <ul class="list">${own.map((h) => `<li class="fam"><div class="grow"><b>${esc(h.name)}</b><div class="muted small">${[esc(HOLDING_TYPES[h.type]?.label || h.type), h.account && !h.name.includes(h.account) ? esc(h.account) : '', idOf(h), +h.sumAssured ? `cover ${short(h.sumAssured)}` : '', show ? money(holdingValue(h)) : ''].filter(Boolean).join(' · ')}</div></div>
      <label class="field"><span>Nominee</span><input data-nominee="${h.id}" value="${esc(h.nominee || '')}" placeholder="Name"></label></li>`).join('')}</ul></div>` : `<div class="card"><p>Add your accounts first and they will be listed here.</p><a class="btn primary" href="#setup">Add accounts</a></div>`}
  ${state.cards.length + state.liabilities.length ? `<div class="card"><h2>To be paid off</h2><ul class="list">${state.cards.map((c) => `<li><div class="grow"><b>${esc(c.name)}</b><div class="muted small">Credit card${show ? ` · ${money(c.outstanding)} owed` : ''}</div></div></li>`).join('')}${state.liabilities.map((l) => `<li><div class="grow"><b>${esc(l.name)}</b><div class="muted small">Loan${show ? ` · ${money(l.outstanding)} left` : ''}</div></div></li>`).join('')}</ul></div>` : ''}
  <div class="card"><h2>For whoever reads this</h2>${area('contacts', 'Who to call', 'Insurance agent, office HR for EPF, a trusted friend')}${area('papers', 'Where the papers are', 'Policy documents, FD receipts, property papers')}
    <p class="small muted">Money that was missed can be looked up later: RBI's UDGAM website covers unclaimed bank deposits.</p></div>
  <div class="card no-print"><label class="check small"><input type="checkbox" data-famvalues ${show ? 'checked' : ''}> Include today's amounts</label>
    <button class="btn primary" data-action="print-page">Print or save as PDF</button><p class="small muted">Don't write passwords or PINs here. The printed copy or PDF is not locked, so give it only to someone you trust.</p></div>`;
};

/** First steps, ticked off from what is really there. */
function firstSteps() {
  const s = state;
  return [
    ['Add your first statement', s.txns.some((t) => t.src === 'stmt') || s.holdings.length > 0, 'add', 'Bank or card PDF, or your Groww file'],
    ['Add the rest of your accounts', s.holdings.length + s.cards.length >= 3, 'setup', 'EPF, NPS, policies, cards, FDs'],
    ['Say what your unknown payments were for', s.txns.length > 0 && !An.unsorted(s, shownMonth()).groups.length, 'monthly', 'Once per person or shop'],
    ['Put due dates in your calendar', !!s.settings.calendar, 'sips', 'So you hear about them with the app closed'],
    ['Set a PIN and save a backup', Vault.isOpen() && !!s.settings.lastBackup, 'privacy', 'Keeps others out and your data safe'],
  ];
}
pages.guide = () => {
  const steps = firstSteps(), done = steps.filter((x) => x[1]).length;
  return `<div class="page-head"><div><h1>Guide</h1><div class="muted">How to use Wealth OS, in plain words.</div></div><button class="btn primary" data-action="tour">Show me around</button></div>
  <input type="search" data-guideq placeholder="Search the guide" aria-label="Search the guide">
  <div id="guide-body">
  <section class="card" data-g><div class="row-between"><h2>First-time setup</h2><span class="muted small">${done} of ${steps.length} done</span></div>
    <ol class="steps">${steps.map(([l, ok, tab, sub]) => `<li class="${ok ? 'done' : ''}"><a href="#${tab}"><span class="grow"><b>${l}</b><small class="muted">${ok ? 'Done' : sub}</small></span>${icon(ok ? 'circle-check' : 'chevron-right')}</a></li>`).join('')}</ol></section>
  <section class="card" data-g><h2>Once a month</h2><ol class="small routine">
    <li>Download last month's PDFs: bank, both cards, and any that changed.</li><li>Open <a href="#add">Add</a> and pick them all together.</li>
    <li>On <a href="#dashboard">Home</a>, clear the <b>Needs you</b> list.</li><li>In <a href="#monthly">Money</a>, sort any unknown payments.</li><li>Save a <a href="#privacy">backup</a>.</li></ol></section>
  <h2 class="g-head">Screen by screen</h2>
  ${G.SECTIONS.map((s) => `<details class="card guide" data-g id="g-${s.id}"><summary>${chip(s.icon)}<span class="grow"><b>${s.title}</b><small class="muted">${s.lead}</small></span></summary>
    <ol>${s.steps.map((x) => `<li>${x}</li>`).join('')}</ol>${s.notes.length ? `<div class="callout small"><b>Good to know</b><ul>${s.notes.map((x) => `<li>${x}</li>`).join('')}</ul></div>` : ''}<a class="btn small" href="#${s.id}">Open ${s.title}</a></details>`).join('')}
  <h2 class="g-head">Questions</h2>
  ${G.FAQ.map(([q, a]) => `<details class="card guide" data-g><summary><span class="grow"><b>${q}</b></span></summary><p>${a}</p></details>`).join('')}
  <section class="card" data-g><h2>Words used in the app</h2><dl class="words">${G.WORDS.map(([w, d]) => `<div><dt>${w}</dt><dd>${d}</dd></div>`).join('')}</dl></section></div>
  <p id="guide-none" class="empty" hidden>Nothing found. Try a shorter word.</p>`;
};
function filterGuide(q) {
  const k = q.trim().toLowerCase(); let n = 0;
  document.querySelectorAll('#guide-body [data-g]').forEach((el) => { const hit = !k || el.textContent.toLowerCase().includes(k); el.hidden = !hit; if (hit) n++; if (el.tagName === 'DETAILS') el.open = !!k && hit; });
  document.querySelectorAll('#guide-body .g-head').forEach((el) => { el.hidden = !!k; });
  $('#guide-none').hidden = n > 0;
}

// ---------- the live tour ----------
let tour = null; // {i, box}
const tourAt = () => (tour ? G.TOUR[tour.i].tab : currentTab());
function tourEnd() {
  if (!tour) return;
  tour.box.remove(); tour = null;
  document.querySelectorAll('.tour-on').forEach((el) => el.classList.remove('tour-on'));
}
function tourGo(i) {
  if (i < 0 || i >= G.TOUR.length) { tourEnd(); if (i > 0) { state.settings.guideSeen = true; persist(); toast('That is the tour. The full guide is under More.'); } return; }
  const s = G.TOUR[i];
  if (!tour) {
    const box = document.createElement('div');
    box.id = 'tour'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Tour');
    box.addEventListener('click', (e) => { const go = e.target.closest('[data-go]')?.dataset.go; if (go === 'end') tourEnd(); else if (go) tourGo(tour.i + +go); });
    box.addEventListener('keydown', (e) => { if (e.key === 'Escape') tourEnd(); });
    document.body.append(box); tour = { i, box };
  }
  tour.i = i;
  tour.box.innerHTML = `<small class="muted">${i + 1} of ${G.TOUR.length}</small><h2>${s.title}</h2><p aria-live="polite">${s.text}</p><div class="row-between"><button class="btn small ghost" data-go="end">Close</button><span class="pair">${i ? '<button class="btn small" data-go="-1">Back</button>' : ''}<button class="btn small primary" data-go="1">${i === G.TOUR.length - 1 ? 'Finish' : 'Next'}</button></span></div>`;
  const point = () => {
    document.querySelectorAll('.tour-on').forEach((el) => el.classList.remove('tour-on'));
    const el = $(s.at, main); if (!el || !tour) return;
    el.classList.add('tour-on');
    scrollTo(0, Math.max(0, el.getBoundingClientRect().top + scrollY - 16));
    $('[data-go="1"]', tour.box).focus({ preventScroll: true });
  };
  if (currentTab() !== s.tab) { location.hash = `#${s.tab}`; setTimeout(point, 60); } else point();
}

pages.privacy = () => {
  const kb = Math.round(Object.keys(localStorage).filter((k) => k.startsWith('wealth-os')).reduce((a, k) => a + localStorage.getItem(k).length, 0) / 1024);
  const n = savedPasswords().length;
  const row = (ic, t, d) => `<li>${chip(ic)}<div class="grow"><b>${t}</b><div class="muted small">${d}</div></div></li>`;
  return `<div class="page-head"><div><h1>Privacy and safety</h1></div></div>
  <section class="card"><h2>Where your data is</h2><ul class="list">
    ${row('wallet', 'Only in this browser, on this phone', `${kb} KB: ${plural(state.holdings.length, 'holding')}, ${plural(state.txns.length, 'transaction')}, ${plural(state.cards.length, 'card')}. There is no account and no server.`)}
    ${row('file-text', 'Statements are opened here', 'The PDF is read on the phone and not kept. PAN, address, email and phone number are not saved.')}
    ${row('shield-check', 'Connections to other sites are blocked', 'The page tells your browser to refuse any connection except to the site it loads from. Only the app itself and the public price list come from there.')}
    ${state.settings.notifications ? row('bell', 'App alerts', 'To show alerts in the background, the days something is due are kept outside the PIN lock. No names or amounts, only words like "Card bill due 5 Jan".') : ''}
    ${row('trending-up', 'Your funds stay private too', 'The app downloads prices for every fund in India and picks yours on the phone.')}</ul></section>
  <section class="card"><h2>PIN lock ${Vault.isOpen() ? '<span class="pill ok">On</span>' : '<span class="pill">Off</span>'}</h2>${lockCard()}</section>
  ${backupCard()}
  <section class="card"><h2>What to look after</h2><ul class="list">
    ${Vault.isOpen() ? row('lock', 'Your PIN is the only key', 'If you forget it, only a backup can bring your data back. Six digits stop someone picking up your phone; use a longer one for stronger protection if the data itself is copied.') : row('lock', 'Anyone who can unlock your phone can open the app', 'The data is not encrypted yet. Set a PIN above.')}
    ${row('file-down', 'If the phone or browser data is lost, so is this', `${state.settings.lastBackup ? `Last backup ${agoWords(state.settings.lastBackup)}.` : 'You have not saved a backup yet.'} Give it a password so nobody else can open the file.`)}
    ${row('circle-check', storageKept ? 'Your phone will not clear this by itself' : 'Add the app to your home screen', storageKept ? 'Chrome has agreed to keep this data even when space runs low. Clearing Chrome\'s data yourself still erases it.' : 'Chrome may clear a website\'s data if the phone runs very low on space. It rarely does this to installed apps.')}
    ${row('credit-card', `${n ? plural(n, 'statement password') : 'No statement passwords'} remembered`, n ? (Vault.isOpen() ? 'Encrypted with your PIN, never in backups.' : 'Saved as plain text on this phone until you set a PIN. Never in backups.') : 'You can choose this when opening a locked PDF.')}</ul>
    <div class="toolbar">${n ? '<button class="btn" data-action="pw-forget">Forget passwords</button>' : ''}<button class="btn danger" data-action="reset">Erase everything</button></div></section>`;
};

pages.planner = () => {
  const S = summary(state);
  const cur = state.profile;
  const plan = F.rebalancePlan(S.byClass, cur.targetAllocation, +state._newMoney || 0);
  const goals = state.goals.map((g) => {
    const st = goalStatus(g);
    const fact = (k, v) => `<div><div class="label">${k}</div><b>${v}</b></div>`;
    return `<li class="goal"><div class="grow"><div class="row-between"><b>${esc(g.name)}</b><b>${short(g.target)}</b></div><div class="muted small">${g.priority ? `${esc(g.priority)} priority · ` : ''}by ${esc(g.targetYear)} · ${pct(+g.inflation || 0, 0)} inflation · ${pct(+g.expectedReturn || 0, 1)} return</div>${meter(st.pct, `${pct(st.pct * 100, 0)} funded on current plan`, st.pct < 0.8 ? 'warn' : '')}
      <div class="facts">${fact(`Needed in ${esc(g.targetYear)}`, short(st.future)) + fact('On course for', short(st.projected)) + fact('Your SIP', money(g.monthly)) + fact('SIP needed', `<span class="${st.gap > 0 ? 'neg' : 'pos'}">${money(st.need)}</span>`)}</div>
      <div class="toolbar"><button class="btn small" data-action="edit-goal" data-id="${g.id}">Edit</button><button class="btn small danger" data-action="del-goal" data-id="${g.id}" aria-label="Delete goal">✕</button></div></div></li>`;
  }).join('');
  const c = state._calc || { monthly: 10000, rate: 12, years: 15, step: 10, lump: 0 };
  const fv = F.sipFutureValue(c.monthly, c.rate, c.years, c.step) + F.lumpsumFV(c.lump, c.rate, c.years);
  const inv = F.sipTotalInvested(c.monthly, c.years, c.step) + +c.lump;
  const annualExp = (+cur.monthlyExpenses || 0) * 12;
  return `
  <div class="page-head"><div><h1>Strategic planner</h1><div class="muted">Goals, SIP maths, rebalancing and your financial-independence number.</div></div>
    <div class="toolbar"><button class="btn primary" data-action="add-goal">+ Add goal</button></div></div>
  <div class="card"><h2>Goals</h2><div>${state.goals.length ? `<ul class="list">${goals}</ul>` : '<div class="empty">Add goals like emergency fund, house, children\'s education, retirement.</div>'}</div>
    <p class="small muted">"SIP needed" is a flat monthly amount from today, after counting what is already saved for the goal. Short goals (&lt;3 years) should use a low return (6–7%) because the money belongs in debt.</p></div>
  <div class="grid two">
    <div class="card"><h2>SIP calculator</h2>
      <div class="form-grid" id="calc">
        ${[['monthly', 'Monthly SIP', c.monthly], ['rate', 'Expected return % / yr', c.rate], ['years', 'Years', c.years], ['step', 'Yearly step-up %', c.step], ['lump', 'Lump sum today', c.lump]].map(([k, l, v]) => `<label class="field"><span>${l}</span><input type="number" step="any" data-calc="${k}" value="${v}"></label>`).join('')}
      </div>
      <table><tbody><tr><td>You invest</td><td class="r">${money(inv)}</td></tr><tr><td>Estimated value</td><td class="r"><b>${money(fv)}</b></td></tr><tr><td>Estimated gain</td><td class="r pos">${money(fv - inv)}</td></tr>
      <tr><td>Value in today's money (6% inflation)</td><td class="r">${money(fv / Math.pow(1.06, c.years))}</td></tr></tbody></table></div>
    <div class="card"><h2>Rebalancing</h2>
      <label class="field"><span>New money to invest now (optional)</span><input type="number" step="any" data-newmoney value="${+state._newMoney || ''}" placeholder="0"></label>
      <table><thead><tr><th>Class</th><th class="r">Now</th><th class="r">Target</th><th class="r">Action</th></tr></thead><tbody>
      ${plan.filter((r) => r.current > 0 || r.targetPct > 0).map((r) => `<tr><td>${esc(ASSET_CLASSES[r.assetClass])}</td><td class="r">${pct(r.currentPct)}</td><td class="r">${pct(r.targetPct, 0)}</td><td class="r ${Math.abs(r.delta) < 1 ? '' : r.delta > 0 ? 'pos' : 'neg'}">${Math.abs(r.delta) < 1 ? 'OK' : r.delta > 0 ? `Add ${short(r.delta)}` : `Trim ${short(-r.delta)}`}</td></tr>`).join('')}
      </tbody></table>
      <p class="small muted">Prefer redirecting new money over selling. If you must sell, mind exit loads, STCG (≤12 months) and the ₹1.25 lakh yearly LTCG exemption. Change targets in Settings.</p></div>
  </div>
  <div class="grid three">
    <div class="card kpi"><div class="label">Financial-independence number</div><div class="value">${annualExp ? short(F.fireNumber(annualExp, 3.33)) : '—'}</div><div class="sub">≈ 30× annual expenses (${short(annualExp)}), a 3.33% withdrawal rate suited to Indian inflation.</div></div>
    <div class="card kpi"><div class="label">Progress to FI</div><div class="value">${annualExp ? pct((S.netWorth / F.fireNumber(annualExp, 3.33)) * 100) : '—'}</div>${annualExp ? meter(S.netWorth / F.fireNumber(annualExp, 3.33)) : '<div class="sub">Add expenses in Settings.</div>'}</div>
    <div class="card kpi"><div class="label">Emergency fund</div><div class="value">${cur.monthlyExpenses ? `${(S.byClass.cash / cur.monthlyExpenses).toFixed(1)} mo` : '—'}</div><div class="sub">Target 6 months = ${short(6 * (+cur.monthlyExpenses || 0))}</div></div>
  </div>`;
};

function parseRewards(s) {
  const out = {};
  String(s || '').split(',').forEach((p) => { const [k, v] = p.split(':').map((x) => x && x.trim()); if (k && Number.isFinite(+v)) out[k.toLowerCase()] = +v; });
  return out;
}

pages.cards = () => {
  const cats = new Set(['other']);
  state.cards.forEach((c) => Object.keys(parseRewards(c.rewards)).forEach((k) => cats.add(k)));
  const cat = state._cardCat && cats.has(state._cardCat) ? state._cardCat : [...cats][0];
  const date = state._cardDate || todayIso();
  const ranked = state.cards.map((c) => {
    const r = parseRewards(c.rewards);
    const rate = r[cat] ?? r.other ?? 0;
    const cyc = F.cardCycleFor(date, +c.statementDay || 1, +c.dueDays || 20);
    const util = +c.limit ? +c.outstanding / +c.limit : 0;
    return { c, rate, cyc, util };
  }).sort((a, b) => (a.util > 0.7) - (b.util > 0.7) || b.rate - a.rate || b.cyc.interestFreeDays - a.cyc.interestFreeDays);
  const longest = Math.max(0, ...ranked.map((r) => r.cyc.interestFreeDays));
  const totalLimit = state.cards.reduce((s, c) => s + (+c.limit || 0), 0);
  const totalOut = state.cards.reduce((s, c) => s + (+c.outstanding || 0), 0);
  return `
  <div class="page-head"><div><h1>Credit cards</h1><div class="muted">Use cards for free credit and rewards — never for debt.</div></div>
    <div class="toolbar"><button class="btn" data-action="export-ics">Add due dates to calendar</button><button class="btn primary" data-action="add-card">+ Add card</button></div></div>
  ${state.cards.length ? `
  <div class="card"><h2>Which card should I swipe?</h2>
    <div class="toolbar" style="margin-bottom:10px"><label class="field" style="margin:0">Category <select data-cardcat>${[...cats].map((k) => `<option ${k === cat ? 'selected' : ''}>${esc(k)}</option>`).join('')}</select></label>
      <label class="field" style="margin:0">Purchase date <input type="date" data-carddate value="${date}"></label></div>
    <ul class="list">${ranked.map((r, i) => `<li><div class="grow"><b>${esc(r.c.name)}</b> ${i === 0 ? '<span class="badge">Best pick</span>' : ''}${r.cyc.interestFreeDays === longest && ranked.length > 1 ? ' <span class="badge">Longest free credit</span>' : ''}${r.util > 0.7 ? ' <span class="status serious"><span class="ink">Near limit</span></span>' : ''}
      <div class="muted small">${pct(r.rate, 1)} back on ${esc(cat)} · ${r.cyc.interestFreeDays} days interest-free · bill due ${fmtDate(F.isoDate(r.cyc.due))} · ${pct(r.util * 100, 0)} of limit used</div></div></li>`).join('')}</ul></div>
  <div class="grid three">
    <div class="card kpi"><div class="label">Total outstanding</div><div class="value">${short(totalOut)}</div><div class="sub">of ${short(totalLimit)} limit</div></div>
    <div class="card kpi"><div class="label">Overall utilisation</div><div class="value">${totalLimit ? pct((totalOut / totalLimit) * 100, 0) : '—'}</div>${meter(totalLimit ? totalOut / totalLimit / 0.6 : 0, 'Bar fills at 60%; keep it under the 30% mark (half way)', totalOut / totalLimit > 0.3 ? 'bad' : '')}<div class="sub">Keep under 30% (ideally 10%)</div></div>
    <div class="card kpi"><div class="label">Annual fees at risk</div><div class="value">${money(state.cards.filter((c) => +c.feeWaiverSpend > (+c.spendYTD || 0)).reduce((s, c) => s + (+c.annualFee || 0), 0))}</div><div class="sub">Cards not yet at their fee-waiver spend</div></div>
  </div>
  <div class="grid two">${state.cards.map((c) => {
    const u = +c.limit ? +c.outstanding / +c.limit : 0;
    const next = c.dueDay ? F.nextMonthlyOccurrence(+c.dueDay, today()) : null;
    const bestDay = +c.statementDay >= 28 ? 1 : +c.statementDay + 1;
    const best = F.nextMonthlyOccurrence(bestDay, today());
    return `<div class="card"><div class="page-head" style="margin:0 0 6px"><h3 style="margin:0">${esc(c.name)} <span class="muted small">${esc(c.bank || '')}</span></h3>
      <div class="toolbar"><button class="btn small" data-action="card-paid" data-id="${c.id}">Paid in full</button><button class="btn small" data-action="edit-card" data-id="${c.id}">Edit</button><button class="btn small danger" data-action="del-card" data-id="${c.id}">✕</button></div></div>
      <div class="small">Outstanding <b>${money(c.outstanding)}</b> of ${money(c.limit)}</div>${meter(u, `${pct(u * 100, 0)} utilised`, u > 0.5 ? 'bad' : u > 0.3 ? 'warn' : '')}
      <ul class="list small">
        <li><div class="grow">${+c.statementDay ? `Statement on the ${ordinal(+c.statementDay)}` : 'Statement day not set: tap Edit'}${+c.dueDays ? ` · due ${esc(c.dueDays)} days later` : ''}${next ? ` · next due <b>${fmtDate(F.isoDate(next))}</b>` : ''}</div></li>
        ${+c.statementDay ? `<li><div class="grow">Longest free credit: buy on or just after the ${ordinal(bestDay)} (next: ${fmtDate(F.isoDate(best))})</div></li>` : ''}
        <li><div class="grow">Rewards: ${esc(c.rewards || '—')}</div></li>
        ${+c.feeWaiverSpend ? `<li><div class="grow">Fee waiver: ${money(c.spendYTD)} of ${money(c.feeWaiverSpend)} spent${meter((+c.spendYTD || 0) / +c.feeWaiverSpend)}</div></li>` : ''}
        ${c.revolving ? '<li><div class="grow"><span class="status critical"><span class="ink">Carrying a balance</span></span> Clear this first — it costs 36–45% a year.</div></li>' : ''}
      </ul></div>`;
  }).join('')}</div>` : '<div class="empty">Add your cards with statement day, due gap and reward rates to get the "which card today" picker, utilisation and due-date reminders.</div>'}
  <div class="card"><h2>Rules for using credit cards well</h2><ul class="small">
    <li>Auto-pay the <b>total amount due</b>, never just the minimum.</li>
    <li>Keep utilisation below 30% of the limit; pay mid-cycle before big statements.</li>
    <li>Don't withdraw cash on a credit card — interest starts from day one, plus a fee.</li>
    <li>Use EMI conversion only at 0% (check processing fee + GST); otherwise it is a loan.</li>
    <li>Rewards are 1–5%. Never spend more to earn them, and don't chase fee waivers.</li>
    <li>Keep your oldest card open; it lengthens your credit history.</li></ul></div>`;
};

pages.trading = () => {
  const ts = F.tradeStats(state.trades);
  const pc = state._pos || { capital: +state.profile.tradingCapital || 100000, risk: 1, entry: '', stop: '' };
  const ps = F.positionSize(+pc.capital, +pc.risk, +pc.entry, +pc.stop);
  const rows = [...state.trades].sort((a, b) => String(b.date).localeCompare(String(a.date))).map((t) => {
    const p = F.tradePnl(t);
    const rr = +t.stop && +t.entry ? Math.abs(+t.entry - +t.stop) : 0;
    const r = p !== null && rr ? (p + (+t.fees || 0)) / (rr * +t.qty) : NaN;
    return `<tr><td>${fmtDate(t.date)}</td><td><b>${esc(t.symbol)}</b><div class="muted small">${esc(t.strategy || '')}${t.notes ? ` · ${esc(t.notes)}` : ''}</div></td><td>${esc(t.side)}</td><td class="r">${esc(t.qty)}</td><td class="r">${money(t.entry, 2)}</td><td class="r">${+t.stop ? money(t.stop, 2) : '—'}</td><td class="r">${t.exit !== '' && t.exit != null ? money(t.exit, 2) : '<span class="badge">Open</span>'}</td>
      <td class="r ${signCls(p)}">${p === null ? '—' : money(p)}</td><td class="r">${Number.isFinite(r) ? `${r.toFixed(1)}R` : '—'}</td>
      <td><div class="toolbar"><button class="btn small" data-action="edit-trade" data-id="${t.id}">${p === null ? 'Close / edit' : 'Edit'}</button><button class="btn small danger" data-action="del-trade" data-id="${t.id}">✕</button></div></td></tr>`;
  }).join('');
  return `
  <div class="page-head"><div><h1>Trading journal</h1><div class="muted">Small, rule-based, measured. Keep it a satellite to long-term wealth.</div></div>
    <div class="toolbar"><button class="btn primary" data-action="add-trade">+ Log trade</button></div></div>
  <div class="grid kpis">
    <div class="card kpi"><div class="label">Net P&amp;L (closed)</div><div class="value ${signCls(ts.net)}">${short(ts.net)}</div><div class="sub">${ts.count} closed trades</div></div>
    <div class="card kpi"><div class="label">Win rate</div><div class="value">${ts.count ? pct(ts.winRate * 100, 0) : '—'}</div><div class="sub">Avg win ${short(ts.avgWin)} · avg loss ${short(ts.avgLoss)}</div></div>
    <div class="card kpi"><div class="label">Expectancy / trade</div><div class="value ${signCls(ts.expectancy)}">${ts.count ? short(ts.expectancy) : '—'}</div><div class="sub">Profit factor ${Number.isFinite(ts.profitFactor) ? ts.profitFactor.toFixed(2) : '∞'}</div></div>
    <div class="card kpi"><div class="label">Losing streak</div><div class="value">${ts.currentLosingStreak}</div><div class="sub">Longest ${ts.maxLosingStreak}</div></div>
  </div>
  <div class="grid two">
    <div class="card"><h2>Position-size calculator</h2><div class="form-grid">
      ${[['capital', 'Trading capital'], ['risk', 'Risk per trade %'], ['entry', 'Entry price'], ['stop', 'Stop-loss price']].map(([k, l]) => `<label class="field"><span>${l}</span><input type="number" step="any" data-pos="${k}" value="${esc(pc[k])}"></label>`).join('')}</div>
      <table><tbody><tr><td>Quantity</td><td class="r"><b>${ps.qty || '—'}</b></td></tr><tr><td>Position value</td><td class="r">${money(ps.positionValue)}</td></tr><tr><td>Loss if stop hits</td><td class="r neg">${money(ps.actualRisk || 0)}</td></tr><tr><td>Target for 2R</td><td class="r">${+pc.entry && +pc.stop ? money(+pc.entry + 2 * (+pc.entry - +pc.stop), 2) : '—'}</td></tr></tbody></table></div>
    <div class="card checklist"><h2>Pre-trade checklist</h2>${state.profile.tradingRules.map((r, i) => `<label><input type="checkbox" id="rule-${i}"> ${esc(r)}</label>`).join('')}<p class="small muted">Edit your rules in Settings. Tick every box before you place an order.</p></div>
  </div>
  <div class="card"><div class="table-wrap">${state.trades.length ? `<table><thead><tr><th>Date</th><th>Symbol</th><th>Side</th><th class="r">Qty</th><th class="r">Entry</th><th class="r">Stop</th><th class="r">Exit</th><th class="r">P&amp;L</th><th class="r">R</th><th></th></tr></thead><tbody>${rows}</tbody></table>` : '<div class="empty">Log your first trade with entry, stop and the reason.</div>'}</div></div>`;
};

pages.learn = () => {
  const L = state.learning;
  const lesson = state._lessonId ? LESSONS.find((l) => l.id === state._lessonId) : lessonForToday(L.completed);
  const done = L.completed.includes(lesson.id);
  const answered = L.quiz[lesson.id];
  const cats = [...new Set(LESSONS.map((l) => l.cat))];
  return `
  <div class="page-head"><div><h1>Learn daily</h1><div class="muted">${L.completed.length} of ${LESSONS.length} lessons · streak ${L.streak || 0} day(s)</div></div></div>
  ${meter(L.completed.length / LESSONS.length, `${L.completed.length}/${LESSONS.length} done`)}
  <div class="grid two" style="margin-top:16px">
    <div class="card"><span class="badge">${esc(lesson.cat)}</span><h2 style="margin-top:8px">${esc(lesson.title)}</h2>
      <p class="lesson-body">${esc(lesson.body)}</p>
      <div class="banner small"><b>Do this:</b> ${esc(lesson.action)}</div>
      <div class="quiz"><b>${esc(lesson.quiz.q)}</b>${lesson.quiz.options.map((o, i) => `<button class="btn ${answered != null ? (i === lesson.quiz.answer ? 'right' : i === answered ? 'wrong' : '') : ''}" data-action="quiz" data-id="${lesson.id}" data-i="${i}" ${answered != null ? 'disabled' : ''}>${esc(o)}${answered != null && i === lesson.quiz.answer ? ' ✓' : ''}</button>`).join('')}</div>
      <div class="toolbar" style="margin-top:12px">${done ? '<span class="status good"><span class="ink">Completed</span></span>' : `<button class="btn primary" data-action="lesson-done" data-id="${lesson.id}">Mark as learned</button>`}</div></div>
    <div class="card"><h2>All lessons</h2>${cats.map((c) => `<h3 style="margin-top:12px">${esc(c)}</h3><ul class="list small">${LESSONS.filter((l) => l.cat === c).map((l) => `<li><div class="grow"><a href="#learn" data-action="open-lesson" data-id="${l.id}">${esc(l.title)}</a></div>${L.completed.includes(l.id) ? '<span class="status good"><span class="ink">Done</span></span>' : ''}</li>`).join('')}</ul>`).join('')}</div>
  </div>
  <div class="card"><h2>Keep learning (free, reputable)</h2><ul class="small">
    <li>Zerodha Varsity — markets, trading, personal finance, taxation modules.</li>
    <li>SEBI Investor (investor.sebi.gov.in) and AMFI investor-education pages.</li>
    <li>RBI's financial-education material; NISM's free investor courses.</li>
    <li>SPIVA India scorecard (S&amp;P) — active vs index fund results.</li>
    <li>Books: <i>The Psychology of Money</i> (Housel), <i>Let's Talk Money</i> (Monika Halan), <i>The Little Book of Common Sense Investing</i> (Bogle), <i>Trading in the Zone</i> (Douglas).</li></ul></div>`;
};

pages.journal = () => {
  const f = state._jf || 'all';
  const types = { thought: 'Thought', thesis: 'Investment thesis', review: 'Monthly review', idea: 'Idea to research', lesson: 'Mistake / lesson' };
  const items = state.journal.filter((j) => f === 'all' || j.type === f).sort((a, b) => String(b.date).localeCompare(String(a.date)));
  return `
  <div class="page-head"><div><h1>Thoughts &amp; investment journal</h1><div class="muted">Write down why before you act. Future you will thank you.</div></div>
    <div class="toolbar"><select data-jf style="width:auto"><option value="all">All</option>${Object.entries(types).map(([k, v]) => `<option value="${k}" ${k === f ? 'selected' : ''}>${v}</option>`).join('')}</select><button class="btn primary" data-action="add-journal">+ New entry</button></div></div>
  ${items.length ? items.map((j) => `<div class="card"><div class="page-head" style="margin:0 0 6px"><div><span class="badge">${esc(types[j.type] || j.type)}</span> <b>${esc(j.title)}</b> <span class="muted small">· ${fmtDate(j.date)}</span></div>
    <div class="toolbar"><button class="btn small" data-action="edit-journal" data-id="${j.id}">Edit</button><button class="btn small danger" data-action="del-journal" data-id="${j.id}">✕</button></div></div>
    <div style="white-space:pre-wrap">${esc(j.body)}</div>${j.tags ? `<div class="pill-row" style="margin-top:8px">${j.tags.split(',').map((t) => `<span class="badge">#${esc(t.trim())}</span>`).join('')}</div>` : ''}</div>`).join('') : '<div class="empty">No entries. Try a thesis for your biggest holding, or this month\'s review.</div>'}
  <div class="card"><h2>Prompts</h2><ul class="small"><li>Why do I own this? What would make me sell?</li><li>What did I do with money this month, and why?</li><li>What mistake did I make, and what rule prevents it next time?</li><li>Which idea am I tempted by? What does the bear case say?</li></ul></div>`;
};

pages.settings = () => {
  const p = state.profile;
  const fields = [
    ['name', 'Your name', 'text'], ['currency', 'Currency code', 'text'],
    ['monthlyIncome', 'Monthly take-home income', 'number'], ['monthlyExpenses', 'Monthly expenses', 'number'],
    ['termCover', 'Term insurance cover', 'number'], ['healthCover', 'Health insurance cover', 'number'],
    ['tradingCapital', 'Trading capital cap', 'number'],
  ];
  return `
  <div class="page-head"><div><h1>Settings</h1><div class="muted">Profile, targets, reminders and backups.</div></div></div>
  <div class="card"><h2>Profile</h2><div class="form-grid">${fields.map(([k, l, t]) => `<label class="field"><span>${l}</span><input type="${t}" step="any" data-profile="${k}" value="${esc(p[k])}"></label>`).join('')}
    <label class="field"><span>Risk profile</span><select data-profile="riskProfile">${['conservative', 'moderate', 'aggressive'].map((r) => `<option ${r === p.riskProfile ? 'selected' : ''}>${r}</option>`).join('')}</select></label></div>
    <div class="toolbar"><span class="small muted">Suggested starting allocation for your risk profile:</span><button class="btn small" data-action="preset-alloc">Apply ${esc(p.riskProfile)} preset</button></div></div>
  <div class="card"><h2>Target asset allocation (%)</h2><div class="form-grid">${Object.entries(ASSET_CLASSES).map(([k, l]) => `<label class="field"><span>${l}</span><input type="number" step="any" data-alloc="${k}" value="${+p.targetAllocation[k] || 0}"></label>`).join('')}</div>
    <div class="small ${Object.values(p.targetAllocation).reduce((a, b) => a + (+b || 0), 0) === 100 ? 'muted' : 'neg'}">Total: ${Object.values(p.targetAllocation).reduce((a, b) => a + (+b || 0), 0)}% (should be 100%)</div></div>
  <div class="card"><h2>Trading rules</h2><label class="field"><span>One rule per line</span><textarea data-rules>${esc(p.tradingRules.join('\n'))}</textarea></label></div>
  <div class="card"><h2>Reminders</h2><div class="form-grid"><label class="field"><span>Warn me this many days ahead</span><input type="number" data-setting="remindDaysAhead" value="${esc(state.settings.remindDaysAhead)}"></label></div>
    <a class="btn" href="#sips">Set up alerts</a></div>
  <div class="card"><h2>PIN lock</h2>${lockCard()}</div>
  <div class="card"><h2>Statement passwords</h2>
    <p class="small muted">${savedPasswords().length ? `${plural(savedPasswords().length, 'password')} remembered on this phone so your statements open without asking. They are not included in backups.` : 'None remembered. When you open a protected statement you can choose to remember the password that works, on this phone only.'}</p>
    ${savedPasswords().length ? '<button class="btn danger" data-action="pw-forget">Forget remembered passwords</button>' : ''}</div>
  ${backupCard()}
  <div class="card"><h2>Other data tools</h2><div class="toolbar">
    <button class="btn" data-action="export-json">Save a file on this phone</button>
    <button class="btn" data-action="load-demo">Load demo data</button>
    <button class="btn danger" data-action="reset">Erase everything</button></div>
    <p class="small muted">Version ${VERSION}</p></div>`;
};

// ---------- entity forms ----------
const holdingFields = (h) => [
  { key: 'name', label: 'Name', required: true, wide: true },
  { key: 'type', label: 'Type', type: 'select', options: Object.fromEntries(Object.entries(HOLDING_TYPES).map(([k, v]) => [k, v.label])) },
  { key: 'assetClass', label: 'Asset class', type: 'select', options: ASSET_CLASSES },
  { key: 'units', label: 'Units / quantity', type: 'number', hint: 'Leave 0 for EPF, PPF, FD, cash' },
  { key: 'price', label: 'Current price / NAV', type: 'number' },
  { key: 'value', label: 'Current value (if no units)', type: 'number' },
  { key: 'invested', label: 'Total invested', type: 'number' },
  { key: 'startDate', label: 'First investment date', type: 'date', default: todayIso() },
  { key: 'schemeCode', label: 'AMFI scheme code (MFs)', hint: 'Enables live NAV refresh' },
  { key: 'account', label: 'Held at (bank / broker / AMC)' },
  { key: 'rate', label: 'Interest rate % (FD, RD, savings)', type: 'number' },
  { key: 'maturityDate', label: 'Maturity date', type: 'date' },
  ...(h && h.type === 'insurance' ? [
    { key: 'premium', label: 'Premium amount', type: 'number' },
    { key: 'premiumDue', label: 'Next premium due on', type: 'date' },
    { key: 'sumAssured', label: 'Sum assured', type: 'number' },
  ] : []),
];
const sipFields = () => [
  { key: 'name', label: 'Fund / SIP name', required: true, wide: true },
  { key: 'amount', label: 'Monthly amount', type: 'number', required: true },
  { key: 'day', label: 'Debit day of month (1–31)', type: 'number', required: true, default: 5 },
  { key: 'stepUpPct', label: 'Yearly step-up %', type: 'number', default: 10 },
  { key: 'holdingId', label: 'Logs into holding', type: 'select', options: { '': '— none —', ...Object.fromEntries(state.holdings.map((h) => [h.id, h.name])) } },
  { key: 'active', label: 'Active', type: 'checkbox', default: true },
];
const reminderFields = (r) => [
  { key: 'name', label: 'What', required: true, wide: true, placeholder: 'Rent, electricity bill, renew insurance' },
  { key: 'date', label: 'Due on', type: 'date', required: true, default: todayIso() },
  { key: 'every', label: 'Repeats', type: 'select', options: { 0: 'Just once', 1: 'Every month', 2: 'Every 2 months', 3: 'Every 3 months', 6: 'Every 6 months', 12: 'Every year' } },
  { key: 'amount', label: 'Amount (optional)', type: 'number' },
];
const goalFields = () => [
  { key: 'name', label: 'Goal', required: true, wide: true },
  { key: 'target', label: "Target in today's money", type: 'number', required: true },
  { key: 'targetYear', label: 'Target year', type: 'number', default: today().getFullYear() + 10 },
  { key: 'inflation', label: 'Inflation % / yr', type: 'number', default: 6, hint: 'Education 8–10%, general 6%' },
  { key: 'expectedReturn', label: 'Expected return % / yr', type: 'number', default: 11, hint: '<3y: 6–7%, 3–7y: 8–9%, 7y+: 10–12%' },
  { key: 'saved', label: 'Already saved for it', type: 'number', default: 0 },
  { key: 'monthly', label: 'Monthly SIP towards it', type: 'number', default: 0 },
  { key: 'priority', label: 'Priority', type: 'select', options: { high: 'High', medium: 'Medium', low: 'Low' } },
];
const cardFields = () => [
  { key: 'name', label: 'Card name', required: true }, { key: 'bank', label: 'Bank' },
  { key: 'limit', label: 'Credit limit', type: 'number' }, { key: 'outstanding', label: 'Current outstanding', type: 'number', default: 0 },
  { key: 'statementDay', label: 'Statement day (1–31)', type: 'number', required: true, default: 1 },
  { key: 'dueDays', label: 'Days from statement to due', type: 'number', default: 20 },
  { key: 'dueDay', label: 'Due day of month', type: 'number', hint: 'For reminders' },
  { key: 'annualFee', label: 'Annual fee', type: 'number', default: 0 },
  { key: 'feeWaiverSpend', label: 'Fee-waiver spend / yr', type: 'number', default: 0 },
  { key: 'spendYTD', label: 'Spent this card-year', type: 'number', default: 0 },
  { key: 'rewards', label: 'Reward % by category', wide: true, placeholder: 'online:5, dining:3, travel:2, other:1', hint: 'category:percent, comma-separated; include "other"' },
  { key: 'revolving', label: 'I am carrying a balance month to month', type: 'checkbox' },
];
const tradeFields = () => [
  { key: 'date', label: 'Entry date', type: 'date', default: todayIso() }, { key: 'symbol', label: 'Symbol', required: true },
  { key: 'side', label: 'Side', type: 'select', options: { long: 'Long', short: 'Short' } }, { key: 'qty', label: 'Quantity', type: 'number', required: true },
  { key: 'entry', label: 'Entry price', type: 'number', required: true }, { key: 'stop', label: 'Stop-loss', type: 'number' },
  { key: 'exit', label: 'Exit price (blank if open)', type: 'number' }, { key: 'exitDate', label: 'Exit date', type: 'date' },
  { key: 'fees', label: 'Charges (brokerage, STT…)', type: 'number', default: 0 }, { key: 'strategy', label: 'Setup / strategy' },
  { key: 'notes', label: 'Why I took it / what happened', type: 'textarea', wide: true },
];
const journalFields = () => [
  { key: 'date', label: 'Date', type: 'date', default: todayIso() },
  { key: 'type', label: 'Type', type: 'select', options: { thought: 'Thought', thesis: 'Investment thesis', review: 'Monthly review', idea: 'Idea to research', lesson: 'Mistake / lesson' } },
  { key: 'title', label: 'Title', required: true, wide: true },
  { key: 'body', label: 'Notes', type: 'textarea', wide: true },
  { key: 'tags', label: 'Tags (comma-separated)', wide: true },
];

async function crud(coll, fieldsFn, title, id, prefill = {}) {
  const existing = id ? state[coll].find((x) => x.id === id) : null;
  const vals = await openForm(`${existing ? 'Edit' : 'Add'} ${title}`, fieldsFn(existing), existing || prefill);
  if (!vals) return null;
  if (existing) { if (coll === 'reminders' && vals.date !== existing.date) existing.start = ''; Object.assign(existing, vals); }
  else state[coll].push({ id: uid(), ...prefill, ...vals });
  persist(); render();
  return existing || state[coll][state[coll].length - 1];
}
function remove(coll, id, what) {
  const item = state[coll].find((x) => x.id === id);
  if (!item || !confirm(`Delete ${what} "${item.name || item.title || item.symbol}"?`)) return;
  state[coll] = state[coll].filter((x) => x.id !== id);
  if (coll === 'holdings') state.sips.forEach((s) => { if (s.holdingId === id) s.holdingId = ''; });
  persist(); render();
}

async function copyFrom(sel) {
  const el = $(sel);
  try { await navigator.clipboard.writeText(el?.textContent || ''); toast('Copied.'); } catch { const r = document.createRange(); r.selectNodeContents(el); getSelection().removeAllRanges(); getSelection().addRange(r); toast('Selected. Press copy.'); }
}

// ---------- PIN lock ----------
const PIN_NEW = [{ key: 'pin', label: 'New PIN (6 digits or more)', type: 'password', required: true, hint: 'Longer is stronger. Letters work too.' }, { key: 'again', label: 'Type it again', type: 'password', required: true }];
const PIN_OLD = { key: 'old', label: 'Current PIN', type: 'password', required: true };
async function setPin() {
  const change = Vault.isOpen();
  let title = change ? 'Change your PIN' : 'Lock the app with a PIN';
  for (;;) {
    const v = await openForm(title, change ? [PIN_OLD, ...PIN_NEW] : PIN_NEW, {}, { okLabel: change ? 'Change PIN' : 'Lock', extraHtml: '<div class="callout warn small">If you forget it, nobody can open your data, including us. Save a backup first and keep it private: the backup file is not locked.</div><button type="button" class="btn small" data-action="export-json">Save a backup</button>' });
    if (!v) return;
    const bad = Vault.weakPin(v.pin) || (v.pin !== v.again ? 'The two entries are different.' : '');
    if (bad) { title = bad; continue; }
    toast('Locking…');
    try {
      if (change && !(await Vault.unlock(v.old, false))) { title = 'The current PIN is not right.'; continue; }
      persist();
      await Vault.protect(v.pin);
    } catch (e) { alert(`${e.message} Your data is still here.`); return; }
    render(); return toast(change ? 'PIN changed.' : 'Locked with your PIN from now on.');
  }
}
async function removePin() {
  const v = await openForm('Turn off the PIN lock', [PIN_OLD], {}, { okLabel: 'Turn off', extraHtml: '<p class="small muted">Your data goes back to being stored without a lock.</p>' });
  if (!v) return;
  if (!(await Vault.unlock(v.old, false))) return toast('That PIN is not right.');
  await Vault.unprotect(); render(); toast('PIN lock is off.');
}
const lockCard = () => (Vault.isOpen()
  ? `<div class="toolbar"><button class="btn primary" data-action="lock-now">Lock now</button><button class="btn" data-action="set-pin">Change PIN</button><button class="btn" data-action="remove-pin">Turn off</button></div>
    <label class="field" style="margin-top:12px"><span>Lock again after the app has been in the background for</span><select data-setting="lockAfter">${[1, 5, 15, 60].map((n) => `<option value="${n}" ${n === (+state.settings.lockAfter || 5) ? 'selected' : ''}>${n === 60 ? '1 hour' : plural(n, 'minute')}</option>`).join('')}</select></label>`
  : '<p class="small muted">Encrypts your records and remembered statement passwords on this phone.</p><button class="btn primary" data-action="set-pin">Set a PIN</button>');

// ---------- fund prices: the whole public list comes from this app's own site, matching happens here ----------
let navs = null;
async function loadNavs() {
  if (!navs) {
    const r = await fetch('navs.json');
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const { funds } = await r.json();
    if (!funds?.length) throw new Error('the price list is empty');
    navs = N.navIndex(funds);
  }
  return navs;
}
async function refreshNavs(quiet = false) {
  if (!state.holdings.some((h) => h.type === 'mutual_fund')) return quiet || toast('Add a mutual fund first.');
  try {
    const { updated, unmatched } = N.applyNavs(state, await loadNavs());
    state.settings.navCheckedOn = todayIso();
    if (updated) persist(); else Store.save(JSON.parse(persisted()));
    if (!quiet || (!reviewing() && !batch && !$('#modal').open && ['dashboard', 'holdings'].includes(currentTab()))) render();
    if (!quiet) toast(`${plural(updated, 'fund price')} updated${unmatched ? `, ${unmatched} not matched` : ''}.`);
  } catch (e) { console.warn('Prices unavailable:', e.message); if (!quiet) toast('Prices are not available right now.'); }
}
async function mfSearch() {
  const q = $('#mf-q').value.trim(), out = $('#mf-results');
  if (q.length < 3) { out.textContent = 'Type at least 3 characters.'; return; }
  out.textContent = 'Searching…';
  try {
    const list = N.searchFunds(await loadNavs(), q);
    out.innerHTML = list.length ? `<ul class="list">${list.map((f) => `<li><div class="grow">${esc(f[1])}</div><button class="btn small" data-action="add-from-mf" data-code="${esc(f[0])}" data-name="${esc(f[1])}">Add</button></li>`).join('')}</ul>` : 'No matches.';
  } catch { out.textContent = 'The fund list is not available right now. You can still add the fund by hand.'; }
}

// ---------- reminders ----------
async function notifyIfDue() {
  if (!state.settings.notifications || !('Notification' in window) || Notification.permission !== 'granted') return;
  const key = 'wealth-os:notified';
  if (localStorage.getItem(key) === todayIso()) return;
  const due = upcoming(state, +state.settings.remindDaysAhead || 3);
  if (!due.length) return;
  // Android only allows alerts through the service worker. Amounts stay out of it: it can show on a locked screen.
  try {
    const reg = await navigator.serviceWorker?.ready;
    if (!reg) return;
    await reg.showNotification('Wealth OS', { body: due.map((u) => `${u.title}: ${inDaysWords(u.inDays)}`).join('\n'), tag: 'due', icon: 'icons/icon-192.png' });
    localStorage.setItem(key, todayIso());
  } catch (e) { console.warn('Alert not shown', e); }
}
/** Ask Chrome to wake the installed app about once a day for due reminders; it may say no. */
async function wakeForReminders() {
  if (!state.settings.notifications) return;
  try { await R.publish(state, true); const reg = await navigator.serviceWorker?.ready; await reg?.periodicSync?.register('remind', { minInterval: 12 * 3600e3 }); } catch { /* not installed, or not allowed */ }
}

async function markSipPaid(id) {
  const s = state.sips.find((x) => x.id === id);
  if (!s) return;
  const t = today();
  const thisMonth = F.clampedDate(t.getFullYear(), t.getMonth(), +s.day);
  const occ = thisMonth <= t || s.lastPaid !== F.isoDate(thisMonth).slice(0, 7) ? thisMonth : F.nextMonthlyOccurrence(+s.day, t);
  const h = state.holdings.find((x) => x.id === s.holdingId);
  const vals = await openForm(`Log SIP: ${s.name}`, [
    { key: 'date', label: 'Debit date', type: 'date' },
    { key: 'amount', label: 'Amount', type: 'number' },
    { key: 'units', label: 'Units allotted (optional)', type: 'number', hint: h && +h.price ? `Estimated from NAV ${h.price}` : 'Find it in the AMC/RTA SMS or email' },
  ], { date: F.isoDate(occ), amount: s.amount, units: h && +h.price ? +(s.amount / h.price).toFixed(3) : '' }, { okLabel: 'Mark paid' });
  if (!vals) return;
  s.lastPaid = vals.date.slice(0, 7);
  if (h) {
    h.txns.push({ date: vals.date, amount: +vals.amount, units: +vals.units || 0 });
    h.invested = (+h.invested || 0) + +vals.amount;
    if (+vals.units) h.units = (+h.units || 0) + +vals.units;
    else if (!(+h.units > 0)) h.value = (+h.value || 0) + +vals.amount;
  }
  persist(); render(); toast('SIP logged.');
}

// ---------- Import data ----------
let pending = null; // {fileName, source, kind, rows?, headerIdx?, mapping?, parsed, plan}

const SOURCE_HINTS = [[/groww/i, 'Groww'], [/zerodha|kite|console/i, 'Zerodha'], [/upstox/i, 'Upstox'], [/angel/i, 'Angel One'], [/kuvera/i, 'Kuvera'], [/coin/i, 'Zerodha Coin'], [/dhan/i, 'Dhan']];
const guessSource = (fileName) => (SOURCE_HINTS.find(([re]) => re.test(fileName)) || [null, 'report'])[1];

function recomputePending() {
  const p = pending;
  if (p.kind === 'orders') {
    p.parsed = I.ordersFromTable(p.rows, p.headerIdx, p.mapping);
    p.fresh = Gn.newOrders(state, p.parsed.items);
    p.plan = p.fresh.map((item) => ({ item, action: 'new', selected: true }));
    return;
  }
  if (p.rows) {
    p.parsed = p.kind === 'trades'
      ? I.tradesFromTable(p.rows, p.headerIdx, p.mapping)
      : I.holdingsFromTable(p.rows, p.headerIdx, p.mapping, p.source);
  }
  p.plan = I.planImport(state, p.parsed, p.kind);
  p.plan.forEach((r) => { r.selected = r.action !== 'skip'; });
}

const isBackup = (j) => !!j && (j.wealthOsBackup === 1 || !!(j.profile && Array.isArray(j.holdings)));
/** Open a backup: move it here for good, or only look at it. True when it was opened. */
async function restoreBackup(json) {
  const big = matchMedia('(pointer: fine)').matches, how = { key: 'how', label: 'What do you want to do?', type: 'select', options: { look: 'Just look. Nothing is saved on this device', keep: 'Move my data to this device' } };
  let text = JSON.stringify(json), mode = '';
  for (let again = false; ; again = true) {
    const v = await openForm('Open your backup', [...(json.wealthOsBackup ? [{ key: 'pw', label: 'Backup password', type: 'password', required: true }] : []), how], { how: mode || (big ? 'look' : 'keep') }, { okLabel: 'Open', extraHtml: again ? '<div class="callout warn small" role="alert">That password is not right.</div>' : '' });
    if (!v) return false;
    mode = v.how;
    if (!json.wealthOsBackup) break;
    toast('Opening…');
    text = await Vault.openBackup(v.pw, json);
    if (text != null) break;
  }
  const next = Store.importJson(text), has = state.holdings.length + state.txns.length;
  if (mode === 'look') { Vault.lookOnly(); state = next; repairSaved(); location.hash = '#dashboard'; return true; }
  if (Vault.isLooking()) { alert('You are only looking right now. Close this copy first, then open the backup again to move it here.'); return false; }
  if (has && !confirm(`Replace what is on this device (${plural(state.holdings.length, 'holding')}, ${plural(state.txns.length, 'transaction')}) with the backup (${plural(next.holdings.length, 'holding')}, ${plural(next.txns.length, 'transaction')})?`)) return false;
  state = next; repairSaved();
  return true;
}
// ---------- backup to Drive ----------
/** What goes into a backup, dated today. */
const backupJson = () => { const c = JSON.parse(persisted()); c.settings.lastBackup = todayIso(); c.settings.backupSize = T.recordCount(state); return JSON.stringify(c); };
const markBackup = () => { state.settings.lastBackup = todayIso(); state.settings.backupSize = T.recordCount(state); Store.save(JSON.parse(persisted())); };
/** Choose the backup password once. */
async function setupBackup() {
  const fields = [{ key: 'pw', label: 'Backup password (8 characters or more)', type: 'password' }, { key: 'again', label: 'Type it again', type: 'password' }];
  for (let why = ''; ;) {
    const v = await openForm('Lock your backups', fields, {}, { okLabel: 'Next', extraHtml: `${why ? `<div class="callout warn small" role="alert">${why}</div>` : ''}<p class="small muted">You choose this once. The file is locked before it leaves the phone, so Google can't read it. You need this password to open it on a new phone or laptop, and <b>nobody can recover it</b>. Write it down somewhere that isn't this phone.</p>` });
    if (!v) return false;
    why = v.pw !== v.again ? 'The two passwords are different.' : v.pw.length < 8 ? 'Use at least 8 characters.' : Vault.weakPin(v.pw);
    if (why) continue;
    toast('Preparing…'); await Bk.turnOn(v.pw); render();
    return true;
  }
}
async function sendBackup() {
  if (!Bk.isOn()) { if (await setupBackup()) toast('Ready. Now tap Send to Drive.'); return; }
  const file = new File([await Bk.make(backupJson())], `wealth-os-backup-${todayIso()}.txt`, { type: 'text/plain' }); // Android's share sheet does not take .json
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); markBackup(); render(); return toast('Sent. Check once that it is in Drive.'); } catch (e) { if (e.name === 'AbortError') return toast('Not sent.'); }
  }
  Store.download(file, file.name); markBackup(); render(); toast('Saved to Downloads. Move it to Drive from there.');
}
async function connectBackup() {
  if (!Bk.isOn() && !(await setupBackup())) return;
  try { await Bk.connect(backupJson(), 'wealth-os-backup.txt'); markBackup(); render(); toast('Working. This file now updates by itself.'); }
  catch (e) { if (e.name !== 'AbortError') { console.warn(e); alert('Your phone could not keep that file updated. Use Send to Drive instead, which works the same way with one tap.'); } }
}
let autoTimer = 0, autoAsk = false;
function backupSoon() { if (!Bk.isAuto() || Vault.isLooking()) return; clearTimeout(autoTimer); autoTimer = setTimeout(() => runAuto(), 3000); }
async function runAuto(asked = false) {
  if (T.recordCount(state) < (state.settings.backupSize || 1) / 2) return; // never write a nearly empty app over a good backup
  try { const r = await Bk.auto(backupJson(), asked); autoAsk = r === 'ask' && !asked; if (r === 'saved') markBackup(); } catch (e) { console.warn('Automatic backup failed', e); }
}
const backupStatus = () => (Bk.isAuto() ? `Updating <b>${esc(Bk.fileName())}</b> by itself. Last saved ${agoWords(state.settings.lastBackup)}.` : state.settings.lastBackup ? `Last backup ${agoWords(state.settings.lastBackup)}.` : '<b>No backup yet.</b> If this phone is lost, the data is lost too.');
function backupCard() {
  if (Vault.isLooking()) return '';
  return `<section class="card" id="backup"><h2>If your phone is lost</h2><p class="small">${backupStatus()}</p>
    <div class="toolbar"><button class="btn primary" data-action="share-backup">${Bk.isOn() ? 'Send to Drive' : 'Set up Drive backup'}</button>${Bk.canAuto() && !Bk.isAuto() ? '<button class="btn" data-action="backup-auto">Keep one file updated</button>' : ''}${Bk.isOn() ? '<button class="btn ghost" data-action="backup-pw">Change password</button>' : ''}</div>
    <p class="small muted">The file is locked with your password before it leaves the phone. <b>Send to Drive</b> opens Share: choose Drive.${Bk.canAuto() && !Bk.isAuto() ? ' <b>Keep one file updated</b> lets you choose a file once and then saves after every change. It does not work on every phone; the app checks and tells you.' : ''}</p>
    <h3>On a new phone or a laptop</h3><p class="small">Open this same page there, tap <b>Open a backup</b>, choose the file from Drive and type the backup password. On a laptop choose <b>Just look</b>, and nothing stays behind on it.</p>
    <label class="btn">Open a backup<input type="file" data-import hidden></label></section>`;
}
// ---------- corrections to what is already saved ----------
function repairSaved() {
  const s = state.settings, said = [];
  if (s.repairV !== Rp.REPAIR_VERSION) {
    const moved = Object.entries(Rp.resort(state)).sort((a, b) => b[1] - a[1]), n = moved.reduce((a, [, x]) => a + x, 0);
    if (n) said.push(`${plural(n, 'payment')} sorted again: ${moved.slice(0, 4).map(([c, x]) => `${x} to ${c}`).join(', ')}${moved.length > 4 ? ' and more' : ''}`);
    s.repairV = Rp.REPAIR_VERSION;
  }
  const inv = state.txns.filter((t) => t.cat === 'Investments').length, r = state.orders.length ? followOrders() : null, more = state.txns.filter((t) => t.cat === 'Investments').length - inv;
  if (r?.made.length) said.push(`${plural(r.made.length, 'investment')} created from your orders: ${r.made.slice(0, 3).join(', ')}`);
  if (r?.updated.length) said.push(`${plural(r.updated.length, 'holding')} brought up to date with your orders`);
  if (more > 0) said.push(`${plural(more, 'bank payment')} matched to your orders and counted as invested`);
  if (said.length) s.repaired = [...(s.repaired || []), ...said].slice(-6);
}
const BANK_NAMES = ['Canara Bank', 'SBI', 'HDFC Bank', 'ICICI Bank', 'Axis Bank', 'Indian Bank', 'Kotak Bank'];
function repairCard() {
  const said = state.settings.repaired || [], ask = Rp.doubts(state);
  if (!said.length && !ask.length) return '';
  const eg = (q) => q.rows.map((t) => `${esc(M.payee(t.desc))} ${money(Math.abs(t.amount))} on ${fmtDate(t.date)}`).join('<br>');
  const name = (id) => esc(state.holdings.find((h) => h.id === id)?.name || '');
  const opts = (skip) => `<option value="">Another bank…</option>${BANK_NAMES.filter((b) => !skip.includes(b)).map((b) => `<option>${b}</option>`).join('')}`;
  return `<section class="card" id="repair">${ask.map((q) => (q.type === 'bank' ? `<h2>Which bank is ${name(q.id)}?</h2><p class="small muted">From this account:<br>${eg(q)}</p><div class="toolbar"><button class="btn primary" data-action="fix-bank" data-id="${q.id}" data-bank="Canara Bank">Canara Bank</button><button class="btn" data-action="fix-bank" data-id="${q.id}" data-bank="SBI">It is SBI</button><select data-fixbank="${q.id}" aria-label="Another bank">${opts(['Canara Bank', 'SBI'])}</select></div>`
    : `<h2>Two banks in one account?</h2><p class="small muted">${plural(q.count, 'payment')} in ${name(q.id)} look like they came from another bank, for example:<br>${eg(q)}</p><div class="toolbar"><button class="btn primary" data-action="fix-split" data-id="${q.id}" data-bank="Canara Bank">Move them to Canara Bank</button><button class="btn" data-action="fix-bank" data-id="${q.id}" data-bank="SBI">No, all SBI</button></div>`)).join('')}
    ${said.length ? `<h2>Corrected in your saved data</h2><ul class="list">${said.map((x) => `<li><span>✓</span><div class="grow">${esc(veil(x))}</div></li>`).join('')}</ul><button class="btn" data-action="repair-ok">OK</button>` : ''}</section>`;
}
async function saveBackup() {
  const fields = [{ key: 'pw', label: 'Password for the file (8 characters or more)', type: 'password' }, { key: 'again', label: 'Type it again', type: 'password' }];
  for (let why = ''; ;) {
    const v = await openForm('Save a backup', fields, {}, { okLabel: 'Save', extraHtml: `${why ? `<div class="callout warn small" role="alert">${why}</div>` : ''}<p class="small muted">You need this password to restore it, and nobody can recover it for you. Leave both empty for a file without a password, which anyone who has it can read.</p>` });
    if (!v) return;
    if (v.pw !== v.again) { why = 'The two passwords are different.'; continue; }
    if (v.pw && v.pw.length < 8) { why = 'Use at least 8 characters.'; continue; }
    if (v.pw && Vault.weakPin(v.pw)) { why = Vault.weakPin(v.pw); continue; }
    toast('Preparing…');
    const text = persisted(), blob = v.pw ? new Blob([await Vault.sealBackup(v.pw, text)], { type: 'application/json' }) : Store.exportJson(JSON.parse(text));
    Store.download(blob, `wealth-os-backup-${todayIso()}.json`);
    state.settings.lastBackup = todayIso();
    persist(); render(); toast('Saved to Downloads. Keep a copy somewhere other than this phone.');
    return;
  }
}

async function readFile(file) {
  const name = file.name.toLowerCase();
  if (name.endsWith('.pdf') || file.type === 'application/pdf') return handlePdf(file);
  if (/^(image|video|audio)\//.test(file.type) || !/\.(json|csv|tsv|txt|xlsx?)$/.test(name)) throw new Error('only PDF, Excel and CSV files can be read, not photos or screenshots');
  if (name.endsWith('.json')) {
    const json = JSON.parse(await file.text());
    if (isBackup(json)) { if (await restoreBackup(json)) batch.saved.push('Backup restored'); else throw new Error('the backup was not restored'); return; }
    const parsed = I.parseCasparser(json);
    return openHoldings({ fileName: file.name, kind: 'holdings', parsed, source: parsed.source });
  }
  if (name.endsWith('.txt')) { // a backup sent to Drive
    let json = null; try { json = JSON.parse(await file.text()); } catch { /* ordinary text */ }
    if (json && isBackup(json)) { if (await restoreBackup(json)) batch.saved.push('Backup restored'); else throw new Error('the backup was not restored'); return; }
  }
  const rows = name.endsWith('.xlsx') ? await I.readXlsx(await file.arrayBuffer()) : name.endsWith('.xls') ? await readXlsLike(file) : I.parseCsv(await file.text());
  if (!rows.length) throw new Error('the file looks empty');
  const st = St.parseStatementRows(rows, file.name);
  if (st && (st.txns?.length || st.kind === 'nps')) return openStatement(file.name, st);
  openHoldings({ fileName: file.name, source: guessSource(file.name), rows, ...I.detectTableKind(rows) });
}

// ---------- CAS PDF, read on the device (no laptop, no upload) ----------
let pdfjsLib = null;
async function loadPdfJs() {
  if (!pdfjsLib) {
    pdfjsLib = await import('../vendor/pdfjs/pdf.min.mjs');
    pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
  }
  return pdfjsLib;
}

// Remembered statement passwords: opt-in, this phone only, never part of a backup or export.
const savedPasswords = Vault.readPasswords;
const rememberPassword = (pw) => Vault.writePasswords([pw, ...savedPasswords().filter((x) => x !== pw)].slice(0, 8));

const PW_FIELDS = [
  { key: 'pw', label: 'Password (if you know it)', type: 'text', wide: true, hint: 'Type it exactly as the bank gave it. Not sure? Leave this empty and fill in what you know below; the usual formats are tried for you.' },
  { key: 'dob', label: 'Date of birth', placeholder: 'DDMMYYYY' },
  { key: 'mobile', label: 'Registered mobile', placeholder: 'last 5 or all digits' },
  { key: 'account', label: 'Account no. or Customer ID', placeholder: 'digits' },
  { key: 'name', label: 'Your name', placeholder: 'as on the account' },
  { key: 'cardLast4', label: 'Card last 4 digits', placeholder: 'only for card bills' },
  { key: 'remember', label: 'Remember the password that works, on this phone only', type: 'checkbox', default: true },
];
const pwRulesHtml = `<details class="small"><summary>What is the password for my statement?</summary><ul>${PASSWORD_RULES.map(([k, v]) => `<li><b>${k}.</b> ${v}</li>`).join('')}</ul>
  <p class="muted">These rules come from third-party guides and differ by how the file was delivered. The message in the app or e-mail that came with the file is the authority. The details you type here are used once to try the formats and are not saved.</p></details>`;

/** Ask for the password / the facts to derive it. Returns {pw, facts, remember} or null if cancelled. */
async function askPassword(fileName, note, values = {}) {
  const v = await openForm(note || 'This statement is password-protected', PW_FIELDS, values, { okLabel: 'Open', extraHtml: `<div class="small muted" style="margin-top:8px">${esc(fileName)}</div>${pwRulesHtml}` });
  if (!v) return null;
  const { pw, remember, ...facts } = v;
  return { pw, facts, remember, values: v };
}

async function openAnyPdf(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const [pdfjs, { openPdf, casFromPages }] = await Promise.all([loadPdfJs(), import('./caspdf.js')]);
  const tryOpen = async (password) => {
    try { return { ...await openPdf(pdfjs, bytes.slice(), password), password }; } // PDF.js takes ownership of the buffer it gets
    catch (e) { if (e.code === 'PASSWORD_NEEDED' || e.code === 'PASSWORD_WRONG') return null; throw e; }
  };
  let opened = await tryOpen(undefined);
  const tried = new Set();
  for (const pw of savedPasswords()) { if (opened) break; tried.add(pw); opened = await tryOpen(pw); }
  // details typed for an earlier file in this batch are tried before asking again
  if (batch.facts) for (const pw of candidatePasswords(batch.facts)) { if (opened || tried.has(pw)) continue; tried.add(pw); opened = await tryOpen(pw); if (opened && batch.remember) rememberPassword(pw); }
  let values = {}, note = '';
  while (!opened) {
    const ans = await askPassword(file.name, note, values);
    if (!ans) { batch.left.push({ name: file.name, why: 'it needs its password' }); return; }
    values = { ...ans.values, pw: '' };
    batch.facts = ans.facts; batch.remember = ans.remember;
    const list = [ans.pw, ...candidatePasswords(ans.facts)].filter((x, i, a) => x && a.indexOf(x) === i && !tried.has(x));
    toast(list.length > 1 ? `Trying ${list.length} password formats…` : 'Opening…');
    for (const pw of list) {
      tried.add(pw);
      opened = await tryOpen(pw);
      if (opened) { if (ans.remember) rememberPassword(pw); break; }
    }
    if (!opened) note = ans.pw && list.length === 1 ? 'That password did not work' : 'None of the usual formats worked. Check the details or type the password';
  }
  // no text, or next to none: the pages are pictures
  const chars = opened.pages.reduce((a, p) => a + p.lines.reduce((b, l) => b + l.chars.length, 0), 0);
  if (chars < 40 * opened.pages.length) {
    toast('This PDF is a picture. Reading it takes a minute…');
    const { readPictures } = await import('./ocr.js');
    try { opened.pages = await readPictures(pdfjs, bytes, opened.password, (p, n, a, b) => toast(a ? `Reading the table: row ${a} of ${b}…` : `Reading the picture: page ${p} of ${n}…`)); opened.ocr = true; }
    catch (e) { console.error(e); throw new Error('this PDF is a picture, and reading pictures did not work. Check your connection the first time you do this, then try again'); }
  }
  return { opened, casFromPages };
}
async function handlePdf(file) {
  const got = await openAnyPdf(file);
  if (!got) return;
  const { opened, casFromPages } = got;
  const parsed = St.parseStatementPages(opened.pages);
  if (opened.ocr) { parsed.ocr = true; (parsed.warnings ||= []).push('This PDF is a picture, so its figures were read by text recognition. Compare them with the statement before saving.');
    if (parsed.unread?.length) parsed.warnings.push(`Could not read the row for ${parsed.unread.join(', ')}, so the fund value may be too low. Type the right value with Edit after saving, or download a sharper copy.`);
    if (parsed.unreadRows > 0) parsed.warnings.push(`${plural(parsed.unreadRows, 'transaction row')} could not be read, so premiums may be incomplete.`); }
  if (parsed.kind === 'mf') {
    const folio = parseFolio(opened.pages);
    if (!folio.items.length) throw new Error('no fund with units left was found in this folio statement');
    return openHoldings({ fileName: file.name, kind: 'holdings', parsed: folio, source: folio.source, ask: !!folio.warnings.length || !!opened.ocr });
  }
  if (parsed.kind !== 'cas') return openStatement(file.name, parsed);
  const json = casFromPages(opened.pages, opened.sample);
  const cas = I.parseCasparser(json);
  openHoldings({ fileName: file.name, kind: 'holdings', parsed: cas, source: cas.source });
}

/** Statements reduced to their headings and positions, for sending to whoever fixes the reader. Nothing is saved. */
let layoutText = '';
async function showLayout(files) {
  if (batch) return toast('Finish the files you are adding first.');
  batch = { files: [], review: [], saved: [], left: [] };
  const parts = [];
  try {
    for (const f of files) {
      toast('Hiding your details…');
      try {
        if (!/\.pdf$/i.test(f.name) && f.type !== 'application/pdf') throw new Error('only PDF files');
        const got = await openAnyPdf(f);
        if (!got) continue;
        const words = got.opened.pages.some((p) => (Array.isArray(p) ? p : p.lines).length);
        parts.push(`=== file ${parts.length + 1}: read as ${St.parseStatementPages(got.opened.pages).kind} ===\n${words ? `${got.opened.ocr ? '(read from a picture)\n' : ''}${disguise(got.opened.pages)}` : 'nothing readable in this PDF'}`);
      } catch (e) { parts.push(`=== file ${parts.length + 1}: could not be opened (${String(e.message).replace(/\d/g, '9').slice(0, 80)}) ===`); }
    }
  } finally { batch = null; }
  layoutText = parts.join('\n\n');
  render();
  $('#layout-card')?.scrollIntoView({ block: 'start' });
}
const layoutCard = () => `<div class="card" id="layout-card"><h2>A statement isn't read properly?</h2>
  <p class="muted small">Make a disguised copy to send for fixing. Every number becomes 9 and every name becomes Xxxx, here on your phone. Only the headings and their positions stay.</p>
  <label class="btn big block">${layoutText ? 'Pick other PDFs' : 'Pick the PDFs'}<input type="file" accept=".pdf,application/pdf" data-layoutfile multiple hidden></label>
  ${layoutText ? `<p class="small">Look through it first, then copy.</p><pre class="sample" id="layout-text">${esc(layoutText)}</pre><button class="btn primary big block" data-action="layout-copy">Copy</button>` : ''}</div>`;

function previewHtml() {
  if (!pending) return '';
  const p = pending;
  const header = p.rows ? p.rows[p.headerIdx] || [] : [];
  const spec = p.kind === 'holdings' ? I.HOLDING_COLUMNS : I.TRADE_COLUMNS;
  const LABELS = { name: 'Name', isin: 'ISIN', qty: 'Quantity / units', avgPrice: 'Average buy price', invested: 'Invested / buy value', price: 'Current price / NAV', value: 'Current value', category: 'Category', folio: 'Folio', symbol: 'Symbol', date: 'Date', side: 'Buy / sell', charges: 'Charges', orderId: 'Order id' };
  const mapping = p.rows ? `<details ${p.parsed.items.length ? '' : 'open'}><summary class="small"><b>Columns</b> (auto-detected; adjust if something looks wrong)</summary>
    <div class="form-grid" style="margin-top:8px">
      <label class="field"><span>File contains</span><select data-importkind><option value="holdings" ${p.kind === 'holdings' ? 'selected' : ''}>Holdings</option><option value="orders" ${p.kind === 'orders' ? 'selected' : ''}>Order history (for capital gains)</option><option value="trades" ${p.kind === 'trades' ? 'selected' : ''}>Trades (for the Trading journal)</option></select></label>
      <label class="field"><span>Header row (1 = first non-empty row)</span><input type="number" min="1" data-headerrow value="${p.headerIdx + 1}"></label>
      <label class="field"><span>Source / broker</span><input data-importsource value="${esc(p.source)}"></label>
      ${Object.keys(spec).map((f) => `<label class="field"><span>${esc(LABELS[f] || f)}</span><select data-map="${f}"><option value="-1">— none —</option>${header.map((h, i) => `<option value="${i}" ${p.mapping[f] === i ? 'selected' : ''}>${esc(String(h).slice(0, 40) || `Column ${i + 1}`)}</option>`).join('')}</select></label>`).join('')}
    </div></details>` : '';
  const rows = p.plan.map((r, i) => {
    const it = r.item;
    const badge = r.action === 'new' ? '<span class="badge">New</span>' : r.action === 'update' ? `<span class="badge" data-tip="Updates: ${esc(r.match.name)}">Update</span>` : '<span class="badge">Already imported</span>';
    if (p.kind === 'trades') {
      return `<tr><td><input type="checkbox" data-pick="${i}" ${r.selected ? 'checked' : ''} ${r.action === 'skip' ? 'disabled' : ''}></td><td>${badge}</td><td><b>${esc(it.symbol)}</b> <span class="muted small">${esc(it.side)}</span></td><td>${fmtDate(it.date)}</td><td class="r">${esc(it.qty)}</td><td class="r">${money(it.entry, 2)}</td><td class="r">${it.exit === '' ? '<span class="badge">Open</span>' : money(it.exit, 2)}</td><td class="r ${signCls(F.tradePnl(it))}">${F.tradePnl(it) === null ? '—' : money(F.tradePnl(it))}</td></tr>`;
    }
    const val = it.value || it.units * it.price;
    return `<li class="pick-row"><label class="pick-check"><input type="checkbox" data-pick="${i}" ${r.selected ? 'checked' : ''}></label>
      <div class="grow" style="min-width:0"><div>${badge} <b>${esc(it.name)}</b></div>
        <div class="muted small">${esc(HOLDING_TYPES[it.type]?.label || it.type)}${it.account ? ` · ${esc(it.account)}` : ''}${it.folio ? ` · folio ${esc(it.folio)}` : ''}${it.txns?.length ? ` · ${it.txns.length} transactions` : ''}${it.note ? ` · ${esc(it.note)}` : ''}</div>
        <div class="small" style="margin-top:4px">${(+it.units || 0).toLocaleString('en-IN', { maximumFractionDigits: 3 })} units${+it.price ? ` × ${money(it.price, 2)}` : ''} = <b>${money(val)}</b> · invested ${it.invested == null ? '<span class="muted">unknown</span>' : money(it.invested)}</div>
        <select data-pickcls="${i}" aria-label="Asset class" style="width:auto;margin-top:6px">${Object.entries(ASSET_CLASSES).map(([k, l]) => `<option value="${k}" ${k === it.assetClass ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></div></li>`;
  }).join('');
  if (p.kind === 'orders') {
    const gs = Gn.orderGroups(state, p.fresh), had = p.parsed.items.length - p.fresh.length;
    return `<div class="card" id="import-preview"><h2>Preview: ${esc(p.fileName)}</h2><div class="muted small">${plural(p.fresh.length, 'new order')}${had ? `, ${had} already here` : ''}</div>
      ${p.parsed.warnings.length ? `<div class="banner small">${p.parsed.warnings.map(esc).join('<br>')}</div>` : ''}
      <ul class="list">${gs.map((g) => { const b = g.rows.filter((r) => r.side === 'buy'), s = g.rows.filter((r) => r.side === 'sell'); return `<li><div class="grow"><b>${esc(g.name)}</b><div class="muted small">${plural(b.length, 'purchase')}${s.length ? `, ${plural(s.length, 'sale')}` : ''} · from ${fmtDate(g.rows.map((r) => r.date).sort()[0])}${g.holding ? '' : (() => { const f = Gn.fifo(g.rows, { share: g.type === 'stock' }), u = f.lots.reduce((a, l) => a + l.units, 0); return f.over > 0.0005 ? ' · older purchases missing' : u > 0.0005 ? ` · ${unitsText(u)} units will be added to your investments` : ' · fully sold'; })()}</div></div></li>`; }).join('')}</ul>
      ${mapping}<div class="toolbar" style="margin-top:12px"><button class="btn primary" data-action="import-apply" ${p.fresh.length ? '' : 'disabled'}>Save</button><button class="btn" data-action="import-cancel">Cancel</button></div>
      <p class="small muted">Investments you haven't added yet are created from these orders. Ones you already have are not added twice.</p></div>`;
  }
  const sel = p.plan.filter((r) => r.selected && r.action !== 'skip').length;
  return `<div class="card" id="import-preview"><div class="page-head" style="margin:0 0 8px"><div><h2 style="margin:0">Preview: ${esc(p.fileName)}</h2><div class="muted small">${esc(p.source)}${p.parsed.period ? ` · ${esc(p.parsed.period)}` : ''} · ${p.parsed.items.length} ${p.kind === 'trades' ? 'trades' : 'holdings'} found</div></div>
    <div class="toolbar"><button class="btn" data-action="import-cancel">Cancel</button><button class="btn primary" data-action="import-apply" ${sel ? '' : 'disabled'}>Import ${sel} selected</button></div></div>
    ${p.parsed.warnings?.length ? `<div class="banner small"><span class="status warning"><span class="ink">Check</span></span> ${p.parsed.warnings.map(esc).join('<br>')}</div>` : ''}
    ${p.parsed.skipped?.length ? `<div class="small muted">Skipped: ${p.parsed.skipped.slice(0, 8).map(esc).join(', ')}${p.parsed.skipped.length > 8 ? ` and ${p.parsed.skipped.length - 8} more` : ''}</div>` : ''}
    ${mapping}
    <div class="table-wrap" style="margin-top:10px">${p.plan.length ? (p.kind === 'trades'
      ? `<table><thead><tr><th></th><th></th><th>Symbol</th><th>Entry date</th><th class="r">Qty</th><th class="r">Entry</th><th class="r">Exit</th><th class="r">P&amp;L</th></tr></thead><tbody>${rows}</tbody></table>`
      : `<ul class="list">${rows}</ul>`)
      : '<div class="empty">Nothing recognised yet. Check the header row and column choices above.</div>'}</div>
    <p class="small muted">"Update" replaces units, price and (if known) cost on the matching holding, so importing a newer statement later refreshes it instead of duplicating. Nothing is saved until you press Import.</p></div>`;
}


pages.import = () => {
  const ages = T.statementAges(state, today());
  const ago = (d) => (d ? `last imported ${fmtDate(d)}` : 'not imported yet');
  const pick = (label) => `<label class="btn primary">${label}<input type="file" accept=".pdf,.json,.csv,.xlsx,.xls,application/pdf,application/json,text/csv" data-importfile multiple hidden></label>`;
  const source = (ic, title, sub, help, label) => `<div class="card source"><div class="row-between"><div>${chip(ic)} <b>${title}</b><div class="muted small">${sub}</div></div>${pick(label)}</div>
    <details class="small"><summary>How to get this file</summary><ol>${help.map((x) => `<li>${x}</li>`).join('')}</ol></details></div>`;
  return `
  <div class="page-head"><div><h1>Import files</h1><div class="muted">Files are read on this device. Nothing is uploaded.</div></div></div>
  ${previewHtml()}
  ${source('🧾', 'Bank, card, EPF, NPS, insurance', 'Statements from YONO, Canara ai1, SBI Card, EPFO, NPS, SBI Life, LIC', ['Download the statement in the app (<a href="#add">steps for each app</a>).', 'Pick it here. The kind of statement is recognised by itself and each month is kept separately.'], 'Pick file')}
  ${source('📈', 'Mutual funds', `Groww mutual-fund holdings (.xlsx) or a CAS PDF · ${ago(ages.mf)}`, IMPORT_HELP['import-cas'].steps, 'Pick file')}
  ${source('📊', 'Stocks & ETFs', `Groww / broker holdings report · ${ago(ages.broker)}`, IMPORT_HELP['import-broker'].steps, 'Pick file')}
  ${source('📉', 'Order history', 'Groww order history or a tradebook, for capital gains', ['Groww app → profile → <b>Reports</b> → <b>Order history</b> (Excel), from your first purchase until today.', 'Pick it here. For the Trading journal instead, open <b>Columns</b> in the preview and change "File contains".'], 'Pick file')}
  <div class="card" data-dropzone style="border-style:dashed;text-align:center"><b>On a computer?</b><div class="small muted">Drop any of these files here, or a Wealth OS backup.</div></div>
  <p class="small muted">PPF, FDs, RDs and loans have no statement to read: add them once in <a href="#setup">Guided setup</a> and type their balance in the <a href="#update">Balances</a>.</p>`;
};

const quickForms = {
  epf: { title: 'Add EPF', fields: [
    { key: 'value', label: 'Total balance (employee + employer + interest)', type: 'number', required: true },
    { key: 'invested', label: 'Total contributions so far (optional)', type: 'number', hint: 'Leave blank if unsure' },
    { key: 'startDate', label: 'Joined EPF on', type: 'date' }],
    make: (v) => ({ name: 'EPF', type: 'epf', assetClass: 'debt', account: 'EPFO' }) },
  nps: { title: 'Add NPS', fields: [
    { key: 'name', label: 'Account', default: 'NPS Tier I' },
    { key: 'value', label: 'Current value', type: 'number', required: true },
    { key: 'invested', label: 'Total contributions so far', type: 'number' },
    { key: 'equityPct', label: 'Equity share % (scheme E)', type: 'number', default: 50, hint: 'The rest counts as debt' },
    { key: 'startDate', label: 'Started on', type: 'date' }],
    make: (v) => ({ type: 'nps', assetClass: 'equity', account: 'NPS' }) },
  fd: { title: 'Add fixed deposit', fields: [
    { key: 'name', label: 'Name', default: 'SBI FD' },
    { key: 'invested', label: 'Principal', type: 'number', required: true },
    { key: 'value', label: 'Value today (principal + interest so far)', type: 'number', hint: 'Leave blank to use the principal' },
    { key: 'rate', label: 'Interest rate % / yr', type: 'number' },
    { key: 'startDate', label: 'Opened on', type: 'date', default: todayIso() },
    { key: 'maturityDate', label: 'Matures on', type: 'date' }],
    make: () => ({ type: 'fd', assetClass: 'debt', account: 'SBI' }) },
  rd: { title: 'Add recurring deposit', fields: [
    { key: 'name', label: 'Name', default: 'SBI RD' },
    { key: 'amount', label: 'Monthly instalment', type: 'number', required: true },
    { key: 'day', label: 'Debit day of month', type: 'number', default: 10 },
    { key: 'invested', label: 'Instalments paid so far (total)', type: 'number' },
    { key: 'value', label: 'Balance today', type: 'number' },
    { key: 'rate', label: 'Interest rate % / yr', type: 'number' },
    { key: 'startDate', label: 'Opened on', type: 'date' },
    { key: 'maturityDate', label: 'Matures on', type: 'date' }],
    make: () => ({ type: 'rd', assetClass: 'debt', account: 'SBI' }) },
  savings: { title: 'Add savings account', fields: [
    { key: 'name', label: 'Name', default: 'SBI Savings' },
    { key: 'value', label: 'Balance today', type: 'number', required: true },
    { key: 'rate', label: 'Interest rate % / yr', type: 'number', default: 2.5 }],
    make: (v) => ({ type: 'cash', assetClass: 'cash', account: 'SBI' }) },
  ppf: { title: 'Add PPF', fields: [
    { key: 'name', label: 'Name', default: 'PPF' },
    { key: 'value', label: 'Balance today', type: 'number', required: true },
    { key: 'invested', label: 'Total deposited so far (optional)', type: 'number', hint: 'Leave blank if unsure' },
    { key: 'startDate', label: 'Opened on', type: 'date' },
    { key: 'maturityDate', label: 'Matures on', type: 'date', hint: '15 years after the end of the year you opened it' }],
    make: () => ({ type: 'ppf', assetClass: 'debt', account: 'SBI' }) },
  other: { title: 'Add gold, property or other', fields: [
    { key: 'name', label: 'Name', required: true, placeholder: 'e.g. SGB 2023 Series II, gold jewellery, flat' },
    { key: 'kind', label: 'Kind', type: 'select', options: { gold: 'Gold (SGB, ETF, physical)', real_estate: 'Property', bond: 'Bond', crypto: 'Crypto', other: 'Other' } },
    { key: 'value', label: 'Value today', type: 'number', required: true },
    { key: 'invested', label: 'What you paid (optional)', type: 'number' },
    { key: 'startDate', label: 'Bought on', type: 'date' }],
    make: (v) => ({ type: v.kind || 'other', assetClass: HOLDING_TYPES[v.kind || 'other'].cls }) },
  insurance: { title: 'Add insurance policy', fields: [
    { key: 'name', label: 'Policy name', default: 'SBI Life Smart', wide: true },
    { key: 'policyKind', label: 'Kind', type: 'select', options: { ulip: 'ULIP (market-linked fund value)', endowment: 'Endowment / savings / money-back', term: 'Pure term (no maturity value)' } },
    { key: 'policyClass', label: 'ULIP fund mostly in', type: 'select', options: { equity: 'Equity', debt: 'Debt / balanced' }, hint: 'Only for ULIPs' },
    { key: 'value', label: 'Fund value / surrender value today', type: 'number', hint: 'From the SBI Life app or annual statement; 0 for term' },
    { key: 'invested', label: 'Premiums paid so far (total)', type: 'number' },
    { key: 'premium', label: 'Premium amount', type: 'number' },
    { key: 'premiumFreq', label: 'Premium frequency', type: 'select', options: { 12: 'Yearly', 6: 'Half-yearly', 3: 'Quarterly', 1: 'Monthly' } },
    { key: 'premiumDue', label: 'Next premium due on', type: 'date' },
    { key: 'sumAssured', label: 'Sum assured (life cover)', type: 'number' },
    { key: 'startDate', label: 'Policy started on', type: 'date' },
    { key: 'maturityDate', label: 'Matures on', type: 'date' }],
    make: (v) => ({ type: 'insurance', assetClass: v.policyKind === 'ulip' ? v.policyClass || 'equity' : 'debt', account: 'SBI Life' }) },
};

async function quickAdd(kind) {
  if (kind === 'card') {
    return crud('cards', cardFields, 'card', null, { name: `SBI Card ${state.cards.filter((c) => /sbi/i.test(c.bank || '')).length + 1}`, bank: 'SBI Card', dueDays: 20, rewards: 'online:2.5, other:1' });
  }
  const q = quickForms[kind];
  const v = await openForm(q.title, q.fields, {});
  if (!v) return;
  saveQuick(kind, v);
  persist(); render(); toast(`${q.title.replace('Add ', '')} added.`);
}

/** Create the holding(s) for a quick form's values (shared by the pop-up forms and guided setup). */
function saveQuick(kind, v) {
  const q = quickForms[kind];
  const base = q.make(v);
  const h = {
    id: uid(), name: v.name || base.name, ...base, units: 0, price: 0,
    value: +v.value || +v.invested || 0, invested: v.invested === '' || v.invested == null ? +v.value || 0 : +v.invested,
    startDate: v.startDate || '', txns: [], rate: v.rate ?? '', maturityDate: v.maturityDate || '', updatedAt: todayIso(),
  };
  if (kind === 'insurance') Object.assign(h, { policyKind: v.policyKind, premium: +v.premium || 0, premiumFreq: +v.premiumFreq || 12, premiumDue: v.premiumDue || '', sumAssured: +v.sumAssured || 0 });
  if (kind === 'nps' && +v.equityPct < 100 && +v.equityPct >= 0) {
    // split into equity and debt parts so allocation is right
    const e = (+v.equityPct || 0) / 100;
    const debt = { ...h, id: uid(), name: `${h.name} (C+G debt)`, assetClass: 'debt', value: h.value * (1 - e), invested: h.invested * (1 - e) };
    Object.assign(h, { name: `${h.name} (E equity)`, value: h.value * e, invested: h.invested * e });
    if (h.startDate && h.invested) h.txns = [{ date: h.startDate, amount: h.invested, units: 0 }];
    if (debt.startDate && debt.invested) debt.txns = [{ date: debt.startDate, amount: debt.invested, units: 0 }];
    state.holdings.push(h, debt);
  } else {
    if (h.startDate && h.invested && kind !== 'savings') h.txns = [{ date: h.startDate, amount: h.invested, units: 0 }];
    state.holdings.push(h);
  }
  if (kind === 'rd' && +v.amount) state.sips.push({ id: uid(), kind: 'rd', name: `${h.name} instalment`, holdingId: h.id, amount: +v.amount, day: +v.day || 10, stepUpPct: 0, active: true, lastPaid: null });
  return h;
}

function readFields(fields, root, prefix) {
  const out = {};
  for (const f of fields) {
    const el = $(`#${prefix}-${f.key}`, root);
    if (!el) continue;
    if (f.type === 'checkbox') out[f.key] = el.checked;
    else if (f.type === 'number') out[f.key] = el.value === '' ? '' : +el.value;
    else out[f.key] = el.value.trim();
  }
  return out;
}

const profileFields = () => [
  { key: 'name', label: 'Your first name' },
  { key: 'monthlyIncome', label: 'Monthly take-home pay', type: 'number', hint: 'After tax and PF' },
  { key: 'monthlyExpenses', label: 'Monthly spending (rough)', type: 'number', hint: 'Rent, food, bills, EMIs; a rough figure is fine' },
  { key: 'termCover', label: 'Term insurance cover', type: 'number', hint: '0 if none' },
  { key: 'healthCover', label: 'Health insurance cover', type: 'number', hint: 'Including any from your employer' },
];
const SAVE_SETUP = {
  card: (v) => state.cards.push({ id: uid(), bank: 'SBI Card', dueDays: 20, rewards: 'online:2.5, other:1', feeWaiverSpend: 0, spendYTD: 0, revolving: false, updatedAt: todayIso(), ...v }),
  loan: (v) => state.liabilities.push({ id: uid(), updatedAt: todayIso(), ...v }),
};

// ---------- events ----------
const actions = {
  'toggle-nav': () => $('#nav').classList.toggle('open'),
  'load-demo': () => { if (state.holdings.length && !confirm('Replace your current data with demo data?')) return; state = Store.demoState(); persist(); render(); toast('Demo data loaded. Erase it from Settings when you are ready.'); },
  reset: () => { if (!confirm('Erase all Wealth OS data in this browser? Export a backup first if you need it.')) return; state = Store.emptyState(); Bk.turnOff().then(() => Vault.erase()); Vault.erase(); R.publish(state, false).catch(() => {}); render(); toast('Everything is erased.'); },
  'export-json': () => saveBackup(),
  'export-csv': () => {
    const from = state._fy || An.fyStart(todayIso()), y = +from.slice(0, 4), list = state.txns.filter((t) => t.date >= from && t.date <= `${y + 1}-03-31`).sort((a, b) => (a.date < b.date ? -1 : 1));
    if (!list.length) return toast('No transactions in this year.');
    Store.download(new Blob([An.toCsv(list, acctName)], { type: 'text/csv' }), `transactions-${An.fyLabel(from)}.csv`);
    toast('Saved to Downloads. The file is not locked.');
  },
  'print-page': () => { render(); window.print(); },
  tour: () => tourGo(0),
  help: (el) => { state._guide = el.dataset.id; if (location.hash === '#guide') render(); else location.hash = '#guide'; },
  'guide-off': () => { state.settings.guideSeen = true; persist(); render(); },
  'export-ics': () => {
    if (!R.plan(state).length) return toast('Nothing to remind you about yet. Add a SIP, card or reminder first.');
    Store.download(new Blob([R.buildIcs(state, today(), !!state.settings.calNames)], { type: 'text/calendar' }), 'wealth-os-reminders.ics');
    state.settings.calendar = { on: todayIso(), sig: R.signature(state) };
    persist(); render(); toast('Downloaded. Open the file and tap Add all.');
  },
  'enable-notify': async () => {
    if (!('Notification' in window)) return toast('This browser does not support notifications. Use the calendar export.');
    if (state.settings.notifications) { state.settings.notifications = false; await R.publish(state, false).catch(() => {}); persist(); render(); return toast('App alerts are off.'); }
    const perm = await Notification.requestPermission();
    state.settings.notifications = perm === 'granted';
    persist(); render(); notifyIfDue(); wakeForReminders();
    toast(perm === 'granted' ? 'App alerts are on.' : 'Permission denied — use the calendar export instead.');
  },
  'refresh-navs': () => refreshNavs(false),
  'mf-search': mfSearch,
  'add-from-mf': async (el) => {
    let price = '', navDate = '';
    try { const f = (await loadNavs()).find({ schemeCode: el.dataset.code }); price = f[2]; navDate = f[3]; } catch { /* manual */ }
    const h = await crud('holdings', holdingFields, 'holding', null, { name: el.dataset.name, schemeCode: el.dataset.code, type: 'mutual_fund', assetClass: /debt|liquid|gilt|bond|overnight|money market/i.test(el.dataset.name) ? 'debt' : /gold/i.test(el.dataset.name) ? 'gold' : 'equity', price, navDate, units: 0, txns: [] });
    if (h) afterHoldingSave(h);
  },
  'add-holding': async () => { const h = await crud('holdings', holdingFields, 'holding', null, { type: 'mutual_fund', assetClass: 'equity', txns: [] }); if (h) afterHoldingSave(h); },
  'edit-holding': async (el) => {
    const was = +state.holdings.find((x) => x.id === el.dataset.id)?.invested || 0;
    const h = await crud('holdings', holdingFields, 'holding', el.dataset.id);
    if (h && +h.invested > 0 && +h.invested !== was) { h.costUnknown = false; if (h.type === 'epf' && h.ledger?.length) { h.typedGain = { amount: Math.max(0, holdingValue(h) - h.invested), date: todayIso() }; } } // the cost has now been given
    if (h) afterHoldingSave(h);
  },
  'del-holding': (el) => remove('holdings', el.dataset.id, 'holding'),
  'buy-holding': async (el) => {
    const h = state.holdings.find((x) => x.id === el.dataset.id);
    const v = await openForm(`Record purchase: ${h.name}`, [{ key: 'date', label: 'Date', type: 'date' }, { key: 'amount', label: 'Amount', type: 'number', required: true }, { key: 'units', label: 'Units', type: 'number' }], { date: todayIso(), units: '' }, { okLabel: 'Record' });
    if (!v) return;
    h.txns.push({ date: v.date, amount: +v.amount, units: +v.units || 0 });
    h.invested = (+h.invested || 0) + +v.amount;
    if (+v.units) h.units = (+h.units || 0) + +v.units; else if (!(+h.units > 0)) h.value = (+h.value || 0) + +v.amount;
    if (!(+h.units > 0)) h.updatedAt = todayIso();
    persist(); render();
  },
  'add-liab': () => crud('liabilities', loanFields, 'loan', null, { updatedAt: todayIso() }),
  'edit-liab': (el) => crud('liabilities', loanFields, 'loan', el.dataset.id),
  'del-liab': (el) => remove('liabilities', el.dataset.id, 'loan'),
  'add-sip': () => crud('sips', sipFields, 'SIP', null, { active: true, lastPaid: null, since: todayIso() }),
  'edit-sip': (el) => crud('sips', sipFields, 'SIP', el.dataset.id),
  'del-sip': (el) => remove('sips', el.dataset.id, 'SIP'),
  'sip-paid': (el) => markSipPaid(el.dataset.id),
  'add-goal': () => crud('goals', goalFields, 'goal'),
  'edit-goal': (el) => crud('goals', goalFields, 'goal', el.dataset.id),
  'del-goal': (el) => remove('goals', el.dataset.id, 'goal'),
  'add-card': () => crud('cards', cardFields, 'card'),
  'edit-card': (el) => crud('cards', cardFields, 'card', el.dataset.id),
  'del-card': (el) => remove('cards', el.dataset.id, 'card'),
  'card-paid': (el) => { const c = state.cards.find((x) => x.id === el.dataset.id); if (!c) return; c.outstanding = 0; c.revolving = false; if (c.lastBill) c.lastBill.settled = todayIso(); persist(); render(); toast(`${c.name} marked paid in full.`); },
  'add-trade': () => crud('trades', tradeFields, 'trade'),
  'edit-trade': (el) => crud('trades', tradeFields, 'trade', el.dataset.id),
  'del-trade': (el) => remove('trades', el.dataset.id, 'trade'),
  'add-journal': () => crud('journal', journalFields, 'entry'),
  'edit-journal': (el) => crud('journal', journalFields, 'entry', el.dataset.id),
  'del-journal': (el) => remove('journal', el.dataset.id, 'entry'),
  'open-lesson': (el) => { state._lessonId = el.dataset.id; render(); scrollTo(0, 0); },
  quiz: (el) => { state.learning.quiz[el.dataset.id] = +el.dataset.i; persist(); render(); },
  'lesson-done': (el) => {
    const L = state.learning;
    if (!L.completed.includes(el.dataset.id)) L.completed.push(el.dataset.id);
    const d = todayIso();
    if (L.lastDate !== d) { L.streak = L.lastDate && F.daysBetween(L.lastDate, d) === 1 ? (L.streak || 0) + 1 : 1; L.lastDate = d; }
    state._lessonId = null;
    persist(); render(); toast('Nice — lesson done. See you tomorrow.');
  },
  quick: (el) => quickAdd(el.dataset.kind),
  'premium-paid': async (el) => {
    const h = state.holdings.find((x) => x.id === el.dataset.id);
    const v = await openForm(`Premium paid: ${h.name}`, [{ key: 'date', label: 'Paid on', type: 'date' }, { key: 'amount', label: 'Amount', type: 'number' }], { date: todayIso(), amount: h.premium || '' }, { okLabel: 'Record' });
    if (!v) return;
    A.recordPremium(h, v.date, +v.amount);
    persist(); render(); toast('Premium recorded. Update the fund value when the next statement arrives.');
  },
  'emi-paid': (el) => {
    const l = state.liabilities.find((x) => x.id === el.dataset.id); if (!l) return;
    const u = upcoming(state, 40).find((x) => x.kind === 'emi' && x.ref === l);
    l.lastPaid = F.isoDate(u?.date || today()).slice(0, 7);
    if (+l.emi && +l.rate) l.outstanding = Math.max(0, Math.round(l.outstanding * (1 + l.rate / 1200) - l.emi));
    persist(); render(); toast('EMI ticked off.');
  },
  'rem-add': async () => { const r = await crud('reminders', reminderFields, 'reminder', null, { every: '0' }); if (r) toast('Reminder set.'); },
  'rem-edit': (el) => crud('reminders', reminderFields, 'reminder', el.dataset.id),
  'rem-del': (el) => remove('reminders', el.dataset.id, 'reminder'),
  'rem-done': (el) => {
    const r = state.reminders.find((x) => x.id === el.dataset.id); if (!r) return;
    if (+r.every) { const from = r.start || r.date; r.start = from; for (let i = 1; i < 600; i++) { const d = R.addMonths(from, +r.every * i); if (d > r.date && d > todayIso()) { r.date = d; break; } } }
    else state.reminders = state.reminders.filter((x) => x !== r);
    persist(); render(); toast(+r.every ? `Done. Next on ${fmtDate(r.date)}.` : 'Done.');
  },
  'rem-from': (el) => {
    const r = A.recurring(state).find((x) => x.key === el.dataset.id); if (!r) return;
    state.reminders.push({ id: uid(), name: r.name, amount: r.amount, date: F.isoDate(F.nextMonthlyOccurrence(r.day, today())), every: '1' });
    persist(); render(); toast(`You'll be reminded on day ${r.day} each month.`);
  },
  trends: () => { state._view = 'trends'; location.hash = '#monthly'; },
  span: (el) => { state._span = el.dataset.span; render(); },
  'open-month': (el) => { state._view = 'month'; state._month = el.dataset.month; state._acct = ''; state._cat = ''; render(); scrollTo(0, 0); },
  'order-same': (el) => { const h = state.holdings.find((x) => x.id === el.dataset.id); if (h) (h.orderNames ||= []).push(el.dataset.key); followOrders(); persist(); render(); },
  'order-new': (el) => { (state.settings.separate ||= []).push(el.dataset.key); followOrders(); persist(); render(); refreshNavs(true); },
  'share-backup': () => sendBackup(),
  'backup-auto': () => connectBackup(),
  'backup-pw': async () => { if (confirm('Set a new backup password? Files already in Drive still open with the old one.') && await setupBackup()) toast('Done. Send a new backup now.'); },
  'look-close': () => location.reload(),
  'repair-ok': () => { delete state.settings.repaired; persist(); render(); },
  'fix-bank': (el) => { Rp.setBank(state, el.dataset.id, el.dataset.bank); persist(); render(); toast('Saved.'); },
  'fix-split': (el) => { const n = Rp.splitAccount(state, el.dataset.id, el.dataset.bank, uid); persist(); render(); toast(`${plural(n, 'payment')} moved to ${el.dataset.bank}.`); },
  'money-view': (el) => { state._view = el.dataset.view; render(); },
  'acct-pick': (el) => { state._acct = state._acct === el.dataset.key ? '' : el.dataset.key; state._cat = ''; state._allTxns = false; render(); scrollTo(0, 0); },
  'modal-delete': () => $('#modal').close('delete'),
  'set-pin': () => setPin(),
  'remove-pin': () => removePin(),
  'lock-now': async () => { await Vault.flush(); location.reload(); },
  'hide-amounts': () => { state.settings.hideAmounts = !state.settings.hideAmounts; persist(); render(); },
  'intake-undo': () => undoBatch(),
  'intake-done': () => { state._result = null; render(); },
  'import-cancel': () => { pending = null; render(); pump(); },
  'edit-profile': async () => {
    const v = await openForm('About you', profileFields(), state.profile, { okLabel: 'Save' });
    if (!v) return;
    if (+v.monthlyIncome !== +state.profile.monthlyIncome || +v.monthlyExpenses !== +state.profile.monthlyExpenses) state.profile.learnt = false;
    Object.assign(state.profile, v); persist(); render(); toast('Saved. Your checks are now personalised.');
  },
  'setup-start': () => {
    state.setup.have = [...document.querySelectorAll('[data-have]')].filter((x) => x.checked).map((x) => x.dataset.have);
    if (!state.setup.have.length) return toast('Tick at least one.');
    state.setup.skipped = []; persist();
    state._setupStep = 1; state._setupAnother = false; render(); scrollTo(0, 0);
  },
  'setup-goto': (el) => {
    const list = setupList(), cur = state._setupStep;
    const a = cur >= 1 && cur <= list.length ? list[cur - 1] : null;
    if (a && +el.dataset.i > cur && !a.has(state) && !state.setup.skipped.includes(a.id)) state.setup.skipped.push(a.id);
    if (a && a.has(state)) state.setup.skipped = state.setup.skipped.filter((x) => x !== a.id);
    pending = null; state._setupStep = +el.dataset.i; state._setupAnother = false; persist(); render(); scrollTo(0, 0);
  },
  'setup-another': (el) => { state._setupAnother = el.dataset.on === '1'; render(); },
  'setup-save': (el) => {
    const a = T.ACCOUNTS.find((x) => x.id === el.dataset.id);
    const form = $(`[data-setupform="${a.id}"]`);
    if (!form.reportValidity()) return;
    const v = readFields(setupFields(a), form, 's');
    if (SAVE_SETUP[a.how]) SAVE_SETUP[a.how](v); else saveQuick(a.how, v);
    state._setupAnother = false; persist(); render(); toast(`${a.label}: saved.`);
  },
  'setup-finish': () => { state._setupStep = undefined; location.hash = '#dashboard'; },
  'update-save': () => {
    let n = 0;
    for (const inp of document.querySelectorAll('[data-upd]')) {
      const [kind, id] = inp.dataset.upd.split(':');
      if (inp.value === '') continue;
      const val = +inp.value;
      const obj = kind === 'holding' ? state.holdings.find((h) => h.id === id) : kind === 'card' ? state.cards.find((c) => c.id === id) : state.liabilities.find((l) => l.id === id);
      if (!obj) continue;
      if (kind === 'holding') obj.value = val; else obj.outstanding = val;
      obj.updatedAt = todayIso(); n++;
    }
    persist(); render(); scrollTo(0, 0);
    toast(`Saved ${n} balance${n === 1 ? '' : 's'}. Net worth: ${short(summary(state).netWorth)}.`);
  },
  'pw-forget': () => { Vault.writePasswords([]); render(); toast('Remembered passwords removed.'); },
  'audit-ok': (el) => { ((state.audit ||= {}).ok ||= {})[el.dataset.id] = todayIso(); persist(); render(); },
  'see-txns': (el) => { state._month = el.dataset.month; state._q = el.dataset.q; state._cat = el.dataset.cat; location.hash = '#monthly'; setTimeout(() => $('#txns')?.scrollIntoView(), 80); },
  'sip-from': (el) => {
    const r = A.recurring(state).find((x) => x.key === el.dataset.id);
    if (!r) return;
    state.sips.push({ id: uid(), name: r.name, amount: r.amount, day: r.day, stepUpPct: 0, holdingId: '', active: true, ...(/\brd\b|recurring dep/i.test(r.list[0].desc) ? { kind: 'rd' } : {}) });
    persist(); render(); toast(`You'll be reminded around day ${r.day}. It ticks itself off when it shows in a statement.`);
  },
  'txn-edit': (el) => editTxn(el.dataset.id),
  'txn-all': () => { state._allTxns = true; $('#txn-list').innerHTML = txnListHtml(shownMonth()); },
  'cat-filter': (el) => { state._cat = state._cat === el.dataset.cat ? '' : el.dataset.cat; render(); if (state._cat) $('#txns').scrollIntoView({ behavior: 'smooth' }); },
  'set-limits': () => setLimits(),
  'paste-read': () => readPaste(),
  'paste-save': () => savePaste(),
  'paste-cancel': () => { pasted = null; render(); pump(); },
  'to-paste': () => { stmt = null; if (batch?.saved.length) persist(); batch = null; render(); $('#paste-card').scrollIntoView(); $('#paste-text').focus(); },
  'stmt-save': () => saveStatement(),
  'stmt-cancel': () => { stmt = null; render(); pump(); },
  'layout-copy': () => copyFrom('#layout-text'),
  'stmt-copy': () => copyFrom('#stmt-sample'),
  'month-step': (el) => { const ms = L.ledgerMonths(state, todayIso()); state._month = ms[Math.max(0, Math.min(ms.length - 1, ms.indexOf(shownMonth()) + +el.dataset.dir))]; state._cat = ''; state._allTxns = false; render(); },
  'tax-kind': (el) => { const k = { ...state.settings.taxKinds }; if (el.dataset.kind) k[el.dataset.id] = el.dataset.kind; else delete k[el.dataset.id]; state.settings.taxKinds = k; persist(); render(); },
  'other-gains': async () => {
    const fy = An.fyStart(todayIso()), v = await openForm('Profit booked elsewhere', [{ key: 'gain', label: `Long-term profit on shares and equity funds in ${An.fyLabel(fy)}`, type: 'number', hint: 'Only sales the app does not already show. Use a minus sign for a loss.' }], { gain: state.settings.otherGains?.[fy] || '' });
    if (!v) return;
    state.settings.otherGains = { ...state.settings.otherGains, [fy]: +v.gain || 0 }; persist(); render();
  },
  'clear-orders': () => { if (!confirm(`Remove all ${plural(state.orders.length, 'order')} from the app? Your holdings stay as they are.`)) return; state.orders = []; persist(); render(); },
  'import-apply': () => {
    if (pending.kind === 'orders') { const p = pending; pending = null; saveOrders(p); pump(); return; }
    const r = I.applyImport(state, pending.plan, pending.kind, uid);
    const what = pending.kind === 'trades' ? 'trades' : 'holdings';
    const src = pending.source || 'Import';
    pending = null;
    batch.saved.push(`${src}: ${r.added} new, ${r.updated} updated ${what}`);
    pump();
  },
  'preset-alloc': () => {
    const presets = {
      conservative: { equity: 35, debt: 45, gold: 10, cash: 10, real_estate: 0, alt: 0 },
      moderate: { equity: 60, debt: 25, gold: 10, cash: 5, real_estate: 0, alt: 0 },
      aggressive: { equity: 75, debt: 12, gold: 8, cash: 5, real_estate: 0, alt: 0 },
    };
    state.profile.targetAllocation = { ...presets[state.profile.riskProfile] };
    persist(); render();
  },
};

function afterHoldingSave(h) {
  if (!Array.isArray(h.txns)) h.txns = [];
  h.updatedAt = todayIso();
  if (!h.txns.length && +h.invested > 0 && h.startDate && h.type !== 'cash' && !h.ledger?.length) h.txns.push({ date: h.startDate, amount: +h.invested, units: +h.units || 0 });
  if (HOLDING_TYPES[h.type] && !h.assetClass) h.assetClass = HOLDING_TYPES[h.type].cls;
  persist(); render();
}

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el || !actions[el.dataset.action]) return;
  if (el.tagName === 'A' && el.dataset.action !== 'open-lesson') e.preventDefault();
  if (Vault.isLooking() && ['reset', 'set-pin', 'remove-pin', 'lock-now', 'share-backup', 'backup-auto', 'backup-pw', 'load-demo', 'pw-forget'].includes(el.dataset.action)) return toast('You are only looking at a copy here.');
  actions[el.dataset.action](el);
});
document.addEventListener('dragover', (e) => { if (e.target.closest?.('[data-dropzone]')) e.preventDefault(); });
document.addEventListener('drop', (e) => {
  if (!e.target.closest?.('[data-dropzone]')) return;
  e.preventDefault();
  const fs = [...e.dataTransfer.files];
  if (fs.length) intake(fs);
});
document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.id === 'mf-q') mfSearch(); });

document.addEventListener('submit', (e) => { if (e.target.id === 'spend-form') { e.preventDefault(); saveSpend(e.target); } });
document.addEventListener('input', (e) => { if (e.target.matches('[data-guideq]')) filterGuide(e.target.value); });
document.addEventListener('input', (e) => { if (e.target.matches('[data-txnq]')) { state._q = e.target.value; $('#txn-list').innerHTML = txnListHtml(shownMonth()); } });

// inputs that update live (calculators, settings)
document.addEventListener('change', (e) => {
  const t = e.target;
  if (t.dataset.profile) { const k = t.dataset.profile; state.profile[k] = t.type === 'number' ? +t.value : t.value; persist(); render(); }
  else if (t.dataset.alloc) { state.profile.targetAllocation[t.dataset.alloc] = +t.value; persist(); render(); }
  else if (t.dataset.rules !== undefined && t.matches('[data-rules]')) { state.profile.tradingRules = t.value.split('\n').map((x) => x.trim()).filter(Boolean); persist(); }
  else if (t.matches('[data-fy]')) { state._fy = t.value; render(); }
  else if (t.dataset.nominee) { const h = state.holdings.find((x) => x.id === t.dataset.nominee); if (h) { h.nominee = t.value.trim(); persist(); } }
  else if (t.dataset.family) { (state.family ||= {})[t.dataset.family] = t.value.trim(); persist(); }
  else if (t.matches('[data-famvalues]')) { state._famValues = t.checked; render(); }
  else if (t.matches('[data-calnames]')) { state.settings.calNames = t.checked; persist(); }
  else if (t.matches('[data-sortcat]') && t.value) { const n = M.setCategory(state, t.dataset.sortcat, t.value, true); persist(); render(); toast(`${plural(n, 'payment')} sorted. New ones will follow.`); }
  else if (t.dataset.setting) { state.settings[t.dataset.setting] = +t.value; persist(); }
  else if (t.matches('[data-import]')) {
    const file = t.files[0];
    if (!file) return;
    t.value = '';
    file.text().then(async (txt) => {
      let json; try { json = JSON.parse(txt); } catch { /* not JSON */ }
      if (!isBackup(json)) throw new Error('That is not a Wealth OS backup. Pick the file you saved from this app.');
      if (await restoreBackup(json)) { persist(); render(); toast(Vault.isLooking() ? 'Opened. Nothing is saved on this device.' : 'Your data is on this device now.'); }
    }).catch((err) => alert(err.message));
  }
  else if (t.matches('[data-layoutfile]')) { const fs = [...t.files]; t.value = ''; if (fs.length) showLayout(fs); }
  else if (t.matches('[data-importfile]')) { const fs = [...t.files]; t.value = ''; if (fs.length) intake(fs); }
  else if (t.matches('[data-importkind]') && pending) { pending.kind = t.value; const spec = t.value === 'holdings' ? I.HOLDING_COLUMNS : I.TRADE_COLUMNS; pending.headerIdx = I.findHeaderRow(pending.rows, spec); pending.mapping = I.detectColumns(pending.rows[pending.headerIdx].map(String), spec); recomputePending(); render(); }
  else if (t.matches('[data-headerrow]') && pending) { pending.headerIdx = Math.max(0, Math.min(pending.rows.length - 1, +t.value - 1)); pending.mapping = I.detectColumns(pending.rows[pending.headerIdx].map(String), pending.kind === 'trades' ? I.TRADE_COLUMNS : I.HOLDING_COLUMNS); recomputePending(); render(); }
  else if (t.matches('[data-importsource]') && pending) { pending.source = t.value; recomputePending(); render(); }
  else if (t.dataset.map !== undefined && pending) { pending.mapping[t.dataset.map] = +t.value; recomputePending(); render(); }
  else if (t.dataset.pick !== undefined && pending) { pending.plan[+t.dataset.pick].selected = t.checked; render(); }
  else if (t.dataset.pickcls !== undefined && pending) { pending.plan[+t.dataset.pickcls].item.assetClass = t.value; }
  else if (t.matches('[data-stmttarget]') && stmt) { stmt.target = t.value; render(); }
  else if (t.matches('[data-month]')) { state._month = t.value; state._cat = ''; state._allTxns = false; render(); }
  else if (t.matches('[data-pasteacct]') && pasted) pasted.to[t.dataset.pasteacct] = t.value;
  else if (t.matches('[data-cardcat]')) { state._cardCat = t.value; render(); }
  else if (t.matches('[data-carddate]')) { state._cardDate = t.value; render(); }
  else if (t.matches('[data-jf]')) { state._jf = t.value; render(); }
  else if (t.dataset.calc) { state._calc = { ...(state._calc || { monthly: 10000, rate: 12, years: 15, step: 10, lump: 0 }), [t.dataset.calc]: +t.value }; render(); }
  else if (t.matches('[data-fixbank]') && t.value) { Rp.setBank(state, t.dataset.fixbank, t.value); persist(); render(); toast('Saved.'); }
  else if (t.matches('[data-reach]')) { state.settings.reach = { ...state.settings.reach, [t.dataset.reach]: t.type === 'checkbox' ? t.checked : t.value === '' ? '' : Math.max(0, +t.value) }; if (t.value === '' && t.dataset.reach !== 'monthly') delete state.settings.reach[t.dataset.reach]; persist(); render(); }
  else if (t.matches('[data-newmoney]')) { state._newMoney = +t.value; render(); }
  else if (t.dataset.pos) { state._pos = { ...(state._pos || { capital: +state.profile.tradingCapital || 100000, risk: 1, entry: '', stop: '' }), [t.dataset.pos]: t.value }; render(); }
});

// ---------- router ----------
function currentTab() {
  const t = location.hash.slice(1);
  return pages[t] ? t : 'dashboard';
}
function render() {
  const tab = currentTab();
  // keep focus position for live inputs
  const active = document.activeElement;
  const sel = active && active.matches?.('input[data-calc],input[data-pos],input[data-newmoney]') ? `[data-${Object.keys(active.dataset)[0]}${active.dataset.calc ? `="${active.dataset.calc}"` : active.dataset.pos ? `="${active.dataset.pos}"` : ''}]` : null;
  main.innerHTML = pages[tab]();
  if (tab !== tourAt()) tourEnd();
  if (Vault.isLooking()) main.insertAdjacentHTML('afterbegin', `<div class="callout looking"><span class="grow"><b>Just looking.</b> This is a copy from ${fmtDate(state.settings.lastBackup)}. Changes here are not saved.</span><button class="btn small" data-action="look-close">Close</button></div>`);
  if (G.SECTIONS.some((s) => s.id === tab)) $('h1', main)?.insertAdjacentHTML('beforeend', ` <button class="help" data-action="help" data-id="${tab}" aria-label="How this screen works">?</button>`);
  if (tab === 'guide' && state._guide) { const el = document.getElementById(`g-${state._guide}`); state._guide = ''; if (el) { el.open = true; setTimeout(() => el.scrollIntoView({ block: 'start' }), 0); } }
  document.querySelectorAll('#nav a').forEach((a) => a.classList.toggle('active', a.dataset.tab === tab));
  const inBar = ['dashboard', 'holdings', 'monthly', 'add'].includes(tab) ? tab : 'more';
  document.querySelectorAll('.tabbar a').forEach((a) => a.classList.toggle('active', a.dataset.tab === inBar));
  if (sel) { const el = $(sel, main); if (el) el.focus(); }
}
addEventListener('hashchange', () => { hideTip(); $('#nav').classList.remove('open'); state._lessonId = null; if (location.hash !== '#setup') state._setupStep = undefined; render(); main.focus({ preventScroll: true }); scrollTo(0, 0); });

Vault.whenFails((e) => alert(`Your last change was not saved: ${e.message}`));
autoLock(() => +state.settings.lockAfter || 5);
if (state.txns.length || state.orders.length) { const was = persisted(); repairSaved(); if (persisted() !== was) Store.save(JSON.parse(persisted())); } // before the first screen, so it shows the corrected figures
await Bk.load();
render();
backupSoon();
addEventListener('click', () => { if (autoAsk) { autoAsk = false; runAuto(true); } }, true); // Chrome wants a tap before it lets the file be updated again
wakeForReminders();
if (state.holdings.length || state.txns.length) navigator.storage?.persist?.().then((ok) => { storageKept = ok; }).catch(() => {});
openShared().catch((e) => console.warn('Shared files could not be opened', e));
notifyIfDue();
// fund prices refresh by themselves once a day when the app is opened online
if (navigator.onLine !== false && state.settings.navCheckedOn !== todayIso()) refreshNavs(true);
A.learn(state, todayIso());
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  const hadOne = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').then((reg) => { reg.update().catch(() => {}); }).catch((e) => console.warn('Offline mode unavailable', e));
  // a new version took over: reload onto it, unless something is half-entered
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadOne) return;
    const busy = batch || reviewing() || $('#modal').open || [...document.querySelectorAll('#spend-form input:not([type=radio]):not([type=date]), textarea')].some((x) => x.value);
    if (busy) toast('A new version is ready. Reopen the app to get it.'); else Vault.flush().then(() => location.reload());
  });
}
