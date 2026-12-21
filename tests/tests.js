// Draai via een lokale webserver: open /tests/ in de browser.
import { parseAmount } from '../js/util.js';
import { parseCsv, parseBankFile, parseAbnDescription, assignImportKeys, latestBalances, parseDegiroPortfolio } from '../js/csv.js';
import { newData, ruleMatches, categorize, findAccountByIban, TRANSFER_ID, migrateData } from '../js/model.js';
import { computeSplit, summarize, openBalance } from '../js/finance.js';
import { detectRecurring, upcoming } from '../js/recurring.js';
import { budgetStatus, suggestBudget } from '../js/budget.js';
import { balanceOn, forecast } from '../js/forecast.js';
import { goalStatus } from '../js/goals.js';
import { netWorthOn } from '../js/networth.js';
import { buildInsights } from '../js/insights.js';
import { maskText } from '../js/ai.js';
import { deriveKey, newSalt, encryptData, decryptFile } from '../js/crypto.js';

const results = [];
async function test(name, fn) {
  try { await fn(); results.push(['ok', name]); }
  catch (e) { results.push(['FOUT', name + ' — ' + e.message]); }
}
function eq(a, b) {
  const sa = JSON.stringify(a), sb = JSON.stringify(b);
  if (sa !== sb) throw new Error(`verwacht ${sb}, kreeg ${sa}`);
}

// Fictieve voorbeeldbestanden
const ING_NL = '\uFEFF"Datum";"Naam / Omschrijving";"Rekening";"Tegenrekening";"Code";"Af Bij";"Bedrag (EUR)";"Mutatiesoort";"Mededelingen";"Saldo na mutatie";"Tag"\r\n' +
  '"20241105";"Albert Heijn 1234";"NL00TEST0000000001";"";"BA";"Af";"23,45";"Betaalautomaat";"Pasvolgnr: 001 05-11-2024 18:01";"1000,00";""\r\n' +
  '"20241105";"Albert Heijn 1234";"NL00TEST0000000001";"";"BA";"Af";"23,45";"Betaalautomaat";"Pasvolgnr: 001 05-11-2024 18:01";"976,55";""\r\n' +
  '"20241124";"Werkgever; met puntkomma";"NL00TEST0000000001";"NL00TEST0000000099";"GT";"Bij";"3.200,00";"Overschrijving";"Salaris november";"4176,55";""\r\n';
const ING_EN = 'Date,Name / Description,Account,Counterparty,Code,Debit/credit,Amount (EUR),Transaction type,Notifications\n' +
  '20241101,Spotify,NL00TEST0000000001,,IC,Debit,"17,99",Direct debit,Premium\n';
const ABN_TAB =
  '123456789\tEUR\t20241103\t1000,00\t976,55\t20241103\t-23,45\tBEA, Betaalpas                   ALBERT HEIJN 1234,PAS123        NR:ABC123, 03.11.24/14:02        AMSTERDAM\n' +
  '123456789\tEUR\t20241104\t976,55\t876,55\t20241104\t-100,00\t/TRTP/SEPA OVERBOEKING/IBAN/NL00TEST0000000003/BIC/TESTNL2A/NAME/Gezamenlijke rekening/REMI/Inleg november/EREF/NOTPROVIDED\n' +
  '123456789\tEUR\t20241105\t876,55\t856,55\t20241105\t-20,00\tSEPA Incasso algemeen doorlopend Incassant: NL00ZZZ000000000000  Naam: Ziggo Services BV        Omschrijving: Internet november   IBAN: NL00TEST0000000097\n';

await test('parseAmount', () => {
  eq(parseAmount('1.234,56'), 123456);
  eq(parseAmount('-12,34'), -1234);
  eq(parseAmount('12.34'), 1234);
  eq(parseAmount('3.200'), 320000);
  eq(parseAmount('17'), 1700);
  eq(Number.isNaN(parseAmount('abc')), true);
});

await test('parseCsv met quotes en scheidingsteken in veld', () => {
  const rows = parseCsv('"a";"b;c";"d ""x"""\n1;2;3\n');
  eq(rows, [['a', 'b;c', 'd "x"'], ['1', '2', '3']]);
});

