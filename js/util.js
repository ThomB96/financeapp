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

// ---- datumrekenen (UTC, zodat zomertijd geen dag verschuift) ----
export function parseIso(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

export function isoFromMs(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

export function addDays(iso, n) {
  return isoFromMs(parseIso(iso) + n * 86400000);
}

/** Aantal dagen van a naar b (positief als b later is). */
export function daysBetween(a, b) {
  return Math.round((parseIso(b) - parseIso(a)) / 86400000);
}

export function daysInMonth(period) {
  const [y, m] = period.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function monthEnd(period) {
  return `${period}-${String(daysInMonth(period)).padStart(2, '0')}`;
}

/** Zelfde dag n maanden later; dag wordt begrensd op de maandlengte. */
export function addMonthsIso(iso, n, day) {
  const p = shiftMonth(iso.slice(0, 7), n);
  const d = Math.min(day || Number(iso.slice(8, 10)), daysInMonth(p));
  return `${p}-${String(d).padStart(2, '0')}`;
}

/** Aantal maanden van periode a naar periode b (YYYY-MM). */
export function monthsBetween(a, b) {
  const [ya, ma] = a.split('-').map(Number);
  const [yb, mb] = b.split('-').map(Number);
  return (yb - ya) * 12 + (mb - ma);
}

export function median(arr) {
  if (!arr.length) return 0;
  const s = [...arr].sort((x, y) => x - y);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Variatiecoëfficiënt: spreiding t.o.v. het gemiddelde (0 = altijd hetzelfde). */
export function cv(arr) {
  if (arr.length < 2) return 0;
  const mean = arr.reduce((a, b) => a + b, 0) / arr.length;
  if (!mean) return 0;
  const v = arr.reduce((a, b) => a + (b - mean) ** 2, 0) / arr.length;
  return Math.sqrt(v) / Math.abs(mean);
}

export function fmtDateShort(iso) {
  const [, m, d] = iso.split('-');
  return `${Number(d)} ${MONTHS[Number(m) - 1]}`;
}

const WEEKDAYS = ['zo', 'ma', 'di', 'wo', 'do', 'vr', 'za'];
export function weekday(iso) {
  return WEEKDAYS[new Date(parseIso(iso)).getUTCDay()];
}

export function fmtRelDays(n) {
  if (n === 0) return 'vandaag';
  if (n === 1) return 'morgen';
  if (n === -1) return 'gisteren';
  return n > 0 ? `over ${n} dagen` : `${-n} dagen geleden`;
}

/** SVG-element maken (attributen via setAttribute: presentatie-attributen, geen inline style). */
export function svg(tag, attrs, ...children) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.setAttribute('class', v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, String(v));
  }
  appendChildren(el, children);
  return el;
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
