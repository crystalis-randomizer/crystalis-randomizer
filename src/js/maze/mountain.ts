import {Random} from '../random';
import {Location} from '../rom/location';
import {Metalocation} from '../rom/metalocation';
import {Metascreen} from '../rom/metascreen';
import {ConnectionType} from '../rom/metascreendata';
import {Metatileset} from '../rom/metatileset';
import {MazeShuffle} from './maze';

type Pos = number;

// 4-bit path mask: N=8, W=4, S=2, E=1
const P_NONE = 0b0000;
const P_W    = 0b0100;
const P_E    = 0b0001;
const P_WE   = 0b0101;
const P_NW   = 0b1100;
const P_NE   = 0b1001;
const P_WS   = 0b0110;
const P_SE   = 0b0011;
const P_NWE  = 0b1101;
const P_WSE  = 0b0111;

const VALID_PATH_MASKS = new Set([
  P_NONE, P_W, P_E, P_WE, P_NW, P_NE, P_WS, P_SE, P_NWE, P_WSE,
]);

interface PlacedExit {
  origPos: Pos;
  origType: ConnectionType;
  newPos: Pos;
  newType: ConnectionType;
}

function range(lo: number, hi: number): number[] {
  const out: number[] = [];
  for (let i = lo; i <= hi; i++) out.push(i);
  return out;
}

/**
 * Places mountain chests around `transferSpawns()` onto dedicated treasure POIs
 * instead of letting `transferSpawns()` drop them onto walkways or cave doors:
 *  - Any chest originally on `mountainFloatingIsland` (Mt. Hydra's Bow of Sun
 *    Flight spot) is ALWAYS pinned to the new `mountainFloatingIsland` at $67.
 *  - Remaining chests prefer dedicated dead-end ledges (`mountainDeadEndW_caveEmpty`
 *    at far-right tip $6c/$7c, `mountainCave_empty` off-door at $77), then quiet
 *    non-cave corner screens, never on entrance walkways or adjacent to cave doors.
 */
function transferMountainSpawnsWithChests(
  loc: Location,
  origMeta: Metalocation,
  newMeta: Metalocation,
  random: Random,
  yRange?: readonly [number, number],
): void {
  const ms = loc.rom.metascreens;
  const effects = newMeta.tileset.tileset.effects().effects;
  const isWalkable = (pos: Pos, tile: number): boolean => {
    const raw = loc.rom.screens.getScreen(newMeta.get(pos).sid);
    return (effects[raw.tiles[tile]] & 0x06) === 0;
  };
  const firstWalkable = (pos: Pos, preferred: readonly number[]): number | undefined => {
    for (const t of preferred) {
      if (isWalkable(pos, t)) return t;
    }
    for (let ty = 6; ty <= 10; ty++) {
      for (let tx = 3; tx <= 12; tx++) {
        const t = (ty << 4) | tx;
        if (isWalkable(pos, t)) return t;
      }
    }
    return undefined;
  };

  const chests: Array<{spawn: Location['spawns'][number]; origScreen: Pos}> = [];
  const otherSpawns: Location['spawns'] = [];
  for (const sp of loc.spawns) {
    if (sp.used && sp.isChest()) {
      chests.push({spawn: sp, origScreen: sp.screen});
    } else {
      otherSpawns.push(sp);
    }
  }
  loc.spawns = otherSpawns;
  newMeta.transferSpawns(origMeta, random);
  if (!chests.length) return;

  // Identify entrance edge screens (never place chests on the main entrance walkway).
  const edgeExitScreens = new Set<Pos>();
  for (const [pos, type] of newMeta.exits()) {
    if (type.startsWith('edge:')) edgeExitScreens.add(pos);
  }

  // Build tiered POI lists within yRange.
  const tier1: Array<{pos: Pos; tile: number}> = [];
  const tier2: Array<{pos: Pos; tile: number}> = [];
  const tier3: Array<{pos: Pos; tile: number}> = [];
  let floatingIslandPos: Pos | undefined;

  for (const pos of newMeta.allPos()) {
    const scr = newMeta.get(pos);
    if (scr === ms.mountainFloatingIsland) {
      floatingIslandPos = pos;
      continue;
    }
    const y = pos >>> 4;
    if (yRange && (y < yRange[0] || y > yRange[1])) continue;
    if (edgeExitScreens.has(pos)) continue;

    if (scr === ms.mountainDeadEndW) {
      const tile = firstWalkable(pos, [0x79, 0x7a, 0x69, 0x89]);
      if (tile != null) tier1.push({pos, tile});
    } else if (scr === ms.mountainDeadEndW_caveEmpty) {
      const tile = firstWalkable(pos, [0x6c, 0x7c, 0x7b, 0x6b]);
      if (tile != null) tier1.push({pos, tile});
    } else if (scr === ms.mountainCave_empty) {
      const tile = firstWalkable(pos, [0x77, 0x76, 0x7a, 0x87]);
      if (tile != null) tier1.push({pos, tile});
    } else if (
      scr === ms.mountainPathNW || scr === ms.mountainPathNE ||
      scr === ms.mountainPathWS || scr === ms.mountainPathSE
    ) {
      const tile = firstWalkable(pos, [0x77, 0x78, 0x87, 0x88]);
      if (tile != null) tier2.push({pos, tile});
    } else if (scr !== ms.mountainEmpty && scr !== ms.mountainRiver &&
               scr !== ms.mountainPathW_cave && scr !== ms.mountainPathE_cave &&
               scr !== ms.mountainArena_gate && scr !== ms.mountainPathWE_inn) {
      const tile = firstWalkable(pos, [0x77, 0x78, 0x88]);
      if (tile != null) tier3.push({pos, tile});
    }
  }

  const pool = [...random.shuffle(tier1), ...random.shuffle(tier2), ...random.shuffle(tier3)];
  const usedScreens = new Set<Pos>();

  for (const {spawn, origScreen} of chests) {
    if (origMeta.get(origScreen) === ms.mountainFloatingIsland && floatingIslandPos != null) {
      spawn.screen = floatingIslandPos;
      spawn.tile = firstWalkable(floatingIslandPos, [0x67, 0x68, 0x77]) ?? 0x67;
      usedScreens.add(floatingIslandPos);
      loc.spawns.push(spawn);
      continue;
    }
    const pick = pool.find(c => !usedScreens.has(c.pos)) ?? pool[0];
    if (pick) {
      spawn.screen = pick.pos;
      spawn.tile = pick.tile;
      usedScreens.add(pick.pos);
    }
    loc.spawns.push(spawn);
  }
}

/**
 * Precomputes equivalence groups of mountain exits that are mutually reachable
 * through the mountain's internal cave network (without leaving the mountain
 * area). Each group is a list of `${locId}:${pos}` keys.
 */
function computeCaveGroups(mountainLocs: readonly Location[]): string[][] {
  const rom = mountainLocs[0].rom;
  const mIds = new Set(mountainLocs.map(l => l.id));
  const groups: string[][] = [];
  const seenExit = new Set<string>();

  for (const mLoc of mountainLocs) {
    for (const [pos, type, [destLocPos]] of mLoc.meta.exits()) {
      if (type !== 'cave' && type !== 'gate') continue;
      const startKey = `${mLoc.id}:${pos}`;
      if (seenExit.has(startKey)) continue;
      const startDestId = destLocPos >>> 8;
      if (mIds.has(startDestId)) continue;

      // BFS through non-mountain cave locations (staying within the same area)
      // to find all mountain exits reachable from this cave portal.
      const group = new Set<string>([startKey]);
      const visitedLocs = new Set<number>([startDestId]);
      const q: number[] = [startDestId];
      while (q.length) {
        const curId = q.pop()!;
        const curLoc = rom.locations[curId];
        if (!curLoc?.used) continue;
        for (const [, , [dLocPos]] of curLoc.meta.exits()) {
          const dId = dLocPos >>> 8;
          const dPos = dLocPos & 0xff;
          if (mIds.has(dId)) {
            group.add(`${dId}:${dPos}`);
          } else if (!visitedLocs.has(dId) && curLoc.data.area === mLoc.data.area) {
            const nextLoc = rom.locations[dId];
            if (nextLoc?.used && nextLoc.data.area === mLoc.data.area) {
              visitedLocs.add(dId);
              q.push(dId);
            }
          }
        }
      }
      if (group.size > 1) {
        for (const k of group) seenExit.add(k);
        groups.push([...group]);
      }
    }
  }
  return groups;
}

