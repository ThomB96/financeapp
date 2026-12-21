// Samen de maand afsluiten: een vast ritueel van vijf stappen.
import { h, fmtMoney, fmtMoneyRound, fmtPct, fmtPeriod, fmtDateShort, monthEnd, shiftMonth, uid, todayIso, daysBetween } from '../util.js';
import { summarize, computeSplit, openBalance, categoryAverages } from '../finance.js';
import { budgetStatus } from '../budget.js';
import { aiReady, askQuestion } from '../ai.js';
import { state, add, change, go, panel, analysis, catName, catDot, ownerDot, monthPicker, rerender, toast } from '../ui.js';
import { buildAiContext } from './insights.js';

function defaultPeriod(asOf) {
  // In de eerste tien dagen sluit je meestal de vorige maand af.
  return Number(asOf.slice(8, 10)) <= 10 ? shiftMonth(asOf.slice(0, 7), -1) : asOf.slice(0, 7);
}

function step(n, title, done, ...body) {
  return h('li', { class: 'cstep' + (done ? ' done' : '') },
    h('span', { class: 'cstep-n', 'aria-hidden': 'true' }, done ? '✓' : String(n)),
    add(h('div', { class: 'cstep-body' }, h('h3', null, title)), ...body));
}

export function renderClose() {
  const d = state.data;
  const a = analysis();
  const p = state.closePeriod || defaultPeriod(a.asOf);
  const end = monthEnd(p);
  const closed = d.closes[p];
  const isCurrent = p === a.asOf.slice(0, 7);

  // 1. Import compleet?
  const accStatus = d.accounts.map(acc => {
    const last = d.transactions.filter(t => t.accountId === acc.id).reduce((m, t) => (t.date > m ? t.date : m), '');
    const ok = last && (last >= end || (isCurrent && daysBetween(last, a.asOf) <= 3));
    return { acc, last, ok };
  });
  const importsOk = accStatus.length > 0 && accStatus.every(x => x.ok || x.acc.kind === 'savings');

  // 2. Categorieën
  const uncat = d.transactions.filter(t => t.date.startsWith(p) && !t.categoryId).length;

  // 3. Wat viel op
  const s = summarize(d, p);
  const avg = categoryAverages(d, p, 3);
  const changes = s.categories.filter(c => c.categoryId).map(c => ({ ...c, diff: c.amount - (avg.get(c.categoryId) || 0) }))
    .filter(c => Math.abs(c.diff) >= 2500).sort((x, y) => Math.abs(y.diff) - Math.abs(x.diff)).slice(0, 4);
  const bs = budgetStatus(d, p, a.asOf, a.recurring);
  const overBudget = bs.rows.filter(r => r.status === 'over');

  // 4. Verrekenen
  const split = computeSplit(d, p);
  const open = openBalance(d, p);
  const [p1, p2] = d.persons;
  const settledHere = d.settlements.filter(x => x.period === p);
  const balanced = Math.abs(open) < 500;

  const note = h('textarea', { rows: 3, placeholder: 'Bijv. afspraken voor volgende maand, of waarom iets uitschoot', 'aria-label': 'Notitie bij deze maand' });
  note.value = closed?.note || '';

  const ai = state.closeAi && state.closeAi.p === p ? state.closeAi : null;
  const summarizeAi = async () => {
    state.closeAi = { p, busy: true, text: '', error: '' };
    rerender();
    try {
      state.closeAi.text = await askQuestion(d, buildAiContext(d, a.asOf, a.recurring, a.goals),
        `Vat ${fmtPeriod(p)} samen voor ons maandoverleg: wat ging goed, wat viel op ten opzichte van eerdere maanden, en één concrete tip voor volgende maand.`);
    } catch (e) { state.closeAi.error = e.message; }
    state.closeAi.busy = false;
    rerender();
  };

  return h('div', { class: 'stack' },
    h('div', { class: 'toolbar' },
      monthPicker(() => p, v => { state.closePeriod = v; rerender(); }),
      closed ? h('span', { class: 'status good' }, `Afgesloten op ${fmtDateShort(closed.closedAt)}`) : null),
    h('section', { class: 'panel close-intro' },
      h('h1', { class: 'big-line' }, `${fmtPeriod(p)} samen afsluiten`),
      h('p', { class: 'muted' }, 'Een kwartiertje per maand: controleren, bespreken, verrekenen. Daarna klopt alles weer en weet je allebei waar jullie staan.')),
    h('ol', { class: 'csteps' },
      step(1, 'Alles geïmporteerd?', importsOk,
        h('ul', { class: 'clist' }, accStatus.map(x => h('li', { class: x.ok ? 'ok' : '' },
          ownerDot(x.acc.owner), x.acc.name, h('span', { class: 'muted' }, x.last ? ` t/m ${fmtDateShort(x.last)}` : ' nog niets'),
          !x.ok && x.acc.kind !== 'savings' ? h('span', { class: 'chip warn' }, 'export nodig') : null))),
        !importsOk ? h('button', { class: 'btn sm', onclick: () => go('import') }, 'Importeren') : null),
      step(2, 'Alles gecategoriseerd?', uncat === 0,
        uncat ? h('p', null, `${uncat} transactie${uncat === 1 ? '' : 's'} zonder categorie.`) : h('p', { class: 'muted' }, 'Alles heeft een categorie.'),
        uncat ? h('button', { class: 'btn sm', onclick: () => go('transactions', { filter: { period: p, category: '__none' } }) }, 'Nu categoriseren') : null),
      step(3, 'Wat viel op?', false,
        h('dl', { class: 'facts light' },
          h('div', null, h('dt', null, 'Inkomsten'), h('dd', { class: 'num' }, fmtMoney(s.income))),
          h('div', null, h('dt', null, 'Uitgaven'), h('dd', { class: 'num' }, fmtMoney(s.expense))),
          h('div', null, h('dt', null, s.net >= 0 ? 'Over' : 'Tekort'), h('dd', { class: 'num' + (s.net < 0 ? ' bad' : '') }, fmtMoney(Math.abs(s.net)))),
          h('div', null, h('dt', null, 'Spaarquote'), h('dd', { class: 'num' }, fmtPct(s.savingsRate)))),
        changes.length ? h('ul', { class: 'clist' }, changes.map(c => h('li', null, catDot(c.categoryId), catName(c.categoryId),
          h('span', { class: 'delta ' + (c.diff > 0 ? 'up' : 'down') }, `${c.diff > 0 ? '+' : '−'}${fmtMoney(Math.abs(c.diff))}`),
          h('span', { class: 'muted' }, ' t.o.v. gemiddeld')))) : h('p', { class: 'muted' }, 'Geen grote verschillen met de maanden ervoor.'),
        overBudget.length ? h('p', { class: 'warn' }, `Over budget: ${overBudget.map(r => `${catName(r.categoryId)} (+${fmtMoney(r.spent - r.budget)})`).join(', ')}.`) : null,
        aiReady(d) ? h('div', { class: 'close-ai' },
          !ai ? h('button', { class: 'btn sm', onclick: summarizeAi }, 'Laat Claude de maand samenvatten') : null,
          ai?.busy ? h('p', { class: 'muted' }, 'Claude vat de maand samen…') : null,
          ai?.error ? h('div', { class: 'alert' }, ai.error) : null,
          ai?.text ? h('div', { class: 'ask-answer' }, ai.text.replace(/\*\*|__|^#+\s*/gm, '').split(/\n{2,}/).map(par => h('p', null, par))) : null) : null),
      step(4, 'Verrekenen', balanced,
        split.totalContribution ? h('p', null,
          `Deze maand droeg ${p1.name} ${fmtMoney(split.persons[0].contribution)} bij en ${p2.name} ${fmtMoney(split.persons[1].contribution)}. `,
          `Naar rato zou dat ${fmtMoney(split.persons[0].fair)} en ${fmtMoney(split.persons[1].fair)} zijn.`) : h('p', { class: 'muted' }, 'Geen gedeelde uitgaven of inleg deze maand.'),
        balanced ? h('p', { class: 'muted' }, 'Opgeteld over alle maanden staan jullie quitte.')
          : (() => {
            const from = open > 0 ? p2 : p1;
            const to = open > 0 ? p1 : p2;
            const amt = Math.abs(open);
            return h('div', { class: 'settle' },
              h('p', { class: 'verdict' }, h('strong', { class: 'num' }, fmtMoney(amt)), ` van ${from.name} naar ${to.name}, opgeteld t/m ${fmtPeriod(p)}.`),
              h('button', {
                class: 'btn primary', onclick: () => {
                  change(() => { d.settlements.push({ id: uid('s'), date: todayIso(), period: p, from: from.id, to: to.id, amount: amt }); });
                  toast(`Verrekening vastgelegd: ${from.name} betaalt ${fmtMoney(amt)} aan ${to.name}.`);
                },
              }, 'Verrekening vastleggen'),
              h('p', { class: 'fine' }, 'Maak het bedrag over van de eigen rekening van de een naar die van de ander. Die overboeking telt niet als uitgave.'));
          })(),
        settledHere.length ? h('ul', { class: 'clist' }, settledHere.map(x => h('li', null,
          `${fmtDateShort(x.date)}: ${d.persons.find(q => q.id === x.from)?.name} → ${d.persons.find(q => q.id === x.to)?.name} `,
          h('strong', { class: 'num' }, fmtMoney(x.amount)),
          h('button', { class: 'icon-btn', title: 'Verrekening verwijderen', 'aria-label': 'Verrekening verwijderen', onclick: () => change(() => { d.settlements.splice(d.settlements.indexOf(x), 1); }) }, '×')))) : null),
      step(5, closed ? 'Afgesloten' : 'Notitie en afsluiten', !!closed,
        note,
        h('div', { class: 'row' },
          h('button', {
            class: 'btn ' + (closed ? '' : 'primary'), onclick: () => {
              change(() => { d.closes[p] = { closedAt: closed?.closedAt || todayIso(), note: note.value.trim() }; });
              toast(closed ? 'Notitie bijgewerkt.' : `${fmtPeriod(p)} afgesloten. Vergeet niet op te slaan.`);
            },
          }, closed ? 'Notitie bijwerken' : 'Maand afsluiten'),
          closed ? h('button', { class: 'btn ghost', onclick: () => change(() => { delete d.closes[p]; }) }, 'Heropenen') : null))));
}
