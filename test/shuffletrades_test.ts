import {describe, expect, it} from 'bun:test';
import {existsSync, readFileSync} from 'fs';
import * as path from 'path';
import {Config, ConfigGenerator} from '../src/js/config';
import {FlagSet} from '../src/js/flagset';

const ROM_PATH = 'Crystalis.nes';
const PATCH_BUNDLE_PATH = path.resolve(import.meta.dir, '../target/debug/js/patch.js');

describe.skipIf(!existsSync(ROM_PATH) || !existsSync(PATCH_BUNDLE_PATH))(
    'shuffleTrades Aryllis Change requirement', () => {
  it('patches $d4b5 (aryllisWant) to the shuffled item Aryllis wants, not hardcoded Kirisa Plant', async () => {
    const patch = await import(PATCH_BUNDLE_PATH);
    const orig = new Uint8Array(readFileSync(ROM_PATH));

    // Find a seed where Aryllis wants something other than Kirisa Plant (0x3c -> 0x20).
    let testedShuffled = false;
    for (let seed = 1; seed <= 10; seed++) {
      const flags = FlagSet.fromConfig(ConfigGenerator.fromJson({
        presets: [Config.Preset.STANDARD],
        towns: {shuffleTrades: true},
      }));
      const log: {spoiler?: any} = {};
      const [shuffled] = await patch.shuffle(orig.slice(), seed, flags, undefined, log);

      // Bank fe $d4b5 -> PRG offset $7d4b5 -> iNES file offset $7d4c5.
      const patchedByte = shuffled[0x10 + 0x7d4b5];
      // Look up which item Aryllis wants in the spoiler trades list.
      const trades: Array<{itemId: number; item: string; npc: string}> = log.spoiler?.trades ?? [];
      const aryllisTrade = trades.find(t => t.npc === 'Aryllis');
      expect(aryllisTrade).toBeDefined();
      const expectedEquipId = aryllisTrade!.itemId - 0x1c;
      expect(patchedByte).toBe(expectedEquipId);
      if (expectedEquipId !== 0x20) {
        testedShuffled = true;
        break;
      }
    }
    expect(testedShuffled).toBe(true);
  });

  it('keeps $d4b5 as ITEM_KIRISA_PLANT ($20) when shuffleTrades is false', async () => {
    const patch = await import(PATCH_BUNDLE_PATH);
    const orig = new Uint8Array(readFileSync(ROM_PATH));
    const flags = FlagSet.fromConfig(ConfigGenerator.fromJson({
      presets: [Config.Preset.STANDARD],
      towns: {shuffleTrades: false},
    }));
    const [shuffled] = await patch.shuffle(orig.slice(), 1, flags);
    expect(shuffled[0x10 + 0x7d4b5]).toBe(0x20);
  });
});
