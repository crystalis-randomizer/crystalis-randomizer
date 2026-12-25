import {Location} from '../rom/location';
import {Metalocation, Pos} from '../rom/metalocation';
import {Metascreen} from '../rom/metascreen';
import {ConnectionType} from '../rom/metascreendata';
import {Metatileset} from '../rom/metatileset';
import {Random} from '../random';
import {MazeShuffle} from './maze';

// 4-bit corner bitmask for a screen:
//   bit 3 (8) = NW, bit 2 (4) = NE, bit 1 (2) = SW, bit 0 (1) = SE
//   0 = Mountain (M), 1 = Open (O)
const MASK_MMMM = 0b0000;
const MASK_MMMO = 0b0001; // cornerNW ("  >v")
const MASK_MMOM = 0b0010; // cornerNE (" v< ")
const MASK_MMOO = 0b0011; // boundaryN (" vov")
const MASK_MOMM = 0b0100; // cornerSW (">  ^")
const MASK_MOMO = 0b0101; // boundaryW ("> >o")
const MASK_MOOM = 0b0110; // saddle NW+SE mountain (forbidden)
const MASK_MOOO = 0b0111; // bendNW (">voo")
const MASK_OMMM = 0b1000; // cornerSE ("<^  ")
const MASK_OMMO = 0b1001; // saddle NE+SW mountain (forbidden)
const MASK_OMOM = 0b1010; // boundaryE ("<o< ")
const MASK_OMOO = 0b1011; // bendNE ("<oov")
const MASK_OOMM = 0b1100; // boundaryS ("o^ ^")
const MASK_OOMO = 0b1101; // bendWS ("o^>o")
const MASK_OOOM = 0b1110; // bendSE ("oo<^")
const MASK_OOOO = 0b1111; // open ("oooo")

function isSaddle(mask: number): boolean {
  return mask === MASK_MOOM || mask === MASK_OMMO;
}

function hasScreen(ts: Metatileset, s: Metascreen): boolean {
  return ts.getMetascreens(s.sid).includes(s);
}

interface PlacedExit {
  origPos: Pos;
  origType: ConnectionType;
  newPos: Pos;
  newType: ConnectionType;
  origSide?: 'N' | 'S';
}

/**
 * Corner-lattice mountain-encroachment shuffler for overworld maps
 * (grass, river, and desert metatilesets).
 */
/**
 * Finds all walkably-reachable interior foliage-clump tiles (flowers or tall grass,
 * `eff & 0x40`) across `meta` starting from `seedPositions` (exits on the target
 * reachable partition). Prefers tiles surrounded on all 8 neighbors by `eff & 0x40`
 * (deepest center of a clump), falling back to 4 cardinal `eff & 0x40` neighbors.
 */
function findReachableFoliageClumps(
  rom: Location['rom'],
  meta: Metalocation,
  seedPositions: readonly Pos[],
  allowedScreens?: ReadonlySet<Pos>,
  singleScreenOnly = false,
): Array<{pos: Pos; tile: number; score: number; compId: number}> {
  const eff = meta.tileset.tileset.effects().effects;
  const rawCache = new Map<Pos, readonly number[]>();
  const tilesAt = (pos: Pos): readonly number[] => {
    let t = rawCache.get(pos);
    if (!t) {
      t = rom.screens.getScreen(meta.get(pos).sid).tiles;
      rawCache.set(pos, t);
    }
    return t;
  };
  const isWalk = (pos: Pos, tile: number): boolean => (eff[tilesAt(pos)[tile]] & 0x06) === 0;
  const isFoliage = (pos: Pos, tile: number): boolean => {
    const e = eff[tilesAt(pos)[tile]];
    return (e & 0x06) === 0 && (e & 0x40) !== 0;
  };

  // Multi-screen tile-level BFS across walkable tiles.
  const visited = new Set<number>();
  const q: number[] = [];
  const push = (pos: Pos, tile: number) => {
    if (allowedScreens && !allowedScreens.has(pos)) return;
    if (!isWalk(pos, tile)) return;
    const key = (pos << 8) | tile;
    if (!visited.has(key)) {
      visited.add(key);
      q.push(key);
    }
  };

  for (const pos of seedPositions) {
    if (allowedScreens && !allowedScreens.has(pos)) continue;
    const scr = meta.get(pos);
    let seeded = false;
    for (const ex of scr.data.exits ?? []) {
      if (ex.type.startsWith('seamless')) continue;
      const ent = ex.entrance;
      if (ent != null) {
        const ty = Math.min(14, (ent >>> 12) & 0xf);
        const tx = (ent >>> 4) & 0xf;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const ny = ty + dy;
            const nx = tx + dx;
            if (ny >= 0 && ny < 15 && nx >= 0 && nx < 16 && isWalk(pos, (ny << 4) | nx)) {
              push(pos, (ny << 4) | nx);
              seeded = true;
            }
          }
        }
      }
    }
    if (!seeded) {
      for (let ty = 3; ty <= 11 && !seeded; ty++) {
        for (let tx = 3; tx <= 12 && !seeded; tx++) {
          if (isWalk(pos, (ty << 4) | tx)) {
            push(pos, (ty << 4) | tx);
            seeded = true;
          }
        }
      }
    }
  }

  while (q.length) {
    const key = q.pop()!;
    const pos = key >>> 8;
    const tile = key & 0xff;
    const sx = pos & 0xf;
    const sy = pos >>> 4;
    const tx = tile & 0xf;
    const ty = tile >>> 4;
    // 4 cardinal steps (crossing screen boundaries cleanly)
    if (tx > 0) push(pos, tile - 1);
    else if (sx > 0) push((sy << 4) | (sx - 1), (ty << 4) | 15);
    if (tx < 15) push(pos, tile + 1);
    else if (sx + 1 < meta.width) push((sy << 4) | (sx + 1), (ty << 4) | 0);
    if (ty > 0) push(pos, tile - 16);
    else if (sy > 0) push(((sy - 1) << 4) | sx, (14 << 4) | tx);
    if (ty < 14) push(pos, tile + 16);
    else if (sy + 1 < meta.height) push(((sy + 1) << 4) | sx, tx);
  }

  // Map each foliage tile to its multi-screen connected component so we can
  // distinguish self-contained single-screen clumps from multi-screen meadows.
  const tileComp = new Map<number, number>();
  const compSingleScreen = new Map<number, boolean>();
  let nextComp = 0;
  const getComp = (startKey: number): {id: number; singleScreen: boolean} => {
    const existing = tileComp.get(startKey);
    if (existing != null) {
      return {id: existing, singleScreen: compSingleScreen.get(existing)!};
    }
    const id = nextComp++;
    const cq = [startKey];
    tileComp.set(startKey, id);
    const screens = new Set<Pos>();
    while (cq.length) {
      const k = cq.pop()!;
      const p = k >>> 8;
      const t = k & 0xff;
      screens.add(p);
      const sx = p & 0xf;
      const sy = p >>> 4;
      const tx = t & 0xf;
      const ty = t >>> 4;
      const tryPush = (np: Pos, nt: number) => {
        const nk = (np << 8) | nt;
        if (!tileComp.has(nk) && isFoliage(np, nt)) {
          tileComp.set(nk, id);
          cq.push(nk);
        }
      };
      if (tx > 0) tryPush(p, t - 1);
      else if (sx > 0) tryPush((sy << 4) | (sx - 1), (ty << 4) | 15);
      if (tx < 15) tryPush(p, t + 1);
      else if (sx + 1 < meta.width) tryPush((sy << 4) | (sx + 1), (ty << 4) | 0);
      if (ty > 0) tryPush(p, t - 16);
      else if (sy > 0) tryPush(((sy - 1) << 4) | sx, (14 << 4) | tx);
      if (ty < 14) tryPush(p, t + 16);
      else if (sy + 1 < meta.height) tryPush(((sy + 1) << 4) | sx, tx);
    }
    const singleScreen = screens.size === 1;
    compSingleScreen.set(id, singleScreen);
    return {id, singleScreen};
  };

  const results: Array<{pos: Pos; tile: number; score: number; compId: number}> = [];
  for (const key of visited) {
    const pos = key >>> 8;
    const tile = key & 0xff;
    const tx = tile & 0xf;
    const ty = tile >>> 4;
    if (tx < 1 || tx > 14 || ty < 1 || ty > 13) continue;
    if (!isFoliage(pos, tile)) continue;
    // Require all 4 cardinal neighbors to also be foliage (center of a clump)
    if (!isFoliage(pos, tile - 1) || !isFoliage(pos, tile + 1) ||
        !isFoliage(pos, tile - 16) || !isFoliage(pos, tile + 16)) {
      continue;
    }
    const comp = getComp(key);
    if (singleScreenOnly && !comp.singleScreen) continue;
    // Score by how many diagonal neighbors are also foliage (0..4)
    let diag = 0;
    if (isFoliage(pos, tile - 17)) diag++;
    if (isFoliage(pos, tile - 15)) diag++;
    if (isFoliage(pos, tile + 15)) diag++;
    if (isFoliage(pos, tile + 17)) diag++;
    results.push({pos, tile, score: diag, compId: comp.id});
  }
  return results;
}

/**
 * Relocates any hidden overworld chests (e.g. Kirisa Meadow's flower patch,
 * Cordel Plains' tall grass) into the middle of a walkably-reachable foliage clump.
 */
function placeHiddenOverworldChests(
  loc: Location,
  meta: Metalocation,
  random: Random,
  seedPositions: readonly Pos[],
  allowedScreens?: ReadonlySet<Pos>,
  singleScreenOnly = false,
): void {
  const chests = loc.spawns.filter(sp => sp.used && sp.isChest());
  if (!chests.length) return;
  let cands = findReachableFoliageClumps(loc.rom, meta, seedPositions, allowedScreens, singleScreenOnly);
  if (!cands.length && singleScreenOnly) {
    cands = findReachableFoliageClumps(loc.rom, meta, seedPositions, allowedScreens, false);
  }
  if (!cands.length) return;
  // Group candidates by clump component so each clump has equal weight, and
  // pick a deepest-center tile within the chosen clump.
  const byComp = new Map<number, typeof cands>();
  for (const c of cands) {
    let arr = byComp.get(c.compId);
    if (!arr) byComp.set(c.compId, arr = []);
    arr.push(c);
  }
  const comps = [...byComp.values()];
  const usedScreens = new Set<Pos>();
  for (const sp of chests) {
    const unusedComps = comps.filter(arr => !usedScreens.has(arr[0].pos));
    const clump = random.pick(unusedComps.length ? unusedComps : comps);
    const maxScore = Math.max(...clump.map(c => c.score));
    const best = clump.filter(c => c.score === maxScore);
    const pick = random.pick(best);
    sp.screen = pick.pos;
    sp.tile = pick.tile;
    usedScreens.add(pick.pos);
  }
}

export class OverworldShuffle implements MazeShuffle {
  readonly orig: Metalocation;
  meta: Metalocation | undefined = undefined;
  attempt = 0;
  readonly maxAttempts = 200;

  private placedExits: PlacedExit[] = [];
  private lastRandom!: Random;

  constructor(
    readonly loc: Location,
    private readonly exitTypeOverrides?: ReadonlyMap<string, ConnectionType>,
  ) {
    this.orig = loc.meta;
  }

  get badness(): number {
    return this.attempt / this.maxAttempts;
  }

  toString(): string {
    return `OverworldShuffle(${this.loc}): ${this.attempt}/${this.maxAttempts}`;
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
    throw new Error(`OverworldShuffle(${this.loc}) failed after ${this.maxAttempts} attempts`);
  }

