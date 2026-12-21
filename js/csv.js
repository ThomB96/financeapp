// CSV-import voor ING (CSV, NL en EN) en ABN AMRO (TAB-export).
import { parseAmount, normIban } from './util.js';

/** RFC4180-achtige parser met automatische scheidingstekenherkenning. */
export function parseCsv(text, delimiter) {
  text = text.replace(/^\uFEFF/, '');
  if (!delimiter) delimiter = detectDelimiter(text);
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else quoted = false;
      } else field += c;
    } else if (c === '"' && field === '') {
      quoted = true;
    } else if (c === delimiter) {
      row.push(field); field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

function detectDelimiter(text) {
  const firstLine = text.split(/\r?\n/, 1)[0];
  const counts = { ';': 0, ',': 0, '\t': 0 };
  let quoted = false;
  for (const c of firstLine) {
    if (c === '"') quoted = !quoted;
    else if (!quoted && c in counts) counts[c]++;
  }
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
}

function ymd(s) {
  s = String(s).trim();
  if (/^\d{8}$/.test(s)) return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
}

const squash = s => String(s || '').replace(/\s+/g, ' ').trim();

/**
 * Geeft { bank, rows: [{ iban, date, amount, counterparty, counterIban, description }], errors }.
 * amount in centen; negatief = af.
 */
export function parseBankFile(text, fileName = '') {
  const clean = text.replace(/^\uFEFF/, '');
  const firstLine = clean.split(/\r?\n/, 1)[0];
  if (/Naam \/ Omschrijving|Name \/ Description/i.test(firstLine)) return parseIng(clean);
  // ABN AMRO TAB: geen kopregel, 8 kolommen, tab-gescheiden
  const tabCols = firstLine.split('\t');
  if (tabCols.length >= 8 && /^\d{8}$/.test(tabCols[2].trim())) return parseAbnTab(clean);
  throw new Error(`Onbekend formaat${fileName ? ` (${fileName})` : ''}. Ondersteund: ING-CSV en ABN AMRO TAB-export.`);
}

function parseIng(text) {
  const rows = parseCsv(text);
  const head = rows[0].map(s => s.trim().toLowerCase());
  const col = (...names) => {
    for (const n of names) { const i = head.indexOf(n.toLowerCase()); if (i >= 0) return i; }
    return -1;
  };
  const c = {
    date: col('Datum', 'Date'),
    name: col('Naam / Omschrijving', 'Name / Description'),
    iban: col('Rekening', 'Account'),
    counter: col('Tegenrekening', 'Counterparty'),
    afbij: col('Af Bij', 'Debit/credit'),
    amount: col('Bedrag (EUR)', 'Amount (EUR)'),
    type: col('Mutatiesoort', 'Transaction type'),
    memo: col('Mededelingen', 'Notifications'),
    balance: col('Saldo na mutatie', 'Resulting balance', 'Balance after transaction'),
  };
  if (c.date < 0 || c.amount < 0 || c.afbij < 0) throw new Error('ING-bestand mist verplichte kolommen.');
  const out = [];
  const errors = [];
  rows.slice(1).forEach((r, idx) => {
    if (r.length < 3) return;
    const date = ymd(r[c.date]);
    let amount = parseAmount(r[c.amount]);
    if (!date || isNaN(amount)) { errors.push(`Regel ${idx + 2} overgeslagen`); return; }
    amount = Math.abs(amount);
    const af = /^(af|debit)$/i.test(squash(r[c.afbij]));
    out.push({
      iban: normIban(r[c.iban]),
      date,
      amount: af ? -amount : amount,
      counterparty: squash(r[c.name]),
      counterIban: c.counter >= 0 ? normIban(r[c.counter]) : '',
      description: squash(c.memo >= 0 ? r[c.memo] : ''),
      type: c.type >= 0 ? squash(r[c.type]) : '',
      balanceAfter: c.balance >= 0 ? parseAmount(r[c.balance]) : NaN,
    });
  });
  return { bank: 'ING', rows: out, errors };
}

function parseAbnTab(text) {
  const out = [];
  const errors = [];
  text.split(/\r?\n/).forEach((line, idx) => {
    if (!line.trim()) return;
    const f = line.split('\t');
    if (f.length < 8) { errors.push(`Regel ${idx + 1} overgeslagen`); return; }
    const date = ymd(f[2]);
    const amount = parseAmount(f[6]);
    if (!date || isNaN(amount)) { errors.push(`Regel ${idx + 1} overgeslagen`); return; }
    const d = parseAbnDescription(f.slice(7).join(' '));
    out.push({ iban: normIban(f[0]), date, amount, ...d, balanceAfter: parseAmount(f[4]) });
  });
  return { bank: 'ABN AMRO', rows: out, errors };
}

/** Haalt tegenpartij, tegenrekening en omschrijving uit de ABN-omschrijvingstekst. */
export function parseAbnDescription(raw) {
  const s = String(raw || '');
  // Nieuw SEPA-formaat: /TRTP/.../IBAN/NL../BIC/../NAME/../REMI/../EREF/..
  if (s.trim().startsWith('/')) {
    const parts = {};
    const re = /\/(TRTP|IBAN|BIC|NAME|REMI|EREF|MARF|CSID|ORDP|BENM|ID|ADDR|USTD)\//g;
    const keys = [];
    let m;
    while ((m = re.exec(s))) keys.push({ key: m[1], start: m.index, end: re.lastIndex });
    keys.forEach((k, i) => {
      const next = keys[i + 1] ? keys[i + 1].start : s.length;
      parts[k.key] = squash(s.slice(k.end, next));
    });
    return {
      counterparty: parts.NAME || parts.TRTP || squash(s).slice(0, 60),
      counterIban: normIban(parts.IBAN || ''),
      description: parts.REMI || '',
      type: parts.TRTP || '',
    };
  }
  // Ouder SEPA-formaat met labels
  if (/Naam:/i.test(s)) {
    const get = label => {
      const m = s.match(new RegExp(label + ':\\s*(.*?)(?=\\s{2,}\\w+:|$)', 'i'));
      return m ? squash(m[1]) : '';
    };
    return {
      counterparty: get('Naam'),
      counterIban: normIban(get('IBAN')),
      description: get('Omschrijving'),
      type: squash(s.split(/\s{2,}/)[0]),
    };
  }
  // Betaalpas (BEA) / geldautomaat (GEA)
  if (/^\s*(BEA|GEA)/.test(s)) {
    // Oud: "BEA NR:.. 01.11.24/12.34 WINKEL PLAATS,PAS123"; nieuw: "BEA, Betaalpas  WINKEL,PAS123 NR:.."
    let m = s.match(/\d{2}\.\d{2}\.\d{2}\/\d{2}[.:]\d{2}\s+(.+?),PAS/);
    if (!m) m = s.match(/^\s*(?:BEA|GEA),?\s+(?:(?:Betaalpas|Apple Pay|Google Pay|Garmin Pay)\s+)?(.+?),PAS/i);
    return {
      counterparty: m ? squash(m[1]) : squash(s).slice(0, 60),
      counterIban: '',
      description: '',
      type: s.trim().startsWith('GEA') ? 'Geldautomaat' : 'Betaalpas',
    };
  }
  return { counterparty: squash(s).slice(0, 60), counterIban: '', description: squash(s), type: '' };
}

/** Sleutel om dubbele transacties te herkennen (bij overlappende exports). */
export function baseKey(r) {
  return [r.iban, r.date, r.amount, squash(r.counterparty).toLowerCase(), squash(r.description).toLowerCase()].join('|');
}

/**
 * Geeft elke rij een importKey. Twee identieke transacties op één dag (2x zelfde koffie)
 * krijgen #1 en #2, zodat ze niet als dubbel worden gezien.
 */
export function assignImportKeys(rows) {
  const seen = new Map();
  return rows.map(r => {
    const k = baseKey(r);
    const n = (seen.get(k) || 0) + 1;
    seen.set(k, n);
    return { ...r, importKey: `${k}#${n}` };
  });
}

/**
 * Laatst bekende saldo per rekening uit een export: het saldo na de laatste mutatie
 * op de laatste datum. Volgorde binnen een dag is per bank anders, dus we zoeken de
 * mutatie waarvan het saldo niet het "saldo ervoor" van een andere mutatie die dag is.
 */
export function latestBalances(rows) {
  const byIban = new Map();
  for (const r of rows) {
    if (!r.iban || !Number.isFinite(r.balanceAfter)) continue;
    const cur = byIban.get(r.iban);
    if (!cur || r.date > cur.date) byIban.set(r.iban, { date: r.date, rows: [r] });
    else if (r.date === cur.date) cur.rows.push(r);
  }
  const out = new Map();
  for (const [iban, { date, rows: dayRows }] of byIban) {
    const before = new Set(dayRows.map(r => r.balanceAfter - r.amount));
    const last = dayRows.find(r => !before.has(r.balanceAfter)) || dayRows[dayRows.length - 1];
    out.set(iban, { date, amount: last.balanceAfter });
  }
  return out;
}

/**
 * DeGiro-portefeuille (Portfolio.csv, NL of EN). Geeft posities en totale waarde in EUR.
 * Best effort: DeGiro wijzigt het formaat soms, dus de gebruiker controleert het totaal.
 */
export function parseDegiroPortfolio(text) {
  const rows = parseCsv(text.replace(/^\uFEFF/, ''));
  if (!rows.length) throw new Error('Leeg bestand.');
  const head = rows[0].map(s => s.trim().toLowerCase());
  const find = (...names) => head.findIndex(x => names.includes(x));
  const c = {
    name: find('product'),
    isin: find('symbool/isin', 'symbol/isin', 'isin'),
    qty: find('aantal', 'quantity', 'amount'),
    value: find('waarde in eur', 'value in eur', 'waarde (eur)', 'value (eur)'),
  };
  if (c.name < 0 || c.value < 0) throw new Error('Dit lijkt geen DeGiro-portefeuille (Portfolio.csv). Exporteer via Portefeuille → Exporteren → CSV.');
  const money = s => parseAmount(String(s || '').replace(/[A-Za-z\s]/g, ''));
  const positions = [];
  for (const r of rows.slice(1)) {
    const name = squash(r[c.name]);
    const value = money(r[c.value]);
    if (!name || !Number.isFinite(value)) continue;
    positions.push({
      name,
      isin: c.isin >= 0 ? squash(r[c.isin]) : '',
      qty: c.qty >= 0 ? Number(String(r[c.qty]).replace(',', '.')) || 0 : 0,
      value,
    });
  }
  if (!positions.length) throw new Error('Geen posities gevonden in het bestand.');
  return { positions, total: positions.reduce((s, p) => s + p.value, 0) };
}