/**
 * Checks whether all target positions on a MountainGrid are reachable from
 * startPos via walkable path edges (hEdge/vEdge), vertical ice-slope edges
 * (on `mountain` tileset), and caveGroups (mapped to their new positions).
 */
function isMountainReachable(
  g: MountainGrid,
  startKey: string,
  requiredKeys: readonly string[],
  caveGroupsNew: readonly (readonly string[])[],
  layerOf: (x: number, y: number) => number[], // which locIds can stand on (x,y)
  canWalkH: (locId: number, x: number, y: number) => boolean,
  canWalkV: (locId: number, x: number, y: number) => boolean,
  seamlessLinks: readonly [string, string][] = [],
): boolean {
  const caveAdj = new Map<string, string[]>();
  for (const grp of caveGroupsNew) {
    for (const a of grp) {
      let list = caveAdj.get(a);
      if (!list) { list = []; caveAdj.set(a, list); }
      for (const b of grp) if (b !== a) list.push(b);
    }
  }
  for (const [a, b] of seamlessLinks) {
    (caveAdj.get(a) ?? (caveAdj.set(a, []), caveAdj.get(a)!)).push(b);
    (caveAdj.get(b) ?? (caveAdj.set(b, []), caveAdj.get(b)!)).push(a);
  }

  const visited = new Set<string>([startKey]);
  const q: string[] = [startKey];
  while (q.length) {
    const cur = q.pop()!;
    const [locStr, posStr] = cur.split(':');
    const locId = Number(locStr);
    const pos = Number(posStr);
    const x = pos & 0xf;
    const y = pos >>> 4;

    const tryVisit = (nk: string) => {
      if (!visited.has(nk)) {
        visited.add(nk);
        q.push(nk);
      }
    };

    // Horizontal neighbors
    if (x + 1 < g.w && g.hEdge[y][x] && canWalkH(locId, x, y) && canWalkH(locId, x + 1, y)) {
      if (layerOf(x + 1, y).includes(locId)) tryVisit(`${locId}:${(y << 4) | (x + 1)}`);
    }
    if (x > 0 && g.hEdge[y][x - 1] && canWalkH(locId, x, y) && canWalkH(locId, x - 1, y)) {
      if (layerOf(x - 1, y).includes(locId)) tryVisit(`${locId}:${(y << 4) | (x - 1)}`);
    }
    // Vertical neighbors (path edge OR ladder/slope edge via canWalkV)
    if (y + 1 < g.h && canWalkV(locId, x, y)) {
      if (layerOf(x, y + 1).includes(locId)) tryVisit(`${locId}:${((y + 1) << 4) | x}`);
    }
    if (y > 0 && canWalkV(locId, x, y - 1)) {
      if (layerOf(x, y - 1).includes(locId)) tryVisit(`${locId}:${((y - 1) << 4) | x}`);
    }
    // Cave & seamless links
    for (const nb of caveAdj.get(cur) ?? []) tryVisit(nb);
  }

  return requiredKeys.every(k => visited.has(k));
}

/**
 * Shared edge-verified horizontal-ledge + vertical-spine grid for mountain maps.
 * Enforces exact horizontal/vertical path edge symmetry and restricts every
 * non-pinned cell to VALID_PATH_MASKS so 100% of adjacent screen edges match.
 */
class MountainGrid {
  readonly hEdge: boolean[][]; // [y][x] connects (x,y) <-> (x+1,y)
  readonly vEdge: boolean[][]; // [y][x] connects (x,y) <-> (x,y+1)
  readonly pinned = new Map<Pos, Metascreen>();
  // Extra boundary-edge connections (for map-edge exits like edge:right / edge:bottom)
  readonly extE = new Set<Pos>();
  readonly extW = new Set<Pos>();
  readonly extS = new Set<Pos>();
  readonly extN = new Set<Pos>();

  constructor(readonly w: number, readonly h: number) {
    this.hEdge = Array.from({length: h}, () => new Array<boolean>(Math.max(0, w - 1)).fill(false));
    this.vEdge = Array.from({length: Math.max(0, h - 1)}, () => new Array<boolean>(w).fill(false));
  }

  pin(x: number, y: number, scr: Metascreen): boolean {
    if (x < 0 || x >= this.w || y < 0 || y >= this.h) return false;
    const p = (y << 4) | x;
    if (this.pinned.has(p)) return false;
    this.pinned.set(p, scr);
    const e = scr.data.edges ?? '    ';
    if (e[1] === 'p') {
      if (x > 0) this.hEdge[y][x - 1] = true;
      else this.extW.add(p);
    }
    if (e[3] === 'p') {
      if (x < this.w - 1) this.hEdge[y][x] = true;
      else this.extE.add(p);
    }
    if (e[0] === 'p') {
      if (y > 0) this.vEdge[y - 1][x] = true;
      else this.extN.add(p);
    }
    if (e[2] === 'p') {
      if (y < this.h - 1) this.vEdge[y][x] = true;
      else this.extS.add(p);
    }
    return true;
  }

  maskAt(x: number, y: number): number {
    const p = (y << 4) | x;
    const n = (y > 0 ? this.vEdge[y - 1][x] : this.extN.has(p)) ? 8 : 0;
    const w = (x > 0 ? this.hEdge[y][x - 1] : this.extW.has(p)) ? 4 : 0;
    const s = (y < this.h - 1 ? this.vEdge[y][x] : this.extS.has(p)) ? 2 : 0;
    const e = (x < this.w - 1 ? this.hEdge[y][x] : this.extE.has(p)) ? 1 : 0;
    return n | w | s | e;
  }

  private pinnedCompatible(x: number, y: number): boolean {
    const scr = this.pinned.get((y << 4) | x);
    if (!scr) return VALID_PATH_MASKS.has(this.maskAt(x, y));
    const e = scr.data.edges ?? '    ';
    const m = this.maskAt(x, y);
    if ((e[0] === 'p') !== Boolean(m & 8)) return false;
    if ((e[1] === 'p') !== Boolean(m & 4)) return false;
    if ((e[2] === 'p') !== Boolean(m & 2)) return false;
    if ((e[3] === 'p') !== Boolean(m & 1)) return false;
    return true;
  }

  tryAddH(x: number, y: number): boolean {
    if (x < 0 || x >= this.w - 1 || y < 0 || y >= this.h) return false;
    if (this.hEdge[y][x]) return true;
    this.hEdge[y][x] = true;
    if (this.pinnedCompatible(x, y) && this.pinnedCompatible(x + 1, y)) return true;
    this.hEdge[y][x] = false;
    return false;
  }

  tryAddV(x: number, y: number): boolean {
    if (x < 0 || x >= this.w || y < 0 || y >= this.h - 1) return false;
    if (this.vEdge[y][x]) return true;
    this.vEdge[y][x] = true;
    if (this.pinnedCompatible(x, y) && this.pinnedCompatible(x, y + 1)) return true;
    this.vEdge[y][x] = false;
    return false;
  }