  finish(): void {
    const meta = this.meta;
    if (!meta) return;
    // Snapshot original exits before mutating partnerships.
    const origExits = new Map<string, readonly [number, ConnectionType]>();
    for (const [pos, type, dest] of this.orig.exits()) {
      origExits.set(`${pos}:${type}`, dest);
    }
    // 1. Populate meta's own exits first while this.orig._exits is still intact,
    //    so transferSpawns() can match every moved exit by destination key.
    for (const pe of this.placedExits) {
      const dest = origExits.get(`${pe.origPos}:${pe.origType}`);
      if (!dest) continue;
      meta.setExitOneWay(pe.newPos, pe.newType, dest);
    }
    // 2. Transfer flags: preserve exit-attached custom flags (e.g. closed caves,
    //    windmill) by following each moved exit, and default any other custom:true
    //    cave screens to AlwaysTrue so they stay open.
    meta.freeFlags = new Set(this.orig.freeFlags);
    for (const pe of this.placedExits) {
      const flag = this.orig.customFlags.get(pe.origPos);
      if (flag) meta.customFlags.set(pe.newPos, flag);
    }
    for (const pos of meta.allPos()) {
      const scr = meta.get(pos);
      if (scr.flag === 'custom:true' && !meta.customFlags.has(pos)) {
        meta.customFlags.set(pos, this.loc.rom.flags.AlwaysTrue);
      }
    }
    // 3. Transfer spawns (triggers, windmill objects, chests, NPCs) using both
    //    this.orig._exits and meta._exits.
    meta.transferSpawns(this.orig, this.lastRandom);
    // 3b. Place any hidden overworld chests (e.g. Kirisa Meadow) in the middle of
    //     a walkably-reachable flower/tall-grass clump.
    const exitSeeds = this.placedExits.map(e => e.newPos);
    placeHiddenOverworldChests(this.loc, meta, this.lastRandom, exitSeeds, undefined, true);
    // 4. Update all partner locations (and self-loops from Area Shuffle) to point
    //    back to meta's new exit positions.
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
        if (mapped) meta.setExitOneWay(mapped[0], mapped[1], [(meta.id << 8) | pe.newPos, pe.newType]);
      } else {
        const destLoc = this.loc.rom.locations[destLocId];
        destLoc.meta.setExitOneWay(destLocPos & 0xff, destType, [(meta.id << 8) | pe.newPos, pe.newType]);
      }
    }
    this.loc.meta = meta;
  }

  private tryBuild(random: Random): Metalocation | undefined {
    const ts = this.orig.tileset;
    const ms = this.loc.rom.metascreens;
    const w = this.orig.width;
    const h = this.orig.height;

    // Tiny maps (e.g., 2x3 Kirisa Meadow or 3x2 Sahara Meadow) have very few
    // interior corners; keep their bounding box and let encroachment vary
    // whatever interior corners exist.
    const corners: number[][] = Array.from({length: h + 1}, (_, y) =>
      Array.from({length: w + 1}, (_, x) =>
        (y === 0 || y === h || x === 0 || x === w) ? 0 : 1
      )
    );

    const pinnedCorners = new Set<number>();
    const pinnedScreens = new Map<Pos, Metascreen>();
    const placedExits: PlacedExit[] = [];

    const pinCorner = (cx: number, cy: number, val: number): boolean => {
      const k = (cy << 4) | cx;
      if (pinnedCorners.has(k) && corners[cy][cx] !== val) return false;
      corners[cy][cx] = val;
      pinnedCorners.add(k);
      return true;
    };

    const pinScreenMask = (sx: number, sy: number, mask: number, scr: Metascreen): boolean => {
      const pos = (sy << 4) | sx;
      if (pinnedScreens.has(pos)) return false;
      const nw = (mask >> 3) & 1;
      const ne = (mask >> 2) & 1;
      const sw = (mask >> 1) & 1;
      const se = mask & 1;
      // Check compatibility before mutating.
      const checks: Array<[number, number, number]> = [
        [sx, sy, nw],
        [sx + 1, sy, ne],
        [sx, sy + 1, sw],
        [sx + 1, sy + 1, se],
      ];
      for (const [cx, cy, v] of checks) {
        if (cx < 0 || cx > w || cy < 0 || cy > h) return false;
        const k = (cy << 4) | cx;
        if (pinnedCorners.has(k) && corners[cy][cx] !== v) return false;
        // Outer perimeter must remain mountain (0).
        if ((cx === 0 || cx === w || cy === 0 || cy === h) && v !== 0) return false;
      }
      for (const [cx, cy, v] of checks) pinCorner(cx, cy, v);
      pinnedScreens.set(pos, scr);
      return true;
    };

    const maskAt = (sx: number, sy: number): number =>
      (corners[sy][sx] << 3) |
      (corners[sy][sx + 1] << 2) |
      (corners[sy + 1][sx] << 1) |
      corners[sy + 1][sx + 1];

    // Gather original non-seamless exits (applying any dynamic exit direction overrides).
    const exits: Array<{pos: Pos; type: ConnectionType}> = [];
    const origEdgeType = new Map<string, ConnectionType>();
    for (const [pos, type] of this.orig.exits()) {
      if (type.startsWith('seamless')) continue;
      const targetType = this.exitTypeOverrides?.get(`${pos}:${type}`) ?? type;
      if (targetType !== type) origEdgeType.set(`${pos}:${targetType}`, type);
      exits.push({pos, type: targetType});
    }

    // Detect if original map has special multi-screen / multi-exit landmarks.
    let hasOasisLake = false;
    let windmillOrigPos: Pos | undefined = undefined;
    for (const pos of this.orig.allPos()) {
      const s = this.orig.get(pos);
      if (s === ms.oasisLake) hasOasisLake = true;
      if (s === ms.outsideWindmill) windmillOrigPos = pos;
    }

    // 0. If map has outsideWindmill (Valley of Wind), place it as a vertical
    // northern alcove: outsideWindmill (MMMM) -> [optional valleyBridge (MMMM)]
    // -> exitN (MMOO, acting as the pass mouth into the open basin).
    if (windmillOrigPos != null && hasScreen(ts, ms.outsideWindmill) && h >= 5 && w >= 4) {
      const useBridge = hasScreen(ts, ms.valleyBridge) && h >= 6 && random.next() < 0.7;
      const mouthY = useBridge ? 2 : 1;
      const cols = random.shuffle(range(1, w - 2));
      let placed = false;
      for (const wx of cols) {
        // Pin corners above mouthY as M (0) so outsideWindmill & valleyBridge
        // have MASK_MMMM and exitN at mouthY has MASK_MMOO.
        const savedCorners = corners.map(r => [...r]);
        const savedPinned = new Set(pinnedCorners);
        let ok = true;
        for (let cy = 0; cy <= mouthY; cy++) {
          if (!pinCorner(wx, cy, 0) || !pinCorner(wx + 1, cy, 0)) { ok = false; break; }
        }
        if (ok && (!pinCorner(wx, mouthY + 1, 1) || !pinCorner(wx + 1, mouthY + 1, 1))) {
          ok = false;
        }
        if (ok) {
          const wmPos = wx; // row 0, col wx
          pinnedScreens.set(wmPos, ms.outsideWindmill);
          if (useBridge) {
            pinnedScreens.set((1 << 4) | wx, ms.valleyBridge);
          }
          pinnedScreens.set((mouthY << 4) | wx, ms.exitN);
          // Wire all exits that originally sat on outsideWindmill (cave, door, windmill).
          for (const ex of exits) {
            if (ex.pos === windmillOrigPos) {
              placedExits.push({
                origPos: ex.pos, origType: ex.type,
                newPos: wmPos, newType: ex.type,
              });
            }
          }
          placed = true;
          break;
        }
        for (let ry = 0; ry <= h; ry++) corners[ry] = savedCorners[ry];
        pinnedCorners.clear();
        for (const pk of savedPinned) pinnedCorners.add(pk);
      }
      if (!placed) return undefined;
    }

    // 1. Place border edge exits first so they claim valid perimeter slots.
    const deferredCaves: Array<{pos: Pos; type: ConnectionType}> = [];
    for (const ex of random.shuffle([...exits])) {
      if (windmillOrigPos != null && ex.pos === windmillOrigPos) continue;
      if (ex.type === 'edge:top') {
        const cols = random.shuffle(range(1, w - 2));
        let ok = false;
        // Randomly choose a narrow feature style for ANY north exit:
        // 3-screen constricted choke neck (exitN -> exitS -> exitN),
        // 2-screen valleyBridge -> exitN neck, or plain exitN.
        const style = random.next();
        if (h >= 6 && style < 0.25) {
          for (const x of cols) {
            const savedC = corners.map(r => [...r]);
            const savedP = new Set(pinnedCorners);
            const savedS = new Map(pinnedScreens);
            if (pinScreenMask(x, 0, MASK_MMOO, ms.exitN) &&
                pinScreenMask(x, 1, MASK_OOMM, ms.exitS) &&
                pinScreenMask(x, 2, MASK_MMOO, ms.exitN)) {
              placedExits.push({origPos: ex.pos, origType: ex.type, newPos: x, newType: 'edge:top'});
              ok = true;
              break;
            }
            for (let ry = 0; ry <= h; ry++) corners[ry] = savedC[ry];
            pinnedCorners.clear(); for (const pk of savedP) pinnedCorners.add(pk);
            pinnedScreens.clear(); for (const [k, v] of savedS) pinnedScreens.set(k, v);
          }
        } else if (h >= 5 && hasScreen(ts, ms.valleyBridge) && style < 0.65) {
          for (const x of cols) {
            const savedC = corners.map(r => [...r]);
            const savedP = new Set(pinnedCorners);
            const savedS = new Map(pinnedScreens);
            if (pinScreenMask(x, 0, MASK_MMMM, ms.valleyBridge) &&
                pinScreenMask(x, 1, MASK_MMOO, ms.exitN)) {
              placedExits.push({origPos: ex.pos, origType: ex.type, newPos: x, newType: 'edge:top'});
              ok = true;
              break;
            }
            for (let ry = 0; ry <= h; ry++) corners[ry] = savedC[ry];
            pinnedCorners.clear(); for (const pk of savedP) pinnedCorners.add(pk);
            pinnedScreens.clear(); for (const [k, v] of savedS) pinnedScreens.set(k, v);
          }
        }
        if (!ok) {
          for (const x of cols) {
            if (pinScreenMask(x, 0, MASK_MMOO, ms.exitN)) {
              placedExits.push({origPos: ex.pos, origType: ex.type, newPos: x, newType: 'edge:top'});
              ok = true;
              break;
            }
          }
        }
        if (!ok) return undefined;
      } else if (ex.type === 'edge:bottom') {
        const origScr = this.orig.get(ex.pos);
        const scr = origScr === ms.townExitS ? ms.townExitS : ms.exitS;
        const cols = random.shuffle(range(1, w - 2));
        let ok = false;
        const style = random.next();
        if (scr === ms.exitS && h >= 6 && style < 0.25) {
          for (const x of cols) {
            const savedC = corners.map(r => [...r]);
            const savedP = new Set(pinnedCorners);
            const savedS = new Map(pinnedScreens);
            if (pinScreenMask(x, h - 3, MASK_OOMM, ms.exitS) &&
                pinScreenMask(x, h - 2, MASK_MMOO, ms.exitN) &&
                pinScreenMask(x, h - 1, MASK_OOMM, ms.exitS)) {
              placedExits.push({
                origPos: ex.pos, origType: ex.type,
                newPos: ((h - 1) << 4) | x, newType: 'edge:bottom',
              });
              ok = true;
              break;
            }
            for (let ry = 0; ry <= h; ry++) corners[ry] = savedC[ry];
            pinnedCorners.clear(); for (const pk of savedP) pinnedCorners.add(pk);
            pinnedScreens.clear(); for (const [k, v] of savedS) pinnedScreens.set(k, v);
          }
        } else if (scr === ms.exitS && h >= 5 && hasScreen(ts, ms.valleyBridge) && style < 0.55) {
          for (const x of cols) {
            const savedC = corners.map(r => [...r]);
            const savedP = new Set(pinnedCorners);
            const savedS = new Map(pinnedScreens);
            if (pinScreenMask(x, h - 2, MASK_OOMM, ms.exitS) &&
                pinScreenMask(x, h - 1, MASK_MMMM, ms.valleyBridge)) {
              placedExits.push({
                origPos: ex.pos, origType: ex.type,
                newPos: ((h - 1) << 4) | x, newType: 'edge:bottom',
              });
              ok = true;
              break;
            }
            for (let ry = 0; ry <= h; ry++) corners[ry] = savedC[ry];
            pinnedCorners.clear(); for (const pk of savedP) pinnedCorners.add(pk);
            pinnedScreens.clear(); for (const [k, v] of savedS) pinnedScreens.set(k, v);
          }
        }
        if (!ok) {
          for (const x of cols) {
            if (pinScreenMask(x, h - 1, MASK_OOMM, scr)) {
              placedExits.push({
                origPos: ex.pos, origType: ex.type,
                newPos: ((h - 1) << 4) | x, newType: 'edge:bottom',
              });
              ok = true;
              break;
            }
          }
        }
        if (!ok) return undefined;
      } else if (ex.type === 'edge:right') {
        const rows = random.shuffle(range(1, h - 2));
        let ok = false;
        for (const y of rows) {
          if (pinScreenMask(w - 1, y, MASK_OMOM, ms.exitE)) {
            placedExits.push({
              origPos: ex.pos, origType: ex.type,
              newPos: (y << 4) | (w - 1), newType: 'edge:right',
            });
            ok = true;
            break;
          }
        }
        if (!ok) return undefined;
      } else if (ex.type === 'edge:left') {
        const hasTownExitW = hasScreen(ts, ms.townExitW);
        let ok = false;
        if (hasTownExitW) {
          for (const y of random.shuffle(range(1, h - 2))) {
            if (pinScreenMask(0, y, MASK_MOMO, ms.townExitW)) {
              placedExits.push({
                origPos: ex.pos, origType: ex.type,
                newPos: y << 4, newType: 'edge:left',
              });
              ok = true;
              break;
            }
          }
        }
        if (!ok && hasScreen(ts, ms.exitW_southwest)) {
          // exitW_southwest has edges ">* ^" (MASK_MOMM), sits at bottom-left corner.
          if (pinScreenMask(0, h - 1, MASK_MOMM, ms.exitW_southwest)) {
            placedExits.push({
              origPos: ex.pos, origType: ex.type,
              newPos: (h - 1) << 4, newType: 'edge:left',
            });
            ok = true;
          }
        }
        if (!ok) return undefined;
      } else if (ex.type === 'fortress') {
        if (hasScreen(ts, ms.fortressTownEntrance)) {
          // Goa Valley fortress entrance: north-facing MMOO boundary.
          const cols = random.shuffle(range(1, w - 2));
          let ok = false;
          for (const x of cols) {
            if (pinScreenMask(x, 0, MASK_MMOO, ms.fortressTownEntrance)) {
              placedExits.push({origPos: ex.pos, origType: ex.type, newPos: x, newType: 'fortress'});
              ok = true;
              break;
            }
          }
          if (!ok) return undefined;
        } else if (hasScreen(ts, ms.pyramidEntrance)) {
          // Desert 2 pyramid: interior OOOO screen.
          const pos = this.pickInteriorPin(w, h, MASK_OOOO, ms.pyramidEntrance, pinScreenMask, random);
          if (pos == null) return undefined;
          placedExits.push({origPos: ex.pos, origType: ex.type, newPos: pos, newType: 'fortress'});
        } else {
          return undefined;
        }
      } else if (ex.type === 'stair:down' && hasScreen(ts, ms.cryptEntrance)) {
        const pos = this.pickInteriorPin(w, h, MASK_OOOO, ms.cryptEntrance, pinScreenMask, random);
        if (pos == null) return undefined;
        placedExits.push({origPos: ex.pos, origType: ex.type, newPos: pos, newType: 'stair:down'});
      } else if (ex.type === 'stair:up' && hasScreen(ts, ms.oasisCave) && hasOasisLake) {
        // Place 2-screen vertical pair: oasisLake (OOOO) above oasisCave (OOMO).
        const candidates: Array<[number, number]> = [];
        for (let y = 1; y <= h - 3; y++) {
          for (let x = 1; x <= w - 2; x++) {
            candidates.push([x, y]);
          }
        }
        let ok = false;
        for (const [x, y] of random.shuffle(candidates)) {
          const kLake = (y << 4) | x;
          const kCave = ((y + 1) << 4) | x;
          if (pinnedScreens.has(kLake) || pinnedScreens.has(kCave)) continue;
          // Check SW corner of oasisCave (x, y+2) can be M (0).
          const swKey = ((y + 2) << 4) | x;
          if (pinnedCorners.has(swKey) && corners[y + 2][x] !== 0) continue;
          // Snapshot pinnedCorners/corners in case second pin fails.
          const savedCorners = corners.map(r => [...r]);
          const savedPinned = new Set(pinnedCorners);
          if (pinScreenMask(x, y, MASK_OOOO, ms.oasisLake) &&
              pinScreenMask(x, y + 1, MASK_OOMO, ms.oasisCave)) {
            placedExits.push({origPos: ex.pos, origType: ex.type, newPos: kCave, newType: 'stair:up'});
            ok = true;
            break;
          }
          // Rollback
          for (let ry = 0; ry <= h; ry++) corners[ry] = savedCorners[ry];
          pinnedCorners.clear();
          for (const pk of savedPinned) pinnedCorners.add(pk);
          pinnedScreens.delete(kLake);
          pinnedScreens.delete(kCave);
        }
        if (!ok) return undefined;
      } else if (ex.type === 'cave') {
        deferredCaves.push(ex);
      } else {
        return undefined;
      }
    }

    // Ensure no saddle was already introduced by pinning (e.g. oasisCave).
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (isSaddle(maskAt(x, y))) return undefined;
      }
    }

    // 2. Mountain encroachment & island nucleation.
    let origNonEmpty = 0;
    for (const pos of this.orig.allPos()) {
      if (!this.orig.get(pos).isEmpty()) origNonEmpty++;
    }
    const minTarget = Math.max(4, Math.floor(origNonEmpty * 0.85));
    const maxTarget = Math.min(w * h, Math.ceil(origNonEmpty * 1.15));
    const targetOpen = minTarget + random.nextInt(Math.max(1, maxTarget - minTarget + 1));

    const countOpen = () => {
      let c = 0;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          if (maskAt(x, y) !== MASK_MMMM) c++;
        }
      }
      return c;
    };

    const isConnected = () => {
      const openCells: number[] = [];
      const openSet = new Set<number>();
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          if (maskAt(x, y) !== MASK_MMMM) {
            const p = (y << 4) | x;
            openCells.push(p);
            openSet.add(p);
          }
        }
      }
      if (openCells.length <= 1) return true;
      const seen = new Set<number>([openCells[0]]);
      const queue = [openCells[0]];
      while (queue.length) {
        const cur = queue.pop()!;
        const cx = cur & 0xf;
        const cy = cur >>> 4;
        const m = maskAt(cx, cy);
        // Right neighbor reachable if NE or SE corner is open.
        if (cx + 1 < w && (m & 0b0101)) {
          const nb = (cy << 4) | (cx + 1);
          if (openSet.has(nb) && !seen.has(nb)) { seen.add(nb); queue.push(nb); }
        }
        // Left neighbor reachable if NW or SW corner is open.
        if (cx > 0 && (m & 0b1010)) {
          const nb = (cy << 4) | (cx - 1);
          if (openSet.has(nb) && !seen.has(nb)) { seen.add(nb); queue.push(nb); }
        }
        // Bottom neighbor reachable if SW or SE corner is open.
        if (cy + 1 < h && (m & 0b0011)) {
          const nb = ((cy + 1) << 4) | cx;
          if (openSet.has(nb) && !seen.has(nb)) { seen.add(nb); queue.push(nb); }
        }
        // Top neighbor reachable if NW or NE corner is open.
        if (cy > 0 && (m & 0b1100)) {
          const nb = ((cy - 1) << 4) | cx;
          if (openSet.has(nb) && !seen.has(nb)) { seen.add(nb); queue.push(nb); }
        }
      }
      return seen.size === openCells.length;
    };

    // Iteratively encroach mountains inward until targetOpen is reached.
    for (let step = 0; step < w * h * 2 && countOpen() > targetOpen; step++) {
      const adjacentToM: Array<[number, number]> = [];
      const interiorOnly: Array<[number, number]> = [];
      for (let cy = 1; cy < h; cy++) {
        for (let cx = 1; cx < w; cx++) {
          if (corners[cy][cx] !== 1) continue;
          if (pinnedCorners.has((cy << 4) | cx)) continue;
          const touchesM =
              corners[cy - 1][cx] === 0 || corners[cy + 1][cx] === 0 ||
              corners[cy][cx - 1] === 0 || corners[cy][cx + 1] === 0;
          (touchesM ? adjacentToM : interiorOnly).push([cx, cy]);
        }
      }
      if (!adjacentToM.length && !interiorOnly.length) break;
      // 80% encroach from existing mountains, 20% nucleate interior mountain islands.
      const pool = (interiorOnly.length && (!adjacentToM.length || random.next() < 0.2))
          ? interiorOnly : adjacentToM;
      let flipped = false;
      for (const [cx, cy] of random.shuffle(pool)) {
        corners[cy][cx] = 0;
        let ok = true;
        // Check all 4 adjacent screens for saddles or pinned screen violations.
        for (let dy = -1; dy <= 0 && ok; dy++) {
          for (let dx = -1; dx <= 0 && ok; dx++) {
            const sx = cx + dx;
            const sy = cy + dy;
            if (sx < 0 || sx >= w || sy < 0 || sy >= h) continue;
            const m = maskAt(sx, sy);
            if (isSaddle(m)) ok = false;
            if (pinnedScreens.has((sy << 4) | sx)) ok = false;
          }
        }
        if (ok && !isConnected()) ok = false;
        if (ok) {
          flipped = true;
          break;
        }
        corners[cy][cx] = 1;
      }
      if (!flipped) break;
    }

    // 3. Place deferred cave exits onto compatible boundary or interior screens.
    const caveCandidatesForMask = (mask: number): Metascreen[] => {
      const out: Metascreen[] = [];
      if (mask === MASK_MMOO && hasScreen(ts, ms.boundaryN_cave)) out.push(ms.boundaryN_cave);
      if (mask === MASK_MOMO && hasScreen(ts, ms.boundaryW_cave)) out.push(ms.boundaryW_cave);
      if (mask === MASK_MOMO && hasScreen(ts, ms.boundaryW_insetCave)) out.push(ms.boundaryW_insetCave);
      if (mask === MASK_OMOM && hasScreen(ts, ms.boundaryE_cave)) out.push(ms.boundaryE_cave);
      if (mask === MASK_OMMM && hasScreen(ts, ms.cornerSE_cave)) out.push(ms.cornerSE_cave);
      if (mask === MASK_OOOO && hasScreen(ts, ms.desertCaveEntrance)) out.push(ms.desertCaveEntrance);
      return out;
    };

    for (const ex of deferredCaves) {
      const slots: Array<{pos: Pos; scr: Metascreen}> = [];
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const pos = (y << 4) | x;
          if (pinnedScreens.has(pos)) continue;
          for (const scr of caveCandidatesForMask(maskAt(x, y))) {
            slots.push({pos, scr});
          }
        }
      }
      if (!slots.length) return undefined;
      const pick = random.pick(slots);
      pinnedScreens.set(pick.pos, pick.scr);
      placedExits.push({origPos: ex.pos, origType: ex.type, newPos: pick.pos, newType: 'cave'});
    }

    // 4. Stamp coherent terrain patches on unpinned OOOO screens before filling defaults.
    // 4a. 2x2 short-grass meadows (grass tileset).
    if (hasScreen(ts, ms.shortGrassNW) && hasScreen(ts, ms.shortGrassNE) &&
        hasScreen(ts, ms.shortGrassSW) && hasScreen(ts, ms.shortGrassSE)) {
      const starts: Array<[number, number]> = [];
      for (let y = 1; y <= h - 3; y++) {
        for (let x = 1; x <= w - 3; x++) {
          starts.push([x, y]);
        }
      }
      for (const [x, y] of random.shuffle(starts)) {
        const coords: Array<[number, number, Metascreen]> = [
          [x, y, ms.shortGrassNW],
          [x + 1, y, ms.shortGrassNE],
          [x, y + 1, ms.shortGrassSW],
          [x + 1, y + 1, ms.shortGrassSE],
        ];
        if (coords.every(([cx, cy]) =>
          !pinnedScreens.has((cy << 4) | cx) && maskAt(cx, cy) === MASK_OOOO
        )) {
          if (random.next() < 0.7) {
            for (const [cx, cy, scr] of coords) {
              pinnedScreens.set((cy << 4) | cx, scr);
            }
          }
        }
      }
    }

    // 4b. 1x2 vertical tall-grass patches (river tileset).
    if (hasScreen(ts, ms.longGrassN) && hasScreen(ts, ms.longGrassS)) {
      const starts: Array<[number, number]> = [];
      for (let y = 1; y <= h - 3; y++) {
        for (let x = 1; x <= w - 2; x++) {
          starts.push([x, y]);
        }
      }
      for (const [x, y] of random.shuffle(starts)) {
        const pN = (y << 4) | x;
        const pS = ((y + 1) << 4) | x;
        if (!pinnedScreens.has(pN) && !pinnedScreens.has(pS) &&
            maskAt(x, y) === MASK_OOOO && maskAt(x, y + 1) === MASK_OOOO &&
            random.next() < 0.5) {
          pinnedScreens.set(pN, ms.longGrassN);
          pinnedScreens.set(pS, ms.longGrassS);
        }
      }
    }

    // 4c. Ensure desert maps that originally had quicksand keep at least 1
    // quicksandOpen screen so quicksand-only monsters (e.g. Sand Blob) can spawn.
    if (hasScreen(ts, ms.quicksandOpen)) {
      let origQuicksand = 0;
      for (const pos of this.orig.allPos()) {
        if (this.orig.get(pos) === ms.quicksandOpen) origQuicksand++;
      }
      if (origQuicksand > 0) {
        const openSlots: Pos[] = [];
        for (let y = 1; y <= h - 2; y++) {
          for (let x = 1; x <= w - 2; x++) {
            const p = (y << 4) | x;
            if (!pinnedScreens.has(p) && maskAt(x, y) === MASK_OOOO) openSlots.push(p);
          }
        }
        if (!openSlots.length) return undefined;
        const count = Math.min(openSlots.length, Math.max(1, Math.min(origQuicksand, 2)));
        for (const p of random.shuffle(openSlots).slice(0, count)) {
          pinnedScreens.set(p, ms.quicksandOpen);
        }
      }
    }

    // 5. Fill all remaining screens from the tileset's corner-mask pools.
    const meta = new Metalocation(this.loc.id, ts, h, w);
    const allowFlowers = [...this.orig.allPos()].some(p => this.orig.get(p) === ms.cornerNE_flowers);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const pos = (y << 4) | x;
        let scr = pinnedScreens.get(pos);
        if (!scr) {
          const pool = this.standardPool(ts, maskAt(x, y), allowFlowers);
          if (!pool.length) return undefined;
          scr = random.pick(pool);
        }
        meta.set(pos, scr);
      }
    }

    // 6. Verify single walkable component via corner-lattice connectivity
    // (overworld metascreens don't define cave-style `connect` strings, so
    // `meta.traverse()` is empty; `isConnected()` already guarantees all
    // non-empty screens share open edges in a single component).
    if (!isConnected()) return undefined;

    // 6b. If this overworld map has a hidden chest (e.g. Kirisa Meadow), ensure
    //     at least one walkably-reachable single-screen flower/tall-grass clump exists;
    //     otherwise reroll the map.
    if (this.loc.spawns.some(s => s.used && s.isChest())) {
      const seeds = placedExits.map(e => e.newPos);
      if (!findReachableFoliageClumps(this.loc.rom, meta, seeds, undefined, true).length) {
        return undefined;
      }
    }

    for (const pe of placedExits) {
      pe.origType = origEdgeType.get(`${pe.origPos}:${pe.origType}`) ?? pe.origType;
    }
    this.placedExits = placedExits;
    return meta;
  }

  private pickInteriorPin(
    w: number,
    h: number,
    mask: number,
    scr: Metascreen,
    pin: (sx: number, sy: number, mask: number, scr: Metascreen) => boolean,
    random: Random,
  ): Pos | undefined {
    const coords: Array<[number, number]> = [];
    for (let y = 1; y <= h - 2; y++) {
      for (let x = 1; x <= w - 2; x++) {
        coords.push([x, y]);
      }
    }
    for (const [x, y] of random.shuffle(coords)) {
      if (pin(x, y, mask, scr)) return (y << 4) | x;
    }
    return undefined;
  }

  private standardPool(ts: Metatileset, mask: number, allowFlowers = false): Metascreen[] {
    return standardPoolFor(ts, mask, allowFlowers);
  }
}

