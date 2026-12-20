import {crc32} from './crc32';

/**
 * Self-identifying v2 ROM watermark embedded at the end of Plane 6 ($6f800..$6ffff,
 * 2 KB unused PRG region) so `/check` can recover the exact version, seed, CRC,
 * preset name, and full encoded ConfigGenerator string from any shuffled ROM.
 */
export const WATERMARK_PRG_OFFSET = 0x6f800;
export const WATERMARK_MAX_BYTES = 0x800; // 2048 bytes ($6f800..$6ffff)
const MAGIC = [0x43, 0x52, 0x59, 0x52, 0x32, 0x57, 0x4d, 0x00]; // "CRYR2WM\0"

export interface V2Watermark {
  format: 'v2';
  version: string;
  seed: string;
  crc: string;
  cfg: string;
  cfgHash: string;
  name?: string;
}

export interface V1Watermark {
  format: 'v1';
  version: string;
  seed: string;
  flags: string;
  crc: string;
}

export type WatermarkInfo = V2Watermark | V1Watermark;

export function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Computes the 8-hex-char verification hash of a binary-serialized
 * seed-affecting ConfigGenerator (matching `configVerificationHash` in UI).
 */
export function configHashFromBytes(bytes: Uint8Array): string {
  return crc32(bytes).toString(16).padStart(8, '0');
}

/**
 * Sanitizes a preset/module label for the NES Name-Entry computer font
 * (uppercase ASCII A-Z, 0-9, space, and safe punctuation).
 */
