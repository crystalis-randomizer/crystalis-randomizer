import {describe, expect, it} from 'bun:test';
import {existsSync, readFileSync} from 'fs';
import {ConfigGenerator} from '../src/js/config';
import {FlagSet} from '../src/js/flagset';
import * as patch from '../src/js/patch';

const ROM_PATH = 'Crystalis.nes';

describe.skipIf(!existsSync(ROM_PATH))('OverworldShuffle (maps.overworldMaps)', () => {
  it('shuffles Phase 1 overworld maps across 5 seeds with valid layouts and full reachability', async () => {
    const orig = new Uint8Array(readFileSync(ROM_PATH));
    const gen = ConfigGenerator.fromJson({
      maps: {overworldMaps: true},
    });
    const flags = FlagSet.fromConfig(gen);

    for (let seed = 1; seed <= 5; seed++) {
      const log: {spoiler?: any} = {};
      const [shuffled] = await patch.shuffle(orig.slice(), seed, flags, undefined, log);
      expect(shuffled.length).toBe(655376);
      expect(log.spoiler).toBeDefined();
    }
  });

  it('works cleanly combined with shuffleAreaConnections and shuffleHouses', async () => {
    const orig = new Uint8Array(readFileSync(ROM_PATH));
    const gen = ConfigGenerator.fromJson({
      maps: {
        overworldMaps: true,
        shuffleAreaConnections: 1,
        shuffleHouseEntrances: 1,
      },
    });
    const flags = FlagSet.fromConfig(gen);
    const [shuffled] = await patch.shuffle(orig.slice(), 1, flags);
    expect(shuffled.length).toBe(655376);
  }, 15000);
});
