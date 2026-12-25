import { describe, it, expect } from 'bun:test';
import {
  packCryrBundle,
  summarizeCryrBundle,
  unpackCryrBundle,
  verifyRevealPassword,
} from '../../src/js/ui/bundle';
import { decodePoolCode, encodePoolCode } from '../../src/js/ui/assets';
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
      curatedPoolCount: 0,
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

  it('round-trips hash-only curated pool share codes with uses overrides and duplicates', () => {
    const code = encodePoolCode({
      id: 'pool-1',
      name: 'Boss Rush',
      entries: [
        {trackId: '0123456789abcdef', usesOverride: ['Boss', 'Draygon']},
        {trackId: '0123456789abcdef'},
      ],
      createdAt: 1,
      updatedAt: 1,
    });
    expect(code.startsWith('mpool:')).toBe(true);
    expect(code.length).toBeLessThan(200);
    const decoded = decodePoolCode(code);
    expect(decoded.name).toBe('Boss Rush');
    expect(decoded.entries).toHaveLength(2);
    expect(decoded.entries[0].usesOverride).toEqual(['Boss', 'Draygon']);
    expect(decoded.entries[1].usesOverride).toBeUndefined();
  });
});
