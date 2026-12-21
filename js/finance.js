// Berekeningen: maandoverzicht, uitgaven per categorie en verdeling naar rato.
import { inPeriod, shiftMonth } from './util.js';
import { txKind, isShared, accountById, findAccountByIban, txParts, partKind } from './model.js';

/**
 * Overzicht voor een periode ('YYYY-MM', 'YYYY' of 'all').
 * Overboekingen tussen eigen rekeningen tellen niet mee als inkomen of uitgave.
 * Een terugbetaling (positief bedrag in een uitgavencategorie) verlaagt de uitgaven.
 */
export function summarize(data, period, filter = () => true) {
  let income = 0, expense = 0;
  const byCategory = new Map();
  let uncategorized = 0;
  for (const tx of data.transactions) {
    if (!inPeriod(tx.date, period) || !filter(tx)) continue;
    if (txKind(data, tx) === 'transfer' && !tx.splits) continue;
    if (!tx.categoryId) uncategorized++;
    for (const part of txParts(tx)) {
      const kind = partKind(data, part);
      if (kind === 'transfer') continue;
      if (kind === 'income') income += part.amount;
      else {
        expense += -part.amount;
        const key = part.categoryId || null;
        byCategory.set(key, (byCategory.get(key) || 0) + -part.amount);
      }
    }
  }
  const categories = [...byCategory.entries()]
    .map(([categoryId, amount]) => ({ categoryId, amount }))
    .filter(c => c.amount !== 0)
    .sort((a, b) => b.amount - a.amount);
  const net = income - expense;
  return { income, expense, net, savingsRate: income > 0 ? net / income : NaN, categories, uncategorized };
}

/** Laatste n maanden t/m `endPeriod` (YYYY-MM). */
export function monthlyTrend(data, endPeriod, n = 12) {
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const p = shiftMonth(endPeriod, -i);
    const s = summarize(data, p);
    out.push({ period: p, income: s.income, expense: s.expense });
  }
  return out;
}

export function incomeRatios(data) {
  const [a, b] = data.persons;
  const total = (a.netIncome || 0) + (b.netIncome || 0);
  if (total <= 0) return { [a.id]: 0.5, [b.id]: 0.5 };
  return { [a.id]: (a.netIncome || 0) / total, [b.id]: (b.netIncome || 0) / total };
}

/**
 * Verdeling naar rato van inkomen.
 * Bijdrage per persoon = inleg op de gezamenlijke rekening + gedeelde uitgaven
 * die iemand van de eigen rekening betaalde.
 * Eerlijk deel = totale bijdrage x inkomensverhouding.
 * Saldo = bijdrage - eerlijk deel (positief: heeft meer bijgedragen dan zijn/haar deel).
 */
export function computeSplit(data, period) {
  const ratios = incomeRatios(data);
  const persons = data.persons.map(p => ({
    id: p.id, name: p.name, ratio: ratios[p.id], deposits: 0, paidShared: 0,
  }));
  const byId = Object.fromEntries(persons.map(p => [p.id, p]));
  const jointIds = new Set(data.accounts.filter(a => a.owner === 'joint').map(a => a.id));

  const inP = data.transactions.filter(tx => inPeriod(tx.date, period));
  // Gebruik de inleg zoals zichtbaar op de gezamenlijke rekening; is die rekening niet
  // geïmporteerd, kijk dan naar de afschrijvingen op de eigen rekeningen.
  const jointHasTx = inP.some(tx => jointIds.has(tx.accountId));

  let sharedFromJoint = 0, sharedFromOwn = 0;
  for (const tx of inP) {
    const acc = accountById(data, tx.accountId);
    if (!acc) continue;
    const kind = txKind(data, tx);
    const counterAcc = tx.counterIban ? findAccountByIban(data, tx.counterIban) : null;

    if (kind === 'transfer' && counterAcc) {
      if (jointHasTx && acc.owner === 'joint' && tx.amount > 0 && byId[counterAcc.owner]) {
        byId[counterAcc.owner].deposits += tx.amount;
      } else if (!jointHasTx && counterAcc.owner === 'joint' && tx.amount < 0 && byId[acc.owner]) {
        byId[acc.owner].deposits += -tx.amount;
      }
      continue;
    }
    if (!isShared(data, tx)) continue;
    const spent = txParts(tx).reduce((s, part) => s + (partKind(data, part) === 'expense' ? -part.amount : 0), 0);
    if (!spent) continue;
    if (acc.owner === 'joint') sharedFromJoint += spent;
    else if (byId[acc.owner]) { byId[acc.owner].paidShared += spent; sharedFromOwn += spent; }
  }

  const totalContribution = persons.reduce((s, p) => s + p.deposits + p.paidShared, 0);
  for (const p of persons) {
    p.contribution = p.deposits + p.paidShared;
    p.fair = Math.round(totalContribution * p.ratio);
    p.balance = p.contribution - p.fair;
  }
  const totalDeposits = persons.reduce((s, p) => s + p.deposits, 0);
  return {
    persons,
    totalContribution,
    sharedExpenses: sharedFromJoint + sharedFromOwn,
    sharedFromJoint,
    sharedFromOwn,
    jointSurplus: totalDeposits - sharedFromJoint, // >0: pot groeit, <0: pot krimpt
    hasJoint: jointIds.size > 0,
  };
}

/** Inkomen per eigenaar ('p1', 'p2', 'joint') in een periode. */
export function incomeByOwner(data, period) {
  const out = {};
  for (const tx of data.transactions) {
    if (!inPeriod(tx.date, period) || txKind(data, tx) !== 'income') continue;
    const acc = accountById(data, tx.accountId);
    const owner = acc ? acc.owner : 'joint';
    out[owner] = (out[owner] || 0) + tx.amount;
  }
  return out;
}

/** Gemiddelde uitgaven per categorie over de `n` maanden vóór `period` (YYYY-MM). */
export function categoryAverages(data, period, n = 3) {
  const totals = new Map();
  let monthsWithData = 0;
  for (let i = 1; i <= n; i++) {
    const s = summarize(data, shiftMonth(period, -i));
    if (s.expense === 0 && s.income === 0) continue;
    monthsWithData++;
    for (const c of s.categories) totals.set(c.categoryId, (totals.get(c.categoryId) || 0) + c.amount);
  }
  const avg = new Map();
  if (monthsWithData === 0) return avg;
  for (const [k, v] of totals) avg.set(k, Math.round(v / monthsWithData));
  avg.monthsWithData = monthsWithData;
  return avg;
}

/**
 * Openstaand saldo tussen de partners over alle maanden t/m `uptoPeriod`, na
 * vastgelegde verrekeningen. Positief: persoon 1 heeft meer bijgedragen dan zijn deel.
 */
export function openBalance(data, uptoPeriod) {
  const months = new Set(data.transactions.map(t => t.date.slice(0, 7)).filter(p => p <= uptoPeriod));
  let bal = 0;
  for (const p of months) bal += computeSplit(data, p).persons[0].balance;
  const [p1] = data.persons;
  for (const s of data.settlements || []) {
    if (s.period > uptoPeriod) continue;
    // Een betaling van p2 aan p1 verkleint wat p1 nog tegoed heeft.
    if (s.to === p1.id) bal -= s.amount;
    else if (s.from === p1.id) bal += s.amount;
  }
  return bal;
}
