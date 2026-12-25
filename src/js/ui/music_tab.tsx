import { useMemo, useState } from 'preact/hooks';
import {
  CuratedPool,
  CustomMusicPrefs,
  decodePoolCode,
  deleteImportSource,
  deletePool,
  deleteTracks,
  encodePoolCode,
  encodePoolUrl,
  exportPoolAsCryrBundle,
  importMusicLibrary,
  importMusicLibraryFromUrl,
  ImportSource,
  savePool,
  StoredTrack,
  updateTracks,
} from './assets';
import { SearchableSelect } from './controls';
import { USES_SONG_INDICES } from '../music/crystalis_music';

const ALL_USES = Object.keys(USES_SONG_INDICES);
const PAGE_SIZE = 50;

export interface MusicTabProps {
  prefs: CustomMusicPrefs;
  tracks: StoredTrack[];
  sources: ImportSource[];
  pools: CuratedPool[];
  onChangePrefs: (next: CustomMusicPrefs) => void;
  onReloadMusic: () => Promise<void>;
  onPoolDeleted?: (poolId: string) => void;
}

export function MusicTab({
  prefs,
  tracks,
  sources,
  pools,
  onChangePrefs,
  onReloadMusic,
  onPoolDeleted,
}: MusicTabProps) {
  const [subTab, setSubTab] = useState<'library' | 'pools'>('library');
  const [urlInput, setUrlInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');

  // Library filters
  const [search, setSearch] = useState('');
  const [filterUse, setFilterUse] = useState('');
  const [filterGame, setFilterGame] = useState('');
  const [filterSource, setFilterSource] = useState('');
  const [filterEnabled, setFilterEnabled] = useState<'all' | 'enabled' | 'disabled'>('all');
  const [filterDiverse, setFilterDiverse] = useState<'all' | 'diverse' | 'standard'>('all');
  const [filterSafe, setFilterSafe] = useState<'all' | 'safe' | 'unsafe'>('all');
  const [page, setPage] = useState(0);

  // Curated pool editing state (prefer first custom pool if any, else built-in)
  const [editPoolId, setEditPoolId] = useState<string>(() => pools.find(p => !p.builtin)?.id || pools[0]?.id || '');
  const [newPoolName, setNewPoolName] = useState('');
  const [renamePoolVal, setRenamePoolVal] = useState('');
  const [importPoolInput, setImportPoolInput] = useState('');
  const [shareCodeOut, setShareCodeOut] = useState('');
  const [poolSearch, setPoolSearch] = useState('');
  const [poolFilterGame, setPoolFilterGame] = useState('');
  const [poolFilterUse, setPoolFilterUse] = useState('');
  const [poolFilterMember, setPoolFilterMember] = useState<'all' | 'selected' | 'unselected'>('all');
  const [poolPage, setPoolPage] = useState(0);

  const trackById = useMemo(() => new Map(tracks.map(t => [t.id, t])), [tracks]);

  const distinctGames = useMemo(() => {
    const s = new Set<string>();
    for (const t of tracks) {
      if (t.game) s.add(t.game);
    }
    return [...s].sort((a, b) => a.localeCompare(b));
  }, [tracks]);

  const filteredTracks = useMemo(() => {
    const q = search.trim().toLowerCase();
    const terms = q ? q.split(/\s+/).filter(Boolean) : [];
    return tracks.filter(t => {
      if (filterEnabled === 'enabled' && !t.enabled) return false;
      if (filterEnabled === 'disabled' && t.enabled) return false;
      if (filterDiverse === 'diverse' && !t.tags.includes('diverse')) return false;
      if (filterDiverse === 'standard' && t.tags.includes('diverse')) return false;
      if (filterSafe === 'safe' && !t.streamingSafe) return false;
      if (filterSafe === 'unsafe' && t.streamingSafe) return false;
      if (filterUse && !t.uses.includes(filterUse)) return false;
      if (filterGame && t.game !== filterGame) return false;
      if (filterSource && !t.sources.includes(filterSource)) return false;
      if (terms.length > 0) {
        const hay = `${t.title} ${t.game || ''} ${t.author || ''} ${t.tags.join(' ')} ${t.id}`.toLowerCase();
        if (!terms.every(term => hay.includes(term))) return false;
      }
      return true;
    });
  }, [tracks, search, filterUse, filterGame, filterSource, filterEnabled, filterDiverse, filterSafe]);

  const totalPages = Math.max(1, Math.ceil(filteredTracks.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pageTracks = filteredTracks.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  const editPool = useMemo(
    () => pools.find(p => p.id === editPoolId) || pools[0] || null,
    [pools, editPoolId],
  );

  // Index of trackId -> entry indices in the currently edited curated pool
  const poolEntryMap = useMemo(() => {
    const m = new Map<string, number[]>();
    if (!editPool) return m;
    editPool.entries.forEach((e, idx) => {
      const arr = m.get(e.trackId);
      if (arr) arr.push(idx);
      else m.set(e.trackId, [idx]);
    });
    return m;
  }, [editPool]);

  const missingPoolEntries = useMemo(() => {
    if (!editPool) return [];
    return editPool.entries
      .map((e, idx) => ({entry: e, idx}))
      .filter(({entry}) => !trackById.has(entry.trackId));
  }, [editPool, trackById]);

  const poolFilteredTracks = useMemo(() => {
    const q = poolSearch.trim().toLowerCase();
    const terms = q ? q.split(/\s+/).filter(Boolean) : [];
    return tracks.filter(t => {
      const inPool = poolEntryMap.has(t.id);
      if (poolFilterMember === 'selected' && !inPool) return false;
      if (poolFilterMember === 'unselected' && inPool) return false;
      if (poolFilterGame && t.game !== poolFilterGame) return false;
      if (poolFilterUse && !t.uses.includes(poolFilterUse)) return false;
      if (terms.length > 0) {
        const hay = `${t.title} ${t.game || ''} ${t.author || ''} ${t.tags.join(' ')} ${t.id}`.toLowerCase();
        if (!terms.every(term => hay.includes(term))) return false;
      }
      return true;
    });
  }, [tracks, poolSearch, poolFilterGame, poolFilterUse, poolFilterMember, poolEntryMap]);

  const poolTotalPages = Math.max(1, Math.ceil(poolFilteredTracks.length / PAGE_SIZE));
  const safePoolPage = Math.min(poolPage, poolTotalPages - 1);
  const poolPageTracks = poolFilteredTracks.slice(safePoolPage * PAGE_SIZE, (safePoolPage + 1) * PAGE_SIZE);

  const handleFileUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setBusy(true);
    setError('');
    setStatus('');
    try {
      let totalAdded = 0;
      let totalMerged = 0;
      for (const file of Array.from(files)) {
        const isBin = /\.bin$/i.test(file.name);
        const content = isBin ? new Uint8Array(await file.arrayBuffer()) : await file.text();
        const res = await importMusicLibrary(file.name, content);
        totalAdded += res.added;
        totalMerged += res.merged;
      }
      await onReloadMusic();
      setStatus(`Imported ${totalAdded} new track(s), merged ${totalMerged} existing.`);
    } catch (e: any) {
      setError(`Music import failed: ${e?.message || e}`);
    } finally {
      setBusy(false);
    }
  };

  const handleUrlImport = async () => {
    const trimmed = urlInput.trim();
    if (!trimmed) return;
    setBusy(true);
    setError('');
    setStatus('');
    try {
      const res = await importMusicLibraryFromUrl(trimmed);
      await onReloadMusic();
      setUrlInput('');
      setStatus(`Imported '${res.source.name}': ${res.added} new, ${res.merged} merged.`);
    } catch (e: any) {
      setError(`URL import failed: ${e?.message || e}`);
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteSource = async (src: ImportSource) => {
    setBusy(true);
    setError('');
    try {
      const res = await deleteImportSource(src.id);
      if (filterSource === src.id) setFilterSource('');
      await onReloadMusic();
      setStatus(`Removed source '${src.name}' (deleted ${res.deletedTracks} unreferenced track(s)).`);
    } catch (e: any) {
      setError(`Failed to delete source: ${e?.message || e}`);
    } finally {
      setBusy(false);
    }
  };

  const toggleTrackEnabled = async (t: StoredTrack) => {
    await updateTracks([{...t, enabled: !t.enabled}]);
    await onReloadMusic();
  };

  const toggleTrackSafe = async (t: StoredTrack) => {
    await updateTracks([{...t, streamingSafe: !t.streamingSafe}]);
    await onReloadMusic();
  };

  const toggleTrackDiverse = async (t: StoredTrack) => {
    const has = t.tags.includes('diverse');
    const tags = has ? t.tags.filter(x => x !== 'diverse') : [...t.tags, 'diverse'];
    await updateTracks([{...t, tags}]);
    await onReloadMusic();
  };

  const toggleTrackUse = async (t: StoredTrack, use: string) => {
    const has = t.uses.includes(use);
    const uses = has ? t.uses.filter(x => x !== use) : [...t.uses, use];
    if (uses.length === 0) return; // keep at least 1 usage
    await updateTracks([{...t, uses}]);
    await onReloadMusic();
  };

  const handleBulkEnabled = async (enabled: boolean) => {
    if (filteredTracks.length === 0) return;
    await updateTracks(filteredTracks.map(t => ({...t, enabled})));
    await onReloadMusic();
    setStatus(`${enabled ? 'Enabled' : 'Disabled'} ${filteredTracks.length} filtered track(s).`);
  };

  const handleBulkDelete = async () => {
    const deletable = filteredTracks.filter(t => !t.builtin);
    if (deletable.length === 0) return;
    await deleteTracks(deletable.map(t => t.id));
    await onReloadMusic();
    setStatus(`Deleted ${deletable.length} custom track(s).`);
  };

  const handleDownloadPoolCryr = async (pool: CuratedPool) => {
    setBusy(true);
    setError('');
    try {
      const bytes = await exportPoolAsCryrBundle(pool);
      const blob = new Blob([bytes as BlobPart], {type: 'application/octet-stream'});
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const safeName = pool.name.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_|_$/g, '') || 'music-pool';
      a.download = `${safeName}.cryr`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setStatus(`Downloaded '${safeName}.cryr' (${(bytes.length / 1024).toFixed(1)} KB).`);
    } catch (e: any) {
      setError(`Failed to export .cryr: ${e?.message || e}`);
    } finally {
      setBusy(false);
    }
  };

  const handleDuplicatePool = async (pool: CuratedPool) => {
    const now = Date.now();
    const copy: CuratedPool = {
      id: `pool-${now}-${Math.random().toString(36).slice(2, 7)}`,
      name: `${pool.name} (Copy)`,
      description: pool.description,
      entries: pool.entries.map(e => ({...e})),
      createdAt: now,
      updatedAt: now,
    };
    await savePool(copy);
    await onReloadMusic();
    setEditPoolId(copy.id);
    setStatus(`Created editable copy '${copy.name}'.`);
  };

  const handleAddToPool = async (pool: CuratedPool, addTracks: StoredTrack[]) => {
    if (addTracks.length === 0) return;
    const nextEntries = [...pool.entries, ...addTracks.map(t => ({trackId: t.id}))];
    await savePool({...pool, entries: nextEntries});
    await onReloadMusic();
    setStatus(`Added ${addTracks.length} track(s) to pool '${pool.name}'.`);
  };

  const handleCreatePool = async () => {
    const name = newPoolName.trim();
    if (!name) return;
    const now = Date.now();
    const pool: CuratedPool = {
      id: `pool-${now}-${Math.random().toString(36).slice(2, 7)}`,
      name,
      entries: [],
      createdAt: now,
      updatedAt: now,
    };
    await savePool(pool);
    await onReloadMusic();
    setEditPoolId(pool.id);
    setNewPoolName('');
    setStatus(`Created curated pool '${name}'.`);
  };

  const handleImportPoolCode = async () => {
    setError('');
    try {
      const pool = decodePoolCode(importPoolInput);
      await savePool(pool);
      await onReloadMusic();
      setEditPoolId(pool.id);
      setImportPoolInput('');
      setStatus(`Imported curated pool '${pool.name}' (${pool.entries.length} entries).`);
    } catch (e: any) {
      setError(`Pool import failed: ${e?.message || e}`);
    }
  };

  const toggleTrackInPool = async (pool: CuratedPool, trackId: string) => {
    const existing = poolEntryMap.get(trackId);
    const nextEntries = existing && existing.length > 0
      ? pool.entries.filter(e => e.trackId !== trackId)
      : [...pool.entries, {trackId}];
    await savePool({...pool, entries: nextEntries});
    await onReloadMusic();
  };

  const removeFilteredFromPool = async (pool: CuratedPool, removeTracks: StoredTrack[]) => {
    const remSet = new Set(removeTracks.map(t => t.id));
    const nextEntries = pool.entries.filter(e => !remSet.has(e.trackId));
    await savePool({...pool, entries: nextEntries});
    await onReloadMusic();
  };

  const togglePoolTrackUse = async (pool: CuratedPool, trackId: string, use: string) => {
    const idxs = poolEntryMap.get(trackId);
    if (!idxs || idxs.length === 0) return;
    const first = pool.entries[idxs[0]];
    const baseUses = first.usesOverride ?? trackById.get(trackId)?.uses ?? ['Dungeon'];
    const has = baseUses.includes(use);
    const nextUses = has ? baseUses.filter(x => x !== use) : [...baseUses, use];
    if (nextUses.length === 0) return;
    const nextEntries = pool.entries.map(e => e.trackId === trackId ? {...e, usesOverride: nextUses} : e);
    await savePool({...pool, entries: nextEntries});
    await onReloadMusic();
  };

  const resetPoolTrackUses = async (pool: CuratedPool, trackId: string) => {
    const nextEntries = pool.entries.map(e => e.trackId === trackId ? {trackId: e.trackId} : e);
    await savePool({...pool, entries: nextEntries});
    await onReloadMusic();
  };

  const removePoolEntry = async (pool: CuratedPool, idx: number) => {
    const nextEntries = pool.entries.filter((_, i) => i !== idx);
    await savePool({...pool, entries: nextEntries});
    await onReloadMusic();
  };

  return (
    <div>
      <h2>
        <span>Music Library & Curated Pools</span>
        <span class="muted">{tracks.length} tracks · {pools.length} pools</span>
      </h2>

      {/* Import & Sources */}
      <div class="panel" style="display:flex; flex-direction:column; gap:6px; margin-bottom:12px;">
        <div class="row" style="flex-wrap:wrap; gap:8px; align-items:center;">
          <label class="muted">
            Import <code>.json5</code> / <code>.json</code> / <code>.bin</code>:{' '}
            <input
              type="file"
              accept=".json5,.json,.bin"
              multiple
              disabled={busy}
              onChange={(e: any) => {
                handleFileUpload(e.currentTarget.files);
                e.currentTarget.value = '';
              }}
            />
          </label>
          <input
            type="text"
            size={34}
            placeholder="Or import from URL (https://.../StandardLibrary.json5)"
            value={urlInput}
            disabled={busy}
            onInput={(e: any) => setUrlInput(String(e.currentTarget.value))}
          />
          <button type="button" disabled={busy || !urlInput.trim()} onClick={handleUrlImport}>
            {busy ? 'Importing...' : 'Import URL'}
          </button>
        </div>
        {sources.length > 0 && (
          <div class="row" style="flex-wrap:wrap; gap:6px; align-items:center;">
            <span class="muted">Sources:</span>
            {sources.map(src => (
              <span
                key={src.id}
                style="display:inline-flex; align-items:center; gap:6px; padding:2px 6px; background:#141a2b; border:1px solid #354463; font-size:12px;"
              >
                <span>{src.name} ({src.trackCount})</span>
                <button
                  type="button"
                  class="mini danger"
                  disabled={busy}
                  title={`Delete source '${src.name}' and its unique tracks`}
                  onClick={() => handleDeleteSource(src)}
                >
                  ✕
                </button>
              </span>
            ))}
          </div>
        )}
        <div class="row" style="flex-wrap:wrap; gap:12px; align-items:center; border-top:1px solid #26314a; padding-top:6px;">
          <span class="muted">Shuffle Filters:</span>
          <label style="cursor:pointer; display:flex; align-items:center;">
            <input
              type="checkbox"
              checked={prefs.includeDiverse}
              onChange={(e: any) => onChangePrefs({...prefs, includeDiverse: Boolean(e.currentTarget.checked)})}
            />
            <span>Include Diverse</span>
          </label>
          <label style="cursor:pointer; display:flex; align-items:center;">
            <input
              type="checkbox"
              checked={prefs.includeUnsafe}
              onChange={(e: any) => onChangePrefs({...prefs, includeUnsafe: Boolean(e.currentTarget.checked)})}
            />
            <span>Include Unsafe</span>
          </label>
        </div>
        {status && <div class="ok">{status}</div>}
        {error && <div class="warn">{error}</div>}
      </div>

      {/* Sub-tabs: Track Library vs Curated Pools */}
      <div class="row" style="gap:8px; margin-bottom:10px;">
        <button
          type="button"
          class={subTab === 'library' ? 'primary' : ''}
          onClick={() => setSubTab('library')}
        >
          Track Library ({tracks.length})
        </button>
        <button
          type="button"
          class={subTab === 'pools' ? 'primary' : ''}
          onClick={() => setSubTab('pools')}
        >
          Curated Pools ({pools.length})
        </button>
      </div>

      {subTab === 'library' && (
        <div class="panel" style="display:flex; flex-direction:column; gap:8px;">
          {/* Filter bar */}
          <div class="row" style="flex-wrap:wrap; gap:6px; align-items:center;">
            <input
              type="text"
              size={24}
              placeholder="Search title, game, composer, tag..."
              value={search}
              onInput={(e: any) => { setSearch(String(e.currentTarget.value)); setPage(0); }}
            />
            <SearchableSelect
              value={filterUse}
              options={[{value: '', label: 'All Uses'}, ...ALL_USES.map(u => ({value: u, label: u}))]}
              onChange={v => { setFilterUse(v); setPage(0); }}
              minWidth={120}
              compact
            />
            {distinctGames.length > 0 && (
              <SearchableSelect
                value={filterGame}
                options={[{value: '', label: 'All Games/Groups'}, ...distinctGames.map(g => ({value: g, label: g}))]}
                onChange={v => { setFilterGame(v); setPage(0); }}
                minWidth={160}
                compact
              />
            )}
            {sources.length > 0 && (
              <SearchableSelect
                value={filterSource}
                options={[{value: '', label: 'All Sources'}, ...sources.map(s => ({value: s.id, label: s.name}))]}
                onChange={v => { setFilterSource(v); setPage(0); }}
                minWidth={150}
                compact
              />
            )}
            <select
              value={filterEnabled}
              onChange={(e: any) => { setFilterEnabled(e.currentTarget.value); setPage(0); }}
            >
              <option value="all">All Status</option>
              <option value="enabled">Enabled</option>
              <option value="disabled">Disabled</option>
            </select>
            <select
              value={filterDiverse}
              onChange={(e: any) => { setFilterDiverse(e.currentTarget.value); setPage(0); }}
            >
              <option value="all">All Styles</option>
              <option value="standard">Non-Diverse</option>
              <option value="diverse">Diverse</option>
            </select>
            <select
              value={filterSafe}
              onChange={(e: any) => { setFilterSafe(e.currentTarget.value); setPage(0); }}
            >
              <option value="all">All Safety</option>
              <option value="safe">Streaming Safe</option>
              <option value="unsafe">Unsafe</option>
            </select>
          </div>

          {/* Bulk actions & pagination */}
          <div class="row" style="flex-wrap:wrap; justify-content:space-between; gap:8px; align-items:center; border-bottom:1px solid #334; padding-bottom:6px;">
            <div class="row" style="flex-wrap:wrap; gap:6px; align-items:center;">
              <span class="muted">Showing {filteredTracks.length} / {tracks.length}</span>
              <button type="button" class="mini" onClick={() => handleBulkEnabled(true)}>Enable Filtered</button>
              <button type="button" class="mini" onClick={() => handleBulkEnabled(false)}>Disable Filtered</button>
              {editPool && !editPool.builtin && (
                <button
                  type="button"
                  class="mini"
                  onClick={() => handleAddToPool(editPool, filteredTracks)}
                  title={`Add all ${filteredTracks.length} filtered tracks to '${editPool.name}'`}
                >
                  + Add Filtered to '{editPool.name}'
                </button>
              )}
              <button
                type="button"
                class="mini danger"
                disabled={!filteredTracks.some(t => !t.builtin)}
                onClick={handleBulkDelete}
              >
                Delete Filtered
              </button>
            </div>
            <div class="row" style="gap:6px; align-items:center;">
              <button type="button" class="mini" disabled={safePage <= 0} onClick={() => setPage(p => Math.max(0, p - 1))}>◀</button>
              <span class="muted">Page {safePage + 1} / {totalPages}</span>
              <button type="button" class="mini" disabled={safePage + 1 >= totalPages} onClick={() => setPage(p => Math.min(totalPages - 1, p + 1))}>▶</button>
            </div>
          </div>

          {/* Track rows */}
          {pageTracks.length === 0 ? (
            <div class="muted" style="padding:12px;">
              {tracks.length === 0 ? 'No tracks imported yet. Upload a library or import by URL above.' : 'No tracks match your current filters.'}
            </div>
          ) : (
            <div style="display:flex; flex-direction:column; gap:4px;">
              {pageTracks.map(t => {
                const isDiv = t.tags.includes('diverse');
                return (
                  <div
                    key={t.id}
                    style={`display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:6px; padding:4px 6px; border:1px solid #26314a; background:${t.enabled ? '#121826' : '#0d1018'}; opacity:${t.enabled ? 1 : 0.6};`}
                  >
                    <div style="display:flex; align-items:center; gap:6px; min-width:220px; flex:1;">
                      <div>
                        <div>
                          <strong>{t.title}</strong>
                          {t.builtin && (
                            <span class="badge" style="margin-left:6px; font-size:10px; background:#233b2e; color:#8ee0aa;">Built-in</span>
                          )}
                          <code class="muted" style="margin-left:6px; font-size:11px;">{t.id.slice(0, 8)}</code>
                        </div>
                        {(t.game || t.author) && (
                          <div class="muted" style="font-size:11px;">
                            {[t.game, t.author].filter(Boolean).join(' · ')}
                          </div>
                        )}
                      </div>
                    </div>

                    <div style="display:flex; flex-wrap:wrap; align-items:center; gap:4px;">
                      <button
                        type="button"
                        class="mini"
                        style={`font-size:10px; ${t.enabled ? 'background:#1d4d2c; border-color:#3ea860; color:#d4ffe0;' : 'background:#2b2326; border-color:#634349; color:#bbb;'}`}
                        onClick={() => toggleTrackEnabled(t)}
                        title="Toggle whether this track is enabled in All Tracks"
                      >
                        {t.enabled ? 'Enabled' : 'Disabled'}
                      </button>
                      {ALL_USES.map(u => {
                        const on = t.uses.includes(u);
                        return (
                          <button
                            key={u}
                            type="button"
                            class="mini"
                            style={`padding:1px 4px; font-size:10px; ${on ? 'background:#28466e; border-color:#5886c4; color:#fff;' : 'opacity:0.4;'}`}
                            onClick={() => toggleTrackUse(t, u)}
                            title={`Toggle '${u}' usage`}
                          >
                            {u}
                          </button>
                        );
                      })}
                      <button
                        type="button"
                        class="mini"
                        style={`font-size:10px; ${isDiv ? 'background:#5a3b75; color:#fff;' : 'opacity:0.5;'}`}
                        onClick={() => toggleTrackDiverse(t)}
                        title="Toggle 'diverse' tag"
                      >
                        div
                      </button>
                      <button
                        type="button"
                        class="mini"
                        style={`font-size:10px; ${t.streamingSafe ? 'opacity:0.55;' : 'background:#7a2b2b; color:#fff;'}`}
                        onClick={() => toggleTrackSafe(t)}
                        title="Toggle streaming_safe"
                      >
                        {t.streamingSafe ? 'safe' : 'unsafe'}
                      </button>
                      {editPool && !editPool.builtin && (
                        <button
                          type="button"
                          class="mini"
                          onClick={() => handleAddToPool(editPool, [t])}
                          title={`Add to pool '${editPool.name}'`}
                        >
                          +Pool
                        </button>
                      )}
                      {!t.builtin && (
                        <button
                          type="button"
                          class="mini danger"
                          onClick={async () => { await deleteTracks([t.id]); await onReloadMusic(); }}
                          title="Delete track"
                        >
                          ✕
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {subTab === 'pools' && (
        <div class="panel" style="display:flex; flex-direction:column; gap:10px;">
          {/* Create / Select / Import Pool */}
          <div class="row" style="flex-wrap:wrap; gap:8px; align-items:center;">
            <input
              type="text"
              size={20}
              placeholder="New curated pool name..."
              value={newPoolName}
              onInput={(e: any) => setNewPoolName(String(e.currentTarget.value))}
            />
            <button type="button" class="primary" disabled={!newPoolName.trim()} onClick={handleCreatePool}>
              + Create Pool
            </button>
            {pools.length > 0 && (
              <>
                <span class="muted">Edit Pool:</span>
                <SearchableSelect
                  value={editPool?.id || ''}
                  options={pools.map(p => ({
                    value: p.id,
                    label: p.name,
                    sublabel: p.builtin ? `built-in · ${p.entries.length} tracks` : `${p.entries.length} tracks`,
                  }))}
                  onChange={v => { setEditPoolId(v); setShareCodeOut(''); }}
                  minWidth={220}
                />
              </>
            )}
          </div>

          <div class="row" style="flex-wrap:wrap; gap:6px; align-items:center;">
            <input
              type="text"
              size={42}
              placeholder="Import shared pool URL (#mpool=...) or code (mpool:...)"
              value={importPoolInput}
              onInput={(e: any) => setImportPoolInput(String(e.currentTarget.value))}
            />
            <button type="button" disabled={!importPoolInput.trim()} onClick={handleImportPoolCode}>
              Import Pool
            </button>
          </div>

          {editPool ? (
            <div style="border-top:1px solid #334; padding-top:10px; display:flex; flex-direction:column; gap:8px;">
              <div class="row" style="flex-wrap:wrap; gap:8px; align-items:center;">
                <strong>{editPool.name}</strong>
                {editPool.builtin && (
                  <span class="badge" style="font-size:10px; background:#233b2e; color:#8ee0aa;">Built-in</span>
                )}
                <span class="muted">({editPool.entries.length} entries)</span>
                {editPool.builtin ? (
                  <button type="button" class="mini" onClick={() => handleDuplicatePool(editPool)}>
                    Duplicate as Editable Pool
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      class="mini"
                      onClick={() => {
                        const url = encodePoolUrl(editPool);
                        setShareCodeOut(url);
                        navigator.clipboard?.writeText(url);
                        setStatus('Copied share URL to clipboard.');
                      }}
                    >
                      Copy Share URL
                    </button>
                    <button
                      type="button"
                      class="mini"
                      onClick={() => {
                        const code = encodePoolCode(editPool);
                        setShareCodeOut(code);
                        navigator.clipboard?.writeText(code);
                        setStatus('Copied pool code to clipboard.');
                      }}
                    >
                      Copy Code
                    </button>
                    <button
                      type="button"
                      class="mini"
                      disabled={busy}
                      title="Download a self-contained .cryr pack containing this pool and its custom tracks"
                      onClick={() => handleDownloadPoolCryr(editPool)}
                    >
                      Download .cryr
                    </button>
                    <input
                      type="text"
                      size={16}
                      placeholder="Rename pool..."
                      value={renamePoolVal}
                      onInput={(e: any) => setRenamePoolVal(String(e.currentTarget.value))}
                    />
                    <button
                      type="button"
                      class="mini"
                      disabled={!renamePoolVal.trim()}
                      onClick={async () => {
                        await savePool({...editPool, name: renamePoolVal.trim()});
                        setRenamePoolVal('');
                        await onReloadMusic();
                      }}
                    >
                      Rename
                    </button>
                    <button
                      type="button"
                      class="mini danger"
                      onClick={async () => {
                        const deletedId = editPool.id;
                        await deletePool(deletedId);
                        onPoolDeleted?.(deletedId);
                        setEditPoolId('');
                        setShareCodeOut('');
                        await onReloadMusic();
                      }}
                    >
                      Delete Pool
                    </button>
                  </>
                )}
              </div>

              {shareCodeOut && (
                <div style="display:flex; align-items:flex-start; gap:6px;">
                  <textarea rows={2} style="flex:1; font-family:monospace; font-size:11px;" readOnly value={shareCodeOut} />
                  <button
                    type="button"
                    class="mini"
                    title="Dismiss"
                    onClick={() => setShareCodeOut('')}
                  >
                    ✕
                  </button>
                </div>
              )}

              {/* Inline filterable multi-select track browser for this curated pool */}
              <div class="row" style="flex-wrap:wrap; gap:6px; align-items:center;">
                <input
                  type="text"
                  size={24}
                  placeholder="Filter tracks by title, game, composer..."
                  value={poolSearch}
                  onInput={(e: any) => { setPoolSearch(String(e.currentTarget.value)); setPoolPage(0); }}
                />
                <div class="row" style="gap:3px;">
                  {(['all', 'selected', 'unselected'] as const).map(mode => (
                    <button
                      key={mode}
                      type="button"
                      class={poolFilterMember === mode ? 'mini primary' : 'mini'}
                      onClick={() => { setPoolFilterMember(mode); setPoolPage(0); }}
                    >
                      {mode === 'all' ? 'All' : mode === 'selected' ? `Selected (${poolEntryMap.size})` : 'Not in Pool'}
                    </button>
                  ))}
                </div>
                <SearchableSelect
                  compact
                  value={poolFilterUse}
                  options={[{value: '', label: 'All Uses'}, ...ALL_USES.map(u => ({value: u, label: u}))]}
                  onChange={v => { setPoolFilterUse(v); setPoolPage(0); }}
                  minWidth={120}
                />
                {distinctGames.length > 0 && (
                  <SearchableSelect
                    compact
                    value={poolFilterGame}
                    options={[{value: '', label: 'All Games/Groups'}, ...distinctGames.map(g => ({value: g, label: g}))]}
                    onChange={v => { setPoolFilterGame(v); setPoolPage(0); }}
                    minWidth={160}
                  />
                )}
              </div>

              <div class="row" style="flex-wrap:wrap; justify-content:space-between; gap:6px; align-items:center; border-bottom:1px solid #334; padding-bottom:6px;">
                <div class="row" style="gap:6px; align-items:center;">
                  <span class="muted">Showing {poolFilteredTracks.length} / {tracks.length}</span>
                  {!editPool.builtin && (
                    <>
                      <button
                        type="button"
                        class="mini"
                        onClick={() => handleAddToPool(editPool, poolFilteredTracks.filter(t => !poolEntryMap.has(t.id)))}
                      >
                        + Add All Filtered
                      </button>
                      <button
                        type="button"
                        class="mini danger"
                        onClick={() => removeFilteredFromPool(editPool, poolFilteredTracks)}
                      >
                        − Remove Filtered
                      </button>
                    </>
                  )}
                </div>
                <div class="row" style="gap:6px; align-items:center;">
                  <button type="button" class="mini" disabled={safePoolPage <= 0} onClick={() => setPoolPage(p => Math.max(0, p - 1))}>◀</button>
                  <span class="muted">Page {safePoolPage + 1} / {poolTotalPages}</span>
                  <button type="button" class="mini" disabled={safePoolPage + 1 >= poolTotalPages} onClick={() => setPoolPage(p => Math.min(poolTotalPages - 1, p + 1))}>▶</button>
                </div>
              </div>

              {missingPoolEntries.length > 0 && (
                <div style="display:flex; flex-direction:column; gap:3px;">
                  {missingPoolEntries.map(({entry, idx}) => (
                    <div key={`missing-${idx}`} class="row" style="justify-content:space-between; padding:3px 6px; border:1px solid #633; background:#1e1214; font-size:12px;">
                      <span class="warn">Missing track (hash {entry.trackId}) — import source library</span>
                      <button type="button" class="mini danger" onClick={() => removePoolEntry(editPool, idx)}>✕</button>
                    </div>
                  ))}
                </div>
              )}

              {poolPageTracks.length === 0 ? (
                <div class="muted" style="padding:8px;">
                  {tracks.length === 0 ? 'Import a music library above first.' : 'No tracks match your filter.'}
                </div>
              ) : (
                <div style="display:flex; flex-direction:column; gap:3px; max-height:420px; overflow-y:auto;">
                  {poolPageTracks.map(t => {
                    const idxs = poolEntryMap.get(t.id);
                    const count = idxs?.length ?? 0;
                    const inPool = count > 0;
                    const firstEntry = inPool ? editPool.entries[idxs![0]] : undefined;
                    const hasOverride = Boolean(firstEntry?.usesOverride?.length);
                    const effUses = firstEntry?.usesOverride ?? t.uses;
                    const isDiv = t.tags.includes('diverse');
                    return (
                      <div
                        key={t.id}
                        style={`display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:6px; padding:3px 6px; border:1px solid ${inPool ? '#4973a8' : '#26314a'}; background:${inPool ? '#152236' : '#101521'}; font-size:12px; opacity:${t.enabled ? 1 : 0.72};`}
                      >
                        <label style={`display:flex; align-items:center; gap:6px; cursor:${editPool.builtin ? 'default' : 'pointer'}; flex:1; min-width:200px;`}>
                          <input
                            type="checkbox"
                            checked={inPool}
                            disabled={Boolean(editPool.builtin)}
                            onChange={() => toggleTrackInPool(editPool, t.id)}
                          />
                          <span style="display:flex; flex-wrap:wrap; align-items:center; gap:4px;">
                            <strong>{t.title}</strong>
                            {count > 1 && <span class="badge">×{count}</span>}
                            {t.builtin && (
                              <span style="padding:0 4px; font-size:10px; border:1px solid #3a6b4a; background:#1c3324; color:#8ee0aa;">Built-in</span>
                            )}
                            {!t.enabled && (
                              <span style="padding:0 4px; font-size:10px; border:1px solid #634349; background:#2b2023; color:#d8a3aa;">Disabled</span>
                            )}
                            {!t.streamingSafe && (
                              <span style="padding:0 4px; font-size:10px; border:1px solid #8a3535; background:#4a1d1d; color:#ffaaaa;">Unsafe</span>
                            )}
                            {isDiv && (
                              <span style="padding:0 4px; font-size:10px; border:1px solid #6e4a8f; background:#362247; color:#d8b8f5;">Diverse</span>
                            )}
                            {(t.game || t.author) && (
                              <span class="muted" style="font-size:11px;">
                                {[t.game, t.author].filter(Boolean).join(' · ')}
                              </span>
                            )}
                          </span>
                        </label>

                        {inPool && !editPool.builtin && (
                          <div style="display:flex; flex-wrap:wrap; align-items:center; gap:3px;">
                            {ALL_USES.map(u => {
                              const on = effUses.includes(u);
                              return (
                                <button
                                  key={u}
                                  type="button"
                                  class="mini"
                                  style={`padding:1px 4px; font-size:10px; ${on ? (hasOverride ? 'background:#6b4c1e; border-color:#d49b38; color:#fff;' : 'background:#28466e; border-color:#5886c4; color:#fff;') : 'opacity:0.4;'}`}
                                  onClick={() => togglePoolTrackUse(editPool, t.id, u)}
                                  title={hasOverride ? `Override '${u}' in this pool` : `Click to override uses in this pool`}
                                >
                                  {u}
                                </button>
                              );
                            })}
                            {hasOverride && (
                              <button
                                type="button"
                                class="mini"
                                title="Reset to track's default usages"
                                onClick={() => resetPoolTrackUses(editPool, t.id)}
                              >
                                ↺
                              </button>
                            )}
                            <button
                              type="button"
                              class="mini"
                              title="Add an extra weighted copy of this track to the pool"
                              onClick={() => handleAddToPool(editPool, [t])}
                            >
                              +1
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            <div class="muted">Create a curated pool above (or import an <code>mpool:...</code> code) to hand-pick tracks and override their usages.</div>
          )}
        </div>
      )}
    </div>
  );
}
