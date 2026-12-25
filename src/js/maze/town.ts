import {Random} from '../random';
import {Location} from '../rom/location';
import {Metalocation, Pos} from '../rom/metalocation';
import {ConnectionType} from '../rom/metascreendata';
import {ScreenFix} from '../rom/screenfix';
import {MazeShuffle} from './maze';
import {buildProceduralCanyon} from './town/canyon';
import {buildProceduralForest} from './town/forest';
import {buildProceduralPortoa} from './town/portoa';
import {buildProceduralStrip, StripVariant} from './town/strip';
import {
  getTownCapabilities,
  ProceduralDoorSpec,
  TOWN_CAPABILITIES,
  TownBuildResult,
  TownCapabilities,
} from './town/types';
import {buildProceduralVillage} from './town/village';

export {getTownCapabilities, TOWN_CAPABILITIES};
export type {TownCapabilities};

const SIGN_TILES = new Set([0x36, 0x37, 0x38, 0x39, 0x3b]);
const HOUSE_TYPE_SIGN: Readonly<Record<string, number>> = {
  pawn: 0x36,
  inn: 0x37,
  armor: 0x38,
  tool: 0x39,
  tavern: 0x3b,
};

/**
 * `fixTilesets` (`ScreenFix.CloseCaves`) relocates 6 tiles in the `$84` (`town`) tileset
 * so `$01..$04` can act as flaggable sealed cave tiles. Our procedural builders author in
 * canonical vanilla `$84` tile IDs and `TownShuffle` translates them here when active.
 */
const CLOSE_CAVES_REMAP: Readonly<Record<number, number>> = {
  0x1a: 0x50,
  0x1b: 0x51,
  0x01: 0x1a,
  0x02: 0x1b,
  0x03: 0x52,
  0x04: 0x57,
};

/** Allocates an unused Plane 4 screen slot (`0x400..0x4ff`) for custom town layouts. */
function allocPlane4Screen(rom: Location['rom']): number {
  for (let sid = 0x400; sid <= 0x4ff; sid++) {
    const existing = rom.screens[sid];
    if (!existing || !existing.used) return sid;
  }
  throw new Error('No free Plane 4 screen slots left for TownShuffle');
}

export interface TownShuffleOverrides {
  /** Explicit shed count requested by house shuffle (omit to preserve vanilla shed count). */
  shedCount?: number;
  /** Optional map of `${origPos}:${origType}` -> target edge ConnectionType for dynamic exit rotation. */
  exitTypeOverrides?: ReadonlyMap<string, ConnectionType>;
}

/**
 * Tile-grammar / schematic-driven procedural town shuffler for all 11 `$84`-tileset towns:
 *   - Walled Villages (2x2): Leaf, Joel, Goa (`town/village.ts`)
 *   - Forest Village (2x2): Oak (`town/forest.ts`)
 *   - Cliffside Strip Towns (3x1 / 2x1): Brynmaer, Amazones, Swan, Sahara (`town/strip.ts`)
 *   - Canal Island City (2x2): Portoa (`town/portoa.ts`)
 *   - Vertical Canyon / Temple Towns (1x3): Shyron, Zombie Town (`town/canyon.ts`)
 */
export class TownShuffle implements MazeShuffle {
  private readonly orig: Metalocation;
  meta: Metalocation | undefined;
  private placedExits: TownBuildResult['placedExits'] = [];
  private walkablePlazas: TownBuildResult['walkablePlazas'] = [];
  private lastRandom: Random = new Random(1);
  attempt = 0;
  readonly maxAttempts = 60;

