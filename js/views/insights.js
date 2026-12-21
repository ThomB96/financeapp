// Overzicht-panelen: wat viel op, wat komt eraan, en een vraag aan Claude.
import { h, fmtMoney, fmtDateShort, weekday, addDays, shiftMonth, daysBetween } from '../util.js';
import { summarize, incomeRatios } from '../finance.js';
import { upcoming, CADENCES } from '../recurring.js';
import { aiReady, askQuestion } from '../ai.js';
import { netWorthOn } from '../networth.js';
import { state, add, change, go, panel, analysis, catName, ownerDot, rerender } from '../ui.js';

const GLYPH = { alert: '!', warn: '!', good: '✓', info: 'i' };

export function insightCard(i) {
  return h('article', { class: 'insight sev-' + i.severity },
    h('span', { class: 'insight-glyph', 'aria-hidden': 'true' }, GLYPH[i.severity]),
    h('div', { class: 'insight-body' },
      h('h3', null, i.title),
      i.body ? h('p', null, i.body) : null,
      i.action ? h('button', {
        class: 'link-btn insight-act',
        onclick: () => go(i.action.view, { filter: i.action.filter, period: i.action.period }),
      }, i.action.label) : null),
    h('button', {
      class: 'icon-btn dismiss', title: 'Niet meer tonen', 'aria-label': 'Inzicht verbergen',
      onclick: () => change(() => { state.data.dismissed[i.id] = true; }),
    }, '×'));
}

export function renderInsightsPanel() {
  const { insights } = analysis();
  const all = state.showAllInsights;
  const shown = all ? insights : insights.slice(0, 4);
  const p = panel('insights', 'Opgevallen', insights.length ? null : 'De app kijkt mee met jullie uitgaven, vaste lasten en saldi.');
  if (!insights.length) {
    add(p, h('p', { class: 'calm' }, 'Niets bijzonders. Alles loopt zoals verwacht.'));
    return p;
  }
  add(p, h('div', { class: 'insight-list' }, shown.map(insightCard)));
  if (insights.length > 4) {
    add(p, h('button', { class: 'btn sm ghost', onclick: () => { state.showAllInsights = !all; rerender(); } },
      all ? 'Minder tonen' : `Alle ${insights.length} tonen`));
  }
  const hidden = Object.keys(state.data.dismissed || {}).length;
  if (hidden && all) {
    add(p, h('button', { class: 'link-btn fine', onclick: () => change(() => { state.data.dismissed = {}; }) }, `${hidden} verborgen inzicht${hidden === 1 ? '' : 'en'} weer tonen`));
  }
  return p;
}

/** Wat komt er de komende twee weken binnen en gaat er af. */
export function renderUpcomingPanel() {
  const a = analysis();
  const list = upcoming(a.recurring, a.asOf, addDays(a.asOf, 14)).filter(e => e.item.kind !== 'transfer');
  const p = panel('upcoming', 'Binnenkort', 'Verwachte vaste posten, komende 14 dagen');
  if (!list.length) {
    add(p, h('p', { class: 'muted' }, 'Geen vaste posten verwacht. Na een paar maanden importeren herkent de app jullie vaste lasten vanzelf.'));
    return p;
  }
  const inSum = list.filter(e => e.amount > 0).reduce((s, e) => s + e.amount, 0);
  const outSum = list.filter(e => e.amount < 0).reduce((s, e) => s - e.amount, 0);
  add(p,
    h('ul', { class: 'agenda' }, list.slice(0, 8).map(e => {
      const acc = state.data.accounts.find(x => x.id === e.item.accountId);
      const days = daysBetween(a.asOf, e.date);
      return h('li', { class: e.overdue ? 'late' : '' },
        h('span', { class: 'ag-date' }, h('b', null, fmtDateShort(e.date).split(' ')[0]), h('small', null, e.overdue ? 'te laat' : days === 0 ? 'vandaag' : weekday(e.date))),
        h('span', { class: 'ag-name' }, acc ? ownerDot(acc.owner) : null, e.item.name),
        h('span', { class: 'ag-amt num ' + (e.amount > 0 ? 'pos' : '') }, fmtMoney(e.amount)));
    })),
    h('div', { class: 'agenda-sum' },
      h('span', null, 'Binnen ', h('strong', { class: 'num pos' }, fmtMoney(inSum))),
      h('span', null, 'Af ', h('strong', { class: 'num' }, fmtMoney(-outSum))),
      h('button', { class: 'link-btn', onclick: () => go('forecast') }, 'Hele vooruitblik')));
  return p;
}

