import { h, fmtMoney, fmtMoneyRound, fmtPct, fmtDate, fmtPeriod, monthShort, parseAmount, normIban, uid, todayIso, shiftMonth, inPeriod } from './util.js';
import { deriveKey, newSalt, encryptData, decryptFile, readHeader, DEFAULT_ITERATIONS } from './crypto.js';
import { openDataFile, saveDataFile, openFromHandle, getLastHandle, pickFile, canWriteDirect, EXT } from './storage.js';
import { parseBankFile, assignImportKeys } from './csv.js';
import { newData, categoryById, accountById, findAccountByIban, txKind, isShared, categorize, applyRules, KIND_LABELS } from './model.js';
import { summarize, monthlyTrend, computeSplit, incomeByOwner, categoryAverages } from './finance.js';
import { demoData } from './demo.js';

const root = document.getElementById('app');
// Categoriekleuren: bewust zonder de twee partnerkleuren (kobalt en saffraan).
const PALETTE = ['#2F9C95', '#8E6CD1', '#D9667B', '#5DA9E9', '#B5893B', '#4F9D69', '#C77DBA', '#E58F4E',
  '#2B3A8C', '#7C8BA1', '#9BC53D', '#6B4E9B'];

const state = {
  data: null,
  session: null, // { key, salt, iterations }
  handle: null,
  fileName: 'huishoudboekje' + EXT,
  dirty: false,
  demo: false,
  view: 'overview',
  period: todayIso().slice(0, 7),
  periodMode: 'month',
  tx: { period: todayIso().slice(0, 7), account: '', category: '', q: '', limit: 200, remember: true, adding: false },
  unlock: { mode: 'start', fileText: null, error: '', busy: false, lastHandle: null },
  importPending: null,
  toast: '',
  lastActivity: Date.now(),
};

// ---------------------------------------------------------------- algemeen

function rerender() {
  const y = window.scrollY;
  root.replaceChildren(state.data ? renderShell() : renderUnlock());
  window.scrollTo(0, y);
}

/** Zoals el.append, maar slaat null/false over (append zou die als tekst "null" tonen). */
function add(el, ...kids) {
  el.append(...kids.filter(k => k !== null && k !== undefined && k !== false));
}

function markDirty() {
  state.dirty = true;
}

function change(fn) {
  fn();
  markDirty();
  rerender();
}

function toast(msg) {
  state.toast = msg;
  rerender();
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { state.toast = ''; rerender(); }, 3500);
}

/** Twee gestapelde strepen: het beeldmerk, afgeleid van de inkomens- en uitgavenstreep. */
function brandMark(large = false) {
  return h('span', { class: 'mark' + (large ? ' lg' : ''), 'aria-hidden': 'true' },
    h('span', { class: 'mark-a' }), h('span', { class: 'mark-b' }));
}

function catName(id) {
  if (!id) return 'Ongecategoriseerd';
  const c = categoryById(state.data, id);
  return c ? c.name : 'Ongecategoriseerd';
}

function catColor(id) {
  const i = state.data.categories.findIndex(c => c.id === id);
  return i < 0 ? '#B9BBC9' : PALETTE[i % PALETTE.length];
}

function ownerLabel(owner) {
  if (owner === 'joint') return 'Gezamenlijk';
  const p = state.data.persons.find(x => x.id === owner);
  return p ? p.name : '?';
}

async function save() {
  if (state.demo) { toast('Voorbeelddata wordt niet opgeslagen.'); return; }
  try {
    const text = await encryptData(state.data, state.session);
    const res = await saveDataFile(text, state.handle, state.fileName);
    state.handle = res.handle;
    state.fileName = res.name;
    state.dirty = false;
    toast(res.handle ? 'Opgeslagen.' : 'Gedownload. Zet het bestand terug in jullie gedeelde map.');
  } catch (e) {
    if (e.name !== 'AbortError') toast('Opslaan mislukt: ' + e.message);
  }
}

function lock() {
  if (state.dirty && !confirm('Er zijn niet-opgeslagen wijzigingen. Toch vergrendelen?')) return;
  state.dirty = false;
  location.reload(); // wist alle data en sleutels uit het geheugen
}

// Automatisch vergrendelen na inactiviteit
['pointerdown', 'keydown', 'scroll', 'touchstart'].forEach(ev =>
  window.addEventListener(ev, () => { state.lastActivity = Date.now(); }, { passive: true }));
setInterval(async () => {
  if (!state.data || state.demo) return;
  const mins = state.data.settings.autoLockMinutes || 0;
  if (!mins || Date.now() - state.lastActivity < mins * 60000) return;
  if (state.dirty) {
    if (!state.handle) return; // niet vergrendelen: wijzigingen zouden verloren gaan
    await save();
    if (state.dirty) return;
  }
  location.reload();
}, 30000);

window.addEventListener('beforeunload', e => {
  if (state.dirty) { e.preventDefault(); e.returnValue = ''; }
});

window.addEventListener('keydown', e => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's' && state.data) {
    e.preventDefault();
    save();
  }
});

// ---------------------------------------------------------------- ontgrendelen

