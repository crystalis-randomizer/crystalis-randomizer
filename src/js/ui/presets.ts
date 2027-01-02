import {Config, ConfigGenerator, ItemName, ModuleGenerator} from '../config';
import {
  makeChargeShotsOnlyConfig,
  makeNoBowModeConfig,
  makeVanillaBonusItemsConfig,
  makeVanillaDolphinConfig,
} from '../config/modules';
import {FieldInfo, MessageType, Script} from '../config/runtime';
import {crc32} from '../crc32';
import {FlagSet, Preset as LegacyPreset} from '../flagset';

export interface SavedPreset {
  id: string;
  name: string;
  description?: string;
  /** Optional category tab where this module should also appear (e.g. 'items', 'enemies'). */
  section?: string;
  /** True if this is a toggleable partial module rather than a base preset. */
  isModule?: boolean;
  /** Base64url-encoded ConfigGenerator binary. */
  binary: string;
  /** Deterministic CRC32 of seed-affecting config bytes (options excluded). */
  hash: string;
  hidden: boolean;
  /** True if created locally by this user (remains inspectable/editable even when hidden to importers). */
  createdByMe?: boolean;
  /** Optional legacy FlagSet string for unmigrated passes. */
  baseFlags?: string;
  addedAt: number;
}

export interface PresetLayer {
  id: string;
  /** Stable key used to toggle modules on/off in the stack. */
  moduleId?: string;
  name: string;
  description?: string;
  section?: string;
  /** Optional script condition (e.g. "chaos" or "rand() < 0.5") gating this module. */
  condition?: string;
  gen: ConfigGenerator;
  hidden: boolean;
  /** True if this hidden layer was created locally (exported hidden, but visible to creator). */
  createdByMe?: boolean;
  hash: string;
  baseFlags?: string;
  isBase?: boolean;
}

export interface MergedConfigResult {
  merged: ConfigGenerator;
  hasHiddenLayer: boolean;
  hiddenFields: Set<string>;
  fieldSource: Map<string, string>;
  baseFlags: string;
}

const SEED_SECTION_NAMES = [
  'placement', 'items', 'maps', 'triggers', 'enemies', 'towns', 'glitches', 'debug',
] as const;

const LOCKABLE_OPTION_SECTION_NAMES = ['quality', 'fun'] as const;
const OPTION_SECTION_NAMES = ['quality', 'fun', 'accessibility'] as const;

function listEditableFieldInfos(desc: MessageType<any, any>): FieldInfo<any, any>[] {
  const out: FieldInfo<any, any>[] = [];
  for (const f of desc.fieldsById.values()) {
    if (f.type instanceof MessageType) continue;
    if (f.name === 'scripts' || f.name === 'presets') continue;
    out.push(f);
  }
  return out;
}

function getAllSeedFieldKeys(): string[] {
  const keys: string[] = [];
  for (const sec of SEED_SECTION_NAMES) {
    const f = Config.descriptor.fieldsByCanonicalizedName.get(sec);
    if (!f || !(f.type instanceof MessageType)) continue;
    for (const sf of listEditableFieldInfos(f.type)) {
      keys.push(`${sec}.${sf.name}`);
    }
  }
  return keys;
}

function valueToScriptExpr(field: FieldInfo<any, any>, val: unknown): string | null {
  if (val instanceof Script) {
    const s = val.script.trim();
    if (!s || s === '?') return null;
    return `(${s})`;
  }
  if (typeof val === 'boolean') return val ? 'true' : 'false';
  if (typeof val === 'number') return String(val);
  if (typeof val === 'string') return JSON.stringify(val);
  if (val === undefined) {
    const d = field.default;
    if (d instanceof Script) {
      const s = d.script.trim();
      return s && s !== '?' ? `(${s})` : null;
    }
    if (typeof d === 'boolean') return d ? 'true' : 'false';
    if (typeof d === 'number') return String(d);
    if (field.type.name === 'bool') return 'false';
    return '0';
  }
  return null;
}

