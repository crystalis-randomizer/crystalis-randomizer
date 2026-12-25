// Shuffle areas.
// This is done _after_ shuffling houses.  There's a few possible
// approaches to this.  Here we simply enumerate the areas (not
// using the data in rom/location, since we actually want to base
// things on the exits rather than the locations) and do swaps on
// pairs of exits, maintaining a graph of areas.  By defining the
// areas coarser or finer, we can control the craziness.

// TODO - can we set up an assumed-fill algorithm here where we
// start by assuming access to all (disconnected) areas, and then
// we pick an area and remove access to it until it's connected to
// an area we do have access to?  What would that end up doing?

import { Random } from '../random';
import { Rom } from '../rom';
import { ExitSpec, Pos } from '../rom/metalocation';
import { Location } from '../rom/location';
import { ConnectionType } from '../rom/metascreendata';
import { FlagSet } from '../flagset';
import { DefaultMap } from '../util';
import { UnionFind } from '../unionfind';
import { ShuffleData } from '../appatch';

interface Area {
  name: string;
  exits: Map<string, AreaExit>;
  //expectedExits: number;
}
interface AreaExit {
  conn: AreaConnection;
  dest: Area;
  destKey: string;
  locPos: number;
  exitType: string;
}

interface Exit {
  readonly loc: Location;
  readonly pos: Pos;
  readonly type: ConnectionType;
  readonly key: string;
  conn: AreaConnection|undefined; // cannot shuffle without
  reverse: Exit;
  shuffle: boolean;
  area: string;
  oneWay?: boolean; // can't go this way
  origRev: Exit;
}

const connMap = new Map<ConnectionType, AreaConnection>([
  ['stair:up', 'C'],
  ['edge:top', 'N'],
  ['edge:left', 'W'],
  ['edge:right', 'E'],
  ['cave', 'C'],
  ['door', 'C'],
  ['door2', 'C'],
  ['door3', 'C'],
  ['fortress', 'F'],
]);

type ExitDescriptor = readonly [Pos, ConnectionType, ExitSpec];
type ExitFinder = Pos|ConnectionType|readonly ExitFinder[];
type AreaConnection = 'N'|'S'|'W'|'E'|'C'|'X'|'F'|'O';
//type AreaExitSpec = readonly [AreaConnection, ExitFinder, Area, boolean?];
const connInverse = new Map<AreaConnection, AreaConnection>([
  ['N', 'S'],
  ['S', 'N'],
  ['E', 'W'],
  ['W', 'E'],
  ['C', 'X'],
  ['X', 'C'],
  ['F', 'O'],
  ['O', 'F'],
]);

function makeExit(loc: Location, [pos, type, [revLocPos, revType]]: ExitDescriptor): Exit {
  let conn = connMap.get(type) || connInverse.get(connMap.get(revType)!);
  let shuffle = false;
  const area = loc.id.toString(16);
  const key = (loc.id << 8 | pos).toString(16) + ' ' + type;
  const revLoc = loc.rom.locations[revLocPos >>> 8];
  const revPos = revLocPos & 0xff;
  const revKey = revLocPos.toString(16) + ' ' + revType;
  const revArea = revLoc.id.toString(16);
  const reverse: Exit = {
    loc: revLoc, pos: revPos, type: revType,
    area: revArea, key: revKey, reverse: null!, origRev: null!,
    get conn() { return connInverse.get(conn!); },
    set conn(c) { conn = connInverse.get(c!); },
    get shuffle() { return shuffle; },
    set shuffle(s) {
      if (s && !conn) throw new Error(`shuffle without conn`);
      shuffle = s;
    },
  };
  const exit: Exit = {
    loc, pos, type, key, reverse, area, origRev: reverse,
    get conn() { return conn; },
    set conn(c) { conn = c; },
    get shuffle() { return shuffle; },
    set shuffle(s) {
      if (s && !conn) throw new Error(`shuffle without conn`);
      shuffle = s;
    },
  };
  reverse.reverse = reverse.origRev = exit;
  return exit;
}

function matchExit(exit: Exit, finder: ExitFinder): boolean {
  if (typeof finder === 'string') return exit.type === finder;
  if (typeof finder === 'number') return exit.pos === finder;
  if (finder instanceof Location) return exit.reverse.loc === finder;
  return finder.every(f => matchExit(exit, f));
}

