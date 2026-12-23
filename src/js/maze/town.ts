import {Random} from '../random';
import {Location} from '../rom/location';
import {Metalocation, Pos} from '../rom/metalocation';
import {
  bottomEdge,
  cave,
  Connection,
  ConnectionType,
  door,
  leftEdge,
  rightEdge,
  topEdge,
} from '../rom/metascreendata';
import {MazeShuffle} from './maze';

interface DoorRef {
  origPos: Pos;
  origType: ConnectionType;
  origDoorTile: number;
  wideDoor: boolean;
  doorX: number;
  doorY: number;
}

interface BuildingStamp {
  origPos: Pos;
  origType: ConnectionType;
  origDoorTile: number;
  wideDoor: boolean; // true for 2-tile-wide 'fortress' and 'cave' entrances
  extraDoors?: DoorRef[]; // additional doors on multi-door buildings (e.g. Shyron double-door house)
  decorative?: boolean; // true for non-enterable ruined/ambient buildings (e.g. Zombie Town)
  isShed?: boolean; // true for narrow wooden sheds that should attach flush to a companion house
  w: number;
  h: number;
  doorX: number;
  doorY: number;
  tiles: Int16Array; // -1 = transparent (non-rectangular stamp!)
}

interface PlacedTownExit {
  origPos: Pos;
  origType: ConnectionType;
  newPos: Pos;
  newType: ConnectionType;
  newDoorTile?: number;
}

type TownArchetype = 'village' | 'forest' | 'strip' | 'canal' | 'canyon';

// =========================================================================
// Reusable Vanilla Scenic Stamps (compatible across `town` $84 tileset)
// =========================================================================

/** Organic curved lake + wooden fences + small well (from vanilla Joel SE, 8x6). -1 = transparent. */
const STAMP_ORGANIC_LAKE: readonly (readonly number[])[] = [
  [  -1, 0x3d, 0x3d, 0x80, 0x81, 0x82,   -1,   -1],
  [  -1, 0x3d, 0x80, 0x88, 0x88, 0x88, 0x81, 0x82],
  [  -1, 0x3d, 0x86, 0x88, 0x88, 0x88, 0x88, 0x87],
  [0xbe, 0xbd, 0xbf, 0x83, 0x88, 0x88, 0x88, 0x87],
  [0xbd, 0x3c, 0xc2,   -1, 0x83, 0x88, 0x88, 0x85],
  [0xc0, 0xbd, 0xc1,   -1,   -1, 0x83, 0x84, 0x85],
];

/** Circular cobblestone ring plaza around a central well (from vanilla Joel/Goa, 5x5). -1 = transparent. */
const STAMP_RINGED_WELL: readonly (readonly number[])[] = [
  [  -1, 0xb4, 0xb4, 0xb4,   -1],
  [0xb4, 0xb4, 0xb2, 0xb4, 0xb4],
  [0xb4, 0xb2, 0x3c, 0xb6, 0xb4],
  [0xb4, 0xb4, 0xb2, 0xb4, 0xb4],
  [  -1, 0xb4, 0xb4, 0xb4,   -1],
];

/** Fenced flower/bush garden pen with 2-tile south gate (from vanilla Oak NW, 10x5). */
const STAMP_FENCED_GARDEN: readonly (readonly number[])[] = [
  [0x3d, 0x3d, 0x3d, 0x3d, 0x3d, 0x3d, 0x3d, 0x3d, 0x3d, 0x3d],
  [0x3d, 0xfe, 0xfe, 0xb2, 0xfe, 0xfe, 0xde, 0xfe, 0xfe, 0x3d],
  [0x3d, 0xfe, 0xfe, 0xde, 0xfe, 0xfe, 0xb2, 0xfe, 0xfe, 0x3d],
  [0x3d, 0xfe, 0xfe, 0xb2, 0xb2, 0xb2, 0xb2, 0xfe, 0xfe, 0x3d],
  [0x3d, 0x3d, 0x3d, 0x3d, 0xb2, 0xb2, 0x3d, 0x3d, 0x3d, 0x3d],
];

/** Second organic curved lake variant (L-shaped, 7x6) with flowers & wooden fence. -1 = transparent. */
const STAMP_ORGANIC_LAKE_2: readonly (readonly number[])[] = [
  [  -1, 0x80, 0x81, 0x81, 0x82,   -1,   -1],
  [0x80, 0x88, 0x88, 0x88, 0x88, 0x82, 0x3d],
  [0x86, 0x88, 0x88, 0x88, 0x88, 0x87, 0x3d],
  [0x83, 0x84, 0x88, 0x88, 0x85,   -1, 0xde],
  [  -1, 0xde, 0x83, 0x84, 0x85, 0x3d, 0x3d],
  [  -1, 0x3d, 0x3d,   -1,   -1,   -1,   -1],
];

/** Compact fenced flower garden pen (6x4) — fits snugly inside village quadrants & Oak. */
const STAMP_GARDEN_SMALL: readonly (readonly number[])[] = [
  [0x3d, 0x3d, 0x3d, 0x3d, 0x3d, 0x3d],
  [0x3d, 0xfe, 0xde, 0xfe, 0xfe, 0x3d],
  [0x3d, 0xfe, 0xb2, 0xde, 0xfe, 0x3d],
  [0x3d, 0x3d, 0xb2, 0xb2, 0x3d, 0x3d],
];

/** Fenced courtyard garden with central well (7x5). */
const STAMP_GARDEN_COURTYARD: readonly (readonly number[])[] = [
  [0x3d, 0x3d, 0x3d, 0x3d, 0x3d, 0x3d, 0x3d],
  [0x3d, 0xfe, 0xb2, 0xde, 0xb2, 0xfe, 0x3d],
  [0x3d, 0xde, 0xb2, 0x3c, 0xb6, 0xde, 0x3d],
  [0x3d, 0xfe, 0xb2, 0xb2, 0xb2, 0xfe, 0x3d],
  [0x3d, 0x3d, 0xb2, 0xb2, 0xb2, 0x3d, 0x3d],
];

/** Bordered meadow well (3x3, from vanilla Shyron / Amazones). */
const STAMP_MEADOW_WELL: readonly (readonly number[])[] = [
  [0xbe, 0xbd, 0xbf],
  [0xbd, 0x3c, 0xc2],
  [0xc0, 0xbd, 0xc1],
];

/** Compact 3x4 blue pond with top fence cap (from vanilla Oak). */
const STAMP_SMALL_POND: readonly (readonly number[])[] = [
  [0x3d, 0x3d, 0x3d],
  [0x80, 0x81, 0x82],
  [0x86, 0x88, 0x87],
  [0x86, 0x88, 0x87],
  [0x83, 0x84, 0x85],
];

/** Joel's iconic SE inset rocky mountain corner (11x6, rows 24..29 cols 21..31). */
const STAMP_JOEL_MOUNTAIN_CORNER_SE: readonly (readonly number[])[] = [
  [0xa0, 0x9f, 0xfb, 0xfb, 0xfb, 0xfb, 0xfb, 0xfb, 0xfb, 0x77, 0x66],
  [0x70, 0x73, 0x71, 0x71, 0x71, 0x71, 0x71, 0x71, 0x71, 0x70, 0x66],
  [0x70, 0x74, 0x72, 0x72, 0x72, 0x72, 0x72, 0x72, 0x72, 0x76, 0x66],
  [0x70, 0x66, 0x68, 0x68, 0x68, 0x69, 0x69, 0x66, 0x66, 0x66, 0x66],
  [0x70, 0x66, 0x68, 0x68, 0x68, 0x69, 0x69, 0x69, 0x66, 0x66, 0x66],
  [0x77, 0x66, 0x68, 0x68, 0x68, 0x66, 0x69, 0x69, 0x69, 0x66, 0x66],
];

/** Smooth rounded west-wall rocky cave promontory (from vanilla Zombie Town rows 34..40, cols 0..7). */
const STAMP_ZOMBIE_CAVE_WEST: readonly (readonly number[])[] = [
  [0x63, 0x6d, 0x61, 0x61, 0x61, 0x61, 0xbb, 0xb2],
  [0x63, 0x63, 0x62, 0x62, 0x62, 0x63, 0x6d, 0xbb],
  [0x69, 0x69, 0x69, 0x68, 0x68, 0x62, 0x63, 0x6b],
  [0x69, 0x67, 0x67, 0x66, 0x66, 0x68, 0x63, 0x6b],
  [0x69, 0x67, 0x00, 0x00, 0x66, 0x68, 0x63, 0x6b],
  [0x63, 0x67, 0xd2, 0xd2, 0x66, 0x62, 0x63, 0x6b],
  [0x69, 0x6b, 0xb2, 0xb2, 0xba, 0x64, 0x65, 0xb9],
];

/** Smooth rounded east-wall rocky cave promontory (mirrored counterpart, cols 8..15). */
const STAMP_ZOMBIE_CAVE_EAST: readonly (readonly number[])[] = [
  [0xb2, 0xbc, 0x60, 0x60, 0x60, 0x60, 0x6c, 0x62],
  [0xbc, 0x6c, 0x62, 0x63, 0x63, 0x63, 0x62, 0x62],
  [0x6a, 0x62, 0x63, 0x69, 0x69, 0x68, 0x68, 0x68],
  [0x6a, 0x62, 0x69, 0x67, 0x67, 0x66, 0x66, 0x68],
  [0x6a, 0x62, 0x69, 0x67, 0x00, 0x00, 0x66, 0x68],
  [0x6a, 0x62, 0x63, 0x67, 0xd2, 0xd2, 0x66, 0x62],
  [0xba, 0x64, 0x65, 0xb9, 0xb2, 0xb2, 0x6a, 0x68],
];

// Solid perimeter/fence/cliff/water tiles that should NOT be absorbed into a building stamp.
const NON_BUILDING_SOLID = new Set([
  0x3d, 0x5b, 0x5c, 0x5d,
  0x60, 0x61, 0x62, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x6b, 0x6c, 0x6d, 0x6e, 0x6f,
  0x70, 0x71, 0x72, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x7a, 0x7b, 0x7c,
  0x80, 0x81, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89, 0x8b, 0x8c, 0x8d, 0x8e, 0x8f,
  0x90, 0x91, 0x92, 0x93, 0x95, 0x96, 0x97, 0x9d, 0x9e, 0x9f, 0xa0,
  0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda,
  0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa, 0xfb,
]);

// Roof crest / chimney / eaves tiles that belong to a building even if their tile effect is walkable.
const ROOF_TILES = new Set([
  0x03, 0x04, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x28, 0x29, 0x2a, 0x2b, 0x2c,
  0x35, 0x40, 0x41, 0x42, 0x44, 0x45, 0x46, 0x47, 0x58, 0x5a, 0x9a,
  0xa2, 0xa3, 0xa4,
  0xe0, 0xe1, 0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xeb, 0xec, 0xed,
]);

const LEFT_CORNER_TILES = new Set([0x0a, 0x10, 0x19, 0x1d, 0x2f]);
const RIGHT_CORNER_TILES = new Set([0x0c, 0x18, 0x1f, 0x2e, 0x56]);

function allocPlane4Screen(rom: Location['rom']): number {
  for (let sid = 0x400; sid <= 0x4ff; sid++) {
    const existing = rom.screens[sid];
    if (!existing || !existing.used) return sid;
  }
  throw new Error('No free Plane 4 screen slots left for TownShuffle');
}

function classifyTown(loc: Location): TownArchetype {
  const L = loc.rom.locations;
  if (loc.id === L.Oak.id) return 'forest';
  if (loc.id === L.Portoa.id) return 'canal';
  if (loc.id === L.Shyron.id || loc.id === L.ZombieTown.id) return 'canyon';
  if (loc.meta.height === 1) return 'strip';
  return 'village';
}

/**
 * Archetype-aware procedural town shuffler for all 11 `town`-tileset ($84) towns:
 *   - Walled Villages (2x2): Leaf, Joel, Goa
 *   - Forest Village (2x2): Oak
 *   - Cliffside Strip Towns (3x1 / 2x1): Brynmaer, Swan, Amazones, Sahara
 *   - Canal Island City (2x2): Portoa
 *   - Vertical Canyon / Temple Towns (1x3): Shyron, Zombie Town
 */
export class TownShuffle implements MazeShuffle {
  private readonly orig: Metalocation;
  meta: Metalocation | undefined;
  private placedExits: PlacedTownExit[] = [];
  private walkablePlazas: Array<{pos: Pos; tile: number}> = [];
  private lastRandom: Random = new Random(1);
  attempt = 0;
  readonly maxAttempts = 60;

