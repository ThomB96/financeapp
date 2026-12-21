// Budgetten: per categorie wat er mag, wat er al uit is en waar je uitkomt.
import { h, fmtMoney, fmtMoneyRound, fmtPeriod, parseAmount } from '../util.js';
import { budgetStatus, suggestAllBudgets, suggestBudget } from '../budget.js';
import { state, add, change, go, panel, analysis, catName, catColor, catDot, monthPicker, rerender, toast } from '../ui.js';

const STATUS = {
  ok: ['Op schema', 'ok'],
  risk: ['Loopt uit', 'risk'],
  over: ['Over budget', 'over'],
};

function euroInput(cents, onchange, label) {
  return h('input', {
    class: 'euro', inputmode: 'decimal', 'aria-label': label,
    value: cents ? (cents / 100).toLocaleString('nl-NL') : '',
    placeholder: '0',
    onchange: e => { const c = parseAmount(e.target.value || '0'); onchange(Number.isNaN(c) ? 0 : Math.max(0, c)); },
  });
}

export function renderBudget() {
  const d = state.data;
  const a = analysis();
  const p = state.budgetPeriod;
  const st = p === a.asOf.slice(0, 7) ? a.budget : budgetStatus(d, p, a.asOf, a.recurring);
  const hasBudgets = Object.values(d.budgets).some(Boolean);

  const head = h('div', { class: 'toolbar' },
    monthPicker(() => state.budgetPeriod, v => { state.budgetPeriod = v; rerender(); }),
    hasBudgets ? h('button', {
      class: 'btn sm', onclick: () => {
        const sug = suggestAllBudgets(d, a.asOf.slice(0, 7));
        change(() => { for (const [k, v] of Object.entries(sug)) if (!d.budgets[k]) d.budgets[k] = v; });
      },
    }, 'Ontbrekende voorstellen') : null);

  if (!hasBudgets) {
    const sug = suggestAllBudgets(d, a.asOf.slice(0, 7));
    const n = Object.keys(sug).length;
    return h('div', { class: 'stack' }, head,
      h('section', { class: 'panel budget-intro' },
        h('h2', null, 'Budgetten in één klik'),
        h('p', null, n
          ? `De app kan voor ${n} categorieën een budget voorstellen: wat jullie de afgelopen zes maanden doorgaans uitgaven, naar boven afgerond. Een uitschieter zoals een vakantiemaand telt daarbij niet zwaar mee. Daarna pas je ze aan.`
          : 'Na een paar maanden aan transacties kan de app budgetten voorstellen. Je kunt ze ook zelf instellen bij elke categorie hieronder.'),
        n ? h('button', { class: 'btn primary', onclick: () => change(() => { d.budgets = sug; }) }, `${n} budgetten voorstellen`) : null),
      renderUnbudgeted(st, a));
  }

  const t = st.total;
  const left = t.budget - t.spent;
  let line;
  if (!st.isCurrent) line = left >= 0 ? `${fmtMoneyRound(left)} onder budget gebleven` : `${fmtMoneyRound(-left)} over budget`;
  else if (left < 0) line = `${fmtMoneyRound(-left)} over budget`;
  else line = `Nog ${fmtMoneyRound(left)} binnen budget`;

  return h('div', { class: 'stack' }, head,
    h('section', { class: 'panel budget-sum' },
      h('h1', { class: 'big-line' }, line),
      h('dl', { class: 'facts light' },
        h('div', null, h('dt', null, 'Budget'), h('dd', { class: 'num' }, fmtMoney(t.budget))),
        h('div', null, h('dt', null, 'Uitgegeven'), h('dd', { class: 'num' }, fmtMoney(t.spent))),
        st.isCurrent ? h('div', null, h('dt', null, 'Verwacht aan het eind'), h('dd', { class: 'num' + (t.projected > t.budget ? ' bad' : '') }, fmtMoney(t.projected))) : null,
        st.isCurrent && st.daysLeft > 0 ? h('div', null, h('dt', null, 'Per dag nog te besteden'), h('dd', { class: 'num' }, fmtMoney(t.perDayLeft))) : null),
      st.isCurrent ? h('p', { class: 'fine' }, `Dag ${st.day} van ${st.dim}. "Verwacht" telt de vaste lasten die nog komen op bij jullie uitgaventempo, aan het begin van de maand gemengd met eerdere maanden.`) : null),
    panel('budget-list', `Budgetten ${fmtPeriod(p)}`, null,
      h('div', { class: 'brows' }, st.rows.map(r => renderBudgetRow(r, st)))),
    renderUnbudgeted(st, a));
}

