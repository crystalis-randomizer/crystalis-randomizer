import {Config, ConfigGenerator} from '../config';
import {expandConfigModules} from '../config/modules';
import {EnumType, MessageType, Script} from '../config/runtime';
import {Rom} from '../rom';

const SEED_SECTIONS = [
  'placement', 'items', 'maps', 'triggers', 'enemies', 'towns', 'glitches', 'debug',
] as const;

function humanizeName(name: string): string {
  return name
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
      .replace(/_/g, ' ')
      .replace(/\b\w/g, c => c.toUpperCase());
}

function formatConfigValue(type: unknown, val: unknown): string {
  if (type instanceof EnumType && typeof val === 'number') {
    const raw = type.toJson(val);
    if (typeof raw === 'string') {
      return raw.toLowerCase().replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
    }
  }
  if (typeof val === 'boolean') return val ? 'Yes' : 'No';
  if (typeof val === 'number') {
    return Number.isInteger(val) ? String(val) : String(Math.round(val * 1000) / 1000);
  }
  return String(val);
}

function collectHiddenInfo(
    gen: ConfigGenerator,
    inHidden = false,
    depth = 0,
    out: {anyHidden: boolean; fields: Set<string>} = {anyHidden: false, fields: new Set()},
): {anyHidden: boolean; fields: Set<string>} {
  if (depth > 16) return out;
  const hidden = inHidden || Boolean(gen.hideConfig);
  if (hidden) out.anyHidden = true;
  if (gen.modules?.length) {
    for (const m of gen.modules) {
      if (m?.config) collectHiddenInfo(m.config, hidden, depth + 1, out);
    }
  }
  if (hidden) {
    const genRec = gen as unknown as Record<string, Record<string, unknown> | undefined>;
    for (const sec of SEED_SECTIONS) {
      const sub = genRec[sec];
      if (!sub) continue;
      for (const [k, v] of Object.entries(sub)) {
        if (v !== undefined) out.fields.add(`${sec}.${k}`);
      }
    }
  }
  return out;
}

/**
 * Stores organized information about the shuffle, including
 *   - which items are in which slots
 *   - a known-working route through the game
 *   - which enemies are shuffle where
 *   - enemy vulnerabilities
 *   - location connections
 *   - routes to each area
 */
export class Spoiler {
  readonly slots: Slot[] = [];
  readonly route: Check[] = [];
  readonly mazes: Maze[] = [];
  readonly trades: Trade[] = [];
  readonly walls: Wall[] = [];
  readonly unidentifiedItems: UnidentifiedItem[] = [];
  readonly wildWarps: WildWarp[] = [];
  readonly houses: House[] = [];
  readonly npcs: MovedNpc[] = [];
  readonly musicTracklist: string[] = [];
  readonly resolvedOptions: ResolvedOption[] = [];
  readonly possibleSections = new Set<string>();
  flags: string = '';

  // TODO - shops, boss weaknesses

  constructor(readonly rom: Rom) {}

  populateConfig(gen: ConfigGenerator, resolved: Config): void {
    const hiddenInfo = collectHiddenInfo(gen);
    const expanded = expandConfigModules(gen);
    const expandedRec = expanded as unknown as Record<string, Record<string, unknown> | undefined>;
    const resolvedRec = resolved as unknown as Record<string, Record<string, unknown> | undefined>;
    const presets = expanded.presets ?? [];

    const effectiveGenVal = (section: string, fieldName: string): unknown => {
      const secField = Config.descriptor.fieldsByCanonicalizedName.get(section.toLowerCase());
      const secDesc = secField?.type as MessageType<any, any> | undefined;
      const field = secDesc?.fieldsByCanonicalizedName.get(fieldName.toLowerCase());
      if (!field) return undefined;
      let val: unknown = field.default;
      for (const p of presets) {
        if (typeof p === 'number' && field.preset && field.preset[p] !== undefined) {
          val = field.preset[p];
        }
      }
      const explicit = expandedRec[section]?.[fieldName];
      if (explicit !== undefined) val = explicit;
      return val;
    };

    for (const section of SEED_SECTIONS) {
      const secField = Config.descriptor.fieldsByCanonicalizedName.get(section.toLowerCase());
      const secDesc = secField?.type as MessageType<any, any> | undefined;
      if (!secDesc) continue;
      const resSec = resolvedRec[section];
      if (!resSec) continue;
      const sectionLabel = humanizeName(section);

      for (const field of secDesc.fieldsById.values()) {
        if (field.options.generatorOnly || field.isRepeated() || field.options.key) continue;
        const genVal = effectiveGenVal(section, field.name);
        const resVal = resSec[field.name];
        const isMystery = genVal instanceof Script;
        const isHidden = hiddenInfo.fields.has(`${section}.${field.name}`) ||
            (Boolean(gen.hideConfig) && resVal !== field.default);
        if (!isMystery && !isHidden) continue;
        this.resolvedOptions.push({
          section,
          field: field.name,
          label: `${sectionLabel}: ${humanizeName(field.name)}`,
          value: formatConfigValue(field.type, resVal),
          reason: isHidden ? 'hidden' : 'mystery',
        });
      }
    }

    const mayEnable = (
        section: string,
        fieldName: string,
        pred: (v: unknown) => boolean,
    ): boolean => {
      if (hiddenInfo.anyHidden) return true;
      const genVal = effectiveGenVal(section, fieldName);
      if (genVal instanceof Script) return true;
      return pred(genVal);
    };

    if (this.resolvedOptions.length > 0 || hiddenInfo.anyHidden) {
      this.possibleSections.add('resolvedOptions');
    }
    if (mayEnable('towns', 'shuffleTrades', Boolean)) {
      this.possibleSections.add('trades');
    }
    if (mayEnable('items', 'unidentifiedItems', Boolean)) {
      this.possibleSections.add('unidentifiedItems');
    }
    if (mayEnable('maps', 'wallElements', v => v !== undefined && v !== Config.Randomization.VANILLA)) {
      this.possibleSections.add('walls');
    }
    if (mayEnable('maps', 'wildWarp', v => v === Config.Maps.WildWarp.RANDOM)) {
      this.possibleSections.add('wildWarps');
    }
    if (mayEnable('maps', 'shuffleHouseEntrances', v => typeof v === 'number' && v > 0)) {
      this.possibleSections.add('houses');
    }
    if (mayEnable('maps', 'dungeonMaps', Boolean) ||
        mayEnable('maps', 'overworldMaps', Boolean) ||
        mayEnable('maps', 'townMaps', Boolean)) {
      this.possibleSections.add('mazes');
    }
    if (mayEnable('towns', 'shuffleNpcs', Boolean)) {
      this.possibleSections.add('npcs');
    }
  }