export function shuffleAreas(rom: Rom, flags: FlagSet, random: Random, predetermined?: ShuffleData) {
  if (!(flags.config.maps.shuffleAreaConnections > 0)) return;
  const {locations: loc} = rom;

  // Catalogue all the exits in the game
  const exits = new Map<string, Exit>();
  const exitsByLocation = new DefaultMap<Location, Exit[]>(() => []);
  for (const location of rom.locations) {
    for (const exitSpec of location.meta.exits()) {
      // NOTE: Cordel and Tower both break the 1:1 mapping between exits.
      // For Cordel, use the X-coordinate to only pick the "real" exit.
      // Skip Tower entirely, since we don't shuffle it.
      if (location === loc.CordelPlainEast && (exitSpec[0] & 0x0f) < 5) continue;
      if (location === loc.CordelPlainWest && (exitSpec[0] & 0x0f) > 4) continue;
      if (location.isTower()) continue;
      const exit = makeExit(location, exitSpec);
      // Skip the Fortune Teller entirely since it confuses the logic:
      // she doesn't actually connect the underground cave to portoa,
      // and it's irrelevant anyway since it's not required to go there.
      if (exit.loc === loc.Portoa_FortuneTeller) continue;
      if (exit.reverse.loc === loc.Portoa_FortuneTeller) continue;
      if (exits.has(exit.key)) continue;
      if (exits.has(exit.reverse.key)) {
        throw new Error(`Inconsistent exits: ${exit.key} | ${exit.reverse.key}`);
      }
      exits.set(exit.key, exit);
      exits.set(exit.reverse.key, exit.reverse);
      exitsByLocation.get(exit.loc).push(exit);
      exitsByLocation.get(exit.reverse.loc).push(exit.reverse);
    }
  }

  // Make separate areas for windmill and lighthouse
  function findExits(location: Location, ...finders: ExitFinder[]): Exit[] {
    const out = [];
    for (const exit of exitsByLocation.get(location)) {
      for (const finder of finders) {
        if (matchExit(exit, finder)) {
          out.push(exit);
          break;
        }
      }
    }
    return out;
  }
  for (const exit of findExits(loc.ValleyOfWind, 'door', 'windmill')) {
    exit.area = 'windmill';
  }
  for (const exit of findExits(loc.AngrySea, 0x64)) {
    exit.area = 'lighthouse';
  }
  findExits(loc.Portoa_FishermanIsland, 'edge:right')[0].oneWay = true;
  
  // Mark the exits that are eligible to be shuffled.
  function mark(loc: Location, ...exits: ExitFinder[]): void {
    for (const exit of findExits(loc, ...exits)) {
      exit.shuffle = true;
    }
  }
  function markOutside(...locs: Location[]): void {
    const set = new Set(locs);
    for (const loc of locs) {
      for (const exit of exitsByLocation.get(loc)) {
        if (!set.has(exit.reverse.loc)) exit.shuffle = true;
      }
    }
  }

  markOutside(loc.Leaf_OutsideStart);
  //mark(loc.Leaf, loc.Leaf_OutsideStart);
  mark(loc.ValleyOfWind, 'cave', 'door', 'edge:bottom', 'edge:top', 'edge:left', 'edge:right');
  /*if (flags.shuffleHouses())*/ markOutside(loc.WindmillCave);
  markOutside(loc.EastCave1, loc.EastCave2, loc.EastCave3);
  markOutside(loc.ZebuCave, loc.MtSabreWest_Cave1);
  markOutside(loc.CordelPlainWest, loc.CordelPlainEast);
  markOutside(loc.WaterfallValleyNorth, loc.WaterfallValleySouth);
  markOutside(loc.KirisaMeadow);
  markOutside(loc.LimeTreeValley);
  mark(loc.Portoa_FishermanIsland, 'edge:right'); // (Portoa)
  mark(loc.PortoaPalace_ThroneRoom, 'door'); // (underground channel)
  mark(loc.Joel, 'edge:bottom'); // (angry sea)
  markOutside(loc.JoelSecretPassage); // maybe not?
  //findExits(loc.EvilSpiritIsland1, loc.EvilSpiritIsland2)[0].conn = 'C';
  mark(loc.EvilSpiritIsland1, 'stair:up'); // (ESI 2)
  mark(loc.ZombieTown, 'cave'); // (ESI 3)
  mark(loc.AngrySea, 'edge:top');
  markOutside(loc.SwanGate);
  mark(loc.GoaValley, 'edge:left'); // (Mt Hydra)
  markOutside(loc.Desert1);
  markOutside(loc.GoaFortressBasement);
  markOutside(loc.DesertCave1);
  markOutside(loc.SaharaOutsideCave);
  markOutside(loc.DesertCave2);
  mark(loc.Desert2, 'stair:down');
  if (!(flags.config.maps.shuffleHouseEntrances > 0)) {
    // Also mark the fortresses/palaces
    const palaces: [Location, ExitFinder][] = [
      // Normal palaces
      [loc.ZombieTown, 'fortress'], // Sabera
      [loc.MtHydra, 'gate'], // Styx
      [loc.Desert2, 'fortress'], // Pyramid
      [loc.Goa, 'edge:top'], // Goa Fortress
      [loc.Portoa, 'fortress'], // Palace
      [loc.Shyron, 'fortress'], // Temple
      // [loc.UndergroundChannel, loc.Portoa_AsinaRoom], ??
      // Extras
      [loc.GoaValley, 'fortress'], // Goa Town
      [loc.OasisCave_Entrance, 'stair:up'], // Goa Fortress backdoor
      [loc.MtHydra_OutsideShyron, 'gate'], // Shyron
      [loc.Crypt_Entrance, 'crypt'],
    ];
    for (const [outside, inside] of palaces) {
      const [exit] = findExits(outside, inside);
      exit.conn = 'F';
      exit.shuffle = true;
    }
  }

  {
    // NOTE: oak child can now be taken anywhere
    const [exit] = findExits(loc.Oak, 'edge:bottom');
    exit.conn = 'X'; // TODO - consider making this 'S'? or some combo?
    exit.shuffle = true;

    // TODO - mark conn as 'C/X'
    // TODO - test that child can be taken out of swamp
  }

  // DIAGNOSTIC: check that all the exits are correct
  // const seen = new Set();
  // for (const exit of exits.values()) {
  //   if (!exit.shuffle) continue;
  //   if (seen.has(exit)) continue;
  //   seen.add(exit.reverse);
  //   console.log(`(${exit.conn}) ${exit.loc.name}  <==>  ${exit.reverse.loc.name} (${exit.reverse.conn})`);
  // }

  if (predetermined?.areaConnections.size) {
    for (const [exitKey1, exitKey2] of predetermined.areaConnections) {
      const exit1 = exits.get(exitKey1);
      const exit2 = exits.get(exitKey2);
      if (!exit1 || !exit2) continue;
      exit1.shuffle = false;
      exit2.shuffle = false;
      if (exit1.reverse === exit2 && exit2.reverse === exit1) continue;
      [exit1.reverse, exit2.reverse] = [exit2, exit1];
    }
  }
  // Next find all the non-shuffled exits and UnionFind them!
  const uf = new UnionFind<string>();
  for (const exit of exits.values()) {
    if (exit.shuffle) continue;
    uf.union([exit.area, exit.reverse.area]);
  }
  //const areaToLocationMap = new Map();
  const areaExits = new DefaultMap<string, Exit[]>(() => []);
  for (const exit of exits.values()) {
    //areaToLocationMap.set(exit.area, exit.loc.name);
    if (!exit.shuffle) continue;
    areaExits.get(exit.area = uf.find(exit.area)).push(exit);
  }

  // DIAGNOSTIC: check that the areas are correct
  // for (const set of uf.sets()) {
  //   console.log(`Area: ${[...set].map(l => areaToLocationMap.get(l)).join(', ')}`);
  // }

  // Partitions area keys.  Returns the number of partitions (>1 means
  // the map is disconnection), a map from exit to partition number, and
  // the list of exits in the smallest partition, to be used as a pool
  // of exits to swap next to have the best chance to reconnecting.
  const start = exitsByLocation.get(loc.MezameShrine)[0].area;
  function traverse(): [number, Map<Exit, number>, Exit[]] {
    const seen = new Set();
    const map = new Map<Exit, number>();
    const partitions: Exit[][] = [];
    for (const area of [start, ...areaExits.keys()]) {
      if (seen.has(area)) continue;
      const queue = new Set([area]);
      const partition: Exit[] = [];
      for (const next of queue) {
        seen.add(next);
        for (const exit of areaExits.get(next)) {
          map.set(exit, partitions.length);
          partition.push(exit);
          if (exit.oneWay || seen.has(exit.reverse.area)) continue;
          queue.add(exit.reverse.area);
        }
      }
      partitions.push(partition);
    }
    let min = 0;
    for (let i = 1; i < partitions.length; i++) {
      if (partitions[i].length < partitions[min].length) min = i;
    }
    return [partitions.length, map, partitions[min]];
  }

  // TODO - consider swapping 'X' and 'S' town exits?
  //  - S: Swan, Shyron, Goa
  //  - X: Oak, Joel

  // TODO - consider allowing a few wrong exit pairs by adding small connectors?

  const exitsByConn = new DefaultMap<AreaConnection, Exit[]>(() => []);
  for (const exit of exits.values()) {
    if (!exit.shuffle || !exit.conn) continue;
    exitsByConn.get(exit.conn).push(exit);
  }

  for (const c of ('NWCF' as Iterable<AreaConnection>)) {
    const original = exitsByConn.get(c)!;
    const shuffled = random.shuffle([...original]).map(e => e.reverse);
    for (let i = 0; i < shuffled.length; i++) {
      const exit1 = original[i];
      const exit2 = shuffled[i];
      [exit1.reverse, exit2.reverse] = [exit2, exit1];
    }
  }

  // Reconnect any disconnected pieces
  let iterations = 0;
  let [count, traversal, pool] = traverse();
  while (iterations-- > 0 || count > 1) { // could switch order?
    const exit1 = random.pick(pool);
    let eligible = exitsByConn.get(exit1.conn!);
    if (count > 1) {
      const avoid = traversal.get(exit1);
      eligible = eligible.filter(e => traversal.get(e) !== avoid);
    }
    const exit2 = random.pick(eligible);
    const rev1 = exit1.reverse;
    const rev2 = exit2.reverse;
    exit1.reverse = rev2;
    rev2.reverse = exit1;
    exit2.reverse = rev1;
    rev1.reverse = exit2;
    [count, traversal, pool] = traverse();
    //if (iterations < -10) debugger;
  }

  // Eliminate accidental same-map self-loops (including seamless/split pairs like
  // Cordel West <-> Cordel East, Waterfall N <-> S, Mt. Sabre W/N) unless the
  // exit was already a self-loop in vanilla or chaoticGeometry is enabled.
  const physicalMapId = (id: number): number => {
    switch (id) {
      case 0x15: return 0x14; // Cordel Plain
      case 0x41: return 0x40; // Waterfall Valley
      case 0x21: return 0x20; // Mt Sabre West
      case 0x29: return 0x28; // Mt Sabre North
      default: return id;
    }
  };
  const isSelfLoop = (e: Exit): boolean =>
    physicalMapId(e.loc.id) === physicalMapId(e.reverse.loc.id) &&
    physicalMapId(e.loc.id) !== physicalMapId(e.origRev.loc.id);

  for (let guard = 0; !flags.config.maps.chaoticGeometry && guard < 100; guard++) {
    const bad = [...exits.values()].find(e => e.shuffle && e.conn && isSelfLoop(e));
    if (!bad) break;
    const cands = random.shuffle(exitsByConn.get(bad.conn!).filter(e =>
      e !== bad && e !== bad.reverse &&
      physicalMapId(bad.loc.id) !== physicalMapId(e.reverse.loc.id) &&
      physicalMapId(e.loc.id) !== physicalMapId(bad.reverse.loc.id)
    ));
    let fixed = false;
    for (const other of cands) {
      const r1 = bad.reverse;
      const r2 = other.reverse;
      bad.reverse = r2; r2.reverse = bad;
      other.reverse = r1; r1.reverse = other;
      if (traverse()[0] === 1) {
        fixed = true;
        break;
      }
      // Revert if swap disconnected the graph
      bad.reverse = r1; r1.reverse = bad;
      other.reverse = r2; r2.reverse = other;
    }
    if (!fixed) break;
  }

  // In non-chaotic mode, softly discourage town<->town connections and long
  // overworld<->overworld chains by accepting random connectivity-preserving
  // swaps that reduce same-kind adjacency.
  if (!flags.config.maps.chaoticGeometry && !predetermined?.areaConnections.size) {
    const overworldIds = new Set<number>([
      loc.ValleyOfWind.id, loc.CordelPlainWest.id, loc.CordelPlainEast.id,
      loc.WaterfallValleyNorth.id, loc.WaterfallValleySouth.id,
      loc.LimeTreeValley.id, loc.KirisaMeadow.id, loc.GoaValley.id,
      loc.SaharaMeadow.id, loc.Desert1.id, loc.Desert2.id,
      loc.AngrySea.id, loc.MtHydra.id,
      loc.MtSabreWest_Lower.id, loc.MtSabreWest_Upper.id,
      loc.MtSabreNorth_Main.id, loc.MtSabreNorth_Middle.id,
    ]);
    const kindOf = (l: Location): 'town' | 'overworld' | 'other' =>
      l.meta.tileset === rom.metatilesets.town ? 'town'
        : overworldIds.has(l.id) ? 'overworld'
        : 'other';
    const pairPenalty = (a: Location, b: Location): number => {
      const ka = kindOf(a), kb = kindOf(b);
      if (ka === 'town' && kb === 'town') return 4;
      if (ka === 'overworld' && kb === 'overworld') return 2;
      return 0;
    };
    const shufflable = [...exits.values()].filter(e => e.shuffle && e.conn);
    for (let step = 0; step < 80; step++) {
      const bad = random.pick(shufflable);
      const curCost = pairPenalty(bad.loc, bad.reverse.loc);
      if (curCost === 0) continue;
      const pool = exitsByConn.get(bad.conn!);
      if (pool.length < 2) continue;
      const other = random.pick(pool);
      if (other === bad || other === bad.reverse) continue;
      const r1 = bad.reverse;
      const r2 = other.reverse;
      if (physicalMapId(bad.loc.id) === physicalMapId(r2.loc.id) ||
          physicalMapId(other.loc.id) === physicalMapId(r1.loc.id)) {
        continue;
      }
      const before = curCost + pairPenalty(other.loc, r2.loc);
      const after = pairPenalty(bad.loc, r2.loc) + pairPenalty(other.loc, r1.loc);
      if (after >= before) continue;
      bad.reverse = r2; r2.reverse = bad;
      other.reverse = r1; r1.reverse = other;
      if (traverse()[0] !== 1) {
        bad.reverse = r1; r1.reverse = bad;
        other.reverse = r2; r2.reverse = other;
      }
    }
  }

  for (const exit of exits.values()) {
    if (exit.reverse !== exit.origRev) {
      function showExit(e: Exit) { return `${e.loc.name} ${e.type}(${e.pos.toString(16)})`; }
      console.log(`${showExit(exit)}  =>  ${showExit(exit.reverse)}  (was ${showExit(exit.origRev)})`);
    }

    exit.loc.meta.attach(exit.pos, exit.reverse.loc.meta, exit.reverse.pos,
                         exit.type, exit.reverse.type);
  }

  // When overworldMaps + shuffleAreaConnections are both on, allow ordinary
  // shuffled cave exits to migrate between shuffled overworlds so exit counts
  // per overworld (e.g. Valley of Wind, Goa Valley, Desert 1/2, Lime Tree,
  // Kirisa Meadow, Cordel) vary dynamically instead of staying fixed to vanilla!
  if (flags.config.maps.overworldMaps && !predetermined?.areaConnections.size) {
    const caveCap = new Map<Location, number>([
      [loc.ValleyOfWind, 5],
      [loc.CordelPlainWest, 4],
      [loc.GoaValley, 4],
      [loc.Desert1, 4],
      [loc.Desert2, 4],
      [loc.LimeTreeValley, 2],
      [loc.KirisaMeadow, 2],
    ]);
    const caveHostLocs = [...caveCap.keys()];
    const caveCount = new Map<Location, number>();
    const totalCount = new Map<Location, number>();
    for (const l of caveHostLocs) {
      let cc = 0, tc = 0;
      for (const [, t] of l.meta.exits()) {
        if (t.startsWith('seamless')) continue;
        tc++;
        if (t === 'cave') cc++;
      }
      caveCount.set(l, cc);
      totalCount.set(l, tc);
    }

    // Collect movable cave exits (skip outsideWindmill, customFlags, self-loops).
    const movable: Array<{loc: Location; pos: Pos; destLoc: Location; destPos: Pos; destType: ConnectionType}> = [];
    for (const l of caveHostLocs) {
      for (const [pos, type, [destLocPos, destType]] of l.meta.exits()) {
        if (type !== 'cave') continue;
        if (l.meta.customFlags.has(pos)) continue;
        if (l === loc.ValleyOfWind && l.meta.get(pos) === rom.metascreens.outsideWindmill) continue;
        const destLoc = rom.locations[destLocPos >>> 8];
        if (physicalMapId(destLoc.id) === physicalMapId(l.id)) continue;
        movable.push({loc: l, pos, destLoc, destPos: destLocPos & 0xff, destType});
      }
    }

    // Perform up to 4 random cave-exit migrations across overworlds.
    let migrated = 0;
    for (const m of random.shuffle(movable)) {
      if (migrated >= 4) break;
      if (random.next() >= 0.45) continue;
      // Don't leave the source overworld with 0 exits (or < 2 if it's a multi-exit hub).
      const srcTotal = totalCount.get(m.loc)!;
      if (srcTotal <= 2) continue;
      const targets = random.shuffle(caveHostLocs.filter(t =>
        t !== m.loc &&
        physicalMapId(t.id) !== physicalMapId(m.destLoc.id) &&
        (caveCount.get(t) ?? 0) < (caveCap.get(t) ?? 0),
      ));
      const target = targets[0];
      if (!target) continue;
      // Pick a free screen Pos on target that doesn't already have a 'cave' exit or customFlag.
      let freePos: Pos | undefined;
      for (const p of target.meta.allPos()) {
        if (target.meta.getExit(p, 'cave') || target.meta.customFlags.has(p)) continue;
        if (target === loc.ValleyOfWind && target.meta.get(p) === rom.metascreens.outsideWindmill) continue;
        freePos = p;
        break;
      }
      if (freePos == null) continue;
      // Remove from source (and CordelEast mirror if applicable) and attach on target.
      const prevSpec: ExitSpec = [(m.destLoc.id << 8) | m.destPos, m.destType];
      m.loc.meta.deleteExit(m.pos, 'cave');
      if (m.loc === loc.CordelPlainWest) loc.CordelPlainEast.meta.deleteExit(m.pos, 'cave');
      target.meta.setExit(freePos, 'cave', prevSpec);
      if (target === loc.CordelPlainWest) {
        loc.CordelPlainEast.meta.setExitOneWay(freePos, 'cave', prevSpec);
      }
      // Verify the source and target remain reachable from Mezame Shrine; revert if not.
      const seen = new Set<number>([loc.MezameShrine.id]);
      const bfs = [loc.MezameShrine.id];
      while (bfs.length) {
        const curId = bfs.pop()!;
        for (const [, , [dPos]] of rom.locations[curId].meta.exits()) {
          const nextId = dPos >>> 8;
          if (!seen.has(nextId)) { seen.add(nextId); bfs.push(nextId); }
        }
      }
      if (!seen.has(m.loc.id) || !seen.has(target.id) || !seen.has(m.destLoc.id)) {
        target.meta.deleteExit(freePos, 'cave');
        if (target === loc.CordelPlainWest) loc.CordelPlainEast.meta.deleteExit(freePos, 'cave');
        m.loc.meta.setExit(m.pos, 'cave', prevSpec);
        if (m.loc === loc.CordelPlainWest) loc.CordelPlainEast.meta.setExitOneWay(m.pos, 'cave', prevSpec);
        continue;
      }
      caveCount.set(m.loc, caveCount.get(m.loc)! - 1);
      totalCount.set(m.loc, srcTotal - 1);
      caveCount.set(target, caveCount.get(target)! + 1);
      totalCount.set(target, totalCount.get(target)! + 1);
      migrated++;
    }
  }

  //console.log(traverse());
  //debugger;
}

