/**
 * Browser IndexedDB v2 asset store for:
 * - `modules`: deduplicated FTM binaries keyed by SHA-256 hash
 * - `tracks`: individual self-contained track records (editable enabled/tags/uses/safety + import source tracking)
 * - `sources`: import sources (file or URL) for one-click bulk deletion
 * - `pools`: named curated pools referencing tracks by compact hash (+ optional per-entry uses overrides)
 * - `sprites`: user-uploaded custom .nss player sprites (renameable, excluding built-ins Simea & Mesia)
 */

import { FtModule, MusicSong, parseFtLibrary, wrapBinAsLibraryJson } from '../music/library';
import { VALID_USES } from '../music/crystalis_music';
import { base64UrlToBytes, bytesToBase64Url } from './presets';

export interface StoredModule {
  readonly id: string; // SHA-256 hex of raw FTM binary
  readonly startAddr: number;
  readonly data: Uint8Array;
  readonly size: number;
}

export interface StoredTrack {
  readonly id: string; // 16-hex SHA-256 prefix of `${moduleId}:${songNumber}`
  readonly moduleId: string;
  readonly songNumber: number;
  title: string;
  game?: string;
  author?: string;
  uses: string[];
  tags: string[]; // lowercase tags (e.g. 'diverse')
  enabled: boolean;
  streamingSafe: boolean;
  primarySquareChan: number;
  sources: string[]; // import source IDs
  readonly addedAt: number;
}

export interface ImportSource {
  readonly id: string;
  readonly name: string;
  readonly sourceUrl?: string;
  readonly addedAt: number;
  trackCount: number;
}

export interface CuratedPoolEntry {
  trackId: string;
  usesOverride?: string[];
}

export interface CuratedPool {
  readonly id: string;
  name: string;
  description?: string;
  entries: CuratedPoolEntry[];
  readonly createdAt: number;
  updatedAt: number;
}

export interface StoredSprite {
  readonly id: string; // SHA-256 hex of .nss text
  name: string; // user-renameable
  readonly size: number;
  readonly text: string;
  readonly addedAt: number;
}

export interface CustomMusicPrefs {
  enabled: boolean;
  /** null = draw from all globally enabled tracks; otherwise CuratedPool.id */
  activePoolId: string | null;
  includeBuiltin: boolean;
  includeDiverse: boolean;
  includeUnsafe: boolean;
  randomizeShyron: boolean;
}

const DB_NAME = 'crystalis-rando-assets';
const DB_VERSION = 2; // v2 resets schema cleanly to track-level stores
const STORE_MODULES = 'modules';
const STORE_TRACKS = 'tracks';
const STORE_SOURCES = 'sources';
const STORE_POOLS = 'pools';
const STORE_SPRITES = 'sprites';

const MUSIC_PREFS_KEY = 'crystalis-v2-music-prefs';
const PINNED_SPRITES_KEY = 'crystalis-v2-pinned-sprites';
export const DEFAULT_PINNED_SPRITES = ['Simea', 'Mesia'];

export const DEFAULT_MUSIC_PREFS: CustomMusicPrefs = {
  enabled: false,
  activePoolId: null,
  includeBuiltin: true,
  includeDiverse: false,
  includeUnsafe: false,
  randomizeShyron: true,
};

export function loadMusicPrefs(): CustomMusicPrefs {
  try {
    const raw = window.localStorage.getItem(MUSIC_PREFS_KEY);
    if (!raw) return {...DEFAULT_MUSIC_PREFS};
    const parsed = JSON.parse(raw);
    return {
      enabled: Boolean(parsed.enabled),
      activePoolId: typeof parsed.activePoolId === 'string' && parsed.activePoolId ? parsed.activePoolId : null,
      includeBuiltin: parsed.includeBuiltin ?? true,
      includeDiverse: Boolean(parsed.includeDiverse),
      includeUnsafe: Boolean(parsed.includeUnsafe),
      randomizeShyron: parsed.randomizeShyron ?? true,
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

export function loadPinnedSprites(): string[] {
  try {
    const raw = window.localStorage.getItem(PINNED_SPRITES_KEY);
    if (!raw) return [...DEFAULT_PINNED_SPRITES];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed.map(String) : [...DEFAULT_PINNED_SPRITES];
  } catch {
    return [...DEFAULT_PINNED_SPRITES];
  }
}

export function savePinnedSprites(ids: string[]): string[] {
  const unique = [...new Set(ids)];
  try {
    window.localStorage.setItem(PINNED_SPRITES_KEY, JSON.stringify(unique));
  } catch {
    // Ignore storage errors
  }
  return unique;
}

export async function sha256Hex(data: Uint8Array | string): Promise<string> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not available in this environment'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      // Clean reset of any older schema versions
      for (const name of Array.from(db.objectStoreNames)) {
        db.deleteObjectStore(name);
      }
      db.createObjectStore(STORE_MODULES, {keyPath: 'id'});
      db.createObjectStore(STORE_TRACKS, {keyPath: 'id'});
      db.createObjectStore(STORE_SOURCES, {keyPath: 'id'});
      db.createObjectStore(STORE_POOLS, {keyPath: 'id'});
      db.createObjectStore(STORE_SPRITES, {keyPath: 'id'});
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
  });
}