function range(lo: number, hi: number): number[] {
  const out: number[] = [];
  for (let i = lo; i <= hi; i++) out.push(i);
  return out;
}

function standardPoolFor(ts: Metatileset, mask: number, allowFlowers = false): Metascreen[] {
  const ms = ts.rom.metascreens;
  const raw: Metascreen[] = [];
  switch (mask) {
    case MASK_MMMM: raw.push(ms.overworldEmpty); break;
    case MASK_OOOO:
      if (hasScreen(ts, ms.open)) raw.push(ms.open, ms.open);
      if (hasScreen(ts, ms.quicksandOpen)) raw.push(ms.quicksandOpen);
      if (hasScreen(ts, ms.open_trees)) raw.push(ms.open_trees);
      break;
    case MASK_MMMO: raw.push(ms.cornerNW); break;
    case MASK_MMOM:
      raw.push(ms.cornerNE);
      if (allowFlowers) raw.push(ms.cornerNE_flowers);
      break;
    case MASK_MOMM: raw.push(ms.cornerSW); break;
    case MASK_OMMM: raw.push(ms.cornerSE); break;
    case MASK_MMOO: raw.push(ms.boundaryN_trees); break;
    case MASK_OOMM: raw.push(ms.boundaryS, ms.boundaryS_rocks); break;
    case MASK_MOMO: raw.push(ms.boundaryW, ms.boundaryW_trees); break;
    case MASK_OMOM: raw.push(ms.boundaryE, ms.boundaryE_rocks); break;
    case MASK_MOOO: raw.push(ms.bendNW, ms.bendNW_trees); break;
    case MASK_OMOO: raw.push(ms.bendNE); break;
    case MASK_OOMO: raw.push(ms.bendWS); break;
    case MASK_OOOM: raw.push(ms.bendSE); break;
  }
  return raw.filter(s => hasScreen(ts, s));
}