// function matchExit(finder: ExitFinder):
//       (e: readonly [number, ConnectionType, ExitSpec]) => boolean {
//   if (typeof finder === 'string') return ([, t]) => t === finder;
//   if (typeof finder === 'number') return ([p]) => p === finder;
//   if (finder instanceof Location) return ([,, [l]]) => (l >>> 8) === finder.id;
//   const matchers = finder.map(matchExit);
//   return (e) => matchers.every(f => f(e));
// }

// function exitKey(locPos: number, exitType: ConnectionType) {
//   return locPos.toString(16) + ' ' + exitType;
// }

// function addExits(fromLoc: Location,
//                   ...exitSpecs: AreaExitSpec[]): void {
//   const exits = [...fromLoc.meta.exits()];
//   for (const [connection, finder, toArea, oneWay] of exitSpecs) {
//     const [exit, ...rest] = exits.filter(matchExit(finder));
//     if (!exit) throw new Error(`Missing exit: ${finder} in ${fromLoc}`);
//     if (rest.length) throw new Error(`Ambiguous exit: ${finder} in ${fromLoc}`);
//     const fromLocPos = fromLoc.id << 8 | exit[0];
//     const fromType = exit[1];
//     const fromKey = exitKey(fromLocPos, fromType);
//     const [toLocPos, toType] = exit[2];
//     const toKey = exitKey(toLocPos, toType);
//     const fromExit = {
//       conn: connection,
//       dest: toArea,
//       destKey: toKey,
//       locPos: fromLocPos,
//       exitType: fromType,
//     };
//     const toExit = {
//       conn: connInverse.get(connection)!,
//       dest: fromArea,
//       destKey: fromKey,
//       locPos: toLocPos,
//       exitType: toType,
//     };
//     fromArea.exits.set(fromKey, fromExit);
//     if (!oneWay) toArea.exits.set(toKey, toExit);
//   }
// }

