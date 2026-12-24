import { describe, it, expect } from 'bun:test';
import {
  packCryrBundle,
  summarizeCryrBundle,
  unpackCryrBundle,
  verifyRevealPassword,
} from '../../src/js/ui/bundle';
import { bytesToBase64Url } from '../../src/js/ui/presets';
import { Config, ConfigGenerator } from '../../src/js/config';

describe('.cryr binary bundle format', () => {
  it('round-trips a bundle with config, selective options, music packs, and sprites', async () => {
    const gen = ConfigGenerator.fromJson({maps: {overworldMaps: true}});
    const opts = new Config.OptionsGenerator();
    opts.fun = new Config.FunGenerator();
    opts.fun.randomizeMusic = true;

    const bytes = await packCryrBundle({
      version: 1,
      name: 'Tournament Pack',
      seed: 'deadbeef',
      config: bytesToBase64Url(gen.toBinary()),
      options: bytesToBase64Url(opts.toBinary()),
      musicPacks: [{id: 'abc', name: 'Test.json5', json5: '{single:[]}'}],
      sprites: [{id: 'def', name: 'Hero', nss: 'NSSDATA'}],
    });

    const unpacked = await unpackCryrBundle(bytes);
    expect(unpacked.obfuscated).toBe(false);
    expect(unpacked.hidden).toBe(false);
    const summary = summarizeCryrBundle(unpacked);
    expect(summary).toEqual({
      name: 'Tournament Pack',
      hasConfig: true,
      hasModule: false,
      hasOptions: true,
      musicPackCount: 1,
      spriteCount: 1,
      hasPlando: false,
      hidden: false,
      hasRevealPassword: false,
    });
    expect(unpacked.payload.musicPacks?.[0].json5).toBe('{single:[]}');
    expect(unpacked.payload.sprites?.[0].nss).toBe('NSSDATA');
  });

  it('supports obfuscated hidden bundles with author reveal password', async () => {
    const bytes = await packCryrBundle(
      {version: 1, name: 'Mystery Event', config: 'AAAA'},
      {hidden: true, revealPassword: 'secret-pass'},
    );

    // Payload should not contain plain-text title
    const rawStr = new TextDecoder().decode(bytes);
    expect(rawStr).not.toContain('Mystery Event');

    const unpacked = await unpackCryrBundle(bytes);
    expect(unpacked.obfuscated).toBe(true);
    expect(unpacked.hidden).toBe(true);
    expect(unpacked.hasRevealPassword).toBe(true);
    expect(await verifyRevealPassword(unpacked, 'wrong')).toBe(false);
    expect(await verifyRevealPassword(unpacked, 'secret-pass')).toBe(true);
  });
});
