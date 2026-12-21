// Herkent vaste lasten, abonnementen en vaste inkomsten uit de transactiehistorie.
// Alles lokaal: geen lijst van bekende abonnementen nodig, het patroon zegt genoeg.
import { daysBetween, addDays, addMonthsIso, median, cv, normIban } from './util.js';
import { txKind } from './model.js';

export const CADENCES = {
  weekly: { label: 'per week', days: 7, tol: 2, perYear: 52 },
  biweekly: { label: 'per 2 weken', days: 14, tol: 3, perYear: 26 },
  monthly: { label: 'per maand', days: 30.4, tol: 4, perYear: 12, months: 1 },
  quarterly: { label: 'per kwartaal', days: 91, tol: 10, perYear: 4, months: 3 },
  yearly: { label: 'per jaar', days: 365, tol: 20, perYear: 1, months: 12 },
};

/** Naam zonder winkelnummers, rechtsvorm en leestekens: "Albert Heijn 1234" → "albert heijn". */
export function merchantKey(name) {
  return String(name || '').toLowerCase()
    .replace(/\b(b\.?v\.?|n\.?v\.?|v\.?o\.?f\.?|nederland|netherlands)(?=\s|$)/g, ' ')
    .replace(/[\d#*.,:;/\\()_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Groepssleutel: zelfde rekening, zelfde richting, zelfde tegenpartij. */
export function recurringKey(tx) {
  const who = merchantKey(tx.counterparty) || normIban(tx.counterIban);
  if (!who) return null;
  return `${tx.accountId}|${tx.amount < 0 ? '-' : '+'}|${who}`;
}

function nextAfter(item, iso) {
  const c = CADENCES[item.cadence];
  return c.months ? addMonthsIso(iso, c.months, item.day) : addDays(iso, c.days);
}

/**
 * Geeft alle terugkerende posten. `asOf` is de peildatum (meestal vandaag).
 * Een groep telt als terugkerend als de tussenpozen regelmatig zijn én de bedragen
 * stabiel; boodschappen (wekelijks maar wisselend) vallen er zo vanzelf buiten.
 */
export function detectRecurring(data, asOf) {
  const groups = new Map();
  for (const tx of data.transactions) {
    if (tx.date > asOf || !tx.amount) continue;
    const key = recurringKey(tx);
    if (!key || data.recurringIgnore?.[key]) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(tx);
  }

  const out = [];
  for (const [key, list] of groups) {
    if (list.length < 2) continue;
    list.sort((a, b) => a.date.localeCompare(b.date));
    const intervals = [];
    for (let i = 1; i < list.length; i++) {
      const d = daysBetween(list[i - 1].date, list[i].date);
      if (d > 0) intervals.push(d);
    }
    if (!intervals.length) continue;
    const med = median(intervals);
    const cadence = Object.entries(CADENCES).find(([, c]) => Math.abs(med - c.days) <= c.tol * 1.5)?.[0];
    if (!cadence) continue;
    const c = CADENCES[cadence];
    const minCount = cadence === 'yearly' ? 2 : 3;
    if (list.length < minCount) continue;
    const regular = intervals.filter(iv => Math.abs(iv - c.days) <= c.tol + 1).length / intervals.length;
    if (regular < 0.7) continue;

    const amounts = list.map(t => Math.abs(t.amount));
    const recent = amounts.slice(-6);
    const last3 = amounts.slice(-3);
    const spread = cv(recent);
    const maxSpread = c.days < 20 ? 0.12 : 0.25;
    // Een prijsverhoging maakt de spreiding groter terwijl de laatste bedragen stabiel zijn.
    if (spread > maxSpread && cv(last3) > 0.05) continue;

    const last = list[list.length - 1];
    const lastAmount = Math.abs(last.amount);
    const expected = cv(last3) <= 0.05 ? lastAmount : Math.round(median(last3));
    const day = Math.round(median(list.slice(-3).map(t => Number(t.date.slice(8, 10)))));
    const item = {
      key,
      name: last.counterparty || last.counterIban || '?',
      accountId: last.accountId,
      categoryId: last.categoryId || null,
      kind: txKind(data, last),
      sign: last.amount < 0 ? -1 : 1,
      cadence,
      day,
      count: list.length,
      firstDate: list[0].date,
      lastDate: last.date,
      lastAmount,
      expected,
      variable: spread > 0.05,
      monthly: Math.round(expected * c.perYear / 12),
      yearly: expected * c.perYear,
      history: list.map(t => ({ date: t.date, amount: Math.abs(t.amount) })),
    };
    item.nextDate = nextAfter(item, last.date);
    const overdue = daysBetween(item.nextDate, asOf);
    item.overdueDays = Math.max(0, overdue);
    // Gestopt als de volgende termijn ruim voorbij is.
    item.active = overdue <= Math.max(c.tol * 2, c.months ? 10 : 4);

    // Prijswijziging: het huidige bedrag geldt sinds een paar termijnen en daarvoor
    // was het minstens twee termijnen stabiel op een ander bedrag. Blijft een half jaar zichtbaar.
    const same = (a, b) => Math.abs(a - b) <= Math.max(5, b * 0.01);
    let start = amounts.length - 1;
    while (start > 0 && same(amounts[start - 1], lastAmount)) start--;
    if (start >= 2) {
      const prev = amounts.slice(Math.max(0, start - 3), start);
      const prevMed = median(prev);
      const diff = lastAmount - prevMed;
      const since = list[start].date;
      if (cv(prev) <= 0.03 && Math.abs(diff) >= 50 && Math.abs(diff) / prevMed >= 0.03 && daysBetween(since, asOf) <= 190) {
        item.priceChange = { from: prevMed, to: lastAmount, date: since, yearly: diff * c.perYear };
      }
    }
    item.isNew = list.length <= 3 && daysBetween(list[0].date, asOf) <= c.days * 3 + 10;
    item.isSubscription = item.kind === 'expense' && (
      item.categoryId === 'cat_abonnementen' ||
      (!item.variable && expected <= 5000 && (cadence === 'monthly' || cadence === 'yearly'))
    );
    out.push(item);
  }
  return out.sort((a, b) => b.monthly - a.monthly);
}

/**
 * Verwachte termijnen tussen `from` (exclusief) en `to` (inclusief). Een termijn die
 * te laat is maar nog binnen de marge valt, komt mee met `overdue: true`.
 */
export function upcoming(items, from, to, { accountId } = {}) {
  const out = [];
  for (const item of items) {
    if (!item.active || (accountId && item.accountId !== accountId)) continue;
    let d = item.nextDate;
    if (d <= from) {
      out.push({ date: from, item, amount: item.sign * item.expected, overdue: d < from });
      d = nextAfter(item, d);
    }
    let guard = 0;
    while (d <= to && guard++ < 400) {
      out.push({ date: d, item, amount: item.sign * item.expected, overdue: false });
      d = nextAfter(item, d);
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.amount - b.amount);
}

/** Set met sleutels van terugkerende posten, om "variabele" uitgaven te kunnen scheiden. */
export function recurringKeySet(items) {
  return new Set(items.map(i => i.key));
}
