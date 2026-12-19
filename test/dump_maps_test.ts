import {describe, expect, it} from 'bun:test';
import {existsSync, readFileSync} from 'fs';
import {ConfigGenerator} from '../src/js/config';
import {FlagSet} from '../src/js/flagset';
import {compressMapData, moveScreensIntoExpandedRom} from '../src/js/pass/compressmapdata';
import {shuffleMazes} from '../src/js/pass/shufflemazes';
import {writeLocationsFromMeta} from '../src/js/pass/writelocationsfrommeta';
import * as patch from '../src/js/patch';
import {Random} from '../src/js/random';
import {Rom} from '../src/js/rom';
import {dumpAreaMapsZip, renderAreaMaps} from '../src/js/tools/dump_maps';

const ROM_PATH = 'Crystalis.nes';

describe.skipIf(!existsSync(ROM_PATH))('dump_maps dev tool', () => {
  it('generates a valid ZIP of area PNGs from a vanilla .nes ROM', () => {
    const bytes = new Uint8Array(readFileSync(ROM_PATH));
    const zip = dumpAreaMapsZip(bytes, {scale: 4});
    // PKZIP local file header signature
    expect(zip[0]).toBe(0x50);
    expect(zip[1]).toBe(0x4b);
    expect(zip[2]).toBe(0x03);
    expect(zip[3]).toBe(0x04);
    expect(zip.length).toBeGreaterThan(100_000);
  }, 15000);

  it('rejects non-power-of-two scale factors', () => {
    const bytes = new Uint8Array(readFileSync(ROM_PATH));
    expect(() => renderAreaMaps(bytes, {scale: 3, regions: ['08-goa-valley']})).toThrow();
    expect(() => renderAreaMaps(bytes, {scale: 0, regions: ['08-goa-valley']})).toThrow();
  });

  it('renders an in-memory shuffled Rom (maps.overworldMaps) at scale 4 and 8', () => {
    const orig = new Uint8Array(readFileSync(ROM_PATH));
    const rom = new Rom(patch.expandRom(orig.slice(), false));
    rom.locations.WaterfallValleyNorth.spawns =
      rom.locations.WaterfallValleyNorth.spawns.filter(
        s => !(s.isTrigger() && s.id === 0x8d),
      );
    compressMapData(rom);
    moveScreensIntoExpandedRom(rom);
    const flags = FlagSet.fromConfig(ConfigGenerator.fromJson({
      maps: {overworldMaps: true},
    })).filterRandom(new Random(1));
    shuffleMazes(rom, flags, new Random(1));
    writeLocationsFromMeta(rom);

    const maps4 = renderAreaMaps(rom, {scale: 4, regions: ['08-goa-valley', '03-cordel-plains']});
    const maps8 = renderAreaMaps(rom, {scale: 8, regions: ['08-goa-valley']});
    expect(maps4.length).toBe(2);
    expect(maps8.length).toBe(1);
    // Valid PNG magic header
    for (const m of [...maps4, ...maps8]) {
      expect(m.png[0]).toBe(137);
      expect(m.png[1]).toBe(80);
      expect(m.png[2]).toBe(78);
      expect(m.png[3]).toBe(71);
    }
    expect(maps8[0].width).toBeLessThan(maps4.find(m => m.slug === '08-goa-valley')!.width);
  }, 15000);
});
