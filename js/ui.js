// Gedeelde staat en UI-bouwstenen voor alle schermen.
import { h, fmtPeriod, shiftMonth, todayIso } from './util.js';
import { categoryById, KIND_LABELS } from './model.js';
import { detectRecurring } from './recurring.js';
import { forecast } from './forecast.js';
import { goalStatus } from './goals.js';
import { budgetStatus } from './budget.js';
import { monthOutlook, buildInsights } from './insights.js';

// Categoriekleuren: bewust zonder de twee partnerkleuren (kobalt en saffraan).
export const PALETTE = ['#2F9C95', '#8E6CD1', '#D9667B', '#5DA9E9', '#B5893B', '#4F9D69', '#C77DBA', '#E58F4E',
  '#2B3A8C', '#7C8BA1', '#9BC53D', '#6B4E9B'];

const month = todayIso().slice(0, 7);

export const state = {
  data: null,
  session: null, // { key, salt, iterations }
  handle: null,
  fileName: 'huishoudboekje.hhb',
  dirty: false,
  rev: 0,
  demo: false,
  view: 'overview',
  moreOpen: false,
  period: month,
  budgetPeriod: month,
  closePeriod: null,
  forecastAccount: 'total',
  tx: { period: month, account: '', category: '', tag: '', q: '', limit: 200, remember: true, adding: false, open: null },
  unlock: { mode: 'start', fileText: null, error: '', busy: false, lastHandle: null },
  importPending: null,
  aiPending: null,
  ask: { q: '', answer: '', busy: false, error: '' },
  goalForm: null,
  assetForm: null,
  toast: '',
  lastActivity: Date.now(),
};

let renderer = () => {};
export function setRenderer(fn) { renderer = fn; }
export function rerender() { renderer(); }

/** Zoals el.append, maar slaat null/false over (append zou die als tekst "null" tonen). */
export function add(el, ...kids) {
  el.append(...kids.flat().filter(k => k !== null && k !== undefined && k !== false));
  return el;
}

export function markDirty() {
  state.dirty = true;
  state.rev++;
}

export function change(fn) {
  fn();
  markDirty();
  rerender();
}

export function toast(msg) {
  state.toast = msg;
  rerender();
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { state.toast = ''; rerender(); }, 3800);
}

/** Naar een ander scherm, eventueel met filters voor de transactielijst. */
export function go(view, opts = {}) {
  state.view = view;
  state.moreOpen = false;
  if (opts.filter) Object.assign(state.tx, { account: '', q: '', category: '', tag: '', open: null }, opts.filter);
  if (opts.period) state.period = opts.period;
  rerender();
  window.scrollTo(0, 0);
}

/** Twee gestapelde strepen: het beeldmerk, afgeleid van de inkomens- en uitgavenstreep. */
export function brandMark(large = false) {
  return h('span', { class: 'mark' + (large ? ' lg' : ''), 'aria-hidden': 'true' },
    h('span', { class: 'mark-a' }), h('span', { class: 'mark-b' }));
}

export function catName(id) {
  if (!id) return 'Ongecategoriseerd';
  const c = categoryById(state.data, id);
  return c ? c.name : 'Ongecategoriseerd';
}

export function catColor(id) {
  const i = state.data.categories.findIndex(c => c.id === id);
  return i < 0 ? '#B9BBC9' : PALETTE[i % PALETTE.length];
}

export function ownerLabel(owner) {
  if (owner === 'joint') return 'Gezamenlijk';
  const p = state.data.persons.find(x => x.id === owner);
  return p ? p.name : '?';
}

export function ownerColor(owner) {
  return owner === 'p1' ? 'var(--p1)' : owner === 'p2' ? 'var(--p2)' : 'var(--joint)';
}

export function ownerDot(owner) {
  return h('i', { class: 'dot', style: { background: ownerColor(owner) } });
}

export function catDot(id) {
  return h('i', { class: 'dot' + (id ? '' : ' uncat'), style: { background: id ? catColor(id) : null } });
}