function getAllFromStore<T>(db: IDBDatabase, storeName: string): Promise<T[]> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve((req.result as T[]) || []);
    req.onerror = () => reject(req.error ?? new Error(`Failed to read ${storeName}`));
  });
}

export async function listTracks(): Promise<StoredTrack[]> {
  const db = await openDb();
  try {
    const tracks = await getAllFromStore<StoredTrack>(db, STORE_TRACKS);
    tracks.sort((a, b) => a.title.localeCompare(b.title));
    return tracks;
  } finally {
    db.close();
  }
}

export async function listSources(): Promise<ImportSource[]> {
  const db = await openDb();
  try {
    const sources = await getAllFromStore<ImportSource>(db, STORE_SOURCES);
    sources.sort((a, b) => a.addedAt - b.addedAt);
    return sources;
  } finally {
    db.close();
  }
}

export async function listPools(): Promise<CuratedPool[]> {
  const db = await openDb();
  try {
    const pools = await getAllFromStore<CuratedPool>(db, STORE_POOLS);
    pools.sort((a, b) => a.createdAt - b.createdAt);
    return pools;
  } finally {
    db.close();
  }
}

export async function listSprites(): Promise<StoredSprite[]> {
  const db = await openDb();
  try {
    const sprites = await getAllFromStore<StoredSprite>(db, STORE_SPRITES);
    sprites.sort((a, b) => a.addedAt - b.addedAt);
    return sprites;
  } finally {
    db.close();
  }
}

/**
 * Import a JSON5/JSON music library or raw Dn-FamiTracker .bin file.
 * Merges into the global track library (deduping by track hash, preserving
 * existing user edits to enabled/tags/uses/safety, and appending sourceId).
 */