// function buildKey(loc: Location|null,
//                   [pos, typ]: readonly [Pos, ConnectionType, ...unknown[]]): string {
//   return ((loc ? loc.id << 8 : 0) | pos).toString(16) + ' ' + typ;
// }


// class ExitMap {
//   exits = new Map<string, Exit>();

//   locations = new Map<string, string>();
//   exitsByLocation = new DefaultMap<string, Set<string>>(() => new Set());
//   opposites = new Map<string, string>();

//   splitLocation(loc: Location, ...finders: ExitFinder[]) {
//     const matchers = finders.map(matchExit);
//     let key: string|undefined;
//     for (const exit of loc.meta.exits()) {
//       for (const matcher of matchers) {
//         if (!matcher(exit)) continue;
//         let exitKey = buildKey(loc, exit);
//         if (key == undefined) key = exitKey;
//         this.locations.set(exitKey, key);
//         break;
//       }
//     }
//   }

//   locationKey(loc: Location, exit: ExitDescriptor): string {
//     const key = buildKey(loc, exit);
//     let value = this.locations.get(key);
//     if (!value) this.locations.set(key, value = loc.id.toString(16));

//     // TODO - this.exitsByLocation

//     return value;
//   }

//   private addExitInternal(fromKey: string, toKey: string): void {
    
