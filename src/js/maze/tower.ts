import {Random} from '../random';
import {Location} from '../rom/location';
import {Metalocation, Pos} from '../rom/metalocation';
import {ConnectionType} from '../rom/metascreendata';
import {MazeShuffle} from './maze';

/**
 * Synchronized 4-floor shuffler for the Tower ($59 Tower 1, $5a Tower 2,
 * $5b Tower 3, $5c Tower Outside Mesia). All four locations share a single
 * 6x4 screen grid (rows y=3..0) connected by seamless vertical stairwells:
 *   Row 3 ($59): Tower Entrance door -> up-stair at x12
 *   Row 2 ($5a): down-stair at x12   -> up-stair at x23
 *   Row 1 ($5b): down-stair at x23   -> up-stair at x34
 *   Row 0 ($5c): down-stair at x34, Mesia door (xMesia), Dyna stair (xDyna)
 *
 * Randomizes each floor's active horizontal span, stair columns, entrance
 * door, Mesia door, and Dyna exit while keeping seamless stair triggers
 * ($a1, $a2), background scrollers ($da), and robot-door spawns aligned.
 */
export class TowerShuffle implements MazeShuffle {
  private readonly origs: readonly Metalocation[];
  private metas: Metalocation[] = [];
  private lastRandom: Random = new Random(1);
  private layout?: {
    spans: Array<[number, number]>; // [L, R] per row y=0..3
    xIn: number;
    x12: number;
    x23: number;
    x34: number;
    xMesia: number;
    xDyna: number;
  };
  attempt = 0;
  readonly maxAttempts = 50;

  constructor(
    readonly loc1: Location,
    readonly loc2: Location,
    readonly loc3: Location,
    readonly locMesia: Location,
  ) {
    this.origs = [loc1.meta, loc2.meta, loc3.meta, locMesia.meta];
  }

  get meta(): Metalocation | undefined {
    return this.metas[0];
  }

  toString(): string {
    return `TowerShuffle(${this.loc1}): ${this.attempt}/${this.maxAttempts}`;
  }