export function ownerSelect(value, on, { allowJoint = true } = {}) {
  return h('select', { onchange: e => on(e.target.value) },
    state.data.persons.map(p => h('option', { value: p.id, selected: value === p.id }, p.name)),
    allowJoint ? h('option', { value: 'joint', selected: value === 'joint' }, 'Gezamenlijk') : null);
}

export function periodPicker(get, set, allowAll = false, variant = '') {
  const p = get();
  const isYear = p.length === 4;
  const step = d => set(p === 'all' ? p : isYear ? String(Number(p) + d) : shiftMonth(p, d));
  const modeSel = h('select', {
    'aria-label': 'Periode',
    onchange: e => {
      const v = e.target.value;
      const ref = p === 'all' ? todayIso().slice(0, 7) : p;
      set(v === 'month' ? (ref.length === 4 ? ref + '-12' : ref) : v === 'year' ? ref.slice(0, 4) : 'all');
    },
  },
  h('option', { value: 'month', selected: p.length === 7 }, 'Maand'),
  h('option', { value: 'year', selected: isYear }, 'Jaar'),
  allowAll ? h('option', { value: 'all', selected: p === 'all' }, 'Alles') : null);
  return h('div', { class: 'period ' + variant },
    h('button', { class: 'step', onclick: () => step(-1), disabled: p === 'all', 'aria-label': 'Vorige periode' }, '‹'),
    h('span', { class: 'period-label' }, p === 'all' ? 'Alle transacties' : fmtPeriod(p)),
    h('button', { class: 'step', onclick: () => step(1), disabled: p === 'all', 'aria-label': 'Volgende periode' }, '›'),
    modeSel);
}

/** Alleen maanden, zonder jaarkeuze (budgetten, afsluiten). */
export function monthPicker(get, set, variant = '') {
  const p = get();
  return h('div', { class: 'period ' + variant },
    h('button', { class: 'step', onclick: () => set(shiftMonth(p, -1)), 'aria-label': 'Vorige maand' }, '‹'),
    h('span', { class: 'period-label' }, fmtPeriod(p)),
    h('button', { class: 'step', onclick: () => set(shiftMonth(p, 1)), 'aria-label': 'Volgende maand' }, '›'));
}

export function categorySelect(value, onchange, { includeAll = false, includeNone = true, kinds = ['expense', 'income', 'transfer'] } = {}) {
  const d = state.data;
  return h('select', { onchange: e => onchange(e.target.value) },
    includeAll ? h('option', { value: '', selected: !value }, 'Alle categorieën') : null,
    includeNone ? h('option', { value: includeAll ? '__none' : '', selected: includeAll ? value === '__none' : !value }, 'Ongecategoriseerd') : null,
    kinds.map(kind => h('optgroup', { label: KIND_LABELS[kind] },
      d.categories.filter(c => c.kind === kind).map(c => h('option', { value: c.id, selected: c.id === value }, c.name)))));
}

/** Paneel met kop en optionele ondertitel. */
export function panel(cls, title, sub, ...children) {
  return add(h('section', { class: 'panel ' + (cls || '') },
    title ? h('header', { class: 'panel-head' }, h('h2', null, title), sub ? h('p', { class: 'panel-sub' }, sub) : null) : null),
  ...children);
}

/** Lege staat die zegt wat je kunt doen. */
export function emptyState(title, text, ...actions) {
  return h('div', { class: 'empty' }, h('h2', null, title), h('p', null, text), actions.length ? h('div', { class: 'row center' }, ...actions) : null);
}

// ---- analyse, gecachet per wijziging -------------------------------------------

let cache = null;
export function analysis() {
  const d = state.data;
  if (cache && cache.rev === state.rev && cache.data === d) return cache;
  const asOf = todayIso();
  const recurring = detectRecurring(d, asOf);
  const fc = forecast(d, recurring, asOf, d.settings.forecastDays || 60);
  const goals = d.goals.map(g => goalStatus(d, g, asOf));
  const budget = budgetStatus(d, asOf.slice(0, 7), asOf, recurring);
  const outlook = monthOutlook(d, asOf, recurring, goals);
  const insights = buildInsights(d, { asOf, recurring, budget, forecast: fc, goals });
  cache = { rev: state.rev, data: d, asOf, recurring, forecast: fc, goals, budget, outlook, insights };
  return cache;
}