/**
 * Seamless-pair overworld shuffler for Cordel Plains ($14 West + $15 East, 8x8).
 * Carves an L-shaped river with a wooden bridge (seamless transition) and an ice
 * bridge (wall/bridge spawn), pins all 7 external exits, encroaches mountains,
 * and keeps both halves synced on the identical 8x8 screen grid.
 */
export class CordelOverworldShuffle implements MazeShuffle {
  readonly origWest: Metalocation;
  readonly origEast: Metalocation;
  meta: Metalocation | undefined = undefined;
  metaEast: Metalocation | undefined = undefined;
  attempt = 0;
  readonly maxAttempts = 200;

  private placedExits: PlacedExit[] = [];
  private eastExitSeeds: Pos[] = [];
  private seamlessPos: Pos = 0;
  private seamlessVertical = false;
  private lastRandom!: Random;

  constructor(
    readonly locWest: Location,
    readonly locEast: Location,
    private readonly exitTypeOverrides?: ReadonlyMap<string, ConnectionType>,
  ) {
    this.origWest = locWest.meta;
    this.origEast = locEast.meta;
  }

  get badness(): number {
    return this.attempt / this.maxAttempts;
  }

  toString(): string {
    return `CordelOverworldShuffle(${this.locWest}, ${this.locEast}): ${this.attempt}/${this.maxAttempts}`;
  }

  shuffle(random: Random): void {
    this.lastRandom = random;
    this.meta = undefined;
    this.metaEast = undefined;
    for (this.attempt = 1; this.attempt <= this.maxAttempts; this.attempt++) {
      const built = this.tryBuild(random);
      if (built) {
        [this.meta, this.metaEast] = built;
        return;
      }
    }
    throw new Error(`CordelOverworldShuffle failed after ${this.maxAttempts} attempts`);
  }

