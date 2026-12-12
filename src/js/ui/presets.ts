import {Config, ConfigGenerator} from '../config';
import {crc32} from '../crc32';
import {FlagSet, Preset as LegacyPreset} from '../flagset';

export interface SavedPreset {
  id: string;
  name: string;
  description?: string;
  /** Base64url-encoded ConfigGenerator binary. */
  binary: string;
  /** Deterministic CRC32 of seed-affecting config bytes (options excluded). */
  hash: string;
  hidden: boolean;
  /** Optional legacy FlagSet string for unmigrated passes. */
  baseFlags?: string;
  addedAt: number;
}

const STORAGE_KEY = 'crystalis-v2-presets';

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
    opts: {name?: string; seed?: string; hide?: boolean} = {}): string {
  const copy = cloneGenerator(gen);
  if (opts.hide) copy.hideConfig = true;
  const parts = [`cfg=${bytesToBase64Url(copy.toBinary())}`];
  if (opts.name) parts.push(`name=${encodeURIComponent(opts.name)}`);
  if (opts.seed) parts.push(`seed=${encodeURIComponent(opts.seed)}`);
  const base = window.location.href.split('#')[0];
  return `${base}#${parts.join('&')}`;
}

export function decodeGeneratorFromHash(hashStr: string): {
  gen?: ConfigGenerator;
  name?: string;
  seed?: string;
  flags?: string;
  race?: boolean;
} {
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
  const cfg = params.get('cfg');
  if (cfg) {
    out.gen = ConfigGenerator.fromBinary(base64UrlToBytes(cfg));
  } else if (out.flags) {
    const fs = new FlagSet(out.flags);
    out.gen = cloneGenerator(fs.configGen);
  }
  return out;
}

export function loadSavedPresets(): SavedPreset[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveCommunityPreset(preset: SavedPreset): SavedPreset[] {
  const list = loadSavedPresets().filter(p => p.id !== preset.id);
  list.unshift(preset);
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  return list;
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
    out.push({
      id: p.name.replace(/\s+/g, ''),
      name: p.name,
      description: p.description,
      flagString: p.flagString,
      makeGenerator: () => cloneGenerator(new FlagSet(p.flagString).configGen),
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