//   }

//   addExit(loc: Location, conn: AreaConnection, exit?: ExitFinder): void {
    
//   }
//   addExits(loc: Location, ...exits: ExitFinder[]): void {

//   }
//   addAllExits(loc: Location): void {
//     for (const exit of loc.meta.exits()) {
      
//       const fromKey = buildKey(loc, exit);
//       const toKey = buildKey(null, exit[2]);
//       this.addExitInternal(fromKey, toKey);
//     }
//   }
  
//   // area(loc: Location, finder: ExitFinder): string {
//   //   // 
//   // }
// }

// function unused() {
//   addExits(area.Start, loc.Leaf_OutsideStart, ['W', loc.Leaf, area.Leaf]);
//   addExits(area.WindValley, loc.ValleyOfWind,
//            ['S', loc.Leaf, area.Leaf],
//            ['C', loc.ZebuCave, area.Zebu],
//            ['C', loc.SealedCave1, area.SealedCave]);
//   if (flags.shuffleHouses()) {
//     addExits(area.WindValley, loc.ValleyOfWind, ['C', 0x02, area.WindmillCave]);
//     addExits(area.Windmill, loc.ValleyOfWind, ['C', 'door', area.WindmillCave]);
//   }
//   if (flags.addEastCave()) {
//     addExits(area.WindValley, loc.ValleyOfWind,
//              ['C', loc.EastCave1, area.EastCave]);
//     // NOTE: We could possibly add exit1 and exit2, but it's
//     // hard to figure out if (1) they even exist, and (2) if
//     // they do, which _area_ they go to.  For now, we'll treat
//     // it as a terminal, since the other exits are already
//     // somewhat randomized.
//   }
//   addExits(area.CordelPlain, loc.CordelPlainWest,
//            ['C', loc.SealedCave8, area.SealedCave],
//            ['W', loc.Brynmaer, area.Brynmaer],
//            ['W', loc.MtSabreWest_Lower, area.SabreWest],
//            ['N', loc.OutsideStomHouse, area.StomHouse],
//            ['S', loc.Amazones, area.Amazones]);
//   addExits(area.CordelPlain, loc.CordelPlainEast,
//            ['E', loc.Swamp, area.Swamp],
//            ['N', loc.MtSabreNorth_Main, area.SabreNorth]);
//   addExits(area.WaterfallValley, loc.WaterfallValleyNorth,
//            ['C', loc.MtSabreNorth_SummitCave, area.SabreNorth],
//            ['W', loc.Portoa, area.Portoa],
//            ['C', loc.WaterfallCave1, area.WaterfallCave],
//            ['C', loc.FogLampCave1, area.FogLampCave]);
//   addExits(area.WaterfallValley, loc.WaterfallValleySouth,
//            ['C', loc.KirisaPlantCave1, area.KirisaCave],
//            ['W', loc.LimeTreeValley, area.LimeTreeValley]);
//   addExits(area.KirisaCave, loc.KirisaPlantCave3,
//            ['X', loc.KirisaMeadow, area.KirisaMeadow]);
//   addExits(area.LimeTreeLake, loc.LimeTreeLake,
//            ['X', loc.LimeTreeValley, area.LimeTreeValley],
//            ['C', loc.MesiaShrine, area.MesiaShrine]);
//   addExits(area.AngrySea, loc.Portoa_FishermanIsland,
//            // TODO - how to make this one-way?
//            ['E', loc.Portoa, area.Portoa, true]);
//   addExits(area.AngrySea, loc.EvilSpiritIsland1,
//            ['C', loc.EvilSpiritIsland2, area.EvilSpiritIsland]);
//   addExits(area.AngrySea, loc.AngrySea,
//            ['C', loc.Joel, area.Joel],
//            ['N', loc.Swan, area.Swan]);
//   if (!(flags.config.maps.shuffleHouseEntrances > 0)) {
//     // TODO - wrong area if we have house shuffle...? how to fix?
//     addExits(area.JoelPassage, loc.JoelSecretPassage,
//              ['X', loc.Joel_Shed, area.Joel],
//              ['X', loc.AngrySea, area.Lighthouse]);
//   }
//   addExits(area.ZombieTown, loc.ZombieTown,
//            ['C', 'cave', area.EvilSpiritIsland]);
//   addExits(area.Swan, loc.Swan, ['W', loc.SwanGate, area.SwanGate]);
//   addExits(area.GoaValley, loc.GoaValley,
//            ['E', loc.SwanGate, area.SwanGate],
//            ['W', loc.MtHydra, area.Hydra],
//            ['S', loc.Desert1, area.Desert1]);
//   addExits(area.Desert1, loc.Desert1,
//            ['C', loc.OasisCave_Entrance, area.OasisCave],
//            ['C', loc.DesertCave1, area.DesertCave1]);
//   addExits(area.OasisCave, loc.OasisCaveMain,
//            ['C', loc.GoaFortressBasement, area.GoaBasement]);
//   addExits(area.DesertCave1, loc.DesertCave1,
//            ['X', loc.SaharaMeadow, area.Sahara]);
//   addExits(area.SaharaExit, loc.SaharaOutsideCave,
//            ['W', loc.Sahara, area.Sahara],
//            ['C', loc.DesertCave2, area.DesertCave2]);
//   addExits(area.End, loc.Desert2, ['C', loc.DesertCave2, area.DesertCave2]);