  allValid(): boolean {
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        if (!this.pinnedCompatible(x, y)) return false;
      }
    }
    return true;
  }

  screenForMask(ts: Metatileset, mask: number, random: Random): Metascreen | undefined {
    const ms = ts.rom.metascreens;
    switch (mask) {
      case P_NONE: return ms.mountainEmpty;
      case P_W: return ms.mountainDeadEndW;
      case P_E: return undefined; // E-only dead-ends must be a cave/gate!
      case P_WE: return ms.mountainPathWE;
      case P_NW: return ms.mountainPathNW;
      case P_NE: return ms.mountainPathNE;
      case P_WS: return ms.mountainPathWS;
      case P_SE: return ms.mountainPathSE;
      case P_NWE: return ms.mountainBranchNWE;
      case P_WSE: return ms.mountainBranchWSE;
      default: return undefined;
    }
  }
}

/**
 * Mountain shuffler for Mt. Hydra ($7c, 6x8, mountainRiver).
 * Carves a randomized vertical river spine with wooden & ice bridges + floating
 * island at top, pins the Styx summit arena gate and Goa Valley entrance, grows
 * horizontal ledges + switchbacks, and places all 8 cave exits onto ledge ends
 * and isolated pockets.
 */
export class MtHydraShuffle implements MazeShuffle {
  private readonly orig: Metalocation;
  private readonly caveGroups: string[][];
  meta: Metalocation | undefined;
  private placedExits: PlacedExit[] = [];
  private lastRandom: Random = new Random(1);
  attempt = 0;
  readonly maxAttempts = 400;

  constructor(readonly loc: Location) {
    this.orig = loc.meta;
    this.caveGroups = computeCaveGroups([loc]);
  }

  toString(): string {
    return `MtHydraShuffle(${this.loc}): ${this.attempt}/${this.maxAttempts}`;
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
    throw new Error(`MtHydraShuffle(${this.loc}) failed after ${this.maxAttempts} attempts`);
  }

  finish(): void {
    const meta = this.meta;
    if (!meta) return;
    const origExits = new Map<string, readonly [number, ConnectionType]>();
    for (const [pos, type, dest] of this.orig.exits()) {
      origExits.set(`${pos}:${type}`, dest);
    }
    for (const pe of this.placedExits) {
      const dest = origExits.get(`${pe.origPos}:${pe.origType}`);
      if (dest) meta.setExitOneWay(pe.newPos, pe.newType, dest);
    }
    meta.freeFlags = new Set(this.orig.freeFlags);
    for (const pe of this.placedExits) {
      const f = this.orig.customFlags.get(pe.origPos);
      if (f) meta.customFlags.set(pe.newPos, f);
    }
    for (const pos of meta.allPos()) {
      if (meta.get(pos).flag === 'custom:true' && !meta.customFlags.has(pos)) {
        meta.customFlags.set(pos, this.loc.rom.flags.AlwaysTrue);
      }
    }
    transferMountainSpawnsWithChests(this.loc, this.orig, meta, this.lastRandom);
    for (const pe of this.placedExits) {
      const dest = origExits.get(`${pe.origPos}:${pe.origType}`);
      if (!dest) continue;
      const [destLocPos, destType] = dest;
      const destLoc = this.loc.rom.locations[destLocPos >>> 8];
      destLoc.meta.setExitOneWay(destLocPos & 0xff, destType, [(meta.id << 8) | pe.newPos, pe.newType]);
    }
    this.loc.meta = meta;
  }

