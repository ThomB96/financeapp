// Vermogen: wat jullie samen bezitten minus schulden, en hoe dat zich ontwikkelt.
import { h, svg, fmtMoney, fmtMoneyRound, fmtDateShort, monthShort, parseAmount, uid, todayIso } from '../util.js';
import { parseDegiroPortfolio } from '../csv.js';
import { pickFile } from '../storage.js';
import { netWorthOn, netWorthSeries, ASSET_KINDS, isLiability, latestValue } from '../networth.js';
import { state, add, change, panel, analysis, ownerDot, ownerLabel, ownerSelect, rerender, toast } from '../ui.js';

function areaChart(series) {
  const W = 720, H = 180, P = 10;
  const pts = series.filter(s => s.items > 0);
  if (pts.length < 2) return null;
  const vals = pts.map(p => p.total);
  let min = Math.min(...vals), max = Math.max(...vals);
  const span = max - min || Math.abs(max) || 1;
  min -= span * 0.15; max += span * 0.1;
  const x = i => P + (i / (pts.length - 1)) * (W - 2 * P);
  const y = v => P + (1 - (v - min) / (max - min)) * (H - 2 * P - 18);
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.total).toFixed(1)}`).join('');
  const base = H - 18 - P;
  return svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'nw-chart', role: 'img', 'aria-label': 'Vermogen per maand' },
    svg('path', { d: `${line}L${x(pts.length - 1)},${base}L${x(0)},${base}Z`, class: 'nw-area' }),
    svg('path', { d: line, class: 'nw-line' }),
    ...pts.map((p, i) => svg('circle', { cx: x(i), cy: y(p.total), r: 3.5, class: 'nw-dot' }, svg('title', null, `${monthShort(p.period)}: ${fmtMoney(p.total)}`))),
    ...pts.map((p, i) => (i % 2 === (pts.length - 1) % 2 ? svg('text', { x: x(i), y: H - 4, 'text-anchor': 'middle', class: 'fc-axis' }, monthShort(p.period)) : null)).filter(Boolean));
}

async function importDegiro() {
  const d = state.data;
  let file;
  try { file = await pickFile('.csv,text/csv', false); } catch { return; }
  try {
    const text = await file.text();
    const pf = parseDegiroPortfolio(text);
    let asset = d.assets.find(x => x.source === 'degiro');
    change(() => {
      if (!asset) { asset = { id: uid('as'), name: 'DeGiro-portefeuille', kind: 'invest', owner: 'p1', source: 'degiro', values: [] }; d.assets.push(asset); }
      const today = todayIso();
      asset.values = asset.values.filter(v => v.date !== today);
      asset.values.push({ date: today, value: pf.total });
      asset.holdings = pf.positions;
    });
    toast(`DeGiro: ${pf.positions.length} posities, samen ${fmtMoney(pf.total)}. Controleer het totaal met de app van DeGiro.`);
  } catch (e) {
    toast(e.message);
  }
}

function valueEditor(onSave, label) {
  const inp = h('input', { inputmode: 'decimal', placeholder: 'Nieuwe waarde', 'aria-label': label });
  return h('div', { class: 'nw-edit' }, inp, h('button', {
    class: 'btn sm', onclick: () => {
      const c = parseAmount(inp.value);
      if (Number.isNaN(c)) return toast('Vul een geldig bedrag in.');
      onSave(c);
    },
  }, 'Bijwerken'));
}

function renderAssetForm() {
  const d = state.data;
  const f = state.assetForm;
  const name = h('input', { placeholder: 'Bijv. Pensioen ABP, Hypotheek, Studieschuld' });
  const kind = h('select', null, Object.entries(ASSET_KINDS).map(([k, v]) => h('option', { value: k, selected: k === f.kind }, v.label)));
  const val = h('input', { inputmode: 'decimal', placeholder: '0' });
  let owner = 'joint';
  return h('section', { class: 'card' },
    h('h3', null, 'Bezitting of schuld toevoegen'),
    h('div', { class: 'form-grid' },
      h('label', null, 'Naam', name), h('label', null, 'Soort', kind),
      h('label', null, 'Huidige waarde (€)', val), h('label', null, 'Van', ownerSelect(owner, v => { owner = v; }))),
    h('p', { class: 'fine' }, 'Een schuld vul je in als positief bedrag (de restschuld); de app trekt hem af. Werk waarden bij wanneer je een nieuw overzicht hebt, bijvoorbeeld van je pensioenfonds of hypotheekverstrekker.'),
    h('div', { class: 'row' },
      h('button', {
        class: 'btn primary', onclick: () => {
          const c = parseAmount(val.value);
          if (!name.value.trim() || Number.isNaN(c)) return toast('Vul een naam en een waarde in.');
          change(() => { d.assets.push({ id: uid('as'), name: name.value.trim(), kind: kind.value, owner, values: [{ date: todayIso(), value: Math.abs(c) }] }); state.assetForm = null; });
        },
      }, 'Toevoegen'),
      h('button', { class: 'btn ghost', onclick: () => { state.assetForm = null; rerender(); } }, 'Annuleren')));
}

export function renderNetWorth() {
  const d = state.data;
  const a = analysis();
  const nw = netWorthOn(d, a.asOf);
  const series = netWorthSeries(d, a.asOf, 12);
  const withData = series.filter(s => s.items > 0);
  const first = withData[0];
  const delta = first && withData.length > 1 ? nw.total - first.total : null;

  const owners = ['p1', 'p2', 'joint'].filter(o => nw.byOwner[o]);
  const ownerMax = Math.max(1, ...owners.map(o => Math.abs(nw.byOwner[o])));

  const head = h('section', { class: 'panel nw-head' },
    h('p', { class: 'panel-sub' }, 'Jullie vermogen vandaag'),
    h('h1', { class: 'big-line' }, fmtMoneyRound(nw.total)),
    delta !== null ? h('p', { class: 'nw-delta ' + (delta >= 0 ? 'up' : 'down') }, `${delta >= 0 ? '+' : '−'}${fmtMoney(Math.abs(delta))} sinds ${monthShort(first.period)}`) : null,
    areaChart(series),
    h('dl', { class: 'facts light' },
      h('div', null, h('dt', null, 'Op rekeningen'), h('dd', { class: 'num' }, fmtMoney(nw.accountsTotal))),
      h('div', null, h('dt', null, 'Overige bezittingen'), h('dd', { class: 'num' }, fmtMoney(nw.assetsTotal - nw.accountsTotal))),
      h('div', null, h('dt', null, 'Schulden'), h('dd', { class: 'num' }, fmtMoney(-nw.liabilitiesTotal)))),
    owners.length > 1 ? h('div', { class: 'nw-owners' }, owners.map(o => h('div', { class: 'nw-owner' },
      h('span', null, ownerDot(o), ownerLabel(o)),
      h('span', { class: 'nw-owner-track' }, h('span', { style: { width: (Math.abs(nw.byOwner[o]) / ownerMax) * 100 + '%', background: `var(--${o === 'joint' ? 'joint' : o})` } })),
      h('span', { class: 'num' }, fmtMoney(nw.byOwner[o]))))) : null);

  const accRows = d.accounts.map(acc => {
    const v = nw.accounts.find(x => x.account.id === acc.id);
    return h('div', { class: 'nw-row' },
      h('div', { class: 'nw-name' }, h('span', null, ownerDot(acc.owner), acc.name), h('small', { class: 'muted' }, acc.kind === 'savings' ? 'spaarrekening' : 'betaalrekening', acc.balance ? `, saldo bekend per ${fmtDateShort(acc.balance.date)}` : '')),
      v ? h('span', { class: 'num nw-val' }, fmtMoney(v.value)) : h('span', { class: 'muted' }, 'saldo onbekend'),
      valueEditor(c => change(() => { acc.balance = { date: a.asOf, amount: c }; }), `Saldo ${acc.name}`));
  });

  const assetRow = asset => {
    const lv = latestValue(asset);
    const liab = isLiability(asset);
    return h('div', { class: 'nw-row' },
      h('div', { class: 'nw-name' },
        h('span', null, ownerDot(asset.owner || 'joint'), asset.name),
        h('small', { class: 'muted' }, ASSET_KINDS[asset.kind]?.label || '', lv ? `, bijgewerkt ${fmtDateShort(lv.date)}` : ''),
        asset.holdings ? h('details', { class: 'holdings' }, h('summary', null, `${asset.holdings.length} posities`),
          h('table', { class: 'simple' }, h('tbody', null, asset.holdings.map(p => h('tr', null, h('td', null, p.name), h('td', { class: 'num' }, p.qty || ''), h('td', { class: 'num' }, fmtMoney(p.value))))))) : null),
      h('span', { class: 'num nw-val' + (liab ? ' neg' : '') }, lv ? fmtMoney(liab ? -lv.value : lv.value) : '–'),
      h('div', { class: 'nw-actions' },
        valueEditor(c => change(() => { const t = todayIso(); asset.values = asset.values.filter(v => v.date !== t); asset.values.push({ date: t, value: Math.abs(c) }); }), `Waarde ${asset.name}`),
        h('button', { class: 'icon-btn', title: 'Verwijderen', 'aria-label': `${asset.name} verwijderen`, onclick: () => { if (confirm(`"${asset.name}" verwijderen?`)) change(() => { d.assets.splice(d.assets.indexOf(asset), 1); }); } }, '×')));
  };
  const owned = d.assets.filter(x => !isLiability(x));
  const debts = d.assets.filter(isLiability);

  return h('div', { class: 'stack' },
    head,
    panel('nw-list', 'Rekeningen', 'Saldi komen uit de bankexport of vul je zelf in', ...accRows),
    panel('nw-list', 'Bezittingen en schulden', null,
      owned.length || debts.length ? null : h('p', { class: 'muted' }, 'Voeg beleggingen, pensioen, de waarde van je huis of een hypotheek toe voor het complete plaatje.'),
      ...owned.map(assetRow), ...debts.map(assetRow),
      h('div', { class: 'row' },
        h('button', { class: 'btn', onclick: () => { state.assetForm = { kind: 'invest' }; rerender(); } }, '+ Bezitting of schuld'),
        h('button', { class: 'btn', onclick: importDegiro }, 'DeGiro-portefeuille importeren'))),
    state.assetForm ? renderAssetForm() : null,
    h('p', { class: 'fine' }, 'DeGiro: Portefeuille → Exporteren → CSV. Het bestand wordt alleen in deze browser gelezen.'));
}
