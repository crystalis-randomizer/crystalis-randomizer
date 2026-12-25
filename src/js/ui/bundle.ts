/**
 * Versioned binary bundle format (.cryr) for sharing any combination of:
 * - Seed-affecting Config or Module
 * - Selectively shared optional Fun/QoL settings
 * - Custom music libraries (JSON5)
 * - Custom player sprites (.nss)
 * - Future plando data
 *
 * Wire format (v1):
 *   bytes 0..3 : ASCII magic "CRYR"
 *   byte  4    : format version (0x01)
 *   byte  5    : flags bitmask
 *                  bit 0 (0x01) = obfuscated payload (XOR stream over deflate-raw)
 *                  bit 1 (0x02) = hidden config (requires reveal password to inspect JSON)
 *   bytes 6..  : deflate-raw compressed UTF-8 JSON payload (optionally obfuscated)
 *
 * Note: Obfuscation + reveal password keep mystery/hidden configs out of casual
 * plain-text sight while still letting players generate ROMs without the password.
 * It is spoiler-deterrent obfuscation, not cryptographic secrecy.
 */

import { deflateRaw, inflateRaw } from '../music/library';
import { sha256Hex } from './assets';

export const CRYR_MAGIC = [0x43, 0x52, 0x59, 0x52] as const; // "CRYR"
export const CRYR_VERSION = 1;
export const CRYR_FLAG_OBFUSCATED = 0x01;
export const CRYR_FLAG_HIDDEN = 0x02;

export interface CryrMusicPackEntry {
  id: string;
  name: string;
  json5: string;
}

export interface CryrSpriteEntry {
  id: string;
  name: string;
  nss: string;
}

export interface CryrCuratedPoolEntry {
  trackId: string;
  usesOverride?: string[];
}

export interface CryrCuratedPool {
  name: string;
  description?: string;
  entries: CryrCuratedPoolEntry[];
}

export interface CryrBundlePayload {
  version: 1;
  name?: string;
  description?: string;
  seed?: string;
  /** Base64url-encoded ConfigGenerator (seed-affecting fields; options stripped). */
  config?: string;
  /** Base64url-encoded ModuleGenerator. */
  module?: string;
  /** Base64url-encoded Config.OptionsGenerator (only explicitly included optional fields). */
  options?: string;
  /** Curated music pools (compact hash references + optional usage overrides). */
  curatedPools?: CryrCuratedPool[];
  /** Custom music libraries attached to this pack (optional full binary libraries). */
  musicPacks?: CryrMusicPackEntry[];
  /** Custom .nss player sprites attached to this pack (excluding built-in Simea/Mesia). */
  sprites?: CryrSpriteEntry[];
  /** Extensible slot for future plando definitions. */
  plando?: unknown;
  /** Optional salted SHA-256 hash of the author's reveal passphrase for hidden bundles. */
  revealPassSalt?: string;
  revealPassHash?: string;
}

export interface PackCryrOptions {
  obfuscate?: boolean;
  hidden?: boolean;
  revealPassword?: string;
}

export interface UnpackedCryrBundle {
  readonly version: number;
  readonly obfuscated: boolean;
  readonly hidden: boolean;
  readonly hasRevealPassword: boolean;
  readonly payload: CryrBundlePayload;
}

export interface CryrBundleSummary {
  readonly name: string;
  readonly hasConfig: boolean;
  readonly hasModule: boolean;
  readonly hasOptions: boolean;
  readonly curatedPoolCount: number;
  readonly musicPackCount: number;
  readonly spriteCount: number;
  readonly hasPlando: boolean;
  readonly hidden: boolean;
  readonly hasRevealPassword: boolean;
}

/** Deterministic lightweight XOR stream (xorshift32) for spoiler obfuscation. */
function xorStream(data: Uint8Array, seed = 0x43525952): Uint8Array {
  const out = new Uint8Array(data.length);
  let s = seed >>> 0;
  for (let i = 0; i < data.length; i++) {
    s ^= (s << 13) >>> 0;
    s ^= s >>> 17;
    s ^= (s << 5) >>> 0;
    out[i] = data[i] ^ (s & 0xff);
  }
  return out;
}