function renderUnlock() {
  const u = state.unlock;
  const box = h('div', { class: 'unlock' },
    h('div', { class: 'unlock-brand' },
      brandMark(true),
      h('h1', null, 'Huishoudboekje'),
      h('p', { class: 'muted' }, 'Jullie inkomsten en uitgaven, versleuteld in één bestand dat alleen jullie kunnen openen.')),
  );
  const card = h('div', { class: 'card unlock-card' });
  box.appendChild(card);
  if (u.error) card.appendChild(h('div', { class: 'alert' }, u.error));

  if (u.mode === 'start') {
    add(card, 
      u.lastHandle ? h('button', { class: 'btn primary block', onclick: openLast }, `Open ${u.lastHandle.name}`) : null,
      h('button', { class: 'btn block' + (u.lastHandle ? '' : ' primary'), onclick: openExisting }, 'Bestaand bestand openen'),
      h('button', { class: 'btn block', onclick: () => { u.mode = 'new'; u.error = ''; rerender(); } }, 'Nieuw huishoudboekje'),
      h('button', { class: 'btn ghost block', onclick: startDemo }, 'Bekijken met voorbeelddata'),
      h('p', { class: 'fine' }, canWriteDirect
        ? 'Tip: bewaar het bestand in jullie gedeelde OneDrive/iCloud/Dropbox-map. Deze browser kan er direct naar terugschrijven.'
        : 'Deze browser kan niet direct terugschrijven: na wijzigingen download je het bestand opnieuw en zet je het terug in jullie gedeelde map.'),
    );
  } else if (u.mode === 'password') {
    const pw = h('input', { type: 'password', autocomplete: 'current-password', placeholder: 'Wachtwoord', autofocus: true });
    const submit = async () => {
      if (!pw.value) return;
      u.busy = true; u.error = ''; rerender();
      try {
        const { data, session } = await decryptFile(u.fileText, pw.value);
        state.data = data;
        state.session = session;
        u.fileText = null;
      } catch (e) {
        u.error = e.message;
      }
      u.busy = false;
      rerender();
    };
    pw.addEventListener('keydown', e => { if (e.key === 'Enter') submit(); });
    add(card, 
      h('h2', null, state.fileName),
      h('label', null, 'Wachtwoord', pw),
      h('button', { class: 'btn primary block', onclick: submit, disabled: u.busy }, u.busy ? 'Ontsleutelen…' : 'Openen'),
      h('button', { class: 'btn ghost block', onclick: () => { u.mode = 'start'; u.error = ''; rerender(); } }, 'Terug'),
    );
    setTimeout(() => pw.focus(), 0);
  } else if (u.mode === 'new') {
    const n1 = h('input', { placeholder: 'Bijv. Thom' });
    const n2 = h('input', { placeholder: 'Naam partner' });
    const pw1 = h('input', { type: 'password', autocomplete: 'new-password' });
    const pw2 = h('input', { type: 'password', autocomplete: 'new-password' });
    const submit = async () => {
      if (!n1.value.trim() || !n2.value.trim()) { u.error = 'Vul beide namen in.'; rerender(); return; }
      if (pw1.value.length < 12) { u.error = 'Kies een wachtwoord van minimaal 12 tekens (liefst een wachtzin).'; rerender(); return; }
      if (pw1.value !== pw2.value) { u.error = 'De wachtwoorden zijn niet gelijk.'; rerender(); return; }
      u.busy = true; u.error = ''; rerender();
      const salt = newSalt();
      const key = await deriveKey(pw1.value, salt, DEFAULT_ITERATIONS);
      state.session = { key, salt, iterations: DEFAULT_ITERATIONS };
      state.data = newData([n1.value.trim(), n2.value.trim()]);
      state.view = 'settings';
      u.busy = false;
      markDirty();
      rerender();
      await save();
    };
    add(card, 
      h('h2', null, 'Nieuw huishoudboekje'),
      h('div', { class: 'grid2' }, h('label', null, 'Jouw naam', n1), h('label', null, 'Partner', n2)),
      h('label', null, 'Wachtwoord (min. 12 tekens)', pw1),
      h('label', null, 'Herhaal wachtwoord', pw2),
      h('p', { class: 'fine warn' }, 'Wachtwoord kwijt = data kwijt. Er is geen herstel mogelijk. Bewaar het in een gedeelde wachtwoordmanager.'),
      h('button', { class: 'btn primary block', onclick: submit, disabled: u.busy }, u.busy ? 'Aanmaken…' : 'Aanmaken en opslaan'),
      h('button', { class: 'btn ghost block', onclick: () => { u.mode = 'start'; u.error = ''; rerender(); } }, 'Terug'),
    );
  }
  return box;
}

async function openExisting() {
  const u = state.unlock;
  try {
    const f = await openDataFile();
    readHeader(f.text);
    state.handle = f.handle;
    state.fileName = f.name;
    u.fileText = f.text;
    u.mode = 'password';
    u.error = '';
  } catch (e) {
    if (e.name !== 'AbortError') u.error = e.message;
  }
  rerender();
}

async function openLast() {
  const u = state.unlock;
  try {
    const f = await openFromHandle(u.lastHandle);
    readHeader(f.text);
    state.handle = f.handle;
    state.fileName = f.name;
    u.fileText = f.text;
    u.mode = 'password';
    u.error = '';
  } catch (e) {
    u.error = e.message;
  }
  rerender();
}

function startDemo() {
  state.data = demoData();
  state.demo = true;
  rerender();
}

// ---------------------------------------------------------------- schil

function renderShell() {
  const tabs = [
    ['overview', 'Overzicht'],
    ['transactions', 'Transacties'],
    ['import', 'Importeren'],
    ['settings', 'Instellingen'],
  ];
  const nav = h('nav', { class: 'tabs' }, tabs.map(([id, label]) =>
    h('button', { class: 'tab' + (state.view === id ? ' active' : ''), onclick: () => { state.view = id; rerender(); window.scrollTo(0, 0); } }, label)));

  const view = state.view === 'overview' ? renderOverview()
    : state.view === 'transactions' ? renderTransactions()
    : state.view === 'import' ? renderImport()
    : renderSettings();

  return h('div', { class: 'shell' },
    h('header', { class: 'topbar' },
      h('div', { class: 'brand' }, brandMark(), h('span', null, `${state.data.persons[0].name} & ${state.data.persons[1].name}`)),
      nav,
      h('div', { class: 'actions' },
        state.demo ? h('span', { class: 'pill' }, 'Voorbeelddata')
          : h('span', { class: 'filename', title: state.fileName }, state.dirty ? '● ' + state.fileName : state.fileName),
        h('button', { class: 'btn sm' + (state.dirty ? ' primary' : ''), onclick: save, disabled: state.demo, title: 'Opslaan (Ctrl/Cmd+S)' }, 'Opslaan'),
        h('button', { class: 'btn sm ghost', onclick: lock }, state.demo ? 'Sluiten' : 'Vergrendelen'))),
    h('main', { class: 'main' }, view),
    state.toast ? h('div', { class: 'toast' }, state.toast) : null,
  );
}

// ---------------------------------------------------------------- overzicht

