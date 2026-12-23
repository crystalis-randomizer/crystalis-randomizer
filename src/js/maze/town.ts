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

interface BuildingStamp {
  origPos: Pos;
  origType: ConnectionType;
  origDoorTile: number;
  wideDoor: boolean; // true for 2-tile-wide 'fortress' and 'cave' entrances
  w: number;
  h: number;
  doorX: number;
  doorY: number;
  tiles: Uint8Array;
}

interface PlacedTownExit {
  origPos: Pos;
  origType: ConnectionType;
  newPos: Pos;
  newType: ConnectionType;
  newDoorTile?: number;
}

type TownArchetype = 'village' | 'forest' | 'strip' | 'canal' | 'canyon';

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
  0x35, 0x40, 0x41, 0x42, 0x44, 0x45, 0x46, 0x47, 0x58, 0x5a,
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
 *
 * Preserves each town's authentic vanilla architecture, perimeter walls/cliffs/forest/canals,
 * wide paved avenues or bordered dirt paths, building drop shadows, fenced courtyards,
 * ponds/plazas/groves, post-`shuffleHouses` signs, and special NPC/trigger geometry while
 * genuinely randomizing building placements, street layout, exits, and scenic landmarks.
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

    const stampBuilding = (
      b: BuildingStamp,
      px: number,
      py: number,
      paintShadow = true,
    ): {dgx: number; dgy: number; dPos: Pos; dTile: number} => {
      for (let ry = 0; ry < b.h; ry++) {
        for (let rx = 0; rx < b.w; rx++) {
          const x = px + rx;
          const y = py + ry;
          if (x < 0 || x >= W || y < 0 || y >= H) continue;
          const t = b.tiles[ry * b.w + rx];
          grid[y * W + x] = t;
          blocked[y * W + x] = 1;
        }
      }
      // Paint authentic $b3 drop shadow along the right edge of the building on grass.
      if (paintShadow && px + b.w < W - 2) {
        for (let ry = 1; ry < b.h; ry++) {
          const sx = px + b.w;
          const sy = py + ry;
          if (sy >= 0 && sy < H && !blocked[sy * W + sx] && grid[sy * W + sx] === 0xb2) {
            grid[sy * W + sx] = 0xb3;
          }
        }
      }
      const dgx = px + b.doorX;
      const dgy = py + b.doorY;
      blocked[dgy * W + dgx] = 0;
      if (b.wideDoor) blocked[dgy * W + dgx + 1] = 0;
      const dPos = (Math.floor(dgy / 15) << 4) | Math.floor(dgx / 16);
      const dTile = ((dgy % 15) << 4) | (dgx % 16);
      let newType: ConnectionType;
      if (b.wideDoor) {
        newType = b.origType;
        addScreenExit(dPos, cave(dTile, newType));
      } else {
        const dCount = doorCountByScreen.get(dPos) ?? 0;
        doorCountByScreen.set(dPos, dCount + 1);
        newType = dCount === 0 ? 'door' : dCount === 1 ? 'door2' : 'door3';
        addScreenExit(dPos, door(dTile, newType));
      }
      placedExits.push({
        origPos: b.origPos,
        origType: b.origType,
        newPos: dPos,
        newType,
        newDoorTile: dTile,
      });
      return {dgx, dgy, dPos, dTile};
    };

    const ctx: BuildContext = {
      rom, W, H, w, h, grid, blocked, origGrid,
      edgeExits, buildings, addScreenExit, placedExits, stampBuilding, isWalkable, random,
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
      // For doors/caves, check reachability of the tile right in front (south) of the door.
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
    const buildings: BuildingStamp[] = [];
    for (const d of rawDoors) {
      // Special case: Zombie Town's cave exit (20:cave) is a recessed cliff doorway, not a house.
      if (d.origType === 'cave') {
        const bw = 4;
        const bh = 3;
        const tiles = new Uint8Array([
          0x67, 0x67, 0x66, 0x66,
          0x67, 0x00, 0x00, 0x66,
          0x67, 0xd2, 0xd2, 0x66,
        ]);
        buildings.push({
          origPos: d.origPos, origType: d.origType, origDoorTile: d.origDoorTile,
          wideDoor: true, w: bw, h: bh, doorX: 1, doorY: 2, tiles,
        });
        continue;
      }

      let minX = Math.max(0, d.gx - 6);
      let maxX = Math.min(W - 1, d.gx + 6);
      for (const other of rawDoors) {
        if (other === d || Math.abs(other.gy - d.gy) > 2) continue;
        if (other.gx < d.gx) minX = Math.max(minX, Math.ceil((other.gx + d.gx) / 2));
        if (other.gx > d.gx) maxX = Math.min(maxX, Math.floor((other.gx + d.gx) / 2));
      }
      let x0 = d.gx;
      while (x0 > minX) {
        const t = origGrid[d.gy * W + (x0 - 1)];
        if (!isSolid(t) || NON_BUILDING_SOLID.has(t)) break;
        x0--;
        if (LEFT_CORNER_TILES.has(t)) break;
      }
      let x1 = d.wideDoor ? Math.min(maxX, d.gx + 1) : d.gx;
      while (x1 < maxX) {
        const t = origGrid[d.gy * W + (x1 + 1)];
        if (!isSolid(t) || NON_BUILDING_SOLID.has(t)) break;
        x1++;
        if (RIGHT_CORNER_TILES.has(t)) break;
      }
      if (x1 - x0 < 2) {
        x0 = Math.max(0, d.gx - 1);
        x1 = Math.min(W - 1, d.gx + 1);
      }
      // Scan upward up to 7 rows through facade + roof + roof crest/chimney.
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
      const tiles = new Uint8Array(bw * bh);
      for (let ry = 0; ry < bh; ry++) {
        for (let rx = 0; rx < bw; rx++) {
          tiles[ry * bw + rx] = origGrid[(y0 + ry) * W + (x0 + rx)];
        }
      }
      buildings.push({
        origPos: d.origPos,
        origType: d.origType,
        origDoorTile: d.origDoorTile,
        wideDoor: d.wideDoor,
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
      if (isLeaf) {
        set(x, H - 1, 0xfb, true);
      } else {
        set(x, H - 1, 0x71, true);
      }
    }
    for (let y = 0; y < H; y++) {
      set(0, y, 0x67, true);
      set(1, y, 0x70, true);
      set(2, y, 0xb3, false); // west wall drop shadow on grass
      set(W - 2, y, 0x70, true);
      set(W - 1, y, 0x66, true);
    }
    // Wall corners
    set(1, 0, 0xa0, true); set(2, 0, 0x9f, true); set(2, 1, 0x73, true); set(2, 2, 0x74, true);
    set(W - 2, 0, 0xa0, true); set(W - 3, 2, 0x76, true);
    set(1, H - 1, 0x77, true); set(W - 2, H - 1, 0x77, true);

    // 2. Crisp 2-tile-wide main crossroad dividing the village into 4 cozy courtyard quadrants.
    const vx = 14 + random.nextInt(4); // 14..17 (vertical avenue x, x+1)
    const hy = 12 + random.nextInt(3); // 12..14 (horizontal avenue y, y+1)
    const roadTop = 3;
    const roadBot = H - (isLeaf ? 3 : 4);
    for (let y = roadTop; y <= roadBot; y++) {
      set(vx, y, 0xb4, false);
      set(vx + 1, y, 0xb4, false);
    }
    for (let x = 2; x <= W - 3; x++) {
      set(x, hy, x === 2 ? 0xb5 : 0xb4, false);
      set(x, hy + 1, x === 2 ? 0xb5 : 0xb4, false);
    }

    // 3. Punch edge exits aligned with the crossroad avenues.
    for (const ex of edgeExits) {
      if (ex.origType === 'edge:top') {
        const sx = vx >= 16 ? 1 : 0;
        const gx = vx === 15 ? 16 : vx; // never straddle screen boundary 15/16
        const tx = gx % 16;
        for (let y = 0; y <= 3; y++) {
          set(gx, y, 0xb3, false);
          set(gx + 1, y, 0xb2, false);
        }
        // Connect gate cleanly to vertical avenue if offset by 1
        for (let x = Math.min(gx, vx); x <= Math.max(gx + 1, vx + 1); x++) {
          set(x, 3, 0xb4, false);
          set(x, 4, 0xb4, false);
        }
        set(gx - 1, 0, 0x77, true); set(gx - 1, 1, 0x70, true); set(gx - 1, 2, 0x75, true);
        set(gx + 2, 0, 0x77, true);
        addScreenExit(sx, topEdge({left: tx, width: 2}));
        placedExits.push({origPos: ex.origPos, origType: ex.origType, newPos: sx, newType: 'edge:top'});
      } else if (ex.origType === 'edge:bottom') {
        const gx = vx === 15 ? 14 : vx;
        const sx = gx >= 16 ? 1 : 0;
        const tx = gx % 16;
        for (let y = roadBot; y < H; y++) {
          set(gx, y, 0xb3, false);
          set(gx + 1, y, 0xb2, false);
        }
        addScreenExit((1 << 4) | sx, bottomEdge({left: tx, width: 2}));
        placedExits.push({origPos: ex.origPos, origType: ex.origType, newPos: (1 << 4) | sx, newType: 'edge:bottom'});
      } else if (ex.origType === 'edge:right') {
        const gy = Math.max(17, Math.min(25, hy + 5));
        const sy = Math.floor(gy / 15);
        const ty = gy % 15;
        for (let x = W - 4; x < W; x++) {
          set(x, gy, 0xb4, false);
          set(x, gy + 1, 0xb4, false);
        }
        // Connect right exit cleanly to horizontal avenue along east side
        for (let y = Math.min(hy, gy); y <= Math.max(hy + 1, gy + 1); y++) {
          set(W - 4, y, 0xb4, false);
          set(W - 3, y, 0xb4, false);
        }
        set(W - 2, gy - 1, 0x72, true); set(W - 1, gy - 1, 0x72, true);
        set(W - 2, gy + 2, 0x70, true); set(W - 1, gy + 2, 0x73, true);
        addScreenExit((sy << 4) | 1, rightEdge({top: ty, height: 2}));
        placedExits.push({origPos: ex.origPos, origType: ex.origType, newPos: (sy << 4) | 1, newType: 'edge:right'});
      } else if (ex.origType === 'edge:left') {
        const gy = hy;
        const sy = Math.floor(gy / 15);
        const ty = gy % 15;
        for (let x = 0; x <= 3; x++) {
          set(x, gy, 0xb4, false);
          set(x, gy + 1, 0xb4, false);
        }
        addScreenExit(sy << 4, leftEdge({top: ty, height: 2}));
        placedExits.push({origPos: ex.origPos, origType: ex.origType, newPos: sy << 4, newType: 'edge:left'});
      }
    }

    // 4. Define the 4 courtyard quadrants [x0, x1, y0, y1] (inclusive interior bounds).
    const quads: Array<{x0: number; x1: number; y0: number; y1: number; bldgs: BuildingStamp[]}> = [
      {x0: 3, x1: vx - 1, y0: 3, y1: hy - 1, bldgs: []},
      {x0: vx + 2, x1: W - 3, y0: 3, y1: hy - 1, bldgs: []},
      {x0: 3, x1: vx - 1, y0: hy + 2, y1: roadBot, bldgs: []},
      {x0: vx + 2, x1: W - 3, y0: hy + 2, y1: roadBot, bldgs: []},
    ];

    // Assign shuffled buildings round-robin across quadrants so every quadrant feels balanced!
    const shuffled = random.shuffle([...buildings]).sort((a, b) => b.w - a.w);
    const quadOrder = random.shuffle([0, 1, 2, 3]);
    let qi = 0;
    for (const b of shuffled) {
      // Pick first quadrant in order that can fit this building alongside any existing ones.
      let placed = false;
      for (let tries = 0; tries < 4; tries++) {
        const q = quads[quadOrder[(qi + tries) % 4]];
        const usedW = q.bldgs.reduce((s, x) => s + x.w + 1, 0);
        const availW = q.x1 - q.x0 + 1;
        const availH = q.y1 - q.y0 + 1;
        if (usedW + b.w <= availW && b.h + 2 <= availH) {
          q.bldgs.push(b);
          qi = (qi + tries + 1) % 4;
          placed = true;
          break;
        }
      }
      if (!placed) return false;
    }

    // 5. Place buildings cleanly inside each quadrant with front-yard fences, paved paths, and hedges.
    for (const q of quads) {
      if (q.bldgs.length === 0) {
        // Empty quadrant -> place a cozy fenced pond or plaza fountain!
        this.decorateScenicYard(grid, blocked, W, q.x0, q.x1, q.y0, q.y1, random);
        continue;
      }
      const totalW = q.bldgs.reduce((s, b) => s + b.w, 0) + (q.bldgs.length - 1);
      const slackX = Math.max(0, (q.x1 - q.x0 + 1) - totalW);
      let curX = q.x0 + Math.floor(slackX / 2);
      const maxH = Math.max(...q.bldgs.map(b => b.h));
      const slackY = Math.max(0, (q.y1 - q.y0 + 1) - maxH - 2);
      const baseY = q.y0 + Math.min(1, slackY);

      for (const b of q.bldgs) {
        const py = baseY + (maxH - b.h);
        const {dgx, dgy} = stampBuilding(b, curX, py, true);

        // Front-yard wooden fence ($5b) along dgy+1 with an open paved walk at dgx!
        if (dgy + 2 <= q.y1) {
          for (let fx = curX; fx < curX + b.w; fx++) {
            if (fx === dgx || (b.wideDoor && fx === dgx + 1)) continue;
            if (grid[(dgy + 1) * W + fx] === 0xb2) {
              set(fx, dgy + 1, 0x5b, true);
            }
          }
        }
        // Connect door straight down to the horizontal avenue (or up if south quadrant).
        if (q.y0 < hy) {
          for (let y = dgy + 1; y <= hy; y++) set(dgx, y, 0xb4, false);
        } else {
          // Walk south 1-2 tiles then sideways to the vertical avenue!
          const walkY = Math.min(q.y1, dgy + 2);
          for (let y = dgy + 1; y <= walkY; y++) set(dgx, y, 0xb4, false);
          const xStart = Math.min(dgx, vx);
          const xEnd = Math.max(dgx, vx + 1);
          for (let x = xStart; x <= xEnd; x++) {
            if (!blocked[walkY * W + x]) set(x, walkY, 0xb4, false);
          }
        }
        curX += b.w + 1;
      }

      // Line empty yard borders with cozy $3d bushes/hedges and sprinkle $de/$c3 flowers!
      this.fillYardGreenery(grid, blocked, W, q.x0, q.x1, q.y0, q.y1, random);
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

    // 1. Authentic double-thick Oak forest canopy border + inner $3d hedge ring.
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
    // Inner $3d tree-hedge ring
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

    // 3. Place the 4 cozy forest huts into the 4 quadrants (shuffled!).
    const slots = random.shuffle([
      {x0: 5, x1: 14, y0: 4, y1: 12},
      {x0: 17, x1: 27, y0: 4, y1: 12},
      {x0: 5, x1: 14, y0: 15, y1: 24},
      {x0: 17, x1: 27, y0: 15, y1: 24},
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

    // 4. Stamp Oak's signature 3x4 blue pond in a free central/side clearing!
    const pondCands: Array<[number, number]> = [[14, 17], [14, 6], [6, 13], [22, 13]];
    for (const [px, py] of random.shuffle(pondCands)) {
      let free = true;
      for (let dy = -1; dy <= 4 && free; dy++) {
        for (let dx = -1; dx <= 3 && free; dx++) {
          if (blocked[(py + dy) * W + (px + dx)]) free = false;
        }
      }
      if (free) {
        this.stampPond(grid, blocked, W, px, py);
        break;
      }
    }

    // 5. Paint organic 2-tile-wide auto-tiled dirt paths ($c4..$cc) connecting all huts & exit!
    const dirtMask = new Uint8Array(W * H);
    const [rx, ry] = pathNodes[0] ?? [16, 14];
    const hubX = 14 + random.nextInt(4);
    const hubY = 13 + random.nextInt(3);
    const paintDirtLine = (x0: number, y0: number, x1: number, y1: number) => {
      let cx = x0;
      let cy = y0;
      while (cx !== x1 || cy !== y1) {
        for (let dy = 0; dy <= 1; dy++) {
          for (let dx = 0; dx <= 1; dx++) {
            const x = cx + dx;
            const y = cy + dy;
            if (x > 3 && x < W - 3 && y > 2 && y < H - 4 && !blocked[y * W + x]) {
              dirtMask[y * W + x] = 1;
            }
          }
        }
        if (cx !== x1 && (cy === y1 || random.next() < 0.5)) cx += cx < x1 ? 1 : -1;
        else if (cy !== y1) cy += cy < y1 ? 1 : -1;
      }
    };
    for (const [nx, ny] of pathNodes) {
      paintDirtLine(nx, ny, hubX, hubY);
    }
    paintDirtLine(rx, ry, hubX, hubY);

    // Apply Oak dirt auto-tiling ($cc center, $c4/$c5/$c6 top, $c7/$c8/$c9 bottom, $ca/$cb sides)
    for (let y = 3; y < H - 4; y++) {
      for (let x = 4; x < W - 3; x++) {
        const idx = y * W + x;
        if (!dirtMask[idx] || blocked[idx]) continue;
        const u = dirtMask[idx - W];
        const d = dirtMask[idx + W];
        const l = dirtMask[idx - 1];
        const r = dirtMask[idx + 1];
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

    // 6. Add lush forest tree clusters ($3d), tall grass ($fe), and flowers ($de/$c3).
    for (let y = 3; y < H - 4; y++) {
      for (let x = 4; x < W - 3; x++) {
        const idx = y * W + x;
        if (blocked[idx] || dirtMask[idx] || grid[idx] !== 0xb2) continue;
        const nearEdge = x <= 5 || x >= W - 5 || y <= 4 || y >= H - 6;
        if (nearEdge && random.next() < 0.25 && !blocked[idx - 1] && !blocked[idx + 1]) {
          // Only place decorative tree if it doesn't touch a door
          let adjDirt = dirtMask[idx - W] || dirtMask[idx + W] || dirtMask[idx - 1] || dirtMask[idx + 1];
          if (!adjDirt) {
            set(x, y, 0x3d, true);
            continue;
          }
        }
        if (random.next() < 0.08) grid[idx] = 0xfe;
        else if (random.next() < 0.12) grid[idx] = random.next() < 0.6 ? 0xde : 0xc3;
      }
    }

    return true;
  }

  // =========================================================================
  // Archetype 3: Cliffside Strip Towns (3x1: Brynmaer, Swan; 2x1: Amazones, Sahara)
  // =========================================================================
  private buildStripTown(ctx: BuildContext): boolean {
    const {W, H, w, grid, blocked, edgeExits, buildings, addScreenExit, placedExits, stampBuilding, random} = ctx;
    const isAmazones = this.loc.id === ctx.rom.locations.Amazones.id;
    const isCobble = this.loc.id === ctx.rom.locations.Brynmaer.id || this.loc.id === ctx.rom.locations.Swan.id;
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

    // 2. Pack shuffled row-houses tightly along the north side (rows 0..5),
    //    inserting a 2-tile north alley if this town has an edge:top exit (Amazones, Sahara).
    const hasTopExit = edgeExits.some(e => e.origType === 'edge:top');
    const ordered = random.shuffle([...buildings]);
    // For Amazones, ensure Elder building (01:door2) sits on screen 1 or 0 with room for guard/triggers.
    const totalBldgW = ordered.reduce((s, b) => s + b.w, 0) + (hasTopExit ? 2 : 0);
    const usableW = W - 4;
    if (totalBldgW > usableW) {
      // Trim 1-tile outer margins if needed so all buildings fit snugly side-by-side.
    }
    const extraSpace = Math.max(0, usableW - totalBldgW);
    const topAlleySlot = hasTopExit ? (1 + random.nextInt(Math.max(1, ordered.length - 1))) : -1;

    let curX = 2 + Math.min(1, Math.floor(extraSpace / 4));
    let remainingSlack = Math.max(0, extraSpace - (curX - 2));
    const doorCountOnScreen = new Map<number, number>();

    for (let i = 0; i < ordered.length; i++) {
      if (i === topAlleySlot) {
        // Punch 2-tile-wide north alley (never straddling a screen boundary x=15/16)
        if (curX % 16 === 15) curX++;
        const topEx = edgeExits.find(e => e.origType === 'edge:top')!;
        const sx = Math.floor(curX / 16);
        const tx = curX % 16;
        for (let y = 0; y <= 6; y++) {
          set(curX, y, 0xb3, false);
          set(curX + 1, y, 0xb2, false);
        }
        addScreenExit(sx, topEdge({left: tx, width: 2}));
        placedExits.push({origPos: topEx.origPos, origType: topEx.origType, newPos: sx, newType: 'edge:top'});
        curX += 2;
      }

      const b = ordered[i];
      const isElder = isAmazones && b.origPos === 0x01 && b.origType === 'door2';
      // Keep Amazones Elder door at dtx in [2..13] so guard & triggers stay on the same screen.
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

      // Slight authentic vertical alignment: doors sit on row 4 or 5!
      const doorRow = isElder ? 5 : Math.min(6, Math.max(4, b.h - 1));
      const py = Math.max(0, doorRow - b.doorY);
      // Fill cliff roof above shorter buildings so there's never empty grass behind row-houses
      for (let ry = 0; ry < py; ry++) {
        for (let rx = 0; rx < b.w; rx++) {
          set(curX + rx, ry, 0x35, true);
        }
      }
      const {dgx, dgy} = stampBuilding(b, curX, py, false);
      // Ensure clean street right in front of the door
      set(dgx, dgy + 1, streetTile, false);
      curX += b.w;

      // Occasional 1-tile fence/alley gap between row-house clusters if slack remains
      if (remainingSlack > 0 && i < ordered.length - 1 && random.next() < 0.45) {
        const gap = Math.min(remainingSlack, 1);
        for (let gy = 0; gy <= dgy; gy++) {
          set(curX, gy, gy < 2 ? 0x35 : (gy === dgy ? 0x5b : 0xb3), gy < 2 || gy === dgy);
        }
        curX += gap;
        remainingSlack -= gap;
      }
    }
    // Fill any remaining north-east cliff space up to W-2
    for (let x = curX; x < W - 2; x++) {
      for (let y = 0; y <= 4; y++) set(x, y, y < 3 ? 0x35 : 0x68, true);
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
        for (let y = 10; y < H; y++) {
          set(gx, y, streetTile, false);
          set(gx + 1, y, streetTile, false);
        }
        addScreenExit(sx, bottomEdge({left: tx, width: 2}));
        placedExits.push({origPos: ex.origPos, origType: ex.origType, newPos: sx, newType: 'edge:bottom'});
      }
    }

    // 4. Add authentic street plaza accents (bordered sand/dirt patches + well/flowers) on rows 7..10.
    if (!isCobble) {
      // Amazones / Sahara: add 2-3 bordered sandy courtyard patches ($be/$bd/$bf/$c0/$c1)
      for (let p = 0; p < 2; p++) {
        const px = 4 + p * 12 + random.nextInt(4);
        const py = 7 + random.nextInt(2);
        const pw = 5;
        const ph = 3;
        if (px + pw < W - 3 && py + ph <= 10) {
          for (let dy = 0; dy < ph; dy++) {
            for (let dx = 0; dx < pw; dx++) {
              const x = px + dx;
              const y = py + dy;
              if (blocked[y * W + x]) continue;
              let t = 0xbd;
              if (dy === 0 && dx === 0) t = 0xbe;
              else if (dy === 0 && dx === pw - 1) t = 0xbf;
              else if (dy === ph - 1 && dx === 0) t = 0xc0;
              else if (dy === ph - 1 && dx === pw - 1) t = 0xc1;
              grid[y * W + x] = t;
            }
          }
        }
      }
    } else {
      // Brynmaer / Swan: grass strip with flowers along row 10 next to the south cliff rim
      for (let x = 3; x < W - 3; x++) {
        if (!blocked[10 * W + x] && grid[11 * W + x] !== streetTile) {
          grid[10 * W + x] = random.next() < 0.15 ? 0xde : 0xb2;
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

    // 1. Fill entire canvas with sparkling blue water ($88).
    grid.fill(0x88);
    blocked.fill(1);

    const palace = buildings.find(b => b.origType === 'fortress');
    const houses = random.shuffle(buildings.filter(b => b.origType !== 'fortress'));
    if (!palace) return false;

    // Decide whether the Palace island is on NW (0) or NE (1)!
    const palaceOnEast = random.next() < 0.5;

    // 4 seawall-bordered island rectangles [x0, x1, y0, y1] (walkable interior + seawall frame)
    const islands = [
      {x0: 1, x1: 14, y0: 3, y1: 10},   // NW
      {x0: 17, x1: 30, y0: 3, y1: 10},  // NE
      {x0: 2, x1: 14, y0: 16, y1: 27},  // SW
      {x0: 17, x1: 29, y0: 16, y1: 27}, // SE
    ];

    const drawIslandBase = (isl: {x0: number; x1: number; y0: number; y1: number}) => {
      for (let y = isl.y0; y <= isl.y1; y++) {
        for (let x = isl.x0; x <= isl.x1; x++) {
          set(x, y, 0xb2, false);
        }
      }
      // Stone seawall perimeter ($d5 top, $d9 left, $d7 right, $7a south quay + $81 water reflection)
      for (let x = isl.x0; x <= isl.x1; x++) {
        set(x, isl.y0, 0xd5, true);
        set(x, isl.y1, 0x7a, true);
        set(x, isl.y1 + 1, 0x81, true);
      }
      for (let y = isl.y0; y <= isl.y1; y++) {
        set(isl.x0, y, 0xd9, true);
        set(isl.x1, y, 0xd7, true);
        set(isl.x1 + 1, y, 0x89, true); // water shimmer
      }
      set(isl.x0, isl.y0, 0xd8, true);
      set(isl.x1, isl.y0, 0xda, true);
    };

    // 2. Build the Palace Island (NW or NE) with grand stone palace facade + causeway bridge south.
    const palIdx = palaceOnEast ? 1 : 0;
    const otherNorthIdx = palaceOnEast ? 0 : 1;
    const palIsl = islands[palIdx];
    const palX0 = palIdx === 0 ? 1 : 17;
    // Stamp grand 14-wide stone palace facade at rows 0..4
    for (let y = 0; y <= 4; y++) {
      for (let x = palX0; x < palX0 + 14; x++) {
        set(x, y, 0x40, true);
      }
      set(palX0 + 1, y, 0x42, true); set(palX0 + 2, y, 0x41, true);
      set(palX0 + 12, y, 0x42, true); set(palX0 + 13, y, 0x41, true);
      set(palX0 + 14, y, 0x89, true);
    }
    // Courtyard & balusters in front of the palace door
    const palDoorX = palX0 + 6;
    stampBuilding(palace, palDoorX - palace.doorX, 4 - palace.doorY, false);
    for (let y = 5; y <= 9; y++) {
      set(palX0 + 3, y, 0x21, true);
      set(palX0 + 10, y, 0x21, true);
      for (let x = palX0 + 4; x <= palX0 + 9; x++) {
        set(x, y, x === palX0 + 4 ? 0xb3 : 0xb2, false);
      }
    }
    // Stone causeway bridge connecting Palace Island south to SW/SE island (rows 10..16)
    for (let y = 10; y <= 16; y++) {
      set(palDoorX - 1, y, y === 14 ? 0x53 : (y === 15 ? 0x54 : 0x21), true);
      set(palDoorX, y, y === 10 ? 0xb6 : 0xb5, false);
      set(palDoorX + 1, y, y === 10 ? 0xb2 : 0xb4, false);
      set(palDoorX + 2, y, y === 14 ? 0x53 : (y === 15 ? 0x54 : 0x21), true);
    }

    // 3. Draw the other 3 residential islands and distribute the 5 houses across them!
    const resIslands = [islands[otherNorthIdx], islands[2], islands[3]];
    for (const isl of resIslands) drawIslandBase(isl);

    // Pack houses onto the 3 residential islands (allowing flush side-by-side houses like vanilla Portoa)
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
      for (const b of bldgs) {
        // Place doors 2-3 rows above the south quay; leave y=isl.y0+1 clear on SW/SE for bridge landings
        const targetDoorY = idx === 0 ? (isl.y1 - 2) : (isl.y1 - 4);
        const py = Math.max(idx === 0 ? 1 : isl.y0 + 1, targetDoorY - b.doorY);
        stampBuilding(b, cx, py, gap > 0);
        cx += b.w + gap;
      }
      // Ensure a clean horizontal walkway along the front of the island & south quay!
      const walkY = idx === 0 ? (isl.y1 - 1) : (isl.y1 - 3);
      for (let x = isl.x0 + 1; x < isl.x1; x++) {
        if (!blocked[walkY * W + x]) set(x, walkY, 0xb2, false);
      }
      if (idx > 0) {
        // Connect north landing (y=17) down to the south walkway (y=24) along both sides of the island
        for (let y = isl.y0 + 1; y <= isl.y1 - 2; y++) {
          if (!blocked[y * W + (isl.x0 + 1)]) set(isl.x0 + 1, y, 0xb2, false);
          if (!blocked[y * W + (isl.x1 - 1)]) set(isl.x1 - 1, y, 0xb2, false);
        }
        for (let x = isl.x0 + 1; x < isl.x1; x++) {
          if (!blocked[(isl.y0 + 1) * W + x]) set(x, isl.y0 + 1, 0xb2, false);
        }
      }
      // Subtle courtyard flowers (never blocking walkways/bridges!)
      for (let y = isl.y0 + 1; y <= isl.y1 - 1; y++) {
        for (let x = isl.x0 + 1; x < isl.x1; x++) {
          const ii = y * W + x;
          if (!blocked[ii] && grid[ii] === 0xb2 && random.next() < 0.1) {
            grid[ii] = random.next() < 0.6 ? 0xde : 0xc3;
          }
        }
      }
    }

    // 4. Connect islands with authentic Portoa wooden bridges!
    // Vertical timber bridge between the non-palace north island and its south island
    for (let y = 10; y <= 16; y++) {
      set(vBridgeX - 1, y, y === 10 ? 0x91 : (y === 14 ? 0x78 : 0x90), true);
      set(vBridgeX, y, y === 10 ? 0xb6 : (y >= 15 ? 0xb2 : 0xdb), false);
      set(vBridgeX + 1, y, y === 10 ? 0xb2 : (y >= 15 ? 0xb2 : 0xd4), false);
      set(vBridgeX + 2, y, y === 10 ? 0xb2 : (y >= 15 ? 0xb2 : 0xd4), false);
      set(vBridgeX + 3, y, y === 10 ? 0x91 : (y === 14 ? 0x78 : 0x90), true);
    }
    // Horizontal timber bridge between SW and SE islands (rows 23..26)
    for (let x = 14; x <= 17; x++) {
      set(x, hBridgeY, 0x92, true);
      set(x, hBridgeY + 1, 0xd3, false);
      set(x, hBridgeY + 2, 0xd3, false);
      set(x, hBridgeY + 3, 0x92, true);
    }
    // Open landing strips on SW/SE islands right at the causeway & vertical bridge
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

    // 5. Connect West and East exits via wooden dock bridges!
    for (const ex of edgeExits) {
      if (ex.origType === 'edge:left') {
        const ty = 9; // screen 10, row 9..10 => global y = 24..25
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

    // Silence unused palIsl lint
    void palIsl;
    return true;
  }

  // =========================================================================
  // Archetype 5: Vertical Canyon / Temple Towns (1x3: Shyron, Zombie Town)
  // =========================================================================
  private buildCanyonTown(ctx: BuildContext): boolean {
    const {W, H, grid, blocked, edgeExits, buildings, addScreenExit, placedExits, stampBuilding, random} = ctx;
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

    // 2. Top Temple / Sabera Palace terrace (rows 0..15) with grand staircase.
    for (let y = 0; y <= 4; y++) {
      for (let x = 2; x <= 13; x++) set(x, y, 0x40, true);
      set(2, y, 0x42, true); set(3, y, 0x41, true);
      set(12, y, 0x42, true); set(13, y, 0x41, true);
    }
    stampBuilding(fortress, 7 - fortress.doorX, 4 - fortress.doorY, false);

    // Terrace cliff rim + grand staircase (randomized x in 5..8)
    const stairX = 5 + random.nextInt(4);
    for (let x = 2; x <= 13; x++) {
      set(x, 8, x < stairX ? 0x61 : 0x60, true);
      for (let y = 9; y <= 14; y++) {
        set(x, y, x < stairX ? 0x63 : 0x62, true);
      }
      set(x, 15, x < stairX ? 0xa5 : 0xa6, true);
    }
    for (let y = 8; y <= 15; y++) {
      set(stairX - 1, y, y === 8 ? 0x91 : (y === 15 ? 0x78 : 0x90), true);
      set(stairX, y, y === 8 ? 0xb2 : 0xb8, false);
      set(stairX + 1, y, y === 8 ? 0xb2 : 0xb7, false);
      set(stairX + 2, y, y === 8 ? 0x91 : (y === 15 ? 0x78 : 0x90), true);
    }

    // 3. Place houses snugly against west & east canyon walls (pairing side-by-side when narrow
    //    like vanilla Shyron, so all 5 houses fit comfortably in rows 17..38 with a central walkway!).
    let curY = 17;
    let side = random.next() < 0.5 ? 0 : 1;
    const screenDoorCount = new Map<number, number>();
    for (let i = 0; i < houses.length; i++) {
      const b1 = houses[i];
      const b2 = houses[i + 1];
      // Pair two houses on opposite canyon walls if they leave at least a 2-tile central avenue!
      if (b2 && b1.w + b2.w <= W - 6) {
        const rowH = Math.max(b1.h, b2.h);
        if (curY + rowH > H - 6) return false;
        const leftB = side === 0 ? b1 : b2;
        const rightB = side === 0 ? b2 : b1;
        const dPos = Math.floor((curY + rowH - 1) / 15) << 4;
        if ((screenDoorCount.get(dPos) ?? 0) + 2 > 3) {
          curY = (Math.floor(curY / 15) + 1) * 15 + 1;
          if (curY + rowH > H - 6) return false;
        }
        const dPos2 = Math.floor((curY + rowH - 1) / 15) << 4;
        screenDoorCount.set(dPos2, (screenDoorCount.get(dPos2) ?? 0) + 2);
        stampBuilding(leftB, 2, curY + (rowH - leftB.h), true);
        stampBuilding(rightB, W - 2 - rightB.w, curY + (rowH - rightB.h), false);
        curY += rowH + 2;
        side = 1 - side;
        i++;
        continue;
      }
      const px = side === 0 ? 2 : Math.max(2, W - 2 - b1.w);
      if (curY + b1.h > H - 6) return false;
      const dPos = Math.floor((curY + b1.doorY) / 15) << 4;
      if ((screenDoorCount.get(dPos) ?? 0) >= 3) {
        curY += 2;
        if (curY + b1.h > H - 6) return false;
      }
      const dPos2 = Math.floor((curY + b1.doorY) / 15) << 4;
      screenDoorCount.set(dPos2, (screenDoorCount.get(dPos2) ?? 0) + 1);
      stampBuilding(b1, px, curY, side === 0);
      curY += Math.max(4, b1.h + 1);
      side = 1 - side;
    }

    // 4. Bottom exit: Shyron edge:bottom or Zombie Town recessed cave exit.
    if (caveExit) {
      const cx = 2 + random.nextInt(W - 4 - caveExit.w);
      const cy = H - 7;
      stampBuilding(caveExit, cx, cy, false);
      // Clear approach in front of the cave
      for (let x = cx; x < cx + caveExit.w; x++) {
        set(x, cy + caveExit.h, 0xb2, false);
      }
    }
    for (const ex of edgeExits) {
      if (ex.origType === 'edge:bottom') {
        const tx = 4 + random.nextInt(7);
        for (let y = H - 4; y < H; y++) {
          set(tx, y, 0xb2, false);
          set(tx + 1, y, 0xb2, false);
        }
        addScreenExit(0x20, bottomEdge({left: tx, width: 2}));
        placedExits.push({origPos: ex.origPos, origType: ex.origType, newPos: 0x20, newType: 'edge:bottom'});
      }
    }

    // 5. Sprinkle canyon greenery, dirt patches, flowers, and (in Zombie Town) ruins ($7d/$7e).
    for (let y = 16; y < H - 4; y++) {
      for (let x = 2; x < W - 2; x++) {
        const idx = y * W + x;
        if (blocked[idx] || grid[idx] !== 0xb2) continue;
        if (isZombie && random.next() < 0.08) grid[idx] = random.next() < 0.5 ? 0x7e : 0xbd;
        else if (random.next() < 0.12) grid[idx] = random.next() < 0.6 ? 0xde : 0xc3;
      }
    }

    return true;
  }

  // =========================================================================
  // Shared Scenic Helpers
  // =========================================================================
  private stampPond(grid: Uint8Array, blocked: Uint8Array, W: number, px: number, py: number): void {
    const pond = [
      [0x80, 0x81, 0x82],
      [0x86, 0x88, 0x87],
      [0x86, 0x88, 0x87],
      [0x83, 0x84, 0x85],
    ];
    for (let dy = 0; dy < 4; dy++) {
      for (let dx = 0; dx < 3; dx++) {
        grid[(py + dy) * W + (px + dx)] = pond[dy][dx];
        blocked[(py + dy) * W + (px + dx)] = 1;
      }
    }
  }

  private decorateScenicYard(
    grid: Uint8Array,
    blocked: Uint8Array,
    W: number,
    x0: number,
    x1: number,
    y0: number,
    y1: number,
    random: Random,
  ): void {
    const cx = Math.floor((x0 + x1) / 2);
    const cy = Math.floor((y0 + y1) / 2);
    if (x1 - x0 >= 5 && y1 - y0 >= 5) {
      if (random.next() < 0.55) {
        this.stampPond(grid, blocked, W, cx - 1, cy - 2);
      } else {
        // Cobblestone / dirt courtyard plaza with central well/statue ($3c/$c2)
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            const x = cx + dx;
            const y = cy + dy;
            let t = 0xbd;
            if (dy === -1 && dx === -2) t = 0xbe;
            else if (dy === -1 && dx === 2) t = 0xbf;
            else if (dy === 1 && dx === -2) t = 0xc0;
            else if (dy === 1 && dx === 2) t = 0xc1;
            grid[y * W + x] = t;
          }
        }
        grid[cy * W + cx] = 0x3c; blocked[cy * W + cx] = 1;
        grid[cy * W + cx + 1] = 0xc2; blocked[cy * W + cx + 1] = 1;
      }
    }
    this.fillYardGreenery(grid, blocked, W, x0, x1, y0, y1, random);
  }

  private fillYardGreenery(
    grid: Uint8Array,
    blocked: Uint8Array,
    W: number,
    x0: number,
    x1: number,
    y0: number,
    y1: number,
    random: Random,
  ): void {
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const idx = y * W + x;
        if (blocked[idx] || grid[idx] !== 0xb2) continue;
        // Tuck $3d bushes/hedges along yard perimeter corners without blocking paths
        const onCorner = (x === x0 || x === x1) && (y === y0 || y === y1);
        const onBorder = x === x0 || x === x1 || y === y0 || y === y1;
        if ((onCorner || (onBorder && random.next() < 0.35)) &&
            grid[idx - 1] !== 0xb4 && grid[idx + 1] !== 0xb4 &&
            grid[idx - W] !== 0xb4 && grid[idx + W] !== 0xb4) {
          grid[idx] = 0x3d;
          blocked[idx] = 1;
        } else if (random.next() < 0.14) {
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
  stampBuilding: (b: BuildingStamp, px: number, py: number, paintShadow?: boolean) => {
    dgx: number; dgy: number; dPos: Pos; dTile: number;
  };
  isWalkable: (t: number) => boolean;
  random: Random;
}
