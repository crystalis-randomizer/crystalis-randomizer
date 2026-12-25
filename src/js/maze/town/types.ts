import {Random} from '../../random';
import {Connection, ConnectionType} from '../../rom/metascreendata';
import {Pos} from '../../rom/metalocation';

export interface ProceduralDoorSpec {
  origPos: Pos;
  origType: ConnectionType;
  signTile?: number; // $36 Pawn, $37 Inn, $38 Armor, $39 Tool, $3b Tavern
  /** True if this exact doorway leads to a 'shed' interior and must be rendered as a wooden shed ($b0). */
  isShed?: boolean;
}

export interface DrawnHouse {
  w: number;
  h: number;
  tiles: Int16Array; // -1 = transparent
  /** Door positions relative to (0, 0) of this stamp. */
  doors: Array<{x: number; y: number; spec: ProceduralDoorSpec}>;
  /** Row index (from top) where right-side $b3 shadow should begin. */
  shadowStartRow: number;
  /** True if the top row(s) are walk-behind roof crests ($a3, $e0..$e7). */
  hasWalkBehindRoof: boolean;
  /** True if this is a wooden shed (no cobblestone walkway to its door). */
  isShed?: boolean;
}

export interface TownBuildResult {
  grid: Uint8Array;
  screenExits: Map<Pos, Connection[]>;
  placedExits: Array<{
    origPos: Pos;
    origType: ConnectionType;
    newPos: Pos;
    newType: ConnectionType;
    newDoorTile?: number;
  }>;
  walkablePlazas: Array<{pos: Pos; tile: number}>;
}

export interface Range {
  min: number;
  max: number;
}

/**
 * Queryable layout constraints for a town so Area Shuffle and House Shuffle
 * can pre-decide door counts, shed placement (e.g. 3 sheds total across all towns),
 * and edge exit counts per side before invoking the procedural town builder.
 */
export interface TownCapabilities {
  archetype: 'village' | 'forest' | 'strip' | 'portoa' | 'canyon';
  /** Screen dimensions (width x height in screens). */
  screensW: number;
  screensH: number;
  /** Supported total door count range (including any sheds). */
  doors: Range;
  /** Supported wooden shed count range (0..1 for most towns). */
  sheds: Range;
  /** Supported edge exit count per side (at most 1 per screen edge). */
  edges: {
    top: Range;
    bottom: Range;
    left: Range;
    right: Range;
  };
  /** Whether the town can also host a cliff/cave entrance (e.g., Zombie Town). */
  supportsCave?: boolean;
}

export interface TownBuildParams {
  W: number;
  H: number;
  edgeExits: Array<{origPos: Pos; origType: ConnectionType}>;
  doorSpecs: ProceduralDoorSpec[];
  /** Explicit shed count requested by house shuffle (omit to use archetype default). */
  shedCount?: number;
  isWalkable: (t: number) => boolean;
  random: Random;
}

/** Queryable capability registry for all 11 Crystalis towns (keyed by ROM location ID). */
export const TOWN_CAPABILITIES: Readonly<Record<number, TownCapabilities>> = {
  // 2x2 Walled Villages: Leaf ($02), Joel ($71), Goa ($8e)
  0x02: {
    archetype: 'village', screensW: 2, screensH: 2,
    doors: {min: 3, max: 8}, sheds: {min: 0, max: 1},
    edges: {top: {min: 0, max: 2}, bottom: {min: 0, max: 2}, left: {min: 0, max: 2}, right: {min: 0, max: 2}},
  },
  0x71: {
    archetype: 'village', screensW: 2, screensH: 2,
    doors: {min: 3, max: 8}, sheds: {min: 0, max: 1},
    edges: {top: {min: 0, max: 2}, bottom: {min: 0, max: 2}, left: {min: 0, max: 2}, right: {min: 0, max: 2}},
  },
  0x8e: {
    archetype: 'village', screensW: 2, screensH: 2,
    doors: {min: 3, max: 8}, sheds: {min: 0, max: 1},
    edges: {top: {min: 0, max: 2}, bottom: {min: 0, max: 2}, left: {min: 0, max: 2}, right: {min: 0, max: 2}},
  },
  // 2x2 Forest Village: Oak ($1c)
  0x1c: {
    archetype: 'forest', screensW: 2, screensH: 2,
    doors: {min: 2, max: 6}, sheds: {min: 0, max: 0},
    edges: {top: {min: 0, max: 2}, bottom: {min: 0, max: 2}, left: {min: 0, max: 2}, right: {min: 0, max: 2}},
  },
  // Strip Towns: Brynmaer ($18: 3x1), Amazones ($1b: 2x1), Swan ($72: 3x1), Sahara ($93: 2x1)
  0x18: {
    archetype: 'strip', screensW: 3, screensH: 1,
    doors: {min: 2, max: 6}, sheds: {min: 0, max: 1},
    edges: {top: {min: 0, max: 2}, bottom: {min: 0, max: 2}, left: {min: 0, max: 1}, right: {min: 0, max: 1}},
  },
  0x1b: {
    archetype: 'strip', screensW: 2, screensH: 1,
    doors: {min: 2, max: 5}, sheds: {min: 0, max: 1},
    edges: {top: {min: 0, max: 2}, bottom: {min: 0, max: 2}, left: {min: 0, max: 1}, right: {min: 0, max: 1}},
  },
  0x72: {
    archetype: 'strip', screensW: 3, screensH: 1,
    doors: {min: 2, max: 6}, sheds: {min: 0, max: 1},
    edges: {top: {min: 0, max: 2}, bottom: {min: 0, max: 2}, left: {min: 0, max: 1}, right: {min: 0, max: 1}},
  },
  0x93: {
    archetype: 'strip', screensW: 2, screensH: 1,
    doors: {min: 2, max: 5}, sheds: {min: 0, max: 1},
    edges: {top: {min: 0, max: 2}, bottom: {min: 0, max: 2}, left: {min: 0, max: 1}, right: {min: 0, max: 1}},
  },
  // 2x2 Canal Town: Portoa ($50)
  0x50: {
    archetype: 'portoa', screensW: 2, screensH: 2,
    doors: {min: 4, max: 8}, sheds: {min: 0, max: 1},
    edges: {top: {min: 0, max: 1}, bottom: {min: 0, max: 2}, left: {min: 0, max: 2}, right: {min: 0, max: 2}},
  },
  // 1x3 Canyon Towns: Shyron ($8c), Zombie Town ($65)
  0x8c: {
    archetype: 'canyon', screensW: 1, screensH: 3,
    doors: {min: 3, max: 7}, sheds: {min: 0, max: 1},
    edges: {top: {min: 0, max: 1}, bottom: {min: 0, max: 1}, left: {min: 0, max: 2}, right: {min: 0, max: 2}},
  },
  0x65: {
    archetype: 'canyon', screensW: 1, screensH: 3,
    doors: {min: 2, max: 5}, sheds: {min: 0, max: 1},
    edges: {top: {min: 0, max: 1}, bottom: {min: 0, max: 1}, left: {min: 0, max: 2}, right: {min: 0, max: 2}},
    supportsCave: true,
  },
};

export function getTownCapabilities(locId: number): TownCapabilities | undefined {
  return TOWN_CAPABILITIES[locId];
}
