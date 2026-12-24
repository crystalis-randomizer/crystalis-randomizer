/**
 * Browser IndexedDB store for large user-uploaded assets (custom music
 * libraries and custom .nss player sprites), content-addressed by SHA-256.
 *
 * Keeps multi-MB music packs (such as StandardLibrary.json5) and custom
 * spritesheets out of localStorage's ~5 MB quota.
 */

import { parseFtLibrary, wrapBinAsLibraryJson } from '../music/library';
import { VALID_USES } from '../music/crystalis_music';

export type AssetKind = 'music' | 'sprite';

export interface StoredAsset {
  readonly id: string; // SHA-256 hex digest of `text`
  readonly kind: AssetKind;
  readonly name: string;
  readonly size: number; // UTF-8 byte length
  readonly text: string; // JSON5 for music libraries, .nss text for sprites
  readonly addedAt: number;
  readonly trackCount?: number;
  readonly sourceUrl?: string;
}

export interface CustomMusicPrefs {
  enabled: boolean;
  enabledPackIds: string[];
  includeBuiltin: boolean;
  includeDiverse: boolean;
  includeUnsafe: boolean;
  randomizeShyron: boolean;
  musicSeed: string; // empty string = derive from main seed
}

const DB_NAME = 'crystalis-rando-assets';
const DB_VERSION = 1;
const STORE_NAME = 'assets';
const MUSIC_PREFS_KEY = 'crystalis-v2-music-prefs';
const LEGACY_CUSTOM_SPRITES_KEY = 'crystalis-v2-custom-sprites';

export const DEFAULT_MUSIC_PREFS: CustomMusicPrefs = {
  enabled: false,
  enabledPackIds: [],
  includeBuiltin: true,
  includeDiverse: false,
  includeUnsafe: false,
  randomizeShyron: true,
  musicSeed: '',
};

export function loadMusicPrefs(): CustomMusicPrefs {
  try {
    const raw = window.localStorage.getItem(MUSIC_PREFS_KEY);
    if (!raw) return {...DEFAULT_MUSIC_PREFS};
    const parsed = JSON.parse(raw);
    return {
      enabled: Boolean(parsed.enabled),
      enabledPackIds: Array.isArray(parsed.enabledPackIds) ? parsed.enabledPackIds.map(String) : [],
      includeBuiltin: parsed.includeBuiltin ?? true,
      includeDiverse: Boolean(parsed.includeDiverse),
      includeUnsafe: Boolean(parsed.includeUnsafe),
      randomizeShyron: parsed.randomizeShyron ?? true,
      musicSeed: typeof parsed.musicSeed === 'string' ? parsed.musicSeed : '',
    };
  } catch {
    return {...DEFAULT_MUSIC_PREFS};
  }
}

export function saveMusicPrefs(prefs: CustomMusicPrefs): void {
  try {
    window.localStorage.setItem(MUSIC_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage errors
  }
}

export async function sha256Hex(data: Uint8Array | string): Promise<string> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

function openAssetsDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not available in this environment'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, {keyPath: 'id'});
        store.createIndex('kind', 'kind', {unique: false});
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
  });
}

export async function putAsset(asset: StoredAsset): Promise<StoredAsset> {
  const db = await openAssetsDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(asset);
    tx.oncomplete = () => { db.close(); resolve(asset); };
    tx.onerror = () => { db.close(); reject(tx.error ?? new Error('Failed to save asset')); };
  });
}

export async function listAssets(kind?: AssetKind): Promise<StoredAsset[]> {
  const db = await openAssetsDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = kind ? store.index('kind').getAll(kind) : store.getAll();
    req.onsuccess = () => {
      db.close();
      const rows = (req.result as StoredAsset[]) || [];
      rows.sort((a, b) => a.addedAt - b.addedAt);
      resolve(rows);
    };
    req.onerror = () => { db.close(); reject(req.error ?? new Error('Failed to list assets')); };
  });
}

export async function getAsset(id: string): Promise<StoredAsset | undefined> {
  const db = await openAssetsDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(id);
    req.onsuccess = () => { db.close(); resolve(req.result as StoredAsset | undefined); };
    req.onerror = () => { db.close(); reject(req.error ?? new Error('Failed to read asset')); };
  });
}

export async function deleteAsset(id: string): Promise<void> {
  const db = await openAssetsDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = () => { db.close(); reject(tx.error ?? new Error('Failed to delete asset')); };
  });
}

/** Validate and save a JSON5/JSON music library or raw Dn-FamiTracker .bin file into IndexedDB. */
export async function saveMusicLibraryAsset(
  name: string,
  textOrBin: string | Uint8Array,
  sourceUrl?: string,
): Promise<StoredAsset> {
  const text = typeof textOrBin === 'string'
    ? textOrBin
    : await wrapBinAsLibraryJson(name.replace(/\.bin$/i, ''), textOrBin);
  const songs = await parseFtLibrary(text, {
    enabledOnly: false,
    safeOnly: false,
    validUses: VALID_USES,
  });
  const id = await sha256Hex(text);
  const size = new TextEncoder().encode(text).length;
  const asset: StoredAsset = {
    id,
    kind: 'music',
    name,
    size,
    text,
    addedAt: Date.now(),
    trackCount: songs.length,
    sourceUrl,
  };
  return putAsset(asset);
}

/** Fetch, validate, and save a JSON5/JSON music library from a URL into IndexedDB. */
export async function importMusicLibraryFromUrl(url: string): Promise<StoredAsset> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
  const text = await res.text();
  const urlName = url.split('/').pop()?.split('?')[0] || 'Imported Library';
  return saveMusicLibraryAsset(urlName, text, url);
}

/** Save a custom .nss sprite text into IndexedDB. */
export async function saveSpriteAsset(name: string, nssText: string): Promise<StoredAsset> {
  const id = await sha256Hex(nssText);
  const size = new TextEncoder().encode(nssText).length;
  const asset: StoredAsset = {
    id,
    kind: 'sprite',
    name,
    size,
    text: nssText,
    addedAt: Date.now(),
  };
  return putAsset(asset);
}

/** One-time migration from legacy localStorage custom sprites into IndexedDB. */
export async function migrateLegacyLocalStorageSprites(): Promise<void> {
  try {
    const raw = window.localStorage.getItem(LEGACY_CUSTOM_SPRITES_KEY);
    if (!raw) return;
    const entries = JSON.parse(raw) as Record<string, string>;
    for (const [name, text] of Object.entries(entries)) {
      if (typeof text === 'string' && text.length > 0) {
        await saveSpriteAsset(name, text);
      }
    }
    window.localStorage.removeItem(LEGACY_CUSTOM_SPRITES_KEY);
  } catch {
    // Keep legacy key untouched if IndexedDB is unavailable
  }
}
