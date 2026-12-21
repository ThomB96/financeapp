// Datamodel, standaardcategorieën en categorisatieregels.
import { uid, normIban } from './util.js';

export const KIND_LABELS = { expense: 'Uitgave', income: 'Inkomen', transfer: 'Overboeking eigen rekening' };
export const TRANSFER_ID = 'cat_transfer';

const DEFAULT_CATEGORIES = [
  ['cat_wonen', 'Wonen (huur/hypotheek)', 'expense'],
  ['cat_energie', 'Energie & water', 'expense'],
  ['cat_verzekering', 'Verzekeringen', 'expense'],
  ['cat_zorg', 'Zorg', 'expense'],
  ['cat_boodschappen', 'Boodschappen', 'expense'],
  ['cat_horeca', 'Uit eten & bezorging', 'expense'],
  ['cat_vervoer', 'Vervoer', 'expense'],
  ['cat_abonnementen', 'Abonnementen & telecom', 'expense'],
  ['cat_huishouden', 'Huishouden & inrichting', 'expense'],
  ['cat_kleding', 'Kleding & verzorging', 'expense'],
  ['cat_vrijetijd', 'Vrije tijd & sport', 'expense'],
  ['cat_vakantie', 'Vakantie', 'expense'],
  ['cat_cadeaus', 'Cadeaus & goede doelen', 'expense'],
  ['cat_belasting', 'Belastingen & gemeente', 'expense'],
  ['cat_contant', 'Contant opgenomen', 'expense'],
  ['cat_overig', 'Overige uitgaven', 'expense'],
  ['cat_salaris', 'Salaris', 'income'],
  ['cat_toeslagen', 'Toeslagen & teruggave', 'income'],
  ['cat_overig_in', 'Overige inkomsten', 'income'],
  [TRANSFER_ID, 'Overboeking eigen rekening / sparen', 'transfer'],
];

// Patronen matchen op het begin van een woord, hoofdletterongevoelig.
const DEFAULT_RULES = [
  ['albert heijn', 'cat_boodschappen'], ['ah to go', 'cat_boodschappen'], ['jumbo', 'cat_boodschappen'],
  ['lidl', 'cat_boodschappen'], ['aldi', 'cat_boodschappen'], ['plus ', 'cat_boodschappen'],
  ['dirk', 'cat_boodschappen'], ['picnic', 'cat_boodschappen'], ['ekoplaza', 'cat_boodschappen'],
  ['thuisbezorgd', 'cat_horeca'], ['uber eats', 'cat_horeca'], ['deliveroo', 'cat_horeca'],
  ['ns groep', 'cat_vervoer'], ['ns reizigers', 'cat_vervoer'], ['shell', 'cat_vervoer'], ['esso', 'cat_vervoer'],
  ['tinq', 'cat_vervoer'], ['tango', 'cat_vervoer'], ['bp ', 'cat_vervoer'], ['q-park', 'cat_vervoer'],
  ['netflix', 'cat_abonnementen'], ['spotify', 'cat_abonnementen'], ['ziggo', 'cat_abonnementen'],
  ['kpn', 'cat_abonnementen'], ['odido', 'cat_abonnementen'], ['vodafone', 'cat_abonnementen'],
  ['disney', 'cat_abonnementen'], ['videoland', 'cat_abonnementen'],
  ['vattenfall', 'cat_energie'], ['eneco', 'cat_energie'], ['essent', 'cat_energie'], ['vitens', 'cat_energie'],
  ['waternet', 'cat_energie'], ['budget energie', 'cat_energie'], ['greenchoice', 'cat_energie'],
  ['zilveren kruis', 'cat_zorg'], ['menzis', 'cat_zorg'], ['vgz', 'cat_zorg'], ['ditzo', 'cat_zorg'],
  ['centraal beheer', 'cat_verzekering'], ['interpolis', 'cat_verzekering'], ['nationale-nederlanden', 'cat_verzekering'],
  ['belastingdienst', 'cat_belasting'], ['gemeente', 'cat_belasting'], ['waterschap', 'cat_belasting'],
  ['ikea', 'cat_huishouden'], ['action', 'cat_huishouden'], ['hema', 'cat_huishouden'], ['blokker', 'cat_huishouden'],
  ['kruidvat', 'cat_kleding'], ['etos', 'cat_kleding'], ['zara', 'cat_kleding'], ['h&m', 'cat_kleding'],
  ['salaris', 'cat_salaris'], ['booking.com', 'cat_vakantie'], ['transavia', 'cat_vakantie'], ['klm', 'cat_vakantie'],
];

export function newData(names) {
  const d = {
    version: 1,
    persons: [
      { id: 'p1', name: names[0] || 'Persoon 1', netIncome: 0 },
      { id: 'p2', name: names[1] || 'Persoon 2', netIncome: 0 },
    ],
    accounts: [],
    categories: DEFAULT_CATEGORIES.map(([id, name, kind]) => ({ id, name, kind })),
    rules: DEFAULT_RULES.map(([pattern, categoryId]) => ({ id: uid('r'), pattern, field: 'any', categoryId })),
    transactions: [],
    settings: { autoLockMinutes: 15 },
  };
  return migrateData(d);
}

