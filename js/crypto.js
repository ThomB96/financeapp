// Versleuteling met de ingebouwde WebCrypto API van de browser (geen externe library).
// - Sleutel: PBKDF2-SHA256 met veel iteraties, zodat raden van het wachtwoord traag is.
// - Versleuteling: AES-256-GCM (versleutelt én detecteert manipulatie).
// - Bij elke opslag een nieuwe willekeurige IV.

export const FORMAT = 'huishoudboekje';
export const DEFAULT_ITERATIONS = 600000; // OWASP-advies 2023+ voor PBKDF2-SHA256
const enc = new TextEncoder();
const dec = new TextDecoder();

function toB64(buf) {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

function fromB64(b64) {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export function newSalt() {
  return crypto.getRandomValues(new Uint8Array(16));
}

export async function deriveKey(password, salt, iterations = DEFAULT_ITERATIONS) {
  const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    base,
    { name: 'AES-GCM', length: 256 },
    false, // niet exporteerbaar
    ['encrypt', 'decrypt']
  );
}

/** session = { key, salt, iterations } */
export async function encryptData(data, session) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = enc.encode(JSON.stringify(data));
  const header = { format: FORMAT, v: 1, kdf: 'PBKDF2-SHA256', iter: session.iterations, salt: toB64(session.salt) };
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: enc.encode(JSON.stringify(header)) },
    session.key,
    plaintext
  );
  return JSON.stringify({ ...header, iv: toB64(iv), ct: toB64(ct) });
}

export function readHeader(fileText) {
  let obj;
  try { obj = JSON.parse(fileText); } catch { throw new Error('Dit is geen huishoudboekje-bestand.'); }
  if (obj.format !== FORMAT || obj.v !== 1 || !obj.salt || !obj.iv || !obj.ct) {
    throw new Error('Dit is geen huishoudboekje-bestand.');
  }
  if (!Number.isInteger(obj.iter) || obj.iter < 100000 || obj.iter > 10000000) {
    throw new Error('Onverwachte versleutelingsinstellingen in bestand.');
  }
  return obj;
}

export async function decryptFile(fileText, password) {
  const obj = readHeader(fileText);
  const salt = fromB64(obj.salt);
  const iterations = obj.iter;
  const key = await deriveKey(password, salt, iterations);
  const header = { format: obj.format, v: obj.v, kdf: obj.kdf, iter: obj.iter, salt: obj.salt };
  let pt;
  try {
    pt = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromB64(obj.iv), additionalData: enc.encode(JSON.stringify(header)) },
      key,
      fromB64(obj.ct)
    );
  } catch {
    throw new Error('Wachtwoord onjuist of bestand beschadigd.');
  }
  return { data: JSON.parse(dec.decode(pt)), session: { key, salt, iterations } };
}
