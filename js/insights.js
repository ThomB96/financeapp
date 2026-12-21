// Slimme inzichten: de app kijkt mee en meldt wat opvalt, met een concrete vervolgstap.
// Elk inzicht heeft een stabiele id, zodat je het kunt wegklikken en het niet terugkomt.
import { fmtMoney, fmtDateShort, fmtPct, fmtPeriod, shiftMonth, monthEnd, daysBetween, daysInMonth, median } from './util.js';
import { categoryById, accountById, txKind } from './model.js';
import { summarize, categoryAverages, openBalance } from './finance.js';
import { upcoming, CADENCES, merchantKey } from './recurring.js';

const SEVERITY = { alert: 0, warn: 1, good: 2, info: 3 };

/**
 * Vooruitblik voor de lopende maand: wat komt er nog binnen, wat gaat er nog vast af,
 * en hoeveel is er per dag veilig te besteden?
 */
export function monthOutlook(data, asOf, recurring, goalStatuses = []) {
  const period = asOf.slice(0, 7);
  const s = summarize(data, period);
  const rest = upcoming(recurring, asOf, monthEnd(period));
  const expectedIncome = rest.filter(e => e.item.kind === 'income').reduce((t, e) => t + e.amount, 0);
  const expectedFixed = rest.filter(e => e.item.kind === 'expense').reduce((t, e) => t - e.amount, 0);
  const fixedMonthly = recurring.filter(r => r.active && r.kind === 'expense').reduce((t, r) => t + r.monthly, 0);
  const hist = [];
  for (let i = 1; i <= 3; i++) {
    const m = summarize(data, shiftMonth(period, -i));
    if (m.expense > 0) hist.push(Math.max(0, m.expense - fixedMonthly));
  }
  const variablePerDay = hist.length ? median(hist) / 30.4 : 0;
  const dim = daysInMonth(period);
  const daysLeft = dim - Number(asOf.slice(8, 10));
  const goalsMonthly = goalStatuses.filter(g => g.status !== 'done' && g.monthlyNeeded).reduce((t, g) => t + g.monthlyNeeded, 0);
  const free = s.income + expectedIncome - s.expense - expectedFixed - goalsMonthly;
  return {
    period, income: s.income, expense: s.expense, expectedIncome, expectedFixed, goalsMonthly, daysLeft,
    projectedNet: Math.round(s.income + expectedIncome - s.expense - expectedFixed - variablePerDay * daysLeft),
    safePerDay: daysLeft >= 0 ? Math.max(0, Math.round(free / (daysLeft + 1))) : 0,
    free,
    upcoming: rest,
  };
}

