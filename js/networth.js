// Vermogen: rekeningen plus handmatig bijgehouden bezittingen en schulden.
import { shiftMonth, monthEnd } from './util.js';
import { balanceOn } from './forecast.js';

export const ASSET_KINDS = {
  invest: { label: 'Beleggingen', liability: false },
  pension: { label: 'Pensioen', liability: false },
  property: { label: 'Woning', liability: false },
  crypto: { label: 'Crypto', liability: false },
  other: { label: 'Overig bezit', liability: false },
  mortgage: { label: 'Hypotheek', liability: true },
  loan: { label: 'Lening of studieschuld', liability: true },
};

export function isLiability(asset) {
  return !!ASSET_KINDS[asset.kind]?.liability;
}

/** Laatst bekende waarde op of vóór `iso`. */
export function assetValueOn(asset, iso) {
  let best = null;
  for (const v of asset.values || []) if (v.date <= iso && (!best || v.date >= best.date)) best = v;
  return best ? best.value : null;
}

export function latestValue(asset) {
  const vals = [...(asset.values || [])].sort((a, b) => a.date.localeCompare(b.date));
  return vals.length ? vals[vals.length - 1] : null;
}

/** Vermogen op een datum. Posten zonder bekende waarde op die datum tellen niet mee. */
export function netWorthOn(data, iso) {
  const accounts = [];
  for (const a of data.accounts) {
    const v = balanceOn(data, a, iso);
    if (v !== null) accounts.push({ account: a, value: v });
  }
  const assets = [];
  for (const a of data.assets || []) {
    const v = assetValueOn(a, iso);
    if (v !== null) assets.push({ asset: a, value: v, liability: isLiability(a) });
  }
  const sumAcc = accounts.reduce((s, x) => s + x.value, 0);
  const sumAssets = assets.filter(x => !x.liability).reduce((s, x) => s + x.value, 0);
  const sumDebt = assets.filter(x => x.liability).reduce((s, x) => s + x.value, 0);
  const byOwner = {};
  const addOwner = (owner, v) => { byOwner[owner] = (byOwner[owner] || 0) + v; };
  accounts.forEach(x => addOwner(x.account.owner, x.value));
  assets.forEach(x => addOwner(x.asset.owner || 'joint', x.liability ? -x.value : x.value));
  return {
    accounts, assets, byOwner,
    accountsTotal: sumAcc,
    assetsTotal: sumAcc + sumAssets,
    liabilitiesTotal: sumDebt,
    total: sumAcc + sumAssets - sumDebt,
  };
}

/** Vermogen aan het eind van elke maand (de lopende maand: vandaag). */
export function netWorthSeries(data, asOf, n = 12) {
  const end = asOf.slice(0, 7);
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const p = shiftMonth(end, -i);
    const iso = i === 0 ? asOf : monthEnd(p);
    const nw = netWorthOn(data, iso);
    out.push({ period: p, date: iso, total: nw.total, assets: nw.assetsTotal, liabilities: nw.liabilitiesTotal, items: nw.accounts.length + nw.assets.length });
  }
  return out;
}
