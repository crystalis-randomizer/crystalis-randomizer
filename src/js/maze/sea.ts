import {Random} from '../random';
import {Location} from '../rom/location';
import {Metalocation} from '../rom/metalocation';
import {Metascreen} from '../rom/metascreen';
import {ConnectionType} from '../rom/metascreendata';
import {MazeShuffle} from './maze';

type Pos = number;

// 4-bit corner mask: NW(8) | NE(4) | SW(2) | SE(1), where 0 = land/rock, 1 = water
const MASK_MMMM = 0b0000;
const MASK_MMMO = 0b0001;
const MASK_MMOM = 0b0010;
const MASK_MMOO = 0b0011;
const MASK_MOMM = 0b0100;
const MASK_MOMO = 0b0101;
const MASK_MOOO = 0b0111;
const MASK_OMMM = 0b1000;
const MASK_OMOM = 0b1010;
const MASK_OMOO = 0b1011;
const MASK_OOMM = 0b1100;
const MASK_OOMO = 0b1101;
const MASK_OOOM = 0b1110;
const MASK_OOOO = 0b1111;

interface PlacedExit {
  origPos: Pos;
  origType: ConnectionType;
  newPos: Pos;
  newType: ConnectionType;
}

/**
 * Corner-lattice archipelago shuffler for Angry Sea ($60, 8x9, `sea` tileset).
 * Randomizes the waterfall/whirlpool-blocker row, places the Ocean Shrine
 * anywhere below the waterfall, places Joel Island, Evil Spirit Island,
 * Underground Channel, and Swan exit, nucleates islands, and verifies full
 * open-water connectivity.
 */
export class SeaShuffle implements MazeShuffle {
  private readonly orig: Metalocation;
  meta: Metalocation | undefined;
  private placedExits: PlacedExit[] = [];
  private origBlockerPos: Pos = 0x21;
  private newBlockerPos: Pos = 0x21;
  private origShrinePos: Pos = 0x30;
  private newShrinePos: Pos = 0x30;
  private lastRandom: Random = new Random(1);
  attempt = 0;
  readonly maxAttempts = 200;

  constructor(readonly loc: Location) {
    this.orig = loc.meta;
  }

