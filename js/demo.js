// Fictieve voorbeelddata om de app te verkennen. Namen, IBANs en bedragen zijn verzonnen.
import { newData, applyRules } from './model.js';
import { uid, shiftMonth, todayIso } from './util.js';

export function demoData() {
  const d = newData(['Sam', 'Robin']);
  d.persons[0].netIncome = 320000;
  d.persons[1].netIncome = 240000;
  d.accounts = [
    { id: 'a_sam', name: 'Betaalrekening Sam', iban: 'NL00TEST0000000001', owner: 'p1' },
    { id: 'a_robin', name: 'Betaalrekening Robin', iban: 'NL00TEST0000000002', owner: 'p2' },
    { id: 'a_joint', name: 'Gezamenlijke rekening', iban: 'NL00TEST0000000003', owner: 'joint' },
  ];
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const vary = (base, pct) => Math.round(base * (1 + (rnd() * 2 - 1) * pct));
  const end = todayIso().slice(0, 7);
  const add = (accountId, date, amount, counterparty, counterIban = '', description = '') =>
    d.transactions.push({ id: uid('t'), accountId, date, amount, counterparty, counterIban, description,
      categoryId: null, categorySource: null, shared: null, source: 'demo' });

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
    add('a_joint', day(3), -vary(16500, 0.1), 'Vattenfall', '', 'Termijnbedrag');
    add('a_joint', day(5), -27900, 'Zilveren Kruis', '', 'Zorgverzekering');
    add('a_joint', day(8), -5500, 'Ziggo', '', 'Internet');
    for (let w = 0; w < 4; w++) add('a_joint', day(4 + w * 7), -vary(9500, 0.35), 'Albert Heijn 1234', '', '');
    add('a_joint', day(14), -vary(4200, 0.4), 'Jumbo', '', '');
    add('a_sam', day(10), -1799, 'Spotify', '', '');
    add('a_robin', day(12), -vary(6000, 0.5), 'NS Groep', '', '');
    add('a_sam', day(16), -vary(5500, 0.6), 'Shell', '', '');
    add('a_robin', day(18), -vary(3500, 0.5), 'Thuisbezorgd.nl', '', '');
    add('a_sam', day(20), -vary(4500, 0.8), 'Sportschool Fit', '', '');
    if (i % 3 === 0) add('a_robin', day(22), -vary(7500, 0.4), 'Kruidvat', '', '');
    // Robin doet soms boodschappen van eigen rekening (gedeeld)
    if (i % 2 === 0) add('a_robin', day(9), -vary(6500, 0.3), 'Lidl', '', '');
    add('a_sam', day(28), -50000, 'Spaarrekening Sam', 'NL00TEST0000000004', 'Sparen');
    if (i === 5) { // zomervakantie: deze maand komt er meer uit dan binnen
      add('a_joint', day(12), -184000, 'Transavia', '', 'Vluchten');
      add('a_joint', day(13), -162500, 'Booking.com', '', 'Appartement');
    }
  }
  d.accounts.push({ id: 'a_spaar', name: 'Spaarrekening Sam', iban: 'NL00TEST0000000004', owner: 'p1' });
  d.rules.push({ id: uid('r'), pattern: 'woningverhuur', field: 'counterparty', categoryId: 'cat_wonen' });
  applyRules(d);
  // Boodschappen van Robins eigen rekening markeren als gedeeld
  for (const t of d.transactions) if (t.accountId === 'a_robin' && t.counterparty === 'Lidl') t.shared = true;
  d.transactions.sort((a, b) => b.date.localeCompare(a.date));
  return d;
}
