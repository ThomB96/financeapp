// Fictieve voorbeelddata om de app te verkennen. Namen, IBANs en bedragen zijn verzonnen.
import { newData, applyRules, migrateData } from './model.js';
import { uid, shiftMonth, todayIso, monthEnd } from './util.js';
import { suggestAllBudgets } from './budget.js';

export function demoData() {
  const d = newData(['Sam', 'Robin']);
  d.persons[0].netIncome = 320000;
  d.persons[1].netIncome = 240000;
  d.accounts = [
    { id: 'a_sam', name: 'Betaalrekening Sam', iban: 'NL00TEST0000000001', owner: 'p1', kind: 'checking' },
    { id: 'a_robin', name: 'Betaalrekening Robin', iban: 'NL00TEST0000000002', owner: 'p2', kind: 'checking' },
    { id: 'a_joint', name: 'Gezamenlijke rekening', iban: 'NL00TEST0000000003', owner: 'joint', kind: 'checking' },
    { id: 'a_spaar', name: 'Spaarrekening samen', iban: 'NL00TEST0000000004', owner: 'joint', kind: 'savings' },
  ];
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const vary = (base, pct) => Math.round(base * (1 + (rnd() * 2 - 1) * pct));
  const today = todayIso();
  const end = today.slice(0, 7);
  const add = (accountId, date, amount, counterparty, counterIban = '', description = '') => {
    if (date > today) return; // geen transacties in de toekomst
    d.transactions.push({ id: uid('t'), accountId, date, amount, counterparty, counterIban, description,
      categoryId: null, categorySource: null, shared: null, source: 'demo' });
  };

  for (let i = 11; i >= 0; i--) {
    const p = shiftMonth(end, -i);
    const day = n => `${p}-${String(n).padStart(2, '0')}`;
    add('a_sam', day(24), 320000, 'Werkgever Voorbeeld BV', 'NL00TEST0000000099', 'Salaris');
    add('a_robin', day(25), 240000, 'Organisatie Fictief', 'NL00TEST0000000098', 'Salaris');
    // Inleg naar rato (Sam iets te weinig, zodat de verdeling iets laat zien)
    add('a_joint', day(26), 160000, 'Sam', 'NL00TEST0000000001', 'Inleg');
    add('a_sam', day(26), -160000, 'Gezamenlijke rekening', 'NL00TEST0000000003', 'Inleg');
    add('a_joint', day(26), 130000, 'Robin', 'NL00TEST0000000002', 'Inleg');
    add('a_robin', day(26), -130000, 'Gezamenlijke rekening', 'NL00TEST0000000003', 'Inleg');
    add('a_joint', day(1), -145000, 'Woningverhuur Voorbeeld', 'NL00TEST0000000097', 'Huur');
    add('a_joint', day(3), -vary(16500, 0.08), 'Vattenfall', '', 'Termijnbedrag');
    add('a_joint', day(5), -27900, 'Zilveren Kruis', '', 'Zorgverzekering');
    add('a_joint', day(8), -5500, 'Ziggo', '', 'Internet');
    for (let w = 0; w < 4; w++) add('a_joint', day(4 + w * 7), -vary(9500, 0.35), 'Albert Heijn 1234', '', '');
    add('a_joint', day(14), -vary(4200, 0.4), 'Jumbo', '', '');
    // Spotify werd vorige maand duurder
    add('a_sam', day(10), i <= 1 ? -1999 : -1799, 'Spotify', '', '');
    // Netflix is drie maanden geleden afgesloten
    if (i <= 2) add('a_joint', day(7), -1399, 'Netflix International', '', '');
    add('a_robin', day(12), -vary(6000, 0.5), 'NS Groep', '', '');
    add('a_sam', day(16), -vary(5500, 0.6), 'Shell', '', '');
    add('a_robin', day(18), -vary(3500, 0.5), 'Thuisbezorgd.nl', '', '');
    add('a_sam', day(20), -3500, 'Sportschool Fit', '', 'Lidmaatschap');
    if (i % 3 === 0) add('a_robin', day(22), -vary(7500, 0.4), 'Kruidvat', '', '');
    // Robin doet soms boodschappen van eigen rekening (gedeeld)
    if (i % 2 === 0) add('a_robin', day(9), -vary(6500, 0.3), 'Lidl', '', '');
    // Samen sparen
    add('a_joint', day(27), -40000, 'Spaarrekening samen', 'NL00TEST0000000004', 'Sparen');
    add('a_spaar', day(27), 40000, 'Gezamenlijke rekening', 'NL00TEST0000000003', 'Sparen');
    if (i === 5) { // zomervakantie: deze maand komt er meer uit dan binnen
      add('a_joint', day(12), -184000, 'Transavia', '', 'Vluchten');
      add('a_joint', day(13), -162500, 'Booking.com', '', 'Appartement');
    }
    if (i === 0) { // deze maand per ongeluk twee keer afgerekend
      add('a_robin', day(15), -4999, 'Bol.com', '', 'Bestelling');
      add('a_robin', day(15), -4999, 'Bol.com', '', 'Bestelling');
    }
  }
  d.rules.push({ id: uid('r'), pattern: 'woningverhuur', field: 'counterparty', categoryId: 'cat_wonen' });
  d.rules.push({ id: uid('r'), pattern: 'sportschool', field: 'counterparty', categoryId: 'cat_vrijetijd' });
  d.rules.push({ id: uid('r'), pattern: 'bol.com', field: 'counterparty', categoryId: 'cat_huishouden' });
  applyRules(d);
  // Boodschappen van Robins eigen rekening markeren als gedeeld
  for (const t of d.transactions) if (t.accountId === 'a_robin' && t.counterparty === 'Lidl') t.shared = true;
  d.transactions.sort((a, b) => b.date.localeCompare(a.date));

  // Bekende saldi van vandaag (zoals een bankexport die zou geven)
  d.accounts[0].balance = { date: today, amount: 241050 };
  d.accounts[1].balance = { date: today, amount: 118720 };
  d.accounts[2].balance = { date: today, amount: 21480 };
  d.accounts[3].balance = { date: today, amount: 1185000 };

  // Budgetten zoals de app ze voorstelt, boodschappen bewust krap
  d.budgets = suggestAllBudgets(d, end);
  if (d.budgets.cat_boodschappen) d.budgets.cat_boodschappen = Math.round(d.budgets.cat_boodschappen * 0.85 / 1000) * 1000;

  // Doelen
  d.goals.push(
    { id: uid('g'), name: 'Buffer', target: 1500000, deadline: shiftMonth(end, 10), owner: 'joint', accountId: 'a_spaar', contributions: [], createdAt: today },
    { id: uid('g'), name: 'Vakantie Japan', target: 450000, deadline: shiftMonth(end, 8), owner: 'joint', accountId: null, createdAt: today,
      contributions: [1, 2, 3, 4].map(i => ({ date: `${shiftMonth(end, -i)}-28`, amount: 30000 })) },
  );

  // Bezittingen en schulden
  const months = Array.from({ length: 12 }, (_, i) => shiftMonth(end, -11 + i));
  d.assets.push(
    { id: uid('as'), name: 'Beleggingsrekening', kind: 'invest', owner: 'p1',
      values: months.map((p, i) => ({ date: i === 11 ? today : monthEnd(p), value: 1840000 + i * 52000 + Math.round(Math.sin(i) * 60000) })) },
    { id: uid('as'), name: 'Studieschuld Robin', kind: 'loan', owner: 'p2',
      values: months.filter((_, i) => i % 3 === 2).map(p => ({ date: monthEnd(p), value: 1620000 - months.indexOf(p) * 9000 })) },
  );
  return migrateData(d);
}
