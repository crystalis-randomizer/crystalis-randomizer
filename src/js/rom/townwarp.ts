import type { Module } from 'js65';
import {Rom} from '../rom';
import { Address, exportLabel, exportValue, readValue, Segment, tuple} from './util';

// List of town warp locations.
export class TownWarp {

  locations: number[];

  // (location, entrance) pair for warp point.
  thunderSwordWarp: readonly [number, number];

  // Archipelago OATS (Oops! All Thunder Sword) destination town table.
  oatsWarpTable: number[] = [];

  // Per-item thunder warp entries: [itemId, locationId, entranceByte].
  multiThunderWarps: Array<readonly [number, number, number]> = [];

  constructor(readonly rom: Rom) {
    this.locations = tuple(rom.prg, ADDRESS.offset, COUNT);
    this.thunderSwordWarp = [
      readValue('thunderSwordWarpLocation', rom.prg),
      readValue('thunderSwordWarpEntrance', rom.prg),
    ];
  }

  write(): Module[] {
    const a = this.rom.assembler();
    ADDRESS.loc(a);
    exportLabel(a, 'TownWarpTable');
    a.byte(...this.locations);
    exportValue(a, 'thunderSwordWarpLocation', this.thunderSwordWarp[0]);
    // NOTE: Ensure this is a "warp" entrance
    exportValue(a, 'thunderSwordWarpEntrance', 0x40|this.thunderSwordWarp[1]);
    if (this.oatsWarpTable.length > 0) {
      a.segment('12', '13', 'fe', 'ff');
      a.reloc();
      exportLabel(a, 'OopsSlotTownTable');
      a.byte(...this.oatsWarpTable);
    }
    if (this.multiThunderWarps.length > 0) {
      a.segment('12', '13', 'fe', 'ff');
      a.reloc();
      exportLabel(a, 'ThunderWarpItemIds');
      a.byte(...this.multiThunderWarps.map(e => e[0]), 0xff);
      a.reloc();
      exportLabel(a, 'ThunderWarpLocations');
      a.byte(...this.multiThunderWarps.map(e => e[1]));
      a.reloc();
      exportLabel(a, 'ThunderWarpEntrances');
      a.byte(...this.multiThunderWarps.map(e => 0x40 | e[2]));
    }
    return [a.module()];
  }
}

// Location of the TownWarpTable in vanilla rom
const ADDRESS = Address.of(Segment.$fe, 0xdc58);
const COUNT = 12;