  private tryBuild(random: Random): Metalocation | undefined {
    const ts = this.orig.tileset;
    const ms = this.loc.rom.metascreens;
    const w = this.orig.width;  // 6
    const h = this.orig.height; // 8
    const g = new MountainGrid(w, h);
    const placed: PlacedExit[] = [];

    // Count vanilla ice bridges (2 in vanilla Mt. Hydra) so wall/bridge spawns match 1-to-1.
    let origIceBridges = 0;
    for (const p of this.orig.allPos()) {
      if (this.orig.get(p) === ms.mountainPathWE_iceBridge) origIceBridges++;
    }

    // 1. Vertical river spine at rx in {2, 3}.
    const rx = random.pick([2, 3]);
    if (!g.pin(rx, 0, ms.mountainFloatingIsland)) return undefined;
    const bridgeCandidates = random.shuffle(range(1, h - 2));
    const iceRows = new Set(bridgeCandidates.slice(0, origIceBridges));
    const woodRows = new Set(bridgeCandidates.slice(origIceBridges, origIceBridges + 1));
    for (let y = 1; y < h; y++) {
      const scr = iceRows.has(y)
        ? ms.mountainPathWE_iceBridge
        : woodRows.has(y)
          ? ms.mountainPathWE_bridgeOverRiver
          : ms.mountainRiver;
      if (!g.pin(rx, y, scr)) return undefined;
    }

    // 2. Pin Styx summit arena gate + mountainPathNE_stair below it on West side (x < rx - 1).
    const gateExit = [...this.orig.exits()].find(([, t]) => t === 'gate');
    const rightExit = [...this.orig.exits()].find(([, t]) => t === 'edge:right');
    const caves = [...this.orig.exits()].filter(([, t]) => t === 'cave');

    if (gateExit) {
      const ax = random.nextInt(rx - 1); // 0 (if rx=2) or 0..1 (if rx=3)
      const ay = random.pick([0, 1]);
      if (!g.pin(ax, ay, ms.mountainArena_gate)) return undefined;
      if (!g.pin(ax, ay + 1, ms.mountainPathNE_stair)) return undefined;
      placed.push({origPos: gateExit[0], origType: 'gate', newPos: (ay << 4) | ax, newType: 'gate'});
    }

    // 3. Pin Goa Valley entrance (edge:right) on East edge (x = w - 1, y in 5..7).
    if (rightExit) {
      const ey = random.pick([5, 6, 7]);
      g.extE.add((ey << 4) | (w - 1));
      if (!g.pin(w - 1, ey, ms.mountainPathWE)) return undefined;
      placed.push({origPos: rightExit[0], origType: 'edge:right', newPos: (ey << 4) | (w - 1), newType: 'edge:right'});
    }

    // 4. Grow horizontal ledges outward from every bridge, floating island, stair, and entrance.
    for (let y = 0; y < h; y++) {
      // Extend westward from any cell with an open W edge
      for (let x = w - 1; x >= 1; x--) {
        if (g.hEdge[y][x - 1] && !g.pinned.has((y << 4) | (x - 1))) {
          const steps = random.nextInt(x); // 0 .. x-1 extra cells left
          for (let s = 0; s < steps; s++) {
            if (!g.tryAddH(x - 2 - s, y)) break;
          }
        }
      }
      // Extend eastward from any cell with an open E edge
      for (let x = 0; x < w - 1; x++) {
        if (g.hEdge[y][x] && !g.pinned.has((y << 4) | (x + 1))) {
          const steps = random.nextInt(w - 1 - x);
          for (let s = 0; s < steps; s++) {
            if (!g.tryAddH(x + 1 + s, y)) break;
          }
        }
      }
    }

    // Add a few horizontal ledge strips on empty rows so there are plenty of cave endpoints.
    for (let y = 1; y < h - 1; y++) {
      if (random.next() < 0.6) {
        const startX = random.nextInt(rx);
        if (!g.pinned.has((y << 4) | startX)) g.tryAddH(startX, y);
      }
      if (random.next() < 0.6 && rx + 1 < w - 1) {
        const startX = rx + 1 + random.nextInt(w - 2 - rx);
        if (!g.pinned.has((y << 4) | startX)) g.tryAddH(startX, y);
      }
    }

    // 5. Add randomized vertical switchbacks between adjacent horizontal ledges.
    const vCands: Array<[number, number]> = [];
    for (let y = 0; y < h - 1; y++) {
      for (let x = 0; x < w; x++) {
        if (x === rx) continue;
        vCands.push([x, y]);
      }
    }
    for (const [x, y] of random.shuffle(vCands)) {
      if (g.maskAt(x, y) !== P_NONE && g.maskAt(x, y + 1) !== P_NONE && random.next() < 0.45) {
        g.tryAddV(x, y);
      }
    }

    if (!g.allValid()) return undefined;

    // 6. Place all cave exits: first onto every E-only dead-end (P_E requires a cave!),
    //    then onto W-only dead-ends (mountainPathW_cave / mountainDeadEndW_caveEmpty)
    //    and isolated pockets (mountainCave_empty).
    const eDeadEnds: Pos[] = [];
    const wDeadEnds: Pos[] = [];
    const emptyPockets: Pos[] = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = (y << 4) | x;
        if (g.pinned.has(p)) continue;
        const m = g.maskAt(x, y);
        if (m === P_E) eDeadEnds.push(p);
        else if (m === P_W) wDeadEnds.push(p);
        else if (m === P_NONE) emptyPockets.push(p);
      }
    }
    if (eDeadEnds.length > caves.length) return undefined;

    const shuffledCaves = random.shuffle([...caves]);
    let ci = 0;
    for (const p of eDeadEnds) {
      g.pinned.set(p, ms.mountainPathE_cave);
      placed.push({origPos: shuffledCaves[ci][0], origType: 'cave', newPos: p, newType: 'cave'});
      ci++;
    }
    // Distribute remaining caves across W dead-ends, reserving isolated pockets
    // (`mountainCave_empty` and split `mountainDeadEndW_caveEmpty`, whose cave
    // pocket is walled off from its west edge) strictly for exits belonging to
    // a multi-exit cave group (never a 1-exit branch like Shyron!).
    const inCaveGroup = new Set(this.caveGroups.flat());
    const floatEastPos = rx + 1; // (rx + 1, 0) must keep a connected west edge to reach mountainFloatingIsland!
    const wSlots: Array<{p: Pos; scr: Metascreen}> = random.shuffle(wDeadEnds).map(p => ({
      p,
      scr: ms.mountainPathW_cave,
    }));
    const pocketSlots: Array<{p: Pos; scr: Metascreen}> = [
      ...random.shuffle(emptyPockets).slice(0, 2).map(p => ({p, scr: ms.mountainCave_empty})),
    ];
    // Optionally convert 1 non-floatEast W dead-end into a split `mountainDeadEndW_caveEmpty` pocket.
    const splitCandIdx = wSlots.findIndex(s => s.p !== floatEastPos);
    if (splitCandIdx >= 0 && random.next() < 0.5) {
      const [splitSlot] = wSlots.splice(splitCandIdx, 1);
      pocketSlots.push({p: splitSlot.p, scr: ms.mountainDeadEndW_caveEmpty});
      random.shuffle(pocketSlots);
    }
    // Place single-exit caves first so they always get connected W dead-end ledges.
    const remaining = shuffledCaves.slice(ci);
    remaining.sort((a, b) =>
      Number(inCaveGroup.has(`${this.loc.id}:${a[0]}`)) -
      Number(inCaveGroup.has(`${this.loc.id}:${b[0]}`)),
    );
    for (const ex of remaining) {
      const canUsePocket = inCaveGroup.has(`${this.loc.id}:${ex[0]}`);
      const slot = (canUsePocket && pocketSlots.length && (random.next() < 0.35 || !wSlots.length))
        ? pocketSlots.pop()
        : wSlots.pop();
      if (!slot) return undefined;
      g.pinned.set(slot.p, slot.scr);
      placed.push({origPos: ex[0], origType: 'cave', newPos: slot.p, newType: 'cave'});
    }

    // 7. Verify full mountain + verified-cave-network reachability from Goa Valley entrance
    //    for EVERY non-empty screen INCLUDING `mountainFloatingIsland` (via its east edge
    //    from (rx + 1, 0)). Note: `mountainDeadEndW_caveEmpty` has a cliff separating its
    //    west edge from its cave pocket, so `canWalkH` returns false on it!
    const origToNew = new Map<string, string>();
    for (const pe of placed) origToNew.set(`${this.loc.id}:${pe.origPos}`, `${this.loc.id}:${pe.newPos}`);
    const mappedGroups = this.caveGroups.map(grp => grp.map(k => origToNew.get(k)).filter((x): x is string => !!x));
    const startPe = placed.find(p => p.newType === 'edge:right');
    if (startPe) {
      const startKey = `${this.loc.id}:${startPe.newPos}`;
      const requiredKeys: string[] = [];
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const p = (y << 4) | x;
          const scr = g.pinned.get(p);
          if (scr === ms.mountainRiver) continue;
          if (scr || g.maskAt(x, y) !== P_NONE) {
            requiredKeys.push(`${this.loc.id}:${p}`);
          }
        }
      }
      const ok = isMountainReachable(
        g,
        startKey,
        requiredKeys,
        mappedGroups,
        () => [this.loc.id],
        (_locId, x, y) => g.pinned.get((y << 4) | x) !== ms.mountainDeadEndW_caveEmpty,
        (_locId, x, y) => {
          if (g.vEdge[y][x]) return true;
          const top = g.pinned.get((y << 4) | x);
          const bot = g.pinned.get(((y + 1) << 4) | x);
          return (top?.data.edges?.[2] === 'l' && bot?.data.edges?.[0] === 'l');
        },
      );
      if (!ok) return undefined;
    }

    // 8. Materialize Metalocation.
    const meta = new Metalocation(this.loc.id, ts, h, w);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = (y << 4) | x;
        const scr = g.pinned.get(p) ?? g.screenForMask(ts, g.maskAt(x, y), random);
        if (!scr) return undefined;
        meta.set(p, scr);
      }
    }
    this.placedExits = placed;
    return meta;
  }
}

/**
 * Seamless-pair mountain shuffler for Mt. Sabre West ($20 Lower + $21 Upper, 6x5).
 * Builds a vertical ice-slope spine with the bridge-over-slope seamless pair at (sx, by),
 * horizontal ledges + switchbacks on both Lower and Upper elevations, and places all
 * 5 Lower + 3 Upper exits cleanly while keeping $20 and $21 synced.
 */
export class MtSabreWestShuffle implements MazeShuffle {
  private readonly origLower: Metalocation;
  private readonly origUpper: Metalocation;
  private readonly caveGroups: string[][];
  meta: Metalocation | undefined;
  private metaUpper: Metalocation | undefined;
  private placedLower: PlacedExit[] = [];
  private placedUpper: PlacedExit[] = [];
  private seamlessPos: Pos = 0x22;
  private lastRandom: Random = new Random(1);
  attempt = 0;
  readonly maxAttempts = 400;

  constructor(readonly locLower: Location, readonly locUpper: Location) {
    this.origLower = locLower.meta;
    this.origUpper = locUpper.meta;
    this.caveGroups = computeCaveGroups([locLower, locUpper]);
  }

  toString(): string {
    return `MtSabreWestShuffle(${this.locLower}, ${this.locUpper}): ${this.attempt}/${this.maxAttempts}`;
  }

  shuffle(random: Random): void {
    this.lastRandom = random;
    this.meta = undefined;
    this.metaUpper = undefined;
    for (this.attempt = 1; this.attempt <= this.maxAttempts; this.attempt++) {
      const built = this.tryBuild(random);
      if (built) {
        [this.meta, this.metaUpper] = built;
        return;
      }
    }
    throw new Error(`MtSabreWestShuffle failed after ${this.maxAttempts} attempts`);
  }

