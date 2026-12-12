export interface SpoilerData {
  flags?: string;
  slots?: Array<{slot?: string; item?: string} | null>;
  route?: Array<unknown>;
  mazes?: Array<{name?: string; screens?: number; [k: string]: unknown}>;
  trades?: Array<{want?: string; npc?: string; item?: string; [k: string]: unknown}>;
  items?: Array<{name?: string; orig?: string; [k: string]: unknown}>;
  walls?: Array<{name?: string; element?: string; [k: string]: unknown}>;
  wildWarps?: Array<{name?: string}>;
  houses?: Array<{house?: string; town?: string}>;
}

function formatEntry(x: unknown): string {
  if (x == null) return '';
  if (typeof x === 'string') return x;
  if (typeof x === 'object') {
    const o = x as Record<string, unknown>;
    if ('item' in o && 'slot' in o) return `${o.item}: ${o.slot}`;
    if ('toString' in o && o.toString !== Object.prototype.toString) return String(o);
    return JSON.stringify(o);
  }
  return String(x);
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

  const items = (spoiler.slots || [])
      .filter((x): x is NonNullable<typeof x> => Boolean(x))
      .map(formatEntry)
      .sort();
  const route = (spoiler.route || []).map(formatEntry);
  const trades = (spoiler.trades || []).map(formatEntry);
  const walls = (spoiler.walls || []).map(formatEntry);
  const wildWarps = (spoiler.wildWarps || []).map(w => w.name || String(w));
  const houses = (spoiler.houses || [])
      .map(h => `${h.house}: ${h.town}`.replace(/\s*-\s*/g, ' '));

  const sections: Array<[string, string[]]> = [
    ['Item Locations', items],
    ['Logic Route', route],
    ['Trade-Ins', trades],
    ['Walls', walls],
    ['Wild Warps', wildWarps],
    ['Houses', houses],
  ];

  return (
    <div style="margin-top: 12px;">
      <h3>Spoiler Log</h3>
      {spoiler.flags && (
        <div class="muted" style="margin-bottom: 8px;">
          Resolved flags: {spoiler.flags}
        </div>
      )}
      {sections.filter(([, rows]) => rows.length > 0).map(([title, rows]) => (
        <details class="spoiler-section" key={title} open={title === 'Item Locations'}>
          <summary>{title} ({rows.length})</summary>
          <ul class="spoiler-list">
            {rows.map((line, i) => <li key={i}>{line}</li>)}
          </ul>
        </details>
      ))}
    </div>
  );
}