  finish(): void {
    const west = this.meta;
    const east = this.metaEast;
    if (!west || !east) return;

    // Sync external exits between West and East first (shuffleAreas only updates
    // West for x<=4 and East for x>=5, and standardMapEdits adds East Cave 3 to East).
    this.origEast.reconcileExits(this.origWest);
    const origExits = new Map<string, readonly [number, ConnectionType]>();
    for (const m of [this.origWest, this.origEast]) {
      for (const [pos, type, dest] of m.exits()) {
        if (!type.startsWith('seamless') && !origExits.has(`${pos}:${type}`)) {
          origExits.set(`${pos}:${type}`, dest);
        }
      }
    }

    // 1. Populate exits on both West and East while originals are still intact.
    for (const pe of this.placedExits) {
      const dest = origExits.get(`${pe.origPos}:${pe.origType}`);
      if (!dest) continue;
      west.setExitOneWay(pe.newPos, pe.newType, dest);
      east.setExitOneWay(pe.newPos, pe.newType, dest);
    }
    if (this.seamlessVertical) {
      west.setExitOneWay(this.seamlessPos, 'seamless:right', [(east.id << 8) | this.seamlessPos, 'seamless:left']);
      east.setExitOneWay(this.seamlessPos, 'seamless:left', [(west.id << 8) | this.seamlessPos, 'seamless:right']);
    } else {
      west.setExitOneWay(this.seamlessPos, 'seamless:down', [(east.id << 8) | this.seamlessPos, 'seamless:up']);
      east.setExitOneWay(this.seamlessPos, 'seamless:up', [(west.id << 8) | this.seamlessPos, 'seamless:down']);
    }

    // 2. Transfer flags: preserve freeFlags (ice bridge flag) & custom:true caves.
    west.freeFlags = new Set(this.origWest.freeFlags);
    east.freeFlags = new Set(this.origEast.freeFlags);
    for (const pe of this.placedExits) {
      const wf = this.origWest.customFlags.get(pe.origPos);
      if (wf) west.customFlags.set(pe.newPos, wf);
      const ef = this.origEast.customFlags.get(pe.origPos);
      if (ef) east.customFlags.set(pe.newPos, ef);
    }
    for (const m of [west, east]) {
      for (const pos of m.allPos()) {
        if (m.get(pos).flag === 'custom:true' && !m.customFlags.has(pos)) {
          m.customFlags.set(pos, this.locWest.rom.flags.AlwaysTrue);
        }
      }
    }

    // 3. Transfer spawns for both halves (West: ice bridge; East: grass chest + Teleport trigger).
    //    Place $ba on whichever physical half (West $14 or East $15) its moved exit actually
    //    lands on, aligned to the exit's entrance coordinates, so you can never accidentally
    //    walk past $ba on the wrong half (flightless Teleport Skip).
    const placed = this.placedExits;
    const eastExitSet = new Set(this.eastExitSeeds);
    const movedBa: Array<{origLoc: Location; spawn: Location['spawns'][number]; pe: (typeof placed)[number]}> = [];
    for (const loc of [this.locWest, this.locEast]) {
      const kept: Location['spawns'] = [];
      for (const sp of loc.spawns) {
        if (sp.used && sp.isTrigger() && sp.id === 0xba) {
          const pe = placed.find(e => e.origPos === sp.screen);
          if (pe) {
            movedBa.push({origLoc: loc, spawn: sp, pe});
            continue;
          }
        }
        kept.push(sp);
      }
      loc.spawns = kept;
    }
    west.transferSpawns(this.origWest, this.lastRandom);
    east.transferSpawns(this.origEast, this.lastRandom);
    const triggerDirAdj = [0x10, 0, 0, 0];
    const baBothHalves = movedBa.some(m => m.origLoc === this.locWest) &&
                         movedBa.some(m => m.origLoc === this.locEast);
    for (const {origLoc, spawn, pe} of movedBa) {
      const onEast = eastExitSet.has(pe.newPos);
      const targetLoc = baBothHalves ? origLoc : (onEast ? this.locEast : this.locWest);
      const targetMeta = targetLoc === this.locEast ? east : west;
      spawn.screen = pe.newPos;
      const ex = targetMeta.get(pe.newPos).data.exits?.find(e => e.type === pe.newType);
      if (ex) {
        spawn.tile =
            (((ex.entrance & 0xf000) >>> 8) | ((ex.entrance & 0xf0) >>> 4)) +
            (triggerDirAdj[ex.dir] ?? 0);
      }
      targetLoc.spawns.push(spawn);
    }
    // 3b. Place Cordel Plain's hidden grass chest ($25) in the middle of a
    //     walkably-reachable single-screen contained grass clump, and sync
    //     CordelPlainWest's cloned chest so it never disappears when flying
    //     across the river.
    const allExitSeeds = placed.map(pe => pe.newPos);
    placeHiddenOverworldChests(this.locEast, east, this.lastRandom, allExitSeeds, undefined, true);
    for (const eastChest of this.locEast.spawns) {
      if (!eastChest.used || !eastChest.isChest()) continue;
      for (const westChest of this.locWest.spawns) {
        if (westChest.used && westChest.isChest() && westChest.id === eastChest.id) {
          westChest.screen = eastChest.screen;
          westChest.tile = eastChest.tile;
        }
      }
    }

    // 4. Update partner locations to point back to the exact physical half (West $14 or East $15)
    //    that each moved exit sits on, and remap self-loops cleanly if any exist.
    const origToNew = new Map<string, readonly [Pos, ConnectionType]>();
    for (const pe of this.placedExits) {
      origToNew.set(`${pe.origPos}:${pe.origType}`, [pe.newPos, pe.newType]);
    }
    for (const pe of this.placedExits) {
      const dest = origExits.get(`${pe.origPos}:${pe.origType}`);
      if (!dest) continue;
      const [destLocPos, destType] = dest;
      const destLocId = destLocPos >>> 8;
      if (destLocId === west.id || destLocId === east.id) {
        const mapped = origToNew.get(`${destLocPos & 0xff}:${destType}`);
        if (mapped) {
          const targetLocId = eastExitSet.has(mapped[0]) ? east.id : west.id;
          west.setExitOneWay(pe.newPos, pe.newType, [(targetLocId << 8) | mapped[0], mapped[1]]);
          east.setExitOneWay(pe.newPos, pe.newType, [(targetLocId << 8) | mapped[0], mapped[1]]);
        }
      } else {
        const destLoc = this.locWest.rom.locations[destLocId];
        const targetLocId = eastExitSet.has(pe.newPos) ? east.id : west.id;
        destLoc.meta.setExitOneWay(destLocPos & 0xff, destType, [(targetLocId << 8) | pe.newPos, pe.newType]);
      }
    }

    this.locWest.meta = west;
    this.locEast.meta = east;
  }