function makeModuleVarName(name: string, used: Set<string>): string {
  const words = name.replace(/[^a-zA-Z0-9]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  const camel = words.length
    ? words[0].toLowerCase() + words.slice(1).map(w => w[0].toUpperCase() + w.slice(1).toLowerCase()).join('')
    : 'module';
  const base = `mod_${camel}`;
  if (!used.has(base)) {
    used.add(base);
    return base;
  }
  let n = 2;
  while (used.has(`${base}${n}`)) n++;
  const unique = `${base}${n}`;
  used.add(unique);
  return unique;
}

function extractAssignedVars(scripts: readonly string[]): string[] {
  const vars: string[] = [];
  for (const line of scripts) {
    const m = /^\s*([a-zA-Z_$][a-zA-Z0-9_$]*)\s*=(?!=)/.exec(line);
    if (m) vars.push(m[1]);
  }
  return vars;
}

/**
 * Replaces identifier occurrences matching `renameMap` in an expression/script line,
 * skipping string literals and member accesses (`.prop`).
 */
function renameVarsInExpr(expr: string, renameMap: ReadonlyMap<string, string>): string {
  if (renameMap.size === 0) return expr;
  return expr.replace(
      /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(\.)?([a-zA-Z_$][a-zA-Z0-9_$]*)/g,
      (full, str: string | undefined, dot: string | undefined, ident: string | undefined) => {
        if (str) return str;
        if (dot || !ident) return full;
        return renameMap.get(ident) ?? ident;
      },
  );
}

/**
 * Merges an ordered stack of partial preset/module layers plus local overrides
 * on top. Later layers override only the fields they explicitly set, leaving
 * unset fields untouched.
 *
 * Supports:
 * - Recursive nested submodules (`src.modules`), applying each container's
 *   presets & own fields first, then its child `modules` in order.
 * - Per-instantiation variable scoping (`_m<n>_<var>`) for module-local scripts
 *   so independent modules never collide, while parent modules may pass their
 *   own variables into child module conditions.
 * - Compound parent/child conditions (`parentCondVar && (childCond)`), coupling
 *   all fields of a conditional module (and its descendants) to shared script vars.
 * - Blanket hidden semantics: when any layer or nested module is hidden, all
 *   seed-affecting fields become hidden mysteries; later non-hidden layers or
 *   local overrides reveal only the specific fields they explicitly set.
 */
export function mergePresetLayers(
  layers: readonly PresetLayer[],
  localOverrides?: ConfigGenerator,
): MergedConfigResult {
  const merged = new ConfigGenerator();
  const hiddenFields = new Set<string>();
  const fieldSource = new Map<string, string>();
  const usedVarNames = new Set<string>();
  let moduleInstanceCounter = 0;
  let hasHiddenLayer = false;
  let baseFlags = '@Standard';

  const applyOne = (
    src: ConfigGenerator,
    sourceName: string,
    isHiddenLayer: boolean,
    opts: {
      condition?: string;
      parentCondVar?: string;
      parentRenameMap?: ReadonlyMap<string, string>;
      hiddenLabel?: string;
      scopeScripts: boolean;
      depth: number;
    },
  ) => {
    if (opts.depth > 16) return;

    const effectiveHiddenLabel = isHiddenLayer ? (opts.hiddenLabel ?? sourceName) : undefined;

    // Resolve this module's condition in the parent's variable scope,
    // and compound with parentCondVar if nested inside a conditional module.
    const rawCond = (opts.condition ?? '').trim().replace(/^=/, '').trim();
    let effectiveCondVar = opts.parentCondVar || '';
    if (rawCond) {
      const baseExpr = rawCond === '?' ? '50%' : rawCond;
      const rewrittenCond = opts.parentRenameMap
        ? renameVarsInExpr(baseExpr, opts.parentRenameMap)
        : baseExpr;
      const condVar = makeModuleVarName(sourceName, usedVarNames);
      const fullExpr = opts.parentCondVar
        ? `(${opts.parentCondVar}) ? (${rewrittenCond}) : false`
        : `(${rewrittenCond})`;
      merged.scripts = [...(merged.scripts || []), `${condVar} = ${fullExpr}`];
      effectiveCondVar = condVar;
    }

    if (isHiddenLayer) {
      hasHiddenLayer = true;
      for (const k of getAllSeedFieldKeys()) {
        hiddenFields.add(k);
        fieldSource.set(k, effectiveHiddenLabel!);
      }
    }

    if (src.race !== undefined) merged.race = src.race;
    if (src.seed !== undefined) merged.seed = src.seed;
    if (src.hideConfig) merged.hideConfig = true;

    // Build per-instantiation variable rename map for module-local scripts
    // so two modules (or a hidden module and local scripts) never collide.
    const localRenameMap = new Map<string, string>();
    if (opts.scopeScripts && src.scripts?.length) {
      const instPrefix = `_m${++moduleInstanceCounter}_`;
      for (const v of extractAssignedVars(src.scripts)) {
        localRenameMap.set(v, `${instPrefix}${v}`);
      }
    }

    if (src.scripts?.length) {
      const rewrittenScripts = localRenameMap.size > 0
        ? src.scripts.map(line => renameVarsInExpr(line, localRenameMap))
        : [...src.scripts];
      merged.scripts = [...(merged.scripts || []), ...rewrittenScripts];
    }

    const applyFieldValue = (
      dstObj: Record<string, unknown>,
      sf: FieldInfo<any, any>,
      rawVal: unknown,
      key: string,
      isSeedSection: boolean,
    ) => {
      const val = (rawVal instanceof Script && localRenameMap.size > 0)
        ? new Script(renameVarsInExpr(rawVal.script, localRenameMap))
        : rawVal;

      if (effectiveCondVar && isSeedSection && sf.isScriptable() && !sf.isRepeated() && !sf.isMap()) {
        const prevVal = dstObj[sf.name];
        const modExpr = valueToScriptExpr(sf, val);
        const prevExpr = valueToScriptExpr(sf, prevVal);
        if (modExpr && prevExpr) {
          if (modExpr === 'true' && prevExpr === 'false') {
            dstObj[sf.name] = new Script(effectiveCondVar);
          } else if (modExpr === 'false' && prevExpr === 'true') {
            dstObj[sf.name] = new Script(`!${effectiveCondVar}`);
          } else {
            dstObj[sf.name] = new Script(`${effectiveCondVar} ? ${modExpr} : ${prevExpr}`);
          }
        } else {
          dstObj[sf.name] = val;
        }
      } else if (sf.isRepeated() && Array.isArray(val)) {
        dstObj[sf.name] = [...val];
      } else if (sf.isMap() && val instanceof Map) {
        const prev = dstObj[sf.name];
        const nextMap = prev instanceof Map ? new Map(prev) : new Map();
        for (const [mk, mv] of val.entries()) nextMap.set(mk, mv);
        dstObj[sf.name] = nextMap;
      } else {
        dstObj[sf.name] = val;
      }
      if (isSeedSection && isHiddenLayer) {
        // Never leak submodule names, conditions, or which fields were touched.
        fieldSource.set(key, effectiveHiddenLabel!);
      } else {
        fieldSource.set(key, rawCond ? `${sourceName} (if ${rawCond})` : sourceName);
        if (isSeedSection) {
          hiddenFields.delete(key);
        }
      }
    };

    const dstRec = merged as unknown as Record<string, Record<string, unknown> | undefined>;

    if (src.presets?.length) {
      merged.presets = [...(merged.presets || []), ...src.presets];
      // Expand proto-level (preset.<name>) defaults so UI, Summary, and badges
      // reflect presets like VANILLA before applying submodules or explicit field overrides.
      for (const rawPreset of src.presets) {
        if (typeof rawPreset !== 'string') continue;
        const keyName = rawPreset.toLowerCase().replace(/_([a-z])/g, (_: string, c: string) => c.toUpperCase());
        for (const sec of SEED_SECTION_NAMES) {
          const secField = Config.descriptor.fieldsByCanonicalizedName.get(sec);
          if (!secField || !(secField.type instanceof MessageType)) continue;
          for (const sf of listEditableFieldInfos(secField.type)) {
            const pval = (sf.preset as Record<string, unknown>)[keyName];
            if (pval === undefined) continue;
            if (!dstRec[sec]) dstRec[sec] = new secField.type.generatorCtor();
            applyFieldValue(dstRec[sec]!, sf, pval, `${sec}.${sf.name}`, true);
          }
        }
        for (const sec of OPTION_SECTION_NAMES) {
          const secField = Config.Options.descriptor.fieldsByCanonicalizedName.get(sec);
          if (!secField || !(secField.type instanceof MessageType)) continue;
          for (const sf of listEditableFieldInfos(secField.type)) {
            const pval = (sf.preset as Record<string, unknown>)[keyName];
            if (pval === undefined) continue;
            if (!merged.options) merged.options = new Config.OptionsGenerator();
            const dOpt = merged.options as unknown as Record<string, Record<string, unknown> | undefined>;
            if (!dOpt[sec]) dOpt[sec] = new secField.type.generatorCtor();
            applyFieldValue(dOpt[sec]!, sf, pval, `${sec}.${sf.name}`, false);
          }
        }
      }
    }

    // Recursively expand nested submodules (`src.modules`) BEFORE applying `src`'s
    // own explicit fields, so explicit overrides on the outer preset/module win over its submodules.
    if (src.modules?.length) {
      for (const sub of src.modules) {
        if (!sub?.config) continue;
        const subName = sub.title || `${sourceName} (sub)`;
        const subHidden = isHiddenLayer || Boolean(sub.config.hideConfig);
        applyOne(sub.config, subName, subHidden, {
          condition: sub.condition || undefined,
          parentCondVar: effectiveCondVar || undefined,
          parentRenameMap: localRenameMap.size > 0 ? localRenameMap : undefined,
          hiddenLabel: isHiddenLayer ? effectiveHiddenLabel : undefined,
          scopeScripts: true,
          depth: opts.depth + 1,
        });
      }
    }

    // Merge seed-affecting submessages field-by-field (including locked quality/fun fields)
    const srcRec = src as unknown as Record<string, Record<string, unknown> | undefined>;
    for (const sec of [...SEED_SECTION_NAMES, ...LOCKABLE_OPTION_SECTION_NAMES]) {
      const sObj = srcRec[sec];
      if (!sObj) continue;
      const secField = Config.descriptor.fieldsByCanonicalizedName.get(sec);
      if (!secField || !(secField.type instanceof MessageType)) continue;
      const isPureSeed = (SEED_SECTION_NAMES as readonly string[]).includes(sec);
      for (const sf of listEditableFieldInfos(secField.type)) {
        const val = sObj[sf.name];
        if (val === undefined) continue;
        if (sf.isRepeated() && Array.isArray(val) && val.length === 0) continue;
        if (sf.isMap() && val instanceof Map && val.size === 0) continue;
        if (!dstRec[sec]) dstRec[sec] = new secField.type.generatorCtor();
        applyFieldValue(dstRec[sec]!, sf, val, `${sec}.${sf.name}`, isPureSeed);
      }
    }

    // Merge non-seed-affecting options submessages (always visible)
    if (src.options) {
      const sOpt = src.options as unknown as Record<string, Record<string, unknown> | undefined>;
      for (const sec of OPTION_SECTION_NAMES) {
        const sObj = sOpt[sec];
        if (!sObj) continue;
        const secField = Config.Options.descriptor.fieldsByCanonicalizedName.get(sec);
        if (!secField || !(secField.type instanceof MessageType)) continue;
        for (const sf of listEditableFieldInfos(secField.type)) {
          const val = sObj[sf.name];
          if (val === undefined) continue;
          if (!merged.options) merged.options = new Config.OptionsGenerator();
          const dOpt = merged.options as unknown as Record<string, Record<string, unknown> | undefined>;
          if (!dOpt[sec]) dOpt[sec] = new secField.type.generatorCtor();
          applyFieldValue(dOpt[sec]!, sf, val, `${sec}.${sf.name}`, false);
        }
      }
    }
  };

  for (const layer of layers) {
    if (layer.baseFlags) baseFlags = layer.baseFlags;
    // Creator-owned hidden layers remain visible to the creator (while still exporting hideConfig=true).
    const redact = !layer.createdByMe && (layer.hidden || Boolean(layer.gen.hideConfig));
    applyOne(layer.gen, layer.name, redact, {
      condition: layer.condition,
      scopeScripts: !layer.isBase,
      depth: 0,
    });
  }
  if (localOverrides) {
    applyOne(localOverrides, 'Local', false, {
      scopeScripts: false,
      depth: 0,
    });
  }

  return {merged, hasHiddenLayer, hiddenFields, fieldSource, baseFlags};
}

const STORAGE_KEY = 'crystalis-v2-presets';
const PINNED_KEY = 'crystalis-v2-pinned-presets';
const PINNED_MODS_KEY = 'crystalis-v2-pinned-modules';
const USER_OPTIONS_KEY = 'crystalis-v2-user-options';

export function loadUserOptions(): Config.OptionsGenerator | undefined {
  try {
    const raw = window.localStorage.getItem(USER_OPTIONS_KEY);
    if (!raw) return undefined;
    return Config.OptionsGenerator.fromBinary(base64UrlToBytes(raw));
  } catch {
    return undefined;
  }
}

export function saveUserOptions(opts: Config.OptionsGenerator | null | undefined): void {
  try {
    if (!opts) {
      window.localStorage.removeItem(USER_OPTIONS_KEY);
      return;
    }
    const bytes = opts.toBinary();
    if (bytes.length === 0) {
      window.localStorage.removeItem(USER_OPTIONS_KEY);
    } else {
      window.localStorage.setItem(USER_OPTIONS_KEY, bytesToBase64Url(bytes));
    }
  } catch {
    // Ignore storage errors
  }
}
export const DEFAULT_PINNED_PRESETS = [
  'builtin:Casual',
  'builtin:Basic',
  'builtin:Standard',
  'builtin:Advanced',
  'builtin:Mystery',
];
export const DEFAULT_PINNED_MODULES = [
  'builtin:mod-charge-shots',
  'builtin:mod-no-bow',
  'builtin:mod-vanilla-dolphin',
];

export function loadPinnedModules(): string[] {
  try {
    const raw = window.localStorage.getItem(PINNED_MODS_KEY);
    if (!raw) return [...DEFAULT_PINNED_MODULES];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [...DEFAULT_PINNED_MODULES];
  } catch {
    return [...DEFAULT_PINNED_MODULES];
  }
}

export function savePinnedModules(ids: string[]): string[] {
  const unique = [...new Set(ids)];
  try {
    window.localStorage.setItem(PINNED_MODS_KEY, JSON.stringify(unique));
  } catch {
    // Ignore storage errors
  }
  return unique;
}

export function loadPinnedPresets(): string[] {
  try {
    const raw = window.localStorage.getItem(PINNED_KEY);
    if (!raw) return [...DEFAULT_PINNED_PRESETS];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : [...DEFAULT_PINNED_PRESETS];
  } catch {
    return [...DEFAULT_PINNED_PRESETS];
  }
}

export function savePinnedPresets(ids: string[]): string[] {
  const unique = [...new Set(ids)];
  try {
    window.localStorage.setItem(PINNED_KEY, JSON.stringify(unique));
  } catch {
    // Ignore storage errors
  }
  return unique;
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlToBytes(str: string): Uint8Array {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') +
      '==='.slice((str.length + 3) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function cloneGenerator(gen: ConfigGenerator): ConfigGenerator {
  return ConfigGenerator.fromBinary(gen.toBinary());
}

/**
 * Computes a deterministic 8-hex-char verification hash of the seed-affecting
 * config (excluding non-seed-affecting `options`).
 */
export function configVerificationHash(gen: ConfigGenerator): string {
  const copy = cloneGenerator(gen);
  copy.options = undefined;
  return crc32(copy.toBinary()).toString(16).padStart(8, '0');
}

export function encodeGeneratorUrl(
    gen: ConfigGenerator,
    opts: {name?: string; seed?: string; hide?: boolean; includeOptions?: boolean} = {}): string {
  const copy = cloneGenerator(gen);
  if (!opts.includeOptions) copy.options = undefined;
  if (opts.hide) copy.hideConfig = true;
  const parts = [`cfg=${bytesToBase64Url(copy.toBinary())}`];
  if (opts.name) parts.push(`name=${encodeURIComponent(opts.name)}`);
  if (opts.seed) parts.push(`seed=${encodeURIComponent(opts.seed)}`);
  const base = window.location.href.split('#')[0];
  return `${base}#${parts.join('&')}`;
}

export function makeModuleContainer(opts: {
  name: string;
  description?: string;
  section?: string;
  condition?: string;
  gen: ConfigGenerator;
  hide?: boolean;
}): ModuleGenerator {
  const mod = new ModuleGenerator();
  mod.title = opts.name;
  if (opts.description) mod.description = opts.description;
  if (opts.section) mod.section = opts.section;
  if (opts.condition) mod.condition = opts.condition;
  const copy = cloneGenerator(opts.gen);
  if (opts.hide) copy.hideConfig = true;
  mod.config = copy;
  return mod;
}

export function encodeModuleCode(opts: {
  name: string;
  description?: string;
  section?: string;
  condition?: string;
  gen: ConfigGenerator;
  hide?: boolean;
}): string {
  return `mod:${bytesToBase64Url(makeModuleContainer(opts).toBinary())}`;
}

export function encodeModuleUrl(opts: {
  name: string;
  description?: string;
  section?: string;
  condition?: string;
  gen: ConfigGenerator;
  hide?: boolean;
}): string {
  const mod = makeModuleContainer(opts);
  const base = window.location.href.split('#')[0];
  return `${base}#mod=${bytesToBase64Url(mod.toBinary())}`;
}

export function attachBundledModules(
  gen: ConfigGenerator,
  layers: readonly PresetLayer[],
): ConfigGenerator {
  const copy = cloneGenerator(gen);
  const bundled: ModuleGenerator[] = [];
  for (const l of layers) {
    if (l.isBase) continue;
    const m = new ModuleGenerator();
    m.title = l.name;
    if (l.description) m.description = l.description;
    if (l.section) m.section = l.section;
    if (l.condition) m.condition = l.condition;
    const lg = cloneGenerator(l.gen);
    if (l.hidden) lg.hideConfig = true;
    m.config = lg;
    bundled.push(m);
  }
  if (bundled.length > 0) copy.modules = bundled;
  return copy;
}

export function decodeGeneratorFromHash(hashStr: string): {
  gen?: ConfigGenerator;
  mod?: ModuleGenerator;
  name?: string;
  seed?: string;
  flags?: string;
  race?: boolean;
} {
  const trimmed = hashStr.trim();
  if (trimmed.startsWith('mod:')) {
    const m = ModuleGenerator.fromBinary(base64UrlToBytes(trimmed.slice(4)));
    return {
      mod: m,
      gen: m.config ? cloneGenerator(m.config) : new ConfigGenerator(),
      name: m.title,
    };
  }
  const params = new Map<string, string>();
  for (const part of hashStr.replace(/^#/, '').split('&')) {
    if (!part) continue;
    const eq = part.indexOf('=');
    if (eq < 0) params.set(part, 'true');
    else params.set(part.slice(0, eq), decodeURIComponent(part.slice(eq + 1)));
  }
  const out: ReturnType<typeof decodeGeneratorFromHash> = {
    name: params.get('name'),
    seed: params.get('seed'),
    flags: params.get('flags'),
    race: params.get('race') === 'true',
  };
  const mod = params.get('mod');
  const cfg = params.get('cfg');
  if (mod) {
    const m = ModuleGenerator.fromBinary(base64UrlToBytes(mod));
    out.mod = m;
    out.gen = m.config ? cloneGenerator(m.config) : new ConfigGenerator();
    if (!out.name && m.title) out.name = m.title;
  } else if (cfg) {
    out.gen = ConfigGenerator.fromBinary(base64UrlToBytes(cfg));
  } else if (out.flags) {
    const fs = new FlagSet(out.flags);
    out.gen = cloneGenerator(fs.configGen);
  }
  return out;
}

function stripHashSuffix(name: string): string {
  return name.replace(/\s+\[[0-9a-f]{4,8}\]$/i, '').trim();
}

/**
 * Ensures saved presets/modules with colliding names are disambiguated with a
 * short 4-hex-digit hash suffix (e.g. "Super Secret [a1b2]").
 */
export function disambiguatePresetNames(list: SavedPreset[]): SavedPreset[] {
  const groups = new Map<string, SavedPreset[]>();
  for (const p of list) {
    const base = stripHashSuffix(p.name);
    const key = `${p.isModule ? 'm' : 'p'}:${base.toLowerCase()}`;
    const arr = groups.get(key) || [];
    arr.push(p);
    groups.set(key, arr);
  }
  return list.map(p => {
    const base = stripHashSuffix(p.name);
    const key = `${p.isModule ? 'm' : 'p'}:${base.toLowerCase()}`;
    const peers = groups.get(key) || [];
    if (peers.length <= 1) return p;
    const short4 = p.hash.slice(0, 4);
    const sameShort = peers.filter(other => other.hash.slice(0, 4) === short4).length > 1;
    const tag = sameShort ? p.hash.slice(0, 8) : short4;
    const disambiguated = `${base} [${tag}]`;
    return p.name === disambiguated ? p : {...p, name: disambiguated};
  });
}

export function loadSavedPresets(): SavedPreset[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? disambiguatePresetNames(parsed) : [];
  } catch {
    return [];
  }
}

export function saveCommunityPreset(preset: SavedPreset): SavedPreset[] {
  const baseName = stripHashSuffix(preset.name).toLowerCase();
  const list = loadSavedPresets().filter(p =>
      p.id !== preset.id &&
      !(p.hash === preset.hash &&
        Boolean(p.isModule) === Boolean(preset.isModule) &&
        stripHashSuffix(p.name).toLowerCase() === baseName));
  list.unshift(preset);
  const disambiguated = disambiguatePresetNames(list);
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(disambiguated));
  return disambiguated;
}

export function deleteCommunityPreset(id: string): SavedPreset[] {
  const list = loadSavedPresets().filter(p => p.id !== id);
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  return list;
}

export interface BuiltinPresetInfo {
  id: string;
  name: string;
  description: string;
  flagString: string;
  makeGenerator: () => ConfigGenerator;
}

export function getBuiltinPresets(): BuiltinPresetInfo[] {
  const out: BuiltinPresetInfo[] = [];
  for (const p of LegacyPreset.all()) {
    // No Bow Mode is exposed as a stackable triggers module rather than a base preset.
    if (p.name.toLowerCase() === 'no bow mode') continue;
    const isStandard = p.name.toLowerCase() === 'standard';
    if (isStandard) {
      out.push({
        id: 'Basic',
        name: 'Basic',
        description: 'Approachable randomization with a guaranteed starting sword, no glitches, and no Goa floor or major map shuffles.',
        flagString: p.flagString,
        makeGenerator: () => {
          const g = new ConfigGenerator();
          g.presets = ['BASIC'];
          return g;
        },
      });
    }
    const isWham = p.name.toLowerCase() === 'wham!';
    out.push({
      id: p.name.replace(/\s+/g, ''),
      name: p.name,
      description: isStandard
        ? 'Well-balanced standard race flags with Goa floor shuffle, statue glitch, and randomized enemy stats.'
        : p.description,
      flagString: p.flagString,
      makeGenerator: isStandard
        ? () => new ConfigGenerator()
        : isWham
          ? () => {
              const g = cloneGenerator(new FlagSet(p.flagString).configGen);
              const maps = (g.maps ??= new Config.MapsGenerator());
              maps.dungeonMaps = true;
              maps.overworldMaps = true;
              maps.townMaps = true;
              maps.shuffleAreaConnections = 1;
              maps.shuffleHouseEntrances = 1;
              maps.shuffleTowerMesia = true;
              maps.shuffleGoaFloorConnections = true;
              maps.reverseGoaFloorDirections = true;
              maps.wallElements = Config.Randomization.RANDOM;
              const towns = (g.towns ??= new Config.TownsGenerator());
              towns.shuffleNpcs = true;
              if (g.scripts?.length) {
                g.scripts = g.scripts.filter(s => !s.includes('maps.wallElements'));
              }
              return g;
            }
          : () => cloneGenerator(new FlagSet(p.flagString).configGen),
    });
  }
  // Also expose pure-proto Vanilla preset if not already listed.
  if (!out.some(p => p.id.toLowerCase() === 'vanilla')) {
    out.unshift({
      id: 'Vanilla',
      name: 'Vanilla',
      description: 'Pure proto Vanilla preset (no randomization).',
      flagString: 'Dn',
      makeGenerator: () => {
        const g = new ConfigGenerator();
        g.presets = ['VANILLA'];
        return g;
      },
    });
  }
  return out;
}

export function countGeneratorFields(gen: ConfigGenerator): number {
  const counted = new Set<string>();
  const rec = gen as unknown as Record<string, Record<string, unknown> | undefined>;
  for (const sec of [...SEED_SECTION_NAMES, ...LOCKABLE_OPTION_SECTION_NAMES]) {
    const sObj = rec[sec];
    if (!sObj) continue;
    const secField = Config.descriptor.fieldsByCanonicalizedName.get(sec);
    if (!secField || !(secField.type instanceof MessageType)) continue;
    for (const sf of listEditableFieldInfos(secField.type)) {
      const v = sObj[sf.name];
      if (v === undefined) continue;
      if (sf.isRepeated() && (!Array.isArray(v) || v.length === 0)) continue;
      if (sf.isMap() && (!(v instanceof Map) || v.size === 0)) continue;
      counted.add(`${sec}.${sf.name}`);
    }
  }
  if (gen.options) {
    const optRec = gen.options as unknown as Record<string, Record<string, unknown> | undefined>;
    for (const sec of OPTION_SECTION_NAMES) {
      const sObj = optRec[sec];
      if (!sObj) continue;
      const secField = Config.Options.descriptor.fieldsByCanonicalizedName.get(sec);
      if (!secField || !(secField.type instanceof MessageType)) continue;
      for (const sf of listEditableFieldInfos(secField.type)) {
        if (sObj[sf.name] !== undefined) counted.add(`${sec}.${sf.name}`);
      }
    }
  }
  return counted.size + (gen.scripts?.length || 0);
}

/**
 * If all explicitly set fields in `gen` belong to a single category section,
 * returns that section key (e.g. 'items', 'enemies'); otherwise undefined.
 */
export function detectSingleSection(gen: ConfigGenerator): string | undefined {
  if (gen.hideConfig) return undefined;
  const touched = new Set<string>();
  const rec = gen as unknown as Record<string, Record<string, unknown> | undefined>;
  for (const sec of [...SEED_SECTION_NAMES, ...LOCKABLE_OPTION_SECTION_NAMES]) {
    const sObj = rec[sec];
    if (!sObj) continue;
    const secField = Config.descriptor.fieldsByCanonicalizedName.get(sec);
    if (!secField || !(secField.type instanceof MessageType)) continue;
    for (const sf of listEditableFieldInfos(secField.type)) {
      const v = sObj[sf.name];
      if (v === undefined) continue;
      if (sf.isRepeated() && (!Array.isArray(v) || v.length === 0)) continue;
      if (sf.isMap() && (!(v instanceof Map) || v.size === 0)) continue;
      touched.add(sec);
      break;
    }
  }
  if (gen.options) {
    const optRec = gen.options as unknown as Record<string, Record<string, unknown> | undefined>;
    for (const sec of OPTION_SECTION_NAMES) {
      const sObj = optRec[sec];
      if (!sObj) continue;
      const secField = Config.Options.descriptor.fieldsByCanonicalizedName.get(sec);
      if (!secField || !(secField.type instanceof MessageType)) continue;
      for (const sf of listEditableFieldInfos(secField.type)) {
        if (sObj[sf.name] !== undefined) {
          touched.add(sec);
          break;
        }
      }
    }
  }
  return touched.size === 1 ? [...touched][0] : undefined;
}

export interface BuiltinModuleInfo {
  id: string;
  name: string;
  description: string;
  section?: string;
  makeGenerator: () => ConfigGenerator;
}

export function getBuiltinModules(): BuiltinModuleInfo[] {
  return [
    {
      id: 'mod-start-speed-boots',
      name: 'Start with Speed Boots',
      description: 'Enables Speed Boots and starts the game with Speed Boots already in your inventory.',
      section: 'items',
      makeGenerator: () => {
        const g = new ConfigGenerator();
        g.items = new Config.ItemsGenerator();
        g.items.addSpeedBoots = true;
        g.items.startingItems = [ItemName.LEATHER_BOOTS];
        return g;
      },
    },
    {
      id: 'mod-charge-shots',
      name: 'Charge Shots Only',
      description: 'Disables sword stabs, enables charging while walking, boosts charge speed with items, and turns Warrior Ring into turret mode.',
      section: 'items',
      makeGenerator: makeChargeShotsOnlyConfig,
    },
    {
      id: 'mod-vanilla-bonus-items',
      name: 'Vanilla Bonus Items',
      description: 'Disables randomizer bonus item buffs (Hazmat Suit, Speed Boots, Rabbit Boots walking charge, Ceramic/Sacred Shield status immunity).',
      section: 'items',
      makeGenerator: makeVanillaBonusItemsConfig,
    },
    {
      id: 'mod-oats',
      name: 'OATS (Oops, All Thunder Swords)',
      description: 'All four elemental swords trigger a thunder-sword warp, each sending you to its own random town.',
      section: 'triggers',
      makeGenerator: () => {
        const g = new ConfigGenerator();
        g.triggers = new Config.TriggersGenerator();
        g.triggers.thunderSwordWarp = Config.Triggers.ThunderSwordWarp.RANDOM_PER_ITEM;
        g.triggers.thunderSwordWarpItem = Config.Triggers.ThunderSwordWarpItem.ALL_SWORDS;
        return g;
      },
    },
    {
      id: 'mod-no-bow',
      name: 'No Bow Mode',
      description: 'Opens a direct portal from Mezame Shrine to Draygon 2 and spawns Draygon 2 immediately without requiring the Bow of Truth.',
      section: 'triggers',
      makeGenerator: makeNoBowModeConfig,
    },
    {
      id: 'mod-vanilla-dolphin',
      name: 'Vanilla Dolphin',
      description: 'Restores vanilla dolphin/fisherman/Kensu interactions (must talk to Beach Kensu to ride dolphin, heal dolphin + Shell Flute for fisherman, Kensu gives no item).',
      section: 'triggers',
      makeGenerator: makeVanillaDolphinConfig,
    },
    {
      id: 'mod-turbo-start',
      name: 'Turbo Start',
      description: 'Multi-field debug/practice module: 2.5x EXP scaling, 500 starting gold immediately, and guaranteed early sword.',
      section: 'debug',
      makeGenerator: () => {
        const g = new ConfigGenerator();
        g.enemies = new Config.EnemiesGenerator();
        g.enemies.expScalingFactor = 2.5;
        g.towns = new Config.TownsGenerator();
        g.towns.initialMoney = 500;
        g.towns.initialMoneySource = Config.Towns.InitialMoneySource.START;
        g.placement = new Config.PlacementGenerator();
        g.placement.earlySword = true;
        return g;
      },
    },
  ];
}

export function formatEnumName(raw: string): string {
  return raw
      .toLowerCase()
      .split('_')
      .map(w => w ? w[0].toUpperCase() + w.slice(1) : '')
      .join(' ');
}

export function formatFieldName(camel: string): string {
  return camel
      .replace(/([A-Z])/g, ' $1')
      .replace(/^./, s => s.toUpperCase())
      .replace(/\bMp\b/g, 'MP')
      .replace(/\bHp\b/g, 'HP')
      .replace(/\bXp\b/g, 'XP')
      .replace(/\bExp\b/g, 'EXP')
      .replace(/\bHud\b/g, 'HUD')
      .replace(/\bAi\b/g, 'AI')
      .replace(/\bD2\b/g, 'Draygon 2')
      .replace(/\bId\b/g, 'ID');
}

export {Config};