  finish(): void {
    const lower = this.meta;
    const upper = this.metaUpper;
    if (!lower || !upper) return;

    const origLowerExits = new Map<string, readonly [number, ConnectionType]>();
    for (const [pos, type, dest] of this.origLower.exits()) {
      if (!type.startsWith('seamless')) origLowerExits.set(`${pos}:${type}`, dest);
    }
    const origUpperExits = new Map<string, readonly [number, ConnectionType]>();
    for (const [pos, type, dest] of this.origUpper.exits()) {
      if (!type.startsWith('seamless')) origUpperExits.set(`${pos}:${type}`, dest);
    }

    for (const pe of this.placedLower) {
      const dest = origLowerExits.get(`${pe.origPos}:${pe.origType}`);
      if (dest) lower.setExitOneWay(pe.newPos, pe.newType, dest);
    }
    for (const pe of this.placedUpper) {
      const dest = origUpperExits.get(`${pe.origPos}:${pe.origType}`);
      if (dest) upper.setExitOneWay(pe.newPos, pe.newType, dest);
    }
    lower.setExitOneWay(this.seamlessPos, 'seamless:up', [(upper.id << 8) | this.seamlessPos, 'seamless:down']);
    upper.setExitOneWay(this.seamlessPos, 'seamless:down', [(lower.id << 8) | this.seamlessPos, 'seamless:up']);

    lower.freeFlags = new Set(this.origLower.freeFlags);
    upper.freeFlags = new Set(this.origUpper.freeFlags);

    transferMountainSpawnsWithChests(this.locLower, this.origLower, lower, this.lastRandom, [2, 4]);
    transferMountainSpawnsWithChests(this.locUpper, this.origUpper, upper, this.lastRandom, [0, 1]);
    // Keep Lower/Upper chests & NPCs on screens belonging to their own elevation layer
    // (Lower = rows 2..4, Upper = rows 0..1) so they never land on the unreachable half.
    const snapLayerSpawns = (loc: Location, meta: Metalocation, yMin: number, yMax: number, fallbackPos: Pos) => {
      const effects = meta.tileset.tileset.effects().effects;
      for (const sp of loc.spawns) {
        if (!sp.used || sp.isMonster() || sp.isWall() || sp.isTrigger() || sp.isBoss()) continue;
        const sy = sp.screen >>> 4;
        if (sy >= yMin && sy <= yMax) continue;
        // Move to a walkable tile on fallbackPos (guaranteed reachable in this layer).
        const raw = loc.rom.screens.getScreen(meta.get(fallbackPos).sid);
        let placedTile = false;
        for (let ty = 4; ty <= 11 && !placedTile; ty++) {
          for (let tx = 4; tx <= 11 && !placedTile; tx++) {
            if ((effects[raw.tiles[(ty << 4) | tx]] & 0x06) === 0) {
              sp.screen = fallbackPos;
              sp.tile = (ty << 4) | tx;
              placedTile = true;
            }
          }
        }
      }
    };
    if (this.placedLower.length) snapLayerSpawns(this.locLower, lower, 2, 4, this.placedLower[0].newPos);
    if (this.placedUpper.length) snapLayerSpawns(this.locUpper, upper, 0, 1, this.placedUpper[0].newPos);

    for (const pe of this.placedLower) {
      const dest = origLowerExits.get(`${pe.origPos}:${pe.origType}`);
      if (!dest) continue;
      const [destLocPos, destType] = dest;
      const destLoc = this.locLower.rom.locations[destLocPos >>> 8];
      destLoc.meta.setExitOneWay(destLocPos & 0xff, destType, [(lower.id << 8) | pe.newPos, pe.newType]);
    }
    for (const pe of this.placedUpper) {
      const dest = origUpperExits.get(`${pe.origPos}:${pe.origType}`);
      if (!dest) continue;
      const [destLocPos, destType] = dest;
      const destLoc = this.locUpper.rom.locations[destLocPos >>> 8];
      destLoc.meta.setExitOneWay(destLocPos & 0xff, destType, [(upper.id << 8) | pe.newPos, pe.newType]);
    }

    this.locLower.meta = lower;
    this.locUpper.meta = upper;
  }

