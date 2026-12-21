// Optionele AI-hulp via de Claude-API, rechtstreeks vanuit de browser.
// Privacy: alleen wat strikt nodig is gaat de deur uit. Voor categoriseren: naam van de
// tegenpartij en omschrijving, zonder IBAN's en lange nummers. Voor vragen: alleen
// totalen per maand en categorie, met "Partner A/B" in plaats van jullie namen.
import { categoryById } from './model.js';

const API = 'https://api.anthropic.com/v1/messages';

export const AI_MODELS = [
  ['claude-opus-5-5', 'Claude Opus 5.5 (beste kwaliteit)'],
  ['claude-sonnet-5-5', 'Claude Sonnet 5.5 (sneller, goedkoper)'],
  ['claude-haiku-5-5', 'Claude Haiku 5.5 (goedkoopst)'],
];

export function aiReady(data) {
  const ai = data.settings.ai;
  return !!(ai && ai.enabled && ai.key);
}

/** Haalt IBAN's, kaart- en referentienummers weg uit vrije tekst. */
export function maskText(s) {
  return String(s || '')
    .replace(/\b[A-Z]{2}\d{2}[A-Z0-9]{10,30}\b/gi, '[rekening]')
    .replace(/\d[\d\s-]{6,}\d/g, '#')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

async function callClaude(ai, body) {
  const headers = {
    'content-type': 'application/json',
    'x-api-key': ai.key,
    'anthropic-version': '2026-10-21',
    'anthropic-dangerous-direct-browser-access': 'true',
  };
  const payload = { model: ai.model, ...body };
  // Bij een weigering door de veiligheidsfilters valt de API zelf terug op een ander model.
  // Haiku heeft die terugval niet.
  if (!ai.model.startsWith('claude-haiku')) {
    headers['anthropic-beta'] = 'server-side-fallback-2026-07-01';
    payload.fallbacks = 'default';
  }
  let res;
  try {
    res = await fetch(API, { method: 'POST', headers, body: JSON.stringify(payload), credentials: 'omit', referrerPolicy: 'no-referrer' });
  } catch {
    throw new Error('Geen verbinding met de Claude-API. Controleer je internetverbinding.');
  }
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    const msg = json?.error?.message || res.statusText;
    if (res.status === 401) throw new Error('De API-sleutel wordt niet geaccepteerd. Controleer hem bij Instellingen.');
    if (res.status === 403) throw new Error('Deze API-sleutel heeft geen toegang tot dit model.');
    if (res.status === 429) throw new Error('Even te veel verzoeken of het tegoed is op. Probeer het zo opnieuw.');
    if (res.status >= 500) throw new Error('De Claude-API is tijdelijk niet beschikbaar. Probeer het later opnieuw.');
    throw new Error(`Claude-API: ${msg}`);
  }
  if (json.stop_reason === 'refusal') throw new Error('Claude heeft dit verzoek niet uitgevoerd.');
  if (json.stop_reason === 'max_tokens') throw new Error('Het antwoord werd te lang. Probeer een kleinere selectie.');
  return json;
}

function textOf(json) {
  return (json.content || []).filter(b => b.type === 'text').map(b => b.text).join('').trim();
}

/**
 * Categorie-voorstellen. `items`: [{ i, counterparty, description, direction }].
 * Geeft [{ i, categoryId, confidence }] terug; 'onbekend' als Claude het niet weet.
 */
export async function suggestCategories(data, items) {
  const ai = data.settings.ai;
  const cats = data.categories.map(c => ({ id: c.id, naam: c.name, soort: c.kind }));
  const schema = {
    type: 'object',
    properties: {
      suggestions: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            i: { type: 'integer' },
            categoryId: { type: 'string', enum: [...cats.map(c => c.id), 'onbekend'] },
            confidence: { type: 'string', enum: ['hoog', 'middel', 'laag'] },
          },
          required: ['i', 'categoryId', 'confidence'],
          additionalProperties: false,
        },
      },
    },
    required: ['suggestions'],
    additionalProperties: false,
  };
  const json = await callClaude(ai, {
    max_tokens: 16000,
    output_config: { effort: 'low', format: { type: 'json_schema', schema } },
    system: 'Je categoriseert banktransacties van een Nederlands huishouden. Kies per transactie de best passende categorie-id uit de lijst. ' +
      'Let op de richting: "af" is geld dat de rekening verlaat, "bij" is geld dat binnenkomt; kies een inkomenscategorie alleen bij "bij". ' +
      'Gebruik "onbekend" als je het echt niet kunt afleiden, en "laag" als je twijfelt. Geef voor elke transactie precies één voorstel.',
    messages: [{
      role: 'user',
      content: JSON.stringify({
        categorieen: cats,
        transacties: items.map(x => ({ i: x.i, tegenpartij: maskText(x.counterparty), omschrijving: maskText(x.description), richting: x.direction })),
      }),
    }],
  });
  const parsed = JSON.parse(textOf(json));
  return (parsed.suggestions || []).filter(s => s.categoryId !== 'onbekend' && categoryById(data, s.categoryId));
}

/** Vraag over jullie geldzaken, beantwoord op basis van geaggregeerde cijfers. */
export async function askQuestion(data, context, question) {
  const json = await callClaude(data.settings.ai, {
    max_tokens: 16000,
    output_config: { effort: 'medium' },
    system: 'Je bent een nuchtere huishoudcoach voor een stel in Nederland. Je krijgt hun cijfers als JSON (bedragen in euro). ' +
      'Antwoord in het Nederlands, met je/jij, kort en concreet: maximaal vijf korte alinea\'s of een korte opsomming, zonder kopjes. ' +
      'Baseer je alleen op de gegeven cijfers en zeg het als iets daar niet uit blijkt. Reken voor wat je stelt. ' +
      'Geef geen beleggingsadvies en noem geen specifieke financiële producten; budget- en spaartips mogen wel.',
    messages: [{ role: 'user', content: `Cijfers:\n${JSON.stringify(context)}\n\nVraag: ${question}` }],
  });
  return textOf(json);
}