export const DATA_VERSION = 2;
export const AI_DEFAULT_MODEL = 'claude-opus-5-5';

/**
 * Brengt een (ouder) bestand op het huidige model. Alleen toevoegen, nooit weggooien,
 * zodat een bestand dat je partner met een oudere versie opende niets verliest.
 */
export function migrateData(d) {
  d.budgets ??= {};            // { categoryId: centen per maand }
  d.goals ??= [];              // spaardoelen
  d.assets ??= [];             // bezittingen en schulden buiten de betaalrekeningen
  d.settlements ??= [];        // vastgelegde verrekeningen tussen partners
  d.closes ??= {};             // { 'YYYY-MM': { closedAt, note } }
  d.dismissed ??= {};          // weggeklikte inzichten
  d.recurringIgnore ??= {};    // tegenpartijen die geen vaste last zijn
  d.settings ??= {};
  d.settings.autoLockMinutes ??= 15;
  d.settings.forecastDays ??= 60;
  d.settings.lowBalance ??= 10000;
  d.settings.ai ??= { enabled: false, key: '', model: AI_DEFAULT_MODEL };
  for (const a of d.accounts) {
    a.kind ??= /spaar|saving|deposito/i.test(a.name) ? 'savings' : 'checking';
  }
  d.version = DATA_VERSION;
  return d;
}

/**
 * Delen van een transactie. Een gesplitste transactie (bijv. een webshopbestelling die
 * deels huishouden en deels cadeau is) heeft meerdere delen; anders is er één deel.
 */
export function txParts(tx) {
  if (Array.isArray(tx.splits) && tx.splits.length) return tx.splits;
  return [{ categoryId: tx.categoryId || null, amount: tx.amount }];
}

/** Soort van één deel: de categorie bepaalt, zonder categorie het teken. */
export function partKind(data, part) {
  const cat = part.categoryId ? categoryById(data, part.categoryId) : null;
  if (cat) return cat.kind;
  return part.amount < 0 ? 'expense' : 'income';
}

export function categoryById(data, id) {
  return data.categories.find(c => c.id === id) || null;
}

export function accountById(data, id) {
  return data.accounts.find(a => a.id === id) || null;
}

/** Zoekt een rekening op IBAN; ABN-TAB levert soms alleen het rekeningnummer. */
export function findAccountByIban(data, ibanOrNumber) {
  const n = normIban(ibanOrNumber);
  if (!n) return null;
  return data.accounts.find(a => {
    const iban = normIban(a.iban);
    if (!iban) return false;
    if (iban === n) return true;
    if (/^\d+$/.test(n)) return iban.endsWith(n.padStart(10, '0'));
    return false;
  }) || null;
}

/** Soort van een transactie: categorie bepaalt; zonder categorie bepaalt het teken. */
export function txKind(data, tx) {
  const cat = tx.categoryId ? categoryById(data, tx.categoryId) : null;
  if (cat) return cat.kind;
  return tx.amount < 0 ? 'expense' : 'income';
}

/** Gedeelde uitgave? Standaard: ja als het via de gezamenlijke rekening ging. */
export function isShared(data, tx) {
  if (typeof tx.shared === 'boolean') return tx.shared;
  const acc = accountById(data, tx.accountId);
  return !!acc && acc.owner === 'joint';
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function ruleMatches(rule, tx) {
  // Alleen voorloopspaties weg: een spatie aan het eind ("plus ") is betekenisvol.
  const p = rule.pattern.replace(/^\s+/, '');
  if (!p.trim()) return false;
  const re = new RegExp('(^|[^a-z0-9])' + escapeRe(p.toLowerCase()), 'i');
  const fields = rule.field === 'counterparty' ? [tx.counterparty]
    : rule.field === 'description' ? [tx.description]
    : [tx.counterparty, tx.description];
  // Spatie aan het eind van een patroon ("plus ") mag ook het einde van de tekst zijn.
  return fields.some(f => {
    const text = String(f || '').toLowerCase() + ' ';
    return re.test(text);
  });
}

/**
 * Bepaalt de categorie: overboeking naar eigen rekening gaat voor, daarna de regels
 * (latere/eigen regels winnen van standaardregels: we lopen van achter naar voren).
 */
export function categorize(data, tx) {
  if (tx.counterIban && findAccountByIban(data, tx.counterIban)) return TRANSFER_ID;
  for (let i = data.rules.length - 1; i >= 0; i--) {
    const r = data.rules[i];
    if (categoryById(data, r.categoryId) && ruleMatches(r, tx)) return r.categoryId;
  }
  return null;
}

/** Past regels toe op alle transacties zonder (handmatige) categorie. Geeft aantal terug. */
export function applyRules(data) {
  let n = 0;
  for (const tx of data.transactions) {
    if (tx.categoryId && tx.categorySource === 'manual') continue;
    const c = categorize(data, tx);
    if (c && c !== tx.categoryId) { tx.categoryId = c; tx.categorySource = 'rule'; n++; }
  }
  return n;
}