  private tryBuild(random: Random): [Metalocation, Metalocation] | undefined {
    const ts = this.origLower.tileset;
    const ms = this.locLower.rom.metascreens;
    const w = this.origLower.width;  // 6
    const h = this.origLower.height; // 5
    const g = new MountainGrid(w, h);
    const placedLower: PlacedExit[] = [];
    const placedUpper: PlacedExit[] = [];

    // 1. Vertical ice-slope spine at sx in {2, 3}, seamless bridge-over-slope at by = 2.
    //    (sx, 1) -> (sx, 2) underBridge -> (sx, 3) slopeNS is a long Flight/slide-only slope,
    //    while (sx, 3) slopeNS -> (sx, 4) slopeN is an 8-tile Rabbit/Speed-climbable slope!
    const sx = random.pick([2, 3]);
    const by = 2;
    const seamlessPos = (by << 4) | sx;

    if (!g.pin(sx, 1, ms.mountainPathE_slopeS)) return undefined;
    if (!g.pin(sx, by, ms.mountainPathWE_bridgeOverSlope)) return undefined;
    if (!g.pin(sx, 3, ms.mountainPathWE_slopeNS)) return undefined;
    if (!g.pin(sx, 4, ms.mountainPathWE_slopeN)) return undefined;

    // 1b. Gating 7-tile Rabbit/Speed-climbable slope on the West side at gx (1 <= gx < sx):
    //     (gx, 2) mountainPathE_slopeS directly above (gx, 3) mountainPathWE_slopeN.
    //     No walkable vertical switchback connects row 3 to row 2, so the bridge ledge
    //     (gx, 2) -> (sx, 2) -> (bridgeEndX, 2) strictly requires Rabbit/Speed/Flight!
    const gx = sx === 2 ? 1 : random.pick([1, 2]);
    if (!g.pin(gx, by, ms.mountainPathE_slopeS)) return undefined;
    if (!g.pin(gx, 3, ms.mountainPathWE_slopeN)) return undefined;

    // 2. Pin Cordel entrance (edge:right) on Lower at (w - 1, 4).
    const lowerRight = [...this.origLower.exits()].find(([, t]) => t === 'edge:right');
    const lowerCaves = [...this.origLower.exits()].filter(([, t]) => t === 'cave');
    const upperCaves = [...this.origUpper.exits()].filter(([, t]) => t === 'cave');

    if (lowerRight) {
      g.extE.add((4 << 4) | (w - 1));
      if (!g.pin(w - 1, 4, ms.mountainPathWE)) return undefined;
      placedLower.push({
        origPos: lowerRight[0], origType: 'edge:right',
        newPos: (4 << 4) | (w - 1), newType: 'edge:right',
      });
    }

    // 3. Connect rows 3..4 with a West switchback (westTurnX < gx) and an East switchback
    //    at (w - 2, 3..4) (like vanilla!) so row 4 has a W dead-end and row 3 has a W dead-end.
    const westTurnX = gx === 1 ? 0 : random.pick([0, 1]);
    // Connect row 3 from westTurnX across (gx, 3) and (sx, 3) to w - 1
    for (let x = westTurnX; x < w - 1; x++) g.tryAddH(x, 3);
    // West vertical switchback between row 3 and row 4
    g.tryAddV(westTurnX, 3);
    // Row 4: connect westTurnX across (sx, 4) to sx + 1 (or all the way if sx === 3)
    for (let x = westTurnX; x <= sx; x++) g.tryAddH(x, 4);
    if (sx === 2) {
      // Vanilla-style split on row 4: (3, 4) is a W dead-end, (4, 4) goes up to (4, 3)
      g.tryAddH(4, 4);
      g.tryAddV(4, 3);
    } else {
      // sx === 3: connect (3, 4) -> (4, 4) -> (5, 4) and switchback at (4, 3..4);
      // if westTurnX === 1, add an E dead-end stub at (0, 4) for an extra cave slot.
      g.tryAddH(4, 4);
      g.tryAddV(4, 3);
      if (westTurnX === 1) g.tryAddH(0, 4);
    }

    // Gated bridge ledge on row 2: (gx, 2) -> ... -> (sx, 2) -> (bridgeEndX, 2).
    // Strictly isolated from rows 3..4 except via the 7-tile slope (gx, 3) -> (gx, 2)!
    const bridgeEndX = random.pick(range(sx + 1, w - 1));
    for (let x = gx; x < bridgeEndX; x++) g.tryAddH(x, by);

    // Pin a single-exit Lower cave (not in any multi-exit caveGroup, e.g. Cave 7 / Tornel)
    // onto the gated bridge ledge at (bridgeEndX, 2) so climbing the 7-tile slope is required!
    const inCaveGroup = new Set(this.caveGroups.flat());
    const singleLowerCaves = lowerCaves.filter(c => !inCaveGroup.has(`${this.locLower.id}:${c[0]}`));
    const gatedCave = singleLowerCaves.length ? random.pick(singleLowerCaves) : undefined;
    if (gatedCave) {
      if (!g.pin(bridgeEndX, by, ms.mountainPathW_cave)) return undefined;
      placedLower.push({
        origPos: gatedCave[0], origType: 'cave',
        newPos: (by << 4) | bridgeEndX, newType: 'cave',
      });
    }

    // Upper elevation (rows 0..1): connect row 1 from (sx, 1) east to w - 1.
    for (let x = sx; x < w - 1; x++) g.tryAddH(x, 1);

    // Add a 3rd short climbable slope (7 tiles: mountainPathE_slopeS -> mountainPathWE_slopeN)
    // on Upper (row 0 -> row 1) at ux in [sx + 1 .. w - 2]!
    const ux = random.pick(range(sx + 1, w - 2));
    if (!g.pin(ux, 0, ms.mountainPathE_slopeS)) return undefined;
    if (!g.pin(ux, 1, ms.mountainPathWE_slopeN)) return undefined;
    for (let x = ux; x < w - 1; x++) g.tryAddH(x, 0);

    if (!g.allValid()) return undefined;

    // 4. Partition available cave slots into Upper (rows 0..1) and Lower (rows 2..4).
    const remainingLowerCaves = gatedCave
      ? lowerCaves.filter(c => c[0] !== gatedCave[0])
      : lowerCaves;
    const collectSlots = (yMin: number, yMax: number) => {
      const eDead: Pos[] = [];
      const wDead: Pos[] = [];
      const pockets: Pos[] = [];
      for (let y = yMin; y <= yMax; y++) {
        for (let x = 0; x < w; x++) {
          const p = (y << 4) | x;
          if (g.pinned.has(p)) continue;
          const m = g.maskAt(x, y);
          if (m === P_E) eDead.push(p);
          else if (m === P_W) wDead.push(p);
          else if (m === P_NONE) pockets.push(p);
        }
      }
      return {eDead, wDead, pockets};
    };

    const assignCaves = (
      caves: Array<readonly [Pos, ConnectionType, readonly [number, ConnectionType]]>,
      yMin: number,
      yMax: number,
      out: PlacedExit[],
      useDeadEndCaveEmpty: boolean,
    ): boolean => {
      const {eDead, wDead, pockets} = collectSlots(yMin, yMax);
      if (eDead.length > caves.length) return false;
      const shuf = random.shuffle([...caves]);
      let i = 0;
      for (const p of eDead) {
        g.pinned.set(p, ms.mountainPathE_cave);
        out.push({origPos: shuf[i][0], origType: 'cave', newPos: p, newType: 'cave'});
        i++;
      }
      const slots: Array<{p: Pos; scr: Metascreen}> = [
        ...random.shuffle(wDead).map((p, idx) => ({
          p,
          scr: (useDeadEndCaveEmpty && idx === 0) ? ms.mountainDeadEndW_caveEmpty : ms.mountainPathW_cave,
        })),
        ...random.shuffle(pockets).slice(0, 2).map(p => ({p, scr: ms.mountainCave_empty})),
      ];
      random.shuffle(slots);
      while (i < shuf.length) {
        const s = slots.pop();
        if (!s) return false;
        g.pinned.set(s.p, s.scr);
        out.push({origPos: shuf[i][0], origType: 'cave', newPos: s.p, newType: 'cave'});
        i++;
      }
      return true;
    };

    if (!assignCaves(upperCaves, 0, 1, placedUpper, false)) return undefined;
    if (!assignCaves(remainingLowerCaves, 2, 4, placedLower, false)) return undefined;

    // 5. Verify full Lower + Upper + cave-network reachability from Cordel entrance!
    const origToNew = new Map<string, string>();
    for (const pe of placedLower) origToNew.set(`${this.locLower.id}:${pe.origPos}`, `${this.locLower.id}:${pe.newPos}`);
    for (const pe of placedUpper) origToNew.set(`${this.locUpper.id}:${pe.origPos}`, `${this.locUpper.id}:${pe.newPos}`);
    const mappedGroups = this.caveGroups.map(grp => grp.map(k => origToNew.get(k)).filter((x): x is string => !!x));
    const startPe = placedLower.find(p => p.newType === 'edge:right');
    if (startPe) {
      const lowerId = this.locLower.id;
      const upperId = this.locUpper.id;
      const startKey = `${lowerId}:${startPe.newPos}`;
      const requiredKeys: string[] = [
        ...placedLower.map(p => `${lowerId}:${p.newPos}`),
        ...placedUpper.map(p => `${upperId}:${p.newPos}`),
      ];
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const p = (y << 4) | x;
          const scr = g.pinned.get(p);
          if (scr === ms.mountainSlope) continue;
          if (scr || g.maskAt(x, y) !== P_NONE) {
            requiredKeys.push(`${y <= 1 ? upperId : lowerId}:${p}`);
          }
        }
      }
      const ok = isMountainReachable(
        g,
        startKey,
        requiredKeys,
        mappedGroups,
        () => [lowerId, upperId],
        (locId, x, y) => {
          const p = (y << 4) | x;
          if (locId === upperId && p === seamlessPos) return false;
          return g.pinned.get(p) !== ms.mountainDeadEndW_caveEmpty;
        },
        (locId, x, y) => {
          if (g.vEdge[y][x]) return true;
          const pTop = (y << 4) | x;
          const pBot = ((y + 1) << 4) | x;
          const sTop = pTop === seamlessPos && locId === upperId ? ms.mountainSlope_underBridge : g.pinned.get(pTop);
          const sBot = pBot === seamlessPos && locId === upperId ? ms.mountainSlope_underBridge : g.pinned.get(pBot);
          if (locId === lowerId && (pTop === seamlessPos || pBot === seamlessPos)) return false;
          return (sTop?.data.edges?.[2] === 's' && sBot?.data.edges?.[0] === 's');
        },
        [[`${lowerId}:${seamlessPos}`, `${upperId}:${seamlessPos}`]],
      );
      if (!ok) return undefined;
    }

    // 6. Materialize identical grids for Lower ($20) and Upper ($21), flipping (sx, by).
    const lower = new Metalocation(this.locLower.id, ts, h, w);
    const upper = new Metalocation(this.locUpper.id, ts, h, w);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = (y << 4) | x;
        const scr = g.pinned.get(p) ?? g.screenForMask(ts, g.maskAt(x, y), random);
        if (!scr) return undefined;
        lower.set(p, scr);
        upper.set(p, p === seamlessPos ? ms.mountainSlope_underBridge : scr);
      }
    }

    this.placedLower = placedLower;
    this.placedUpper = placedUpper;
    this.seamlessPos = seamlessPos;
    return [lower, upper];
  }
}

