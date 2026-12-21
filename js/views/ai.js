// Claude stelt categorieën voor bij transacties die de regels niet herkennen.
import { h, fmtMoney, uid } from '../util.js';
import { aiReady, suggestCategories } from '../ai.js';
import { applyRules } from '../model.js';
import { merchantKey } from '../recurring.js';
import { state, add, change, panel, catName, categorySelect, rerender, toast, markDirty } from '../ui.js';

const MAX_GROUPS = 60;

/** Ongecategoriseerde transacties, gegroepeerd per tegenpartij en richting. */
function uncategorizedGroups() {
  const groups = new Map();
  for (const t of state.data.transactions) {
    if (t.categoryId) continue;
    const key = `${t.amount < 0 ? '-' : '+'}|${merchantKey(t.counterparty) || t.description.toLowerCase().slice(0, 30)}`;
    if (!groups.has(key)) groups.set(key, { key, txs: [], counterparty: t.counterparty, description: t.description, direction: t.amount < 0 ? 'af' : 'bij' });
    groups.get(key).txs.push(t);
  }
  return [...groups.values()].sort((a, b) => b.txs.length - a.txs.length);
}

export function aiCategorizeButton() {
  const d = state.data;
  if (!aiReady(d) || state.aiPending) return null;
  const n = d.transactions.filter(t => !t.categoryId).length;
  if (!n) return null;
  return h('button', {
    class: 'btn', onclick: async () => {
      const groups = uncategorizedGroups().slice(0, MAX_GROUPS);
      state.aiPending = { busy: true, groups, suggestions: new Map(), error: '' };
      rerender();
      try {
        const res = await suggestCategories(d, groups.map((g, i) => ({ i, counterparty: g.counterparty, description: g.description, direction: g.direction })));
        for (const s of res) {
          const g = groups[s.i];
          if (g) state.aiPending.suggestions.set(g.key, { categoryId: s.categoryId, confidence: s.confidence, accept: s.confidence !== 'laag' });
        }
        if (!res.length) state.aiPending.error = 'Claude kon geen van deze transacties met zekerheid plaatsen.';
      } catch (e) {
        state.aiPending.error = e.message;
      }
      state.aiPending.busy = false;
      rerender();
    },
  }, `Claude doet voorstellen (${n})`);
}

export function renderAiReview() {
  const p = state.aiPending;
  if (!p) return null;
  const d = state.data;
  if (p.busy) return panel('ai-review', 'Claude bekijkt de transacties…', `${p.groups.length} tegenpartijen. Alleen naam en omschrijving worden verstuurd, zonder rekeningnummers.`);
  const items = p.groups.filter(g => p.suggestions.has(g.key));
  const accepted = items.filter(g => p.suggestions.get(g.key).accept);
  const apply = () => {
    let n = 0;
    for (const g of accepted) {
      const s = p.suggestions.get(g.key);
      for (const t of g.txs) { t.categoryId = s.categoryId; t.categorySource = 'ai'; n++; }
      if (state.tx.remember && merchantKey(g.counterparty).length >= 3) {
        d.rules.push({ id: uid('r'), pattern: merchantKey(g.counterparty), field: 'counterparty', categoryId: s.categoryId });
      }
    }
    applyRules(d);
    state.aiPending = null;
    markDirty();
    toast(`${n} transacties gecategoriseerd${state.tx.remember ? ', en als regel onthouden' : ''}.`);
  };
  return panel('ai-review', 'Voorstellen van Claude', 'Controleer de voorstellen. Vink uit wat niet klopt of kies een andere categorie.',
    p.error ? h('div', { class: 'alert' }, p.error) : null,
    items.length ? h('div', { class: 'ai-list' }, items.map(g => {
      const s = p.suggestions.get(g.key);
      const total = g.txs.reduce((sum, t) => sum + t.amount, 0);
      return h('div', { class: 'ai-row' + (s.accept ? '' : ' off') },
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: s.accept, onchange: e => { s.accept = e.target.checked; rerender(); } })),
        h('div', { class: 'ai-name' }, h('strong', null, g.counterparty || '(geen naam)'), h('small', { class: 'muted' }, `${g.txs.length}× samen ${fmtMoney(total)}${g.description ? `, ${g.description.slice(0, 50)}` : ''}`)),
        h('span', { class: 'chip ' + (s.confidence === 'hoog' ? 'good' : s.confidence === 'laag' ? 'warn' : '') }, s.confidence),
        categorySelect(s.categoryId, v => { s.categoryId = v; s.accept = !!v; rerender(); }, { includeNone: false }));
    })) : null,
    h('div', { class: 'row' },
      items.length ? h('button', { class: 'btn primary', onclick: apply, disabled: !accepted.length }, `${accepted.length} toepassen`) : null,
      h('button', { class: 'btn ghost', onclick: () => { state.aiPending = null; rerender(); } }, 'Sluiten')));
}
