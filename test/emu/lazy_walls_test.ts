import {describe, expect, it} from 'bun:test';
import {ConfigGenerator} from '../../src/js/config';
import {FlagSet} from '../../src/js/flagset';
import {BTN, CrystalisHarness, HAS_EMU_DEPS} from './harness';

const describeEmu = HAS_EMU_DEPS ? describe : describe.skip;

// SRAM addresses from src/asm/01_init.s
const LAZY_WALL_OFFSET = 0x61ef;
const LAST_WALL_CAM_X = 0x61f0;
const LAST_WALL_CAM_Y = 0x61f1;
const LAZY_WALL_SLOT_IDX = 0x61f2; // 4 bytes: slots $1a..$1d

describeEmu('Lazy off-screen wall/bridge eviction & streaming', () => {
  it('streams Oasis Cave Main ($91) bridges in slots $1a..$1d and populates extra enemies in $0d..$19', async () => {
    const flags = FlagSet.fromConfig(ConfigGenerator.fromJson({
      enemies: {randomizeEnemies: 1},
    }));
    const emu = await CrystalisHarness.create({flags, seed: 1});
    emu.bootToGameplay();

    const ram = emu.nes.cpu.ram;
    const readSram = (addr: number) => emu.nes.mmap.prgRam[addr - 0x6000];
    // 1. Warp to a non-lazy-wall location (Valley of Wind $03): LazyWallOffset must be 0.
    emu.warp(0x03, 0);
    emu.step(10);
    expect(readSram(LAZY_WALL_OFFSET)).toBe(0);
    expect(emu.fault).toBeNull();

    // 2. Warp to Oasis Cave Main ($91), which has 11 bridges/walls.
    emu.resetToBase();
    emu.warp(0x91, 0);
    emu.step(15);
    expect(emu.location).toBe(0x91);
    expect(emu.fault).toBeNull();

    // LazyWallOffset must be non-zero (lazy wall section present after normal spawns).
    const lazyOff = readSram(LAZY_WALL_OFFSET);
    expect(lazyOff).toBeGreaterThan(5);

    // Count active normal enemies/objects in $0d..$19 (Oasis Cave Main now has ~8 enemies vs 2 vanilla!).
    let activeNormal = 0;
    for (let slot = 0x0d; slot <= 0x19; slot++) {
      if (ram[0x04a0 + slot] !== 0) activeNormal++;
    }
    expect(activeNormal).toBeGreaterThanOrEqual(5);

    // Every active wall in $1a..$1d must be within the current 2x2 camera window ($03..$03+1, $05..$05+1).
    const checkLazyWallWindow = (): number => {
      const camX = ram[0x03];
      const camY = ram[0x05];
      expect(readSram(LAST_WALL_CAM_X)).toBe(camX);
      expect(readSram(LAST_WALL_CAM_Y)).toBe(camY);
      let activeWalls = 0;
      for (let slot = 0x1a; slot <= 0x1d; slot++) {
        const action = ram[0x04a0 + slot];
        if (action !== 0) {
          activeWalls++;
          const sx = ram[0x90 + slot];
          const sy = ram[0xd0 + slot];
          const dx = (sx - camX) & 0xff;
          const dy = (sy - camY) & 0xff;
          expect(dx).toBeLessThan(2);
          expect(dy).toBeLessThan(2);
          expect(readSram(LAZY_WALL_SLOT_IDX + (slot - 0x1a))).toBeGreaterThanOrEqual(lazyOff);
        }
      }
      return activeWalls;
    };

    // Move camera + player over bridge screens (e.g. (1,5) has bridge at 58 17, (2,4) at 48 27,
    // (4,3) at 3b 46, then back to (0,6) where no bridge is in range -> verify eviction!).
    let totalWallsSeen = 0;
    for (const [tx, ty] of [[1, 5], [2, 4], [4, 3], [2, 1], [5, 5]]) {
      ram[0x90] = tx; ram[0x91] = tx;
      ram[0x70] = 0x80; ram[0x71] = 0x80;
      ram[0xd0] = ty; ram[0xd1] = ty;
      ram[0xb0] = 0x80; ram[0xb1] = 0x80;
      // Snap camera ($02..$05) and previous camera ($3c..$3f) to the target screen.
      ram[0x03] = tx; ram[0x3d] = tx;
      ram[0x02] = 0x00; ram[0x3c] = 0x00;
      ram[0x05] = ty; ram[0x3f] = ty;
      ram[0x04] = 0x00; ram[0x3e] = 0x00;
      emu.step(2);
      expect(emu.fault).toBeNull();
      totalWallsSeen += checkLazyWallWindow();
    }
    // Must have streamed multiple bridges/walls on demand across these screens!
    expect(totalWallsSeen).toBeGreaterThanOrEqual(3);

    // Now snap to (0, 6) where no bridges are in the 2x2 window: all $1a..$1d slots must evict!
    ram[0x90] = 0; ram[0x91] = 0;
    ram[0xd0] = 6; ram[0xd1] = 6;
    ram[0x03] = 0; ram[0x3d] = 0;
    ram[0x05] = 6; ram[0x3f] = 6;
    emu.step(2);
    expect(emu.fault).toBeNull();
    expect(checkLazyWallWindow()).toBe(0);

    // 3. Also verify Goa Fortress - Sabera ($ab, 9 walls) loads and walks cleanly.
    emu.resetToBase();
    emu.warp(0xab, 0);
    emu.step(15);
    expect(emu.location).toBe(0xab);
    expect(readSram(LAZY_WALL_OFFSET)).toBeGreaterThan(5);
    emu.step(20, [BTN.UP]);
    expect(emu.fault).toBeNull();
  });

  it('caps flyers at <= 2 in Oasis Cave Main ($91) when populating extra lazy-wall enemies', async () => {
    const flags = FlagSet.fromConfig(ConfigGenerator.fromJson({
      enemies: {randomizeEnemies: 1},
    }));
    for (const seed of [1, 2, 3, 4, 5]) {
      const emu = await CrystalisHarness.create({flags, seed});
      emu.bootToGameplay();
      emu.warp(0x91, 0);
      emu.step(15);
      expect(emu.fault).toBeNull();
      // Action $45 = flyers (mosquitos/birds/devils/medusa heads), $40 = bats/moths
      let flyers = 0;
      let totalMobs = 0;
      for (let slot = 0x0d; slot <= 0x19; slot++) {
        const act = emu.read(0x04a0 + slot) & 0x7f;
        if (act === 0) continue;
        totalMobs++;
        if (act === 0x45 || act === 0x40) flyers++;
      }
      expect(totalMobs).toBeGreaterThanOrEqual(5);
      expect(flyers).toBeLessThanOrEqual(2);
    }
  }, 30000);
});
