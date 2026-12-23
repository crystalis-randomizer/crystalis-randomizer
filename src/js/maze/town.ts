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

// Solid perimeter/fence tiles that should NOT be absorbed into a building stamp.
const NON_BUILDING_SOLID = new Set([
  0x5b, 0x5d, 0x61, 0x63, 0x67, 0x69, 0x6b, 0x6d, 0x6f,
  0x70, 0x71, 0x72, 0x73, 0x74, 0x9d, 0x9e, 0x9f, 0xa0,
]);
const LEFT_CORNER_TILES = new Set([0x0a, 0x1d, 0x2f]);
const RIGHT_CORNER_TILES = new Set([0x0c, 0x1f, 0x2e]);

/**
 * Allocates the next unused screen ID in Plane 4 ($400..$4ff), where the
 * `town` metatileset lives (152+ free slots after moveScreensIntoExpandedRom).
 */
function allocPlane4Screen(rom: Location['rom']): number {
  for (let sid = 0x400; sid <= 0x4ff; sid++) {
    const existing = rom.screens[sid];
    if (!existing || !existing.used) return sid;
  }
  throw new Error('No free Plane 4 screen slots left for TownShuffle');
}

/**
 * Procedural town shuffler for standard `town`-tileset ($84) towns
 * (Leaf, Brynmaer, Oak, Joel, Swan, Sahara, Goa).
 *
 * Extracts each building's exact tile stamp from the vanilla town (preserving
 * post-`shuffleHouses` shop/inn signs and each town's architectural style),
 * synthesizes fresh `W x H` screens in Plane 4 with randomized edge exits,
 * non-overlapping building placements (<= 2 doors per screen), BFS-carved
 * road networks connecting every door and edge exit, and clean NPC/trigger
 * placement.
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

    // 1. Wire town exits and update every partner location to point back
    //    (handling self-loops cleanly if any exist).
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

    // 2. Relocate NPCs (keeping co-located transformation pairs like Shyron living/dead
    //    villagers and Zombie Town zombie/human pairs on the exact same tile!) and triggers.
    const usedNpcTiles = new Set<number>();
    const plazas = this.lastRandom.shuffle([...this.walkablePlazas]);
    let pi = 0;

    // Special relative-offset anchor for Amazones Elder guard ($25) + 3x $bc triggers.
    const isAmazones = this.loc.id === this.loc.rom.locations.Amazones.id;
    const amazonesElderPe = isAmazones
      ? this.placedExits.find(e => e.origPos === 0x01 && e.origType === 'door2')
      : undefined;
    const origElderDoorTile = 0x58; // (8, 5) on screen 0x01

    const pairTileMap = new Map<string, {pos: Pos; tile: number}>();
    for (const sp of this.loc.spawns) {
      if (!sp.used) continue;
      if (sp.isNpc()) {
        // Keep Amazones Elder guard (0x25) at its exact offset from the Elder's door.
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
        // Keep Amazones $bc triggers at their exact offsets around the Elder's door.
        if (isAmazones && sp.id === 0xbc && amazonesElderPe?.newDoorTile != null) {
          const dx = (sp.tile & 0xf) - (origElderDoorTile & 0xf);
          const dy = (sp.tile >>> 4) - (origElderDoorTile >>> 4);
          const nx = (amazonesElderPe.newDoorTile & 0xf) + dx;
          const ny = (amazonesElderPe.newDoorTile >>> 4) + dy;
          sp.screen = amazonesElderPe.newPos;
          sp.tile = (ny << 4) | nx;
          continue;
        }
        // Portoa palace ($b7) & Fortune Teller ($b8) triggers follow their doors.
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

    // 1. Build unified vanilla tile grid to sample ground/road/decor tiles and extract buildings.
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

    const walkFreq = new Map<number, number>();
    for (let i = 0; i < origGrid.length; i++) {
      const t = origGrid[i];
      if (isWalkable(t) && t !== 0xb0 && t !== 0xb1) {
        walkFreq.set(t, (walkFreq.get(t) ?? 0) + 1);
      }
    }
    const topWalk = [...walkFreq.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t);
    const groundTile = topWalk[0] ?? 0xb2;
    const roadTile = topWalk[1] ?? (groundTile === 0xb4 ? 0xb2 : 0xb4);
    const decorTiles = [0xde, 0xc3].filter(t => walkFreq.has(t));

    // 2. Collect edge exits and extract every building stamp around each door/fortress/cave exit.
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

    const buildings: BuildingStamp[] = [];
    for (const d of rawDoors) {
      // Find horizontal bounds [x0 .. x1] around the door (stopping at non-building tiles,
      // corner facade tiles, or midpoints to adjacent doors on the same row).
      let minX = Math.max(0, d.gx - 5);
      let maxX = Math.min(W - 1, d.gx + 5);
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
      // Ensure at least 3 tiles wide.
      if (x1 - x0 < 2) {
        x0 = Math.max(0, d.gx - 1);
        x1 = Math.min(W - 1, d.gx + 1);
      }
      // Scan upward through building facade + roof (3..5 rows total).
      let y0 = d.gy;
      const minY = Math.max(0, d.gy - 4);
      while (y0 > minY) {
        const ny = y0 - 1;
        let solidCnt = 0;
        let wallCnt = 0;
        for (let x = x0; x <= x1; x++) {
          const t = origGrid[ny * W + x];
          if (isSolid(t)) solidCnt++;
          if (NON_BUILDING_SOLID.has(t)) wallCnt++;
        }
        if (wallCnt > (x1 - x0 + 1) / 2 || solidCnt < (x1 - x0 + 1) / 2) break;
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

    // 3. Synthesize unified W x H town grid with perimeter walls.
    const grid = new Uint8Array(W * H).fill(groundTile);
    const blocked = new Uint8Array(W * H); // 1 = occupied by wall or building
    const setTile = (x: number, y: number, t: number, block = false) => {
      if (x < 0 || x >= W || y < 0 || y >= H) return;
      grid[y * W + x] = t;
      if (block) blocked[y * W + x] = 1;
    };
    // Perimeter walls (2 tiles thick on all 4 sides)
    for (let x = 0; x < W; x++) {
      setTile(x, 0, 0x9e, true);
      setTile(x, 1, 0x72, true);
      setTile(x, H - 2, 0x61, true);
      setTile(x, H - 1, 0x63, true);
    }
    for (let y = 0; y < H; y++) {
      setTile(0, y, 0x67, true);
      setTile(1, y, 0x70, true);
      setTile(W - 2, y, 0x67, true);
      setTile(W - 1, y, 0x67, true);
    }

    // 4. Punch randomized edge exits along their respective borders.
    const screenExits = new Map<Pos, Connection[]>();
    const addScreenExit = (pos: Pos, ex: Connection) => {
      let list = screenExits.get(pos);
      if (!list) { list = []; screenExits.set(pos, list); }
      list.push(ex);
    };
    const placedExits: PlacedTownExit[] = [];
    const roadTargets: Array<[number, number]> = [];
    const reservedWalk = new Set<number>();
    const markReserved = (x: number, y: number) => reservedWalk.add(y * W + x);

    for (const ex of edgeExits) {
      if (ex.origType === 'edge:top') {
        const sx = random.nextInt(w);
        const tx = 5 + random.nextInt(6);
        const gx = sx * 16 + tx;
        for (let y = 0; y <= 3; y++) {
          for (let dx = 0; dx <= 1; dx++) {
            grid[y * W + gx + dx] = roadTile;
            blocked[y * W + gx + dx] = 0;
            markReserved(gx + dx, y);
          }
        }
        const pos = sx;
        addScreenExit(pos, topEdge({left: tx, width: 2}));
        placedExits.push({origPos: ex.origPos, origType: ex.origType, newPos: pos, newType: 'edge:top'});
        roadTargets.push([gx, 3]);
      } else if (ex.origType === 'edge:bottom') {
        const sx = random.nextInt(w);
        const tx = 5 + random.nextInt(6);
        const gx = sx * 16 + tx;
        for (let y = H - 4; y < H; y++) {
          for (let dx = 0; dx <= 1; dx++) {
            grid[y * W + gx + dx] = roadTile;
            blocked[y * W + gx + dx] = 0;
            markReserved(gx + dx, y);
          }
        }
        const pos = ((h - 1) << 4) | sx;
        addScreenExit(pos, bottomEdge({left: tx, width: 2}));
        placedExits.push({origPos: ex.origPos, origType: ex.origType, newPos: pos, newType: 'edge:bottom'});
        roadTargets.push([gx, H - 4]);
      } else if (ex.origType === 'edge:left') {
        const sy = random.nextInt(h);
        const ty = 5 + random.nextInt(5);
        const gy = sy * 15 + ty;
        for (let x = 0; x <= 3; x++) {
          for (let dy = 0; dy <= 1; dy++) {
            grid[(gy + dy) * W + x] = roadTile;
            blocked[(gy + dy) * W + x] = 0;
            markReserved(x, gy + dy);
          }
        }
        const pos = sy << 4;
        addScreenExit(pos, leftEdge({top: ty, height: 2}));
        placedExits.push({origPos: ex.origPos, origType: ex.origType, newPos: pos, newType: 'edge:left'});
        roadTargets.push([3, gy]);
      } else if (ex.origType === 'edge:right') {
        const sy = random.nextInt(h);
        const ty = 5 + random.nextInt(5);
        const gy = sy * 15 + ty;
        for (let x = W - 4; x < W; x++) {
          for (let dy = 0; dy <= 1; dy++) {
            grid[(gy + dy) * W + x] = roadTile;
            blocked[(gy + dy) * W + x] = 0;
            markReserved(x, gy + dy);
          }
        }
        const pos = (sy << 4) | (w - 1);
        addScreenExit(pos, rightEdge({top: ty, height: 2}));
        placedExits.push({origPos: ex.origPos, origType: ex.origType, newPos: pos, newType: 'edge:right'});
        roadTargets.push([W - 4, gy]);
      }
    }

    // 5. Place every building at a randomized non-overlapping position (<= 3 doors per screen).
    //    Place wider buildings first (randomized within equal widths) so compact 2x1 towns
    //    like Sahara and Amazones always pack cleanly without wasting attempts.
    const isAmazones = this.loc.id === rom.locations.Amazones.id;
    const doorCountByScreen = new Map<Pos, number>();
    const shuffledBuildings = random.shuffle([...buildings]).sort((a, b) => b.w - a.w);
    for (const b of shuffledBuildings) {
      const isAmazonesElder = isAmazones && b.origPos === 0x01 && b.origType === 'door2';
      const cands: Array<[number, number]> = [];
      for (let py = 2; py <= H - b.h - (isAmazonesElder ? 5 : 3); py++) {
        for (let px = 2; px <= W - b.w - 2; px++) {
          const dgx = px + b.doorX;
          const dgy = py + b.doorY;
          const dtx = dgx % 16;
          const dty = dgy % 15;
          // 2-tile-wide doors (fortress/cave) must not straddle a screen boundary.
          if (b.wideDoor && dtx >= 15) continue;
          // Amazones Elder needs room on the same screen for guard (-1,+1) & 3 triggers (-2,+2), (0,+4), (+2,+2).
          if (isAmazonesElder && (dtx < 2 || dtx > 13 || dty > 10)) continue;
          const dPos = (Math.floor(dgy / 15) << 4) | Math.floor(dgx / 16);
          if (!b.wideDoor && (doorCountByScreen.get(dPos) ?? 0) >= 3) continue;
          // Require clear building footprint (may sit flush against north/west/east walls)
          // and clear 1-tile walkway directly in front of the door.
          let ok = true;
          for (let y = py; y < py + b.h && ok; y++) {
            for (let x = px; x < px + b.w && ok; x++) {
              if (blocked[y * W + x] || reservedWalk.has(y * W + x)) ok = false;
            }
          }
          if (!ok) continue;
          if (blocked[(dgy + 1) * W + dgx]) continue;
          if (b.wideDoor && blocked[(dgy + 1) * W + dgx + 1]) continue;
          if (isAmazonesElder) {
            for (const [ox, oy] of [[-1, 1], [-2, 2], [0, 4], [2, 2]]) {
              if (blocked[(dgy + oy) * W + (dgx + ox)]) { ok = false; break; }
            }
            if (!ok) continue;
          }
          cands.push([px, py]);
        }
      }
      if (!cands.length) return undefined;
      const [px, py] = random.pick(cands);
      for (let ry = 0; ry < b.h; ry++) {
        for (let rx = 0; rx < b.w; rx++) {
          const t = b.tiles[ry * b.w + rx];
          grid[(py + ry) * W + (px + rx)] = t;
          blocked[(py + ry) * W + (px + rx)] = 1;
        }
      }
      const dgx = px + b.doorX;
      const dgy = py + b.doorY;
      // Keep the door tile(s) walkable & reserve walkway tile(s) directly in front of the door
      blocked[dgy * W + dgx] = 0;
      grid[(dgy + 1) * W + dgx] = roadTile;
      markReserved(dgx, dgy + 1);
      if (b.wideDoor) {
        blocked[dgy * W + dgx + 1] = 0;
        grid[(dgy + 1) * W + dgx + 1] = roadTile;
        markReserved(dgx + 1, dgy + 1);
      }
      if (isAmazonesElder) {
        for (const [ox, oy] of [[-1, 1], [-2, 2], [0, 4], [2, 2]]) {
          markReserved(dgx + ox, dgy + oy);
        }
      }
      if (dgy + 2 < H - 2 && !blocked[(dgy + 2) * W + dgx]) {
        grid[(dgy + 2) * W + dgx] = roadTile;
      }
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
      roadTargets.push([dgx, dgy + 1]);
    }

    // 6. Carve a connected road network between all edge exits and building doors via BFS.
    if (roadTargets.length > 1) {
      const [rootX, rootY] = roadTargets[0];
      for (let i = 1; i < roadTargets.length; i++) {
        const [tx, ty] = roadTargets[i];
        const prev = new Int32Array(W * H).fill(-1);
        const start = rootY * W + rootX;
        const goal = ty * W + tx;
        const q: number[] = [start];
        prev[start] = start;
        let reached = false;
        let qi = 0;
        while (qi < q.length) {
          const cur = q[qi++];
          if (cur === goal) { reached = true; break; }
          const cx = cur % W;
          const cy = Math.floor(cur / W);
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const nx = cx + dx;
            const ny = cy + dy;
            if (nx < 2 || nx >= W - 2 || ny < 2 || ny >= H - 2) continue;
            const ni = ny * W + nx;
            if (prev[ni] !== -1 || blocked[ni]) continue;
            prev[ni] = cur;
            q.push(ni);
          }
        }
        if (!reached) return undefined;
        let cur = goal;
        while (cur !== start) {
          grid[cur] = roadTile;
          cur = prev[cur];
        }
        grid[start] = roadTile;
      }
    }

    // 7. Sprinkle subtle town flowers/pebbles on unused ground tiles, and collect NPC plaza tiles.
    const walkablePlazas: Array<{pos: Pos; tile: number}> = [];
    for (let y = 3; y < H - 3; y++) {
      for (let x = 3; x < W - 3; x++) {
        const idx = y * W + x;
        if (blocked[idx] || reservedWalk.has(idx)) continue;
        if (grid[idx] === groundTile && decorTiles.length && random.next() < 0.08) {
          grid[idx] = random.pick(decorTiles);
        }
        if (isWalkable(grid[idx]) && !blocked[idx - 1] && !blocked[idx + 1] &&
            !blocked[idx - W] && !blocked[idx + W]) {
          const pos = (Math.floor(y / 15) << 4) | Math.floor(x / 16);
          const tile = ((y % 15) << 4) | (x % 16);
          walkablePlazas.push({pos, tile});
        }
      }
    }
    if (walkablePlazas.length < 4) return undefined;

    // 8. Slice unified W x H grid into fresh Plane 4 Screens and register Metascreens.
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
}