/** Alle inzichten, belangrijkste eerst. */
export function buildInsights(data, ctx) {
  const { asOf, recurring, budget, forecast, goals } = ctx;
  const out = [];
  const add = i => { if (!data.dismissed?.[i.id]) out.push(i); };
  const catName = id => categoryById(data, id)?.name || 'Ongecategoriseerd';
  const accName = id => accountById(data, id)?.name || 'rekening';
  const period = asOf.slice(0, 7);

  // 1. Saldo dreigt te laag te worden (vooruitblik)
  for (const f of forecast.accounts) {
    if (f.account.kind === 'savings') continue;
    const threshold = data.settings.lowBalance ?? 10000;
    if (f.low.balance < threshold && f.low.date > asOf) {
      const cause = f.drivers.length ? ` Grootste posten ervoor: ${f.drivers.map(d => `${d.item.name} (${fmtDateShort(d.date)})`).join(', ')}.` : '';
      add({
        id: `low:${f.account.id}:${f.low.date.slice(0, 7)}`,
        severity: f.low.balance < 0 ? 'alert' : 'warn',
        title: `${f.account.name} zakt rond ${fmtDateShort(f.low.date)} naar ${fmtMoney(f.low.balance)}`,
        body: `Verwachting op basis van vaste lasten en jullie gewone uitgaventempo.${cause}`,
        action: { label: 'Vooruitblik bekijken', view: 'forecast' },
      });
    }
  }

  // 2. Budgetten
  for (const r of budget.rows) {
    if (r.status === 'over') {
      add({
        id: `budget-over:${r.categoryId}:${period}`,
        severity: r.spent - r.budget > Math.max(2500, r.budget * 0.1) ? 'alert' : 'warn',
        title: `${catName(r.categoryId)}: ${fmtMoney(r.spent - r.budget)} over budget`,
        body: `Budget ${fmtMoney(r.budget)}, uitgegeven ${fmtMoney(r.spent)}.`,
        action: { label: 'Naar budgetten', view: 'budget' },
      });
    } else if (r.status === 'risk' && budget.isCurrent) {
      add({
        id: `budget-risk:${r.categoryId}:${period}`, severity: 'warn',
        title: `${catName(r.categoryId)} loopt uit: verwacht ${fmtMoney(r.projected)} van ${fmtMoney(r.budget)}`,
        body: r.perDayLeft > 0 ? `Om binnen budget te blijven: hooguit ${fmtMoney(r.perDayLeft)} per dag tot het eind van de maand.` : 'Het budget is in dit tempo voor het eind van de maand op.',
        action: { label: 'Naar budgetten', view: 'budget' },
      });
    }
  }

  // 3. Vaste lasten: duurder, nieuw, te laat
  for (const r of recurring) {
    if (r.priceChange && daysBetween(r.priceChange.date, asOf) <= 75 && r.kind !== 'transfer') {
      const up = r.priceChange.to > r.priceChange.from;
      const isIncome = r.kind === 'income';
      add({
        id: `price:${r.key}:${r.priceChange.date}`,
        severity: isIncome ? (up ? 'good' : 'warn') : (up ? 'warn' : 'good'),
        title: isIncome
          ? `${r.name}: ${up ? 'meer' : 'minder'} ontvangen, ${fmtMoney(r.priceChange.to)} i.p.v. ${fmtMoney(r.priceChange.from)}`
          : `${r.name} is ${up ? 'duurder' : 'goedkoper'} geworden: ${fmtMoney(r.priceChange.from)} → ${fmtMoney(r.priceChange.to)}`,
        body: `Dat is ${fmtMoney(Math.abs(r.priceChange.yearly))} ${up === !isIncome ? 'extra' : 'minder'} per jaar.${!isIncome && up ? ' Tijd om te vergelijken of op te zeggen?' : ''}`,
        action: { label: 'Vaste lasten bekijken', view: 'forecast' },
      });
    }
    if (r.isNew && r.active && r.kind === 'expense') {
      add({
        id: `new:${r.key}`, severity: 'info',
        title: `Nieuw terugkerend: ${r.name}, ${fmtMoney(r.expected)} ${CADENCES[r.cadence].label}`,
        body: `Sinds ${fmtDateShort(r.firstDate)}; ${fmtMoney(r.yearly)} per jaar. Bewust afgesloten?`,
        action: { label: 'Vaste lasten bekijken', view: 'forecast' },
      });
    }
    if (r.active && r.overdueDays >= 4 && r.kind === 'income') {
      add({
        id: `late:${r.key}:${r.nextDate}`, severity: 'warn',
        title: `${r.name} is ${r.overdueDays} dagen later dan normaal`,
        body: `Verwacht rond ${fmtDateShort(r.nextDate)} op ${accName(r.accountId)}. Nog niet geïmporteerd, of echt niet binnen?`,
        action: { label: 'Importeren', view: 'import' },
      });
    }
  }

  // 4. Mogelijk dubbel afgeschreven
  const recent = data.transactions.filter(t => t.amount <= -1000 && daysBetween(t.date, asOf) <= 45 && t.date <= asOf);
  const freq = new Map();
  for (const t of data.transactions) {
    if (daysBetween(t.date, asOf) > 90) continue;
    const k = merchantKey(t.counterparty);
    freq.set(k, (freq.get(k) || 0) + 1);
  }
  const seen = new Map();
  for (const t of [...recent].sort((a, b) => a.date.localeCompare(b.date))) {
    const k = `${t.accountId}|${merchantKey(t.counterparty)}|${t.amount}`;
    const prev = seen.get(k);
    if (prev && daysBetween(prev.date, t.date) <= 1 && (freq.get(merchantKey(t.counterparty)) || 0) < 8 && txKind(data, t) !== 'transfer') {
      add({
        id: `dup:${t.id}`, severity: 'warn',
        title: `Mogelijk dubbel betaald: ${t.counterparty}, 2× ${fmtMoney(-t.amount)}`,
        body: `${fmtDateShort(prev.date)} en ${fmtDateShort(t.date)} op ${accName(t.accountId)}. Klopt dat niet, neem dan contact op met de winkel of je bank.`,
        action: { label: 'Bekijk transacties', view: 'transactions', filter: { period: t.date.slice(0, 7), q: t.counterparty } },
      });
    }
    seen.set(k, t);
  }

  // 5. Opvallend grote uitgave (eenmalig)
  const keys = new Set(recurring.map(r => r.key));
  const oneOff = data.transactions.filter(t => t.amount < 0 && t.date <= asOf && txKind(data, t) === 'expense');
  const typical = median(oneOff.map(t => -t.amount)) || 0;
  for (const t of oneOff) {
    if (daysBetween(t.date, asOf) > 21 || -t.amount < Math.max(25000, typical * 8)) continue;
    if (keys.has(`${t.accountId}|-|${merchantKey(t.counterparty)}`)) continue;
    add({
      id: `big:${t.id}`, severity: 'info',
      title: `Grote uitgave: ${t.counterparty} ${fmtMoney(-t.amount)}`,
      body: `Op ${fmtDateShort(t.date)}, in ${catName(t.categoryId)}. Wil je hem met een tag aan een project of reis koppelen?`,
      action: { label: 'Bekijk transactie', view: 'transactions', filter: { period: t.date.slice(0, 7), q: t.counterparty } },
    });
  }

  // 6. Categorie schiet uit t.o.v. eerdere maanden (alleen zonder budget, anders dubbel)
  const lastFull = shiftMonth(period, -1);
  const checkMonth = Number(asOf.slice(8, 10)) >= 20 ? period : lastFull;
  const avg = categoryAverages(data, checkMonth, 3);
  if (avg.monthsWithData >= 2) {
    for (const c of summarize(data, checkMonth).categories) {
      if (!c.categoryId || data.budgets?.[c.categoryId]) continue;
      const a = avg.get(c.categoryId) || 0;
      if (a > 0 && c.amount > a * 1.35 && c.amount - a >= 5000) {
        add({
          id: `spike:${c.categoryId}:${checkMonth}`, severity: 'info',
          title: `${catName(c.categoryId)} hoger dan normaal in ${fmtPeriod(checkMonth)}`,
          body: `${fmtMoney(c.amount)} tegen gemiddeld ${fmtMoney(a)} (+${fmtMoney(c.amount - a)}). Een budget helpt om dit bij te sturen.`,
          action: { label: 'Bekijk uitgaven', view: 'transactions', filter: { period: checkMonth, category: c.categoryId } },
        });
      }
    }
  }

  // 7. Spaarquote vorige maand vs. de drie maanden ervoor
  const sLast = summarize(data, lastFull);
  const prevRates = [1, 2, 3].map(i => summarize(data, shiftMonth(lastFull, -i))).filter(m => m.income > 0).map(m => m.savingsRate);
  if (sLast.income > 0 && prevRates.length >= 2) {
    const prev = prevRates.reduce((a, b) => a + b, 0) / prevRates.length;
    const delta = sLast.savingsRate - prev;
    if (delta >= 0.05) add({ id: `rate-up:${lastFull}`, severity: 'good', title: `Spaarquote ${fmtPeriod(lastFull)}: ${fmtPct(sLast.savingsRate)}`, body: `Hoger dan jullie gemiddelde van ${fmtPct(prev)}. Goed bezig.` });
    else if (delta <= -0.1) add({ id: `rate-down:${lastFull}`, severity: 'warn', title: `Spaarquote ${fmtPeriod(lastFull)} gezakt naar ${fmtPct(sLast.savingsRate)}`, body: `Normaal ${fmtPct(prev)}. Kijk bij de categorieën waar het verschil zit.`, action: { label: 'Overzicht van die maand', view: 'overview', period: lastFull } });
  }

  // 8. Verdeling tussen de partners
  const open = openBalance(data, period);
  if (Math.abs(open) >= 2500 && data.accounts.some(a => a.owner === 'joint')) {
    const [p1, p2] = data.persons;
    const owes = open > 0 ? p2 : p1;
    const gets = open > 0 ? p1 : p2;
    add({
      id: `split:${period}:${Math.round(Math.abs(open) / 1000)}`, severity: 'info',
      title: `${fmtMoney(Math.abs(open))} van ${owes.name} naar ${gets.name} maakt het gelijk`,
      body: 'Opgeteld over alle maanden, na eerdere verrekeningen. Bij het afsluiten van de maand leg je een verrekening vast.',
      action: { label: 'Maand afsluiten', view: 'close' },
    });
  }

  // 9. Doelen
  for (const g of goals) {
    if (g.status === 'done' && !g.goal.celebrated) add({ id: `goal-done:${g.goal.id}`, severity: 'good', title: `Doel bereikt: ${g.goal.name}`, body: `${fmtMoney(g.progress)} gespaard. Gefeliciteerd!`, action: { label: 'Naar doelen', view: 'goals' } });
    else if (g.status === 'behind') add({
      id: `goal-behind:${g.goal.id}:${period}`, severity: 'warn',
      title: `${g.goal.name} loopt achter`,
      body: `Nodig: ${fmtMoney(g.monthlyNeeded)} per maand tot ${fmtPeriod(g.goal.deadline)}; de laatste maanden ${fmtMoney(Math.max(0, g.pace))} per maand.`,
      action: { label: 'Naar doelen', view: 'goals' },
    });
  }

  // 10. Onderhoud: ongecategoriseerd en verouderde import
  const uncat = data.transactions.filter(t => !t.categoryId && daysBetween(t.date, asOf) <= 62).length;
  if (uncat > 0) add({ id: `uncat:${period}:${uncat}`, severity: 'info', title: `${uncat} transactie${uncat === 1 ? '' : 's'} zonder categorie`, body: 'Elke keuze wordt een regel, dus dit wordt snel minder.', action: { label: 'Categoriseren', view: 'transactions', filter: { period: 'all', category: '__none' } } });
  for (const a of data.accounts) {
    const last = data.transactions.filter(t => t.accountId === a.id).reduce((m, t) => (t.date > m ? t.date : m), '');
    if (last && daysBetween(last, asOf) >= 14 && a.kind !== 'savings') {
      add({ id: `stale:${a.id}:${last}`, severity: 'info', title: `${a.name}: laatste transactie ${fmtDateShort(last)}`, body: 'Importeer een nieuwe export, dan kloppen het overzicht en de vooruitblik weer.', action: { label: 'Importeren', view: 'import' } });
    }
  }

  return out.sort((a, b) => SEVERITY[a.severity] - SEVERITY[b.severity]);
}

