import {describe, expect, it} from 'bun:test';
import {existsSync, readFileSync} from 'fs';
import {ConfigGenerator} from '../../src/js/config';
import {FlagSet} from '../../src/js/flagset';
import {World} from '../../src/js/logic/world';
import * as patch from '../../src/js/patch';
import {Random} from '../../src/js/random';
import {Rom} from '../../src/js/rom';
import {BTN, CrystalisHarness, HAS_EMU_DEPS} from './harness';

const describeEmu = HAS_EMU_DEPS ? describe : describe.skip;
const ROM_PATH = 'Crystalis.nes';

describe.skipIf(!existsSync(ROM_PATH))('bidirectional_boat logic', () => {
  it('adds reverse Angry Sea -> Portoa boat exit only when bidirectionalBoat = true', async () => {
    const orig = new Uint8Array(readFileSync(ROM_PATH));
    const countSeaToPortoa = async (bidirectionalBoat: boolean) => {
      const flags = FlagSet.fromConfig(ConfigGenerator.fromJson({
        triggers: {bidirectionalBoat},
      })).filterRandom(new Random(1));
      const log: {rom?: Rom} = {};
      await patch.shuffle(orig.slice(), 1, flags, undefined, log);
      const world = new World(log.rom!, flags);
      let count = 0;
      for (const [from, to] of world.exits) {
        if ((from >>> 16) === 0x60 && (to >>> 16) === 0x51) count++;
      }
      return count;
    };

    const withBidi = await countSeaToPortoa(true);
    const withoutBidi = await countSeaToPortoa(false);
    expect(withBidi).toBeGreaterThan(withoutBidi);
  });
});

describeEmu('bidirectional_boat ASM (_BIDIRECTIONAL_BOAT)', () => {
  it('spawns unlocked boat on Angry Sea beach and sails east to Portoa Fisherman Island', async () => {
    const flags = FlagSet.fromConfig(ConfigGenerator.fromJson({
      triggers: {bidirectionalBoat: true},
    }));
    const emu = await CrystalisHarness.create({
      flags,
      seed: 1,
      videoName: 'bidirectional_boat_east',
    });
    emu.bootToGameplay();

    // Unlock the boat (Flag $21 = ReturnedFogLamp -> $6484 bit 1).
    emu.setFlag(0x021, true);
    // Warp to Angry Sea ($60) Boat House door (Entrance 7 after unused Entrance 6 compaction).
    emu.warp(0x60, 7);
    emu.step(10);
    expect(emu.location).toBe(0x60);

    // Inspect active object slots $0d..$1e to locate the boat.
    const findBoat = () => {
      for (let s = 0x0d; s <= 0x1e; s++) {
        if (emu.read(0x04a0 + s) === 0x55) return s;
      }
      for (let s = 0x0d; s <= 0x1e; s++) {
        if (emu.read(0x0380 + s) === 0xc1 || emu.read(0x03c0 + s) === 0xec) return s;
      }
      return -1;
    };
    const seaBoatSlot = findBoat();
    if (seaBoatSlot < 0) {
      for (let s = 0x0d; s <= 0x1e; s++) {
        console.log(`slot $${s.toString(16)}: 300=$${emu.read(0x300+s).toString(16)} 4a0=$${emu.read(0x4a0+s).toString(16)} 640=$${emu.read(0x640+s).toString(16)} x=$${emu.read(0x90+s).toString(16)}${emu.read(0x70+s).toString(16).padStart(2,'0')} y=$${emu.read(0xd0+s).toString(16)}${emu.read(0xb0+s).toString(16).padStart(2,'0')}`);
      }
    }
    expect(seaBoatSlot).toBeGreaterThanOrEqual(0x0d);
    const portoaBoatSlot = 0x0d;

    // Boat should have automatically warped to beach (x=$0680, y=$0890).
    expect(emu.read(0x70 + seaBoatSlot)).toBe(0x80);
    expect(emu.read(0x90 + seaBoatSlot)).toBe(0x06);
    expect(emu.read(0xb0 + seaBoatSlot)).toBe(0x90);
    expect(emu.read(0xd0 + seaBoatSlot)).toBe(0x08);
    expect(emu.read(0x0640 + seaBoatSlot)).toBe(2); // parked & ready

    // Walk right to x~$680, then down into the boat on the shoreline.
    emu.step(20, [BTN.RIGHT]);
    emu.step(30, [BTN.DOWN]);

    // Wait for eastbound voyage to cross into Portoa - Fisherman Island ($51) and disembark!
    let reachedPortoa = false;
    let dockedInPortoa = false;
    for (let i = 0; i < 600; i++) {
      emu.step(1);
      if (emu.location === 0x51) {
        reachedPortoa = true;
        if (emu.read(0x04a0 + portoaBoatSlot) === 0xff && emu.read(0x70 + portoaBoatSlot) === 0x58) {
          dockedInPortoa = true;
          break;
        }
      }
    }
    expect(reachedPortoa).toBe(true);
    expect(dockedInPortoa).toBe(true);
    // Player disembarked onto wooden pier (x=$58, y=$68), safely below Trigger $b0.
    expect(emu.read(0x70)).toBe(0x58);
    expect(emu.read(0xb0)).toBe(0x68);
    expect(emu.fault).toBeNull();

    // Now test westbound return from Portoa -> Angry Sea and verify no instant bounce-back!
    emu.step(20, [BTN.UP]);
    let reachedAngrySea = false;
    let disembarkedBeach = false;
    for (let i = 0; i < 600; i++) {
      emu.step(1);
      if (emu.location === 0x60) {
        reachedAngrySea = true;
        if (emu.read(0x0640 + seaBoatSlot) === 4 && emu.read(0x70 + seaBoatSlot) === 0x80) {
          disembarkedBeach = true;
          break;
        }
      }
    }
    expect(reachedAngrySea).toBe(true);
    expect(disembarkedBeach).toBe(true);
    // Stay idle on the beach for 30 frames: must NOT bounce back east!
    emu.step(30);
    expect(emu.location).toBe(0x60);
    expect(emu.read(0x0640 + seaBoatSlot)).toBe(4);
    expect(emu.fault).toBeNull();
  }, 20000);

  it('does not spawn the boat on Angry Sea beach when Flag $21 is not set', async () => {
    const flags = FlagSet.fromConfig(ConfigGenerator.fromJson({
      triggers: {bidirectionalBoat: true},
    }));
    const emu = await CrystalisHarness.create({flags, seed: 1});
    emu.bootToGameplay();

    // Do NOT set Flag $21; warp to Angry Sea Boat House door.
    emu.warp(0x60, 8);
    emu.step(10);
    expect(emu.location).toBe(0x60);
    // No slot should have a boat spawned at the beach (x=$0680, y=$0890, state=2).
    for (let s = 0x0d; s <= 0x1e; s++) {
      expect(emu.read(0x04a0 + s)).not.toBe(0x55);
    }
    expect(emu.fault).toBeNull();
  }, 15000);
});