// ---- vraag het Claude -------------------------------------------------------------

const euro = c => Math.round(c) / 100;

/** Geaggregeerde cijfers voor Claude: geen transacties, geen IBAN's, geen namen. */
export function buildAiContext(data, asOf, recurring, goals) {
  const end = asOf.slice(0, 7);
  const alias = { [data.persons[0].id]: 'Partner A', [data.persons[1].id]: 'Partner B', joint: 'Gezamenlijk' };
  const months = [];
  for (let i = 11; i >= 0; i--) {
    const p = shiftMonth(end, -i);
    const s = summarize(data, p);
    if (!s.income && !s.expense) continue;
    months.push({
      maand: p + (i === 0 ? ' (loopt nog)' : ''),
      inkomen: euro(s.income), uitgaven: euro(s.expense),
      categorieen: Object.fromEntries(s.categories.map(c => [catName(c.categoryId), euro(c.amount)])),
    });
  }
  const r = incomeRatios(data);
  const nw = netWorthOn(data, asOf);
  return {
    vandaag: asOf,
    maanden: months,
    budgetten: Object.fromEntries(Object.entries(data.budgets || {}).map(([id, v]) => [catName(id), euro(v)])),
    vasteLastenEnInkomsten: recurring.filter(x => x.active && x.kind !== 'transfer').slice(0, 30).map(x => ({
      naam: x.kind === 'income' ? 'Inkomen' : x.name, bedrag: euro(x.expected), frequentie: CADENCES[x.cadence].label,
      categorie: catName(x.categoryId), soort: x.kind === 'income' ? 'inkomen' : 'uitgave',
    })),
    spaardoelen: goals.map(g => ({ doel: g.goal.name, streef: euro(g.goal.target), gespaard: euro(g.progress), deadline: g.goal.deadline || null })),
    inkomensverhouding: Object.fromEntries(data.persons.map(p => [alias[p.id], `${Math.round(r[p.id] * 100)}%`])),
    vermogen: nw.accounts.length || nw.assets.length ? euro(nw.total) : null,
  };
}

const EXAMPLES = ['Waar kunnen we het makkelijkst op besparen?', 'Hoe verhouden onze vaste lasten zich tot ons inkomen?', 'Wat valt op als je dit jaar vergelijkt met vorig jaar?'];

export function renderAskPanel() {
  const d = state.data;
  if (!aiReady(d)) return null;
  const s = state.ask;
  const input = h('input', { type: 'text', value: s.q, placeholder: 'Stel een vraag over jullie geldzaken…', 'aria-label': 'Vraag aan Claude' });
  const submit = async (q) => {
    q = (q || input.value).trim();
    if (!q || s.busy) return;
    Object.assign(s, { q, busy: true, error: '', answer: '' });
    rerender();
    try {
      const a = analysis();
      s.answer = await askQuestion(d, buildAiContext(d, a.asOf, a.recurring, a.goals), q);
    } catch (e) { s.error = e.message; }
    s.busy = false;
    rerender();
  };
  input.addEventListener('keydown', e => { if (e.key === 'Enter') submit(); });
  return panel('ask', 'Vraag het Claude', 'Claude krijgt alleen totalen per maand en categorie, geen transacties of namen.',
    h('div', { class: 'ask-row' }, input, h('button', { class: 'btn primary', onclick: () => submit(), disabled: s.busy }, s.busy ? 'Denkt na…' : 'Vraag')),
    !s.answer && !s.busy ? h('div', { class: 'ask-examples' }, EXAMPLES.map(q => h('button', { class: 'chip-btn', onclick: () => submit(q) }, q))) : null,
    s.error ? h('div', { class: 'alert' }, s.error) : null,
    s.answer ? h('div', { class: 'ask-answer' }, s.answer.replace(/\*\*|__|^#+\s*/gm, '').split(/\n{2,}/).map(par => h('p', null, par))) : null);
}