  private tryBuild(random: Random): [Metalocation, Metalocation] | undefined {
    const ts = this.origWest.tileset;
    const ms = this.locWest.rom.metascreens;
    const w = this.origWest.width;  // 8
    const h = this.origWest.height; // 8

    const corners: number[][] = Array.from({length: h + 1}, (_, y) =>
      Array.from({length: w + 1}, (_, x) =>
        (y === 0 || y === h || x === 0 || x === w) ? 0 : 1
      )
    );
    const pinnedCorners = new Set<number>();
    const pinnedScreens = new Map<Pos, Metascreen>();
    const placedExits: PlacedExit[] = [];

    const pinCorner = (cx: number, cy: number, val: number): boolean => {
      const k = (cy << 4) | cx;
      if (pinnedCorners.has(k) && corners[cy][cx] !== val) return false;
      corners[cy][cx] = val;
      pinnedCorners.add(k);
      return true;
    };

    const pinScreenMask = (sx: number, sy: number, mask: number, scr: Metascreen): boolean => {
      const pos = (sy << 4) | sx;
      if (pinnedScreens.has(pos)) return false;
      const checks: Array<[number, number, number]> = [
        [sx, sy, (mask >> 3) & 1],
        [sx + 1, sy, (mask >> 2) & 1],
        [sx, sy + 1, (mask >> 1) & 1],
        [sx + 1, sy + 1, mask & 1],
      ];
      for (const [cx, cy, v] of checks) {
        if (cx < 0 || cx > w || cy < 0 || cy > h) return false;
        const k = (cy << 4) | cx;
        if (pinnedCorners.has(k) && corners[cy][cx] !== v) return false;
        if ((cx === 0 || cx === w || cy === 0 || cy === h) && v !== 0) return false;
      }
      for (const [cx, cy, v] of checks) pinCorner(cx, cy, v);
      pinnedScreens.set(pos, scr);
      return true;
    };

    const maskAt = (sx: number, sy: number): number =>
      (corners[sy][sx] << 3) |
      (corners[sy][sx + 1] << 2) |
      (corners[sy + 1][sx] << 1) |
      corners[sy + 1][sx + 1];

    // 1. Carve a 3-region forked river (50/50 horizontal wooden bridge vs vertical wooden bridge)
    //    so West (no bridge), Pocket (ice bridge only), and East (wooden bridge only) are
    //    strictly separated with varied river shapes and no forced tall grass under the bridge.
    const pickRiverWE = () =>
      hasScreen(ts, ms.riverWE_plain) && random.next() < 0.7 ? ms.riverWE_plain : ms.riverWE;
    const verticalBridge = hasScreen(ts, ms.riverNS_woodenBridge) && random.next() < 0.5;

    let rx = 2;
    let rx2 = 4;
    let ry = 2;
    let forkY = 4;
    let seamlessPos: Pos;

    if (verticalBridge) {
      // Vertical main river at rx in {2, 3} with two east branches at y=1 and y=forkY (4):
      //   - West: x < rx (plus row 0 above riverBendSE)
      //   - East: x > rx, rows 2..3 (crossed ONLY via riverNS_woodenBridge at (rx, woodenBy))
      //   - Pocket: x > rx, rows 5..7 (crossed ONLY via riverNS_bridge at (rx, iceBy))
      rx = random.pick([2, 3]);
      forkY = 4;
      const woodenBy = random.pick([2, 3]);
      const iceBy = random.pick([5, 6]);

      if (!pinScreenMask(rx, 1, MASK_OOOO, ms.riverBendSE)) return undefined;
      for (let x = rx + 1; x <= w - 2; x++) {
        if (!pinScreenMask(x, 1, MASK_OOOO, pickRiverWE())) return undefined;
      }
      if (!pinScreenMask(w - 1, 1, MASK_OMOM, ms.riverBoundaryE_waterfall)) return undefined;

      for (let y = 2; y < forkY; y++) {
        const scr = y === woodenBy ? ms.riverNS_woodenBridge : ms.riverNS;
        if (!pinScreenMask(rx, y, MASK_OOOO, scr)) return undefined;
      }

      if (!pinScreenMask(rx, forkY, MASK_OOOO, ms.riverBranchNSE)) return undefined;
      for (let x = rx + 1; x <= w - 2; x++) {
        if (!pinScreenMask(x, forkY, MASK_OOOO, pickRiverWE())) return undefined;
      }
      if (!pinScreenMask(w - 1, forkY, MASK_OMOM, ms.riverBoundaryE_waterfall)) return undefined;

      for (let y = forkY + 1; y <= h - 2; y++) {
        const scr = y === iceBy ? ms.riverNS_bridge : ms.riverNS;
        if (!pinScreenMask(rx, y, MASK_OOOO, scr)) return undefined;
      }
      if (!pinScreenMask(rx, h - 1, MASK_OOMM, ms.riverBoundaryS_waterfall)) return undefined;

      seamlessPos = (woodenBy << 4) | rx;
    } else {
      // Horizontal T-forked river with N-S wooden bridge on row ry:
      //   - West: x < rx (and north of fork)
      //   - Pocket: rx < x <= rx2, y >= ry + 2 (crossed ONLY via ice bridge)
      //   - East: x >= rx2 + 1 (crossed ONLY via riverWE_woodenBridge)
      rx = random.pick([1, 2, 3]);
      const maxForkW = Math.min(2, 5 - rx - 1); // keep rx2 <= 5 so East basin has >= 2 cols
      const forkW = maxForkW >= 2 ? random.pick([1, 2]) : 1;
      rx2 = rx + forkW + 1;
      ry = random.pick([1, 2, 3]);
      const woodenBx = rx + 1 + random.nextInt(forkW);
      const iceBy = ry + 2 + random.nextInt(Math.max(1, h - 2 - (ry + 2))); // ry+2 .. h-2

      if (!pinScreenMask(rx, ry, MASK_OOOO, ms.riverBendSE)) return undefined;
      for (let x = rx + 1; x < rx2; x++) {
        const scr = x === woodenBx ? ms.riverWE_woodenBridge : pickRiverWE();
        if (!pinScreenMask(x, ry, MASK_OOOO, scr)) return undefined;
      }
      if (!pinScreenMask(rx2, ry, MASK_OMOM, ms.riverBoundaryE_waterfall)) return undefined;

      if (!pinScreenMask(rx, ry + 1, MASK_OOOO, ms.riverBranchNSE)) return undefined;
      for (let x = rx + 1; x < rx2; x++) {
        if (!pinScreenMask(x, ry + 1, MASK_OOOO, pickRiverWE())) return undefined;
      }
      if (!pinScreenMask(rx2, ry + 1, MASK_OMOO, ms.riverBendWS)) return undefined;
      if (!pinScreenMask(rx2, ry + 2, MASK_OOMM, ms.riverBoundaryS_waterfall)) return undefined;

      for (let y = ry + 2; y <= h - 2; y++) {
        const scr = y === iceBy ? ms.riverNS_bridge : ms.riverNS;
        if (!pinScreenMask(rx, y, MASK_OOOO, scr)) return undefined;
      }
      if (!pinScreenMask(rx, h - 1, MASK_OOMM, ms.riverBoundaryS_waterfall)) return undefined;

      // Pin mountain barrier along cx = rx2 + 1 separating West/Pocket from East
      // everywhere EXCEPT y = ry + 2 (reachable ONLY by crossing riverWE_woodenBridge!).
      for (let y = 0; y <= h; y++) {
        if (y !== ry + 2 && !pinCorner(rx2 + 1, y, 0)) return undefined;
      }

      seamlessPos = (ry << 4) | woodenBx;
    }

    const partOf = (x: number, y: number): 'west' | 'pocket' | 'east' =>
      verticalBridge
        ? (x <= rx ? 'west' : y < forkY ? 'east' : 'pocket')
        : (x >= rx2 + 1 ? 'east' : (x > rx && y >= ry + 2) ? 'pocket' : 'west');

    // 2. Flexibly partition external exits across the 3 river regions (West, Pocket, East),
    //    ensuring every partition gets at least 1 exit!
    this.origEast.reconcileExits(this.origWest);
    const exits: Array<{pos: Pos; type: ConnectionType; origScr: Metascreen; isSabreNorth: boolean}> = [];
    const origEdgeType = new Map<string, ConnectionType>();
    const seenExit = new Set<string>();
    for (const m of [this.origWest, this.origEast]) {
      for (const [pos, type] of m.exits()) {
        if (type.startsWith('seamless')) continue;
        const k = `${pos}:${type}`;
        if (seenExit.has(k)) continue;
        seenExit.add(k);
        // Mt. Sabre North (vanilla pos $06) carries CordelPlainEast's Teleport trigger ($ba);
        // keep it on East so the trigger stays on CordelPlainEast without moving spawns.
        const dest = m.getExit(pos, type);
        const isSabreNorth = dest ? (dest[0] >>> 8) === 0x28 : (pos === 0x06);
        const targetType = this.exitTypeOverrides?.get(k) ?? type;
        if (targetType !== type) origEdgeType.set(`${pos}:${targetType}`, type);
        exits.push({pos, type: targetType, origScr: m.get(pos), isSabreNorth});
      }
    }

    const partitionCount = {west: 0, pocket: 0, east: 0};
    const deferredCaves: Array<{pos: Pos; type: ConnectionType}> = [];
    for (const ex of random.shuffle(exits)) {
      if (ex.type === 'edge:top') {
        let ok = false;
        const eastTopCols = range(rx2 + 1, w - 2);
        const xPool = verticalBridge
          ? range(1, w - 2)
          : (ex.isSabreNorth ? eastTopCols : [...range(1, rx2 - 1), ...eastTopCols]);
        for (const x of random.shuffle(xPool)) {
          const savedC = corners.map(r => [...r]);
          const savedP = new Set(pinnedCorners);
          const savedS = new Map(pinnedScreens);
          // Randomly apply a constricted choke neck (exitN -> exitS -> exitN) or
          // valleyBridge -> exitN to ANY north exit that has vertical room.
          const style = random.next();
          if (style < 0.4 &&
              pinScreenMask(x, 0, MASK_MMOO, ms.exitN) &&
              pinScreenMask(x, 1, MASK_OOMM, ms.exitS) &&
              pinScreenMask(x, 2, MASK_MMOO, ms.exitN)) {
            placedExits.push({origPos: ex.pos, origType: ex.type, newPos: x, newType: 'edge:top'});
            partitionCount[partOf(x, 0)]++;
            ok = true;
            break;
          }
          for (let r = 0; r <= h; r++) corners[r] = [...savedC[r]];
          pinnedCorners.clear(); for (const pk of savedP) pinnedCorners.add(pk);
          pinnedScreens.clear(); for (const [k, v] of savedS) pinnedScreens.set(k, v);

          if (style < 0.75 &&
              pinScreenMask(x, 0, MASK_MMMM, ms.valleyBridge) &&
              pinScreenMask(x, 1, MASK_MMOO, ms.exitN)) {
            placedExits.push({origPos: ex.pos, origType: ex.type, newPos: x, newType: 'edge:top'});
            partitionCount[partOf(x, 0)]++;
            ok = true;
            break;
          }
          for (let r = 0; r <= h; r++) corners[r] = [...savedC[r]];
          pinnedCorners.clear(); for (const pk of savedP) pinnedCorners.add(pk);
          pinnedScreens.clear(); for (const [k, v] of savedS) pinnedScreens.set(k, v);

          if (pinScreenMask(x, 0, MASK_MMOO, ms.exitN)) {
            placedExits.push({origPos: ex.pos, origType: ex.type, newPos: x, newType: 'edge:top'});
            partitionCount[partOf(x, 0)]++;
            ok = true;
            break;
          }
        }
        if (!ok) return undefined;
      } else if (ex.type === 'edge:bottom') {
        let ok = false;
        const xPool = range(1, w - 2).filter(x => x !== rx && (verticalBridge || x !== rx2));
        for (const x of random.shuffle(xPool)) {
          const savedC = corners.map(r => [...r]);
          const savedP = new Set(pinnedCorners);
          const savedS = new Map(pinnedScreens);
          const style = random.next();
          if (style < 0.35 &&
              pinScreenMask(x, h - 3, MASK_OOMM, ms.exitS) &&
              pinScreenMask(x, h - 2, MASK_MMOO, ms.exitN) &&
              pinScreenMask(x, h - 1, MASK_OOMM, ms.exitS)) {
            placedExits.push({
              origPos: ex.pos, origType: ex.type,
              newPos: ((h - 1) << 4) | x, newType: 'edge:bottom',
            });
            partitionCount[partOf(x, h - 1)]++;
            ok = true;
            break;
          }
          for (let r = 0; r <= h; r++) corners[r] = [...savedC[r]];
          pinnedCorners.clear(); for (const pk of savedP) pinnedCorners.add(pk);
          pinnedScreens.clear(); for (const [k, v] of savedS) pinnedScreens.set(k, v);

          if (style < 0.65 &&
              pinScreenMask(x, h - 2, MASK_OOMM, ms.exitS) &&
              pinScreenMask(x, h - 1, MASK_MMMM, ms.valleyBridge)) {
            placedExits.push({
              origPos: ex.pos, origType: ex.type,
              newPos: ((h - 1) << 4) | x, newType: 'edge:bottom',
            });
            partitionCount[partOf(x, h - 1)]++;
            ok = true;
            break;
          }
          for (let r = 0; r <= h; r++) corners[r] = [...savedC[r]];
          pinnedCorners.clear(); for (const pk of savedP) pinnedCorners.add(pk);
          pinnedScreens.clear(); for (const [k, v] of savedS) pinnedScreens.set(k, v);

          if (pinScreenMask(x, h - 1, MASK_OOMM, ms.exitS)) {
            placedExits.push({
              origPos: ex.pos, origType: ex.type,
              newPos: ((h - 1) << 4) | x, newType: 'edge:bottom',
            });
            partitionCount[partOf(x, h - 1)]++;
            ok = true;
            break;
          }
        }
        if (!ok) return undefined;
      } else if (ex.type === 'edge:right') {
        let ok = false;
        const yPool = verticalBridge && partitionCount.east === 0
          ? [...random.shuffle([2, 3]), ...random.shuffle([5, 6])]
          : random.shuffle(range(1, h - 2));
        for (const y of yPool) {
          if (pinScreenMask(w - 1, y, MASK_OMOM, ms.exitE)) {
            placedExits.push({
              origPos: ex.pos, origType: ex.type,
              newPos: (y << 4) | (w - 1), newType: 'edge:right',
            });
            partitionCount[partOf(w - 1, y)]++;
            ok = true;
            break;
          }
        }
        if (!ok) return undefined;
      } else if (ex.type === 'edge:left') {
        let ok = false;
        if (ex.origScr === ms.exitW_southwest && pinScreenMask(0, h - 1, MASK_MOMM, ms.exitW_southwest)) {
          placedExits.push({
            origPos: ex.pos, origType: ex.type,
            newPos: (h - 1) << 4, newType: 'edge:left',
          });
          partitionCount.west++;
          ok = true;
        }
        if (!ok) {
          for (const y of random.shuffle(range(1, h - 2))) {
            if (pinScreenMask(0, y, MASK_MOMO, ms.townExitW)) {
              placedExits.push({
                origPos: ex.pos, origType: ex.type,
                newPos: y << 4, newType: 'edge:left',
              });
              partitionCount.west++;
              ok = true;
              break;
            }
          }
        }
        if (!ok) return undefined;
      } else if (ex.type === 'cave') {
        deferredCaves.push(ex);
      } else {
        return undefined;
      }
    }

    // 3. Encroach unpinned mountains while keeping all non-empty screens connected
    //    and zero diagonal saddles.
    let origNonEmpty = 0;
    for (const pos of this.origWest.allPos()) {
      if (!this.origWest.get(pos).isEmpty()) origNonEmpty++;
    }
    const targetOpen = Math.max(30, origNonEmpty - 4 + random.nextInt(9));
    const countOpen = () => {
      let c = 0;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (maskAt(x, y) !== MASK_MMMM) c++;
      return c;
    };
    const isConnected = () => {
      const openCells: number[] = [];
      const openSet = new Set<number>();
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          if (maskAt(x, y) !== MASK_MMMM) {
            const p = (y << 4) | x;
            openCells.push(p);
            openSet.add(p);
          }
        }
      }
      if (openCells.length <= 1) return true;
      const seen = new Set<number>([openCells[0]]);
      const q = [openCells[0]];
      while (q.length) {
        const cur = q.pop()!;
        const cx = cur & 0xf, cy = cur >>> 4;
        const m = maskAt(cx, cy);
        if (cx + 1 < w && (m & 0b0101)) { const nb = (cy << 4) | (cx + 1); if (openSet.has(nb) && !seen.has(nb)) { seen.add(nb); q.push(nb); } }
        if (cx > 0 && (m & 0b1010)) { const nb = (cy << 4) | (cx - 1); if (openSet.has(nb) && !seen.has(nb)) { seen.add(nb); q.push(nb); } }
        if (cy + 1 < h && (m & 0b0011)) { const nb = ((cy + 1) << 4) | cx; if (openSet.has(nb) && !seen.has(nb)) { seen.add(nb); q.push(nb); } }
        if (cy > 0 && (m & 0b1100)) { const nb = ((cy - 1) << 4) | cx; if (openSet.has(nb) && !seen.has(nb)) { seen.add(nb); q.push(nb); } }
      }
      return seen.size === openCells.length;
    };

    for (let step = 0; step < w * h * 2 && countOpen() > targetOpen; step++) {
      const cands: Array<[number, number]> = [];
      for (let cy = 1; cy < h; cy++) {
        for (let cx = 1; cx < w; cx++) {
          if (corners[cy][cx] !== 1 || pinnedCorners.has((cy << 4) | cx)) continue;
          cands.push([cx, cy]);
        }
      }
      if (!cands.length) break;
      let flipped = false;
      for (const [cx, cy] of random.shuffle(cands)) {
        corners[cy][cx] = 0;
        let ok = true;
        for (let dy = -1; dy <= 0 && ok; dy++) {
          for (let dx = -1; dx <= 0 && ok; dx++) {
            const sx = cx + dx, sy = cy + dy;
            if (sx < 0 || sx >= w || sy < 0 || sy >= h) continue;
            if (isSaddle(maskAt(sx, sy)) || pinnedScreens.has((sy << 4) | sx)) ok = false;
          }
        }
        if (ok && !isConnected()) ok = false;
        if (ok) { flipped = true; break; }
        corners[cy][cx] = 1;
      }
      if (!flipped) break;
    }

    // 4. Place deferred caves across any partition, guaranteeing the Ice-Bridge
    //    pocket and East partition each get at least 1 exit!
    for (const ex of deferredCaves) {
      const needEast = partitionCount.east === 0;
      const needPocket = !needEast && partitionCount.pocket === 0;
      const slots: Array<{pos: Pos; scr: Metascreen; part: 'west' | 'pocket' | 'east'}> = [];
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const pos = (y << 4) | x;
          if (pinnedScreens.has(pos)) continue;
          const part = partOf(x, y);
          if (needEast && part !== 'east') continue;
          if (needPocket && part !== 'pocket') continue;
          const m = maskAt(x, y);
          if (m === MASK_MMOO && hasScreen(ts, ms.boundaryN_cave)) slots.push({pos, scr: ms.boundaryN_cave, part});
          if (m === MASK_MOMO && hasScreen(ts, ms.boundaryW_cave)) slots.push({pos, scr: ms.boundaryW_cave, part});
          if (m === MASK_MOMO && hasScreen(ts, ms.boundaryW_insetCave)) slots.push({pos, scr: ms.boundaryW_insetCave, part});
          if (m === MASK_OMOM && hasScreen(ts, ms.boundaryE_cave)) slots.push({pos, scr: ms.boundaryE_cave, part});
          if (m === MASK_OMMM && hasScreen(ts, ms.cornerSE_cave)) slots.push({pos, scr: ms.cornerSE_cave, part});
        }
      }
      if (!slots.length) return undefined;
      const pick = random.pick(slots);
      pinnedScreens.set(pick.pos, pick.scr);
      partitionCount[pick.part]++;
      placedExits.push({origPos: ex.pos, origType: ex.type, newPos: pick.pos, newType: 'cave'});
    }
    if (partitionCount.west === 0 || partitionCount.pocket === 0 || partitionCount.east === 0) {
      return undefined;
    }

    // 5. Stamp 1-2 standalone single-screen grass clumps (no river!) and 1x2 longGrass patches.
    if (hasScreen(ts, ms.open_grassClump)) {
      const oooo: Pos[] = [];
      for (let y = 1; y <= h - 2; y++) {
        for (let x = 1; x <= w - 2; x++) {
          const p = (y << 4) | x;
          if (!pinnedScreens.has(p) && maskAt(x, y) === MASK_OOOO) oooo.push(p);
        }
      }
      const targetClumps = Math.min(oooo.length, random.pick([1, 2]));
      for (const p of random.shuffle(oooo).slice(0, targetClumps)) {
        pinnedScreens.set(p, ms.open_grassClump);
      }
    }
    if (hasScreen(ts, ms.longGrassN) && hasScreen(ts, ms.longGrassS)) {
      const starts: Array<[number, number]> = [];
      for (let y = 1; y <= h - 3; y++) for (let x = 1; x <= w - 2; x++) starts.push([x, y]);
      for (const [x, y] of random.shuffle(starts)) {
        const pN = (y << 4) | x, pS = ((y + 1) << 4) | x;
        if (!pinnedScreens.has(pN) && !pinnedScreens.has(pS) &&
            maskAt(x, y) === MASK_OOOO && maskAt(x, y + 1) === MASK_OOOO &&
            random.next() < 0.45) {
          pinnedScreens.set(pN, ms.longGrassN);
          pinnedScreens.set(pS, ms.longGrassS);
        }
      }
    }

    // 6. Populate identical screen grids for both West ($14) and East ($15).
    const west = new Metalocation(this.locWest.id, ts, h, w);
    const east = new Metalocation(this.locEast.id, ts, h, w);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const pos = (y << 4) | x;
        let scr = pinnedScreens.get(pos);
        if (!scr) {
          const pool = standardPoolFor(ts, maskAt(x, y));
          if (!pool.length) return undefined;
          scr = random.pick(pool);
        }
        west.set(pos, scr);
        east.set(pos, scr);
      }
    }

    // 6b. Ensure Cordel Plain has at least one walkably-reachable single-screen
    //     contained grass clump for its hidden chest ($25).
    const eastSeeds = placedExits
      .filter(pe => partOf(pe.newPos & 0xf, pe.newPos >>> 4) === 'east')
      .map(pe => pe.newPos);
    const allSeeds = placedExits.map(pe => pe.newPos);
    if (!eastSeeds.length || !findReachableFoliageClumps(this.locEast.rom, east, allSeeds, undefined, true).length) {
      return undefined;
    }

    for (const pe of placedExits) {
      pe.origType = origEdgeType.get(`${pe.origPos}:${pe.origType}`) ?? pe.origType;
    }
    this.placedExits = placedExits;
    this.eastExitSeeds = eastSeeds;
    this.seamlessPos = seamlessPos;
    this.seamlessVertical = verticalBridge;
    return [west, east];
  }
}

