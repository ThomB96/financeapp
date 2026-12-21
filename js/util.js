// Kleine hulpfuncties. Bedragen worden overal als centen (integer) opgeslagen.

const eur = new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR' });

export function fmtMoney(cents) {
  return eur.format((cents || 0) / 100);
}

const eurRound = new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0, minimumFractionDigits: 0 });

/** Afgerond op hele euro's, voor koppen. */
export function fmtMoneyRound(cents) {
  return eurRound.format(Math.round((cents || 0) / 100));
}

export function fmtPct(fraction) {
  if (!isFinite(fraction)) return '–';
  return (fraction * 100).toLocaleString('nl-NL', { maximumFractionDigits: 1 }) + '%';
}

const MONTHS = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
const MONTHS_LONG = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus',
  'september', 'oktober', 'november', 'december'];

export function fmtDate(iso) {
  const [y, m, d] = iso.split('-');
  return `${Number(d)} ${MONTHS[Number(m) - 1]} ${y}`;
}

export function fmtPeriod(period) {
  if (period.length === 4) return `Heel ${period}`;
  const [y, m] = period.split('-');
  return `${MONTHS_LONG[Number(m) - 1]} ${y}`;
}

export function monthShort(period) {
  const [y, m] = period.split('-');
  return `${MONTHS[Number(m) - 1]} '${y.slice(2)}`;
}

/** Parse "1.234,56", "-12,34", "12.34" of "12" naar centen. */
export function parseAmount(str) {
  let s = String(str).trim().replace(/\s|€/g, '');
  if (s === '') return NaN;
  let neg = false;
  if (s.startsWith('-')) { neg = true; s = s.slice(1); }
  else if (s.startsWith('+')) s = s.slice(1);
  if (s.includes(',')) {
    s = s.replace(/\./g, '').replace(',', '.');
  } else if (/^\d{1,3}(\.\d{3})+$/.test(s)) {
    s = s.replace(/\./g, '');
  }
  if (!/^\d+(\.\d+)?$/.test(s)) return NaN;
  const cents = Math.round(parseFloat(s) * 100);
  return neg ? -cents : cents;
}

export function normIban(s) {
  return String(s || '').replace(/\s/g, '').toUpperCase();
}

export function uid(prefix = 'id') {
  const b = crypto.getRandomValues(new Uint8Array(8));
  return prefix + '_' + Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
}

export function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function shiftMonth(period, delta) {
  let [y, m] = period.split('-').map(Number);
  m += delta;
  while (m < 1) { m += 12; y--; }
  while (m > 12) { m -= 12; y++; }
  return `${y}-${String(m).padStart(2, '0')}`;
}

export function inPeriod(dateIso, period) {
  return period === 'all' || dateIso.startsWith(period);
}

/**
 * Mini-DOM-helper. Tekst gaat altijd via textContent/TextNode, nooit via innerHTML,
 * zodat tekst uit bankbestanden geen script kan uitvoeren.
 */
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'value') el.value = v;
      else if (k === 'checked') el.checked = !!v;
      else if (k === 'selected') el.selected = !!v;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  appendChildren(el, children);
  return el;
}

function appendChildren(el, children) {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    if (Array.isArray(c)) appendChildren(el, c);
    else if (c instanceof Node) el.appendChild(c);
    else el.appendChild(document.createTextNode(String(c)));
  }
}