  addCheck(condition: number, deps: readonly number[]): void {
    this.route.push(new Check(this, condition, deps));
  }

  addSlot(slot: number, slotName: string, item: number): void {
    this.slots[slot & 0xff] =
        new Slot(this.rom, slot & 0xff, slotName, item & 0xff);
  }

  addMaze(id: number, name: string, maze: string): void {
    this.mazes.push({id, name, maze});
  }

  addTrade(itemId: number, item: string, npc: string): void {
    this.trades.push({itemId, item, npc});
  }

  addUnidentifiedItem(itemId: number, oldName: string, newName: string): void {
    this.unidentifiedItems.push({itemId, oldName, newName});
  }

  addWall(location: string, oldElement: number, newElement: number): void {
    this.walls.push({location, oldElement, newElement});
  }

  addWildWarp(id: number, name: string): void {
    this.wildWarps.push({id, name});
  }

  addHouse(houseId: number, townId: number): void {
    this.houses.push({
      houseId, townId,
      house: this.rom.locations[houseId].name,
      town: this.rom.locations[townId].name,
    });
  }

  addNpc(npcId: number, npc: string, from: string, to: string): void {
    this.npcs.push({npcId, npc, from, to});
  }

  formatCondition(id: number): string {
    return this.rom.flags[id]?.name
  }

  formatConditionList(conditions: readonly number[]): string {
    const terms: string[] = [];
    for (const c of conditions) {
      const f = this.rom.flags[c];
      if (f?.logic.track) terms.push(f.name);
    }
    return terms.join(', ');
  }
}

export interface ResolvedOption {
  section: string;
  field: string;
  label: string;
  value: string;
  reason: 'mystery' | 'hidden';
}

interface MovedNpc {
  npcId: number;
  npc: string;
  from: string;
  to: string;
}

interface Maze {
  id: number;
  name: string;
  maze: string;
}

interface Trade {
  itemId: number;
  item: string;
  npc: string;
}

interface UnidentifiedItem {
  itemId: number;
  oldName: string;
  newName: string;
}

interface Wall {
  location: string;
  oldElement: number;
  newElement: number;
}

interface WildWarp {
  id: number;
  name: string;
}

interface House {
  houseId: number;
  house: string;
  townId: number;
  town: string;
}

class Check {
  constructor(readonly spoiler: Spoiler,
              readonly condition: number,
              readonly deps: readonly number[]) {}

  toString(): string {
    let item = 0;
    if ((this.condition & ~0x7f) === 0x100) {
      item = 0x200 | this.spoiler.rom.slots[this.condition & 0xff];
    }
    return `${this.spoiler.formatCondition(this.condition)}${
            item ? ` (${this.spoiler.formatCondition(item)})` : ''
            }: [${this.spoiler.formatConditionList(this.deps)}]`;
  }
}

class Slot {
  readonly itemName: string;
  readonly originalItem: string;

  constructor(rom: Rom,
              readonly slot: number,
              readonly slotName: string,
              readonly item: number) {
    this.itemName = slotToItem(rom, item);
    this.originalItem = slotToItem(rom, slot);
  }

  toString(): string {
    // Figure out the name of the slot, the original item, etc
    return `${this.itemName}: ${this.slotName} (${this.originalItem})`;
  }
}

function slotToItem(rom: Rom, slot: number): string {
  if (slot >= 0x70) return 'Mimic';
  return rom.items[rom.itemGets[slot].itemId].messageName;
}