  toString(): string {
    return `SeaShuffle(${this.loc}): ${this.attempt}/${this.maxAttempts}`;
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
    throw new Error(`SeaShuffle(${this.loc}) failed after ${this.maxAttempts} attempts`);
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
    const blockerFlag = this.orig.customFlags.get(this.origBlockerPos);
    if (blockerFlag) meta.customFlags.set(this.newBlockerPos, blockerFlag);
    const shrineFlag = this.orig.customFlags.get(this.origShrinePos);
    if (shrineFlag) meta.customFlags.set(this.newShrinePos, shrineFlag);

    // Relocate non-exit triggers ($84 on whirlpoolBlocker, $af on oceanShrine)
    // around transferSpawns() so transferSpawns() doesn't reject them as unmapped.
    const specialSpawns: Array<{spawn: Location['spawns'][number]; newScreen: Pos}> = [];
    const remainingSpawns: Location['spawns'] = [];
    for (const sp of this.loc.spawns) {
      if (sp.used && sp.isTrigger() && sp.screen === this.origBlockerPos) {
        specialSpawns.push({spawn: sp, newScreen: this.newBlockerPos});
      } else if (sp.used && sp.isTrigger() && sp.screen === this.origShrinePos) {
        specialSpawns.push({spawn: sp, newScreen: this.newShrinePos});
      } else {
        remainingSpawns.push(sp);
      }
    }
    this.loc.spawns = remainingSpawns;

    meta.transferSpawns(this.orig, this.lastRandom);

    for (const {spawn, newScreen} of specialSpawns) {
      spawn.screen = newScreen;
      this.loc.spawns.push(spawn);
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
    const w = this.orig.width;  // 8
    const h = this.orig.height; // 9

    // Locate vanilla special screens.
    let origBlockerPos: Pos = 0x21;
    let origShrinePos: Pos = 0x30;
    for (const p of this.orig.allPos()) {
      const s = this.orig.get(p);
      if (s === ms.whirlpoolBlocker) origBlockerPos = p;
      else if (s === ms.oceanShrine) origShrinePos = p;
    }

    // Initialize corner lattice: open water (1) in interior & E/W water edges,
    // land (0) on row 0 top & row h bottom.
    const corners: number[][] = Array.from({length: h + 1}, (_, y) =>
      Array.from({length: w + 1}, (_, _x) => (y === 0 || y === h) ? 0 : 1),
    );
    const pinnedCorners = new Set<number>();
    const pinnedScreens = new Map<Pos, Metascreen>();
    const placed: PlacedExit[] = [];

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

    // 1. Row 0 & Row 1: Northern coastline (alternating cornerNE / cornerNW / beachExitN
    //    above bendNE / bendNW, matching vanilla's northern cliff wall).
    const swanX = random.pick([1, 3, 5]);
    for (let x = 0; x < w; x++) {
      if (x === swanX) {
        if (!pinScreenMask(x, 0, MASK_MMMO, ms.beachExitN)) return undefined;
      } else if (x % 2 === 0) {
        if (!pinScreenMask(x, 0, MASK_MMOM, ms.cornerNE)) return undefined;
      } else {
        if (!pinScreenMask(x, 0, MASK_MMMO, ms.cornerNW)) return undefined;
      }
    }
    for (let x = 0; x < w; x++) {
      if (x % 2 === 0) {
        if (!pinScreenMask(x, 1, MASK_OMOO, ms.bendNE)) return undefined;
      } else {
        if (!pinScreenMask(x, 1, MASK_MOOO, ms.bendNW)) return undefined;
      }
    }

    // 2. Waterfall row wfY = 2 (or 3, with open water on row 2): entire row is waterfall
    //    except one randomized whirlpoolBlocker column wbX in {1..w-2}.
    const wfY = random.pick([2, 3]);
    const wbX = 1 + random.nextInt(w - 2);
    const newBlockerPos = (wfY << 4) | wbX;
    for (let x = 0; x < w; x++) {
      const scr = x === wbX ? ms.whirlpoolBlocker : ms.waterfall;
      if (!pinScreenMask(x, wfY, MASK_OOOO, scr)) return undefined;
    }

    // 3. Pin Boat House + Boat Channel at east edge (6, boatY) and (7, boatY)
    //    with boatY randomized in {6, 7, 8} (or {7, 8} when wfY == 3), so the
    //    Portoa boat channel can land on different rows while staying below the waterfall.
    const boatY = random.pick(wfY <= 2 ? [6, 7, 8] : [7, 8]);
    const boatHousePos: Pos = (boatY << 4) | 6;
    const boatChanPos: Pos = (boatY << 4) | 7;
    if (!pinScreenMask(6, boatY, MASK_OMMM, ms.beachCabinEntrance)) return undefined;
    pinnedScreens.set(boatChanPos, ms.boatChannel);
    pinCorner(7, boatY, 0); pinCorner(8, boatY, 0);
    pinCorner(7, boatY + 1, 0); pinCorner(8, boatY + 1, 0);
    if (!pinScreenMask(5, boatY, MASK_MOMM, ms.cornerSW)) return undefined;
    if (!pinScreenMask(7, boatY - 1, MASK_OMMM, ms.cornerSE)) return undefined;
    // If boatY < 8, keep solid peninsula land below (6..7, boatY+1..8) so the boat
    // channel doesn't expose an open bottom edge.
    for (let y = boatY + 1; y < h; y++) {
      pinCorner(6, y + 1, 0);
      pinCorner(7, y + 1, 0);
      pinCorner(8, y + 1, 0);
    }

    // 4. Pin Ocean Shrine anywhere below the waterfall (y in wfY+1 .. 6, x in 0..w-1).
    const shrineY = wfY + 1 + random.nextInt(Math.max(1, 6 - wfY));
    const shrineX = random.nextInt(w);
    const newShrinePos = (shrineY << 4) | shrineX;
    if (!pinScreenMask(shrineX, shrineY, MASK_OOOO, ms.oceanShrine)) return undefined;

    // 5. Pin Joel Island (lighthouseEntrance MASK_OMOO + beachCave MASK_MMOO) below waterfall.
    let joelPos: Pos | undefined;
    let beachCavePos: Pos | undefined;
    const joelCands: Array<[number, number]> = [];
    for (let y = wfY + 2; y <= 6; y++) {
      for (let x = 1; x <= w - 3; x++) joelCands.push([x, y]);
    }
    for (const [jx, jy] of random.shuffle(joelCands)) {
      // Need (jx, jy) = lighthouseEntrance (OMOO) and (jx+1, jy) = beachCave (MMOO)
      if (!pinnedScreens.has((jy << 4) | jx) && !pinnedScreens.has((jy << 4) | (jx + 1))) {
        const snap = new Map(pinnedScreens);
        const snapC = new Set(pinnedCorners);
        const origC = corners.map(r => [...r]);
        if (pinScreenMask(jx, jy, MASK_OMOO, ms.lighthouseEntrance) &&
            pinScreenMask(jx + 1, jy, MASK_MMOO, ms.beachCave)) {
          joelPos = (jy << 4) | jx;
          beachCavePos = (jy << 4) | (jx + 1);
          break;
        }
        // rollback
        pinnedScreens.clear(); for (const [k, v] of snap) pinnedScreens.set(k, v);
        pinnedCorners.clear(); for (const k of snapC) pinnedCorners.add(k);
        for (let r = 0; r <= h; r++) corners[r] = origC[r];
      }
    }
    if (joelPos == null || beachCavePos == null) return undefined;

    // 6. Pin Evil Spirit Island (boundaryN_cave, MASK_MMOO) below waterfall.
    let esiPos: Pos | undefined;
    const esiCands: Array<[number, number]> = [];
    for (let y = wfY + 2; y <= 6; y++) {
      for (let x = 1; x <= w - 2; x++) esiCands.push([x, y]);
    }
    for (const [ex, ey] of random.shuffle(esiCands)) {
      if (pinScreenMask(ex, ey, MASK_MMOO, ms.boundaryN_cave)) {
        esiPos = (ey << 4) | ex;
        break;
      }
    }
    if (esiPos == null) return undefined;

    // 7. Pin Underground Channel (cornerSE_cave, MASK_OMMM) on row 8 (x in 1..4).
    let ucPos: Pos | undefined;
    for (const ux of random.shuffle([1, 2, 3, 4])) {
      if (pinScreenMask(ux, 8, MASK_OMMM, ms.cornerSE_cave)) {
        ucPos = (8 << 4) | ux;
        break;
      }
    }
    if (ucPos == null) return undefined;

    // 8. Pin 1-2 decorative whirlpoolOpen screens on open water below waterfall.
    let wpCount = 0;
    const wpCands: Array<[number, number]> = [];
    for (let y = wfY + 1; y <= 6; y++) {
      for (let x = 0; x < w; x++) wpCands.push([x, y]);
    }
    for (const [wx, wy] of random.shuffle(wpCands)) {
      if (wpCount >= 2) break;
      if (pinScreenMask(wx, wy, MASK_OOOO, ms.whirlpoolOpen)) wpCount++;
    }

    // 9. Grow organic land islands/coastlines by flipping unpinned corners to 0 while
    //    keeping zero saddles and full open-water connectivity!
    const isWaterConnected = () => {
      const waterCells: number[] = [];
      const waterSet = new Set<number>();
      for (let y = 1; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const p = (y << 4) | x;
          if (pinnedScreens.get(p) === ms.boatChannel) continue;
          if (maskAt(x, y) !== MASK_MMMM) {
            waterCells.push(p);
            waterSet.add(p);
          }
        }
      }
      if (waterCells.length <= 1) return true;
      const seen = new Set<number>([waterCells[0]]);
      const q = [waterCells[0]];
      while (q.length) {
        const cur = q.pop()!;
        const cx = cur & 0xf, cy = cur >>> 4;
        const m = maskAt(cx, cy);
        if (cx + 1 < w && (m & 0b0101)) { const nb = (cy << 4) | (cx + 1); if (waterSet.has(nb) && !seen.has(nb)) { seen.add(nb); q.push(nb); } }
        if (cx > 0 && (m & 0b1010)) { const nb = (cy << 4) | (cx - 1); if (waterSet.has(nb) && !seen.has(nb)) { seen.add(nb); q.push(nb); } }
        if (cy + 1 < h && (m & 0b0011)) { const nb = ((cy + 1) << 4) | cx; if (waterSet.has(nb) && !seen.has(nb)) { seen.add(nb); q.push(nb); } }
        if (cy > 0 && (m & 0b1100)) { const nb = ((cy - 1) << 4) | cx; if (waterSet.has(nb) && !seen.has(nb)) { seen.add(nb); q.push(nb); } }
      }
      return seen.size === waterCells.length;
    };

    // Ensure no saddles or unrepresentable masks (e.g. unpinned MASK_MMOO) exist after initial pins.
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (!pinnedScreens.has((y << 4) | x) && !this.seaScreenForMask(maskAt(x, y))) {
          return undefined;
        }
      }
    }
    if (!isWaterConnected()) return undefined;

    // Encroach a handful of coastal/island land corners for organic archipelago feel.
    const extraLand = 4 + random.nextInt(6);
    for (let step = 0; step < extraLand; step++) {
      const cands: Array<[number, number]> = [];
      for (let cy = wfY + 1; cy < h; cy++) {
        for (let cx = 0; cx <= w; cx++) {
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
            if (pinnedScreens.has((sy << 4) | sx) || !this.seaScreenForMask(maskAt(sx, sy))) {
              ok = false;
            }
          }
        }
        if (ok && !isWaterConnected()) ok = false;
        if (ok) { flipped = true; break; }
        corners[cy][cx] = 1;
      }
      if (!flipped) break;
    }

    // 10. Wire all original exits to their new positions.
    for (const [pos, type] of this.orig.exits()) {
      const scr = this.orig.get(pos);
      if (scr === ms.beachExitN) {
        placed.push({origPos: pos, origType: type, newPos: swanX, newType: type});
      } else if (scr === ms.boatChannel) {
        placed.push({origPos: pos, origType: type, newPos: boatChanPos, newType: type});
      } else if (scr === ms.beachCabinEntrance) {
        placed.push({origPos: pos, origType: type, newPos: boatHousePos, newType: type});
      } else if (scr === ms.lighthouseEntrance) {
        placed.push({origPos: pos, origType: type, newPos: joelPos, newType: type});
      } else if (scr === ms.beachCave) {
        placed.push({origPos: pos, origType: type, newPos: beachCavePos, newType: type});
      } else if (scr === ms.boundaryN_cave) {
        placed.push({origPos: pos, origType: type, newPos: esiPos, newType: type});
      } else if (scr === ms.cornerSE_cave) {
        placed.push({origPos: pos, origType: type, newPos: ucPos, newType: type});
      } else {
        return undefined;
      }
    }

    // 11. Materialize Metalocation from corner masks.
    const meta = new Metalocation(this.loc.id, ts, h, w);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = (y << 4) | x;
        let scr = pinnedScreens.get(p);
        if (!scr) {
          scr = this.seaScreenForMask(maskAt(x, y));
          if (!scr) return undefined;
        }
        meta.set(p, scr);
      }
    }

    this.placedExits = placed;
    this.origBlockerPos = origBlockerPos;
    this.newBlockerPos = newBlockerPos;
    this.origShrinePos = origShrinePos;
    this.newShrinePos = newShrinePos;
    return meta;
  }

  private seaScreenForMask(mask: number): Metascreen | undefined {
    const ms = this.loc.rom.metascreens;
    switch (mask) {
      case MASK_MMMM: return ms.overworldEmpty;
      case MASK_OOOO: return ms.open;
      case MASK_MMMO: return ms.cornerNW;
      case MASK_MMOM: return ms.cornerNE;
      case MASK_MOMM: return ms.cornerSW;
      case MASK_OMMM: return ms.cornerSE;
      case MASK_OOMM: return ms.boundaryS;
      case MASK_MOMO: return ms.boundaryW;
      case MASK_OMOM: return ms.boundaryE;
      case MASK_MOOO: return ms.bendNW;
      case MASK_OMOO: return ms.bendNE;
      case MASK_OOMO: return ms.bendWS;
      case MASK_OOOM: return ms.bendSE;
      // Note: sea tileset has no plain boundaryN (only boundaryN_cave/beachCave),
      // so MASK_MMOO without a pinned cave rejects this candidate and retries.
      default: return undefined;
    }
  }
}