await test('ING NL', () => {
  const r = parseBankFile(ING_NL);
  eq(r.bank, 'ING');
  eq(r.rows.length, 3);
  eq(r.rows[0].amount, -2345);
  eq(r.rows[0].date, '2024-11-05');
  eq(r.rows[2].amount, 320000);
  eq(r.rows[2].counterparty, 'Werkgever; met puntkomma');
  eq(r.rows[2].counterIban, 'NL00TEST0000000099');
});

await test('ING EN (komma)', () => {
  const r = parseBankFile(ING_EN);
  eq(r.rows[0].amount, -1799);
  eq(r.rows[0].counterparty, 'Spotify');
});

await test('ABN AMRO TAB', () => {
  const r = parseBankFile(ABN_TAB);
  eq(r.bank, 'ABN AMRO');
  eq(r.rows.length, 3);
  eq(r.rows[0].counterparty, 'ALBERT HEIJN 1234');
  eq(r.rows[0].amount, -2345);
  eq(r.rows[1].counterparty, 'Gezamenlijke rekening');
  eq(r.rows[1].counterIban, 'NL00TEST0000000003');
  eq(r.rows[1].description, 'Inleg november');
  eq(r.rows[2].counterparty, 'Ziggo Services BV');
  eq(r.rows[2].description, 'Internet november');
});

await test('ABN oud BEA-formaat', () => {
  const d = parseAbnDescription('BEA   NR:XXXX01   01.11.24/12.34 JUMBO UTRECHT,PAS123');
  eq(d.counterparty, 'JUMBO UTRECHT');
});

await test('Onbekend formaat geeft nette fout', () => {
  let msg = '';
  try { parseBankFile('foo,bar\n1,2'); } catch (e) { msg = e.message; }
  eq(msg.startsWith('Onbekend formaat'), true);
});

await test('Dubbelcheck: 2x zelfde aankoop blijft 2x, overlappende export is dubbel', () => {
  const a = assignImportKeys(parseBankFile(ING_NL).rows);
  eq(a[0].importKey === a[1].importKey, false);
  const b = assignImportKeys(parseBankFile(ING_NL).rows);
  eq(a.map(x => x.importKey), b.map(x => x.importKey));
});

await test('Regels matchen op woordbegin', () => {
  const r = { pattern: 'action', field: 'any' };
  eq(ruleMatches(r, { counterparty: 'Action 1234', description: '' }), true);
  eq(ruleMatches(r, { counterparty: 'Transaction fee', description: '' }), false);
  eq(ruleMatches({ pattern: 'plus ', field: 'any' }, { counterparty: 'PLUS', description: '' }), true);
  eq(ruleMatches({ pattern: 'plus ', field: 'any' }, { counterparty: 'Plusbus', description: '' }), false);
});

await test('Categoriseren: eigen rekening = overboeking, anders regels', () => {
  const d = newData(['A', 'B']);
  d.accounts.push({ id: 'j', name: 'Gez', iban: 'NL00TEST0000000003', owner: 'joint' });
  eq(categorize(d, { counterparty: 'Albert Heijn 1234', description: '', counterIban: '' }), 'cat_boodschappen');
  eq(categorize(d, { counterparty: 'Albert Heijn', description: '', counterIban: 'NL00TEST0000000003' }), TRANSFER_ID);
});

await test('ABN-rekeningnummer vindt IBAN', () => {
  const d = newData(['A', 'B']);
  d.accounts.push({ id: 'x', name: 'ABN', iban: 'NL00ABNA0123456789', owner: 'p1' });
  eq(findAccountByIban(d, '123456789').id, 'x');
});