/**
 * Split-pair mountain shuffler for Mt. Sabre North ($28 Main + $29 Middle, 8x8).
 * Builds a vertical ice-slope spine topped by the Kelbesque summit arena gate
 * and Cave 9 slope-top cave, flips (sx, by) between underBridge ($28) and
 * bridgeOverSlope ($29), places Nadare Inn, Cave 1 gate, Cordel exit, and all
 * Main + Middle caves on randomized horizontal ledges.
 */
export class MtSabreNorthShuffle implements MazeShuffle {
  private readonly origMain: Metalocation;
  private readonly origMiddle: Metalocation;
  private readonly caveGroups: string[][];
  meta: Metalocation | undefined;
  private metaMiddle: Metalocation | undefined;
  private placedMain: PlacedExit[] = [];
  private placedMiddle: PlacedExit[] = [];
  private lastRandom: Random = new Random(1);
  attempt = 0;
  readonly maxAttempts = 400;

  constructor(readonly locMain: Location, readonly locMiddle: Location) {
    this.origMain = locMain.meta;
    this.origMiddle = locMiddle.meta;
    this.caveGroups = computeCaveGroups([locMain, locMiddle]);
  }

  toString(): string {
    return `MtSabreNorthShuffle(${this.locMain}, ${this.locMiddle}): ${this.attempt}/${this.maxAttempts}`;
  }

  shuffle(random: Random): void {
    this.lastRandom = random;
    this.meta = undefined;
    this.metaMiddle = undefined;
    for (this.attempt = 1; this.attempt <= this.maxAttempts; this.attempt++) {
      const built = this.tryBuild(random);
      if (built) {
        [this.meta, this.metaMiddle] = built;
        return;
      }
    }
    throw new Error(`MtSabreNorthShuffle failed after ${this.maxAttempts} attempts`);
  }

  finish(): void {
    const main = this.meta;
    const middle = this.metaMiddle;
    if (!main || !middle) return;

    const origMainExits = new Map<string, readonly [number, ConnectionType]>();
    for (const [pos, type, dest] of this.origMain.exits()) {
      origMainExits.set(`${pos}:${type}`, dest);
    }
    const origMiddleExits = new Map<string, readonly [number, ConnectionType]>();
    for (const [pos, type, dest] of this.origMiddle.exits()) {
      origMiddleExits.set(`${pos}:${type}`, dest);
    }

    for (const pe of this.placedMain) {
      const dest = origMainExits.get(`${pe.origPos}:${pe.origType}`);
      if (dest) main.setExitOneWay(pe.newPos, pe.newType, dest);
    }
    for (const pe of this.placedMiddle) {
      const dest = origMiddleExits.get(`${pe.origPos}:${pe.origType}`);
      if (dest) middle.setExitOneWay(pe.newPos, pe.newType, dest);
    }

    main.freeFlags = new Set(this.origMain.freeFlags);
    middle.freeFlags = new Set(this.origMiddle.freeFlags);
    for (const pe of this.placedMain) {
      const f = this.origMain.customFlags.get(pe.origPos);
      if (f) main.customFlags.set(pe.newPos, f);
    }
    for (const m of [main, middle]) {
      for (const pos of m.allPos()) {
        if (m.get(pos).flag === 'custom:true' && !m.customFlags.has(pos)) {
          m.customFlags.set(pos, this.locMain.rom.flags.AlwaysTrue);
        }
      }
    }

    main.transferSpawns(this.origMain, this.lastRandom);
    middle.transferSpawns(this.origMiddle, this.lastRandom);

    for (const pe of this.placedMain) {
      const dest = origMainExits.get(`${pe.origPos}:${pe.origType}`);
      if (!dest) continue;
      const [destLocPos, destType] = dest;
      const destLoc = this.locMain.rom.locations[destLocPos >>> 8];
      destLoc.meta.setExitOneWay(destLocPos & 0xff, destType, [(main.id << 8) | pe.newPos, pe.newType]);
    }
    for (const pe of this.placedMiddle) {
      const dest = origMiddleExits.get(`${pe.origPos}:${pe.origType}`);
      if (!dest) continue;
      const [destLocPos, destType] = dest;
      const destLoc = this.locMiddle.rom.locations[destLocPos >>> 8];
      destLoc.meta.setExitOneWay(destLocPos & 0xff, destType, [(middle.id << 8) | pe.newPos, pe.newType]);
    }

    this.locMain.meta = main;
    this.locMiddle.meta = middle;
  }

