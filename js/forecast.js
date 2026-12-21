// Saldi en vooruitblik: hoe staan de rekeningen er de komende weken voor?
import { addDays, daysBetween } from './util.js';
import { upcoming, recurringKey, recurringKeySet } from './recurring.js';

/**
 * Saldo van een rekening aan het eind van dag `iso`, gereconstrueerd vanuit een
 * bekend saldo (uit de bankexport of handmatig ingevuld). null als er geen saldo bekend is.
 */
export function balanceOn(data, account, iso) {
  const anchor = account.balance;
  if (!anchor || !Number.isFinite(anchor.amount)) return null;
  let amount = anchor.amount;
  for (const tx of data.transactions) {
    if (tx.accountId !== account.id) continue;
    if (iso >= anchor.date) { if (tx.date > anchor.date && tx.date <= iso) amount += tx.amount; }
    else if (tx.date > iso && tx.date <= anchor.date) amount -= tx.amount;
  }
  return amount;
}

/** Gemiddelde niet-terugkerende uitgaven per dag op een rekening over de laatste `days` dagen. */
export function variablePerDay(data, accountId, asOf, keys, days = 90) {
  const from = addDays(asOf, -days);
  let sum = 0;
  let first = null;
  for (const tx of data.transactions) {
    if (tx.accountId !== accountId || tx.amount >= 0 || tx.date <= from || tx.date > asOf) continue;
    if (keys.has(recurringKey(tx))) continue;
    if (tx.counterIban && data.accounts.some(a => a.iban && a.iban === tx.counterIban)) continue;
    sum += -tx.amount;
    if (!first || tx.date < first) first = tx.date;
  }
  if (!first) return 0;
  const span = Math.max(30, Math.min(days, daysBetween(first, asOf) + 1));
  return sum / span;
}

/**
 * Prognose per rekening met een bekend saldo: vaste posten op hun verwachte datum,
 * variabele uitgaven gelijkmatig over de dagen verdeeld.
 */
export function forecast(data, recurring, asOf, days = 60) {
  const keys = recurringKeySet(recurring);
  const to = addDays(asOf, days);
  const accounts = [];
  for (const acc of data.accounts) {
    const start = balanceOn(data, acc, asOf);
    if (start === null) continue;
    const events = upcoming(recurring, asOf, to, { accountId: acc.id });
    const perDay = acc.kind === 'savings' ? 0 : variablePerDay(data, acc.id, asOf, keys);
    const points = [];
    let bal = start;
    let low = { date: asOf, balance: start };
    for (let i = 0; i <= days; i++) {
      const date = addDays(asOf, i);
      if (i > 0) bal -= perDay;
      for (const e of events) if (e.date === date) bal += e.amount;
      const rounded = Math.round(bal);
      points.push({ date, balance: rounded });
      if (rounded < low.balance) low = { date, balance: rounded };
    }
    // Welke posten drukken het saldo richting het laagste punt?
    const drivers = events.filter(e => e.amount < 0 && e.date <= low.date)
      .sort((a, b) => a.amount - b.amount).slice(0, 3);
    accounts.push({ account: acc, start, perDay: Math.round(perDay), points, low, events, drivers, end: points[points.length - 1].balance });
  }
  // Totaal over alle betaalrekeningen (spaarrekeningen apart, die zijn geen bestedingsruimte)
  const spend = accounts.filter(a => a.account.kind !== 'savings');
  let total = null;
  if (spend.length) {
    const points = spend[0].points.map((p, i) => ({ date: p.date, balance: spend.reduce((s, a) => s + a.points[i].balance, 0) }));
    const low = points.reduce((m, p) => (p.balance < m.balance ? p : m), points[0]);
    total = { points, low, start: points[0].balance, end: points[points.length - 1].balance };
  }
  return { accounts, total, from: asOf, to, days };
}