  constructor(readonly loc: Location, private readonly overrides?: TownShuffleOverrides) {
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

    const L = this.loc.rom.locations;
    const isAmazones = this.loc.id === L.Amazones.id;
    const amazonesElderPe = isAmazones
      ? this.placedExits.find(e => e.origPos === 0x01 && e.origType === 'door2')
      : undefined;
    const origElderDoorTile = 0x58;
    const isGoa = this.loc.id === L.Goa.id;

    const pairTileMap = new Map<string, {pos: Pos; tile: number}>();
    for (const sp of this.loc.spawns) {
      if (!sp.used) continue;
      if (sp.isNpc()) {
        if (isAmazones && sp.id === 0x25 && amazonesElderPe?.newDoorTile != null) {
          const dx = (sp.tile & 0xf) - (origElderDoorTile & 0xf);
          const dy = (sp.tile >>> 4) - (origElderDoorTile >>> 4);
          const nx = Math.max(1, Math.min(14, (amazonesElderPe.newDoorTile & 0xf) + dx));
          const ny = Math.max(1, Math.min(13, (amazonesElderPe.newDoorTile >>> 4) + dy));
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
          const nx = Math.max(1, Math.min(14, (amazonesElderPe.newDoorTile & 0xf) + dx));
          const ny = Math.max(1, Math.min(13, (amazonesElderPe.newDoorTile >>> 4) + dy));
          sp.screen = amazonesElderPe.newPos;
          sp.tile = (ny << 4) | nx;
          continue;
        }
        if (this.loc.id === L.Portoa.id && (sp.id === 0xb7 || sp.id === 0xb8)) {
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
    const L = rom.locations;
    const ts = this.orig.tileset;
    const eff = ts.tileset.effects().effects;
    const w = this.orig.width;
    const h = this.orig.height;
    const W = w * 16;
    const H = h * 15;
    const closeCaves = rom.metascreens.isFixed(ScreenFix.CloseCaves);
    const remapTile = (t: number) => (closeCaves ? (CLOSE_CAVES_REMAP[t] ?? t) : t);
    const isWalkable = (t: number) => (eff[remapTile(t)] & 0x06) === 0;

    // 1. Read vanilla grid to preserve shop/inn signs ($36..$3b) and vanilla shed count ($b0)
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
    const origEdgeType = new Map<string, ConnectionType>();
    const doorSpecs: ProceduralDoorSpec[] = [];
    let shedDoorCount = 0;

    for (const [pos, type, dest] of this.orig.exits()) {
      if (type.startsWith('edge:')) {
        const targetType = this.overrides?.exitTypeOverrides?.get(`${pos}:${type}`) ?? type;
        if (targetType !== type) origEdgeType.set(`${pos}:${targetType}`, type);
        edgeExits.push({origPos: pos, origType: targetType});
      } else if (type.startsWith('door') || type === 'fortress' || type === 'cave') {
        const ex = this.orig.get(pos).data.exits?.find(e => e.type === type);
        const dTile = ex?.exits?.[0] ?? 0;
        const gx = (pos & 0xf) * 16 + (dTile & 0xf);
        const gy = (pos >>> 4) * 15 + (dTile >>> 4);
        const curTile = gy < H && gx < W ? origGrid[gy * W + gx] : 0;
        const destLoc = rom.locations[dest[0] >>> 8];
        const destHouseType = destLoc?.data.houseType;
        // Identify sheds from their actual destination houseType (so sheds always match shed
        // interiors both with and without House Entrance Shuffle), falling back to $b0 only
        // if the destination has no houseType metadata.
        const isShed = destHouseType != null ? destHouseType === 'shed' : curTile === 0xb0;
        if (isShed) shedDoorCount++;
        const above2 = gy >= 2 ? origGrid[(gy - 2) * W + gx] : 0;
        const signTile = destHouseType != null
          ? HOUSE_TYPE_SIGN[destHouseType]
          : (SIGN_TILES.has(above2) ? above2 : undefined);
        doorSpecs.push({origPos: pos, origType: type, signTile, isShed});
      }
    }

    const shedCount = this.overrides?.shedCount ?? shedDoorCount;
    const baseParams = {W, H, edgeExits, doorSpecs, shedCount, isWalkable, random};

    // 2. Dispatch to the matching procedural archetype builder in `src/js/maze/town/`
    let result: TownBuildResult | undefined;
    if (this.loc.id === L.Oak.id) {
      result = buildProceduralForest(baseParams);
    } else if (this.loc.id === L.Portoa.id) {
      result = buildProceduralPortoa(baseParams);
    } else if (this.loc.id === L.Shyron.id || this.loc.id === L.ZombieTown.id) {
      result = buildProceduralCanyon({
        ...baseParams,
        isZombie: this.loc.id === L.ZombieTown.id,
      });
    } else if (h === 1) {
      const variant: StripVariant =
        this.loc.id === L.Amazones.id ? 'amazones'
        : this.loc.id === L.Swan.id ? 'swan'
        : this.loc.id === L.Sahara.id ? 'sahara'
        : 'brynmaer';
      result = buildProceduralStrip({...baseParams, variant});
    } else {
      result = buildProceduralVillage({
        ...baseParams,
        isLeaf: this.loc.id === L.Leaf.id,
        isGoa: this.loc.id === L.Goa.id,
      });
    }
    if (!result) return undefined;
    for (const pe of result.placedExits) {
      pe.origType = origEdgeType.get(`${pe.origPos}:${pe.origType}`) ?? pe.origType;
    }

    // 3. Slice into fresh Plane 4 Screens and register Metascreens
    const {grid, screenExits, placedExits} = result;

    // Centralize NPC spawn safety across all 5 town archetypes:
    // keep random/statue NPCs away from doors, exits, and narrow 1-2 tile bottlenecks
    // (only intentional door guards like Goa $80/$81 or Amazones $25 are placed at doors in finish()).
    const exitPoints: Array<{x: number; y: number; isDoor: boolean}> = [];
    for (const pe of placedExits) {
      const ex = screenExits.get(pe.newPos)?.find(e => e.type === pe.newType);
      if (!ex) continue;
      const isDoor = !pe.newType.startsWith('edge:');
      for (const et of ex.exits) {
        const gx = (pe.newPos & 0xf) * 16 + (et & 0xf);
        const gy = (pe.newPos >>> 4) * 15 + (et >>> 4);
        exitPoints.push({x: gx, y: gy, isDoor});
      }
    }
    const filterSafePlazas = (require3x3: boolean, margin: number) =>
      result.walkablePlazas.filter(({pos, tile}) => {
        const gx = (pos & 0xf) * 16 + (tile & 0xf);
        const gy = (pos >>> 4) * 15 + (tile >>> 4);
        if (gx < 1 || gx >= W - 1 || gy < 1 || gy >= H - 1) return false;
        if (!isWalkable(grid[gy * W + gx])) return false;
        for (const ep of exitPoints) {
          if (Math.abs(gx - ep.x) <= margin && Math.abs(gy - ep.y) <= margin) return false;
        }
        if (require3x3) {
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              if (!isWalkable(grid[(gy + dy) * W + (gx + dx)])) return false;
            }
          }
        } else {
          if (!isWalkable(grid[gy * W + gx - 1]) || !isWalkable(grid[gy * W + gx + 1]) ||
              !isWalkable(grid[(gy - 1) * W + gx]) || !isWalkable(grid[(gy + 1) * W + gx])) {
            return false;
          }
        }
        return true;
      });
    let walkablePlazas = filterSafePlazas(true, 2);
    if (walkablePlazas.length < 4) walkablePlazas = filterSafePlazas(false, 2);
    if (walkablePlazas.length < 4) return undefined;

    const meta = new Metalocation(this.loc.id, ts, h, w);
    for (let sy = 0; sy < h; sy++) {
      for (let sx = 0; sx < w; sx++) {
        const pos = (sy << 4) | sx;
        const sid = allocPlane4Screen(rom);
        const screen = rom.screens.getScreen(sid);
        screen.used = true;
        for (let ty = 0; ty < 15; ty++) {
          for (let tx = 0; tx < 16; tx++) {
            screen.tiles[(ty << 4) | tx] = remapTile(grid[(sy * 15 + ty) * W + (sx * 16 + tx)]);
          }
        }
        const ms = rom.metascreens.registerCustom({
          id: sid,
          tilesets: {town: {}},
          exits: screenExits.get(pos),
        });
        // Preserve closeable cave tiles ($01/$02) + custom flag on Zombie Town's cave screen
        if (closeCaves) {
          const cavePe = placedExits.find(e => e.newPos === pos && e.newType === 'cave' && e.newDoorTile != null);
          if (cavePe && cavePe.newDoorTile != null) {
            screen.set2d(cavePe.newDoorTile - 0x10, [[0x01, 0x01], [0x02, 0x02]]);
            ms.addCustomFlag(true);
            const origFlag = this.orig.customFlags.get(cavePe.origPos);
            if (origFlag != null) meta.customFlags.set(pos, origFlag);
          }
        }
        meta.set(pos, ms);
      }
    }

    this.placedExits = placedExits;
    this.walkablePlazas = walkablePlazas;
    return meta;
  }
}
