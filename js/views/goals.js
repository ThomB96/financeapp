// Spaardoelen: samen of apart sparen, met wat er per maand nodig is.
import { h, fmtMoney, fmtMoneyRound, fmtPeriod, parseAmount, uid, todayIso, shiftMonth } from '../util.js';
import { state, add, change, panel, analysis, ownerDot, ownerLabel, ownerSelect, rerender, toast, emptyState } from '../ui.js';

const STATUS = {
  done: ['Bereikt', 'good'],
  ontrack: ['Op schema', 'good'],
  behind: ['Loopt achter', 'warn'],
  late: ['Deadline voorbij', 'warn'],
  idle: ['Nog geen inleg', ''],
};

function openForm(goal) {
  state.goalForm = goal
    ? { id: goal.id, name: goal.name, target: goal.target, deadline: goal.deadline || '', owner: goal.owner || 'joint', accountId: goal.accountId || '' }
    : { id: null, name: '', target: 0, deadline: shiftMonth(todayIso().slice(0, 7), 12), owner: 'joint', accountId: '' };
  rerender();
}

function renderForm() {
  const d = state.data;
  const f = state.goalForm;
  const name = h('input', { value: f.name, placeholder: 'Bijv. Buffer, Vakantie Japan, Nieuwe keuken' });
  const target = h('input', { inputmode: 'decimal', value: f.target ? (f.target / 100).toLocaleString('nl-NL') : '', placeholder: '5.000' });
  const deadline = h('input', { type: 'month', value: f.deadline });
  let owner = f.owner;
  const acc = h('select', null,
    h('option', { value: '' }, 'Handmatig bijhouden'),
    d.accounts.map(a => h('option', { value: a.id, selected: a.id === f.accountId }, `Saldo van ${a.name}`)));
  const save = () => {
    const t = parseAmount(target.value);
    if (!name.value.trim() || Number.isNaN(t) || t <= 0) return toast('Vul een naam en een doelbedrag in.');
    change(() => {
      const g = f.id ? d.goals.find(x => x.id === f.id) : { id: uid('g'), contributions: [], createdAt: todayIso() };
      Object.assign(g, { name: name.value.trim(), target: t, deadline: deadline.value || null, owner, accountId: acc.value || null });
      if (!f.id) d.goals.push(g);
      state.goalForm = null;
    });
  };
  return h('section', { class: 'card' },
    h('h3', null, f.id ? 'Doel bewerken' : 'Nieuw spaardoel'),
    h('div', { class: 'form-grid' },
      h('label', null, 'Naam', name),
      h('label', null, 'Doelbedrag (€)', target),
      h('label', null, 'Klaar in', deadline),
      h('label', null, 'Van', ownerSelect(owner, v => { owner = v; })),
      h('label', null, 'Voortgang', acc)),
    h('p', { class: 'fine' }, 'Koppel je een spaarrekening, dan telt het saldo daarvan als voortgang. Anders houd je inleg zelf bij.'),
    h('div', { class: 'row' },
      h('button', { class: 'btn primary', onclick: save }, f.id ? 'Opslaan' : 'Doel toevoegen'),
      h('button', { class: 'btn ghost', onclick: () => { state.goalForm = null; rerender(); } }, 'Annuleren')));
}

