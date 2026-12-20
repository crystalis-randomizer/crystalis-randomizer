import {describe, expect, it} from 'bun:test';
import {existsSync, readFileSync} from 'fs';
import {ConfigGenerator} from '../src/js/config';
import {FlagSet} from '../src/js/flagset';
import * as patch from '../src/js/patch';
import {configVerificationHash, decodeGeneratorFromHash} from '../src/js/ui/presets';
import {
  buildCheckPermalink,
  formatBootConfigBlock,
  inesExpectedSize,
  readWatermark,
} from '../src/js/watermark';

const ROM_PATH = 'Crystalis.nes';

describe('formatBootConfigBlock', () => {
  it('formats short preset names including Standard+4 on 2 rows', () => {
    const blk = formatBootConfigBlock('a1b2c3d4', 'Standard+4');
    expect(blk.row1).toBe('  CONFIG     PRESET    ');
    expect(blk.row2).toBe('  A1B2C3D4   STANDARD+4');
    expect(blk.row3).toBeUndefined();
  });

  it('wraps longer preset/module chains cleanly onto rows 3-4', () => {
    const blk = formatBootConfigBlock('deadbeef', 'Standard + Overworld');
    expect(blk.row1).toBe('  CONFIG     PRESET    ');
    expect(blk.row2).toBe('  DEADBEEF   STANDARD +');
    expect(blk.row3).toBe('  OVERWORLD            ');
  });
});

describe.skipIf(!existsSync(ROM_PATH))('ROM v2 trailing watermark & /check round-trip', () => {
  it('appends full encoded config past CHR (0B PRG used), updates boot screen, and round-trips via /check', async () => {
    const orig = new Uint8Array(readFileSync(ROM_PATH));
    const gen = ConfigGenerator.fromJson({
      maps: {overworldMaps: true},
      triggers: {bidirectionalBoat: true},
    });
    const flags = FlagSet.fromConfig(gen);
    const expectedHash = configVerificationHash(gen);
    const seed = 0x12345678;

    const log: {presetName?: string} = {presetName: 'Standard+4'};
    const [shuffled, crc] = await patch.shuffle(orig.slice(), seed, flags, undefined, log);

    // 0. Watermark sits strictly in trailing overdump space past the end of CHR!
    const expectedSize = inesExpectedSize(shuffled)!;
    expect(expectedSize).toBe(655376);
    expect(shuffled.length).toBeGreaterThan(expectedSize);

    // 1. Read v2 watermark back from the shuffled ROM.
    const wm = readWatermark(shuffled);
    expect(wm.format).toBe('v2');
    if (wm.format !== 'v2') throw new Error('expected v2');
    expect(wm.seed).toBe('12345678');
    expect(wm.crc).toBe(crc.toString(16).padStart(8, '0'));
    expect(wm.cfgHash).toBe(expectedHash);
    expect(wm.name).toBe('Standard+4');

    // 2. Permalink & reroll links decode cleanly back to the exact same ConfigGenerator!
    const {query, permalink, rerollQuery, rerollLink} = buildCheckPermalink(wm);
    expect(query).toContain(`cfg=${wm.cfg}`);
    expect(query).toContain('seed=12345678');
    expect(permalink).toContain(`#${query}`);
    expect(rerollQuery).toContain(`cfg=${wm.cfg}`);
    expect(rerollQuery).not.toContain('seed=');
    expect(rerollQuery).not.toContain('crc=');
    expect(rerollLink).toContain(`#${rerollQuery}`);

    const decoded = decodeGeneratorFromHash(`#${query}`);
    expect(decoded.gen).toBeDefined();
    expect(configVerificationHash(decoded.gen!)).toBe(expectedHash);
    expect(decoded.seed).toBe('12345678');
    expect(decoded.name).toBe('Standard+4');

    // 3. Name-Entry computer boot screen ($277ff) contains CONFIG/PRESET + cfgHash + STANDARD+4.
    const prg = shuffled.subarray(16);
    const readIntercalated = (idx: number, len: number) =>
      Array.from({length: len}, (_, i) => String.fromCharCode(prg[idx + 2 * i])).join('');
    const row1 = readIntercalated(0x277ff, 23);
    const row2 = readIntercalated(0x27800, 23);
    expect(row1).toContain('CONFIG');
    expect(row1).toContain('PRESET');
    expect(row2).toContain(expectedHash.toUpperCase());
    expect(row2).toContain('STANDARD+4');

    // 4. Legacy v1 fallback: trimming trailing overdump bytes falls back cleanly to v1 reader.
    const trimmed = shuffled.slice(0, expectedSize);
    const v1 = readWatermark(trimmed);
    expect(v1.format).toBe('v1');
    expect(v1.seed).toBe('12345678');
    expect(v1.crc).toBe(crc.toString(16).padStart(8, '0'));
  }, 20000);
});