  constructor(readonly loc: Location) {
    this.orig = loc.meta;
  }

  toString(): string {
    return `TownShuffle(${this.loc}): ${this.attempt}/${this.maxAttempts}`;
  }

  shuffle(random: Random): void {
    this.lastRandom = random;
    this.meta = undefined;
    for (this.attempt = 1; this.attempt <= this.maxAttempts; this.attempt++) {
      const built = this.tryBuild(random);
      if (built) {
        this.meta = built;
        return;
      }
    }
    throw new Error(`TownShuffle(${this.loc}) failed after ${this.maxAttempts} attempts`);
  }

  finish(): void {
    const meta = this.meta;
    if (!meta) return;

    const origExits = new Map<string, readonly [number, ConnectionType]>();
    for (const [pos, type, dest] of this.orig.exits()) {
      origExits.set(`${pos}:${type}`, dest);
    }

    const origToNew = new Map<string, readonly [Pos, ConnectionType]>();
    for (const pe of this.placedExits) {
      origToNew.set(`${pe.origPos}:${pe.origType}`, [pe.newPos, pe.newType]);
    }
    for (const pe of this.placedExits) {
      const dest = origExits.get(`${pe.origPos}:${pe.origType}`);
      if (!dest) continue;
      const [destLocPos, destType] = dest;
      const destLocId = destLocPos >>> 8;
      if (destLocId === meta.id) {
        const mapped = origToNew.get(`${destLocPos & 0xff}:${destType}`);
        if (mapped) meta.setExitOneWay(pe.newPos, pe.newType, [(meta.id << 8) | mapped[0], mapped[1]]);
      } else {
        meta.setExitOneWay(pe.newPos, pe.newType, dest);
        const destLoc = this.loc.rom.locations[destLocId];
        destLoc.meta.setExitOneWay(destLocPos & 0xff, destType, [(meta.id << 8) | pe.newPos, pe.newType]);
      }
    }

    const usedNpcTiles = new Set<number>();
    const plazas = this.lastRandom.shuffle([...this.walkablePlazas]);
    let pi = 0;

    const isAmazones = this.loc.id === this.loc.rom.locations.Amazones.id;
    const amazonesElderPe = isAmazones
      ? this.placedExits.find(e => e.origPos === 0x01 && e.origType === 'door2')
      : undefined;
    const origElderDoorTile = 0x58;

    const isGoa = this.loc.id === this.loc.rom.locations.Goa.id;

    const pairTileMap = new Map<string, {pos: Pos; tile: number}>();
    for (const sp of this.loc.spawns) {
      if (!sp.used) continue;
      if (sp.isNpc()) {
        if (isAmazones && sp.id === 0x25 && amazonesElderPe?.newDoorTile != null) {
          const dx = (sp.tile & 0xf) - (origElderDoorTile & 0xf);
          const dy = (sp.tile >>> 4) - (origElderDoorTile >>> 4);
          const nx = (amazonesElderPe.newDoorTile & 0xf) + dx;
          const ny = (amazonesElderPe.newDoorTile >>> 4) + dy;
          sp.screen = amazonesElderPe.newPos;
          sp.tile = (ny << 4) | nx;
          continue;
        }
        // Keep Goa's stationary door guards ($80/$81) standing directly in front of their doors!
        if (isGoa && (sp.id === 0x80 || sp.id === 0x81)) {
          const doorPe = this.placedExits.find(e => e.origPos === sp.screen && e.origType === 'door');
          if (doorPe?.newDoorTile != null) {
            const dx = sp.id === 0x80 ? 0 : 1;
            const nx = Math.min(14, (doorPe.newDoorTile & 0xf) + dx);
            const ny = Math.min(13, (doorPe.newDoorTile >>> 4) + 1);
            sp.screen = doorPe.newPos;
            sp.tile = (ny << 4) | nx;
            continue;
          }
        }
        const pairKey = `${sp.screen}:${sp.tile}`;
        const existing = pairTileMap.get(pairKey);
        if (existing) {
          sp.screen = existing.pos;
          sp.tile = existing.tile;
          continue;
        }
        while (pi < plazas.length && usedNpcTiles.has((plazas[pi].pos << 8) | plazas[pi].tile)) pi++;
        if (pi < plazas.length) {
          const pick = plazas[pi++];
          sp.screen = pick.pos;
          sp.tile = pick.tile;
          usedNpcTiles.add((pick.pos << 8) | pick.tile);
          pairTileMap.set(pairKey, pick);
        }
      } else if (sp.isTrigger()) {
        if (isAmazones && sp.id === 0xbc && amazonesElderPe?.newDoorTile != null) {
          const dx = (sp.tile & 0xf) - (origElderDoorTile & 0xf);
          const dy = (sp.tile >>> 4) - (origElderDoorTile >>> 4);
          const nx = (amazonesElderPe.newDoorTile & 0xf) + dx;
          const ny = (amazonesElderPe.newDoorTile >>> 4) + dy;
          sp.screen = amazonesElderPe.newPos;
          sp.tile = (ny << 4) | nx;
          continue;
        }
        if (this.loc.id === this.loc.rom.locations.Portoa.id && (sp.id === 0xb7 || sp.id === 0xb8)) {
          const targetPe = sp.id === 0xb7
            ? this.placedExits.find(e => e.origType === 'fortress')
            : this.placedExits.find(e => e.origPos === 0x01 && e.origType === 'door');
          if (targetPe?.newDoorTile != null) {
            sp.screen = targetPe.newPos;
            const tx = targetPe.newDoorTile & 0xf;
            const ty = Math.min(13, (targetPe.newDoorTile >>> 4) + 2);
            sp.tile = (ty << 4) | tx;
            continue;
          }
        }
        const entryPe = this.placedExits.find(e => e.origPos === sp.screen && e.origType.startsWith('edge:'))
          ?? this.placedExits.find(e => e.origType.startsWith('edge:'))
          ?? this.placedExits.find(e => e.origType === 'cave');
        if (entryPe) {
          sp.screen = entryPe.newPos;
          const scr = meta.get(entryPe.newPos);
          const ex = scr.data.exits?.find(e => e.type === entryPe.newType);
          if (ex && ex.exits.length) {
            const et = ex.exits[0];
            const tx = Math.max(2, Math.min(13, et & 0xf));
            const ty = Math.max(2, Math.min(12, et >>> 4));
            sp.tile = (ty << 4) | tx;
          }
        }
      }
    }

    meta.freeFlags = new Set(this.orig.freeFlags);
    this.loc.meta = meta;
  }

