import {render} from 'preact';
import {useEffect, useMemo, useState} from 'preact/hooks';
import {CharacterSet, parseNssFile, Sprite} from './characters';
import {Config, ConfigGenerator} from './config';
import {FieldInfo, MessageType, Script} from './config/runtime';
import {ScriptEvaluator} from './config/script';
import {crc32} from './crc32';
import {FlagSet} from './flagset';
import * as patch from './patch';
import {Random} from './random';
import {EXPECTED_CRC32S} from './rom';
import {FieldControl, FieldDoc, formatFieldValue, getFieldDefault} from './ui/controls';
import {
  base64UrlToBytes,
  bytesToBase64Url,
  cloneGenerator,
  configVerificationHash,
  decodeGeneratorFromHash,
  deleteCommunityPreset,
  encodeGeneratorUrl,
  formatFieldName,
  getBuiltinPresets,
  loadSavedPresets,
  saveCommunityPreset,
  SavedPreset,
} from './ui/presets';
import {SpoilerData, SpoilerView} from './ui/spoiler';
import * as version from './version';

type SectionKey =
  | 'placement' | 'items' | 'maps' | 'triggers' | 'enemies' | 'towns' | 'glitches'
  | 'quality' | 'fun' | 'accessibility' | 'debug';

type TabId = 'play' | 'presets' | 'summary' | SectionKey | 'scripts' | 'about';

const SEED_SECTIONS: Array<{id: SectionKey; label: string}> = [
  {id: 'placement', label: 'Placement'},
  {id: 'items', label: 'Items'},
  {id: 'maps', label: 'Maps'},
  {id: 'triggers', label: 'Triggers'},
  {id: 'enemies', label: 'Enemies'},
  {id: 'towns', label: 'Towns'},
  {id: 'glitches', label: 'Glitches'},
  {id: 'debug', label: 'Debug'},
];

const OPTION_SECTIONS: Array<{id: SectionKey; label: string; isOptions?: boolean}> = [
  {id: 'quality', label: 'Quality', isOptions: true},
  {id: 'fun', label: 'Fun & Sprites', isOptions: true},
  {id: 'accessibility', label: 'Accessibility', isOptions: true},
];

const OPTIONS_KEYS = new Set<SectionKey>(['quality', 'fun', 'accessibility']);

function getSectionDescriptor(key: SectionKey): MessageType<any, any> {
  const parent = OPTIONS_KEYS.has(key) ? Config.Options.descriptor : Config.descriptor;
  const field = parent.fieldsByCanonicalizedName.get(key.toLowerCase());
  if (!field || !(field.type instanceof MessageType)) {
    throw new Error(`Missing section descriptor for ${key}`);
  }
  return field.type;
}

function listScalarFields(desc: MessageType<any, any>, includeUnimplemented = false): FieldInfo<any, any>[] {
  const out: FieldInfo<any, any>[] = [];
  for (const f of desc.fieldsById.values()) {
    if (f.type instanceof MessageType) continue;
    if (f.name === 'scripts' || f.name === 'presets') continue;
    if ((f as any).rule === 'repeated') continue;
    if (!includeUnimplemented && f.options.unimplemented) continue;
    out.push(f);
  }
  return out;
}