function periodPicker(get, set, allowAll = false, variant = '') {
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

function ownerColor(owner) {
  return owner === 'p1' ? 'var(--p1)' : owner === 'p2' ? 'var(--p2)' : 'var(--joint)';
}

function goToTransactions(filter) {
  Object.assign(state.tx, { account: '', q: '', category: '', ...filter });
  state.view = 'transactions';
  rerender();
  window.scrollTo(0, 0);
}

function renderOverview() {
  const d = state.data;
  if (d.transactions.length === 0) {
    return h('div', { class: 'empty' },
      h('h2', null, 'Nog niets te zien'),
      h('p', null, 'Vul bij Instellingen jullie netto-inkomen in en importeer daarna een export van ING of ABN AMRO. Handmatig invoeren kan ook.'),
      h('div', { class: 'row center' },
        h('button', { class: 'btn primary', onclick: () => { state.view = 'import'; rerender(); } }, 'Bankexport importeren'),
        h('button', { class: 'btn', onclick: () => { state.view = 'settings'; rerender(); } }, 'Instellingen')));
  }
  const s = summarize(d, state.period);
  const split = computeSplit(d, state.period);
  const endMonth = state.period.length === 4 ? state.period + '-12' : state.period;
  const trend = monthlyTrend(d, endMonth, 12);

  return h('div', { class: 'overview' },
    renderHero(s),
    h('div', { class: 'ov-grid' },
      renderCategories(s),
      renderSplit(split)),
    renderNetTrend(trend));
}

// --- Blikvanger: twee strepen op dezelfde schaal -------------------------------

function renderHero(s) {
  const d = state.data;
  const byOwner = incomeByOwner(d, state.period);
  const scale = Math.max(1, s.income, s.expense);
  const pct = v => (Math.max(0, v) / scale) * 100;

  let headline;
  if (s.income === 0 && s.expense === 0) headline = 'Geen transacties in deze periode.';
  else if (s.net >= 0) headline = `${fmtMoneyRound(s.net)} over van ${fmtMoneyRound(s.income)}`;
  else headline = `${fmtMoneyRound(-s.net)} meer uitgegeven dan er binnenkwam`;

  // Inkomensstreep: per partner (en gezamenlijk)
  const owners = ['p1', 'p2', 'joint'].filter(o => (byOwner[o] || 0) > 0);
  const incomeSegs = owners.map(o => {
    const name = ownerLabel(o);
    const w = pct(byOwner[o]);
    return h('div', {
      class: 'seg', style: { width: w + '%', background: ownerColor(o) },
      title: `${name}: ${fmtMoney(byOwner[o])}`,
    }, w > 12 ? h('span', null, name) : null);
  });
  if (s.net < 0) incomeSegs.push(h('div', { class: 'seg gap short', style: { width: pct(-s.net) + '%' }, title: `Tekort: ${fmtMoney(-s.net)}` }));

  // Uitgavenstreep: grootste categorieën, rest samengevoegd
  const top = s.categories.slice(0, 6);
  const rest = s.categories.slice(6).reduce((sum, c) => sum + c.amount, 0);
  const expenseSegs = top.map(c => {
    const w = pct(c.amount);
    return h('button', {
      class: 'seg' + (c.categoryId ? '' : ' uncat'),
      style: { width: w + '%', background: c.categoryId ? catColor(c.categoryId) : null },
      title: `${catName(c.categoryId)}: ${fmtMoney(c.amount)}`,
      onclick: () => goToTransactions({ period: state.period, category: c.categoryId || '__none' }),
    }, w > 12 ? h('span', null, catName(c.categoryId)) : null);
  });
  if (rest > 0) expenseSegs.push(h('div', { class: 'seg rest', style: { width: pct(rest) + '%' }, title: `Overige categorieën: ${fmtMoney(rest)}` }));
  if (s.net > 0) expenseSegs.push(h('div', { class: 'seg gap over', style: { width: pct(s.net) + '%' }, title: `Over: ${fmtMoney(s.net)}` },
    pct(s.net) > 10 ? h('span', null, 'over') : null));

  return h('section', { class: 'hero' },
    h('div', { class: 'hero-inner' },
      h('div', { class: 'hero-top' },
        periodPicker(() => state.period, v => { state.period = v; rerender(); }, false, 'on-dark')),
      h('h1', { class: 'hero-line' }, headline),
      h('div', { class: 'stripes' },
        h('div', { class: 'stripe-row' },
          h('span', { class: 'stripe-name' }, 'Binnen'),
          h('div', { class: 'stripe' }, incomeSegs),
          h('span', { class: 'stripe-total' }, fmtMoney(s.income))),
        h('div', { class: 'stripe-row' },
          h('span', { class: 'stripe-name' }, 'Uit'),
          h('div', { class: 'stripe' }, expenseSegs),
          h('span', { class: 'stripe-total' }, fmtMoney(s.expense)))),
      h('dl', { class: 'facts' },
        h('div', null, h('dt', null, 'Spaarquote'), h('dd', null, fmtPct(s.savingsRate))),
        ...owners.filter(o => o !== 'joint').map(o =>
          h('div', null, h('dt', null, h('i', { class: 'dot', style: { background: ownerColor(o) } }), `Inkomen ${ownerLabel(o)}`), h('dd', null, fmtMoney(byOwner[o])))),
        s.uncategorized > 0 ? h('div', { class: 'fact-action' },
          h('button', { class: 'link-btn', onclick: () => goToTransactions({ period: state.period, category: '__none' }) },
            `${s.uncategorized} zonder categorie`)) : null)));
}

// --- Categorieën met afwijking t.o.v. eerdere maanden --------------------------

function renderCategories(s) {
  const isMonth = state.period.length === 7;
  const avg = isMonth ? categoryAverages(state.data, state.period, 3) : new Map();
  const max = Math.max(1, ...s.categories.map(c => c.amount));
  return h('section', { class: 'panel cats' },
    h('header', { class: 'panel-head' },
      h('h2', null, 'Waar het geld heen ging'),
      isMonth && avg.monthsWithData ? h('p', { class: 'panel-sub' }, `Vergeleken met het gemiddelde van de ${avg.monthsWithData === 1 ? 'vorige maand' : `vorige ${avg.monthsWithData} maanden`}`) : null),
    s.categories.length === 0 ? h('p', { class: 'muted' }, 'Geen uitgaven in deze periode.') :
      h('ol', { class: 'cat-rank' }, s.categories.map(c => {
        const a = avg.get(c.categoryId);
        let delta = null;
        if (isMonth && avg.monthsWithData) {
          const diff = c.amount - (a || 0);
          const rel = a ? diff / a : Infinity;
          if (!a) delta = h('span', { class: 'delta new' }, 'nieuw');
          else if (Math.abs(rel) >= 0.1 && Math.abs(diff) >= 1000) {
            delta = h('span', { class: 'delta ' + (diff > 0 ? 'up' : 'down') },
              `${diff > 0 ? '+' : '−'}${fmtMoney(Math.abs(diff))}`);
          }
        }
        return h('li', null,
          h('button', { class: 'cat-row', onclick: () => goToTransactions({ period: state.period, category: c.categoryId || '__none' }) },
            h('span', { class: 'cat-name' },
              h('i', { class: 'dot' + (c.categoryId ? '' : ' uncat'), style: { background: c.categoryId ? catColor(c.categoryId) : null } }),
              catName(c.categoryId)),
            h('span', { class: 'cat-amount num' }, fmtMoney(c.amount)),
            h('span', { class: 'cat-delta' }, delta),
            h('span', { class: 'cat-bar' },
              h('span', { class: 'cat-fill' + (c.categoryId ? '' : ' uncat'), style: { width: (c.amount / max) * 100 + '%', background: c.categoryId ? catColor(c.categoryId) : null } }))));
      })));
}

// --- Wie draagt wat --------------------------------------------------------------

function renderSplit(sp) {
  const d = state.data;
  const panel = h('section', { class: 'panel split-panel' },
    h('header', { class: 'panel-head' },
      h('h2', null, 'Wie draagt wat'),
      h('p', { class: 'panel-sub' }, 'Inleg en gedeelde uitgaven, naar rato van netto-inkomen')));
  if (!sp.hasJoint) {
    add(panel, h('p', { class: 'muted' }, 'Geef bij Instellingen aan welke rekening gezamenlijk is. Dan zie je hier hoe jullie bijdragen zich verhouden.'),
      h('button', { class: 'btn sm', onclick: () => { state.view = 'settings'; rerender(); } }, 'Rekeningen instellen'));
    return panel;
  }
  if (sp.totalContribution === 0) {
    add(panel, h('p', { class: 'muted' }, 'Geen inleg of gedeelde uitgaven in deze periode.'));
    return panel;
  }
  const max = Math.max(...sp.persons.flatMap(p => [p.contribution, p.fair]), 1);
  add(panel, h('div', { class: 'givers' }, sp.persons.map(p =>
    h('div', { class: 'giver' },
      h('div', { class: 'giver-head' },
        h('span', { class: 'giver-name' }, h('i', { class: 'dot', style: { background: ownerColor(p.id) } }), p.name),
        h('span', { class: 'giver-ratio' }, `${fmtPct(p.ratio)} van het inkomen`)),
      h('div', { class: 'giver-track' },
        h('span', { class: 'giver-fill', style: { width: (p.contribution / max) * 100 + '%', background: ownerColor(p.id) } }),
        h('span', { class: 'giver-mark', style: { left: (p.fair / max) * 100 + '%' }, title: `Deel naar rato: ${fmtMoney(p.fair)}` })),
      h('div', { class: 'giver-nums' },
        h('span', null, 'Bijgedragen ', h('strong', { class: 'num' }, fmtMoney(p.contribution))),
        h('span', null, 'Naar rato ', h('strong', { class: 'num' }, fmtMoney(p.fair))))))));

  const [a, b] = sp.persons;
  const diff = Math.abs(a.balance);
  if (diff < 500) {
    add(panel, h('p', { class: 'verdict even' }, 'Jullie bijdragen zijn in balans met de inkomensverhouding.'));
  } else {
    const under = a.balance < 0 ? a : b;
    const over = a.balance < 0 ? b : a;
    add(panel, h('p', { class: 'verdict' },
      h('strong', { class: 'num' }, fmtMoney(diff)),
      ` van ${under.name} naar ${over.name} maakt het gelijk.`));
  }
  if (d.persons.some(p => !p.netIncome)) {
    add(panel, h('p', { class: 'fine warn' }, 'Er ontbreekt een netto-inkomen bij Instellingen, dus nu wordt 50/50 gerekend.'));
  }
  add(panel, h('details', { class: 'how' },
    h('summary', null, 'Hoe is dit berekend?'),
    h('table', { class: 'split' },
      h('thead', null, h('tr', null, h('th', null, ''), ...sp.persons.map(p => h('th', { class: 'num' }, p.name)))),
      h('tbody', null,
        h('tr', null, h('td', null, 'Inleg op de gezamenlijke rekening'), ...sp.persons.map(p => h('td', { class: 'num' }, fmtMoney(p.deposits)))),
        h('tr', null, h('td', null, 'Gedeelde uitgaven van eigen rekening'), ...sp.persons.map(p => h('td', { class: 'num' }, fmtMoney(p.paidShared)))),
        h('tr', { class: 'sum' }, h('td', null, 'Totaal bijgedragen'), ...sp.persons.map(p => h('td', { class: 'num' }, fmtMoney(p.contribution)))),
        h('tr', null, h('td', null, 'Deel naar rato'), ...sp.persons.map(p => h('td', { class: 'num' }, fmtMoney(p.fair)))))),
    h('p', { class: 'fine' },
      `Gedeelde uitgaven deze periode: ${fmtMoney(sp.sharedExpenses)}. `,
      sp.jointSurplus >= 0
        ? `Er bleef ${fmtMoney(sp.jointSurplus)} achter op de gezamenlijke rekening.`
        : `De gezamenlijke rekening leverde ${fmtMoney(-sp.jointSurplus)} in.`)));
  return panel;
}

// --- Wat bleef er over, per maand ----------------------------------------------

function renderNetTrend(trend) {
  const nets = trend.map(t => ({ ...t, net: t.income - t.expense }));
  // Boven de lijn wat overbleef, eronder tekorten; de ruimte volgt de echte verhouding.
  const maxPos = Math.max(0, ...nets.map(t => t.net));
  const maxNeg = Math.max(0, ...nets.map(t => -t.net));
  const rows = `${maxPos || (maxNeg ? 0 : 1)}fr ${maxNeg}fr auto`;
  const withData = nets.filter(t => t.income || t.expense);
  const avgNet = withData.length ? Math.round(withData.reduce((s, t) => s + t.net, 0) / withData.length) : 0;
  return h('section', { class: 'panel net' },
    h('header', { class: 'panel-head' },
      h('h2', null, 'Wat er per maand overbleef'),
      h('p', { class: 'panel-sub' }, withData.length ? `Gemiddeld ${fmtMoney(avgNet)} per maand over de laatste ${withData.length} maanden` : '')),
    h('div', { class: 'net-chart', role: 'list' }, nets.map(t => {
      const hpct = t.net > 0 ? (t.net / maxPos) * 100 : t.net < 0 ? (-t.net / maxNeg) * 100 : 0;
      const rate = t.income > 0 ? t.net / t.income : NaN;
      return h('button', {
        class: 'net-col' + (t.period === state.period ? ' current' : ''),
        style: { gridTemplateRows: rows },
        role: 'listitem',
        title: `${fmtPeriod(t.period)}: ${t.net >= 0 ? 'over' : 'tekort'} ${fmtMoney(Math.abs(t.net))}${isFinite(rate) ? `, spaarquote ${fmtPct(rate)}` : ''}`,
        onclick: () => { state.period = t.period; rerender(); window.scrollTo({ top: 0, behavior: 'smooth' }); },
      },
      h('span', { class: 'net-up' }, t.net > 0 ? h('span', { class: 'net-bar pos', style: { height: hpct + '%' } }) : null),
      h('span', { class: 'net-down' }, t.net < 0 ? h('span', { class: 'net-bar neg', style: { height: hpct + '%' } }) : null),
      h('span', { class: 'net-label' }, monthShort(t.period)));
    })));
}

// ---------------------------------------------------------------- transacties

function filteredTransactions() {
  const f = state.tx;
  const q = f.q.trim().toLowerCase();
  return state.data.transactions
    .filter(tx => inPeriod(tx.date, f.period))
    .filter(tx => !f.account || tx.accountId === f.account)
    .filter(tx => !f.category || (f.category === '__none' ? !tx.categoryId : tx.categoryId === f.category))
    .filter(tx => !q || `${tx.counterparty} ${tx.description}`.toLowerCase().includes(q))
    .sort((a, b) => b.date.localeCompare(a.date));
}

function categorySelect(value, onchange, { includeAll = false, includeNone = true } = {}) {
  const d = state.data;
  const groups = ['expense', 'income', 'transfer'];
  return h('select', { onchange: e => onchange(e.target.value) },
    includeAll ? h('option', { value: '', selected: !value }, 'Alle categorieën') : null,
    includeNone ? h('option', { value: includeAll ? '__none' : '', selected: includeAll ? value === '__none' : !value }, 'Ongecategoriseerd') : null,
    groups.map(kind => h('optgroup', { label: KIND_LABELS[kind] },
      d.categories.filter(c => c.kind === kind).map(c => h('option', { value: c.id, selected: c.id === value }, c.name)))));
}

function ruleFromCounterparty(name) {
  return String(name || '').toLowerCase()
    .replace(/[\s\d.,:;/#*-]+$/, '') // winkelnummers e.d. aan het eind weg
    .trim();
}

function setCategory(tx, categoryId) {
  const d = state.data;
  tx.categoryId = categoryId || null;
  tx.categorySource = categoryId ? 'manual' : null;
  let learned = 0;
  if (categoryId && state.tx.remember && tx.counterparty) {
    const pattern = ruleFromCounterparty(tx.counterparty);
    if (pattern.length >= 3) {
      const existing = d.rules.find(r => r.pattern.toLowerCase() === pattern && r.field === 'counterparty');
      if (existing) { d.rules.splice(d.rules.indexOf(existing), 1); }
      d.rules.push({ id: uid('r'), pattern, field: 'counterparty', categoryId });
      learned = applyRules(d);
    }
  }
  markDirty();
  if (learned > 0) toast(`Regel onthouden; ${learned} andere transactie${learned === 1 ? '' : 's'} ook bijgewerkt.`);
  else rerender();
}

function renderTransactions() {
  const d = state.data;
  const f = state.tx;
  const list = filteredTransactions();
  const shown = list.slice(0, f.limit);
  const total = list.reduce((s, t) => s + (txKind(d, t) === 'transfer' ? 0 : t.amount), 0);

  const search = h('input', { type: 'search', placeholder: 'Zoeken…', value: f.q });
  search.addEventListener('input', () => {
    f.q = search.value;
    clearTimeout(renderTransactions.t);
    renderTransactions.t = setTimeout(() => {
      rerender();
      const el = root.querySelector('input[type=search]');
      if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
    }, 250);
  });

  return h('div', { class: 'stack' },
    h('div', { class: 'toolbar' },
      periodPicker(() => f.period, v => { f.period = v; rerender(); }, true),
      h('button', { class: 'btn primary', onclick: () => { f.adding = !f.adding; rerender(); } }, f.adding ? 'Annuleren' : '+ Transactie')),
    f.adding ? renderAddForm() : null,
    h('div', { class: 'filters' },
      search,
      h('select', { onchange: e => { f.account = e.target.value; rerender(); } },
        h('option', { value: '' }, 'Alle rekeningen'),
        d.accounts.map(a => h('option', { value: a.id, selected: a.id === f.account }, a.name))),
      categorySelect(f.category, v => { f.category = v; rerender(); }, { includeAll: true }),
      h('label', { class: 'check', title: 'Bij handmatig categoriseren een regel maken voor deze tegenpartij' },
        h('input', { type: 'checkbox', checked: f.remember, onchange: e => { f.remember = e.target.checked; } }),
        'Keuze onthouden als regel')),
    h('div', { class: 'list-meta muted' }, `${list.length} transacties, samen ${fmtMoney(total)} (zonder overboekingen)`),
    h('div', { class: 'txlist' },
      shown.length === 0 ? h('p', { class: 'muted pad' }, 'Geen transacties gevonden.') : null,
      shown.map(tx => renderTxRow(tx))),
    list.length > shown.length ? h('button', { class: 'btn block', onclick: () => { f.limit += 200; rerender(); } }, `Toon meer (${list.length - shown.length})`) : null);
}

function renderTxRow(tx) {
  const d = state.data;
  const acc = accountById(d, tx.accountId);
  const kind = txKind(d, tx);
  return h('div', { class: 'tx' + (tx.categoryId ? '' : ' uncat') },
    h('div', { class: 'tx-date' }, fmtDate(tx.date)),
    h('div', { class: 'tx-main' },
      h('div', { class: 'tx-cp' }, tx.counterparty || '(geen naam)'),
      h('div', { class: 'tx-sub' },
        tx.description ? h('span', null, tx.description) : null,
        h('span', { class: 'tag' }, h('i', { class: 'dot', style: { background: acc ? ownerColor(acc.owner) : 'var(--muted)' } }), acc ? acc.name : 'Onbekende rekening'),
        tx.source === 'manual' ? h('span', { class: 'tag' }, 'handmatig') : null)),
    h('div', { class: 'tx-cat' }, categorySelect(tx.categoryId, v => setCategory(tx, v))),
    h('div', { class: 'tx-shared' },
      kind === 'expense'
        ? h('label', { class: 'check', title: 'Telt mee als gezamenlijke uitgave in de verdeling' },
          h('input', { type: 'checkbox', checked: isShared(d, tx), onchange: e => change(() => { tx.shared = e.target.checked; }) }),
          'Gedeeld')
        : null),
    h('div', { class: 'tx-amount num ' + (kind === 'transfer' ? 'transfer' : tx.amount < 0 ? 'neg' : 'pos') }, fmtMoney(tx.amount)),
    h('button', {
      class: 'icon-btn', title: 'Verwijderen', 'aria-label': 'Verwijderen',
      onclick: () => {
        if (!confirm(`Transactie "${tx.counterparty}" van ${fmtMoney(tx.amount)} verwijderen?`)) return;
        change(() => { d.transactions.splice(d.transactions.indexOf(tx), 1); });
      },
    }, '×'));
}

function renderAddForm() {
  const d = state.data;
  if (d.accounts.length === 0) {
    return h('div', { class: 'card' }, h('p', null, 'Voeg eerst bij Instellingen een rekening toe.'));
  }
  const date = h('input', { type: 'date', value: todayIso() });
  const type = h('select', null, h('option', { value: 'out' }, 'Uitgave'), h('option', { value: 'in' }, 'Inkomsten'));
  const amount = h('input', { inputmode: 'decimal', placeholder: '0,00' });
  const account = h('select', null, d.accounts.map(a => h('option', { value: a.id }, a.name)));
  const cp = h('input', { placeholder: 'Bijv. Markt, Bakker' });
  const desc = h('input', { placeholder: 'Optioneel' });
  let cat = '';
  const catSel = categorySelect('', v => { cat = v; });
  const err = h('div', { class: 'alert hidden' });
  const submit = () => {
    const cents = parseAmount(amount.value);
    if (!date.value || isNaN(cents) || cents === 0) { err.textContent = 'Vul een datum en een geldig bedrag in.'; err.classList.remove('hidden'); return; }
    const tx = {
      id: uid('t'), date: date.value, amount: type.value === 'out' ? -Math.abs(cents) : Math.abs(cents),
      accountId: account.value, counterparty: cp.value.trim(), counterIban: '', description: desc.value.trim(),
      categoryId: cat || null, categorySource: cat ? 'manual' : null, shared: null, source: 'manual',
    };
    if (!tx.categoryId) { tx.categoryId = categorize(d, tx); tx.categorySource = tx.categoryId ? 'rule' : null; }
    d.transactions.push(tx);
    state.tx.adding = false;
    markDirty();
    toast('Transactie toegevoegd.');
  };
  return h('section', { class: 'card' },
    h('h3', null, 'Transactie toevoegen'),
    err,
    h('div', { class: 'form-grid' },
      h('label', null, 'Datum', date),
      h('label', null, 'Soort', type),
      h('label', null, 'Bedrag (€)', amount),
      h('label', null, 'Rekening', account),
      h('label', null, 'Tegenpartij', cp),
      h('label', null, 'Omschrijving', desc),
      h('label', null, 'Categorie', catSel)),
    h('button', { class: 'btn primary', onclick: submit }, 'Toevoegen'));
}

// ---------------------------------------------------------------- importeren

async function chooseImportFiles() {
  let files;
  try { files = await pickFile('.csv,.tab,.txt,text/csv,text/plain', true); } catch { return; }
  const parsed = [];
  for (const file of files) {
    try {
      const text = await readBankFileText(file);
      const res = parseBankFile(text, file.name);
      parsed.push({ name: file.name, ...res, rows: assignImportKeys(res.rows) });
    } catch (e) {
      parsed.push({ name: file.name, error: e.message, rows: [] });
    }
  }
  const unknown = new Map();
  for (const p of parsed) for (const r of p.rows) {
    if (r.iban && !findAccountByIban(state.data, r.iban) && !unknown.has(r.iban)) {
      unknown.set(r.iban, { name: `${p.bank} ${r.iban.slice(-4)}`, owner: state.data.persons[0].id });
    }
  }
  state.importPending = { files: parsed, unknown };
  rerender();
}

/** Bankexports zijn soms Windows-1252 i.p.v. UTF-8. */
async function readBankFileText(file) {
  const buf = await file.arrayBuffer();
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder('windows-1252').decode(buf);
  }
}

function commitImport() {
  const d = state.data;
  const pending = state.importPending;
  for (const [iban, info] of pending.unknown) {
    d.accounts.push({ id: uid('a'), name: info.name.trim() || iban, iban, owner: info.owner });
  }
  const existing = new Set(d.transactions.map(t => t.importKey).filter(Boolean));
  let added = 0, dup = 0;
  for (const f of pending.files) for (const r of f.rows) {
    if (existing.has(r.importKey)) { dup++; continue; }
    const acc = findAccountByIban(d, r.iban);
    if (!acc) continue;
    const tx = {
      id: uid('t'), date: r.date, amount: r.amount, accountId: acc.id, counterparty: r.counterparty,
      counterIban: r.counterIban, description: r.description, categoryId: null, categorySource: null,
      shared: null, source: 'csv', importKey: r.importKey,
    };
    tx.categoryId = categorize(d, tx);
    tx.categorySource = tx.categoryId ? 'rule' : null;
    d.transactions.push(tx);
    existing.add(r.importKey);
    added++;
  }
  // Nieuwe rekeningen kunnen eerdere transacties tot overboeking maken
  applyRules(d);
  state.importPending = null;
  markDirty();
  const latest = d.transactions.reduce((m, t) => (t.date > m ? t.date : m), '');
  if (latest) state.period = latest.slice(0, 7);
  toast(`${added} transacties geïmporteerd${dup ? `, ${dup} dubbele overgeslagen` : ''}. Vergeet niet op te slaan.`);
}

function renderImport() {
  const pending = state.importPending;
  if (!pending) {
    return h('div', { class: 'stack' },
      h('section', { class: 'card' },
        h('h3', null, 'Bankexport importeren'),
        h('p', null, 'Download een export uit je internetbankieren en kies het bestand hier. Overlappende periodes zijn geen probleem: dubbele transacties worden herkend en overgeslagen.'),
        h('button', { class: 'btn primary', onclick: chooseImportFiles }, 'Kies bestand(en)')),
      h('div', { class: 'cols' },
        h('section', { class: 'card' },
          h('h4', null, 'ING'),
          h('ol', null,
            h('li', null, 'Mijn ING → Betaalrekening → Af- en bijschrijvingen downloaden'),
            h('li', null, 'Kies een periode en formaat "Kommagescheiden CSV" (puntkomma kan ook)'),
            h('li', null, 'Importeer het .csv-bestand'))),
        h('section', { class: 'card' },
          h('h4', null, 'ABN AMRO'),
          h('ol', null,
            h('li', null, 'Internet Bankieren → Rekening → Downloaden mutaties'),
            h('li', null, 'Kies formaat "TXT" (tab-gescheiden)'),
            h('li', null, 'Importeer het .TAB/.txt-bestand')))),
      h('p', { class: 'fine' }, 'Het bestand wordt alleen in deze browser gelezen en niet verstuurd. Verwijder de export daarna uit je Downloads-map.'));
  }

  const existing = new Set(state.data.transactions.map(t => t.importKey).filter(Boolean));
  const counts = pending.files.map(f => {
    const dup = f.rows.filter(r => existing.has(r.importKey)).length;
    return { ...f, dup, fresh: f.rows.length - dup };
  });
  const totalFresh = counts.reduce((s, c) => s + c.fresh, 0);
  const ownerOptions = owner => [
    ...state.data.persons.map(p => h('option', { value: p.id, selected: owner === p.id }, p.name)),
    h('option', { value: 'joint', selected: owner === 'joint' }, 'Gezamenlijk'),
  ];

  return h('div', { class: 'stack' },
    h('section', { class: 'card' },
      h('h3', null, 'Controleren'),
      h('table', { class: 'simple' },
        h('thead', null, h('tr', null, h('th', null, 'Bestand'), h('th', null, 'Bank'), h('th', { class: 'num' }, 'Nieuw'), h('th', { class: 'num' }, 'Dubbel'))),
        h('tbody', null, counts.map(c => h('tr', null,
          h('td', null, c.name, c.error ? h('div', { class: 'fine warn' }, c.error) : null,
            c.errors && c.errors.length ? h('div', { class: 'fine warn' }, `${c.errors.length} regel(s) overgeslagen`) : null),
          h('td', null, c.bank || '–'),
          h('td', { class: 'num' }, c.fresh),
          h('td', { class: 'num' }, c.dup)))))),
    pending.unknown.size ? h('section', { class: 'card' },
      h('h3', null, 'Nieuwe rekeningen'),
      h('p', { class: 'muted' }, 'Geef elke rekening een naam en zeg van wie hij is. "Gezamenlijk" bepaalt wat in de verdeling meetelt.'),
      [...pending.unknown.entries()].map(([iban, info]) => h('div', { class: 'form-grid acc' },
        h('label', null, 'IBAN', h('input', { value: iban, disabled: true })),
        h('label', null, 'Naam', h('input', { value: info.name, oninput: e => { info.name = e.target.value; } })),
        h('label', null, 'Van', h('select', { onchange: e => { info.owner = e.target.value; } }, ownerOptions(info.owner)))))) : null,
    h('div', { class: 'row' },
      h('button', { class: 'btn primary', onclick: commitImport, disabled: totalFresh === 0 && pending.unknown.size === 0 }, `${totalFresh} transacties importeren`),
      h('button', { class: 'btn ghost', onclick: () => { state.importPending = null; rerender(); } }, 'Annuleren')));
}

// ---------------------------------------------------------------- instellingen

function renderSettings() {
  const d = state.data;
  return h('div', { class: 'stack' },
    h('section', { class: 'card' },
      h('h3', null, 'Personen en netto-inkomen'),
      h('p', { class: 'muted' }, 'Het netto maandinkomen bepaalt de verdeelsleutel voor gezamenlijke kosten.'),
      d.persons.map(p => h('div', { class: 'form-grid two' },
        h('label', null, 'Naam', h('input', { value: p.name, onchange: e => change(() => { p.name = e.target.value.trim() || p.name; }) })),
        h('label', null, 'Netto per maand (€)', h('input', {
          inputmode: 'decimal', value: p.netIncome ? (p.netIncome / 100).toLocaleString('nl-NL') : '',
          placeholder: '0',
          onchange: e => change(() => { const c = parseAmount(e.target.value || '0'); p.netIncome = isNaN(c) ? 0 : Math.max(0, c); }),
        }))))),
    renderAccountsSettings(),
    renderCategorySettings(),
    renderRuleSettings(),
    renderSecuritySettings());
}

function renderAccountsSettings() {
  const d = state.data;
  const ownerSel = (value, on) => h('select', { onchange: e => on(e.target.value) },
    d.persons.map(p => h('option', { value: p.id, selected: value === p.id }, p.name)),
    h('option', { value: 'joint', selected: value === 'joint' }, 'Gezamenlijk'));
  return h('section', { class: 'card' },
    h('h3', null, 'Rekeningen'),
    h('p', { class: 'muted' }, 'Rekeningen worden ook automatisch aangemaakt bij import. Voeg ook spaarrekeningen toe: overboekingen daarheen tellen dan niet als uitgave.'),
    d.accounts.length === 0 ? h('p', { class: 'muted' }, 'Nog geen rekeningen.') : null,
    d.accounts.map(a => h('div', { class: 'form-grid acc' },
      h('label', null, 'Naam', h('input', { value: a.name, onchange: e => change(() => { a.name = e.target.value.trim() || a.name; }) })),
      h('label', null, 'IBAN', h('input', { value: a.iban, onchange: e => change(() => { a.iban = normIban(e.target.value); applyRules(d); }) })),
      h('label', null, 'Van', ownerSel(a.owner, v => change(() => { a.owner = v; }))),
      h('button', {
        class: 'icon-btn', title: 'Verwijderen', 'aria-label': 'Rekening verwijderen',
        onclick: () => {
          const n = d.transactions.filter(t => t.accountId === a.id).length;
          if (!confirm(n ? `Rekening "${a.name}" en de ${n} transacties erop verwijderen?` : `Rekening "${a.name}" verwijderen?`)) return;
          change(() => {
            d.transactions = d.transactions.filter(t => t.accountId !== a.id);
            d.accounts.splice(d.accounts.indexOf(a), 1);
          });
        },
      }, '×'))),
    h('button', { class: 'btn', onclick: () => change(() => d.accounts.push({ id: uid('a'), name: 'Nieuwe rekening', iban: '', owner: 'joint' })) }, '+ Rekening'));
}

function renderCategorySettings() {
  const d = state.data;
  return h('section', { class: 'card' },
    h('h3', null, 'Categorieën'),
    h('div', { class: 'cat-list' }, d.categories.map(c => h('div', { class: 'form-grid cat' },
      h('span', { class: 'swatch', style: { background: catColor(c.id) } }),
      h('input', { value: c.name, 'aria-label': 'Naam', onchange: e => change(() => { c.name = e.target.value.trim() || c.name; }) }),
      h('select', { 'aria-label': 'Soort', onchange: e => change(() => { c.kind = e.target.value; }) },
        Object.entries(KIND_LABELS).map(([k, l]) => h('option', { value: k, selected: c.kind === k }, l))),
      h('button', {
        class: 'icon-btn', title: 'Verwijderen', 'aria-label': 'Categorie verwijderen',
        onclick: () => {
          const n = d.transactions.filter(t => t.categoryId === c.id).length;
          if (!confirm(`Categorie "${c.name}" verwijderen?${n ? ` ${n} transacties worden ongecategoriseerd.` : ''}`)) return;
          change(() => {
            d.transactions.forEach(t => { if (t.categoryId === c.id) { t.categoryId = null; t.categorySource = null; } });
            d.rules = d.rules.filter(r => r.categoryId !== c.id);
            d.categories.splice(d.categories.indexOf(c), 1);
          });
        },
      }, '×')))),
    h('button', { class: 'btn', onclick: () => change(() => d.categories.push({ id: uid('cat'), name: 'Nieuwe categorie', kind: 'expense' })) }, '+ Categorie'));
}

function renderRuleSettings() {
  const d = state.data;
  const fieldLabels = { any: 'Naam of omschrijving', counterparty: 'Tegenpartij', description: 'Omschrijving' };
  const rules = [...d.rules].reverse(); // nieuwste (zwaarst wegende) bovenaan
  return h('section', { class: 'card' },
    h('div', { class: 'card-head' },
      h('h3', null, `Regels (${d.rules.length})`),
      h('button', { class: 'btn sm', onclick: () => { const n = applyRules(d); markDirty(); toast(`${n} transacties bijgewerkt.`); } }, 'Opnieuw toepassen')),
    h('p', { class: 'muted' }, 'Een regel matcht op het begin van een woord, ongeacht hoofdletters. Bovenste regels winnen. Handmatig gekozen categorieën worden nooit overschreven.'),
    h('details', null,
      h('summary', null, 'Regels tonen'),
      h('div', { class: 'rule-list' }, rules.map(r => h('div', { class: 'form-grid rule' },
        h('input', { value: r.pattern, 'aria-label': 'Patroon', onchange: e => change(() => { r.pattern = e.target.value.toLowerCase(); }) }),
        h('select', { 'aria-label': 'Veld', onchange: e => change(() => { r.field = e.target.value; }) },
          Object.entries(fieldLabels).map(([k, l]) => h('option', { value: k, selected: r.field === k }, l))),
        categorySelect(r.categoryId, v => change(() => { if (v) r.categoryId = v; }), { includeNone: false }),
        h('button', { class: 'icon-btn', title: 'Verwijderen', 'aria-label': 'Regel verwijderen', onclick: () => change(() => { d.rules.splice(d.rules.indexOf(r), 1); }) }, '×'))))),
    h('button', { class: 'btn', onclick: () => change(() => d.rules.push({ id: uid('r'), pattern: 'nieuw patroon', field: 'any', categoryId: d.categories[0].id })) }, '+ Regel'));
}

function renderSecuritySettings() {
  const d = state.data;
  const pw1 = h('input', { type: 'password', autocomplete: 'new-password' });
  const pw2 = h('input', { type: 'password', autocomplete: 'new-password' });
  const changePw = async () => {
    if (state.demo) return toast('Niet beschikbaar met voorbeelddata.');
    if (pw1.value.length < 12) return toast('Minimaal 12 tekens.');
    if (pw1.value !== pw2.value) return toast('De wachtwoorden zijn niet gelijk.');
    const salt = newSalt();
    state.session = { key: await deriveKey(pw1.value, salt, DEFAULT_ITERATIONS), salt, iterations: DEFAULT_ITERATIONS };
    markDirty();
    await save();
    toast('Wachtwoord gewijzigd en opgeslagen. Laat je partner het nieuwe wachtwoord gebruiken.');
  };
  return h('section', { class: 'card' },
    h('h3', null, 'Beveiliging'),
    h('div', { class: 'form-grid two' },
      h('label', null, 'Automatisch vergrendelen na (minuten, 0 = uit)', h('input', {
        type: 'number', min: '0', max: '240', value: d.settings.autoLockMinutes,
        onchange: e => change(() => { d.settings.autoLockMinutes = Math.max(0, Math.min(240, Number(e.target.value) || 0)); }),
      }))),
    h('h4', null, 'Wachtwoord wijzigen'),
    h('div', { class: 'form-grid two' }, h('label', null, 'Nieuw wachtwoord', pw1), h('label', null, 'Herhaal', pw2)),
    h('button', { class: 'btn', onclick: changePw }, 'Wijzigen en opslaan'));
}

// ---------------------------------------------------------------- start

(async () => {
  state.unlock.lastHandle = await getLastHandle();
  rerender();
})();
