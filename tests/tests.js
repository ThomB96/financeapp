// Draai via een lokale webserver: open /tests/ in de browser.
import { parseAmount } from '../js/util.js';
import { parseCsv, parseBankFile, parseAbnDescription, assignImportKeys } from '../js/csv.js';
import { newData, ruleMatches, categorize, findAccountByIban, TRANSFER_ID } from '../js/model.js';
import { computeSplit, summarize } from '../js/finance.js';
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

const failed = results.filter(r => r[0] !== 'ok').length;
const out = document.getElementById('out');
out.textContent = results.map(r => `${r[0].padEnd(4)}  ${r[1]}`).join('\n') +
  `\n\n${results.length - failed}/${results.length} geslaagd`;
document.title = failed ? `FOUT (${failed})` : 'Alles geslaagd';
window.__testResult = { total: results.length, failed, results };