function downloadBytes(data: Uint8Array, filename: string): void {
  const blob = new Blob([data], {type: 'application/octet-stream'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function loadCachedRom(): {name: string; bytes: Uint8Array} | null {
  try {
    const name = window.localStorage.getItem('name');
    const data = window.localStorage.getItem('rom');
    if (!name || !data) return null;
    const bytes = new Uint8Array(data.length);
    for (let i = 0; i < data.length; i++) bytes[i] = data.charCodeAt(i);
    return {name, bytes};
  } catch {
    return null;
  }
}

function cacheRom(name: string, bytes: Uint8Array): void {
  try {
    let str = '';
    for (let i = 0; i < bytes.length; i++) str += String.fromCharCode(bytes[i]);
    window.localStorage.setItem('rom', str);
    window.localStorage.setItem('name', name);
  } catch {
    // Ignore quota errors
  }
}

function randomHexSeed(): string {
  return Math.floor(Math.random() * 0x100000000).toString(16).padStart(8, '0');
}

function App() {
  const builtins = useMemo(() => getBuiltinPresets(), []);

  // Initialize from URL hash if present, else @Standard.
  const initial = useMemo(() => {
    try {
      const fromHash = decodeGeneratorFromHash(window.location.hash);
      if (fromHash.gen) {
        return {
          gen: fromHash.gen,
          presetName: fromHash.name || (fromHash.flags ? `Flags (${fromHash.flags})` : 'Imported'),
          baseFlags: fromHash.flags || '@Standard',
          seed: fromHash.seed || randomHexSeed(),
          race: Boolean(fromHash.race || fromHash.gen.race),
        };
      }
    } catch (e) {
      console.error('Failed to decode URL hash:', e);
    }
    const std = builtins.find(b => b.id === 'Standard') ?? builtins[0];
    return {
      gen: std.makeGenerator(),
      presetName: std.name,
      baseFlags: std.flagString,
      seed: randomHexSeed(),
      race: false,
    };
  }, [builtins]);

  const [tab, setTab] = useState<TabId>('play');
  const [gen, setGen] = useState<ConfigGenerator>(initial.gen);
  const [presetName, setPresetName] = useState<string>(initial.presetName);
  const [baseFlags, setBaseFlags] = useState<string>(initial.baseFlags);
  const [seed, setSeed] = useState<string>(initial.seed);
  const [race, setRace] = useState<boolean>(initial.race);
  const [savedPresets, setSavedPresets] = useState<SavedPreset[]>(() => loadSavedPresets());

  // ROM & Sprite state
  const [rom, setRom] = useState<{name: string; bytes: Uint8Array} | null>(() => loadCachedRom());
  const [romWarn, setRomWarn] = useState<string>('');
  const [sprites, setSprites] = useState<Array<{id: string; name: string; thumb?: string}>>([]);
  const [selectedSprite, setSelectedSprite] = useState<string>(
      () => window.localStorage.getItem('simea-replacement') || 'Simea');

  // Shuffle / progress / spoiler state
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{done: number; total: number}>({done: 0, total: 0});
  const [statusMsg, setStatusMsg] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [spoiler, setSpoiler] = useState<SpoilerData | null>(null);
  const [lastCrc, setLastCrc] = useState<string>('');

  // Preset sharing UI state
  const [shareName, setShareName] = useState<string>('');
  const [shareHidden, setShareHidden] = useState<boolean>(false);
  const [shareOut, setShareOut] = useState<string>('');
  const [importInput, setImportInput] = useState<string>('');
  const [importName, setImportName] = useState<string>('');
  const [importStatus, setImportStatus] = useState<string>('');

  // Script preview & UI help state
  const [previewSeed, setPreviewSeed] = useState<string>('1');
  const [showUnimplemented, setShowUnimplemented] = useState<boolean>(false);
  const [hoveredDoc, setHoveredDoc] = useState<FieldDoc | null>(null);

  const isHidden = Boolean(gen.hideConfig);
  const verifyHash = useMemo(() => configVerificationHash(gen), [gen]);

  // Load available player sprites (parity with main.js)
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const set = CharacterSet.get('simea');
        const list: Array<{id: string; name: string; thumb?: string}> = [];
        for (const id of set.list()) {
          const sp = await set.get(id);
          list.push({id, name: sp?.name || id, thumb: sp?.thumbnail});
        }
        if (alive) setSprites(list);
      } catch {
        if (alive) setSprites([{id: 'Simea', name: 'Simea'}, {id: 'Mesia', name: 'Mesia'}]);
      }
    })();
    return () => { alive = false; };
  }, []);

  const updateGen = (mutator: (draft: ConfigGenerator) => void) => {
    const next = cloneGenerator(gen);
    mutator(next);
    setGen(next);
  };

  const getSectionObj = (g: ConfigGenerator, key: SectionKey): Record<string, unknown> => {
    if (OPTIONS_KEYS.has(key)) {
      const opts = g.options as unknown as Record<string, Record<string, unknown> | undefined> | undefined;
      return opts?.[key] || {};
    }
    const rec = g as unknown as Record<string, Record<string, unknown> | undefined>;
    return rec[key] || {};
  };

  const setFieldValue = (key: SectionKey, fieldName: string, val: unknown) => {
    updateGen(draft => {
      const desc = getSectionDescriptor(key);
      let container: Record<string, Record<string, unknown> | undefined>;
      if (OPTIONS_KEYS.has(key)) {
        if (!draft.options) draft.options = new Config.OptionsGenerator();
        container = draft.options as unknown as Record<string, Record<string, unknown> | undefined>;
      } else {
        container = draft as unknown as Record<string, Record<string, unknown> | undefined>;
      }
      if (!container[key]) container[key] = new desc.generatorCtor();
      if (val === undefined) {
        delete container[key]![fieldName];
      } else {
        container[key]![fieldName] = val;
      }
    });
  };

  // Count non-default fields per section for sidebar badges
  const sectionCounts = useMemo(() => {
    const map = new Map<SectionKey, {changed: number; random: number}>();
    if (isHidden) return map;
    for (const s of [...SEED_SECTIONS, ...OPTION_SECTIONS]) {
      const obj = getSectionObj(gen, s.id);
      let changed = 0;
      let random = 0;
      for (const f of listScalarFields(getSectionDescriptor(s.id))) {
        const v = obj[f.name];
        if (v instanceof Script) {
          random++;
        } else if (v !== undefined && v !== getFieldDefault(f)) {
          changed++;
        }
      }
      map.set(s.id, {changed, random});
    }
    return map;
  }, [gen, isHidden]);

  const handleRomFile = async (file: File) => {
    const buf = new Uint8Array(await file.arrayBuffer());
    const c = crc32(buf);
    setRomWarn(EXPECTED_CRC32S.has(c)
        ? ''
        : `Warning: unrecognized ROM CRC (${c.toString(16)}). Expected vanilla Crystalis NES or SNK 40th ROM.`);
    setRom({name: file.name, bytes: buf});
    cacheRom(file.name, buf);
  };

  const handleSpriteUpload = async (file: File) => {
    try {
      const text = await file.text();
      const name = file.name.replace(/\.nss$/i, '');
      const sp = await Sprite.init(name, 'simea', await parseNssFile(file.name, text), 'Custom upload');
      setSprites(prev => [...prev.filter(x => x.id !== name), {id: name, name, thumb: sp.thumbnail}]);
      setSelectedSprite(name);
      window.localStorage.setItem('simea-replacement', name);
    } catch (e: any) {
      setErrorMsg(`Failed to load sprite: ${e?.message || e}`);
    }
  };

  const runShuffle = async (downloadRom: boolean) => {
    if (!rom) {
      setErrorMsg('Please select a vanilla Crystalis.nes ROM first.');
      return;
    }
    setBusy(true);
    setErrorMsg('');
    setStatusMsg(downloadRom ? 'Shuffling ROM...' : 'Generating spoiler...');
    setProgress({done: 0, total: 1});
    try {
      const runGen = cloneGenerator(gen);
      if (race) runGen.race = true;
      const flags = FlagSet.fromConfig(runGen, baseFlags);
      const parsedSeed = patch.parseSeed(seed);
      const log: {spoiler?: SpoilerData} = {};
      let spriteList: Sprite[] | undefined;
      try {
        const sp = await CharacterSet.get('simea').get(selectedSprite);
        if (sp) spriteList = [sp];
      } catch {
        // Fallback to default sprite
      }
      let tasks = 1;
      let completed = 0;
      const tracker: patch.ProgressTracker = {
        addTasks(n: number) { tasks += n; setProgress({done: completed, total: tasks}); },
        addCompleted(n: number) { completed += n; setProgress({done: completed, total: tasks}); },
      };
      const [shuffled, outCrc] = await patch.shuffle(
          rom.bytes.slice(), parsedSeed, flags, spriteList, log, tracker);
      const crcHex = outCrc.toString(16).padStart(8, '0');
      setLastCrc(crcHex);
      if (!race && log.spoiler) setSpoiler(log.spoiler);
      else setSpoiler(null);

      if (downloadRom) {
        const base = rom.name.replace(/\.nes$/i, '');
        const cleanPreset = presetName.replace(/[^A-Za-z0-9_-]/g, '');
        downloadBytes(shuffled, `${base}_${cleanPreset}_${parsedSeed.toString(16)}.nes`);
        setStatusMsg(`Generated! Output CRC: ${crcHex}`);
      } else {
        setStatusMsg(`Spoiler ready! Output CRC: ${crcHex}`);
      }
    } catch (e: any) {
      setErrorMsg(String(e?.message || e));
      setStatusMsg('');
    } finally {
      setBusy(false);
    }
  };

  const applyBuiltin = (id: string) => {
    const b = builtins.find(x => x.id === id);
    if (!b) return;
    setGen(b.makeGenerator());
    setPresetName(b.name);
    setBaseFlags(b.flagString);
    setSpoiler(null);
  };

  const applySaved = (p: SavedPreset) => {
    try {
      const loaded = ConfigGenerator.fromBinary(base64UrlToBytes(p.binary));
      setGen(loaded);
      setPresetName(p.name);
      setBaseFlags(p.baseFlags || '@Standard');
      setSpoiler(null);
    } catch (e: any) {
      setErrorMsg(`Failed to load preset: ${e?.message || e}`);
    }
  };

  const resetHiddenConfig = () => {
    if (!window.confirm('Reset the entire hidden config to @Standard?')) return;
    applyBuiltin('Standard');
  };

  const handleImportPreset = () => {
    setImportStatus('');
    const raw = importInput.trim();
    if (!raw) return;
    try {
      let importedGen: ConfigGenerator;
      let detectedName = importName.trim();
      if (raw.startsWith('{')) {
        importedGen = ConfigGenerator.fromJson(JSON.parse(raw));
      } else {
        const hashPart = raw.includes('#') ? raw.slice(raw.indexOf('#')) : `#cfg=${raw}`;
        const dec = decodeGeneratorFromHash(hashPart);
        if (!dec.gen) throw new Error('No #cfg= or #flags= found in input');
        importedGen = dec.gen;
        if (!detectedName && dec.name) detectedName = dec.name;
      }
      const hash = configVerificationHash(importedGen);
      const name = detectedName || `Community ${hash.slice(0, 4)}`;
      const saved: SavedPreset = {
        id: `${name}-${hash}`,
        name,
        binary: bytesToBase64Url(importedGen.toBinary()),
        hash,
        hidden: Boolean(importedGen.hideConfig),
        addedAt: Date.now(),
      };
      setSavedPresets(saveCommunityPreset(saved));
      setGen(importedGen);
      setPresetName(name);
      setImportInput('');
      setImportName('');
      setImportStatus(`Imported "${name}" (hash ${hash})!`);
    } catch (e: any) {
      setImportStatus(`Import error: ${e?.message || e}`);
    }
  };

  const renderSection = (key: SectionKey, title: string, isOptions = false) => {
    if (isHidden && !isOptions) {
      return (
        <div class="panel hidden-banner">
          <h3>Config Hidden ({presetName})</h3>
          <p class="muted">
            This preset has <code>hide_config</code> enabled. Individual logic flags are hidden.
            Verification hash: <strong>{verifyHash}</strong>
          </p>
          <button class="danger" onClick={resetHiddenConfig}>Reset Entire Config</button>
        </div>
      );
    }
    const desc = getSectionDescriptor(key);
    const obj = getSectionObj(gen, key);
    const implFields = listScalarFields(desc, false);
    const allFields = listScalarFields(desc, true);
    const unimplFields = allFields.filter(f => f.options.unimplemented);

    return (
      <div>
        <h2>
          <span>{title}</span>
          <span style="display:flex; align-items:center; gap:10px;">
            {isOptions && <span class="muted">Cosmetic / QoL (does not affect seed)</span>}
            {unimplFields.length > 0 && (
              <label class="muted" style="cursor:pointer; display:flex; align-items:center;">
                <input
                  type="checkbox"
                  checked={showUnimplemented}
                  onChange={(e: any) => setShowUnimplemented(Boolean(e.currentTarget.checked))}
                />
                <span>Show WIP ({unimplFields.length})</span>
              </label>
            )}
          </span>
        </h2>
        <div class="field-list">
          {implFields.map(f => (
            <FieldControl
              key={f.name}
              field={f}
              value={obj[f.name]}
              onChange={v => setFieldValue(key, f.name, v)}
              onHover={setHoveredDoc}
            />
          ))}
        </div>
        {showUnimplemented && unimplFields.length > 0 && (
          <>
            <h3>Unimplemented / Work In Progress ({unimplFields.length})</h3>
            <p class="muted" style="margin-top:0;">
              These options exist in <code>config.proto</code> but are not yet wired into the shuffle passes.
            </p>
            <div class="field-list">
              {unimplFields.map(f => (
                <FieldControl
                  key={f.name}
                  field={f}
                  value={obj[f.name]}
                  onChange={v => setFieldValue(key, f.name, v)}
                  onHover={setHoveredDoc}
                />
              ))}
            </div>
          </>
        )}
        {key === 'fun' && (
          <div style="margin-top: 16px;">
            <h3>Player Sprite</h3>
            <div class="sprite-grid">
              {sprites.map(sp => (
                <div
                  key={sp.id}
                  class={selectedSprite === sp.id ? 'sprite-card active' : 'sprite-card'}
                  onClick={() => {
                    setSelectedSprite(sp.id);
                    window.localStorage.setItem('simea-replacement', sp.id);
                  }}
                >
                  {sp.thumb && <img src={sp.thumb} alt={sp.name} />}
                  <span>{sp.name}</span>
                </div>
              ))}
            </div>
            <div class="row" style="margin-top: 8px;">
              <label class="muted">
                Upload custom .nss:{' '}
                <input
                  type="file"
                  accept=".nss"
                  onChange={(e: any) => {
                    const f = e.currentTarget.files?.[0];
                    if (f) handleSpriteUpload(f);
                  }}
                />
              </label>
            </div>
          </div>
        )}
      </div>
    );
  };

  const renderPlay = () => (
    <div>
      <h2>
        <span>Play / Generate ROM</span>
        <span class="muted">Preset: {presetName}</span>
      </h2>

      {isHidden && (
        <div class="panel hidden-banner">
          <div class="row" style="justify-content: space-between; margin: 0;">
            <span>Hidden Preset Active: <strong>{presetName}</strong> · Hash <code>{verifyHash}</code></span>
            <button class="danger mini" onClick={resetHiddenConfig}>Reset Config</button>
          </div>
        </div>
      )}

      <div class="panel">
        <div class="row">
          <span>ROM File:</span>
          <input
            type="file"
            accept=".nes"
            onChange={(e: any) => {
              const f = e.currentTarget.files?.[0];
              if (f) handleRomFile(f);
            }}
          />
          {rom && <span class="ok">Loaded: {rom.name} ({rom.bytes.length} B)</span>}
        </div>
        {romWarn && <div class="warn">{romWarn}</div>}

        <div class="row">
          <span>Seed:</span>
          <input
            type="text"
            size={16}
            value={seed}
            onInput={(e: any) => setSeed(e.currentTarget.value)}
          />
          <button type="button" onClick={() => setSeed(randomHexSeed())}>New Seed</button>
          <label style="cursor:pointer; display:flex; align-items:center;">
            <input
              type="checkbox"
              checked={race}
              onChange={(e: any) => setRace(Boolean(e.currentTarget.checked))}
            />
            <span>Race Mode (no spoiler)</span>
          </label>
        </div>

        <div class="row" style="margin-top: 10px;">
          <button
            type="button"
            class="primary"
            disabled={busy || !rom}
            onClick={() => runShuffle(true)}
          >
            {busy ? 'Working...' : 'Generate ROM'}
          </button>
          <button
            type="button"
            disabled={busy || !rom || race}
            onClick={() => runShuffle(false)}
          >
            Spoiler Only
          </button>
          <button
            type="button"
            onClick={() => {
              const url = encodeGeneratorUrl(gen, {name: presetName, seed});
              window.history.replaceState(null, '', url);
              navigator.clipboard?.writeText(url);
              setStatusMsg('Permalink copied to clipboard!');
            }}
          >
            Copy Permalink
          </button>
        </div>

        {busy && (
          <div class="progress-bar">
            <div
              class="fill"
              style={{width: `${Math.min(100, Math.round((progress.done / Math.max(1, progress.total)) * 100))}%`}}
            />
          </div>
        )}
        {statusMsg && <div class="ok">{statusMsg}</div>}
        {errorMsg && <div class="warn">{errorMsg}</div>}
        {lastCrc && (
          <div class="muted" style="margin-top: 6px;">
            Config Hash: {verifyHash} · Output ROM CRC32: {lastCrc}
          </div>
        )}
      </div>

      <SpoilerView spoiler={spoiler} race={race} />
    </div>
  );

  const renderPresets = () => (
    <div>
      <h2>
        <span>Presets & Community Modules</span>
        <span class="muted">Hash: {verifyHash}</span>
      </h2>

      <h3>Built-in Presets</h3>
      <div class="preset-grid">
        {builtins.map(b => (
          <div
            key={b.id}
            class={presetName === b.name ? 'preset-card active' : 'preset-card'}
            onClick={() => applyBuiltin(b.id)}
          >
            <div class="preset-name">{b.name}</div>
            <div class="preset-desc">{b.description || b.flagString}</div>
          </div>
        ))}
      </div>

      {savedPresets.length > 0 && (
        <>
          <h3>Saved Community Presets</h3>
          <div class="preset-grid">
            {savedPresets.map(p => (
              <div
                key={p.id}
                class={presetName === p.name ? 'preset-card active' : 'preset-card'}
                onClick={() => applySaved(p)}
              >
                <div class="preset-name">
                  {p.name} {p.hidden ? '🔒' : ''}
                </div>
                <div class="preset-desc">Hash: {p.hash}</div>
                <button
                  type="button"
                  class="danger mini"
                  onClick={(e: any) => {
                    e.stopPropagation();
                    setSavedPresets(deleteCommunityPreset(p.id));
                  }}
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
        </>
      )}

      <h3>Share Current Preset</h3>
      <div class="panel">
        <div class="row">
          <input
            type="text"
            placeholder="Preset name..."
            value={shareName}
            onInput={(e: any) => setShareName(e.currentTarget.value)}
          />
          <label style="cursor:pointer; display:flex; align-items:center;">
            <input
              type="checkbox"
              checked={shareHidden}
              onChange={(e: any) => setShareHidden(Boolean(e.currentTarget.checked))}
            />
            <span>Hide flags (mystery / plando lock)</span>
          </label>
          <button
            type="button"
            class="primary"
            onClick={() => {
              const url = encodeGeneratorUrl(gen, {
                name: shareName || presetName,
                hide: shareHidden,
              });
              setShareOut(url);
              navigator.clipboard?.writeText(url);
            }}
          >
            Create Share URL
          </button>
          <button
            type="button"
            onClick={() => setShareOut(JSON.stringify(gen.toJson(), null, 2))}
          >
            Export JSON
          </button>
        </div>
        {shareOut && (
          <textarea
            rows={3}
            style="width:100%;"
            readOnly
            value={shareOut}
          />
        )}
      </div>

      <h3>Import Preset / Module</h3>
      <div class="panel">
        <div class="row">
          <input
            type="text"
            placeholder="Optional label..."
            value={importName}
            onInput={(e: any) => setImportName(e.currentTarget.value)}
          />
          <button type="button" class="primary" onClick={handleImportPreset}>
            Import & Save
          </button>
        </div>
        <textarea
          rows={3}
          style="width:100%;"
          placeholder="Paste a share URL (#cfg=...), base64 string, or Config JSON..."
          value={importInput}
          onInput={(e: any) => setImportInput(e.currentTarget.value)}
        />
        {importStatus && <div class="ok" style="margin-top:6px;">{importStatus}</div>}
      </div>
    </div>
  );

  const renderSummary = () => {
    if (isHidden) {
      return (
        <div class="panel hidden-banner">
          <h3>Summary Redacted</h3>
          <p class="muted">
            Hidden preset <strong>{presetName}</strong> · Verification hash: <strong>{verifyHash}</strong>
          </p>
          <button class="danger" onClick={resetHiddenConfig}>Reset Config</button>
        </div>
      );
    }
    const diffs: Array<{section: string; field: string; val: string; kind: string}> = [];
    for (const s of [...SEED_SECTIONS, ...OPTION_SECTIONS]) {
      const obj = getSectionObj(gen, s.id);
      for (const f of listScalarFields(getSectionDescriptor(s.id), true)) {
        const v = obj[f.name];
        if (v === undefined) continue;
        const formatted = formatFieldValue(f, v);
        if (v instanceof Script) {
          diffs.push({section: s.label, field: formatFieldName(f.name), val: formatted, kind: 'changed-rand'});
        } else if (v !== getFieldDefault(f)) {
          diffs.push({section: s.label, field: formatFieldName(f.name), val: formatted, kind: v === false ? 'changed-off' : 'changed-on'});
        }
      }
    }
    return (
      <div>
        <h2>
          <span>Summary of Active Settings</span>
          <span class="muted">{diffs.length} overrides · Hash {verifyHash}</span>
        </h2>
        {diffs.length === 0 ? (
          <p class="muted">All fields are at their defaults.</p>
        ) : (
          <div class="field-list">
            {diffs.map((d, i) => (
              <div class={`field-row ${d.kind}`} key={i}>
                <div class="field-label">[{d.section}] {d.field}</div>
                <div class="field-control">{d.val}</div>
                <div />
              </div>
            ))}
          </div>
        )}
      </div>
    );
  };

  const renderScripts = () => {
    if (isHidden) {
      return (
        <div class="panel hidden-banner">
          <h3>Scripts Hidden</h3>
          <p class="muted">Scripts are redacted while <code>hide_config</code> is active.</p>
        </div>
      );
    }
    const scriptsText = (gen.scripts || []).join('\n');
    let previewJson = '';
    let previewErr = '';
    try {
      const resolved = gen.generate(new ScriptEvaluator(new Random(patch.parseSeed(previewSeed))));
      previewJson = JSON.stringify(resolved.toJson(), null, 2);
    } catch (e: any) {
      previewErr = String(e?.message || e);
    }
    return (
      <div>
        <h2>
          <span>Coupled Scripts & Expression Tester</span>
          <span class="muted">jsep expressions</span>
        </h2>
        <p class="muted">
          Define shared variables here (one per line, e.g. <code>chaos = rand() &lt; 0.5</code>),
          then reference them in any field with <code>=chaos</code>.
        </p>
        <textarea
          rows={6}
          style="width:100%;"
          placeholder="myRoll = rand() < 0.5"
          value={scriptsText}
          onChange={(e: any) => {
            const lines = String(e.currentTarget.value)
                .split('\n')
                .map(s => s.trim())
                .filter(Boolean);
            updateGen(d => { d.scripts = lines; });
          }}
        />
        <h3>Live Roll Preview</h3>
        <div class="row">
          <span>Test Seed:</span>
          <input
            type="text"
            size={12}
            value={previewSeed}
            onInput={(e: any) => setPreviewSeed(e.currentTarget.value)}
          />
          <button type="button" onClick={() => setPreviewSeed(randomHexSeed())}>Roll Seed</button>
        </div>
        {previewErr
          ? <div class="warn">{previewErr}</div>
          : <pre class="code-box">{previewJson}</pre>}
      </div>
    );
  };

  const renderAbout = () => (
    <div>
      <h2>About Crystalis Randomizer (v2 UI Prototype)</h2>
      <p>Version: {version.VERSION}</p>
      <p class="muted">
        Inspired by Crystalis's in-game name-entry computer, Final Fantasy Randomizer, and Super Metroid VARIA.
        <br />
        <a href="index.html" style="color:#68b4ff;">Classic UI (index.html)</a> ·{' '}
        <a href="help.html" style="color:#68b4ff;">Help</a> ·{' '}
        <a href="https://discord.gg/ktyz5E6" style="color:#68b4ff;">Discord</a>
      </p>
      {!isHidden && (
        <>
          <h3>Current ConfigGenerator JSON</h3>
          <pre class="code-box">{JSON.stringify(gen.toJson(), null, 2)}</pre>
        </>
      )}
    </div>
  );

  const renderContent = () => {
    if (tab === 'play') return renderPlay();
    if (tab === 'presets') return renderPresets();
    if (tab === 'summary') return renderSummary();
    if (tab === 'scripts') return renderScripts();
    if (tab === 'about') return renderAbout();
    const sec = [...SEED_SECTIONS, ...OPTION_SECTIONS].find(s => s.id === tab);
    if (sec) return renderSection(sec.id, sec.label, (sec as any).isOptions);
    return null;
  };

  const renderTabItem = (id: TabId, label: string, count?: {changed: number; random: number}) => (
    <div
      key={id}
      class={tab === id ? 'line selected' : 'line'}
      onClick={() => setTab(id)}
    >
      <span>{label}</span>
      {count && (count.changed > 0 || count.random > 0) && (
        <span class={count.random > 0 ? 'badge random' : 'badge'}>
          {count.random > 0 ? `?${count.random}` : `+${count.changed}`}
        </span>
      )}
    </div>
  );

  return (
    <div class="main">
      <div class="header">
        <div class="left"><img src="images/left-animated.gif" alt="" /></div>
        <div class="mid">
          <span class="title">Crystalis Randomizer</span>
          <span class={isHidden ? 'hash-pill hidden-mode' : 'hash-pill'}>
            {isHidden ? '🔒 ' : ''}{presetName} · #{verifyHash}
          </span>
        </div>
        <div class="right"><img src="images/right-animated.gif" alt="" /></div>
      </div>

      <div class="body">
        <div class="topleft" />
        <div class="topmid" />
        <div class="toptee" />
        <div class="topmid" />
        <div class="topright" />

        <div class="left" />
        <div class="mid sidebar">
          <div class="nav-group">MAIN</div>
          {renderTabItem('play', 'Play')}
          {renderTabItem('presets', 'Presets')}
          {renderTabItem('summary', 'Summary')}

          <div class="nav-group">SEED FLAGS</div>
          {SEED_SECTIONS.map(s => renderTabItem(s.id, s.label, sectionCounts.get(s.id)))}

          <div class="nav-group">OPTIONS & FUN</div>
          {OPTION_SECTIONS.map(s => renderTabItem(s.id, s.label, sectionCounts.get(s.id)))}

          <div class="nav-group">ADVANCED</div>
          {renderTabItem('scripts', 'Scripts')}
          {renderTabItem('about', 'About')}
        </div>
        <div class="sep" />
        <div class="mid content-wrap">
          <div class="content">{renderContent()}</div>
          {[...SEED_SECTIONS, ...OPTION_SECTIONS].some(s => s.id === tab) && (
            <div class="help-bar">
              {hoveredDoc ? (
                <>
                  <div class="help-bar-title">
                    <span>{hoveredDoc.title}</span>
                    {hoveredDoc.unimplemented && <span class="wip-badge">WIP — not yet wired</span>}
                  </div>
                  <div class="help-bar-body">
                    {hoveredDoc.text || 'No additional description.'}
                    {hoveredDoc.enumDocs.length > 0 && (
                      <span class="help-bar-enums">
                        {' '}
                        {hoveredDoc.enumDocs.map(e => `[${e.name}: ${e.comment}]`).join(' ')}
                      </span>
                    )}
                  </div>
                </>
              ) : (
                <div class="muted">Hover or focus any option for documentation, or click [i] to expand inline help.</div>
              )}
            </div>
          )}
        </div>
        <div class="right" />

        <div class="botleft" />
        <div class="botmid" />
        <div class="bottee" />
        <div class="botmid" />
        <div class="botright" />
      </div>
    </div>
  );
}

render(<App />, document.getElementById('app')!);
