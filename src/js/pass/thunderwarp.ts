import { Config } from '../config';
import { Shuffle } from '../shuffle';

export function updateThunderWarp(s: Shuffle) {
  const {Triggers: {ThunderSwordWarp, ThunderSwordWarpItem}} = Config;
  const {config: {triggers: {
    thunderSwordWarp,
    thunderSwordWarpItem,
    thunderSwordWarpItemFixed,
    thunderSwordWarpItems,
  }}, random, rom} = s;
  if (thunderSwordWarp === ThunderSwordWarp.NONE) {
    noTeleportOnThunderSword(s);
    return;
  }

  let itemGetIds: number[];
  if (thunderSwordWarpItem === ThunderSwordWarpItem.FIXED) {
    itemGetIds = [thunderSwordWarpItemFixed!];
  } else if (thunderSwordWarpItem === ThunderSwordWarpItem.RANDOM) {
    itemGetIds = [random.pick([...rom.itemGets]).id];
  } else if (thunderSwordWarpItem === ThunderSwordWarpItem.SWORD) {
    itemGetIds = [random.nextInt(4)];
  } else if (thunderSwordWarpItem === ThunderSwordWarpItem.UNIQUE) {
    itemGetIds = [random.pick([...rom.items].filter(x => x.unique)).id];
  } else if (thunderSwordWarpItem === ThunderSwordWarpItem.ALL_SWORDS) {
    itemGetIds = [0x00, 0x01, 0x02, 0x03];
  } else if (thunderSwordWarpItem === ThunderSwordWarpItem.ALL_UNIQUE) {
    itemGetIds = [...rom.items].filter(x => x.unique && rom.itemGets[x.id]).map(x => x.id);
  } else if (thunderSwordWarpItem === ThunderSwordWarpItem.CUSTOM) {
    const uniq = [...new Set(thunderSwordWarpItems.filter(id => rom.itemGets[id] != null))];
    itemGetIds = uniq.length ? uniq : [rom.items.SwordOfThunder.id];
  } else {
    throw new Error(`Unknown thunderSwordWarpItem ${thunderSwordWarpItem}`);
  }

  // If Sword of Thunder is not in the warp list, restore its normal sword-get action.
  if (!itemGetIds.includes(rom.items.SwordOfThunder.id)) {
    noTeleportOnThunderSword(s);
  }

  if (thunderSwordWarp === ThunderSwordWarp.RANDOM_PER_ITEM) {
    const towns = [...rom.townWarp.locations]
      .map((loc, index) => ({loc, index}))
      .filter(t => t.loc !== 0xff);
    const shuffledTowns = random.shuffle([...towns]);
    rom.townWarp.multiThunderWarps = [];
    for (let i = 0; i < itemGetIds.length; i++) {
      const itemGetId = itemGetIds[i];
      const itemGet = rom.itemGets[itemGetId];
      if (!itemGet) continue;
      const chosen = shuffledTowns[i % shuffledTowns.length];
      const warpFlag = 0x300 - towns.length + chosen.index;
      const [loc, ent] = makeWarp(s, chosen.loc);
      rom.townWarp.multiThunderWarps.push([itemGet.itemId, loc, ent]);
      if (i === 0) rom.townWarp.thunderSwordWarp = [loc, ent];
      if (!itemGet.flags.includes(warpFlag)) itemGet.flags.push(warpFlag);
      itemGet.acquisitionAction.action = 1;
    }
  } else {
    const [location, warpFlag] =
      s.predetermined?.thunderWarp
        ? [s.predetermined.thunderWarp, undefined]
        : thunderSwordWarp === ThunderSwordWarp.FIXED
          ? fixedThunderWarp(s)
          : pickRandomTown(s);
    rom.townWarp.thunderSwordWarp = makeWarp(s, location);
    rom.townWarp.multiThunderWarps = [];
    for (const itemGetId of itemGetIds) {
      const itemGet = rom.itemGets[itemGetId];
      if (!itemGet) continue;
      if (warpFlag != null && !itemGet.flags.includes(warpFlag)) {
        itemGet.flags.push(warpFlag);
      }
      itemGet.acquisitionAction.action = 1;
    }
  }

  if (itemGetIds.length > 1 || itemGetIds[0] !== rom.items.SwordOfThunder.id) {
    const m = rom.messages.parts[0x1c][0x11];
    const replacement = itemGetIds.length === 1
      ? rom.items[rom.itemGets[itemGetIds[0]].itemId].messageName
      : 'the item';
    m.text = m.text.replace('Sword of Thunder', replacement);
  }
}

function makeWarp(s: Shuffle, location: number): [number, number] {
  const {rom: {locations: {
    Shyron_Temple,
    Shyron,
  }}} = s;
  if (location === Shyron_Temple.id) return [location, 0x41];
  if (location === Shyron.id) return [location, 0x41];
  return [location, 0x40];
}

function noTeleportOnThunderSword(s: Shuffle): void {
  const {rom} = s;
  // Change sword of thunder's action to bbe the same as other swords (16)
  rom.itemGets[0x03].acquisitionAction.action = 0x16;
}

// Pick out the warp flag if applicable
function fixedThunderWarp(s: Shuffle): [number, number?] {
  const {rom, config: {triggers: {thunderSwordWarpLocation: loc}}} = s;
  const towns = [...rom.townWarp.locations].filter(x => x !== 0xff);
  const index = towns.indexOf(loc!);
  if (index < 0) return [loc!];
  return [loc!, 0x300 - towns.length + index];
}

// Returns [location id, warp flag]
function pickRandomTown(s: Shuffle): [number, number] {
  const {rom, random} = s;
  // TODO - flag for adding zombie town warp point?  given effect on flags,
  // it seems like this should probably just be required, unless we added
  // an abstraction for flags that would allow not hardcoding numbers.

  const towns = [...rom.townWarp.locations].filter(x => x !== 0xff);
  const index = random.nextInt(towns.length);
  const town = towns[index];
  const warpFlag = 0x300 - towns.length + index;
  return [town, warpFlag];
}