function renderBudgetRow(r, st) {
  const d = state.data;
  const scale = Math.max(r.budget, r.projected, r.spent) || 1;
  const pct = v => Math.min(100, (v / scale) * 100);
  const [label, cls] = STATUS[r.status];
  let note;
  if (r.status === 'over') note = `${fmtMoney(r.spent - r.budget)} meer dan gepland`;
  else if (st.isCurrent && r.status === 'risk') note = `Verwacht ${fmtMoney(r.projected)}; hooguit ${fmtMoney(r.perDayLeft)} per dag om binnen te blijven`;
  else if (st.isCurrent) note = `Nog ${fmtMoney(r.left)}${r.fixedLeft ? `, waarvan ${fmtMoney(r.fixedLeft)} al vast gepland` : ''}`;
  else note = `${fmtMoney(r.left)} over`;
  return h('div', { class: 'brow' },
    h('div', { class: 'brow-head' },
      h('button', { class: 'brow-name', onclick: () => go('transactions', { filter: { period: state.budgetPeriod, category: r.categoryId } }) }, catDot(r.categoryId), catName(r.categoryId)),
      h('span', { class: 'status ' + cls }, label),
      h('span', { class: 'brow-amt num' }, fmtMoney(r.spent), h('span', { class: 'muted' }, ' van ')),
      h('label', { class: 'brow-budget' }, euroInput(r.budget, v => change(() => { if (v) d.budgets[r.categoryId] = v; else delete d.budgets[r.categoryId]; }), `Budget ${catName(r.categoryId)}`))),
    h('div', { class: 'btrack', title: `Uitgegeven ${fmtMoney(r.spent)}, verwacht ${fmtMoney(r.projected)}, budget ${fmtMoney(r.budget)}` },
      st.isCurrent && r.projected > r.spent ? h('span', { class: 'bproj', style: { width: pct(r.projected) + '%', background: catColor(r.categoryId) } }) : null,
      h('span', { class: 'bfill ' + cls, style: { width: pct(r.spent) + '%', background: catColor(r.categoryId) } }),
      st.isCurrent ? h('span', { class: 'bpace', style: { left: pct(r.pace) + '%' }, title: `Op schema zou zijn: ${fmtMoney(r.pace)}` }) : null,
      h('span', { class: 'bmark', style: { left: pct(r.budget) + '%' } })),
    h('p', { class: 'brow-note' }, note));
}

function renderUnbudgeted(st, a) {
  const d = state.data;
  if (!st.unbudgeted.length) return null;
  return panel('unbudgeted', 'Zonder budget', `Uitgaven in ${fmtPeriod(state.budgetPeriod)} in categorieën zonder budget`,
    h('div', { class: 'ub-list' }, st.unbudgeted.map(u => {
      const sug = suggestBudget(d, u.categoryId, a.asOf.slice(0, 7));
      return h('div', { class: 'ub' },
        h('span', { class: 'ub-name' }, catDot(u.categoryId), catName(u.categoryId)),
        h('span', { class: 'num' }, fmtMoney(u.amount)),
        h('button', {
          class: 'btn sm', onclick: () => {
            const v = sug || Math.ceil(u.amount / 1000) * 1000;
            change(() => { d.budgets[u.categoryId] = v; });
            toast(`Budget ${catName(u.categoryId)}: ${fmtMoney(v)} per maand. Pas het gerust aan.`);
          },
        }, sug ? `Budget ${fmtMoneyRound(sug)}` : '+ Budget'));
    })));
}
