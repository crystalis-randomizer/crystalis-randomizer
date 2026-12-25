import {describe, it, expect} from 'bun:test';
import {Config, ConfigGenerator} from '../../src/js/config';
import {FlagSet} from '../../src/js/flagset';
import {CrystalisHarness, HAS_EMU_DEPS} from './harness';

const describeEmu = HAS_EMU_DEPS ? describe : describe.skip;

// Minimal valid 5-channel FTM binary (matches FtRandoLib LibraryTests.cs test vector)
const MINIMAL_FTM_B64 = 'EAAPAA8ADwAPAAAQDrgLABIAGgABQAaWAAAcACYAKgAqACoAKgCIAAA/AD8=';

const SYNTHETIC_LIBRARY = JSON.stringify({
  single: [
    {
      title: 'Synthetic Town',
      author: 'Test',
      uses: ['Town', 'Overworld', 'Dungeon', 'Boss', 'Sea', 'Draygon', 'Mesia', 'Credits'],
      primary_square_chan: 0,
      data: MINIMAL_FTM_B64,
    },
    {
      title: 'Synthetic Alt',
      author: 'Test',
      uses: ['Town', 'Dungeon', 'Boss'],
      primary_square_chan: 1,
      data: MINIMAL_FTM_B64,
    },
  ],
});

describeEmu('Custom FamiTracker music integration (headless jsnesx)', () => {
  it('preserves race-fair CRC32 and boots cleanly with custom FT music across areas', async () => {
    const base = await CrystalisHarness.create({flags: '@Standard', seed: 42});
    const custom = await CrystalisHarness.create({
      flags: '@Standard',
      seed: 42,
      customMusic: {
        enabled: true,
        libraries: [SYNTHETIC_LIBRARY],
        includeBuiltin: false,
        musicSeed: 999,
      },
    });

    // Race-fair CRC must be identical regardless of custom music
    expect(custom.crc).toBe(base.crc);
    expect(custom.musicLog).toContain('Synthetic Town');
    expect(custom.musicLog).toContain('Shyron:');

    custom.bootToGameplay();
    expect(custom.mainLoopMode).toBe(1);
    expect(custom.gameMode).toBe(8);
    expect(custom.fault).toBeNull();

    // FT wrapper initialized ($07d4 == $ff) and active FT engine flag ($6ce5 != 0)
    expect(custom.read(0x07d4)).toBe(0xff);

    // Map geometry/plane loaded by $e628..$e639 ($62fc..$62ff) must match base ROM exactly
    base.bootToGameplay();
    for (const addr of [0x62fc, 0x62fd, 0x62fe, 0x62ff]) {
      expect(custom.read(addr)).toBe(base.read(addr));
    }

    // Warp across Leaf ($02), Valley of Wind ($03), Shyron ($8c), and Vampire boss room ($0e)
    for (const loc of [0x02, 0x03, 0x8c, 0x0e]) {
      base.warp(loc, 0);
      custom.warp(loc, 0);
      base.step(10);
      custom.step(60);
      expect(custom.fault).toBeNull();
      for (const addr of [0x62fc, 0x62fd, 0x62fe, 0x62ff]) {
        expect(custom.read(addr)).toBe(base.read(addr));
      }
    }
  });

  it('boots cleanly with custom music + overworld_maps + town_maps + shuffle_npcs', async () => {
    const flags = FlagSet.fromConfig(ConfigGenerator.fromJson({
      presets: [Config.Preset.STANDARD],
      maps: {overworldMaps: true, townMaps: true},
      towns: {shuffleNpcs: true},
    }));
    const emu = await CrystalisHarness.create({
      flags,
      seed: 7,
      customMusic: {
        enabled: true,
        libraries: [SYNTHETIC_LIBRARY],
        includeBuiltin: true,
      },
    });
    emu.bootToGameplay();
    emu.warp(0x02, 0);
    emu.step(60);
    expect(emu.fault).toBeNull();
    expect(emu.read(0x07d4)).toBe(0xff);
  });

  it('respects options.accessibility.disableMusic over custom music', async () => {
    const flags = FlagSet.fromConfig(ConfigGenerator.fromJson({
      presets: [Config.Preset.STANDARD],
      options: {accessibility: {disableMusic: true}},
    }));
    const emu = await CrystalisHarness.create({
      flags,
      seed: 1,
      customMusic: {
        enabled: true,
        libraries: [SYNTHETIC_LIBRARY],
        includeBuiltin: false,
      },
    });
    expect(emu.musicLog).toBeUndefined();
    emu.bootToGameplay();
    emu.step(30);
    expect(emu.fault).toBeNull();
  });
});