  shuffle(random: Random): void {
    this.lastRandom = random;
    this.metas = [];
    const ts = this.origs[0].tileset;
    const ms = this.loc1.rom.metascreens;
    const w = this.origs[0].width;  // 6
    const h = this.origs[0].height; // 4
    if (w < 6 || h < 4) throw new Error(`Unexpected Tower dimensions ${w}x${h}`);

    for (this.attempt = 1; this.attempt <= this.maxAttempts; this.attempt++) {
      // Active columns per row lie inside [1 .. w - 2] = [1 .. 4].
      const cols = [1, 2, 3, 4];
      const pickSpan = (required: number[]): [number, number] => {
        let l = Math.min(...required);
        let r = Math.max(...required);
        // Ensure at least 3 active screens on every floor for robots/variety.
        while (r - l + 1 < 3) {
          if (l > 1 && (r >= 4 || random.next() < 0.5)) l--;
          else if (r < 4) r++;
          else break;
        }
        // Optionally expand to 4 screens wide.
        if (r - l + 1 < 4 && random.next() < 0.55) {
          if (l > 1 && (r >= 4 || random.next() < 0.5)) l--;
          else if (r < 4) r++;
        }
        return [l, r];
      };

      // Pick distinct stair/door columns on each floor.
      const xIn = random.pick(cols);
      const x12 = random.pick(cols.filter(x => x !== xIn));
      const x23 = random.pick(cols.filter(x => x !== x12));
      const x34 = random.pick(cols.filter(x => x !== x23));
      const row0Rest = random.shuffle(cols.filter(x => x !== x34));
      const xMesia = row0Rest[0];
      const xDyna = row0Rest[1];

      const spans: Array<[number, number]> = [
        pickSpan([x34, xMesia, xDyna]), // y=0 ($5c Tower Outside Mesia)
        pickSpan([x23, x34]),           // y=1 ($5b Tower 3)
        pickSpan([x12, x23]),           // y=2 ($5a Tower 2)
        pickSpan([xIn, x12]),           // y=3 ($59 Tower 1)
      ];

      // Build the shared 6x4 grid for all four Tower locations.
      const grid: Array<Array<typeof ms.towerEdgeE>> = Array.from(
        {length: h},
        () => new Array(w).fill(ms.towerEdgeE),
      );
      for (let y = 0; y < h; y++) {
        const [l, r] = spans[y];
        for (let x = l; x <= r; x++) {
          grid[y][x] = ms.towerRobotDoor;
        }
      }
      // Row 3 (Tower 1): entrance door + up-stair to Row 2
      grid[3][xIn] = ms.towerDoor;
      grid[3][x12] = ms.towerPlain_upStair;
      // Row 2 (Tower 2): down-stair from Row 3 + up-stair to Row 1
      grid[2][x12] = ms.towerRobotDoor_downStair;
      grid[2][x23] = ms.towerPlain_upStair;
      // Row 1 (Tower 3): down-stair from Row 2 + up-stair to Row 0
      grid[1][x23] = ms.towerRobotDoor_downStair;
      grid[1][x34] = ms.towerPlain_upStair;
      // Row 0 (Tower Outside Mesia): down-stair from Row 1 + Mesia door + Dyna stair
      grid[0][x34] = ms.towerRobotDoor_downStair;
      grid[0][xMesia] = ms.towerDoor;
      grid[0][xDyna] = ms.towerPlain_upStair;

      const locs = [this.loc1, this.loc2, this.loc3, this.locMesia];
      this.metas = locs.map(loc => {
        const m = new Metalocation(loc.id, ts, h, w);
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            m.set((y << 4) | x, grid[y][x]);
          }
        }
        return m;
      });
      this.layout = {spans, xIn, x12, x23, x34, xMesia, xDyna};
      return;
    }
    throw new Error(`TowerShuffle failed after ${this.maxAttempts} attempts`);
  }

  finish(): void {
    if (this.metas.length !== 4 || !this.layout) return;
    const [m1, m2, m3, m4] = this.metas;
    const [o1, , , o4] = this.origs;
    const {spans, xIn, x12, x23, x34, xMesia, xDyna} = this.layout;
    const ms = this.loc1.rom.metascreens;

    // 1. Wire external exits (Tower Entrance <-> Tower 1, Tower Outside Mesia <-> Mesia & Dyna).
    const wireExternal = (
      orig: Metalocation,
      next: Metalocation,
      type: ConnectionType,
      newPos: Pos,
    ) => {
      for (const [, t, dest] of orig.exits()) {
        if (t !== type) continue;
        next.setExitOneWay(newPos, type, dest);
        const [destLocPos, destType] = dest;
        const destLoc = this.loc1.rom.locations[destLocPos >>> 8];
        destLoc.meta.setExitOneWay(destLocPos & 0xff, destType, [(next.id << 8) | newPos, type]);
        break;
      }
    };
    wireExternal(o1, m1, 'cave', 0x30 | xIn);
    wireExternal(o4, m4, 'cave', 0x00 | xMesia);
    wireExternal(o4, m4, 'edge:top', 0x00 | xDyna);

    // 2. Wire seamless vertical stair transitions between adjacent Tower floors.
    m1.setExitOneWay(0x20 | x12, 'seamless:up', [(m2.id << 8) | (0x20 | x12), 'seamless:down']);
    m2.setExitOneWay(0x30 | x12, 'seamless:down', [(m1.id << 8) | (0x20 | x12), 'seamless:up']);

    m2.setExitOneWay(0x10 | x23, 'seamless:up', [(m3.id << 8) | (0x10 | x23), 'seamless:down']);
    m3.setExitOneWay(0x20 | x23, 'seamless:down', [(m2.id << 8) | (0x10 | x23), 'seamless:up']);

    m3.setExitOneWay(0x00 | x34, 'seamless:up', [(m4.id << 8) | (0x00 | x34), 'seamless:down']);
    m4.setExitOneWay(0x10 | x34, 'seamless:down', [(m3.id << 8) | (0x00 | x34), 'seamless:up']);

    // 3. Relocate spawns per floor (triggers $a1/$a2 -> stair landings, scroller $da -> left edge,
    //    robot-door monsters $51 -> robotDoor screens, other monsters -> active floor screens).
    const floorConfig: Array<{loc: Location; meta: Metalocation; y: number; landX?: number}> = [
      {loc: this.loc1, meta: m1, y: 3},
      {loc: this.loc2, meta: m2, y: 2, landX: x12},
      {loc: this.loc3, meta: m3, y: 1, landX: x23},
      {loc: this.locMesia, meta: m4, y: 0},
    ];
    for (const {loc, meta, y, landX} of floorConfig) {
      const [l, r] = spans[y];
      const activeScreens: Pos[] = [];
      const robotDoorScreens: Pos[] = [];
      for (let x = l; x <= r; x++) {
        const p = (y << 4) | x;
        activeScreens.push(p);
        const s = meta.get(p);
        if (s === ms.towerRobotDoor || s === ms.towerRobotDoor_downStair) {
          robotDoorScreens.push(p);
        }
      }
      const doorPool = robotDoorScreens.length ? robotDoorScreens : activeScreens;
      for (const sp of loc.spawns) {
        if (!sp.used) continue;
        if (sp.isTrigger() && landX != null) {
          sp.screen = (y << 4) | landX;
        } else if (sp.type === 4 && sp.id === 0xda) {
          sp.screen = (y << 4) | l;
        } else if (sp.isMonster()) {
          if (sp.id === 0x51) {
            sp.screen = this.lastRandom.pick(doorPool);
          } else {
            sp.screen = this.lastRandom.pick(activeScreens);
          }
        }
      }
      meta.freeFlags = new Set(loc.meta.freeFlags);
      loc.meta = meta;
    }
  }
}