await test('Verdeling naar rato', () => {
  const d = newData(['A', 'B']);
  d.persons[0].netIncome = 300000; d.persons[1].netIncome = 200000; // 60/40
  d.accounts = [
    { id: 'a', name: 'A', iban: 'NL00TEST0000000001', owner: 'p1' },
    { id: 'b', name: 'B', iban: 'NL00TEST0000000002', owner: 'p2' },
    { id: 'j', name: 'J', iban: 'NL00TEST0000000003', owner: 'joint' },
  ];
  const t = (accountId, amount, counterIban, categoryId, extra = {}) =>
    ({ id: Math.random() + '', date: '2024-11-10', accountId, amount, counterIban, counterparty: '', description: '', categoryId, ...extra });
  d.transactions = [
    t('j', 50000, 'NL00TEST0000000001', TRANSFER_ID),  // A legt 500 in
    t('j', 50000, 'NL00TEST0000000002', TRANSFER_ID),  // B legt 500 in
    t('a', -50000, 'NL00TEST0000000003', TRANSFER_ID), // spiegel, mag niet dubbel tellen
    t('j', -80000, '', 'cat_wonen'),
    t('b', -10000, '', 'cat_boodschappen', { shared: true }), // B betaalt gedeeld van eigen rekening
    t('a', -5000, '', 'cat_vrijetijd'),                         // privé, telt niet mee
  ];
  const s = computeSplit(d, '2024-11');
  const [A, B] = s.persons;
  eq(A.contribution, 50000);
  eq(B.contribution, 60000);
  eq(A.fair, 66000);  // 60% van 1100
  eq(B.fair, 44000);
  eq(A.balance, -16000);
  eq(s.sharedExpenses, 90000);
  eq(s.jointSurplus, 20000);
  const sum = summarize(d, '2024-11');
  eq(sum.expense, 95000); // overboekingen tellen niet mee
});

await test('Versleutelen en ontsleutelen', async () => {
  const salt = newSalt();
  const session = { key: await deriveKey('correct horse battery', salt, 100000), salt, iterations: 100000 };
  const text = await encryptData({ hallo: 'wereld', n: 1 }, session);
  if (text.includes('wereld')) throw new Error('platte tekst in bestand');
  const { data } = await decryptFile(text, 'correct horse battery');
  eq(data, { hallo: 'wereld', n: 1 });
  let msg = '';
  try { await decryptFile(text, 'fout wachtwoord'); } catch (e) { msg = e.message; }
  eq(msg, 'Wachtwoord onjuist of bestand beschadigd.');
  // Manipulatie van de header wordt gedetecteerd
  const obj = JSON.parse(text); obj.iter = 200000;
  msg = '';
  try { await decryptFile(JSON.stringify(obj), 'correct horse battery'); } catch (e) { msg = e.message; }
  eq(msg, 'Wachtwoord onjuist of bestand beschadigd.');
});


// ---------- uitbreiding: slimme functies ----------
function household() {
  const d = migrateData(newData(['A', 'B']));
  d.persons[0].netIncome = 300000; d.persons[1].netIncome = 200000;
  d.accounts = [
    { id: 'a1', name: 'Eigen A', iban: 'NL00TEST0000000001', owner: 'p1', kind: 'checking' },
    { id: 'a2', name: 'Eigen B', iban: 'NL00TEST0000000002', owner: 'p2', kind: 'checking' },
    { id: 'aj', name: 'Samen', iban: 'NL00TEST0000000003', owner: 'joint', kind: 'checking' },
  ];
  return d;
}
let n = 0;
const tx = (accountId, date, amount, counterparty, categoryId = null, extra = {}) =>
  ({ id: 't' + (++n), accountId, date, amount, counterparty, counterIban: '', description: '', categoryId, categorySource: categoryId ? 'rule' : null, shared: null, source: 'test', ...extra });

await test('migrateData vult ontbrekende velden aan zonder bestaande te wissen', () => {
  const old = { version: 1, persons: [{ id: 'p1', name: 'A' }], accounts: [{ id: 'x', name: 'Spaarrekening', owner: 'p1' }], categories: [], rules: [], transactions: [], settings: { lowBalance: 5000 } };
  const m = migrateData(old);
  eq([m.version, m.accounts[0].kind, m.settings.lowBalance, m.settings.forecastDays, Array.isArray(m.goals), m.settings.ai.enabled], [2, 'savings', 5000, 60, true, false]);
});

await test('Terugkerende posten: maandelijks, prijsverhoging en volgende datum', () => {
  const d = household();
  for (let m = 1; m <= 6; m++) d.transactions.push(tx('a1', `2026-0${m}-10`, m >= 5 ? -1999 : -1799, 'Spotify', 'cat_abonnementen'));
  for (let m = 1; m <= 6; m++) d.transactions.push(tx('aj', `2026-0${m}-01`, -145000, 'Verhuurder', 'cat_wonen'));
  d.transactions.push(tx('a1', '2026-03-15', -8900, 'Eenmalige winkel', 'cat_huishouden'));
  const items = detectRecurring(d, '2026-06-20');
  const spot = items.find(i => i.name === 'Spotify');
  const rent = items.find(i => i.name === 'Verhuurder');
  eq([spot.cadence, spot.nextDate, spot.expected, spot.priceChange?.from, spot.priceChange?.to, spot.priceChange?.date], ['monthly', '2026-07-10', 1999, 1799, 1999, '2026-05-10']);
  eq([rent.cadence, rent.nextDate], ['monthly', '2026-07-01']);
  eq(items.some(i => i.name === 'Eenmalige winkel'), false);
  const up = upcoming(items, '2026-06-21', '2026-07-12');
  eq(up.map(u => u.item.name), ['Verhuurder', 'Spotify']);
});

