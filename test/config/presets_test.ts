import {describe, it, expect} from 'bun:test';
import {Config, ConfigGenerator} from '../../src/js/config';
import {Script} from '../../src/js/config/runtime';
import {FlagSet} from '../../src/js/flagset';
import {Random} from '../../src/js/random';
import {
  base64UrlToBytes,
  bytesToBase64Url,
  configVerificationHash,
  decodeGeneratorFromHash,
} from '../../src/js/ui/presets';

describe('v2 preset encoding & verification', () => {
  it('round-trips ConfigGenerator with scripts and hideConfig via base64url', () => {
    const gen = new ConfigGenerator();
    gen.hideConfig = true;
    gen.scripts = ['chaos = rand() < 0.5'];
    gen.placement = new Config.PlacementGenerator();
    gen.placement.mimicCount = new Script('?');
    gen.maps = new Config.MapsGenerator();
    gen.maps.dungeonMaps = true;

    const encoded = bytesToBase64Url(gen.toBinary());
    const decoded = ConfigGenerator.fromBinary(base64UrlToBytes(encoded));
    expect(decoded.hideConfig).toBe(true);
    expect(decoded.scripts).toEqual(['chaos = rand() < 0.5']);
    expect(decoded.maps?.dungeonMaps).toBe(true);
    expect(decoded.placement?.mimicCount).toBeInstanceOf(Script);
    expect((decoded.placement?.mimicCount as Script).script).toBe('?');

    const fromHash = decodeGeneratorFromHash(`#cfg=${encoded}&name=Mystery%20Test&seed=abcd1234`);
    expect(fromHash.name).toBe('Mystery Test');
    expect(fromHash.seed).toBe('abcd1234');
    expect(fromHash.gen?.hideConfig).toBe(true);
  });

  it('excludes non-seed-affecting options from verification hash', () => {
    const g1 = new ConfigGenerator();
    g1.maps = new Config.MapsGenerator();
    g1.maps.dungeonMaps = true;

    const g2 = ConfigGenerator.fromBinary(g1.toBinary());
    g2.options = new Config.OptionsGenerator();
    g2.options.fun = new Config.FunGenerator();
    g2.options.fun.randomizeMusic = true;

    expect(configVerificationHash(g1)).toBe(configVerificationHash(g2));

    // Changing a seed-affecting field changes the hash.
    g2.maps!.dungeonMaps = false;
    expect(configVerificationHash(g1)).not.toBe(configVerificationHash(g2));
  });

  it('FlagSet.fromConfig preserves explicit ConfigGenerator across filterRandom', () => {
    const gen = new ConfigGenerator();
    gen.maps = new Config.MapsGenerator();
    gen.maps.wildWarpCount = 11;
    const fs = FlagSet.fromConfig(gen, '@Standard');
    const filtered = fs.filterRandom(new Random(42));
    expect(filtered.config.maps.wildWarpCount).toBe(11);
  });
});