export function sanitizeBootLabel(name: string): string {
  return name
    .toUpperCase()
    .replace(/[^A-Z0-9 +\-./:_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Formats the 4x23-char Name-Entry computer config block:
 *   Row 1: "  CONFIG      PRESET   "
 *   Row 2: "  <8-HEX>     <NAME9>  "
 *   Row 3-4 (optional, only if name > 9 chars): wrapped remainder.
 */
export function formatBootConfigBlock(cfgHash: string, rawName?: string): {
  row1: string;
  row2: string;
  row3?: string;
  row4?: string;
} {
  const hashUpper = cfgHash.slice(0, 8).toUpperCase().padEnd(8, '0');
  const label = sanitizeBootLabel(rawName || 'CUSTOM') || 'CUSTOM';
  const row1 = '  CONFIG      PRESET   ';
  const firstWidth = 9; // cols 14..22 (aligned with SEED / PRESET)
  if (label.length <= firstWidth) {
    const row2 = `  ${hashUpper}    ${label.padEnd(firstWidth, ' ')}`;
    return {row1, row2};
  }
  // Prefer breaking at a space within firstWidth so words don't split mid-word.
  let split = label.lastIndexOf(' ', firstWidth);
  if (split <= 0) split = firstWidth;
  const firstPart = label.slice(0, split).trim().padEnd(firstWidth, ' ');
  const row2 = `  ${hashUpper}    ${firstPart}`;
  const rest = label.slice(split).trim();
  const row3 = `  ${rest.slice(0, 21)}`.padEnd(23, ' ');
  const row4 = rest.length > 21
    ? `  ${rest.slice(21, 42)}`.padEnd(23, ' ')
    : ' '.repeat(23);
  return {row1, row2, row3, row4};
}

/**
 * Writes a v2 watermark payload into `rom` (full iNES file with 16-byte header)
 * at PRG offset `WATERMARK_PRG_OFFSET` ($6f800).
 */
export function writeWatermark(
  rom: Uint8Array,
  info: Omit<V2Watermark, 'format'>,
): boolean {
  const base = 0x10 + WATERMARK_PRG_OFFSET;
  if (rom.length < base + WATERMARK_MAX_BYTES) return false;
  const payloadObj: Record<string, string> = {
    v: info.version,
    seed: info.seed,
    crc: info.crc,
    cfg: info.cfg,
    cfgHash: info.cfgHash,
  };
  if (info.name) payloadObj.name = info.name;
  const payload = new TextEncoder().encode(JSON.stringify(payloadObj));
  if (MAGIC.length + 2 + payload.length > WATERMARK_MAX_BYTES) return false;
  for (let i = 0; i < MAGIC.length; i++) rom[base + i] = MAGIC[i];
  rom[base + MAGIC.length] = (payload.length >>> 8) & 0xff;
  rom[base + MAGIC.length + 1] = payload.length & 0xff;
  rom.set(payload, base + MAGIC.length + 2);
  return true;
}

function matchMagic(prg: Uint8Array, offset: number): boolean {
  if (offset < 0 || offset + MAGIC.length + 2 > prg.length) return false;
  for (let i = 0; i < MAGIC.length; i++) {
    if (prg[offset + i] !== MAGIC[i]) return false;
  }
  return true;
}

function tryReadV2At(prg: Uint8Array, offset: number): V2Watermark | undefined {
  if (!matchMagic(prg, offset)) return undefined;
  const len = (prg[offset + MAGIC.length] << 8) | prg[offset + MAGIC.length + 1];
  if (len <= 0 || offset + MAGIC.length + 2 + len > prg.length) return undefined;
  try {
    const json = new TextDecoder().decode(
      prg.subarray(offset + MAGIC.length + 2, offset + MAGIC.length + 2 + len),
    );
    const parsed = JSON.parse(json);
    if (typeof parsed?.cfg !== 'string' || typeof parsed?.seed !== 'string') return undefined;
    return {
      format: 'v2',
      version: String(parsed.v ?? ''),
      seed: String(parsed.seed ?? '').toLowerCase(),
      crc: String(parsed.crc ?? '').toLowerCase(),
      cfg: String(parsed.cfg),
      cfgHash: String(parsed.cfgHash ?? '').toLowerCase(),
      name: typeof parsed.name === 'string' && parsed.name ? parsed.name : undefined,
    };
  } catch {
    return undefined;
  }
}

function readIntercalated(arr: Uint8Array, index: number, len: number): string {
  const chars: string[] = [];
  for (let i = 0; i < len; i++) {
    chars.push(String.fromCharCode(arr[index + 2 * i]));
  }
  return chars.join('');
}

/**
 * Reads either a v2 watermark (`CRYR2WM\0`) or falls back to the legacy v1
 * Name-Entry computer interleaved ASCII watermark. Accepts either a full `.nes`
 * buffer (with 16-byte iNES header) or raw PRG bytes.
 */
export function readWatermark(romOrPrg: Uint8Array): WatermarkInfo {
  const hasHeader =
    romOrPrg.length >= 16 &&
    romOrPrg[0] === 0x4e && romOrPrg[1] === 0x45 &&
    romOrPrg[2] === 0x53 && romOrPrg[3] === 0x1a;
  const prg = hasHeader ? romOrPrg.subarray(16) : romOrPrg;

  // Fast path: check canonical Plane 6 offset ($6f800).
  const direct = tryReadV2At(prg, WATERMARK_PRG_OFFSET);
  if (direct) return direct;

  // Fallback scan in case a future ROM moved the watermark block.
  const scanLimit = Math.min(prg.length, 0x80000) - (MAGIC.length + 2);
  for (let off = 0; off <= scanLimit; off++) {
    if (prg[off] === MAGIC[0] && prg[off + 1] === MAGIC[1]) {
      const found = tryReadV2At(prg, off);
      if (found) return found;
    }
  }

  // Legacy v1 fallback: read interleaved boot-screen text at $277d4..$2788d.
  const version = readIntercalated(prg, 0x277d4, 12).replace(/\s+$/, '').toLowerCase();
  const seed = readIntercalated(prg, 0x277ec, 8).trim().toLowerCase();
  let flags = readIntercalated(prg, 0x277ff, 23) + readIntercalated(prg, 0x27800, 23);
  if (readIntercalated(prg, 0x2782f, 23).trim()) {
    flags += readIntercalated(prg, 0x2782f, 23) + readIntercalated(prg, 0x27830, 23);
  }
  const crc = (readIntercalated(prg, 0x27885, 4) + readIntercalated(prg, 0x27886, 4)).toLowerCase();
  return {format: 'v1', version, seed, flags: flags.trim(), crc};
}

/**
 * Builds the query string and permalink URL for `/check`.
 */
export function buildCheckPermalink(wm: WatermarkInfo): {query: string; permalink: string} {
  const sha = /\./.test(wm.version) ? wm.version : `sha/${wm.version}`;
  if (wm.format === 'v2') {
    const parts = [`cfg=${wm.cfg}`];
    if (wm.name) parts.push(`name=${encodeURIComponent(wm.name)}`);
    parts.push(`seed=${wm.seed}`, `crc=${wm.crc}`);
    const query = parts.join('&');
    return {query, permalink: `https://crystalisrandomizer.com/${sha}/#${query}`};
  }
  const query = `flags=${wm.flags.replace(/ /g, '')}&seed=${wm.seed}&crc=${wm.crc}`;
  return {query, permalink: `https://crystalisrandomizer.com/${sha}/#${query}`};
}
