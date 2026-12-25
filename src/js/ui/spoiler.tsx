export interface SpoilerSlot {
  slot: number;
  slotName: string;
  item: number;
  itemName?: string;
  originalItem?: string;
  toString?: () => string;
}

export interface SpoilerData {
  flags?: string;
  resolvedOptions?: Array<{section: string; field: string; label: string; value: string; reason: 'mystery' | 'hidden'}>;
  possibleSections?: Set<string> | string[];
  slots?: Array<SpoilerSlot | null>;
  route?: Array<unknown>;
  mazes?: Array<{id: number; name: string; maze: string}>;
  trades?: Array<{itemId: number; item: string; npc: string}>;
  unidentifiedItems?: Array<{itemId: number; oldName: string; newName: string}>;
  walls?: Array<{location: string; oldElement: number; newElement: number}>;
  wildWarps?: Array<{id: number; name: string}>;
  houses?: Array<{houseId?: number; house: string; townId?: number; town: string}>;
  npcs?: Array<{npcId: number; npc: string; from: string; to: string}>;
  musicTracklist?: string[];
}

const WALL_ELEMENTS = ['Wind', 'Fire', 'Water', 'Thunder'] as const;

function formatSlot(s: SpoilerSlot): string {
  if (s.itemName != null && s.slotName != null) {
    return `${s.itemName}: ${s.slotName}${s.originalItem ? ` (${s.originalItem})` : ''}`;
  }
  if (s.toString && s.toString !== Object.prototype.toString) return String(s);
  return `${s.item}: ${s.slotName || s.slot}`;
}

function formatEntry(x: unknown): string {
  if (x == null) return '';
  if (typeof x === 'string') return x;
  if (typeof x === 'object') {
    const o = x as Record<string, unknown>;
    if ('toString' in o && o.toString !== Object.prototype.toString) return String(o);
    return JSON.stringify(o);
  }
  return String(x);
}

interface SpoilerSection {
  key: string;
  title: string;
  rows: string[];
  alwaysShow?: boolean;
  preformatted?: boolean;
}

export function SpoilerView(props: {spoiler: SpoilerData | null; race: boolean}) {
  const {spoiler, race} = props;
  if (race) {
    return (
      <div class="panel">
        <div class="warn">Race mode is enabled — spoiler log is hidden.</div>
      </div>
    );
  }
  if (!spoiler) return null;

  const possible = spoiler.possibleSections instanceof Set
      ? spoiler.possibleSections
      : new Set(spoiler.possibleSections || []);

  const resolvedOptions = (spoiler.resolvedOptions || [])
      .map(opt => `${opt.label}: ${opt.value}`);
  const items = (spoiler.slots || [])
      .filter((x): x is SpoilerSlot => Boolean(x))
      .map(formatSlot)
      .sort((a, b) => a.localeCompare(b));
  const route = (spoiler.route || []).map(formatEntry);
  const trades = (spoiler.trades || [])
      .map(t => `${t.npc}: ${t.item}`)
      .sort((a, b) => a.localeCompare(b));
  const unidentifiedItems = (spoiler.unidentifiedItems || [])
      .map(u => `${u.newName}: ${u.oldName}`)
      .sort((a, b) => a.localeCompare(b));
  const walls = [...(spoiler.walls || [])]
      .sort((a, b) => a.location.localeCompare(b.location))
      .map(w => `${w.location}${w.oldElement === 3 ? ' (iron)' : ''}: ${WALL_ELEMENTS[w.newElement] ?? w.newElement}`);
  const wildWarps = (spoiler.wildWarps || []).map(w => w.name || String(w));
  const houses = (spoiler.houses || [])
      .map(h => `${h.house}: ${h.town}`.replace(/\s*-\s*/g, ' '))
      .sort((a, b) => a.localeCompare(b));
  const mazes = [...(spoiler.mazes || [])]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(m => `${m.name}:\n${m.maze}`);
  const npcs = (spoiler.npcs || [])
      .map(n => `${n.npc}: ${n.from} → ${n.to}`)
      .sort((a, b) => a.localeCompare(b));

  const sections: SpoilerSection[] = [
    {key: 'resolvedOptions', title: 'Resolved Options', rows: resolvedOptions},
    {key: 'items', title: 'Item Locations', rows: items, alwaysShow: true},
    {key: 'route', title: 'Logic Route', rows: route, alwaysShow: true},
    {key: 'trades', title: 'Trade-Ins', rows: trades},
    {key: 'unidentifiedItems', title: 'Unidentified Items', rows: unidentifiedItems},
    {key: 'walls', title: 'Walls', rows: walls},
    {key: 'wildWarps', title: 'Wild Warps', rows: wildWarps},
    {key: 'houses', title: 'Houses', rows: houses},
    {key: 'mazes', title: 'Mazes', rows: mazes, preformatted: true},
    {key: 'npcs', title: 'NPCs', rows: npcs},
    {key: 'musicTracklist', title: 'Music Tracklist', rows: spoiler.musicTracklist || []},
  ];

  // Show any alwaysShow section (if non-empty), any section with data, or any
  // optional section that had a non-zero chance of rolling under the generator
  // config — without displaying counts on optional headers so collapsed
  // sections never leak whether a mystery/hidden option rolled on or off.
  const visible = sections.filter(s =>
      s.alwaysShow ? s.rows.length > 0 : (s.rows.length > 0 || possible.has(s.key)));

  return (
    <div style="margin-top: 12px;">
      <h3>Spoiler Log</h3>
      {visible.map(sec => (
        <details class="spoiler-section" key={sec.key}>
          <summary>{sec.title}</summary>
          {sec.rows.length > 0 ? (
            <ul class="spoiler-list">
              {sec.rows.map((line, i) => (
                <li key={i} style={sec.preformatted ? 'white-space: pre-wrap; font-family: monospace;' : undefined}>
                  {line}
                </li>
              ))}
            </ul>
          ) : (
            <div class="muted" style="padding: 4px 12px 8px;">(vanilla / not enabled)</div>
          )}
        </details>
      ))}
    </div>
  );
}