//   // We've got the whole graph set up.  Now we need a function to traverse the
//   // graph and make sure it's valid.
//   const allAreas = Object.keys(area).map(k => area[k as keyof typeof area])
//       .filter(a => a.exits.size);
//   function traverse(): Array<Map<AreaConnection, AreaExit[]>> {
//     const seen = new Set();
//     const out = [];
//     for (const a of [area.Start, ...allAreas]) {
//       if (seen.has(a)) continue;
//       const queue = new Set([a]);
//       const map = new DefaultMap<AreaConnection, AreaExit[]>(() => []);
//       for (const next of queue) {
//         for (const exit of next.exits.values()) {
//           if (seen.has(exit.dest)) continue;
//           seen.add(exit.dest);
//           queue.add(exit.dest);
//           map.get(exit.conn).push(exit);
//           const reverse = exit.dest.exits.get(exit.destKey);
//           if (reverse) map.get(reverse.conn).push(reverse);
//         }
//       }
//       out.push(map);
//     }
//     return out;
//   }

//   // Basic plan: pick two random exits of the same type.
//   let iters = 100;
//   let traversal = traverse();
//   while (iters-- > 0 || traversal.length > 1) {
//     if (traversal.length > 2) random.shuffle(traversal);
//     if (traversal.length > 1) {
//       // pick an conn type that's present in both sets
//     }
//     traversal = traverse();
//   }
// }
