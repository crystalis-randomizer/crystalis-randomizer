import {describe, expect, it} from 'bun:test';
import {existsSync, readFileSync} from 'fs';
import {ConfigGenerator} from '../src/js/config';
import {FlagSet} from '../src/js/flagset';
import * as patch from '../src/js/patch';
import {configVerificationHash, decodeGeneratorFromHash} from '../src/js/ui/presets';
import {
  buildCheckPermalink,
  formatBootConfigBlock,
  readWatermark,
  WATERMARK_PRG_OFFSET,
} from '../src/js/watermark';

const ROM_PATH = 'Crystalis.nes';

describe('formatBootConfigBlock', () => {
  it('formats short preset names on 2 rows aligned with VERSION/SEED', () => {
    const blk = formatBootConfigBlock('a1b2c3d4', 'Standard');
    expect(blk.row1).toBe('  CONFIG      PRESET   ');
    expect(blk.row2).toBe('  A1B2C3D4    STANDARD ');
    expect(blk.row3).toBeUndefined();
  });

  it('wraps longer preset/module chains cleanly onto rows 3-4', () => {
    const blk = formatBootConfigBlock('deadbeef', 'Standard + Overworld');
    expect(blk.row1).toBe('  CONFIG      PRESET   ');
    expect(blk.row2).toBe('  DEADBEEF    STANDARD ');
    expect(blk.row3).toBe('  + OVERWORLD          ');
  });
});

describe.skipIf(!existsSync(ROM_PATH))('ROM v2 watermark & /check round-trip', () => {
  it('embeds full encoded config in shuffled ROM, updates boot screen, and round-trips via /check', async () => {
    const orig = new Uint8Array(readFileSync(ROM_PATH));
    const gen = ConfigGenerator.fromJson({
      maps: {overworldMaps: true},
      triggers: {bidirectionalBoat: true},
    });
    const flags = FlagSet.fromConfig(gen);
    const expectedHash = configVerificationHash(gen);
    const seed = 0x12345678;

    const log: {presetName?: string} = {presetName: 'Standard + OW'};
    const [shuffled, crc] = await patch.shuffle(orig.slice(), seed, flags, undefined, log);

    // 1. Read v2 watermark back from the shuffled ROM.
    const wm = readWatermark(shuffled);
    expect(wm.format).toBe('v2');
    if (wm.format !== 'v2') throw new Error('expected v2');
    expect(wm.seed).toBe('12345678');
    expect(wm.crc).toBe(crc.toString(16).padStart(8, '0'));
    expect(wm.cfgHash).toBe(expectedHash);
    expect(wm.name).toBe('Standard + OW');

    // 2. Permalink query decodes cleanly back to the exact same ConfigGenerator!
    const {query, permalink} = buildCheckPermalink(wm);
    expect(query).toContain(`cfg=${wm.cfg}`);
    expect(query).toContain('seed=12345678');
    expect(permalink).toContain(`#${query}`);

    const decoded = decodeGeneratorFromHash(`#${query}`);
    expect(decoded.gen).toBeDefined();
    expect(configVerificationHash(decoded.gen!)).toBe(expectedHash);
    expect(decoded.seed).toBe('12345678');
    expect(decoded.name).toBe('Standard + OW');

    // 3. Name-Entry computer boot screen ($277ff) contains CONFIG/PRESET + cfgHash (not legacy flags).
    const prg = shuffled.subarray(16);
    const readIntercalated = (idx: number, len: number) =>
      Array.from({length: len}, (_, i) => String.fromCharCode(prg[idx + 2 * i])).join('');
    const row1 = readIntercalated(0x277ff, 23);
    const row2 = readIntercalated(0x27800, 23);
    expect(row1).toContain('CONFIG');
    expect(row1).toContain('PRESET');
    expect(row2).toContain(expectedHash.toUpperCase());
    expect(row2).toContain('STANDARD');

    // 4. Legacy v1 fallback: if CRYR2WM magic is absent, readWatermark falls back cleanly.
    const legacy = shuffled.slice();
    legacy.fill(0, 16 + WATERMARK_PRG_OFFSET, 16 + WATERMARK_PRG_OFFSET + 16);
    const v1 = readWatermark(legacy);
    expect(v1.format).toBe('v1');
    expect(v1.seed).toBe('12345678');
    expect(v1.crc).toBe(crc.toString(16).padStart(8, '0'));
  }, 20000);
});