export async function packCryrBundle(
  input: CryrBundlePayload,
  opts: PackCryrOptions = {},
): Promise<Uint8Array> {
  const payload: CryrBundlePayload = {...input, version: 1};
  const hidden = Boolean(opts.hidden);
  const obfuscate = Boolean(opts.obfuscate ?? hidden);

  if (opts.revealPassword) {
    const saltBytes = new Uint8Array(8);
    crypto.getRandomValues(saltBytes);
    const salt = Array.from(saltBytes, b => b.toString(16).padStart(2, '0')).join('');
    payload.revealPassSalt = salt;
    payload.revealPassHash = await sha256Hex(`${salt}:${opts.revealPassword}`);
  }

  const jsonBytes = new TextEncoder().encode(JSON.stringify(payload));
  let body = await deflateRaw(jsonBytes);
  if (obfuscate) body = xorStream(body);

  let flags = 0;
  if (obfuscate) flags |= CRYR_FLAG_OBFUSCATED;
  if (hidden) flags |= CRYR_FLAG_HIDDEN;

  const out = new Uint8Array(6 + body.length);
  out[0] = CRYR_MAGIC[0];
  out[1] = CRYR_MAGIC[1];
  out[2] = CRYR_MAGIC[2];
  out[3] = CRYR_MAGIC[3];
  out[4] = CRYR_VERSION;
  out[5] = flags;
  out.set(body, 6);
  return out;
}

export async function unpackCryrBundle(bytes: Uint8Array): Promise<UnpackedCryrBundle> {
  if (bytes.length < 7) {
    throw new Error('Invalid .cryr file: too short');
  }
  if (
    bytes[0] !== CRYR_MAGIC[0] ||
    bytes[1] !== CRYR_MAGIC[1] ||
    bytes[2] !== CRYR_MAGIC[2] ||
    bytes[3] !== CRYR_MAGIC[3]
  ) {
    throw new Error('Invalid .cryr file: missing CRYR header');
  }
  const version = bytes[4];
  if (version !== CRYR_VERSION) {
    throw new Error(`Unsupported .cryr bundle version: ${version}`);
  }
  const flags = bytes[5];
  const obfuscated = (flags & CRYR_FLAG_OBFUSCATED) !== 0;
  const hidden = (flags & CRYR_FLAG_HIDDEN) !== 0;

  let body = bytes.subarray(6);
  if (obfuscated) body = xorStream(body);

  const jsonBytes = await inflateRaw(body);
  const payload = JSON.parse(new TextDecoder().decode(jsonBytes)) as CryrBundlePayload;
  if (!payload || typeof payload !== 'object' || payload.version !== 1) {
    throw new Error('Invalid .cryr payload');
  }

  return {
    version,
    obfuscated,
    hidden,
    hasRevealPassword: Boolean(payload.revealPassHash && payload.revealPassSalt),
    payload,
  };
}

export async function verifyRevealPassword(
  bundle: UnpackedCryrBundle,
  password: string,
): Promise<boolean> {
  if (!bundle.hidden) return true;
  if (!bundle.payload.revealPassSalt || !bundle.payload.revealPassHash) return false;
  const hash = await sha256Hex(`${bundle.payload.revealPassSalt}:${password}`);
  return hash === bundle.payload.revealPassHash;
}

export function summarizeCryrBundle(bundle: UnpackedCryrBundle): CryrBundleSummary {
  const p = bundle.payload;
  return {
    name: p.name || 'Unnamed Pack',
    hasConfig: Boolean(p.config),
    hasModule: Boolean(p.module),
    hasOptions: Boolean(p.options),
    curatedPoolCount: p.curatedPools?.length ?? 0,
    musicPackCount: p.musicPacks?.length ?? 0,
    spriteCount: p.sprites?.length ?? 0,
    hasPlando: p.plando !== undefined,
    hidden: bundle.hidden,
    hasRevealPassword: bundle.hasRevealPassword,
  };
}
