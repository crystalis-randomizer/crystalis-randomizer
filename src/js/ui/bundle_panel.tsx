import { useState } from 'preact/hooks';
import { Config, ConfigGenerator } from '../config';
import {
  packCryrBundle,
  summarizeCryrBundle,
  unpackCryrBundle,
  UnpackedCryrBundle,
  verifyRevealPassword,
} from './bundle';
import {
  CuratedPool,
  importMusicLibrary,
  savePool,
  saveSpriteAsset,
  StoredSprite,
} from './assets';
import { base64UrlToBytes, bytesToBase64Url, cloneGenerator } from './presets';

export type ImportedOptionsMode = 'ignore' | 'session' | 'save';

export interface BundlePanelProps {
  currentGen: ConfigGenerator;
  currentName: string;
  currentSeed: string;
  musicPools: CuratedPool[];
  customSprites: StoredSprite[];
  onApplyImportedConfig: (gen: ConfigGenerator, name: string, seed?: string, hidden?: boolean) => void;
  onApplyImportedOptions: (opts: Config.OptionsGenerator, mode: ImportedOptionsMode) => void;
  onAssetsChanged: (activatePoolId?: string, selectSpriteName?: string) => Promise<void>;
}

function downloadBytes(bytes: Uint8Array, filename: string): void {
  const blob = new Blob([bytes as BlobPart], {type: 'application/octet-stream'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function BundlePanel({
  currentGen,
  currentName,
  currentSeed,
  musicPools,
  customSprites,
  onApplyImportedConfig,
  onApplyImportedOptions,
  onAssetsChanged,
}: BundlePanelProps) {
  const [expName, setExpName] = useState('');
  const [expIncludeConfig, setExpIncludeConfig] = useState(true);
  const [expIncludeSeed, setExpIncludeSeed] = useState(false);
  const [expIncludeOptions, setExpIncludeOptions] = useState(false);
  const [expHidden, setExpHidden] = useState(false);
  const [expPassword, setExpPassword] = useState('');
  const [expPoolIds, setExpPoolIds] = useState<string[]>([]);
  const [expSpriteIds, setExpSpriteIds] = useState<string[]>([]);
  const [expStatus, setExpStatus] = useState('');

  const [pending, setPending] = useState<UnpackedCryrBundle | null>(null);
  const [impApplyConfig, setImpApplyConfig] = useState(true);
  const [impOptionsMode, setImpOptionsMode] = useState<ImportedOptionsMode>('ignore');
  const [impPoolIdxs, setImpPoolIdxs] = useState<number[]>([]);
  const [impMusicIds, setImpMusicIds] = useState<string[]>([]);
  const [impSpriteIds, setImpSpriteIds] = useState<string[]>([]);
  const [impStatus, setImpStatus] = useState('');
  const [impError, setImpError] = useState('');

  const [inspBundle, setInspBundle] = useState<UnpackedCryrBundle | null>(null);
  const [inspPass, setInspPass] = useState('');
  const [inspJson, setInspJson] = useState('');
  const [inspError, setInspError] = useState('');

  const toggleStr = (list: string[], id: string, checked: boolean) =>
    checked ? [...new Set([...list, id])] : list.filter(x => x !== id);
  const toggleNum = (list: number[], idx: number, checked: boolean) =>
    checked ? [...new Set([...list, idx])] : list.filter(x => x !== idx);

  const handleExport = async () => {
    setExpStatus('');
    try {
      const name = expName.trim() || currentName || 'crystalis-pack';
      const seedGen = cloneGenerator(currentGen);
      const optsGen = seedGen.options;
      seedGen.options = undefined;
      if (expHidden) seedGen.hideConfig = true;

      const selectedPools = musicPools
        .filter(p => expPoolIds.includes(p.id))
        .map(p => ({name: p.name, description: p.description, entries: p.entries}));
      const selectedSprites = customSprites
        .filter(s => expSpriteIds.includes(s.id))
        .map(s => ({id: s.id, name: s.name, nss: s.text}));

      const bytes = await packCryrBundle(
        {
          version: 1,
          name,
          seed: expIncludeSeed ? currentSeed : undefined,
          config: expIncludeConfig ? bytesToBase64Url(seedGen.toBinary()) : undefined,
          options: expIncludeOptions && optsGen ? bytesToBase64Url(optsGen.toBinary()) : undefined,
          curatedPools: selectedPools.length ? selectedPools : undefined,
          sprites: selectedSprites.length ? selectedSprites : undefined,
        },
        {
          hidden: expHidden,
          obfuscate: expHidden,
          revealPassword: expHidden && expPassword.trim() ? expPassword.trim() : undefined,
        },
      );
      const safeFile = name.replace(/[^a-zA-Z0-9._-]+/g, '_') + '.cryr';
      downloadBytes(bytes, safeFile);
      setExpStatus(`Exported ${safeFile} (${(bytes.length / 1024).toFixed(1)} KB).`);
    } catch (e: any) {
      setExpStatus(`Export failed: ${e?.message || e}`);
    }
  };

  const handleImportFile = async (file: File | undefined) => {
    if (!file) return;
    setImpError('');
    setImpStatus('');
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const unpacked = await unpackCryrBundle(bytes);
      setPending(unpacked);
      setImpApplyConfig(Boolean(unpacked.payload.config));
      setImpOptionsMode('ignore');
      setImpPoolIdxs((unpacked.payload.curatedPools || []).map((_, i) => i));
      setImpMusicIds((unpacked.payload.musicPacks || []).map(p => p.id));
      setImpSpriteIds((unpacked.payload.sprites || []).map(s => s.id));
    } catch (e: any) {
      setPending(null);
      setImpError(`Failed to open .cryr bundle: ${e?.message || e}`);
    }
  };

  const handleApplyImport = async () => {
    if (!pending) return;
    setImpError('');
    try {
      const p = pending.payload;
      if (impApplyConfig && p.config) {
        const g = ConfigGenerator.fromBinary(base64UrlToBytes(p.config));
        if (pending.hidden) g.hideConfig = true;
        onApplyImportedConfig(g, p.name || 'Imported Pack', p.seed, pending.hidden);
      }
      if (p.options && impOptionsMode !== 'ignore') {
        const opts = Config.OptionsGenerator.fromBinary(base64UrlToBytes(p.options));
        onApplyImportedOptions(opts, impOptionsMode);
      }
      let firstPoolId: string | undefined;
      for (let i = 0; i < (p.curatedPools || []).length; i++) {
        if (!impPoolIdxs.includes(i)) continue;
        const cp = p.curatedPools![i];
        const now = Date.now();
        const saved = await savePool({
          id: `pool-${now}-${i}`,
          name: cp.name,
          description: cp.description,
          entries: cp.entries,
          createdAt: now,
          updatedAt: now,
        });
        if (!firstPoolId) firstPoolId = saved.id;
      }
      for (const mp of p.musicPacks || []) {
        if (!impMusicIds.includes(mp.id)) continue;
        await importMusicLibrary(mp.name, mp.json5);
      }
      let firstSpriteName: string | undefined;
      for (const sp of p.sprites || []) {
        if (!impSpriteIds.includes(sp.id)) continue;
        await saveSpriteAsset(sp.name, sp.nss);
        if (!firstSpriteName) firstSpriteName = sp.name;
      }
      if (firstPoolId || firstSpriteName || impMusicIds.length > 0) {
        await onAssetsChanged(firstPoolId, firstSpriteName);
      }
      setImpStatus(`Imported '${p.name || 'Pack'}' successfully.`);
      setPending(null);
    } catch (e: any) {
      setImpError(`Import failed: ${e?.message || e}`);
    }
  };

  const handleInspectFile = async (file: File | undefined) => {
    if (!file) return;
    setInspError('');
    setInspJson('');
    setInspPass('');
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const unpacked = await unpackCryrBundle(bytes);
      setInspBundle(unpacked);
      if (!unpacked.hidden) {
        setInspJson(JSON.stringify(unpacked.payload, null, 2));
      }
    } catch (e: any) {
      setInspBundle(null);
      setInspError(`Inspect failed: ${e?.message || e}`);
    }
  };

  const handleUnlockInspect = async () => {
    if (!inspBundle) return;
    setInspError('');
    const ok = await verifyRevealPassword(inspBundle, inspPass);
    if (!ok) {
      setInspError('Incorrect reveal password (or bundle has no reveal password set).');
      return;
    }
    setInspJson(JSON.stringify(inspBundle.payload, null, 2));
  };

  const handleRepackJson = async () => {
    setInspError('');
    try {
      const payload = JSON.parse(inspJson);
      const bytes = await packCryrBundle(payload, {
        hidden: Boolean(inspBundle?.hidden),
        obfuscate: Boolean(inspBundle?.obfuscated),
      });
      downloadBytes(bytes, `${(payload.name || 'repacked').replace(/[^a-zA-Z0-9._-]+/g, '_')}.cryr`);
    } catch (e: any) {
      setInspError(`Repack failed: ${e?.message || e}`);
    }
  };

  const pendingSummary = pending ? summarizeCryrBundle(pending) : null;

  return (
    <div style="margin-top: 18px;">
      <h3>Shareable Pack Bundles (<code>.cryr</code>)</h3>
      <div class="panel" style="display:flex; flex-direction:column; gap:10px;">
        <div class="muted">
          Bundle any combination of config, optional preferences, curated music pools (by hash), and custom sprites into one compact binary file.
        </div>

        <div class="row" style="flex-wrap:wrap; gap:8px;">
          <input
            type="text"
            size={22}
            placeholder={currentName || 'Pack name...'}
            value={expName}
            onInput={(e: any) => setExpName(String(e.currentTarget.value))}
          />
          <label style="cursor:pointer; display:flex; align-items:center;">
            <input type="checkbox" checked={expIncludeConfig} onChange={(e: any) => setExpIncludeConfig(Boolean(e.currentTarget.checked))} />
            <span>Config</span>
          </label>
          <label style="cursor:pointer; display:flex; align-items:center;">
            <input type="checkbox" checked={expIncludeSeed} onChange={(e: any) => setExpIncludeSeed(Boolean(e.currentTarget.checked))} />
            <span>Seed</span>
          </label>
          <label style="cursor:pointer; display:flex; align-items:center;">
            <input type="checkbox" checked={expIncludeOptions} onChange={(e: any) => setExpIncludeOptions(Boolean(e.currentTarget.checked))} />
            <span>My Fun/QoL options</span>
          </label>
          <label style="cursor:pointer; display:flex; align-items:center;">
            <input type="checkbox" checked={expHidden} onChange={(e: any) => setExpHidden(Boolean(e.currentTarget.checked))} />
            <span>Hide / Obfuscate</span>
          </label>
          {expHidden && (
            <input
              type="password"
              size={16}
              placeholder="Optional reveal password"
              value={expPassword}
              onInput={(e: any) => setExpPassword(String(e.currentTarget.value))}
            />
          )}
        </div>

        {(musicPools.length > 0 || customSprites.length > 0) && (
          <div class="row" style="flex-wrap:wrap; gap:10px;">
            {musicPools.map(mp => (
              <label key={mp.id} style="cursor:pointer; display:flex; align-items:center;">
                <input
                  type="checkbox"
                  checked={expPoolIds.includes(mp.id)}
                  onChange={(e: any) => setExpPoolIds(toggleStr(expPoolIds, mp.id, Boolean(e.currentTarget.checked)))}
                />
                <span>🎵 Pool: {mp.name} ({mp.entries.length})</span>
              </label>
            ))}
            {customSprites.map(sp => (
              <label key={sp.id} style="cursor:pointer; display:flex; align-items:center;">
                <input
                  type="checkbox"
                  checked={expSpriteIds.includes(sp.id)}
                  onChange={(e: any) => setExpSpriteIds(toggleStr(expSpriteIds, sp.id, Boolean(e.currentTarget.checked)))}
                />
                <span>🎨 {sp.name}</span>
              </label>
            ))}
          </div>
        )}

        <div class="row" style="gap:10px;">
          <button type="button" class="primary" onClick={handleExport}>
            Download .cryr Bundle
          </button>
          <label class="muted">
            Import <code>.cryr</code>:{' '}
            <input
              type="file"
              accept=".cryr"
              onChange={(e: any) => {
                handleImportFile(e.currentTarget.files?.[0]);
                e.currentTarget.value = '';
              }}
            />
          </label>
          {expStatus && <span class="ok">{expStatus}</span>}
          {impStatus && <span class="ok">{impStatus}</span>}
          {impError && <span class="warn">{impError}</span>}
        </div>

        {pending && pendingSummary && (
          <div style="border:1px solid #486; padding:10px; background:#121b22;">
            <div style="font-weight:bold; margin-bottom:6px;">
              Ready to Import: {pendingSummary.name}
              {pendingSummary.hidden && ' 🔒 (Hidden Config)'}
            </div>
            <div style="display:flex; flex-direction:column; gap:6px;">
              {pendingSummary.hasConfig && (
                <label style="cursor:pointer; display:flex; align-items:center;">
                  <input type="checkbox" checked={impApplyConfig} onChange={(e: any) => setImpApplyConfig(Boolean(e.currentTarget.checked))} />
                  <span>Load Config{pending.payload.seed ? ` (seed: ${pending.payload.seed})` : ''}</span>
                </label>
              )}
              {pendingSummary.hasOptions && (
                <div class="row" style="gap:8px; align-items:center;">
                  <span>Included Fun/QoL options:</span>
                  <select
                    value={impOptionsMode}
                    onChange={(e: any) => setImpOptionsMode(e.currentTarget.value as ImportedOptionsMode)}
                  >
                    <option value="ignore">Keep my defaults</option>
                    <option value="session">Apply for this session only</option>
                    <option value="save">Save as my defaults</option>
                  </select>
                </div>
              )}
              {(pending.payload.curatedPools || []).map((cp, i) => (
                <label key={i} style="cursor:pointer; display:flex; align-items:center;">
                  <input
                    type="checkbox"
                    checked={impPoolIdxs.includes(i)}
                    onChange={(e: any) => setImpPoolIdxs(toggleNum(impPoolIdxs, i, Boolean(e.currentTarget.checked)))}
                  />
                  <span>Save &amp; activate curated music pool: <strong>{cp.name}</strong> ({cp.entries.length} tracks)</span>
                </label>
              ))}
              {(pending.payload.musicPacks || []).map(mp => (
                <label key={mp.id} style="cursor:pointer; display:flex; align-items:center;">
                  <input
                    type="checkbox"
                    checked={impMusicIds.includes(mp.id)}
                    onChange={(e: any) => setImpMusicIds(toggleStr(impMusicIds, mp.id, Boolean(e.currentTarget.checked)))}
                  />
                  <span>Merge music library: <strong>{mp.name}</strong></span>
                </label>
              ))}
              {(pending.payload.sprites || []).map(sp => (
                <label key={sp.id} style="cursor:pointer; display:flex; align-items:center;">
                  <input
                    type="checkbox"
                    checked={impSpriteIds.includes(sp.id)}
                    onChange={(e: any) => setImpSpriteIds(toggleStr(impSpriteIds, sp.id, Boolean(e.currentTarget.checked)))}
                  />
                  <span>Save &amp; select custom sprite: <strong>{sp.name}</strong></span>
                </label>
              ))}
            </div>
            <div class="row" style="margin-top:8px; gap:8px;">
              <button type="button" class="primary" onClick={handleApplyImport}>Apply Selected</button>
              <button type="button" onClick={() => setPending(null)}>Cancel</button>
            </div>
          </div>
        )}

        <details>
          <summary style="cursor:pointer;" class="muted">Pack / Unpack Inspector (.cryr ⇄ JSON)</summary>
          <div style="margin-top:8px; display:flex; flex-direction:column; gap:6px;">
            <label class="muted">
              Open <code>.cryr</code> to inspect:{' '}
              <input
                type="file"
                accept=".cryr"
                onChange={(e: any) => {
                  handleInspectFile(e.currentTarget.files?.[0]);
                  e.currentTarget.value = '';
                }}
              />
            </label>
            {inspBundle && inspBundle.hidden && !inspJson && (
              <div class="row" style="gap:6px;">
                <input
                  type="password"
                  size={20}
                  placeholder="Enter author reveal password..."
                  value={inspPass}
                  onInput={(e: any) => setInspPass(String(e.currentTarget.value))}
                />
                <button type="button" onClick={handleUnlockInspect}>Reveal JSON</button>
              </div>
            )}
            {inspError && <div class="warn">{inspError}</div>}
            {inspJson && (
              <>
                <textarea
                  rows={8}
                  style="width:100%; font-family:monospace; font-size:12px;"
                  value={inspJson}
                  onInput={(e: any) => setInspJson(String(e.currentTarget.value))}
                />
                <div class="row">
                  <button type="button" onClick={handleRepackJson}>Repack JSON → .cryr</button>
                </div>
              </>
            )}
          </div>
        </details>
      </div>
    </div>
  );
}
