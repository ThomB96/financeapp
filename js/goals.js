// Spaardoelen: voortgang, benodigd bedrag per maand en verdeling naar rato.
import { monthsBetween, shiftMonth, monthEnd, addDays } from './util.js';
import { accountById } from './model.js';
import { balanceOn } from './forecast.js';
import { incomeRatios } from './finance.js';

/** Huidige stand van een doel: gekoppelde spaarrekening of handmatige inleg. */
export function goalProgress(data, goal, asOf) {
  if (goal.accountId) {
    const acc = accountById(data, goal.accountId);
    const b = acc ? balanceOn(data, acc, asOf) : null;
    if (b !== null) return Math.max(0, b);
  }
  return (goal.contributions || []).filter(c => c.date <= asOf).reduce((s, c) => s + c.amount, 0);
}

/** Gemiddelde groei per maand over de laatste drie maanden. */
function monthlyPace(data, goal, asOf) {
  const p = asOf.slice(0, 7);
  if (goal.accountId) {
    const acc = accountById(data, goal.accountId);
    if (acc && acc.balance) {
      const now = balanceOn(data, acc, asOf);
      const then = balanceOn(data, acc, monthEnd(shiftMonth(p, -3)));
      if (now !== null && then !== null) return (now - then) / 3;
    }
  }
  const from = addDays(asOf, -91);
  return (goal.contributions || []).filter(c => c.date > from && c.date <= asOf).reduce((s, c) => s + c.amount, 0) / 3;
}

export function goalStatus(data, goal, asOf) {
  const progress = goalProgress(data, goal, asOf);
  const remaining = Math.max(0, goal.target - progress);
  const period = asOf.slice(0, 7);
  const monthsLeft = goal.deadline ? Math.max(1, monthsBetween(period, goal.deadline) + 1) : null;
  const monthlyNeeded = monthsLeft ? Math.ceil(remaining / monthsLeft / 100) * 100 : null;
  const pace = Math.round(monthlyPace(data, goal, asOf));
  const etaMonths = pace > 0 ? Math.ceil(remaining / pace) : null;
  const eta = etaMonths !== null ? shiftMonth(period, etaMonths) : null;

  let status;
  if (progress >= goal.target) status = 'done';
  else if (goal.deadline && goal.deadline < period) status = 'late';
  else if (goal.deadline) status = eta && eta <= goal.deadline ? 'ontrack' : 'behind';
  else status = pace > 0 ? 'ontrack' : 'idle';

  // Bij een gezamenlijk doel: wie legt wat in, naar rato van inkomen
  let perPerson = null;
  if (goal.owner === 'joint' && monthlyNeeded) {
    const r = incomeRatios(data);
    perPerson = data.persons.map(p => ({ id: p.id, name: p.name, amount: Math.round(monthlyNeeded * r[p.id] / 100) * 100 }));
  }
  return { goal, progress, remaining, fraction: goal.target ? Math.min(1, progress / goal.target) : 0, monthsLeft, monthlyNeeded, pace, eta, status, perPerson };
}