/**
 * Seamless-pair overworld shuffler for Waterfall Valley ($40 North + $41 South, 5x9).
 * Splits the 5x9 map into North (rows 0..3) and South (rows 5..8) basins connected
 * by a randomized chokepoint valleyBridge on row 4, preserving Portoa's slope/bridge
 * and both north & south rivers with their ice bridges.
 */
export class WaterfallOverworldShuffle implements MazeShuffle {
  readonly origNorth: Metalocation;
  readonly origSouth: Metalocation;
  meta: Metalocation | undefined = undefined;
  metaSouth: Metalocation | undefined = undefined;
  attempt = 0;
  readonly maxAttempts = 200;

  private placedNorth: PlacedExit[] = [];
  private placedSouth: PlacedExit[] = [];
  private seamlessPos: Pos = 0x42;
  private lastRandom!: Random;

  constructor(readonly locNorth: Location, readonly locSouth: Location) {
    this.origNorth = locNorth.meta;
    this.origSouth = locSouth.meta;
  }

  get badness(): number {
    return this.attempt / this.maxAttempts;
  }

  toString(): string {
    return `WaterfallOverworldShuffle(${this.locNorth}, ${this.locSouth}): ${this.attempt}/${this.maxAttempts}`;
  }

  shuffle(random: Random): void {
    this.lastRandom = random;
    this.meta = undefined;
    this.metaSouth = undefined;
    for (this.attempt = 1; this.attempt <= this.maxAttempts; this.attempt++) {
      const built = this.tryBuild(random);
      if (built) {
        [this.meta, this.metaSouth] = built;
        return;
      }
    }
    throw new Error(`WaterfallOverworldShuffle failed after ${this.maxAttempts} attempts`);
  }

  finish(): void {
    const north = this.meta;
    const south = this.metaSouth;
    if (!north || !south) return;

    const origNorthExits = new Map<string, readonly [number, ConnectionType]>();
    for (const [pos, type, dest] of this.origNorth.exits()) {
      if (!type.startsWith('seamless')) origNorthExits.set(`${pos}:${type}`, dest);
    }
    const origSouthExits = new Map<string, readonly [number, ConnectionType]>();
    for (const [pos, type, dest] of this.origSouth.exits()) {
      if (!type.startsWith('seamless')) origSouthExits.set(`${pos}:${type}`, dest);
    }

    const getOrigDest = (pe: PlacedExit, defaultSide: 'N' | 'S') =>
      (pe.origSide ?? defaultSide) === 'N'
        ? origNorthExits.get(`${pe.origPos}:${pe.origType}`)
        : origSouthExits.get(`${pe.origPos}:${pe.origType}`);

    for (const pe of this.placedNorth) {
      const dest = getOrigDest(pe, 'N');
      if (dest) north.setExitOneWay(pe.newPos, pe.newType, dest);
    }
    for (const pe of this.placedSouth) {
      const dest = getOrigDest(pe, 'S');
      if (dest) south.setExitOneWay(pe.newPos, pe.newType, dest);
    }
    north.setExitOneWay(this.seamlessPos, 'seamless:down', [(south.id << 8) | this.seamlessPos, 'seamless:up']);
    south.setExitOneWay(this.seamlessPos, 'seamless:up', [(north.id << 8) | this.seamlessPos, 'seamless:down']);

    north.freeFlags = new Set(this.origNorth.freeFlags);
    south.freeFlags = new Set(this.origSouth.freeFlags);
    for (const pe of this.placedNorth) {
      const src = (pe.origSide ?? 'N') === 'N' ? this.origNorth : this.origSouth;
      const f = src.customFlags.get(pe.origPos);
      if (f) north.customFlags.set(pe.newPos, f);
    }
    for (const pe of this.placedSouth) {
      const src = (pe.origSide ?? 'S') === 'N' ? this.origNorth : this.origSouth;
      const f = src.customFlags.get(pe.origPos);
      if (f) south.customFlags.set(pe.newPos, f);
    }
    for (const m of [north, south]) {
      for (const pos of m.allPos()) {
        if (m.get(pos).flag === 'custom:true' && !m.customFlags.has(pos)) {
          m.customFlags.set(pos, this.locNorth.rom.flags.AlwaysTrue);
        }
      }
    }

    north.transferSpawns(this.origNorth, this.lastRandom);
    south.transferSpawns(this.origSouth, this.lastRandom);

    for (const pe of this.placedNorth) {
      const dest = getOrigDest(pe, 'N');
      if (!dest) continue;
      const [destLocPos, destType] = dest;
      const destLoc = this.locNorth.rom.locations[destLocPos >>> 8];
      destLoc.meta.setExitOneWay(destLocPos & 0xff, destType, [(north.id << 8) | pe.newPos, pe.newType]);
    }
    for (const pe of this.placedSouth) {
      const dest = getOrigDest(pe, 'S');
      if (!dest) continue;
      const [destLocPos, destType] = dest;
      const destLoc = this.locSouth.rom.locations[destLocPos >>> 8];
      destLoc.meta.setExitOneWay(destLocPos & 0xff, destType, [(south.id << 8) | pe.newPos, pe.newType]);
    }

    this.locNorth.meta = north;
    this.locSouth.meta = south;
  }

