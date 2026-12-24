import { useState } from 'preact/hooks';
import {
  CustomMusicPrefs,
  deleteAsset,
  importMusicLibraryFromUrl,
  saveMusicLibraryAsset,
  StoredAsset,
} from './assets';

export interface MusicPanelProps {
  prefs: CustomMusicPrefs;
  packs: StoredAsset[];
  lastMusicLog: string;
  onChangePrefs: (next: CustomMusicPrefs) => void;
  onReloadPacks: () => Promise<void>;
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function MusicPanel({
  prefs,
  packs,
  lastMusicLog,
  onChangePrefs,
  onReloadPacks,
}: MusicPanelProps) {
  const [urlInput, setUrlInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');

  const update = (patch: Partial<CustomMusicPrefs>) => {
    onChangePrefs({...prefs, ...patch});
  };

  const togglePack = (id: string, checked: boolean) => {
    const nextIds = checked
      ? [...new Set([...prefs.enabledPackIds, id])]
      : prefs.enabledPackIds.filter(x => x !== id);
    update({enabledPackIds: nextIds});
  };

  const handleFileUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setBusy(true);
    setError('');
    setStatus('');
    try {
      const addedIds: string[] = [];
      let totalTracks = 0;
      for (const file of Array.from(files)) {
        const isBin = /\.bin$/i.test(file.name);
        const content = isBin ? new Uint8Array(await file.arrayBuffer()) : await file.text();
        const saved = await saveMusicLibraryAsset(file.name, content);
        addedIds.push(saved.id);
        totalTracks += saved.trackCount ?? 0;
      }
      await onReloadPacks();
      update({
        enabled: true,
        enabledPackIds: [...new Set([...prefs.enabledPackIds, ...addedIds])],
      });
      setStatus(`Imported ${files.length} library file(s) (${totalTracks} tracks).`);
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
      const saved = await importMusicLibraryFromUrl(trimmed);
      await onReloadPacks();
      update({
        enabled: true,
        enabledPackIds: [...new Set([...prefs.enabledPackIds, saved.id])],
      });
      setUrlInput('');
      setStatus(`Imported '${saved.name}' (${saved.trackCount ?? 0} tracks).`);
    } catch (e: any) {
      setError(`URL import failed: ${e?.message || e}`);
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (pack: StoredAsset) => {
    await deleteAsset(pack.id);
    await onReloadPacks();
    update({enabledPackIds: prefs.enabledPackIds.filter(x => x !== pack.id)});
  };

  return (
    <div style="margin-top: 18px;">
      <h3>Custom Music (FamiTracker)</h3>
      <div class="panel">
        <div class="row" style="flex-wrap:wrap; gap:12px;">
          <label style="cursor:pointer; display:flex; align-items:center;">
            <input
              type="checkbox"
              checked={prefs.enabled}
              onChange={(e: any) => update({enabled: Boolean(e.currentTarget.checked)})}
            />
            <span><strong>Enable Custom Music Engine</strong></span>
          </label>
          <span class="muted">Non-seed-affecting (stored in IndexedDB; does not alter race CRC)</span>
        </div>

        {prefs.enabled && (
          <div style="margin-top: 10px; display:flex; flex-direction:column; gap:8px;">
            <div class="row" style="flex-wrap:wrap; gap:12px;">
              <label style="cursor:pointer; display:flex; align-items:center;">
                <input
                  type="checkbox"
                  checked={prefs.includeBuiltin}
                  onChange={(e: any) => update({includeBuiltin: Boolean(e.currentTarget.checked)})}
                />
                <span>Include Built-in Tracks</span>
              </label>
              <label style="cursor:pointer; display:flex; align-items:center;">
                <input
                  type="checkbox"
                  checked={prefs.includeDiverse}
                  onChange={(e: any) => update({includeDiverse: Boolean(e.currentTarget.checked)})}
                />
                <span>Include Diverse Tracks</span>
              </label>
              <label style="cursor:pointer; display:flex; align-items:center;">
                <input
                  type="checkbox"
                  checked={prefs.includeUnsafe}
                  onChange={(e: any) => update({includeUnsafe: Boolean(e.currentTarget.checked)})}
                />
                <span>Include Unsafe (non-streaming-safe)</span>
              </label>
              <label style="cursor:pointer; display:flex; align-items:center;">
                <input
                  type="checkbox"
                  checked={prefs.randomizeShyron}
                  onChange={(e: any) => update({randomizeShyron: Boolean(e.currentTarget.checked)})}
                />
                <span>Randomize Shyron (as one town)</span>
              </label>
            </div>

            <div class="row" style="gap:8px; align-items:center;">
              <label class="muted">Music Seed (optional):</label>
              <input
                type="text"
                size={14}
                placeholder="Same as main seed"
                value={prefs.musicSeed}
                onInput={(e: any) => update({musicSeed: String(e.currentTarget.value)})}
              />
            </div>
          </div>
        )}

        <div style="margin-top: 12px; border-top: 1px solid #334; padding-top: 10px;">
          <div style="font-weight:bold; margin-bottom:6px;">
            Saved Music Libraries ({packs.length})
          </div>
          {packs.length === 0 ? (
            <p class="muted" style="margin:4px 0;">
              No custom music libraries saved yet. Import a JSON5/JSON library (e.g. StandardLibrary.json5) or Dn-FamiTracker <code>.bin</code> file below.
            </p>
          ) : (
            <div style="display:flex; flex-direction:column; gap:4px; margin-bottom:8px;">
              {packs.map(pack => {
                const active = prefs.enabledPackIds.includes(pack.id);
                return (
                  <div
                    key={pack.id}
                    class="row"
                    style="justify-content:space-between; padding:4px 6px; background:#141824; border:1px solid #2c354c;"
                  >
                    <label style="cursor:pointer; display:flex; align-items:center; gap:6px;">
                      <input
                        type="checkbox"
                        checked={active}
                        onChange={(e: any) => togglePack(pack.id, Boolean(e.currentTarget.checked))}
                      />
                      <span>{pack.name}</span>
                      <span class="muted">
                        ({pack.trackCount ?? '?'} tracks · {formatBytes(pack.size)})
                      </span>
                    </label>
                    <button
                      type="button"
                      onClick={() => handleDelete(pack)}
                      title="Delete library from IndexedDB"
                    >
                      ✕
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          <div class="row" style="flex-wrap:wrap; gap:8px; margin-top:6px;">
            <label class="muted">
              Upload <code>.json5</code> / <code>.json</code> / <code>.bin</code>:{' '}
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
          </div>
          <div class="row" style="gap:6px; margin-top:6px;">
            <input
              type="text"
              size={38}
              placeholder="Or import library from URL (https://.../StandardLibrary.json5)"
              value={urlInput}
              disabled={busy}
              onInput={(e: any) => setUrlInput(String(e.currentTarget.value))}
            />
            <button type="button" disabled={busy || !urlInput.trim()} onClick={handleUrlImport}>
              {busy ? 'Loading...' : 'Import URL'}
            </button>
          </div>
          {status && <div class="ok" style="margin-top:6px;">{status}</div>}
          {error && <div class="warn" style="margin-top:6px;">{error}</div>}
        </div>

        {lastMusicLog && (
          <details style="margin-top:10px;">
            <summary style="cursor:pointer;">Last Generated Music Tracklist</summary>
            <pre class="code-box" style="max-height:220px; margin-top:6px;">{lastMusicLog}</pre>
          </details>
        )}
      </div>
    </div>
  );
}