function goalCard(g) {
  const d = state.data;
  const goal = g.goal;
  const [label, cls] = STATUS[g.status];
  const contribute = h('input', { inputmode: 'decimal', placeholder: 'Bedrag', 'aria-label': `Inleg ${goal.name}` });
  let advice;
  if (g.status === 'done') advice = `Doelbedrag gehaald. ${g.progress > goal.target ? `${fmtMoney(g.progress - goal.target)} extra.` : ''}`;
  else if (g.monthlyNeeded) {
    advice = `Nog ${fmtMoney(g.remaining)}: ${fmtMoney(g.monthlyNeeded)} per maand tot ${fmtPeriod(goal.deadline)}.`;
  } else advice = `Nog ${fmtMoney(g.remaining)} te gaan.`;
  const paceLine = g.status === 'done' ? null
    : g.pace > 0 ? `In het huidige tempo (${fmtMoney(g.pace)} per maand) klaar in ${fmtPeriod(g.eta)}.`
      : 'De laatste drie maanden is er niets bijgekomen.';
  return h('article', { class: 'goal' },
    h('header', { class: 'goal-head' },
      h('h3', null, goal.name),
      h('span', { class: 'status ' + cls }, label)),
    h('div', { class: 'goal-amt' }, h('strong', { class: 'num' }, fmtMoneyRound(g.progress)), h('span', { class: 'muted' }, ` van ${fmtMoneyRound(goal.target)}`)),
    h('div', { class: 'goal-track' }, h('span', { class: 'goal-fill', style: { width: g.fraction * 100 + '%', background: goal.owner === 'joint' ? 'var(--ink)' : `var(--${goal.owner})` } })),
    h('p', { class: 'goal-advice' }, advice),
    g.perPerson ? h('div', { class: 'goal-split' }, g.perPerson.map(p => h('span', null, ownerDot(p.id), `${p.name} ${fmtMoney(p.amount)}`)), h('span', { class: 'muted' }, 'naar rato van inkomen')) : null,
    paceLine ? h('p', { class: 'fine' }, paceLine) : null,
    h('footer', { class: 'goal-foot' },
      h('span', { class: 'fine' }, ownerDot(goal.owner), ownerLabel(goal.owner), goal.accountId ? `, saldo ${d.accounts.find(a => a.id === goal.accountId)?.name || ''}` : ''),
      !goal.accountId && g.status !== 'done' ? h('div', { class: 'goal-add' }, contribute, h('button', {
        class: 'btn sm', onclick: () => {
          const c = parseAmount(contribute.value);
          if (Number.isNaN(c) || c === 0) return toast('Vul een bedrag in.');
          change(() => { goal.contributions.push({ date: todayIso(), amount: c }); });
          toast(`${fmtMoney(c)} ingelegd voor ${goal.name}.`);
        },
      }, 'Inleggen')) : null,
      h('div', { class: 'row' },
        h('button', { class: 'btn sm ghost', onclick: () => openForm(goal) }, 'Bewerken'),
        h('button', { class: 'btn sm ghost', onclick: () => { if (confirm(`Doel "${goal.name}" verwijderen?`)) change(() => { d.goals.splice(d.goals.indexOf(goal), 1); }); } }, 'Verwijderen'))));
}

export function renderGoals() {
  const d = state.data;
  const a = analysis();
  const fixedMonthly = a.recurring.filter(r => r.active && r.kind === 'expense').reduce((s, r) => s + r.monthly, 0);
  const buffer = Math.ceil((fixedMonthly * 3) / 50000) * 50000;
  const hasBuffer = d.goals.some(g => /buffer|nood/i.test(g.name));

  const tip = !hasBuffer && buffer > 0 ? h('section', { class: 'panel tip' },
    h('h2', null, 'Een buffer voor tegenvallers'),
    h('p', null, `Jullie vaste lasten zijn ongeveer ${fmtMoney(fixedMonthly)} per maand. Een gangbare buffer is drie maanden vaste lasten: zo'n ${fmtMoneyRound(buffer)}.`),
    h('button', {
      class: 'btn', onclick: () => change(() => {
        const savings = d.accounts.find(x => x.kind === 'savings' && x.owner === 'joint');
        d.goals.push({ id: uid('g'), name: 'Buffer', target: buffer, deadline: shiftMonth(a.asOf.slice(0, 7), 12), owner: 'joint', accountId: savings ? savings.id : null, contributions: [], createdAt: todayIso() });
      }),
    }, `Bufferdoel van ${fmtMoneyRound(buffer)} maken`)) : null;

  if (!d.goals.length && !state.goalForm) {
    return h('div', { class: 'stack' },
      emptyState('Nog geen spaardoelen', 'Spaar samen of apart voor een buffer, vakantie of verbouwing. De app rekent uit wat er per maand nodig is en verdeelt een gezamenlijk doel naar rato van jullie inkomen.',
        h('button', { class: 'btn primary', onclick: () => openForm() }, '+ Spaardoel')),
      tip);
  }
  const total = a.goals.reduce((s, g) => s + (g.status === 'done' ? 0 : g.monthlyNeeded || 0), 0);
  return h('div', { class: 'stack' },
    h('div', { class: 'toolbar' },
      h('p', { class: 'lead' }, total ? `Samen ${fmtMoney(total)} per maand nodig voor jullie doelen.` : 'Jullie spaardoelen'),
      !state.goalForm ? h('button', { class: 'btn primary', onclick: () => openForm() }, '+ Spaardoel') : null),
    state.goalForm ? renderForm() : null,
    h('div', { class: 'goal-grid' }, a.goals.map(goalCard)),
    tip);
}
