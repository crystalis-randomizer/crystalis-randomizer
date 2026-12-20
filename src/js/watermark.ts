import {crc32} from './crc32';

/**
 * Self-identifying v2 ROM watermark appended in trailing overdump space past
 * the end of CHR (0 bytes of PRG consumed!) so `/check` can recover the exact
 * version, seed, CRC, preset name, and full encoded ConfigGenerator string
 * from any shuffled ROM.
 */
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
 * Computes the standard iNES file size (header + trainer + PRG + CHR) for a
 * `.nes` buffer, or returns `undefined` if no iNES header is present.
 */
export function inesExpectedSize(rom: Uint8Array): number | undefined {
  if (
    rom.length < 16 ||
    rom[0] !== 0x4e || rom[1] !== 0x45 ||
    rom[2] !== 0x53 || rom[3] !== 0x1a
  ) {
    return undefined;
  }
  return 16 + (rom[6] & 4 ? 512 : 0) + (rom[4] << 14) + (rom[5] << 13);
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
 *   Row 1: "  CONFIG     PRESET    "
 *   Row 2: "  <8-HEX>   <NAME10>   "
 *   Row 3-4 (optional, only if name > 10 chars): wrapped remainder.
 */
export function formatBootConfigBlock(cfgHash: string, rawName?: string): {
  row1: string;
  row2: string;
  row3?: string;
  row4?: string;
} {
  const hashUpper = cfgHash.slice(0, 8).toUpperCase().padEnd(8, '0');
  const label = sanitizeBootLabel(rawName || 'CUSTOM') || 'CUSTOM';
  const row1 = '  CONFIG     PRESET    ';
  const firstWidth = 10; // cols 13..22 (fits e.g. "STANDARD+4" on a single line)
  if (label.length <= firstWidth) {
    const row2 = `  ${hashUpper}   ${label.padEnd(firstWidth, ' ')}`;
    return {row1, row2};
  }
  // Prefer breaking at a space within firstWidth so words don't split mid-word.
  let split = label.lastIndexOf(' ', firstWidth);
  if (split <= 0) split = firstWidth;
  const firstPart = label.slice(0, split).trim().padEnd(firstWidth, ' ');
  const row2 = `  ${hashUpper}   ${firstPart}`;
  const rest = label.slice(split).trim();
  const row3 = `  ${rest.slice(0, 21)}`.padEnd(23, ' ');
  const row4 = rest.length > 21
    ? `  ${rest.slice(21, 42)}`.padEnd(23, ' ')
    : ' '.repeat(23);
  return {row1, row2, row3, row4};
}

/**
 * Appends a self-identifying v2 watermark (`CRYR2WM\0` + uint16be length + UTF-8 JSON)
 * in trailing overdump space past the end of CHR, returning a new Uint8Array.
 * Consumes 0 bytes of PRG/CHR ROM space.
 */
export function appendWatermark(
  rom: Uint8Array,
  info: Omit<V2Watermark, 'format'>,
): Uint8Array {
  const payloadObj: Record<string, string> = {
    v: info.version,
    seed: info.seed,
    crc: info.crc,
    cfg: info.cfg,
    cfgHash: info.cfgHash,
  };
  if (info.name) payloadObj.name = info.name;
  const payload = new TextEncoder().encode(JSON.stringify(payloadObj));
  if (payload.length > 0xffff) return rom;
  const out = new Uint8Array(rom.length + MAGIC.length + 2 + payload.length);
  out.set(rom, 0);
  const base = rom.length;
  for (let i = 0; i < MAGIC.length; i++) out[base + i] = MAGIC[i];
  out[base + MAGIC.length] = (payload.length >>> 8) & 0xff;
  out[base + MAGIC.length + 1] = payload.length & 0xff;
  out.set(payload, base + MAGIC.length + 2);
  return out;
}

function matchMagic(buf: Uint8Array, offset: number): boolean {
  if (offset < 0 || offset + MAGIC.length + 2 > buf.length) return false;
  for (let i = 0; i < MAGIC.length; i++) {
    if (buf[offset + i] !== MAGIC[i]) return false;
  }
  return true;
}

function tryReadV2At(buf: Uint8Array, offset: number): V2Watermark | undefined {
  if (!matchMagic(buf, offset)) return undefined;
  const len = (buf[offset + MAGIC.length] << 8) | buf[offset + MAGIC.length + 1];
  if (len <= 0 || offset + MAGIC.length + 2 + len > buf.length) return undefined;
  try {
    const json = new TextDecoder().decode(
      buf.subarray(offset + MAGIC.length + 2, offset + MAGIC.length + 2 + len),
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
 * Reads either a v2 watermark (`CRYR2WM\0`, checked first in trailing overdump
 * space past CHR, then scanned across the file) or falls back to the legacy v1
 * Name-Entry computer interleaved ASCII watermark (`$277d4..$2788d`).
 */
export function readWatermark(romOrPrg: Uint8Array): WatermarkInfo {
  const expected = inesExpectedSize(romOrPrg);
  const prg = expected != null ? romOrPrg.subarray(16) : romOrPrg;

  // 1. Fast path: trailing overdump watermark immediately after CHR.
  if (expected != null && romOrPrg.length > expected) {
    const trailing = tryReadV2At(romOrPrg, expected);
    if (trailing) return trailing;
  }

  // 2. Fallback scan across buffer (covers any alternate offset).
  const scanLimit = romOrPrg.length - (MAGIC.length + 2);
  for (let off = 0; off <= scanLimit; off++) {
    if (romOrPrg[off] === MAGIC[0] && romOrPrg[off + 1] === MAGIC[1]) {
      const found = tryReadV2At(romOrPrg, off);
      if (found) return found;
    }
  }

  // 3. Legacy v1 fallback: read interleaved boot-screen text at $277d4..$2788d.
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
 * Builds the query strings, exact-seed permalink, and same-config reroll link
 * (without seed/crc) for `/check`.
 */
export function buildCheckPermalink(wm: WatermarkInfo): {
  query: string;
  permalink: string;
  rerollQuery: string;
  rerollLink: string;
} {
  const sha = /\./.test(wm.version) ? wm.version : `sha/${wm.version}`;
  if (wm.format === 'v2') {
    const baseParts = [`cfg=${wm.cfg}`];
    if (wm.name) baseParts.push(`name=${encodeURIComponent(wm.name)}`);
    const rerollQuery = baseParts.join('&');
    const query = [...baseParts, `seed=${wm.seed}`, `crc=${wm.crc}`].join('&');
    return {
      query,
      permalink: `https://crystalisrandomizer.com/${sha}/#${query}`,
      rerollQuery,
      rerollLink: `https://crystalisrandomizer.com/${sha}/#${rerollQuery}`,
    };
  }
  const rerollQuery = `flags=${wm.flags.replace(/ /g, '')}`;
  const query = `${rerollQuery}&seed=${wm.seed}&crc=${wm.crc}`;
  return {
    query,
    permalink: `https://crystalisrandomizer.com/${sha}/#${query}`,
    rerollQuery,
    rerollLink: `https://crystalisrandomizer.com/${sha}/#${rerollQuery}`,
  };
}
