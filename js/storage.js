// Bestand openen/opslaan.
// Chrome/Edge op desktop: File System Access API -> direct terugschrijven naar hetzelfde
// bestand (bijv. in je OneDrive-map). Andere browsers (Safari, iPhone): kiezen + downloaden.

export const EXT = '.hhb';
const PICKER_TYPES = [{ description: 'Huishoudboekje', accept: { 'application/json': [EXT] } }];

export const canWriteDirect = typeof window !== 'undefined' && 'showOpenFilePicker' in window;

export async function openDataFile() {
  if (canWriteDirect) {
    const [handle] = await window.showOpenFilePicker({ types: PICKER_TYPES, multiple: false });
    const file = await handle.getFile();
    await rememberHandle(handle);
    return { text: await file.text(), handle, name: file.name };
  }
  // Geen accept-filter: iOS grijst onbekende extensies anders uit.
  const file = await pickFile('');
  return { text: await file.text(), handle: null, name: file.name };
}

/** Geeft { handle, name } terug van waar is opgeslagen. */
export async function saveDataFile(text, handle, suggestedName) {
  if (handle) {
    const ok = await ensurePermission(handle, 'readwrite');
    if (ok) {
      const w = await handle.createWritable();
      await w.write(text);
      await w.close();
      return { handle, name: handle.name };
    }
  }
  if (canWriteDirect) {
    const newHandle = await window.showSaveFilePicker({ suggestedName, types: PICKER_TYPES });
    const w = await newHandle.createWritable();
    await w.write(text);
    await w.close();
    await rememberHandle(newHandle);
    return { handle: newHandle, name: newHandle.name };
  }
  downloadText(text, suggestedName);
  return { handle: null, name: suggestedName };
}

export function downloadText(text, name) {
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function pickFile(accept, multiple = false) {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = multiple;
    input.addEventListener('change', () => {
      if (!input.files || input.files.length === 0) reject(new DOMException('Geen bestand', 'AbortError'));
      else resolve(multiple ? Array.from(input.files) : input.files[0]);
    });
    input.click();
  });
}

async function ensurePermission(handle, mode) {
  if (!handle.queryPermission) return true;
  if ((await handle.queryPermission({ mode })) === 'granted') return true;
  return (await handle.requestPermission({ mode })) === 'granted';
}

// ---- Laatst gebruikte bestand onthouden (alleen de verwijzing, niet de inhoud) ----

function idb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('huishoudboekje', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function rememberHandle(handle) {
  try {
    const db = await idb();
    await new Promise((res, rej) => {
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(handle, 'lastHandle');
      tx.oncomplete = res;
      tx.onerror = () => rej(tx.error);
    });
  } catch { /* niet kritiek */ }
}

export async function getLastHandle() {
  if (!canWriteDirect) return null;
  try {
    const db = await idb();
    return await new Promise((res) => {
      const req = db.transaction('kv').objectStore('kv').get('lastHandle');
      req.onsuccess = () => res(req.result || null);
      req.onerror = () => res(null);
    });
  } catch { return null; }
}

export async function openFromHandle(handle) {
  const ok = await ensurePermission(handle, 'readwrite');
  if (!ok) throw new Error('Geen toestemming om het bestand te openen.');
  const file = await handle.getFile();
  return { text: await file.text(), handle, name: file.name };
}