await test('Budget: verbruik, verwachting aan het eind en status', () => {
  const d = household();
  d.budgets = { cat_boodschappen: 40000 };
  d.transactions.push(tx('aj', '2026-06-03', -12000, 'Supermarkt', 'cat_boodschappen'));
  d.transactions.push(tx('aj', '2026-06-09', -13000, 'Supermarkt', 'cat_boodschappen'));
  const b = budgetStatus(d, '2026-06', '2026-06-10', []);
  const r = b.rows.find(x => x.categoryId === 'cat_boodschappen');
  eq([r.spent, r.budget, r.status], [25000, 40000, 'risk']);
  if (!(r.projected > 40000)) throw new Error('verwachting zou boven budget moeten liggen, kreeg ' + r.projected);
  const done = budgetStatus(d, '2026-05', '2026-06-10', []);
  eq(done.isCurrent, false);
});

await test('Budgetvoorstel: mediaan van eerdere maanden, afgerond op €10', () => {
  const d = household();
  [31000, 36500, 33200].forEach((a, i) => d.transactions.push(tx('aj', `2026-0${i + 1}-05`, -a, 'Supermarkt', 'cat_boodschappen')));
  eq(suggestBudget(d, 'cat_boodschappen', '2026-04'), 34000);
});

await test('Saldo op een datum en vooruitblik met vaste lasten', () => {
  const d = household();
  d.accounts[2].balance = { date: '2026-06-20', amount: 200000 };
  d.transactions.push(tx('aj', '2026-06-18', -5000, 'Winkel', 'cat_huishouden'));
  eq(balanceOn(d, d.accounts[2], '2026-06-17'), 205000);
  for (let m = 1; m <= 6; m++) d.transactions.push(tx('aj', `2026-0${m}-01`, -150000, 'Verhuurder', 'cat_wonen'));
  const rec = detectRecurring(d, '2026-06-20');
  const fc = forecast(d, rec, '2026-06-20', 30);
  const acc = fc.accounts.find(f => f.account.id === 'aj');
  if (!(acc.low.balance <= 50000 && acc.low.date >= '2026-07-01')) throw new Error(`laagste punt verkeerd: ${JSON.stringify(acc.low)}`);
  eq(acc.events.some(e => e.item.name === 'Verhuurder' && e.date === '2026-07-01'), true);
});

await test('Gesplitste transactie telt per categorie', () => {
  const d = household();
  d.transactions.push(tx('aj', '2026-06-05', -10000, 'Warenhuis', 'cat_huishouden', { splits: [{ categoryId: 'cat_huishouden', amount: -6000 }, { categoryId: 'cat_boodschappen', amount: -4000 }] }));
  const s = summarize(d, '2026-06');
  const by = Object.fromEntries(s.categories.map(c => [c.categoryId, c.amount]));
  eq([s.expense, by.cat_huishouden, by.cat_boodschappen], [10000, 6000, 4000]);
});

await test('Openstaand saldo verrekenen', () => {
  const d = household();
  // A legt alles in, gezamenlijke kosten 1000: A had 600 moeten dragen
  d.transactions.push(tx('aj', '2026-06-02', 100000, 'A', null, { counterIban: 'NL00TEST0000000001' }));
  d.transactions.push(tx('a1', '2026-06-02', -100000, 'Samen', null, { counterIban: 'NL00TEST0000000003' }));
  d.transactions.push(tx('aj', '2026-06-05', -100000, 'Supermarkt', 'cat_boodschappen'));
  d.transactions.forEach(t => { if (t.counterIban) t.categoryId = TRANSFER_ID; });
  const before = openBalance(d, '2026-06');
  eq(before, 40000);
  d.settlements.push({ id: 's1', date: '2026-06-30', period: '2026-06', from: 'p2', to: 'p1', amount: 40000 });
  eq(openBalance(d, '2026-06'), 0);
});