  private tryBuild(random: Random): [Metalocation, Metalocation] | undefined {
    const ts = this.origMain.tileset;
    const ms = this.locMain.rom.metascreens;
    const w = this.origMain.width;  // 8
    const h = this.origMain.height; // 8
    const g = new MountainGrid(w, h);
    const placedMain: PlacedExit[] = [];
    const placedMiddle: PlacedExit[] = [];

    // 1. Vertical ice-slope spine at sx in {3, 4}, bridge row by in {3, 4}.
    //    (sx, 5) uses mountainPathWE_slopeNS so (sx, 5) -> (sx, 6) is an 8-tile
    //    Rabbit/Speed-climbable slope at the bottom of the long slide!
    const sx = random.pick([3, 4]);
    const by = random.pick([3, 4]);
    const bridgePos = (by << 4) | sx;

    if (!g.pin(sx, 0, ms.mountainArena_gate)) return undefined;
    if (!g.pin(sx, 1, ms.mountainPathN_slopeS_cave)) return undefined;
    if (!g.pin(sx, 2, ms.mountainPathWE_slopeNS)) return undefined;
    if (by === 4 && !g.pin(sx, 3, ms.mountainSlope)) return undefined;
    if (!g.pin(sx, by, ms.mountainPathWE_bridgeOverSlope)) return undefined;
    if (by === 3 && !g.pin(sx, 4, ms.mountainSlope)) return undefined;
    if (!g.pin(sx, 5, ms.mountainPathWE_slopeNS)) return undefined;
    if (!g.pin(sx, 6, ms.mountainPathWE_slopeN)) return undefined;

    // 1b. Add two additional 7-tile Rabbit/Speed-climbable slopes (mountainPathE_slopeS
    //     directly above mountainPathWE_slopeN):
    //     - One on Main (East side, row 1 -> row 2) at ex in [sx + 1 .. w - 2]
    //     - One on Middle (West side, row 3 -> row 4 or 4 -> 5) at wx in [1 .. sx - 1]
    const ex = random.pick(range(sx + 1, w - 2));
    if (!g.pin(ex, 1, ms.mountainPathE_slopeS)) return undefined;
    if (!g.pin(ex, 2, ms.mountainPathWE_slopeN)) return undefined;
    const wx = random.pick(range(1, sx - 1));
    const wy = random.pick([3, 4]);
    if (!g.pin(wx, wy, ms.mountainPathE_slopeS)) return undefined;
    if (!g.pin(wx, wy + 1, ms.mountainPathWE_slopeN)) return undefined;

    // Classify origMain exits
    let summitGate: Pos | undefined;
    let slopeTopCave: Pos | undefined;
    let cave1Gate: Pos | undefined;
    let nadareDoor: Pos | undefined;
    let bottomExit: Pos | undefined;
    const mainCaves: Pos[] = [];
    for (const [pos, type] of this.origMain.exits()) {
      const scr = this.origMain.get(pos);
      if (scr === ms.mountainArena_gate) summitGate = pos;
      else if (scr === ms.mountainPathN_slopeS_cave) slopeTopCave = pos;
      else if (scr === ms.mountainPathE_gate) cave1Gate = pos;
      else if (type === 'door') nadareDoor = pos;
      else if (type === 'edge:bottom') bottomExit = pos;
      else if (type === 'cave') mainCaves.push(pos);
    }
    const middleCaves = [...this.origMiddle.exits()]
      .filter(([, t]) => t === 'cave')
      .map(([p]) => p);

    if (summitGate != null) {
      placedMain.push({origPos: summitGate, origType: 'gate', newPos: sx, newType: 'gate'});
    }
    if (slopeTopCave != null) {
      placedMain.push({origPos: slopeTopCave, origType: 'cave', newPos: 0x10 | sx, newType: 'cave'});
    }

    // 2. Pin bottom exit (Cordel) on row 7 (x in sx+2 .. w-1), Nadare Inn on row 6 (x = sx+1),
    //    and Cave 1 gate on row 6 (x < sx).
    if (bottomExit != null) {
      const bx = random.pick(range(sx + 2, w - 1));
      g.extS.add((7 << 4) | bx);
      if (!g.pin(bx, 7, ms.mountainPathWS)) return undefined;
      placedMain.push({origPos: bottomExit, origType: 'edge:bottom', newPos: (7 << 4) | bx, newType: 'edge:bottom'});
      // Connect row 7 left to sx+1, then up to row 6
      for (let x = sx + 1; x < bx; x++) g.tryAddH(x, 7);
      g.tryAddV(sx + 1, 6);
    }

    if (nadareDoor != null) {
      const nx = sx + 2 < w ? sx + 2 : sx + 1;
      if (!g.pin(nx, 6, ms.mountainPathWE_inn)) return undefined;
      placedMain.push({origPos: nadareDoor, origType: 'door', newPos: (6 << 4) | nx, newType: 'door'});
      for (let x = sx; x < nx; x++) g.tryAddH(x, 6);
    }

    if (cave1Gate != null) {
      const gx = random.pick(range(1, sx - 1));
      if (!g.pin(gx, 6, ms.mountainPathE_gate)) return undefined;
      placedMain.push({origPos: cave1Gate, origType: 'gate', newPos: (6 << 4) | gx, newType: 'gate'});
      for (let x = gx; x < sx; x++) g.tryAddH(x, 6);
    }

    // 3. Grow Middle ledges (rows by and by+1 on both West & East of bridgePos)
    //    and Upper Main ledges (row 2 on both West & East of mountainPathWE_slopeNS).
    for (const row of [2, by]) {
      const westLen = 1 + random.nextInt(sx);
      for (let x = sx - 1; x >= Math.max(0, sx - westLen); x--) g.tryAddH(x, row);
      const eastLen = 1 + random.nextInt(w - 1 - sx);
      for (let x = sx; x < Math.min(w - 1, sx + eastLen); x++) g.tryAddH(x, row);
    }
    // Add extra horizontal ledges on rows 3..5 for the 5 Middle caves
    for (const row of [3, 4, 5]) {
      if (row === by) continue;
      if (sx >= 2) g.tryAddH(random.nextInt(sx - 1), row);
      if (sx + 2 < w) g.tryAddH(sx + 1 + random.nextInt(w - 2 - sx), row);
    }

    // Add randomized vertical switchbacks between adjacent ledges.
    for (let y = 2; y < 5; y++) {
      for (let x = 0; x < w; x++) {
        if (x === sx) continue;
        if (g.maskAt(x, y) !== P_NONE && g.maskAt(x, y + 1) !== P_NONE && random.next() < 0.35) {
          g.tryAddV(x, y);
        }
      }
    }

    if (!g.allValid()) return undefined;

    // 4. Assign Main caves (rows 2) and Middle caves (rows 3..5).
    const assignRowCaves = (
      caves: Pos[],
      yMin: number,
      yMax: number,
      out: PlacedExit[],
    ): boolean => {
      const eDead: Pos[] = [];
      const wDead: Pos[] = [];
      const pockets: Pos[] = [];
      for (let y = yMin; y <= yMax; y++) {
        for (let x = 0; x < w; x++) {
          const p = (y << 4) | x;
          if (g.pinned.has(p)) continue;
          const m = g.maskAt(x, y);
          if (m === P_E) eDead.push(p);
          else if (m === P_W) wDead.push(p);
          else if (m === P_NONE) pockets.push(p);
        }
      }
      if (eDead.length > caves.length) return false;
      const shuf = random.shuffle([...caves]);
      let i = 0;
      for (const p of eDead) {
        g.pinned.set(p, ms.mountainPathE_cave);
        out.push({origPos: shuf[i], origType: 'cave', newPos: p, newType: 'cave'});
        i++;
      }
      const slots: Array<{p: Pos; scr: Metascreen}> = [
        ...random.shuffle(wDead).map(p => ({p, scr: ms.mountainPathW_cave})),
        ...random.shuffle(pockets).slice(0, 3).map(p => ({p, scr: ms.mountainCave_empty})),
      ];
      random.shuffle(slots);
      while (i < shuf.length) {
        const s = slots.pop();
        if (!s) return false;
        g.pinned.set(s.p, s.scr);
        out.push({origPos: shuf[i], origType: 'cave', newPos: s.p, newType: 'cave'});
        i++;
      }
      return true;
    };

    if (!assignRowCaves(mainCaves, 1, 2, placedMain)) return undefined;
    if (!assignRowCaves(middleCaves, 3, 5, placedMiddle)) return undefined;

    // 5. Verify full Main + Middle + cave-network reachability from Cordel entrance!
    const origToNew = new Map<string, string>();
    for (const pe of placedMain) origToNew.set(`${this.locMain.id}:${pe.origPos}`, `${this.locMain.id}:${pe.newPos}`);
    for (const pe of placedMiddle) origToNew.set(`${this.locMiddle.id}:${pe.origPos}`, `${this.locMiddle.id}:${pe.newPos}`);
    const mappedGroups = this.caveGroups.map(grp => grp.map(k => origToNew.get(k)).filter((x): x is string => !!x));
    const startPe = placedMain.find(p => p.newType === 'edge:bottom');
    if (startPe) {
      const mainId = this.locMain.id;
      const midId = this.locMiddle.id;
      const startKey = `${mainId}:${startPe.newPos}`;
      const requiredKeys = [
        ...placedMain.map(p => `${mainId}:${p.newPos}`),
        ...placedMiddle.map(p => `${midId}:${p.newPos}`),
      ];
      const ok = isMountainReachable(
        g,
        startKey,
        requiredKeys,
        mappedGroups,
        () => [mainId, midId],
        (locId, x, y) => !(locId === mainId && ((y << 4) | x) === bridgePos),
        (locId, x, y) => {
          if (g.vEdge[y][x]) return true;
          const pTop = (y << 4) | x;
          const pBot = ((y + 1) << 4) | x;
          const sTop = pTop === bridgePos && locId === mainId ? ms.mountainSlope_underBridge : g.pinned.get(pTop);
          const sBot = pBot === bridgePos && locId === mainId ? ms.mountainSlope_underBridge : g.pinned.get(pBot);
          if (locId === midId && (pTop === bridgePos || pBot === bridgePos)) return false;
          if (sTop?.data.edges?.[2] === 'l' && sBot?.data.edges?.[0] === 'l') return true;
          return (sTop?.data.edges?.[2] === 's' && sBot?.data.edges?.[0] === 's');
        },
      );
      if (!ok) return undefined;
    }

    // 6. Materialize identical 8x8 grids for Main ($28) and Middle ($29),
    //    with (sx, by) = underBridge on Main and bridgeOverSlope on Middle.
    const main = new Metalocation(this.locMain.id, ts, h, w);
    const middle = new Metalocation(this.locMiddle.id, ts, h, w);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = (y << 4) | x;
        const scr = g.pinned.get(p) ?? g.screenForMask(ts, g.maskAt(x, y), random);
        if (!scr) return undefined;
        main.set(p, p === bridgePos ? ms.mountainSlope_underBridge : scr);
        middle.set(p, scr);
      }
    }

    this.placedMain = placedMain;
    this.placedMiddle = placedMiddle;
    return [main, middle];
  }
}