  private tryBuild(random: Random): [Metalocation, Metalocation] | undefined {
    const ts = this.origNorth.tileset;
    const ms = this.locNorth.rom.metascreens;
    const w = this.origNorth.width;  // 5
    const h = this.origNorth.height; // 9
    if (w !== 5 || h !== 9) return undefined;

    // Corners: row 4 is the mountain ridge (corners[4] and corners[5] all 0),
    // dividing North basin (rows 0..3) and South basin (rows 5..8).
    const corners: number[][] = Array.from({length: h + 1}, (_, y) =>
      Array.from({length: w + 1}, (_, x) =>
        (y === 0 || y === 4 || y === 5 || y === h || x === 0 || x === w) ? 0 : 1
      )
    );
    const pinnedCorners = new Set<number>();
    const pinnedScreens = new Map<Pos, Metascreen>();

    const pinCorner = (cx: number, cy: number, val: number): boolean => {
      const k = (cy << 4) | cx;
      if (pinnedCorners.has(k) && corners[cy][cx] !== val) return false;
      corners[cy][cx] = val;
      pinnedCorners.add(k);
      return true;
    };
    const pinScreenMask = (sx: number, sy: number, mask: number, scr: Metascreen): boolean => {
      const pos = (sy << 4) | sx;
      if (pinnedScreens.has(pos)) return false;
      const checks: Array<[number, number, number]> = [
        [sx, sy, (mask >> 3) & 1],
        [sx + 1, sy, (mask >> 2) & 1],
        [sx, sy + 1, (mask >> 1) & 1],
        [sx + 1, sy + 1, mask & 1],
      ];
      for (const [cx, cy, v] of checks) {
        if (cx < 0 || cx > w || cy < 0 || cy > h) return false;
        const k = (cy << 4) | cx;
        if (pinnedCorners.has(k) && corners[cy][cx] !== v) return false;
        if ((cx === 0 || cx === w || cy === 0 || cy === 4 || cy === 5 || cy === h) && v !== 0) return false;
      }
      for (const [cx, cy, v] of checks) pinCorner(cx, cy, v);
      pinnedScreens.set(pos, scr);
      return true;
    };
    const maskAt = (sx: number, sy: number): number =>
      (corners[sy][sx] << 3) | (corners[sy][sx + 1] << 2) |
      (corners[sy + 1][sx] << 1) | corners[sy + 1][sx + 1];

    // 1. Pick north river column nrx in {2, 3} and valleyBridge column bx < nrx
    //    so exitS at (bx, 3) connects to the south side of riverWE_woodenBridge at (1, 2).
    const nrx = random.pick([2, 3, 3]);
    const bx = random.pick(range(1, nrx - 1)); // 1 (if nrx=2) or 1..2 (if nrx=3)
    const seamlessPos = (4 << 4) | bx;

    // Pin chokepoint valleyBridge on row 4 with exitS above (row 3) and exitN below (row 5).
    pinnedScreens.set(seamlessPos, ms.valleyBridge);
    if (!pinScreenMask(bx, 3, MASK_OOMM, ms.exitS)) return undefined;
    if (!pinScreenMask(bx, 5, MASK_MMOO, ms.exitN)) return undefined;

    // 2. Pin North basin Portoa bridge (col 0, row 2) and one-way Portoa slope.
    //    When slopeStandalone + cornerNW_portoaRiver are available, decouple
    //    caveAbovePortoa + slopeStandalone onto any open north column (1..nrx-1)
    //    most of the time so Waterfall Valley's NW corner isn't static!
    const pickRiverWE = () =>
      hasScreen(ts, ms.riverWE_plain) && random.next() < 0.7 ? ms.riverWE_plain : ms.riverWE;
    const canDecoupleSlope =
      hasScreen(ts, ms.slopeStandalone) && hasScreen(ts, ms.cornerNW_portoaRiver) && nrx >= 3;
    const decoupleSlope = canDecoupleSlope && random.next() < 0.75;
    let caveAbovePortoaPos: Pos = 0x00;

    if (decoupleSlope) {
      const slopeX = 1; // 2 cols west of nrx=3 so (2,1)=0 never conflicts with boundaryN_waterfallCave at (3,0)
      caveAbovePortoaPos = slopeX;
      pinnedScreens.set(0x00, ms.overworldEmpty);
      pinCorner(0, 0, 0); pinCorner(1, 0, 0); pinCorner(0, 1, 0);
      if (!pinScreenMask(0, 1, MASK_MMMO, ms.cornerNW_portoaRiver)) return undefined;
      if (!pinScreenMask(0, 2, MASK_MOMO, ms.bridgeToPortoa)) return undefined;
      // Place caveAbovePortoa (MMMM) at (slopeX, 0) above slopeStandalone (MMOO) at (slopeX, 1)
      if (!pinScreenMask(slopeX, 0, MASK_MMMM, ms.caveAbovePortoa)) return undefined;
      if (!pinScreenMask(slopeX, 1, MASK_MMOO, ms.slopeStandalone)) return undefined;
    } else {
      pinnedScreens.set(0x00, ms.caveAbovePortoa);
      pinCorner(0, 0, 0); pinCorner(1, 0, 0); pinCorner(0, 1, 0);
      if (!pinScreenMask(0, 1, MASK_MMMO, ms.slopeAbovePortoa)) return undefined;
      if (!pinScreenMask(0, 2, MASK_MOMO, ms.bridgeToPortoa)) return undefined;
    }

    const woodenBx = random.pick(range(1, nrx - 1));
    for (let x = 1; x < nrx; x++) {
      const scr = x === woodenBx ? ms.riverWE_woodenBridge : pickRiverWE();
      if (!pinScreenMask(x, 2, MASK_OOOO, scr)) return undefined;
    }
    if (!pinScreenMask(nrx, 0, MASK_MMOO, ms.boundaryN_waterfallCave)) return undefined;
    if (!pinScreenMask(nrx, 1, MASK_OOOO, ms.riverNS_bridge)) return undefined;
    if (!pinScreenMask(nrx, 2, MASK_OOOO, ms.riverBranchNWS)) return undefined;
    if (!pinScreenMask(nrx, 3, MASK_OOMM, ms.riverBoundaryS_waterfall)) return undefined;

    // Wire North exits.
    const placedNorth: PlacedExit[] = [];
    const northDeferredCaves: Array<{pos: Pos; type: ConnectionType}> = [];
    for (const [pos, type] of this.origNorth.exits()) {
      if (type.startsWith('seamless')) continue;
      const scr = this.origNorth.get(pos);
      if (scr === ms.caveAbovePortoa) {
        placedNorth.push({origPos: pos, origType: type, newPos: caveAbovePortoaPos, newType: type});
      } else if (scr === ms.bridgeToPortoa) {
        placedNorth.push({origPos: pos, origType: type, newPos: 0x20, newType: type});
      } else if (scr === ms.boundaryN_waterfallCave) {
        placedNorth.push({origPos: pos, origType: type, newPos: nrx, newType: type});
      } else if (type === 'cave') {
        northDeferredCaves.push({pos, type});
      } else {
        return undefined;
      }
    }

    // 3. Pin South basin (rows 5..8): river at srx in {2, 3} with srx >= bx so the open west
    //    corridor (col srx-1) always connects exitN (bx,5) to Lime Tree Valley (0,8) and
    //    riverNS_bridge (srx,7) — 100% traversable with Sword of Water only (no Flight)!
    const srx = random.pick([2, 3].filter(c => c >= bx));
    if (!pinScreenMask(srx, 6, MASK_OOOO, ms.riverBendSE)) return undefined;
    for (let x = srx + 1; x <= 3; x++) {
      if (!pinScreenMask(x, 6, MASK_OOOO, pickRiverWE())) return undefined;
    }
    if (!pinScreenMask(4, 6, MASK_OMOM, ms.riverBoundaryE_waterfall)) return undefined;
    if (!pinScreenMask(srx, 7, MASK_OOOO, ms.riverNS_bridge)) return undefined;
    if (!pinScreenMask(srx, 8, MASK_OOMM, ms.riverBoundaryS_waterfall)) return undefined;

    // Wire South exits (Lime Tree Valley edge:left + Kirisa Plant Cave 1 cave).
    const placedSouth: PlacedExit[] = [];
    const southDeferredCaves: Array<{pos: Pos; type: ConnectionType}> = [];
    for (const [pos, type] of this.origSouth.exits()) {
      if (type.startsWith('seamless')) continue;
      if (type === 'edge:left') {
        if (!pinScreenMask(0, 8, MASK_MOMM, ms.exitW_southwest)) return undefined;
        placedSouth.push({origPos: pos, origType: type, newPos: 0x80, newType: 'edge:left'});
      } else if (type === 'cave') {
        southDeferredCaves.push({pos, type});
      } else {
        return undefined;
      }
    }

    // 4. Shuffle deferred caves across North (rows 0..3) and South (rows 5..8),
    //    ensuring the east side of each river's ice bridge gets a cave so every
    //    water-separated sub-region has something interesting!
    const allDeferredCaves: Array<{pos: Pos; type: ConnectionType; origSide: 'N' | 'S'}> = random.shuffle([
      ...northDeferredCaves.map(c => ({...c, origSide: 'N' as const})),
      ...southDeferredCaves.map(c => ({...c, origSide: 'S' as const})),
    ]);
    const placeOneCave = (
      ex: {pos: Pos; type: ConnectionType; origSide: 'N' | 'S'},
      yMin: number,
      yMax: number,
      xMin: number,
      out: PlacedExit[],
    ): boolean => {
      const slots: Array<{pos: Pos; scr: Metascreen}> = [];
      for (let y = yMin; y <= yMax; y++) {
        for (let x = xMin; x < w; x++) {
          const p = (y << 4) | x;
          if (pinnedScreens.has(p)) continue;
          const m = maskAt(x, y);
          if (m === MASK_MMOO && hasScreen(ts, ms.boundaryN_cave)) slots.push({pos: p, scr: ms.boundaryN_cave});
          if (m === MASK_MOMO && hasScreen(ts, ms.boundaryW_cave)) slots.push({pos: p, scr: ms.boundaryW_cave});
          if (m === MASK_MOMO && hasScreen(ts, ms.boundaryW_insetCave)) slots.push({pos: p, scr: ms.boundaryW_insetCave});
          if (m === MASK_OMOM && hasScreen(ts, ms.boundaryE_cave)) slots.push({pos: p, scr: ms.boundaryE_cave});
          if (m === MASK_OMMM && hasScreen(ts, ms.cornerSE_cave)) slots.push({pos: p, scr: ms.cornerSE_cave});
        }
      }
      if (!slots.length) return false;
      const pick = random.pick(slots);
      pinnedScreens.set(pick.pos, pick.scr);
      out.push({origPos: ex.pos, origType: ex.type, newPos: pick.pos, newType: 'cave', origSide: ex.origSide});
      return true;
    };
    let placedEastNorth = false;
    let placedEastSouth = false;
    for (const ex of allDeferredCaves) {
      if (!placedEastNorth && placeOneCave(ex, 0, 3, nrx + 1, placedNorth)) {
        placedEastNorth = true;
      } else if (!placedEastSouth && placeOneCave(ex, 7, 8, srx + 1, placedSouth)) {
        placedEastSouth = true;
      } else {
        const goNorth = random.next() < 0.5;
        if (goNorth) {
          if (!placeOneCave(ex, 0, 3, 0, placedNorth) && !placeOneCave(ex, 5, 8, 0, placedSouth)) return undefined;
        } else {
          if (!placeOneCave(ex, 5, 8, 0, placedSouth) && !placeOneCave(ex, 0, 3, 0, placedNorth)) return undefined;
        }
      }
    }

    // 5. Populate identical 5x9 grids for North ($40) and South ($41).
    const north = new Metalocation(this.locNorth.id, ts, h, w);
    const south = new Metalocation(this.locSouth.id, ts, h, w);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const pos = (y << 4) | x;
        let scr = pinnedScreens.get(pos);
        if (!scr) {
          const pool = standardPoolFor(ts, maskAt(x, y));
          if (!pool.length) return undefined;
          scr = random.pick(pool);
        }
        north.set(pos, scr);
        south.set(pos, scr);
      }
    }

    this.placedNorth = placedNorth;
    this.placedSouth = placedSouth;
    this.seamlessPos = seamlessPos;
    return [north, south];
  }
}