await test('Doel: maandbedrag nodig en verdeling naar rato', () => {
  const d = household();
  const goal = { id: 'g', name: 'Vakantie', target: 300000, deadline: '2026-12', owner: 'joint', accountId: null, contributions: [{ date: '2026-05-28', amount: 60000 }], createdAt: '2026-05-01' };
  const g = goalStatus(d, goal, '2026-06-15');
  eq([g.progress, g.remaining], [60000, 240000]);
  if (!(g.monthlyNeeded >= 34000 && g.monthlyNeeded <= 40000)) throw new Error('maandbedrag ' + g.monthlyNeeded);
  eq(g.perPerson.map(p => Math.round(p.amount / g.monthlyNeeded * 10)), [6, 4]);
});

await test('Vermogen: rekeningen plus bezittingen min schulden', () => {
  const d = household();
  d.accounts[0].balance = { date: '2026-06-01', amount: 100000 };
  d.assets.push({ id: 'x', name: 'Beleggen', kind: 'invest', owner: 'p1', values: [{ date: '2026-05-31', value: 500000 }] });
  d.assets.push({ id: 'y', name: 'Lening', kind: 'loan', owner: 'p2', values: [{ date: '2026-05-31', value: 200000 }] });
  const nw = netWorthOn(d, '2026-06-10');
  eq(nw.total, 400000);
});

await test('Inzichten: dubbele afschrijving en prijsverhoging', () => {
  const d = household();
  for (let m = 1; m <= 6; m++) d.transactions.push(tx('a1', `2026-0${m}-10`, m >= 5 ? -1999 : -1799, 'Spotify', 'cat_abonnementen'));
  d.transactions.push(tx('a2', '2026-06-15', -4999, 'Webwinkel', 'cat_huishouden'));
  d.transactions.push(tx('a2', '2026-06-15', -4999, 'Webwinkel', 'cat_huishouden'));
  const asOf = '2026-06-20';
  const recurring = detectRecurring(d, asOf);
  const ins = buildInsights(d, { asOf, recurring, budget: budgetStatus(d, '2026-06', asOf, recurring), forecast: forecast(d, recurring, asOf, 30), goals: [] });
  const ids = ins.map(i => i.id.split(':')[0]);
  eq([ids.includes('dup'), ids.includes('price')], [true, true]);
  // Weggeklikt blijft weg
  d.dismissed[ins.find(i => i.id.startsWith('dup')).id] = true;
  const again = buildInsights(d, { asOf, recurring, budget: budgetStatus(d, '2026-06', asOf, recurring), forecast: forecast(d, recurring, asOf, 30), goals: [] });
  eq(again.some(i => i.id.startsWith('dup')), false);
});

await test('Saldo uit de bankexport overnemen', () => {
  const p = parseBankFile(ING_NL, 'ing.csv');
  const b = latestBalances(p.rows);
  eq(b.get('NL00TEST0000000001'), { date: '2024-11-24', amount: 417655 });
});

await test('DeGiro-portefeuille inlezen', () => {
  const csv = 'Product,Symbool/ISIN,Aantal,Slotkoers,Lokale waarde,,Waarde in EUR\n' +
    'VANGUARD FTSE ALL-WORLD,IE00TEST0001,12,"110,50",EUR,"1326,00","1326,00"\n' +
    'CASH & CASH FUND & FTX CASH (EUR),,,,EUR,"54,20","54,20"\n';
  const r = parseDegiroPortfolio(csv);
  eq([r.positions.length, r.positions[0].qty, r.total], [2, 12, 138020]);
});

await test('Privacy: rekeningnummers en lange nummers worden gemaskeerd voor Claude', () => {
  const m = maskText('Betaling NL00TEST0000000001 kenmerk 123456789012 Albert Heijn');
  if (/NL00TEST|123456789012/.test(m)) throw new Error('niet gemaskeerd: ' + m);
  if (!m.includes('Albert Heijn')) throw new Error('naam verdwenen: ' + m);
});

const failed = results.filter(r => r[0] !== 'ok').length;
const out = document.getElementById('out');
out.textContent = results.map(r => `${r[0].padEnd(4)}  ${r[1]}`).join('\n') +
  `\n\n${results.length - failed}/${results.length} geslaagd`;
document.title = failed ? `FOUT (${failed})` : 'Alles geslaagd';
window.__testResult = { total: results.length, failed, results };
