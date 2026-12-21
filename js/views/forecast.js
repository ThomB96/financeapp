// Vooruit: saldoprognose, agenda van vaste posten en het overzicht van vaste lasten.
import { h, svg, fmtMoney, fmtMoneyRound, fmtDateShort, weekday, addDays, daysBetween, parseAmount, todayIso } from '../util.js';
import { upcoming, CADENCES } from '../recurring.js';
import { state, add, change, panel, analysis, catName, ownerDot, rerender, toast } from '../ui.js';

const W = 720;
const H = 230;
const PAD = { l: 8, r: 8, t: 18, b: 26 };

/** Saldolijn met nullijn, laagste punt en de grote vaste posten als stippen. */
function balanceChart(points, { low, events = [], threshold }) {
  const vals = points.map(p => p.balance);
  let min = Math.min(0, ...vals);
  let max = Math.max(...vals, 1);
  const span = max - min || 1;
  min -= span * 0.08; max += span * 0.08;
  const x = i => PAD.l + (i / (points.length - 1)) * (W - PAD.l - PAD.r);
  const y = v => PAD.t + (1 - (v - min) / (max - min)) * (H - PAD.t - PAD.b);
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.balance).toFixed(1)}`).join('');
  const area = `${line}L${x(points.length - 1).toFixed(1)},${y(min).toFixed(1)}L${x(0).toFixed(1)},${y(min).toFixed(1)}Z`;
  const idx = date => points.findIndex(p => p.date === date);
  const lowI = idx(low.date);

  const g = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'fc-chart', role: 'img', 'aria-label': `Verwacht saldo, laagste punt ${fmtMoney(low.balance)} op ${fmtDateShort(low.date)}` },
    svg('defs', null, svg('linearGradient', { id: 'fcfill', x1: 0, y1: 0, x2: 0, y2: 1 },
      svg('stop', { offset: '0%', 'stop-color': '#3A5BD9', 'stop-opacity': 0.22 }),
      svg('stop', { offset: '100%', 'stop-color': '#3A5BD9', 'stop-opacity': 0 }))),
    svg('path', { d: area, fill: 'url(#fcfill)' }),
    min < 0 ? svg('rect', { x: PAD.l, y: y(0), width: W - PAD.l - PAD.r, height: Math.max(0, y(min) - y(0)), class: 'fc-neg' }) : null,
    threshold > 0 && threshold < max ? svg('line', { x1: PAD.l, x2: W - PAD.r, y1: y(threshold), y2: y(threshold), class: 'fc-threshold' }) : null,
    svg('line', { x1: PAD.l, x2: W - PAD.r, y1: y(0), y2: y(0), class: 'fc-zero' }),
    svg('path', { d: line, class: 'fc-line' }));

  // Grote posten als stippen op de lijn
  const big = [...events].filter(e => Math.abs(e.amount) >= 5000).sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount)).slice(0, 10);
  for (const e of big) {
    const i = idx(e.date);
    if (i < 0) continue;
    g.append(svg('circle', { cx: x(i), cy: y(points[i].balance), r: 4.5, class: e.amount > 0 ? 'fc-ev in' : 'fc-ev out' },
      svg('title', null, `${fmtDateShort(e.date)}: ${e.item.name} ${fmtMoney(e.amount)}`)));
  }
  if (lowI > 0) {
    const lx = x(lowI);
    const ly = y(low.balance);
    g.append(svg('circle', { cx: lx, cy: ly, r: 6, class: 'fc-low' }),
      svg('text', { x: Math.min(W - 70, Math.max(70, lx)), y: Math.min(H - PAD.b - 6, ly + 22), 'text-anchor': 'middle', class: 'fc-low-label' }, `laagst ${fmtMoneyRound(low.balance)}`));
  }
  // Datumlabels: begin, elke ~2 weken
  for (let i = 0; i < points.length; i += 14) {
    g.append(svg('text', { x: x(i), y: H - 6, 'text-anchor': i === 0 ? 'start' : 'middle', class: 'fc-axis' }, i === 0 ? 'vandaag' : fmtDateShort(points[i].date)));
  }
  return g;
}

function balanceForm(acc) {
  const amt = h('input', { inputmode: 'decimal', placeholder: 'Saldo vandaag', 'aria-label': `Saldo ${acc.name}` });
  return h('div', { class: 'bal-form' },
    h('span', { class: 'bal-name' }, ownerDot(acc.owner), acc.name),
    amt,
    h('button', {
      class: 'btn sm', onclick: () => {
        const c = parseAmount(amt.value);
        if (Number.isNaN(c)) return toast('Vul een geldig bedrag in.');
        change(() => { acc.balance = { date: todayIso(), amount: c }; });
      },
    }, 'Opslaan'));
}

export function renderForecast() {
  const d = state.data;
  const a = analysis();
  const fc = a.forecast;
  const parts = [];

  const missing = d.accounts.filter(x => !x.balance);
  if (!fc.accounts.length) {
    parts.push(panel('fc-empty', 'Vooruitkijken begint bij jullie saldo',
      'Bij een import uit ING of ABN AMRO neemt de app het saldo automatisch over. Je kunt het ook hier invullen.',
      d.accounts.length ? h('div', { class: 'bal-forms' }, d.accounts.map(balanceForm)) : h('p', { class: 'muted' }, 'Importeer eerst een bankexport.')));
  } else {
    const sel = state.forecastAccount;
    const current = sel === 'total' || !fc.accounts.some(x => x.account.id === sel)
      ? (fc.total ? { ...fc.total, label: 'Alle betaalrekeningen', events: fc.accounts.filter(x => x.account.kind !== 'savings').flatMap(x => x.events), threshold: d.settings.lowBalance } : null)
      : (() => { const f = fc.accounts.find(x => x.account.id === sel); return { ...f, label: f.account.name, threshold: f.account.kind === 'savings' ? 0 : d.settings.lowBalance }; })();
    if (current) {
      const lowSoon = current.low.date > a.asOf;
      parts.push(h('section', { class: 'panel fc' },
        h('div', { class: 'fc-switch', role: 'tablist' },
          fc.total ? h('button', { class: 'chip-btn' + (sel === 'total' ? ' on' : ''), onclick: () => { state.forecastAccount = 'total'; rerender(); } }, 'Alle betaalrekeningen') : null,
          fc.accounts.map(f => h('button', { class: 'chip-btn' + (sel === f.account.id ? ' on' : ''), onclick: () => { state.forecastAccount = f.account.id; rerender(); } }, ownerDot(f.account.owner), f.account.name))),
        h('h1', { class: 'big-line' }, `Over ${fc.days} dagen naar verwachting ${fmtMoneyRound(current.end)}`),
        h('p', { class: 'fc-sub' },
          `Nu ${fmtMoney(current.start)}. `,
          lowSoon ? `Laagste punt ${fmtMoney(current.low.balance)} rond ${weekday(current.low.date)} ${fmtDateShort(current.low.date)}.` : 'Het saldo loopt vanaf nu niet verder terug dan vandaag.'),
        balanceChart(current.points, current),
        h('p', { class: 'fine' }, 'Vaste posten staan op hun verwachte datum; de overige uitgaven zijn gelijkmatig verdeeld op basis van de afgelopen drie maanden. Stippen zijn grote vaste posten.')));
    }
    if (missing.length) {
      parts.push(h('details', { class: 'panel thin' },
        h('summary', null, `${missing.length} rekening${missing.length === 1 ? '' : 'en'} zonder bekend saldo`),
        h('div', { class: 'bal-forms' }, missing.map(balanceForm))));
    }
  }

  parts.push(renderAgenda(a), renderFixedCosts(a));
  return h('div', { class: 'stack' }, ...parts);
}

function renderAgenda(a) {
  const list = upcoming(a.recurring, a.asOf, addDays(a.asOf, 31));
  if (!list.length) return null;
  const byDate = new Map();
  for (const e of list) { if (!byDate.has(e.date)) byDate.set(e.date, []); byDate.get(e.date).push(e); }
  return panel('agenda-panel', 'De komende 31 dagen', 'Verwachte vaste posten, inclusief overboekingen tussen jullie rekeningen',
    h('ol', { class: 'agenda long' }, [...byDate.entries()].map(([date, evs]) => h('li', null,
      h('span', { class: 'ag-date' }, h('b', null, fmtDateShort(date).split(' ')[0]), h('small', null, `${weekday(date)} ${fmtDateShort(date).split(' ')[1]}`)),
      h('div', { class: 'ag-items' }, evs.map(e => {
        const acc = state.data.accounts.find(x => x.id === e.item.accountId);
        return h('div', { class: 'ag-item' + (e.item.kind === 'transfer' ? ' transfer' : '') + (e.overdue ? ' late' : '') },
          h('span', { class: 'ag-name' }, acc ? ownerDot(acc.owner) : null, e.item.name, e.overdue ? h('span', { class: 'chip warn' }, 'te laat') : null),
          h('span', { class: 'ag-amt num ' + (e.amount > 0 ? 'pos' : '') }, fmtMoney(e.amount)));
      }))))));
}

function renderFixedCosts(a) {
  const d = state.data;
  const active = a.recurring.filter(r => r.active && r.kind !== 'transfer');
  const stopped = a.recurring.filter(r => !r.active && r.kind !== 'transfer');
  const income = active.filter(r => r.kind === 'income');
  const fixed = active.filter(r => r.kind === 'expense' && !r.isSubscription);
  const subs = active.filter(r => r.isSubscription);
  const sum = list => list.reduce((s, r) => s + r.monthly, 0);
  if (!a.recurring.length) {
    return panel('fixed', 'Vaste lasten en abonnementen', null,
      h('p', { class: 'muted' }, 'Nog niets herkend. De app herkent terugkerende betalingen na minimaal drie keer, zonder lijst van bekende bedrijven.'));
  }
  const table = (title, list, kind) => list.length ? h('div', { class: 'fx-group' },
    h('div', { class: 'fx-head' }, h('h3', null, title), h('span', { class: 'num' }, `${fmtMoney(sum(list))} per maand`)),
    h('div', { class: 'fx-rows' }, list.map(r => renderFixedRow(r, kind)))) : null;

  return panel('fixed', 'Vaste lasten en abonnementen', 'Automatisch herkend uit terugkerende betalingen. Klopt iets niet, klik dan op ×.',
    h('dl', { class: 'facts light fx-facts' },
      h('div', null, h('dt', null, 'Vaste inkomsten'), h('dd', { class: 'num pos' }, fmtMoney(sum(income)))),
      h('div', null, h('dt', null, 'Vaste lasten'), h('dd', { class: 'num' }, fmtMoney(sum(fixed)))),
      h('div', null, h('dt', null, 'Abonnementen'), h('dd', { class: 'num' }, fmtMoney(sum(subs)))),
      h('div', null, h('dt', null, 'Abonnementen per jaar'), h('dd', { class: 'num' }, fmtMoney(subs.reduce((s, r) => s + r.yearly, 0))))),
    table('Vaste inkomsten', income, 'income'),
    table('Vaste lasten', fixed, 'fixed'),
    table('Abonnementen', subs, 'sub'),
    stopped.length ? h('details', { class: 'fx-stopped' },
      h('summary', null, `Gestopt of al een tijd niet gezien (${stopped.length})`),
      h('div', { class: 'fx-rows' }, stopped.map(r => renderFixedRow(r, 'stopped')))) : null,
    Object.keys(d.recurringIgnore).length ? h('button', { class: 'link-btn fine', onclick: () => change(() => { d.recurringIgnore = {}; }) }, `${Object.keys(d.recurringIgnore).length} genegeerde tegenpartij(en) weer meenemen`) : null);
}

function renderFixedRow(r, kind) {
  const d = state.data;
  const acc = d.accounts.find(x => x.id === r.accountId);
  const chips = [];
  if (r.priceChange) chips.push(h('span', { class: 'chip ' + ((r.priceChange.to > r.priceChange.from) === (r.kind === 'income') ? 'good' : 'warn') }, r.priceChange.to > r.priceChange.from ? `+${fmtMoney(r.priceChange.to - r.priceChange.from)}` : `−${fmtMoney(r.priceChange.from - r.priceChange.to)}`));
  if (r.isNew) chips.push(h('span', { class: 'chip' }, 'nieuw'));
  if (r.variable) chips.push(h('span', { class: 'chip' }, 'wisselend'));
  const days = daysBetween(analysis().asOf, r.nextDate);
  return h('div', { class: 'fx-row' },
    h('div', { class: 'fx-name' },
      h('span', { class: 'fx-title' }, acc ? ownerDot(acc.owner) : null, r.name, ...chips),
      h('span', { class: 'fx-meta' }, `${catName(r.categoryId)}, ${CADENCES[r.cadence].label}`)),
    h('span', { class: 'fx-amt num' }, fmtMoney(r.expected)),
    h('span', { class: 'fx-next' }, kind === 'stopped' ? `laatst ${fmtDateShort(r.lastDate)}` : days < 0 ? `verwacht ${fmtDateShort(r.nextDate)}` : `volgende ${fmtDateShort(r.nextDate)}`),
    h('button', {
      class: 'icon-btn', title: 'Geen vaste post', 'aria-label': `${r.name} is geen vaste post`,
      onclick: () => change(() => { d.recurringIgnore[r.key] = true; }),
    }, '×'));
}
