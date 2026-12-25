// Shuffle house/shop/shed/palace entrances.
// This is tricky for a number of reasons.  We need to pay attention to
// keep the right icon above each door, which is extra tricky for the
// (vanilla) 5 screens that share two towns.  This can be mitigated by
// expanding the screen space into the extra ROM area, but it's nice to
// still work without that.

// NOTE: It's possible that we shuffle all the sphere-0 checks away from
// Leaf.  If there's no extra passage then we may end up with an impossible
// shuffle.  In that case, we need to find a way to regroup.  For now, the
// easiest option may be to leave those two houses out of the shuffle...


// NOTE: there's a bug when entrances are out of order
//   - warp to towns comes out of door
//   - boat broken if not entrance 0 (e.g. lighthouse or boat house)
// -> might be nice to fix boat, but generally we've had all sorts of
//    issues from entrance reordering - we should try to fix it so
//    that the entrance types are preserved as much as possible
//    (i.e. edge/direction vs door, etc)
//   - can we defer the decision of which entrance number to use
//     until a little later, and just indirect it for a while?
//   - if maze shuffle is on, it could be hard to figure out which
//     is which? except we do know the exit types and the number
//     before we assign anything... so make a mapping and then fill
//     in any gaps.


import { Random } from '../random';
import { Rom } from '../rom';
import { ExitSpec, Metalocation } from '../rom/metalocation';
import { HouseType } from '../rom/location';
import { ConnectionType } from '../rom/metascreendata';
import { FlagSet } from '../flagset';
import { DefaultMap } from '../util';
import { ShuffleData } from '../appatch';
import { getTownCapabilities } from '../maze/town/types';

interface House {
  type: HouseType;
  outsideType: HouseType;
  inside: ExitSpec;
  outside: ExitSpec;
}

const HOUSE_ICON = 0x06;
const TALL_HOUSE_ICON = 0x21;
const icons = new Map<HouseType, number>([
  ['pawn', 0x36],
  ['inn', 0x37],
  ['armor', 0x38],
  ['tool', 0x39],
  ['tavern', 0x3b],
]);

const shops = new Set<HouseType>(['inn', 'armor', 'tool', 'pawn']);
const compat = new Set<HouseType>([...shops, 'house', 'tavern']);

function makeConnection(rom: Rom, house: House, replacement: House, first: boolean) {
  Metalocation.connect(rom, house.outside, replacement.inside);
  if (!first) return;
  if (icons.get(house.type) === icons.get(replacement.type)) return;
  const outside = rom.locations[house.outside[0] >>> 8];
  if (outside.meta.tileset !== rom.metatilesets.town) return;
  const exits = Metalocation.findExitTiles(rom, house.outside);
  if (exits.length > 1) return;
  let coord = exits[0] - 0x20;
  if ((exits[0] & 0xf0) < 0x20) coord -= 0x0f10; // funny vertical math
  const pos = coord >> 8;
  const tile = coord & 0xff;
  const icon = icons.get(replacement.type) ??
    (outside.meta.get(pos).data.tallHouses?.includes(tile) ?
     TALL_HOUSE_ICON : HOUSE_ICON);
  rom.screens[outside.screens[pos >> 4][pos & 0xf]].tiles[tile] = icon;
}

