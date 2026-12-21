// Budgetten per categorie, met een slimme verwachting voor het eind van de maand.
import { shiftMonth, daysInMonth, median, monthEnd } from './util.js';
import { summarize } from './finance.js';
import { upcoming } from './recurring.js';

/** Uitgaven per categorie in een maand, als Map. */
function spentByCategory(data, period) {
  return new Map(summarize(data, period).categories.map(c => [c.categoryId, c.amount]));
}

/**
 * Voorstel: mediaan van de laatste 6 maanden met uitgaven in deze categorie,
 * naar boven afgerond op € 10. Mediaan, zodat één vakantiemaand het budget niet opblaast.
 */
export function suggestBudget(data, categoryId, period) {
  const vals = [];
  for (let i = 1; i <= 6; i++) {
    const v = spentByCategory(data, shiftMonth(period, -i)).get(categoryId) || 0;
    if (v > 0) vals.push(v);
  }
  if (vals.length < 2) return 0;
  return Math.ceil(median(vals) / 1000) * 1000;
}

export function suggestAllBudgets(data, period) {
  const out = {};
  for (const c of data.categories) {
    if (c.kind !== 'expense') continue;
    const v = suggestBudget(data, c.id, period);
    if (v > 0) out[c.id] = v;
  }
  return out;
}

/**
 * Stand per budget. Voor de lopende maand: wat is er uitgegeven, wat staat er nog
 * vast gepland (vaste lasten die nog komen) en waar kom je uit als je in dit tempo
 * doorgaat? Het tempo is aan het begin van de maand een mix met eerdere maanden.
 */
export function budgetStatus(data, period, asOf, recurring) {
  const spent = spentByCategory(data, period);
  const isCurrent = asOf.slice(0, 7) === period;
  const dim = daysInMonth(period);
  const day = isCurrent ? Number(asOf.slice(8, 10)) : dim;
  const daysLeft = dim - day;
  const rest = isCurrent ? upcoming(recurring, asOf, monthEnd(period)) : [];

  const rows = [];
  for (const [categoryId, budget] of Object.entries(data.budgets || {})) {
    if (!budget || !data.categories.some(c => c.id === categoryId)) continue;
    const s = spent.get(categoryId) || 0;
    // Vaste lasten in deze categorie (alleen maandelijks of vaker; die horen bij elke maand)
    const fixedItems = recurring.filter(r => r.active && r.kind === 'expense' && r.categoryId === categoryId &&
      ['weekly', 'biweekly', 'monthly'].includes(r.cadence));
    const fixedMonthly = fixedItems.reduce((sum, r) => sum + r.monthly, 0);
    const fixedLeft = rest.filter(e => e.amount < 0 && e.item.categoryId === categoryId).reduce((sum, e) => sum - e.amount, 0);
    const fixedDone = Math.max(0, fixedMonthly - fixedLeft);
    const variableSpent = Math.max(0, s - fixedDone);
    const variableBudget = Math.max(0, budget - fixedMonthly);

    let projected = s;
    let pace = budget;
    if (isCurrent) {
      const hist = [];
      for (let i = 1; i <= 3; i++) {
        const v = spentByCategory(data, shiftMonth(period, -i)).get(categoryId) || 0;
        if (v > 0) hist.push(Math.max(0, v - fixedMonthly));
      }
      const histPerDay = hist.length ? median(hist) / 30.4 : 0;
      const curPerDay = day > 0 ? variableSpent / day : 0;
      const w = Math.min(1, day / 15);
      const perDay = hist.length ? w * curPerDay + (1 - w) * histPerDay : curPerDay;
      projected = Math.round(s + fixedLeft + perDay * daysLeft);
      pace = Math.round(fixedDone + variableBudget * (day / dim));
    }
    const status = s > budget ? 'over' : projected > budget * 1.03 ? 'risk' : 'ok';
    rows.push({
      categoryId, budget, spent: s, projected, pace, fixedMonthly, fixedLeft, status,
      left: budget - s,
      perDayLeft: isCurrent && daysLeft > 0 ? Math.max(0, Math.round((budget - s - fixedLeft) / daysLeft)) : 0,
    });
  }
  const order = { over: 0, risk: 1, ok: 2 };
  rows.sort((a, b) => order[a.status] - order[b.status] || b.spent / b.budget - a.spent / a.budget);

  const budgeted = new Set(rows.map(r => r.categoryId));
  const unbudgeted = [...spent.entries()]
    .filter(([id, v]) => id && v > 0 && !budgeted.has(id))
    .map(([categoryId, amount]) => ({ categoryId, amount }))
    .sort((a, b) => b.amount - a.amount);

  const total = rows.reduce((t, r) => ({
    budget: t.budget + r.budget, spent: t.spent + r.spent, projected: t.projected + r.projected,
    fixedLeft: t.fixedLeft + r.fixedLeft,
  }), { budget: 0, spent: 0, projected: 0, fixedLeft: 0 });
  total.perDayLeft = isCurrent && daysLeft > 0 ? Math.max(0, Math.round((total.budget - total.spent - total.fixedLeft) / daysLeft)) : 0;

  return { rows, unbudgeted, total, isCurrent, day, dim, daysLeft };
}