  private tryBuild(random: Random): Metalocation | undefined {
    const rom = this.loc.rom;
    const ts = this.orig.tileset;
    const eff = ts.tileset.effects().effects;
    const w = this.orig.width;
    const h = this.orig.height;
    const W = w * 16;
    const H = h * 15;
    const isWalkable = (t: number) => (eff[t] & 0x06) === 0;
    const isSolid = (t: number) => (eff[t] & 0x06) !== 0;

    // 1. Read vanilla tile grid and extract every enterable building stamp.
    const origGrid = new Uint8Array(W * H);
    for (let sy = 0; sy < h; sy++) {
      for (let sx = 0; sx < w; sx++) {
        const raw = rom.screens.getScreen(this.orig.get((sy << 4) | sx).sid);
        for (let ty = 0; ty < 15; ty++) {
          for (let tx = 0; tx < 16; tx++) {
            origGrid[(sy * 15 + ty) * W + (sx * 16 + tx)] = raw.tiles[(ty << 4) | tx];
          }
        }
      }
    }

    const edgeExits: Array<{origPos: Pos; origType: ConnectionType}> = [];
    const rawDoors: Array<{
      origPos: Pos;
      origType: ConnectionType;
      origDoorTile: number;
      wideDoor: boolean;
      gx: number;
      gy: number;
    }> = [];
    for (const [pos, type] of this.orig.exits()) {
      if (type.startsWith('edge:')) {
        edgeExits.push({origPos: pos, origType: type});
      } else if (type.startsWith('door') || type === 'fortress' || type === 'cave') {
        const ex = this.orig.get(pos).data.exits?.find(e => e.type === type);
        const dTile = ex?.exits?.[0] ?? 0;
        const gx = (pos & 0xf) * 16 + (dTile & 0xf);
        const gy = (pos >>> 4) * 15 + (dTile >>> 4);
        rawDoors.push({
          origPos: pos,
          origType: type,
          origDoorTile: dTile,
          wideDoor: type === 'fortress' || type === 'cave',
          gx,
          gy,
        });
      }
    }

    const buildings = this.extractBuildings(origGrid, W, H, rawDoors, isSolid);
    const archetype = classifyTown(this.loc);

    const grid = new Uint8Array(W * H).fill(0xb2);
    const blocked = new Uint8Array(W * H);
    const screenExits = new Map<Pos, Connection[]>();
    const placedExits: PlacedTownExit[] = [];
    const doorCountByScreen = new Map<Pos, number>();

    const addScreenExit = (pos: Pos, ex: Connection) => {
      let list = screenExits.get(pos);
      if (!list) { list = []; screenExits.set(pos, list); }
      list.push(ex);
    };

    const registerDoorAt = (
      ref: {origPos: Pos; origType: ConnectionType; wideDoor: boolean},
      dgx: number,
      dgy: number,
    ): {dPos: Pos; dTile: number} => {
      blocked[dgy * W + dgx] = 0;
      if (ref.wideDoor) blocked[dgy * W + dgx + 1] = 0;
      const dPos = (Math.floor(dgy / 15) << 4) | Math.floor(dgx / 16);
      const dTile = ((dgy % 15) << 4) | (dgx % 16);
      let newType: ConnectionType;
      if (ref.wideDoor) {
        newType = ref.origType;
        addScreenExit(dPos, cave(dTile, newType));
      } else {
        const dCount = doorCountByScreen.get(dPos) ?? 0;
        doorCountByScreen.set(dPos, dCount + 1);
        newType = dCount === 0 ? 'door' : dCount === 1 ? 'door2' : 'door3';
        addScreenExit(dPos, door(dTile, newType));
      }
      placedExits.push({
        origPos: ref.origPos,
        origType: ref.origType,
        newPos: dPos,
        newType,
        newDoorTile: dTile,
      });
      return {dPos, dTile};
    };

    const stampBuilding = (
      b: BuildingStamp,
      px: number,
      py: number,
      paintShadow = true,
    ): {dgx: number; dgy: number; dPos: Pos; dTile: number; allDoors: Array<[number, number]>} => {
      for (let ry = 0; ry < b.h; ry++) {
        for (let rx = 0; rx < b.w; rx++) {
          const t = b.tiles[ry * b.w + rx];
          if (t < 0) continue; // transparent cell in non-rectangular stamp!
          const x = px + rx;
          const y = py + ry;
          if (x < 0 || x >= W || y < 0 || y >= H) continue;
          grid[y * W + x] = t;
          blocked[y * W + x] = 1;
        }
      }
      // Paint authentic $b3 drop shadow along the right edge ONLY next to non-transparent tiles
      // and ONLY on plain walkable grass.
      if (paintShadow && px + b.w < W - 2) {
        for (let ry = 1; ry < b.h; ry++) {
          if (b.tiles[ry * b.w + (b.w - 1)] < 0) continue;
          const sx = px + b.w;
          const sy = py + ry;
          if (sy >= 0 && sy < H && !blocked[sy * W + sx] && grid[sy * W + sx] === 0xb2) {
            grid[sy * W + sx] = 0xb3;
          }
        }
      }
      const dgx = px + b.doorX;
      const dgy = py + b.doorY;
      if (b.decorative) {
        return {dgx, dgy, dPos: 0 as Pos, dTile: 0, allDoors: []};
      }
      const {dPos, dTile} = registerDoorAt(b, dgx, dgy);
      const allDoors: Array<[number, number]> = [[dgx, dgy]];
      if (b.extraDoors) {
        for (const ed of b.extraDoors) {
          const ex = px + ed.doorX;
          const ey = py + ed.doorY;
          registerDoorAt(ed, ex, ey);
          allDoors.push([ex, ey]);
        }
      }
      return {dgx, dgy, dPos, dTile, allDoors};
    };

    const ctx: BuildContext = {
      rom, W, H, w, h, grid, blocked, origGrid,
      edgeExits, buildings, addScreenExit, placedExits, registerDoorAt, stampBuilding, isWalkable, random,
    };

    let ok = false;
    switch (archetype) {
      case 'village': ok = this.buildWalledVillage(ctx); break;
      case 'forest':  ok = this.buildForestVillage(ctx); break;
      case 'strip':   ok = this.buildStripTown(ctx); break;
      case 'canal':   ok = this.buildCanalTown(ctx); break;
      case 'canyon':  ok = this.buildCanyonTown(ctx); break;
    }
    if (!ok) return undefined;

    // Verify full connectivity between all placed exits on the actual walkable grid!
    const anchors: Array<[number, number]> = [];
    for (const pe of placedExits) {
      const ex = screenExits.get(pe.newPos)?.find(e => e.type === pe.newType);
      if (!ex || !ex.exits.length) continue;
      const et = ex.exits[0];
      const ax = (pe.newPos & 0xf) * 16 + (et & 0xf);
      const ay = (pe.newPos >>> 4) * 15 + (et >>> 4);
      if (pe.newType.startsWith('door') || pe.newType === 'fortress' || pe.newType === 'cave') {
        if (ay + 1 < H && isWalkable(grid[(ay + 1) * W + ax])) {
          anchors.push([ax, ay + 1]);
        } else {
          return undefined;
        }
      } else {
        anchors.push([ax, ay]);
      }
    }
    if (!this.verifyConnected(grid, W, H, anchors, isWalkable)) return undefined;

    // Collect clean walkable NPC plaza tiles (away from doors and screen edges).
    const doorGuard = new Set<number>();
    for (const [ax, ay] of anchors) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          doorGuard.add((ay + dy) * W + (ax + dx));
        }
      }
    }
    const walkablePlazas: Array<{pos: Pos; tile: number}> = [];
    for (let y = 3; y < H - 3; y++) {
      for (let x = 3; x < W - 3; x++) {
        const idx = y * W + x;
        if (doorGuard.has(idx) || !isWalkable(grid[idx])) continue;
        if (isWalkable(grid[idx - 1]) && isWalkable(grid[idx + 1]) &&
            isWalkable(grid[idx - W]) && isWalkable(grid[idx + W])) {
          const pos = (Math.floor(y / 15) << 4) | Math.floor(x / 16);
          const tile = ((y % 15) << 4) | (x % 16);
          walkablePlazas.push({pos, tile});
        }
      }
    }
    if (walkablePlazas.length < 4) return undefined;

    // Slice into fresh Plane 4 Screens and register Metascreens.
    const meta = new Metalocation(this.loc.id, ts, h, w);
    for (let sy = 0; sy < h; sy++) {
      for (let sx = 0; sx < w; sx++) {
        const pos = (sy << 4) | sx;
        const sid = allocPlane4Screen(rom);
        const screen = rom.screens.getScreen(sid);
        screen.used = true;
        for (let ty = 0; ty < 15; ty++) {
          for (let tx = 0; tx < 16; tx++) {
            screen.tiles[(ty << 4) | tx] = grid[(sy * 15 + ty) * W + (sx * 16 + tx)];
          }
        }
        const ms = rom.metascreens.registerCustom({
          id: sid,
          tilesets: {town: {}},
          exits: screenExits.get(pos),
        });
        meta.set(pos, ms);
      }
    }

    this.placedExits = placedExits;
    this.walkablePlazas = walkablePlazas;
    return meta;
  }

  private extractBuildings(
    origGrid: Uint8Array,
    W: number,
    H: number,
    rawDoors: Array<{origPos: Pos; origType: ConnectionType; origDoorTile: number; wideDoor: boolean; gx: number; gy: number}>,
    isSolid: (t: number) => boolean,
  ): BuildingStamp[] {
    const isBldgTile = (t: number) => (isSolid(t) && !NON_BUILDING_SOLID.has(t)) || ROOF_TILES.has(t);
    const consumed = new Set<number>();
    const sorted = [...rawDoors].sort((a, b) => a.gy - b.gy || a.gx - b.gx);
    const buildings: BuildingStamp[] = [];

    for (let idx = 0; idx < sorted.length; idx++) {
      if (consumed.has(idx)) continue;
      const d = sorted[idx];
      if (d.origType === 'cave') {
        buildings.push({
          origPos: d.origPos, origType: d.origType, origDoorTile: d.origDoorTile,
          wideDoor: true, w: 4, h: 3, doorX: 1, doorY: 2,
          tiles: new Int16Array([
            0x67, 0x67, 0x66, 0x66,
            0x67, 0x00, 0x00, 0x66,
            0x67, 0xd2, 0xd2, 0x66,
          ]),
        });
        continue;
      }

      // Detect intact double-door buildings (same row, 2 tiles apart, unbroken wall with no corner between,
      // e.g. Shyron's iconic Armor+Tool double-door house!).
      let pairedIdx = -1;
      for (let j = idx + 1; j < sorted.length; j++) {
        if (consumed.has(j)) continue;
        const other = sorted[j];
        if (!d.wideDoor && !other.wideDoor && other.gy === d.gy && other.gx - d.gx === 2) {
          const midTile = origGrid[d.gy * W + (d.gx + 1)];
          if (isSolid(midTile) && !LEFT_CORNER_TILES.has(midTile) && !RIGHT_CORNER_TILES.has(midTile)) {
            pairedIdx = j;
            consumed.add(j);
            break;
          }
        }
      }

      const rightDoor = pairedIdx >= 0 ? sorted[pairedIdx] : d;
      const minX = Math.max(0, d.gx - 6);
      const maxX = Math.min(W - 1, rightDoor.gx + 6);
      let x0 = d.gx;
      while (x0 > minX) {
        const cur = origGrid[d.gy * W + x0];
        if (x0 < d.gx && LEFT_CORNER_TILES.has(cur)) break;
        const prev = origGrid[d.gy * W + (x0 - 1)];
        if (!isSolid(prev) || NON_BUILDING_SOLID.has(prev)) break;
        if (RIGHT_CORNER_TILES.has(prev)) break;
        x0--;
        if (LEFT_CORNER_TILES.has(prev)) break;
      }
      let x1 = rightDoor.wideDoor ? Math.min(maxX, rightDoor.gx + 1) : rightDoor.gx;
      while (x1 < maxX) {
        const cur = origGrid[d.gy * W + x1];
        if (x1 > rightDoor.gx && RIGHT_CORNER_TILES.has(cur)) break;
        const next = origGrid[d.gy * W + (x1 + 1)];
        if (!isSolid(next) || NON_BUILDING_SOLID.has(next)) break;
        if (LEFT_CORNER_TILES.has(next)) break;
        x1++;
        if (RIGHT_CORNER_TILES.has(next)) break;
      }
      for (let j = 0; j < sorted.length; j++) {
        if (j === idx || j === pairedIdx) continue;
        const other = sorted[j];
        if (Math.abs(other.gy - d.gy) > 2) continue;
        if (other.gx < d.gx && x0 <= Math.floor((other.gx + d.gx) / 2)) {
          x0 = Math.max(x0, Math.ceil((other.gx + d.gx) / 2));
        }
        if (other.gx > rightDoor.gx && x1 >= Math.ceil((other.gx + rightDoor.gx) / 2)) {
          x1 = Math.min(x1, Math.floor((other.gx + rightDoor.gx) / 2));
        }
      }
      // Never split off a building's own left/right door jamb if door is on the edge
      if (x0 === d.gx && x0 > 0 && isSolid(origGrid[d.gy * W + (x0 - 1)]) && !NON_BUILDING_SOLID.has(origGrid[d.gy * W + (x0 - 1)])) {
        x0--;
      }
      if (x1 === rightDoor.gx && !rightDoor.wideDoor && x1 < W - 1 && isSolid(origGrid[d.gy * W + (x1 + 1)]) && !NON_BUILDING_SOLID.has(origGrid[d.gy * W + (x1 + 1)])) {
        x1++;
      }
      if (x1 - x0 < 2) {
        x0 = Math.max(0, d.gx - 1);
        x1 = Math.min(W - 1, rightDoor.gx + 1);
      }

      let y0 = d.gy;
      const minY = Math.max(0, d.gy - 7);
      while (y0 > minY) {
        const ny = y0 - 1;
        let bldgCnt = 0;
        let wallCnt = 0;
        for (let x = x0; x <= x1; x++) {
          const t = origGrid[ny * W + x];
          if (isBldgTile(t)) bldgCnt++;
          if (NON_BUILDING_SOLID.has(t)) wallCnt++;
        }
        if (wallCnt > (x1 - x0 + 1) / 2 || bldgCnt < (x1 - x0 + 1) / 2) break;
        y0 = ny;
      }
      const bw = x1 - x0 + 1;
      const bh = d.gy - y0 + 1;
      const tiles = new Int16Array(bw * bh);
      const TRANSPARENT_BG = new Set([0xb2, 0xb3, 0xb4, 0xde, 0xc3, 0x7f, 0x3d]);
      let hasShedDoor = false;
      for (let ry = 0; ry < bh; ry++) {
        for (let rx = 0; rx < bw; rx++) {
          const t = origGrid[(y0 + ry) * W + (x0 + rx)];
          // Non-rectangular roofs: mark background grass/shadow tiles on upper rows as transparent (-1)!
          if (ry < bh - 2 && (TRANSPARENT_BG.has(t) || NON_BUILDING_SOLID.has(t))) {
            tiles[ry * bw + rx] = -1;
          } else {
            tiles[ry * bw + rx] = t;
          }
          if (t === 0xb0) hasShedDoor = true;
        }
      }
      const extraDoors: DoorRef[] | undefined = pairedIdx >= 0 ? [{
        origPos: rightDoor.origPos,
        origType: rightDoor.origType,
        origDoorTile: rightDoor.origDoorTile,
        wideDoor: rightDoor.wideDoor,
        doorX: rightDoor.gx - x0,
        doorY: bh - 1,
      }] : undefined;

      buildings.push({
        origPos: d.origPos,
        origType: d.origType,
        origDoorTile: d.origDoorTile,
        wideDoor: d.wideDoor,
        extraDoors,
        isShed: hasShedDoor || bw <= 3,
        w: bw,
        h: bh,
        doorX: d.gx - x0,
        doorY: bh - 1,
        tiles,
      });
    }
    return buildings;
  }

  private verifyConnected(
    grid: Uint8Array,
    W: number,
    H: number,
    anchors: Array<[number, number]>,
    isWalkable: (t: number) => boolean,
  ): boolean {
    if (anchors.length <= 1) return true;
    const vis = new Uint8Array(W * H);
    const start = anchors[0][1] * W + anchors[0][0];
    if (!isWalkable(grid[start])) return false;
    const q: number[] = [start];
    vis[start] = 1;
    let qi = 0;
    while (qi < q.length) {
      const cur = q[qi++];
      const cx = cur % W;
      const cy = Math.floor(cur / W);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
        const ni = ny * W + nx;
        if (vis[ni] || !isWalkable(grid[ni])) continue;
        vis[ni] = 1;
        q.push(ni);
      }
    }
    return anchors.every(([ax, ay]) => vis[ay * W + ax] === 1);
  }

  // =========================================================================
  // Archetype 1: Walled Villages (2x2: Leaf, Joel, Goa)
  // =========================================================================
  private buildWalledVillage(ctx: BuildContext): boolean {
    const {W, H, grid, blocked, edgeExits, buildings, addScreenExit, placedExits, stampBuilding, random} = ctx;
    const isLeaf = this.loc.id === ctx.rom.locations.Leaf.id;
    const isJoel = this.loc.id === ctx.rom.locations.Joel.id;
    const isGoa = this.loc.id === ctx.rom.locations.Goa.id;
    const set = (x: number, y: number, t: number, block = false) => {
      if (x < 0 || x >= W || y < 0 || y >= H) return;
      grid[y * W + x] = t;
      blocked[y * W + x] = block ? 1 : 0;
    };

    // 1. Authentic 3-row stone north wall, 2-col west/east walls, and south wall/hedgerow.
    for (let x = 0; x < W; x++) {
      set(x, 0, 0x9e, true);
      set(x, 1, 0x71, true);
      set(x, 2, (x % 7 === 3) ? 0x9d : 0x72, true);
      set(x, H - 1, isLeaf ? 0xfb : 0x71, true);
    }
    for (let y = 0; y < H; y++) {
      set(0, y, 0x67, true);
      set(1, y, 0x70, true);
      set(2, y, 0xb3, false);
      set(W - 2, y, 0x70, true);
      set(W - 1, y, 0x66, true);
    }
    set(1, 0, 0xa0, true); set(2, 0, 0x9f, true); set(2, 1, 0x73, true); set(2, 2, 0x74, true);
    set(W - 2, 0, 0xa0, true); set(W - 3, 2, 0x76, true);
    set(1, H - 1, 0x77, true); set(W - 2, H - 1, 0x77, true);

    // 2. Organic 2-tile-wide cobblestone avenue with a gentle vanilla-style jog!
    const vxNorth = 14 + random.nextInt(4);
    const vxSouth = Math.max(13, Math.min(17, vxNorth + random.pick([-2, -1, 0, 1, 2])));
    const hyWest = 12 + random.nextInt(3);
    const hyEast = Math.max(12, Math.min(14, hyWest + random.pick([-1, 0, 1])));
    const hyMin = Math.min(hyWest, hyEast);
    const hyMax = Math.max(hyWest, hyEast);
    const roadBot = H - 3;

    for (let y = 3; y <= hyMax + 1; y++) {
      set(vxNorth, y, 0xb4, false);
      set(vxNorth + 1, y, 0xb4, false);
    }
    for (let y = hyMin; y <= roadBot; y++) {
      set(vxSouth, y, 0xb4, false);
      set(vxSouth + 1, y, 0xb4, false);
    }
    for (let x = 2; x <= Math.max(vxNorth, vxSouth) + 1; x++) {
      set(x, hyWest, x === 2 ? 0xb5 : 0xb4, false);
      set(x, hyWest + 1, x === 2 ? 0xb5 : 0xb4, false);
    }
    for (let x = Math.min(vxNorth, vxSouth); x <= W - 3; x++) {
      set(x, hyEast, 0xb4, false);
      set(x, hyEast + 1, 0xb4, false);
    }

    // 3. Punch exact 3D stone-framed edge exits aligned with the avenues (supports N/S/E/W!).
    for (const ex of edgeExits) {
      if (ex.origType === 'edge:top') {
        const gx = vxNorth === 15 ? 16 : vxNorth;
        const sx = gx >= 16 ? 1 : 0;
        const tx = gx % 16;
        // Exact vanilla Leaf/Goa 3D north gate (77/70/75 left jamb, b3 b2 shadow opening, 77/71/72 right jamb)
        set(gx - 1, 0, 0x77, true); set(gx - 1, 1, 0x70, true); set(gx - 1, 2, 0x75, true);
        set(gx + 2, 0, 0x77, true); set(gx + 2, 1, 0x71, true); set(gx + 2, 2, 0x72, true);
        for (let y = 0; y <= 2; y++) {
          set(gx, y, 0xb3, false);
          set(gx + 1, y, 0xb2, false);
        }
        for (let x = Math.min(gx, vxNorth); x <= Math.max(gx + 1, vxNorth + 1); x++) {
          set(x, 3, 0xb4, false);
          set(x, 4, 0xb4, false);
        }
        addScreenExit(sx, topEdge({left: tx, width: 2}));
        placedExits.push({origPos: ex.origPos, origType: ex.origType, newPos: sx, newType: 'edge:top'});
      } else if (ex.origType === 'edge:bottom') {
        const gx = vxSouth === 15 ? 14 : vxSouth;
        const sx = gx >= 16 ? 1 : 0;
        const tx = gx % 16;
        // Clean 3D south gate jambs (70 left, 70 73 right, shadowed b3 b2 opening)
        set(gx - 1, H - 1, 0x70, true);
        set(gx + 2, H - 1, 0x70, true); set(gx + 3, H - 1, 0x73, true);
        for (let y = roadBot; y < H; y++) {
          set(gx, y, y === H - 1 ? 0xb3 : 0xb2, false);
          set(gx + 1, y, 0xb2, false);
        }
        addScreenExit((1 << 4) | sx, bottomEdge({left: tx, width: 2}));
        placedExits.push({origPos: ex.origPos, origType: ex.origType, newPos: (1 << 4) | sx, newType: 'edge:bottom'});
      } else if (ex.origType === 'edge:right') {
        const gy = Math.max(18, Math.min(23, hyEast + 4));
        const sy = Math.floor(gy / 15);
        const ty = gy % 15;
        // Exact vanilla Leaf 3D east gate: 77/71/72 wall cap above, b2 opening + f0 fc curb, 70 73 / 70 74 bevel below!
        set(W - 2, gy - 3, 0x77, true); set(W - 1, gy - 3, 0x77, true);
        set(W - 2, gy - 2, 0x71, true); set(W - 1, gy - 2, 0x71, true);
        set(W - 2, gy - 1, 0x72, true); set(W - 1, gy - 1, 0x72, true);
        for (let x = W - 2; x < W; x++) {
          set(x, gy, 0xb2, false);
          set(x, gy + 1, 0xb2, false);
        }
        set(W - 2, gy + 2, 0xf0, false); set(W - 1, gy + 2, 0xfc, false);
        set(W - 2, gy + 3, 0x70, true);  set(W - 1, gy + 3, 0x73, true);
        set(W - 2, gy + 4, 0x70, true);  set(W - 1, gy + 4, 0x74, true);
        // Connect right gate cleanly to horizontal avenue along east side
        for (let y = Math.min(hyEast, gy); y <= Math.max(hyEast + 1, gy + 1); y++) {
          set(W - 4, y, 0xb4, false);
          set(W - 3, y, 0xb4, false);
        }
        addScreenExit((sy << 4) | 1, rightEdge({top: ty, height: 2}));
        placedExits.push({origPos: ex.origPos, origType: ex.origType, newPos: (sy << 4) | 1, newType: 'edge:right'});
      } else if (ex.origType === 'edge:left') {
        const gy = Math.max(18, Math.min(23, hyWest + 4));
        const sy = Math.floor(gy / 15);
        const ty = gy % 15;
        // Symmetric 3D west gate (ready for arbitrary area shuffle!)
        set(0, gy - 3, 0x77, true); set(1, gy - 3, 0x77, true);
        set(0, gy - 2, 0x71, true); set(1, gy - 2, 0x71, true);
        set(0, gy - 1, 0x72, true); set(1, gy - 1, 0x72, true);
        for (let x = 0; x <= 1; x++) {
          set(x, gy, 0xb2, false);
          set(x, gy + 1, 0xb2, false);
        }
        set(0, gy + 2, 0xfc, false); set(1, gy + 2, 0xf0, false);
        set(0, gy + 3, 0x73, true);  set(1, gy + 3, 0x70, true);
        set(0, gy + 4, 0x74, true);  set(1, gy + 4, 0x70, true);
        for (let y = Math.min(hyWest, gy); y <= Math.max(hyWest + 1, gy + 1); y++) {
          set(2, y, 0xb5, false);
          set(3, y, 0xb4, false);
        }
        addScreenExit(sy << 4, leftEdge({top: ty, height: 2}));
        placedExits.push({origPos: ex.origPos, origType: ex.origType, newPos: sy << 4, newType: 'edge:left'});
      }
    }

    // 4. Define the 4 courtyard quadrants.
    //    For Joel, reserve SE corner (rows 24..29 cols 21..31) for its iconic inset mountain corner!
    if (isJoel) {
      this.stampGrid(grid, blocked, W, 21, 24, STAMP_JOEL_MOUNTAIN_CORNER_SE, true);
    }

    const quads: Array<{x0: number; x1: number; y0: number; y1: number; bldgs: BuildingStamp[]}> = [
      {x0: 3, x1: vxNorth - 1, y0: 3, y1: hyWest - 1, bldgs: []},
      {x0: vxNorth + 2, x1: W - 3, y0: 3, y1: hyEast - 1, bldgs: []},
      {x0: 3, x1: vxSouth - 1, y0: hyWest + 2, y1: roadBot, bldgs: []},
      {x0: vxSouth + 2, x1: W - 3, y0: hyEast + 2, y1: isJoel ? 23 : roadBot, bldgs: []},
    ];

    // Pair any narrow wooden shed (e.g. Leaf/Joel's shed) directly onto a companion house
    // so sheds are NEVER left floating alone in the middle of grass!
    const sheds = buildings.filter(b => b.isShed);
    const mainBldgs = random.shuffle(buildings.filter(b => !b.isShed)).sort((a, b) => b.w - a.w);

    // For Joel, leave SE quadrant (index 3) open for its signature organic curved lake + mountain corner!
    const availQuadIndices = isJoel ? random.shuffle([0, 1, 2]) : random.shuffle([0, 1, 2, 3]);
    let qi = 0;
    for (const b of mainBldgs) {
      let placed = false;
      for (let tries = 0; tries < availQuadIndices.length; tries++) {
        const q = quads[availQuadIndices[(qi + tries) % availQuadIndices.length]];
        const usedW = q.bldgs.reduce((s, x) => s + x.w, 0);
        const availW = q.x1 - q.x0 + 1;
        const availH = q.y1 - q.y0 + 1;
        if (usedW + b.w <= availW && b.h + 2 <= availH) {
          q.bldgs.push(b);
          qi = (qi + tries + 1) % availQuadIndices.length;
          placed = true;
          break;
        }
      }
      if (!placed) return false;
    }
    // Attach every shed flush against a companion house in a quadrant that has room!
    for (const shed of sheds) {
      let attached = false;
      for (const qIdx of random.shuffle([...availQuadIndices])) {
        const q = quads[qIdx];
        if (q.bldgs.length === 0) continue;
        const usedW = q.bldgs.reduce((s, x) => s + x.w, 0);
        const availW = q.x1 - q.x0 + 1;
        const availH = q.y1 - q.y0 + 1;
        if (usedW + shed.w <= availW && shed.h + 2 <= availH) {
          q.bldgs.push(shed);
          attached = true;
          break;
        }
      }
      if (!attached) return false;
    }

    // 5. Place buildings cleanly inside each quadrant (sheds flush gap=0 next to their house!),
    //    and populate open yards / scenic corners with reusable vanilla scenic stamps!
    let placedRingedWell = false;
    for (let qIdx = 0; qIdx < 4; qIdx++) {
      const q = quads[qIdx];
      if (q.bldgs.length === 0) {
        // Open quadrant: Joel gets one of the organic curved lakes; others mix-and-match lakes, wells & gardens!
        const stamp = isJoel
          ? random.pick([STAMP_ORGANIC_LAKE, STAMP_ORGANIC_LAKE_2])
          : random.pick([
              STAMP_ORGANIC_LAKE,
              STAMP_ORGANIC_LAKE_2,
              STAMP_RINGED_WELL,
              STAMP_GARDEN_COURTYARD,
              STAMP_GARDEN_SMALL,
            ]);
        const sw = stamp[0].length;
        const sh = stamp.length;
        if (q.x1 - q.x0 + 1 >= sw && q.y1 - q.y0 + 1 >= sh) {
          const sx = q.x0 + Math.floor(((q.x1 - q.x0 + 1) - sw) / 2);
          const sy = q.y0 + Math.floor(((q.y1 - q.y0 + 1) - sh) / 2);
          this.stampScenic(grid, blocked, W, sx, sy, stamp);
          if (stamp === STAMP_RINGED_WELL) placedRingedWell = true;
        }
        this.sprinkleFlowers(grid, blocked, W, q.x0, q.x1, q.y0, q.y1, random, 0.12);
        continue;
      }

      const sumW = q.bldgs.reduce((s, b) => s + b.w, 0);
      const hasShed = q.bldgs.some(b => b.isShed);
      // Attach sheds flush (gap = 0) right against their companion house!
      const gap = hasShed ? 0 : (q.bldgs.length > 1 && sumW + 1 <= q.x1 - q.x0 + 1 ? 1 : 0);
      const totalW = sumW + gap * Math.max(0, q.bldgs.length - 1);
      const slackX = Math.max(0, (q.x1 - q.x0 + 1) - totalW);
      let curX = q.x0 + Math.floor(slackX / 2);
      const maxH = Math.max(...q.bldgs.map(b => b.h));
      const slackY = Math.max(0, (q.y1 - q.y0 + 1) - maxH - 2);
      const baseY = q.y0 + Math.min(1, slackY);

      for (let bi = 0; bi < q.bldgs.length; bi++) {
        const b = q.bldgs[bi];
        // When two buildings sit flush together (gap === 0), offset the second one vertically
        // by 1 row (like vanilla Leaf & Portoa) for organic, non-boxy rooflines!
        const vOffset = (gap === 0 && bi === 1 && !b.isShed && baseY + maxH + 1 <= q.y1 - 1) ? 1 : 0;
        const py = baseY + (maxH - b.h) + vOffset;
        const isLastInCluster = bi === q.bldgs.length - 1 || gap > 0;
        const {dgx, dgy} = stampBuilding(b, curX, py, isLastInCluster);

        // Front-yard wooden fence ($5b) along dgy+1 with a clean paved walk at dgx.
        // In Goa, leave dgx+1 clear as well so paired stationary door guards ($80/$81) stand cleanly!
        if (!b.isShed && dgy + 2 <= q.y1) {
          for (let fx = curX; fx < curX + b.w; fx++) {
            if (fx === dgx || ((b.wideDoor || isGoa) && fx === dgx + 1)) continue;
            if (grid[(dgy + 1) * W + fx] === 0xb2) {
              set(fx, dgy + 1, 0x5b, true);
            }
          }
        }
        if (qIdx < 2) {
          const targetY = qIdx === 0 ? hyWest : hyEast;
          for (let y = dgy + 1; y <= targetY; y++) set(dgx, y, 0xb4, false);
        } else {
          const walkY = Math.min(q.y1 - 1, dgy + 2);
          for (let y = dgy + 1; y <= walkY; y++) set(dgx, y, 0xb4, false);
          const xStart = Math.min(dgx, vxSouth);
          const xEnd = Math.max(dgx, vxSouth + 1);
          for (let x = xStart; x <= xEnd; x++) {
            if (!blocked[walkY * W + x]) set(x, walkY, 0xb4, false);
          }
        }
        curX += b.w + gap;
      }

      // If Goa or Joel (or any village with open space beside a house) has a 5x5 clear spot,
      // stamp the iconic Ringed Cobblestone Well Plaza!
      if (!placedRingedWell && (isGoa || isJoel || random.next() < 0.5)) {
        const spot = this.findClearSpot(grid, blocked, W, q.x0, q.x1, q.y0, q.y1, 5, 5);
        if (spot) {
          this.stampScenic(grid, blocked, W, spot[0], spot[1], STAMP_RINGED_WELL);
          placedRingedWell = true;
        }
      }

      // Add a neat contiguous horizontal $3d fence strip (length 3-5) along an open yard edge.
      if (qIdx >= 2 && q.y1 - 1 > baseY + maxH + 2) {
        const fy = q.y1;
        const fx0 = q.x0 + 2;
        const fx1 = Math.min(q.x1 - 2, fx0 + 4);
        let clear = true;
        for (let x = fx0; x <= fx1; x++) {
          if (blocked[fy * W + x] || grid[fy * W + x] !== 0xb2) { clear = false; break; }
        }
        if (clear) {
          for (let x = fx0; x <= fx1; x++) set(x, fy, 0x3d, true);
        }
      }
      this.sprinkleFlowers(grid, blocked, W, q.x0, q.x1, q.y0, q.y1, random, 0.12);
    }

    // Fallback for Goa/Joel: if no 5x5 spot was open for a ringed well, place a 3x3 meadow well!
    if (!placedRingedWell && (isGoa || isJoel)) {
      for (const q of random.shuffle([...quads])) {
        const spot = this.findClearSpot(grid, blocked, W, q.x0, q.x1, q.y0, q.y1, 3, 3);
        if (spot) {
          this.stampScenic(grid, blocked, W, spot[0], spot[1], STAMP_MEADOW_WELL);
          break;
        }
      }
    }

    return true;
  }

  // =========================================================================
  // Archetype 2: Forest Village (2x2: Oak)
  // =========================================================================
  private buildForestVillage(ctx: BuildContext): boolean {
    const {W, H, grid, blocked, edgeExits, buildings, addScreenExit, placedExits, stampBuilding, random} = ctx;
    const set = (x: number, y: number, t: number, block = false) => {
      if (x < 0 || x >= W || y < 0 || y >= H) return;
      grid[y * W + x] = t;
      blocked[y * W + x] = block ? 1 : 0;
    };

    // 1. Authentic double-thick Oak forest canopy border + continuous inner $3d wooden fence ring.
    for (let x = 0; x < W; x++) {
      set(x, 0, x === 0 ? 0x8b : (x % 2 === 1 ? 0xf3 : 0x8c), true);
      set(x, 1, x === 0 ? 0xf3 : (x === 1 ? 0x8d : (x === W - 1 ? 0x8e : (x % 2 === 0 ? 0xf7 : 0x8f))), true);
      set(x, H - 2, x === 0 ? 0x8b : (x % 2 === 1 ? 0xf3 : 0xfa), true);
      set(x, H - 1, x % 2 === 0 ? 0xf3 : 0x8b, true);
    }
    for (let y = 2; y < H - 2; y++) {
      const even = y % 2 === 0;
      set(0, y, even ? 0x8b : 0xf3, true);
      set(1, y, even ? 0xf3 : 0x8d, true);
      set(2, y, even ? 0xf4 : 0xf6, true);
      set(W - 2, y, even ? 0xf2 : 0xf5, true);
      set(W - 1, y, even ? 0xf3 : 0x8e, true);
    }
    for (let x = 3; x <= W - 3; x++) {
      set(x, 2, 0x3d, true);
      set(x, H - 4, 0x3d, true);
      set(x, H - 3, (x % 2 === 1) ? 0xf1 : 0xb2, x % 2 === 1);
    }
    for (let y = 2; y <= H - 4; y++) {
      set(3, y, 0x3d, true);
      set(W - 3, y, 0x3d, true);
    }

    // 2. Punch the south forest exit cleanly through the canopy.
    const pathNodes: Array<[number, number]> = [];
    for (const ex of edgeExits) {
      if (ex.origType === 'edge:bottom') {
        const sx = random.nextInt(2);
        const tx = sx === 0 ? (10 + random.nextInt(4)) : (2 + random.nextInt(6));
        const gx = sx * 16 + tx;
        for (let y = H - 5; y < H; y++) {
          set(gx, y, 0xb2, false);
          set(gx + 1, y, 0xb2, false);
        }
        set(gx - 1, H - 2, 0xf8, true);
        set(gx - 1, H - 1, 0xf8, true);
        set(gx + 2, H - 2, 0xf9, true);
        set(gx + 2, H - 1, 0xf9, true);
        addScreenExit((1 << 4) | sx, bottomEdge({left: tx, width: 2}));
        placedExits.push({origPos: ex.origPos, origType: ex.origType, newPos: (1 << 4) | sx, newType: 'edge:bottom'});
        pathNodes.push([gx, H - 5]);
      }
    }

    // 3. Always place a fenced flower garden pen (classic Oak 10x5 or custom courtyard/small variant)
    //    in either NW or NE corner!
    const gardenOnEast = random.next() < 0.5;
    const gardenStamp = random.pick([STAMP_FENCED_GARDEN, STAMP_GARDEN_COURTYARD]);
    const gardenW = gardenStamp[0].length;
    const gardenX = gardenOnEast ? (W - 3 - gardenW) : 3;
    this.stampScenic(grid, blocked, W, gardenX, 2, gardenStamp);

    // 4. Place the 4 cozy forest huts around the remaining forest clearings (avoiding the garden pen!).
    const slots = random.shuffle([
      gardenOnEast ? {x0: 5, x1: 14, y0: 4, y1: 12} : {x0: 14, x1: 27, y0: 4, y1: 11},
      gardenOnEast ? {x0: 18, x1: 27, y0: 9, y1: 16} : {x0: 5, x1: 13, y0: 9, y1: 16},
      {x0: 5, x1: 13, y0: 18, y1: 24},
      {x0: 18, x1: 27, y0: 18, y1: 24},
    ]);
    const shuffledBldgs = random.shuffle([...buildings]);
    for (let i = 0; i < shuffledBldgs.length; i++) {
      const b = shuffledBldgs[i];
      const sl = slots[i % slots.length];
      const maxX = Math.max(sl.x0, sl.x1 - b.w + 1);
      const maxY = Math.max(sl.y0, sl.y1 - b.h);
      const px = sl.x0 + random.nextInt(Math.max(1, maxX - sl.x0 + 1));
      const py = sl.y0 + random.nextInt(Math.max(1, maxY - sl.y0 + 1));
      const {dgx, dgy} = stampBuilding(b, px, py, true);
      pathNodes.push([dgx, dgy + 1]);
    }

    // 5. Stamp Oak's signature fence-capped blue pond in a free central clearing!
    const pondSpot = this.findClearSpot(grid, blocked, W, 11, 20, 12, 23, 3, 5);
    if (pondSpot) {
      this.stampScenic(grid, blocked, W, pondSpot[0], pondSpot[1], STAMP_SMALL_POND);
    }

    // 6. Paint smooth, organic 3-tile-wide auto-tiled dirt clearings ($c4..$cc)!
    const dirtMask = new Uint8Array(W * H);
    const hubX = 14 + random.nextInt(4);
    const hubY = 13 + random.nextInt(3);
    const paintBlob = (cx: number, cy: number, r: number) => {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          const x = cx + dx;
          const y = cy + dy;
          if (x > 4 && x < W - 4 && y > 3 && y < H - 5 && !blocked[y * W + x]) {
            dirtMask[y * W + x] = 1;
          }
        }
      }
    };
    const paintSmoothPath = (x0: number, y0: number, x1: number, y1: number) => {
      let cx = x0;
      let cy = y0;
      while (cx !== x1 || cy !== y1) {
        paintBlob(cx, cy, 1);
        if (Math.abs(x1 - cx) >= Math.abs(y1 - cy)) cx += cx < x1 ? 1 : -1;
        else cy += cy < y1 ? 1 : -1;
      }
      paintBlob(x1, y1, 1);
    };
    for (const [nx, ny] of pathNodes) {
      paintSmoothPath(nx, ny, hubX, hubY);
    }
    this.applyAutoTiledDirt(grid, blocked, dirtMask, W, H, 4, W - 4, 3, H - 5);

    // Add Oak's signature tree stump ($3c) in an open grassy spot
    const stumpSpot = this.findClearSpot(grid, blocked, W, 5, W - 6, 4, H - 6, 3, 3);
    if (stumpSpot) {
      this.stampScenic(grid, blocked, W, stumpSpot[0], stumpSpot[1], STAMP_MEADOW_WELL);
    }
    this.sprinkleFlowers(grid, blocked, W, 4, W - 4, 3, H - 5, random, 0.08);
    return true;
  }

  // =========================================================================
  // Archetype 3: Cliffside Strip Towns (3x1: Brynmaer, Swan; 2x1: Amazones, Sahara)
  // =========================================================================
  private buildStripTown(ctx: BuildContext): boolean {
    const {W, H, w, grid, blocked, edgeExits, buildings, addScreenExit, placedExits, stampBuilding, random} = ctx;
    const isAmazones = this.loc.id === ctx.rom.locations.Amazones.id;
    const isBrynmaer = this.loc.id === ctx.rom.locations.Brynmaer.id;
    const isSwan = this.loc.id === ctx.rom.locations.Swan.id;
    const isCobble = isBrynmaer || isSwan;
    const streetTile = isCobble ? 0xb4 : 0xb2;
    const set = (x: number, y: number, t: number, block = false) => {
      if (x < 0 || x >= W || y < 0 || y >= H) return;
      grid[y * W + x] = t;
      blocked[y * W + x] = block ? 1 : 0;
    };

    // 1. Fill main street & authentic rocky cliff walls (bottom rows 11..14, left/right borders).
    grid.fill(streetTile);
    const midX = Math.floor(W / 2);
    for (let x = 0; x < W; x++) {
      const east = x >= midX;
      set(x, 0, 0x35, true);
      set(x, 1, 0x35, true);
      set(x, 11, east ? 0x60 : 0x61, true);
      set(x, 12, east ? 0x62 : 0x63, true);
      set(x, 13, east ? 0x62 : 0x63, true);
      set(x, 14, east ? 0x62 : 0x63, true);
    }
    for (let y = 0; y < H; y++) {
      set(0, y, y < 4 ? 0x69 : 0x63, true);
      set(1, y, y < 4 ? 0x67 : (y === 4 ? 0x69 : (y === 10 ? 0x6d : (y >= 11 ? 0x63 : 0x6b))), true);
      set(W - 2, y, y < 5 ? 0x66 : (y === 5 ? 0x68 : (y === 10 ? 0x6c : (y >= 11 ? 0x62 : 0x6a))), true);
      set(W - 1, y, y < 5 ? 0x68 : 0x62, true);
    }
    set(2, 11, 0x6d, true);
    set(W - 3, 11, 0x6c, true);

    // 2. Pack shuffled row-houses tightly along the north side (keeping sheds attached flush!).
    const hasTopExit = edgeExits.some(e => e.origType === 'edge:top');
    const ordered = random.shuffle([...buildings]);
    const totalBldgW = ordered.reduce((s, b) => s + b.w, 0) + (hasTopExit ? 2 : 0);
    const usableW = W - 4;
    const extraSpace = Math.max(0, usableW - totalBldgW);
    const topAlleySlot = hasTopExit ? (1 + random.nextInt(Math.max(1, ordered.length - 1))) : -1;

    let curX = 2 + Math.min(1, Math.floor(extraSpace / 4));
    let remainingSlack = Math.max(0, extraSpace - (curX - 2));
    const doorCountOnScreen = new Map<number, number>();
    let elderDoorX = -1;

    for (let i = 0; i < ordered.length; i++) {
      if (i === topAlleySlot) {
        if (curX % 16 === 15) curX++;
        const topEx = edgeExits.find(e => e.origType === 'edge:top')!;
        const sx = Math.floor(curX / 16);
        const tx = curX % 16;
        for (let y = 0; y <= 4; y++) {
          set(curX, y, 0xb3, false);
          set(curX + 1, y, 0xb2, false);
        }
        set(curX, 5, 0xb2, false);
        set(curX + 1, 5, 0xb2, false);
        addScreenExit(sx, topEdge({left: tx, width: 2}));
        placedExits.push({origPos: topEx.origPos, origType: topEx.origType, newPos: sx, newType: 'edge:top'});
        curX += 2;
      }

      const b = ordered[i];
      const isElder = isAmazones && b.origPos === 0x01 && b.origType === 'door2';
      if (isElder) {
        while ((curX + b.doorX) % 16 < 2 || (curX + b.doorX) % 16 > 13) {
          if (curX + b.w + 1 < W - 2) curX++;
          else break;
        }
      }
      if (curX + b.w > W - 2) return false;
      const dPos = Math.floor((curX + b.doorX) / 16);
      if ((doorCountOnScreen.get(dPos) ?? 0) >= 3) return false;
      doorCountOnScreen.set(dPos, (doorCountOnScreen.get(dPos) ?? 0) + 1);

      const doorRow = isElder ? 5 : Math.min(5, Math.max(4, b.h - 1));
      const py = Math.max(0, doorRow - b.doorY);
      for (let ry = 0; ry < py; ry++) {
        for (let rx = 0; rx < b.w; rx++) {
          set(curX + rx, ry, 0x35, true);
        }
      }
      const {dgx, dgy} = stampBuilding(b, curX, py, false);
      if (isElder) elderDoorX = dgx;
      set(dgx, dgy + 1, streetTile, false);
      curX += b.w;

      // Never detach a shed from its neighboring row-houses!
      const nextIsShed = i + 1 < ordered.length && ordered[i + 1].isShed;
      if (!b.isShed && !nextIsShed && remainingSlack > 0 && i < ordered.length - 1 && random.next() < 0.35) {
        for (let gy = 0; gy <= dgy; gy++) {
          set(curX, gy, gy < 3 ? 0x35 : (gy === dgy ? 0x5b : 0xa2), true);
        }
        curX += 1;
        remainingSlack -= 1;
      }
    }
    for (let x = curX; x < W - 2; x++) {
      for (let y = 0; y <= 4; y++) set(x, y, y < 3 ? 0x35 : 0x62, true);
    }

    // 3. Punch left, right, and bottom cliff exits directly into the main street!
    for (const ex of edgeExits) {
      if (ex.origType === 'edge:left') {
        const ty = 8;
        for (let x = 0; x <= 2; x++) {
          set(x, ty, streetTile, false);
          set(x, ty + 1, streetTile, false);
        }
        addScreenExit(0, leftEdge({top: ty, height: 2}));
        placedExits.push({origPos: ex.origPos, origType: ex.origType, newPos: 0, newType: 'edge:left'});
      } else if (ex.origType === 'edge:right') {
        const ty = 8;
        for (let x = W - 3; x < W; x++) {
          set(x, ty, streetTile, false);
          set(x, ty + 1, streetTile, false);
        }
        addScreenExit(w - 1, rightEdge({top: ty, height: 2}));
        placedExits.push({origPos: ex.origPos, origType: ex.origType, newPos: w - 1, newType: 'edge:right'});
      } else if (ex.origType === 'edge:bottom') {
        const sx = random.nextInt(w);
        const tx = 4 + random.nextInt(8);
        const gx = sx * 16 + tx;
        for (let y = 8; y <= 10; y++) {
          for (let dx = -2; dx <= 3; dx++) {
            if (gx + dx > 2 && gx + dx < W - 3 && !blocked[y * W + gx + dx]) {
              set(gx + dx, y, 0xb2, false);
            }
          }
        }
        for (let y = 10; y < H; y++) {
          set(gx, y, 0xb2, false);
          set(gx + 1, y, 0xb2, false);
        }
        addScreenExit(sx, bottomEdge({left: tx, width: 2}));
        placedExits.push({origPos: ex.origPos, origType: ex.origType, newPos: sx, newType: 'edge:bottom'});
      }
    }

    // 4. Authentic street landmarks matching each strip town's vanilla personality!
    if (isBrynmaer) {
      // West yellow courtyard with clean blue fountain ($5f — no purple cobble shadow on sand!)
      for (let y = 6; y <= 10; y++) {
        for (let x = 2; x <= 5; x++) {
          if (!blocked[y * W + x]) set(x, y, 0xb2, false);
        }
      }
      set(3, 8, 0x5f, true);
      // East curved yellow-sand exit alcove (like vanilla Brynmaer!) with second fountain
      for (let y = 7; y <= 10; y++) {
        const xStart = y === 7 ? W - 6 : (y === 8 ? W - 8 : W - 11);
        for (let x = xStart; x < W; x++) {
          if (!blocked[y * W + x]) set(x, y, 0xb2, false);
        }
      }
      if (!blocked[6 * W + (W - 9)]) {
        set(W - 9, 6, 0x5f, true); set(W - 8, 6, 0xdf, true);
      }
    } else if (isSwan) {
      for (let x = 3; x < W - 3; x++) {
        if (!blocked[10 * W + x] && grid[11 * W + x] !== 0xb2) {
          grid[10 * W + x] = random.next() < 0.15 ? 0xde : 0xb2;
        }
      }
      if (!blocked[8 * W + (W - 5)]) set(W - 5, 8, 0x3c, true);
    } else {
      for (let p = 0; p < 2; p++) {
        const px = 4 + p * 10 + random.nextInt(3);
        if (px + 5 < W - 3) {
          this.paintBorderedPatch(grid, blocked, W, px, 7, 5, 3);
        }
      }
      if (!blocked[7 * W + 4] && !blocked[7 * W + 5]) {
        set(4, 7, 0x3c, true);
        set(5, 7, 0xc2, true);
      }
      if (isAmazones) {
        const fx = elderDoorX > 16 ? 12 : 24;
        if (fx >= 5 && fx <= W - 5) {
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              if (!blocked[(9 + dy) * W + (fx + dx)]) set(fx + dx, 9 + dy, 0xb4, false);
            }
          }
          set(fx, 9, 0x5f, true);
          set(fx + 1, 9, 0xdf, true);
        }
      }
    }

    return true;
  }

  // =========================================================================
  // Archetype 4: Canal Island City (2x2: Portoa)
  // =========================================================================
  private buildCanalTown(ctx: BuildContext): boolean {
    const {W, H, grid, blocked, edgeExits, buildings, addScreenExit, placedExits, stampBuilding, random} = ctx;
    const set = (x: number, y: number, t: number, block = false) => {
      if (x < 0 || x >= W || y < 0 || y >= H) return;
      grid[y * W + x] = t;
      blocked[y * W + x] = block ? 1 : 0;
    };

    grid.fill(0x88);
    blocked.fill(1);

    const palace = buildings.find(b => b.origType === 'fortress');
    const houses = random.shuffle(buildings.filter(b => b.origType !== 'fortress'));
    if (!palace) return false;

    const palaceOnEast = random.next() < 0.5;
    const islands = [
      {x0: 1, x1: 14, y0: 3, y1: 10},   // NW
      {x0: 17, x1: 30, y0: 3, y1: 10},  // NE
      {x0: 2, x1: 14, y0: 16, y1: 27},  // SW
      {x0: 17, x1: 29, y0: 16, y1: 27}, // SE
    ];

    // Draw clean island shorelines: thin $d6 on right edges, $5c wooden fence on SW outer west edge,
    // and NO double-thick black shadows!
    const drawIslandBase = (isl: {x0: number; x1: number; y0: number; y1: number}, isSW: boolean) => {
      for (let y = isl.y0; y <= isl.y1; y++) {
        for (let x = isl.x0; x <= isl.x1; x++) {
          set(x, y, 0xb2, false);
        }
      }
      for (let x = isl.x0; x <= isl.x1; x++) {
        set(x, isl.y0, 0xd5, true);
        set(x, isl.y1, 0x7a, true);
        set(x, isl.y1 + 1, 0x81, true);
      }
      for (let y = isl.y0; y <= isl.y1; y++) {
        set(isl.x0, y, isSW ? 0x5c : 0xd9, true);
        set(isl.x1, y, 0xd6, true); // clean thin right shoreline edge (matching vanilla Portoa)
        set(isl.x1 + 1, y, 0x89, true);
      }
      if (!isSW) set(isl.x0, isl.y0, 0xd8, true);
      set(isl.x1, isl.y0, 0xda, true);
    };

    // 1. Palace Island (NW or NE) with authentic rounded stone pillar bases & white parapet pedestals!
    const palIdx = palaceOnEast ? 1 : 0;
    const otherNorthIdx = palaceOnEast ? 0 : 1;
    const palX0 = palIdx === 0 ? 1 : 17;
    for (let y = 0; y <= 4; y++) {
      for (let x = palX0; x < palX0 + 14; x++) {
        set(x, y, 0x40, true);
      }
      set(palX0 + 1, y, 0x42, true); set(palX0 + 2, y, 0x41, true);
      set(palX0 + 12, y, 0x42, true); set(palX0 + 13, y, 0x41, true);
      set(palX0 + 14, y, 0x89, true);
    }
    set(palX0, 5, 0x78, true); set(palX0 + 1, 5, 0x42, true); set(palX0 + 2, 5, 0x4f, true);
    set(palX0, 6, 0x81, true); set(palX0 + 1, 6, 0x43, true); set(palX0 + 2, 6, 0x7c, true);
    set(palX0 + 11, 5, 0x4f, true); set(palX0 + 12, 5, 0x42, true); set(palX0 + 13, 5, 0x4f, true);
    set(palX0 + 11, 6, 0x7c, true); set(palX0 + 12, 6, 0x43, true); set(palX0 + 13, 6, 0x7c, true);

    const palDoorX = palX0 + 6;
    stampBuilding(palace, palDoorX - palace.doorX, 4 - palace.doorY, false);
    for (let y = 5; y <= 9; y++) {
      set(palX0 + 3, y, 0x21, true);
      set(palX0 + 10, y, 0x21, true);
      for (let x = palX0 + 4; x <= palX0 + 9; x++) {
        set(x, y, x === palX0 + 4 ? 0xb3 : 0xb2, false);
      }
    }
    for (const [bx1, bx2] of [[palX0 + 3, palX0 + 4], [palX0 + 9, palX0 + 10]]) {
      set(bx1, 10, 0x53, true); set(bx2, 10, 0x53, true);
      set(bx1, 11, 0x54, true); set(bx2, 11, 0x54, true);
      set(bx1, 12, 0x81, true); set(bx2, 12, 0x81, true);
    }
    for (let y = 10; y <= 16; y++) {
      set(palDoorX - 1, y, y === 14 ? 0x53 : (y === 15 ? 0x54 : 0x21), true);
      set(palDoorX, y, y === 10 ? 0xb6 : 0xb5, false);
      set(palDoorX + 1, y, y === 10 ? 0xb2 : 0xb4, false);
      set(palDoorX + 2, y, y === 14 ? 0x53 : (y === 15 ? 0x54 : 0x21), true);
    }

    // 2. Residential islands + houses
    const resIslands = [islands[otherNorthIdx], islands[2], islands[3]];
    drawIslandBase(resIslands[0], false);
    drawIslandBase(resIslands[1], true);
    drawIslandBase(resIslands[2], false);

    const islBldgs: BuildingStamp[][] = [[], [], []];
    const sortedHouses = [...houses].sort((a, b) => b.w - a.w);
    for (const b of sortedHouses) {
      let placed = false;
      for (const idx of random.shuffle([0, 1, 2])) {
        const usedW = islBldgs[idx].reduce((s, x) => s + x.w, 0);
        const availW = resIslands[idx].x1 - resIslands[idx].x0 - 1;
        if (islBldgs[idx].length < 2 && usedW + b.w <= availW) {
          islBldgs[idx].push(b);
          placed = true;
          break;
        }
      }
      if (!placed) return false;
    }

    const vBridgeX = otherNorthIdx === 0 ? 6 : 21;
    const hBridgeY = 23;

    for (let idx = 0; idx < 3; idx++) {
      const isl = resIslands[idx];
      const bldgs = islBldgs[idx];
      const sumW = bldgs.reduce((s, b) => s + b.w, 0);
      const availW = isl.x1 - isl.x0 - 1;
      const gap = bldgs.length > 1 && sumW + 1 <= availW ? 1 : 0;
      const totalW = sumW + gap * Math.max(0, bldgs.length - 1);
      let cx = isl.x0 + 1 + Math.floor(Math.max(0, availW - totalW) / 2);
      for (let bi = 0; bi < bldgs.length; bi++) {
        const b = bldgs[bi];
        // Offset attached houses vertically by 1 row (like vanilla Portoa NE & SE islands!)
        const vOffset = (gap === 0 && bi === 1) ? 1 : 0;
        const targetDoorY = (idx === 0 ? (isl.y1 - 2) : (isl.y1 - 4)) + vOffset;
        const py = Math.max(idx === 0 ? 1 : isl.y0 + 1, targetDoorY - b.doorY);
        // Never paint extra $b3 shadows on Portoa's tight islands
        stampBuilding(b, cx, py, false);
        cx += b.w + gap;
      }
      const walkY = idx === 0 ? (isl.y1 - 1) : (isl.y1 - 3);
      for (let x = isl.x0 + 1; x < isl.x1; x++) {
        if (!blocked[walkY * W + x]) set(x, walkY, 0xb2, false);
      }
      if (idx > 0) {
        for (let y = isl.y0 + 1; y <= isl.y1 - 2; y++) {
          if (!blocked[y * W + (isl.x0 + 1)]) set(isl.x0 + 1, y, 0xb2, false);
          if (!blocked[y * W + (isl.x1 - 1)]) set(isl.x1 - 1, y, 0xb2, false);
        }
        for (let x = isl.x0 + 1; x < isl.x1; x++) {
          if (!blocked[(isl.y0 + 1) * W + x]) set(x, isl.y0 + 1, 0xb2, false);
        }
        if (idx === 2 && !blocked[(isl.y1 - 2) * W + (isl.x0 + 3)]) {
          set(isl.x0 + 3, isl.y1 - 2, 0x3c, true);
        }
      }
      this.sprinkleFlowers(grid, blocked, W, isl.x0 + 1, isl.x1 - 1, isl.y0 + 1, isl.y1 - 1, random, 0.1);
    }

    // 3. Connect islands with authentic Portoa wooden bridges (clearing shoreline shadows at bridge landings!)
    for (let y = 10; y <= 16; y++) {
      set(vBridgeX - 1, y, y === 10 ? 0x91 : (y === 14 ? 0x78 : 0x90), true);
      set(vBridgeX, y, y === 10 ? 0xb6 : (y >= 15 ? 0xb2 : 0xdb), false);
      set(vBridgeX + 1, y, y === 10 ? 0xb2 : (y >= 15 ? 0xb2 : 0xd4), false);
      set(vBridgeX + 2, y, y === 10 ? 0xb2 : (y >= 15 ? 0xb2 : 0xd4), false);
      set(vBridgeX + 3, y, y === 10 ? 0x91 : (y === 14 ? 0x78 : 0x90), true);
    }
    for (let x = 14; x <= 17; x++) {
      set(x, hBridgeY, 0x92, true);
      set(x, hBridgeY + 1, 0xd3, false);
      set(x, hBridgeY + 2, 0xd3, false);
      set(x, hBridgeY + 3, 0x92, true);
    }
    // Clean blue water directly beneath the SW<->SE horizontal bridge (no clipped seawall tiles!)
    for (let x = 15; x <= 16; x++) {
      set(x, hBridgeY + 4, 0x88, true);
      set(x, hBridgeY + 5, 0x88, true);
    }
    for (let x = palDoorX; x <= palDoorX + 1; x++) {
      set(x, 16, 0xb2, false);
      set(x, 17, 0xb2, false);
    }
    for (let x = vBridgeX; x <= vBridgeX + 2; x++) {
      set(x, 9, 0xb2, false);
      set(x, 10, 0xb2, false);
      set(x, 15, 0xb2, false);
      set(x, 16, 0xb2, false);
      set(x, 17, 0xb2, false);
    }

    for (const ex of edgeExits) {
      if (ex.origType === 'edge:left') {
        const ty = 9;
        const gy = 15 + ty;
        for (let x = 0; x <= 2; x++) {
          set(x, gy - 1, 0x92, true);
          set(x, gy, 0xd3, false);
          set(x, gy + 1, 0xd3, false);
          set(x, gy + 2, 0x92, true);
        }
        addScreenExit(0x10, leftEdge({top: ty, height: 2}));
        placedExits.push({origPos: ex.origPos, origType: ex.origType, newPos: 0x10, newType: 'edge:left'});
      } else if (ex.origType === 'edge:right') {
        const ty = 9;
        const gy = 15 + ty;
        for (let x = W - 3; x < W; x++) {
          set(x, gy - 1, 0x92, true);
          set(x, gy, 0xd3, false);
          set(x, gy + 1, 0xd3, false);
          set(x, gy + 2, 0x92, true);
        }
        addScreenExit(0x11, rightEdge({top: ty, height: 2}));
        placedExits.push({origPos: ex.origPos, origType: ex.origType, newPos: 0x11, newType: 'edge:right'});
      }
    }

    return true;
  }

  // =========================================================================
  // Archetype 5: Vertical Canyon / Temple Towns (1x3: Shyron, Zombie Town)
  // =========================================================================
  private buildCanyonTown(ctx: BuildContext): boolean {
    const {
      W, H, grid, blocked, origGrid, edgeExits, buildings,
      addScreenExit, placedExits, registerDoorAt, stampBuilding, random,
    } = ctx;
    const isZombie = this.loc.id === ctx.rom.locations.ZombieTown.id;
    const set = (x: number, y: number, t: number, block = false) => {
      if (x < 0 || x >= W || y < 0 || y >= H) return;
      grid[y * W + x] = t;
      blocked[y * W + x] = block ? 1 : 0;
    };

    const fortress = buildings.find(b => b.origType === 'fortress');
    const caveExit = buildings.find(b => b.origType === 'cave');
    const houses = random.shuffle(buildings.filter(b => b.origType !== 'fortress' && b.origType !== 'cave'));
    if (!fortress) return false;

    if (isZombie) {
      const extractRect = (x0: number, y0: number, bw: number, bh: number): BuildingStamp => {
        const tiles = new Int16Array(bw * bh);
        for (let ry = 0; ry < bh; ry++) {
          for (let rx = 0; rx < bw; rx++) {
            tiles[ry * bw + rx] = origGrid[(y0 + ry) * W + (x0 + rx)];
          }
        }
        return {
          origPos: 0 as Pos, origType: 'door', origDoorTile: 0, wideDoor: false,
          decorative: true, w: bw, h: bh, doorX: 1, doorY: bh - 1, tiles,
        };
      };
      houses.push(extractRect(8, 19, 6, 6));
      houses.push(extractRect(10, 29, 5, 6));
      random.shuffle(houses);
    }

    // 1. Steep canyon walls on left (cols 0..1) and right (cols 14..15), plus cliff base.
    grid.fill(0xb2);
    for (let y = 0; y < H; y++) {
      set(0, y, y < 3 ? 0x69 : 0x63, true);
      set(1, y, y < 5 ? 0x67 : 0x6b, true);
      set(W - 2, y, y < 5 ? 0x66 : 0x6a, true);
      set(W - 1, y, y < 3 ? 0x68 : 0x62, true);
    }
    for (let x = 0; x < W; x++) {
      set(x, H - 3, x < 8 ? 0x61 : 0x60, true);
      set(x, H - 2, x < 8 ? 0x63 : 0x62, true);
      set(x, H - 1, x < 8 ? 0x63 : 0x62, true);
    }

    // 2. Top Temple / Sabera Palace terrace (rows 0..15) with authentic rounded cliff corners & staircase!
    for (let y = 0; y <= 4; y++) {
      for (let x = 2; x <= 13; x++) set(x, y, 0x40, true);
      set(2, y, 0x42, true); set(3, y, 0x41, true);
      set(12, y, 0x42, true); set(13, y, 0x41, true);
    }
    stampBuilding(fortress, 7 - fortress.doorX, 4 - fortress.doorY, false);

    // Authentic curved courtyard rim on row 7..8 (matching vanilla Shyron & Zombie Town!)
    set(1, 7, 0x6d, true); set(2, 7, 0xbb, false);
    set(13, 7, 0xbc, false); set(14, 7, 0x6c, true);

    const stairX = 5 + random.nextInt(4);
    for (let x = 2; x <= 13; x++) {
      set(x, 8, x === 2 ? 0x6d : (x === 13 ? 0x6c : (x < stairX ? 0x61 : 0x60)), true);
      for (let y = 9; y <= 13; y++) {
        set(x, y, x < stairX ? 0x63 : 0x62, true);
      }
      // Clean horizontal cliff base on row 14 (67 west, 66 east — matching vanilla Shyron & Zombie Town!)
      set(x, 14, x < stairX ? 0x67 : 0x66, true);
      // Zombie Town uses rocky overhang (a5/a6) on row 15; Shyron opens directly onto clean grass (b2)!
      if (isZombie) {
        set(x, 15, x === 2 ? 0xa8 : (x === 13 ? 0xa7 : (x < stairX ? 0xa5 : 0xa6)), true);
      } else {
        set(x, 15, 0xb2, false);
      }
    }
    for (let y = 8; y <= 15; y++) {
      set(stairX - 1, y, y === 8 ? 0x91 : (y === 15 ? (isZombie ? 0x78 : 0x4f) : 0x90), true);
      set(stairX, y, y === 8 ? 0xb2 : 0xb8, false);
      set(stairX + 1, y, y === 8 ? 0xb2 : 0xb7, false);
      set(stairX + 2, y, y === 8 ? 0x91 : (y === 15 ? 0x78 : 0x90), true);
    }

    // 3. Place houses snugly against west & east canyon walls with ORGANIC vertical stagger
    //    (in Shyron, top houses can tuck right up into row 15 like vanilla!).
    let curY = isZombie ? 17 : 15;
    let side = random.next() < 0.5 ? 0 : 1;
    const screenDoorCount = new Map<number, number>();
    const maxYLimit = caveExit ? H - 11 : H - 5;
    for (let i = 0; i < houses.length; i++) {
      const b1 = houses[i];
      const b2 = houses[i + 1];
      const b1Doors = 1 + (b1.extraDoors?.length ?? 0);
      const b2Doors = b2 ? 1 + (b2.extraDoors?.length ?? 0) : 0;

      // Pair two single-door houses on opposite walls with organic 1-2 row vertical stagger!
      if (!isZombie && b2 && b1.w + b2.w <= W - 6 && b1Doors + b2Doors <= 3) {
        const stagger = random.pick([1, 2]);
        const rowH = Math.max(b1.h, b2.h + stagger);
        if (curY + rowH > maxYLimit) return false;
        const leftB = side === 0 ? b1 : b2;
        const rightB = side === 0 ? b2 : b1;
        const leftY = curY;
        const rightY = curY + stagger;
        const dPosL = Math.floor((leftY + leftB.doorY) / 15) << 4;
        const dPosR = Math.floor((rightY + rightB.doorY) / 15) << 4;
        if ((screenDoorCount.get(dPosL) ?? 0) + (1 + (leftB.extraDoors?.length ?? 0)) > 3 ||
            (screenDoorCount.get(dPosR) ?? 0) + (1 + (rightB.extraDoors?.length ?? 0)) > 3) {
          curY = (Math.floor(curY / 15) + 1) * 15 + 1;
          if (curY + rowH > maxYLimit) return false;
        }
        const ly2 = curY;
        const ry2 = curY + stagger;
        const dPosL2 = Math.floor((ly2 + leftB.doorY) / 15) << 4;
        const dPosR2 = Math.floor((ry2 + rightB.doorY) / 15) << 4;
        screenDoorCount.set(dPosL2, (screenDoorCount.get(dPosL2) ?? 0) + 1 + (leftB.extraDoors?.length ?? 0));
        screenDoorCount.set(dPosR2, (screenDoorCount.get(dPosR2) ?? 0) + 1 + (rightB.extraDoors?.length ?? 0));
        stampBuilding(leftB, 2, ly2, true);
        stampBuilding(rightB, W - 2 - rightB.w, ry2, false);
        curY += rowH + 2;
        side = 1 - side;
        i++;
        continue;
      }

      const px = side === 0 ? 2 : Math.max(2, W - 2 - b1.w);
      if (curY + b1.h > maxYLimit) return false;
      if (!b1.decorative) {
        const dPos = Math.floor((curY + b1.doorY) / 15) << 4;
        if ((screenDoorCount.get(dPos) ?? 0) + b1Doors > 3) {
          curY += 2;
          if (curY + b1.h > maxYLimit) return false;
        }
        const dPos2 = Math.floor((curY + b1.doorY) / 15) << 4;
        screenDoorCount.set(dPos2, (screenDoorCount.get(dPos2) ?? 0) + b1Doors);
      }
      stampBuilding(b1, px, curY, side === 0);
      curY += isZombie ? Math.max(4, b1.h - 2) : Math.max(5, b1.h + 1);
      side = 1 - side;
    }

    // 4. Bottom exit:
    //    - Zombie Town: exact smooth rounded mountain cave promontory (west OR east wall)!
    //    - Shyron: 2-tile south cliff exit.
    if (caveExit) {
      const caveOnEast = random.next() < 0.5;
      const promY = 34; // rows 34..40 (screen 20 rows 4..10)
      if (!caveOnEast) {
        this.stampGrid(grid, blocked, W, 0, promY, STAMP_ZOMBIE_CAVE_WEST, true);
        // Walkable approach tiles inside the stamp ($b2/$bb/$ba/$b9)
        blocked[(promY + 0) * W + 6] = 0; blocked[(promY + 0) * W + 7] = 0;
        blocked[(promY + 1) * W + 7] = 0;
        blocked[(promY + 6) * W + 2] = 0; blocked[(promY + 6) * W + 3] = 0;
        registerDoorAt(caveExit, 2, promY + 5);
      } else {
        this.stampGrid(grid, blocked, W, 8, promY, STAMP_ZOMBIE_CAVE_EAST, true);
        blocked[(promY + 0) * W + 8] = 0; blocked[(promY + 0) * W + 9] = 0;
        blocked[(promY + 1) * W + 8] = 0;
        blocked[(promY + 6) * W + 12] = 0; blocked[(promY + 6) * W + 13] = 0;
        registerDoorAt(caveExit, 12, promY + 5);
      }
    }
    for (const ex of edgeExits) {
      if (ex.origType === 'edge:bottom') {
        const tx = 4 + random.nextInt(7);
        // Smooth curved bottom canyon funnel (pixel-identical to vanilla Shyron rows 42..44!)
        set(1, H - 3, 0x6d, true); set(2, H - 3, 0xbb, false);
        set(W - 3, H - 3, 0xbc, false); set(W - 2, H - 3, 0x6c, true);
        // Open row H-3 cleanly above the exit funnel
        for (let x = tx - 1; x <= tx + 2; x++) set(x, H - 3, 0xb2, false);
        // Row H-2: curved cliff funnel into the 2-tile exit
        set(tx - 2, H - 2, 0x6d, true);
        set(tx - 1, H - 2, 0xbb, false);
        set(tx,     H - 2, 0xb2, false);
        set(tx + 1, H - 2, 0xb2, false);
        set(tx + 2, H - 2, 0xbc, false);
        set(tx + 3, H - 2, 0x6c, true);
        // Row H-1: clean canyon exit jambs
        set(tx - 1, H - 1, 0x6b, true);
        set(tx,     H - 1, 0xb2, false);
        set(tx + 1, H - 1, 0xb2, false);
        set(tx + 2, H - 1, 0x6a, true);
        addScreenExit(0x20, bottomEdge({left: tx, width: 2}));
        placedExits.push({origPos: ex.origPos, origType: ex.origType, newPos: 0x20, newType: 'edge:bottom'});
      }
    }

    // 5. Authentic canyon terrain decoration:
    if (isZombie) {
      for (let py = 17; py <= H - 8; py += 7) {
        const px = random.next() < 0.5 ? 3 : 8;
        this.paintBorderedPatch(grid, blocked, W, px, py, 5, 4);
      }
      for (let y = 16; y < H - 4; y++) {
        for (let x = 2; x < W - 2; x++) {
          const idx = y * W + x;
          if (blocked[idx]) continue;
          if (grid[idx] === 0xbd && random.next() < 0.25) {
            grid[idx] = random.next() < 0.8 ? 0x7e : 0x7d;
          } else if (grid[idx] === 0xb2 && random.next() < 0.08) {
            grid[idx] = random.next() < 0.6 ? 0xde : 0xc3;
          }
        }
      }
    } else {
      // Shyron: organic auto-tiled dirt clearings ($c4..$cc) + 2 meadow wells ($3c)!
      const dirtMask = new Uint8Array(W * H);
      for (let p = 0; p < 3; p++) {
        const px = 3 + random.nextInt(7);
        const py = 18 + p * 7 + random.nextInt(3);
        for (let dy = 0; dy < 4; dy++) {
          for (let dx = 0; dx < 4; dx++) {
            const x = px + dx;
            const y = py + dy;
            if (x >= 2 && x < W - 2 && y >= 16 && y < H - 4 && !blocked[y * W + x]) {
              dirtMask[y * W + x] = 1;
            }
          }
        }
      }
      this.applyAutoTiledDirt(grid, blocked, dirtMask, W, H, 2, W - 2, 16, H - 4);
      // Place Shyron's 2 signature wells in open clearings (one upper, one lower)
      const w1 = this.findClearSpot(grid, blocked, W, 2, W - 3, 20, 30, 3, 3);
      if (w1) this.stampScenic(grid, blocked, W, w1[0], w1[1], STAMP_MEADOW_WELL);
      const w2 = this.findClearSpot(grid, blocked, W, 2, W - 3, 31, 40, 3, 3);
      if (w2) this.stampScenic(grid, blocked, W, w2[0], w2[1], STAMP_MEADOW_WELL);
      this.sprinkleFlowers(grid, blocked, W, 2, W - 2, 16, H - 4, random, 0.1);
    }

    return true;
  }

  // =========================================================================
  // Shared Scenic Stamp Helpers
  // =========================================================================
  private stampGrid(
    grid: Uint8Array,
    blocked: Uint8Array,
    W: number,
    px: number,
    py: number,
    rows: readonly (readonly number[])[],
    blockAll: boolean,
  ): void {
    for (let dy = 0; dy < rows.length; dy++) {
      for (let dx = 0; dx < rows[dy].length; dx++) {
        const t = rows[dy][dx];
        if (t < 0) continue;
        const idx = (py + dy) * W + (px + dx);
        grid[idx] = t;
        if (blockAll) blocked[idx] = 1;
      }
    }
  }

  private stampScenic(
    grid: Uint8Array,
    blocked: Uint8Array,
    W: number,
    px: number,
    py: number,
    rows: readonly (readonly number[])[],
  ): void {
    const SOLID_SCENIC = new Set([0x3c, 0x3d, 0x80, 0x81, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88]);
    for (let dy = 0; dy < rows.length; dy++) {
      for (let dx = 0; dx < rows[dy].length; dx++) {
        const t = rows[dy][dx];
        if (t < 0) continue; // transparent cell in non-rectangular stamp!
        const idx = (py + dy) * W + (px + dx);
        grid[idx] = t;
        blocked[idx] = SOLID_SCENIC.has(t) ? 1 : 0;
      }
    }
  }

  private findClearSpot(
    grid: Uint8Array,
    blocked: Uint8Array,
    W: number,
    x0: number,
    x1: number,
    y0: number,
    y1: number,
    sw: number,
    sh: number,
  ): [number, number] | undefined {
    for (let y = y0; y <= y1 - sh + 1; y++) {
      for (let x = x0; x <= x1 - sw + 1; x++) {
        let ok = true;
        for (let dy = 0; dy < sh && ok; dy++) {
          for (let dx = 0; dx < sw && ok; dx++) {
            const idx = (y + dy) * W + (x + dx);
            if (blocked[idx] || grid[idx] !== 0xb2) ok = false;
          }
        }
        if (ok) return [x, y];
      }
    }
    return undefined;
  }

  private paintBorderedPatch(
    grid: Uint8Array,
    blocked: Uint8Array,
    W: number,
    px: number,
    py: number,
    pw: number,
    ph: number,
  ): void {
    for (let dy = 0; dy < ph; dy++) {
      for (let dx = 0; dx < pw; dx++) {
        const x = px + dx;
        const y = py + dy;
        if (blocked[y * W + x] || grid[y * W + x] !== 0xb2) continue;
        let t = 0xbd;
        if (dy === 0 && dx === 0) t = 0xbe;
        else if (dy === 0 && dx === pw - 1) t = 0xbf;
        else if (dy === ph - 1 && dx === 0) t = 0xc0;
        else if (dy === ph - 1 && dx === pw - 1) t = 0xc1;
        grid[y * W + x] = t;
      }
    }
  }

  private applyAutoTiledDirt(
    grid: Uint8Array,
    blocked: Uint8Array,
    dirtMask: Uint8Array,
    W: number,
    H: number,
    xMin: number,
    xMax: number,
    yMin: number,
    yMax: number,
  ): void {
    const smooth = new Uint8Array(dirtMask);
    for (let y = yMin; y < yMax; y++) {
      for (let x = xMin; x < xMax; x++) {
        const idx = y * W + x;
        if (blocked[idx]) { smooth[idx] = 0; continue; }
        const n = dirtMask[idx - W] + dirtMask[idx + W] + dirtMask[idx - 1] + dirtMask[idx + 1];
        if (dirtMask[idx] && n <= 1) smooth[idx] = 0;
        else if (!dirtMask[idx] && n >= 3) smooth[idx] = 1;
      }
    }
    for (let y = yMin; y < yMax; y++) {
      for (let x = xMin; x < xMax; x++) {
        const idx = y * W + x;
        if (!smooth[idx] || blocked[idx]) continue;
        const u = smooth[idx - W];
        const d = smooth[idx + W];
        const l = smooth[idx - 1];
        const r = smooth[idx + 1];
        if (!u && !l) grid[idx] = 0xc4;
        else if (!u && !r) grid[idx] = 0xc6;
        else if (!u) grid[idx] = 0xc5;
        else if (!d && !l) grid[idx] = 0xc7;
        else if (!d && !r) grid[idx] = 0xc9;
        else if (!d) grid[idx] = 0xc8;
        else if (!l) grid[idx] = 0xca;
        else if (!r) grid[idx] = 0xcb;
        else grid[idx] = 0xcc;
      }
    }
  }

  private sprinkleFlowers(
    grid: Uint8Array,
    blocked: Uint8Array,
    W: number,
    x0: number,
    x1: number,
    y0: number,
    y1: number,
    random: Random,
    prob: number,
  ): void {
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const idx = y * W + x;
        if (blocked[idx] || grid[idx] !== 0xb2) continue;
        if (random.next() < prob) {
          grid[idx] = random.next() < 0.6 ? 0xde : 0xc3;
        }
      }
    }
  }
}

interface BuildContext {
  rom: Location['rom'];
  W: number;
  H: number;
  w: number;
  h: number;
  grid: Uint8Array;
  blocked: Uint8Array;
  origGrid: Uint8Array;
  edgeExits: Array<{origPos: Pos; origType: ConnectionType}>;
  buildings: BuildingStamp[];
  addScreenExit: (pos: Pos, ex: Connection) => void;
  placedExits: PlacedTownExit[];
  registerDoorAt: (
    ref: {origPos: Pos; origType: ConnectionType; wideDoor: boolean},
    dgx: number,
    dgy: number,
  ) => {dPos: Pos; dTile: number};
  stampBuilding: (b: BuildingStamp, px: number, py: number, paintShadow?: boolean) => {
    dgx: number; dgy: number; dPos: Pos; dTile: number; allDoors: Array<[number, number]>;
  };
  isWalkable: (t: number) => boolean;
  random: Random;
}