export function shuffleHouses(rom: Rom, flags: FlagSet, random: Random, predetermined?: ShuffleData) {
  const {
    locations: {Crypt_Hall1, Goa, GoaFortress_Exit, Shyron, TowerMesia},
    metascreens: {squareTownNE_house,
                  fortressTownEntrance,
                  mountainPathE_gate},
  } = rom;
  const palaceTowns = new Set([Goa.id, Shyron.id]);
  const firstPassOutsides = new Set([
    // NOTE: student/brokahana should be in first pass.
    squareTownNE_house.data.id,
    fortressTownEntrance.data.id,
    mountainPathE_gate.data.id,
  ]);

  if (flags.config.maps.shuffleAreaConnections > 0) {
    // Set a few additional locations as palaces
    for (const loc of [Goa, GoaFortress_Exit, Shyron, Crypt_Hall1]) {
      loc.data.houseType = 'palace';
    }
  }
  if (flags.config.maps.shuffleHouseEntrances > 0 &&
      flags.config.maps.shuffleTowerMesia) {
    TowerMesia.data.houseType = 'outside';
  }

  // First order of business: collect all the connections.
  const byLocName = new Map<string, House>();
  const byType = new DefaultMap<HouseType, House[]>(() => []);
  const byLocPos = new DefaultMap<number, House[]>(() => []); // key: LocPos
  const screens = new DefaultMap<number, Set<number>>(() => new Set()); // ScrId -> LocPos
  for (const location of rom.locations) {
    if (!location.used) continue;
    if (location.data.houseType == null) continue;
    // Prevent impossible shuffles by ensuring items in sphere-0
    // Note: if we have the GBC cave, we could potentially let these
    // houses float, since we're guaranteed two extra checks (though
    // mimics are shuffled early now, so that could still cause a problem).
    //if (location === Leaf_ElderHouse || location === Leaf_StudentHouse) continue;
    // There's something glitchy about this one - when we emerge,
    // the screen scrolls and locks.
    //if (location === BoatHouse) continue;

    // For non-shops, find the bottom edge
    let bottomExit!: [number, ConnectionType, ExitSpec, number];
    for (const [pos, type, spec] of location.meta.exits()) {
      // Find absolute Y coordinate of actual exit
      const coord =
          (pos & 0xf0) << 4 |
          (location.meta.get(pos).findExitByType(type).entrance >>> 8);
      if (!bottomExit || coord > bottomExit[3]) {
        bottomExit = [pos, type, spec, coord];
      }
    }
    for (const [pos, type, spec] of [bottomExit]) {
      // if (type === 'edge:bottom' || shops.has(location.data.houseType) ||
      //    (location.meta.tileset === rom.metatilesets.fortress &&
      //     type === 'stair:down') ||
      //    (location === GoaFortress_Exit &&
      //     type === 'stair:down' &&
      //     pos === 0x31)) {
        const house: House = {
          type: location.data.houseType,
          outsideType: location.data.houseType,
          inside: [location.id << 8 | pos, type],
          outside: spec,
        };
        let locpos = spec[0];
        // Check outside spec for shyron...
        // if (location === Shyron &&
        //     (location.data.houseType === 'armor' ||
        //      location.data.houseType === 'tool')) {
        //   locpos -= 0x10; // icon is actually on previous screen
        // }
        byLocPos.get(locpos).push(house);
        byLocName.set(location.name, house);
        byType.get(location.data.houseType).push(house);
        const outsideLoc = rom.locations[locpos >>> 8];
        const screen =
            flags.config.maps.townMaps && outsideLoc.meta.tileset === rom.metatilesets.town
              ? -(locpos + 1)
              : outsideLoc.screens[(locpos >>> 4) & 0xf][locpos & 0xf];
        screens.get(screen).add(locpos);
      // }
    }
  }

  if (predetermined?.houseConnections.size) {
    for (const [outsideKey, insideKey] of predetermined.houseConnections) {
      const outsideHouse = byLocName.get(outsideKey);
      const insideHouse = byLocName.get(insideKey);
      if (!outsideHouse || !insideHouse) continue;
      makeConnection(rom, outsideHouse, insideHouse, true);
      const byLocPosIndex = byLocPos.get(outsideHouse.outside[0]).indexOf(outsideHouse);
      if (byLocPosIndex > -1) byLocPos.get(outsideHouse.outside[0]).splice(byLocPosIndex, 1);
      const byTypeIndex = byType.get(insideHouse.type).indexOf(insideHouse);
      if (byTypeIndex > -1) byType.get(insideHouse.type).splice(byTypeIndex, 1);
    }
  }
  // When both townMaps and house entrance shuffle are enabled, let the 3 shed
  // slots float to any 3 random shed-capable towns (e.g. Leaf, Brynmaer, Amazones,
  // Portoa, Joel, Swan, Shyron, Goa, Sahara) while keeping sheds in their own pool.
  if (flags.config.maps.townMaps && !predetermined?.houseConnections.size) {
    const vanillaSheds: House[] = [];
    const townCompat = new DefaultMap<number, House[]>(() => []);
    const townDoorCount = new DefaultMap<number, number>(() => 0);
    for (const houses of byLocPos.values()) {
      for (const h of houses) {
        const locId = h.outside[0] >>> 8;
        const caps = getTownCapabilities(locId);
        if (!caps || caps.sheds.max < 1) continue;
        if (h.outsideType === 'shed') {
          vanillaSheds.push(h);
          townDoorCount.set(locId, townDoorCount.get(locId) + 1);
        } else if (compat.has(h.outsideType)) {
          townCompat.get(locId).push(h);
          townDoorCount.set(locId, townDoorCount.get(locId) + 1);
        }
      }
    }
    const eligibleTowns = [...townDoorCount.entries()]
      .filter(([locId, count]) => count >= 2 && (townCompat.get(locId).length > 0 || vanillaSheds.some(s => (s.outside[0] >>> 8) === locId)))
      .map(([locId]) => locId);
    if (vanillaSheds.length > 0 && eligibleTowns.length >= vanillaSheds.length) {
      const chosenTowns = new Set(random.shuffle(eligibleTowns).slice(0, vanillaSheds.length));
      const freeSheds = vanillaSheds.filter(s => !chosenTowns.has(s.outside[0] >>> 8));
      const keptShedTowns = new Set(
        vanillaSheds.filter(s => chosenTowns.has(s.outside[0] >>> 8)).map(s => s.outside[0] >>> 8),
      );
      let fi = 0;
      for (const townId of chosenTowns) {
        if (keptShedTowns.has(townId)) continue;
        const donor = freeSheds[fi++];
        const target = random.pick(townCompat.get(townId));
        if (!donor || !target) continue;
        const tmp = target.outsideType;
        target.outsideType = donor.outsideType; // 'shed'
        donor.outsideType = tmp;                // compat type
      }
    }
  }

  // Two passes: 1. only handle overloaded screens; 2. all the rest.
  const secondPass = new Map<number, Set<number>>();
  const firstPass = new Map<number, Set<number>>();
  for (const [scr, locposs] of random.ishuffle(screens)) {
    if (locposs.size >= 2 || firstPassOutsides.has(scr)) {
      firstPass.set(scr, locposs);
    } else {
      secondPass.set(scr, locposs);
    }
  }
  const hasInn = new Set<number>();
  const inns = byType.get('inn');
  for (const [, locposs] of [...firstPass, ...secondPass]) {
    //console.log(`shuffling screen ${scr.toString(16)}: ${[...locposs].map(l=>l.toString(16)).join(',')}`);
    const map = new Map<ConnectionType, HouseType>();
    let first = true;
    for (const locpos of locposs) {
      for (const house of byLocPos.get(locpos)) {
        let eligible = first && compat.has(house.outsideType) ?
          [...compat].map(t => byType.get(t)) :
          [byType.get(map.get(house.outside[1]) ?? house.outsideType)];
        eligible = eligible.filter(x => x.length);
        // Make sure we don't connect the "palace towns" (goa and shyron) in
        // a closed loop, either to itself (goa's entrance is inside itself)
        // or in a figure-either (goa top => shyron, and shyron temple => goa).
        if (house.outsideType === 'palace' && palaceTowns.has(house.outside[0] >>> 8)) {
          eligible = eligible.map(x => x.filter(
              h => !palaceTowns.has(h.inside[0] >>> 8)));
        }
        // Avoid more than one inn per town, since that's lame.
        // Also, place inns first so as to most evenly distribute them.
        const allowInn = [...locposs].every(lp => !hasInn.has(lp >>> 8));
        if (!allowInn && eligible.length > 1) {
          eligible = eligible.filter(x => x !== inns);
        } else if (allowInn && eligible.some(x => x === inns)) {
          eligible = [inns];
        }
        // NOTE: if student is staying put then don't shuffle brokahana to a non-house
        // TODO - better condition, particularly if we _do_ shuffle student or if we split screens
        // if ((house.outside[0] >>> 8) === Goa_House.id && byType.get('house').length) {
        //   eligible = [byType.get('house')];
        // }
        // Also prevent multiple inns in the same town?
        const replacement = random.pickAndRemove(...eligible);
        if (replacement.type === 'inn') {
          for (const lp of locposs) {
            hasInn.add(lp >>> 8);
          }
        }
        map.set(house.outside[1], replacement.type);
        if (rom.spoiler) {
          rom.spoiler.addHouse(replacement.inside[0] >>> 8, house.outside[0] >>> 8);
        }
        // Make the connection
        makeConnection(rom, house, replacement, first);
      }
      first = false;
    }
  }
}