export async function importMusicLibrary(
  name: string,
  textOrBin: string | Uint8Array,
  sourceUrl?: string,
): Promise<{source: ImportSource; added: number; merged: number}> {
  const text = typeof textOrBin === 'string'
    ? textOrBin
    : await wrapBinAsLibraryJson(name.replace(/\.bin$/i, ''), textOrBin);

  const songs = await parseFtLibrary(text, {
    enabledOnly: false,
    safeOnly: false,
    validUses: VALID_USES,
  });

  const sourceId = `src-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const now = Date.now();

  // Hash unique modules & tracks upfront outside the IDB transaction
  const modHashMap = new Map<FtModule, string>();
  const uniqueModules = new Map<string, StoredModule>();
  const preparedTracks: StoredTrack[] = [];

  for (const s of songs) {
    if (!s.module) continue;
    let modId = modHashMap.get(s.module);
    if (!modId) {
      modId = await sha256Hex(s.module.data);
      modHashMap.set(s.module, modId);
      if (!uniqueModules.has(modId)) {
        uniqueModules.set(modId, {
          id: modId,
          startAddr: s.module.startAddr,
          data: s.module.data,
          size: s.module.data.length,
        });
      }
    }
    const trackId = (await sha256Hex(`${modId}:${s.number}`)).slice(0, 16);
    preparedTracks.push({
      id: trackId,
      moduleId: modId,
      songNumber: s.number,
      title: s.title,
      game: s.group,
      author: s.author,
      uses: [...s.uses],
      tags: [...s.tags],
      enabled: s.enabled,
      streamingSafe: s.streamingSafe,
      primarySquareChan: s.primarySquareChan,
      sources: [sourceId],
      addedAt: now,
    });
  }

  const db = await openDb();
  let added = 0;
  let merged = 0;
  const source: ImportSource = {
    id: sourceId,
    name,
    sourceUrl,
    addedAt: now,
    trackCount: preparedTracks.length,
  };

  try {
    const existingList = await getAllFromStore<StoredTrack>(db, STORE_TRACKS);
    const existingById = new Map(existingList.map(t => [t.id, t]));

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_MODULES, STORE_TRACKS, STORE_SOURCES], 'readwrite');
      const modStore = tx.objectStore(STORE_MODULES);
      const trackStore = tx.objectStore(STORE_TRACKS);
      const srcStore = tx.objectStore(STORE_SOURCES);

      for (const m of uniqueModules.values()) {
        modStore.put(m);
      }
      for (const t of preparedTracks) {
        const prev = existingById.get(t.id);
        if (prev) {
          if (!prev.sources.includes(sourceId)) {
            prev.sources.push(sourceId);
          }
          if (!prev.game && t.game) prev.game = t.game;
          if (!prev.author && t.author) prev.author = t.author;
          trackStore.put(prev);
          merged++;
        } else {
          existingById.set(t.id, t);
          trackStore.put(t);
          added++;
        }
      }
      srcStore.put(source);

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to import music library'));
    });
  } finally {
    db.close();
  }

  return {source, added, merged};
}

export async function importMusicLibraryFromUrl(url: string) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
  const text = await res.text();
  const urlName = url.split('/').pop()?.split('?')[0] || 'Imported Library';
  return importMusicLibrary(urlName, text, url);
}

/** Update one or more tracks in a single transaction (e.g. toggling enabled/tags/uses/safety). */
export async function updateTracks(tracks: readonly StoredTrack[]): Promise<void> {
  if (tracks.length === 0) return;
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_TRACKS, 'readwrite');
      const store = tx.objectStore(STORE_TRACKS);
      for (const t of tracks) store.put(t);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to update tracks'));
    });
  } finally {
    db.close();
  }
}

/** Delete specific tracks by ID and garbage-collect unreferenced modules. */
export async function deleteTracks(trackIds: readonly string[]): Promise<void> {
  if (trackIds.length === 0) return;
  const delSet = new Set(trackIds);
  const db = await openDb();
  try {
    const allTracks = await getAllFromStore<StoredTrack>(db, STORE_TRACKS);
    const allModules = await getAllFromStore<StoredModule>(db, STORE_MODULES);
    const usedMods = new Set<string>();
    for (const t of allTracks) {
      if (!delSet.has(t.id)) usedMods.add(t.moduleId);
    }
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_TRACKS, STORE_MODULES], 'readwrite');
      const tStore = tx.objectStore(STORE_TRACKS);
      const mStore = tx.objectStore(STORE_MODULES);
      for (const id of delSet) tStore.delete(id);
      for (const m of allModules) {
        if (!usedMods.has(m.id)) mStore.delete(m.id);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to delete tracks'));
    });
  } finally {
    db.close();
  }
}

/**
 * Delete an entire import source: removes sourceId from all tracks, deletes any
 * tracks that no longer belong to any source, and GCs unreferenced modules.
 */
export async function deleteImportSource(sourceId: string): Promise<{deletedTracks: number}> {
  const db = await openDb();
  let deletedTracks = 0;
  try {
    const allTracks = await getAllFromStore<StoredTrack>(db, STORE_TRACKS);
    const allModules = await getAllFromStore<StoredModule>(db, STORE_MODULES);
    const usedMods = new Set<string>();
    const toUpdate: StoredTrack[] = [];
    const toDelete: string[] = [];

    for (const t of allTracks) {
      if (t.sources.includes(sourceId)) {
        const nextSources = t.sources.filter(s => s !== sourceId);
        if (nextSources.length === 0) {
          toDelete.push(t.id);
          deletedTracks++;
          continue;
        }
        toUpdate.push({...t, sources: nextSources});
      }
      usedMods.add(t.moduleId);
    }

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_SOURCES, STORE_TRACKS, STORE_MODULES], 'readwrite');
      tx.objectStore(STORE_SOURCES).delete(sourceId);
      const tStore = tx.objectStore(STORE_TRACKS);
      const mStore = tx.objectStore(STORE_MODULES);
      for (const t of toUpdate) tStore.put(t);
      for (const id of toDelete) tStore.delete(id);
      for (const m of allModules) {
        if (!usedMods.has(m.id)) mStore.delete(m.id);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to delete source'));
    });
  } finally {
    db.close();
  }
  return {deletedTracks};
}

export async function savePool(pool: CuratedPool): Promise<CuratedPool> {
  const updated: CuratedPool = {...pool, updatedAt: Date.now()};
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_POOLS, 'readwrite');
      tx.objectStore(STORE_POOLS).put(updated);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to save curated pool'));
    });
  } finally {
    db.close();
  }
  return updated;
}

export async function deletePool(poolId: string): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_POOLS, 'readwrite');
      tx.objectStore(STORE_POOLS).delete(poolId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to delete curated pool'));
    });
  } finally {
    db.close();
  }
}

/**
 * Compact URL/chat-friendly share code for a CuratedPool (references tracks only by hash).
 */
export function encodePoolCode(pool: CuratedPool): string {
  const compact = {
    v: 1,
    n: pool.name,
    ...(pool.description ? {d: pool.description} : {}),
    e: pool.entries.map(ent =>
      ent.usesOverride?.length ? {t: ent.trackId, u: ent.usesOverride} : {t: ent.trackId},
    ),
  };
  return 'mpool:' + bytesToBase64Url(new TextEncoder().encode(JSON.stringify(compact)));
}

export function decodePoolCode(raw: string): CuratedPool {
  const trimmed = raw.trim();
  const payloadStr = trimmed.startsWith('mpool:') ? trimmed.slice(6) : trimmed;
  const obj = JSON.parse(new TextDecoder().decode(base64UrlToBytes(payloadStr)));
  if (!obj || obj.v !== 1 || typeof obj.n !== 'string' || !Array.isArray(obj.e)) {
    throw new Error('Invalid curated pool code');
  }
  const now = Date.now();
  return {
    id: `pool-${now}-${Math.random().toString(36).slice(2, 7)}`,
    name: obj.n,
    description: typeof obj.d === 'string' ? obj.d : undefined,
    entries: obj.e
      .filter((x: any) => x && typeof x.t === 'string')
      .map((x: any) => ({
        trackId: x.t,
        ...(Array.isArray(x.u) && x.u.length > 0 ? {usesOverride: x.u.map(String)} : {}),
      })),
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Resolve the active music pool (either a CuratedPool or all globally enabled tracks)
 * into MusicSong[] ready for patch.shuffle() without re-parsing JSON5.
 */
export async function resolveMusicSongsForShuffle(
  prefs: CustomMusicPrefs,
): Promise<{songs: MusicSong[]; missingTrackIds: string[]}> {
  const db = await openDb();
  try {
    const [allTracks, allModules, allPools] = await Promise.all([
      getAllFromStore<StoredTrack>(db, STORE_TRACKS),
      getAllFromStore<StoredModule>(db, STORE_MODULES),
      getAllFromStore<CuratedPool>(db, STORE_POOLS),
    ]);

    const modCache = new Map<string, FtModule>();
    for (const m of allModules) {
      modCache.set(m.id, {
        engine: 'ft',
        title: m.id.slice(0, 8),
        startAddr: m.startAddr,
        data: m.data instanceof Uint8Array ? m.data : new Uint8Array(m.data as any),
      });
    }

    const trackById = new Map(allTracks.map(t => [t.id, t]));
    const songs: MusicSong[] = [];
    const missingTrackIds: string[] = [];

    const toMusicSong = (t: StoredTrack, usesOverride?: string[]): MusicSong | null => {
      const mod = modCache.get(t.moduleId);
      if (!mod) return null;
      return {
        engine: 'ft',
        number: t.songNumber,
        title: t.title,
        group: t.game,
        author: t.author,
        tags: new Set(t.tags),
        enabled: true,
        uses: new Set(usesOverride?.length ? usesOverride : t.uses),
        primarySquareChan: t.primarySquareChan,
        streamingSafe: t.streamingSafe,
        module: mod,
      };
    };

    if (prefs.activePoolId) {
      const pool = allPools.find(p => p.id === prefs.activePoolId);
      if (pool) {
        for (const entry of pool.entries) {
          const t = trackById.get(entry.trackId);
          if (!t) {
            missingTrackIds.push(entry.trackId);
            continue;
          }
          const ms = toMusicSong(t, entry.usesOverride);
          if (ms) songs.push(ms);
        }
        return {songs, missingTrackIds};
      }
    }

    // Default: all globally enabled tracks
    for (const t of allTracks) {
      if (!t.enabled) continue;
      const ms = toMusicSong(t);
      if (ms) songs.push(ms);
    }
    return {songs, missingTrackIds};
  } finally {
    db.close();
  }
}

/** Save a custom .nss sprite text into IndexedDB (content-addressed, renameable). */
export async function saveSpriteAsset(name: string, nssText: string): Promise<StoredSprite> {
  const id = await sha256Hex(nssText);
  const size = new TextEncoder().encode(nssText).length;
  const sprite: StoredSprite = {
    id,
    name,
    size,
    text: nssText,
    addedAt: Date.now(),
  };
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_SPRITES, 'readwrite');
      tx.objectStore(STORE_SPRITES).put(sprite);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to save sprite'));
    });
  } finally {
    db.close();
  }
  return sprite;
}

export async function renameSpriteAsset(id: string, newName: string): Promise<StoredSprite | undefined> {
  const trimmed = newName.trim();
  if (!trimmed) return undefined;
  const db = await openDb();
  try {
    const all = await getAllFromStore<StoredSprite>(db, STORE_SPRITES);
    const target = all.find(s => s.id === id);
    if (!target) return undefined;
    const updated: StoredSprite = {...target, name: trimmed};
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_SPRITES, 'readwrite');
      tx.objectStore(STORE_SPRITES).put(updated);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to rename sprite'));
    });
    return updated;
  } finally {
    db.close();
  }
}

export async function deleteSpriteAsset(id: string): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_SPRITES, 'readwrite');
      tx.objectStore(STORE_SPRITES).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to delete sprite'));
    });
  } finally {
    db.close();
  }
}
