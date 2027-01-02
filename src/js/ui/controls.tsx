import {useEffect, useMemo, useRef, useState} from 'preact/hooks';
import {EnumType, FieldInfo, Script} from '../config/runtime';
import {formatEnumName, formatFieldName} from './presets';

export interface SearchableOption {
  value: string;
  label: string;
  sublabel?: string;
  searchText?: string;
}

/**
 * Type-to-filter autocomplete dropdown used for enums, items, locations,
 * presets, modules, player sprites, and music tracks/groups/pools.
 */
export function SearchableSelect(props: {
  options: readonly SearchableOption[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  clearOnSelect?: boolean;
  minWidth?: number;
  maxVisible?: number;
  compact?: boolean;
}) {
  const {
    options,
    value,
    onChange,
    placeholder = 'Select or type to filter...',
    disabled = false,
    clearOnSelect = false,
    minWidth = 180,
    maxVisible = 80,
    compact = false,
  } = props;

  const selected = useMemo(
    () => options.find(o => o.value === value),
    [options, value],
  );
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const [menuRect, setMenuRect] = useState<{left: number; top: number; width: number; maxHeight: number; flipUp: boolean} | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const updateMenuRect = () => {
    const el = inputRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const spaceBelow = window.innerHeight - r.bottom - 8;
    const spaceAbove = r.top - 8;
    const flipUp = spaceBelow < 180 && spaceAbove > spaceBelow;
    const maxHeight = Math.max(100, Math.min(260, flipUp ? spaceAbove : spaceBelow));
    setMenuRect({
      left: r.left,
      top: flipUp ? r.top : r.bottom,
      width: Math.max(r.width, minWidth),
      maxHeight,
      flipUp,
    });
  };

  useEffect(() => {
    if (!open) return;
    updateMenuRect();
    const onDocDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
        setQuery('');
      }
    };
    const onReposition = () => updateMenuRect();
    document.addEventListener('mousedown', onDocDown);
    window.addEventListener('resize', onReposition);
    window.addEventListener('scroll', onReposition, true);
    return () => {
      document.removeEventListener('mousedown', onDocDown);
      window.removeEventListener('resize', onReposition);
      window.removeEventListener('scroll', onReposition, true);
    };
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options.slice(0, maxVisible);
    const terms = q.split(/\s+/).filter(Boolean);
    const out: SearchableOption[] = [];
    for (const o of options) {
      const hay = (o.searchText ?? `${o.label} ${o.sublabel ?? ''}`).toLowerCase();
      if (terms.every(t => hay.includes(t))) {
        out.push(o);
        if (out.length >= maxVisible) break;
      }
    }
    return out;
  }, [options, query, maxVisible]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query, open]);

  const pick = (opt: SearchableOption) => {
    onChange(opt.value);
    setOpen(false);
    setQuery('');
  };

  const displayValue = open
    ? query
    : (clearOnSelect ? '' : (selected?.label ?? ''));
  const fontSize = compact ? '11px' : '12px';

  return (
    <div
      ref={rootRef}
      style={`position:relative; display:inline-block; min-width:${minWidth}px;`}
    >
      <input
        ref={inputRef}
        type="text"
        disabled={disabled}
        value={displayValue}
        placeholder={open ? placeholder : (selected?.label || placeholder)}
        style={`width:100%; box-sizing:border-box; padding-right:20px; font-size:${fontSize};`}
        onFocus={() => {
          if (disabled) return;
          setOpen(true);
          setQuery('');
        }}
        onInput={(e: any) => {
          setOpen(true);
          setQuery(String(e.currentTarget.value));
        }}
        onKeyDown={(e: any) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setOpen(true);
            setActiveIdx(i => Math.min(filtered.length - 1, i + 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActiveIdx(i => Math.max(0, i - 1));
          } else if (e.key === 'Enter') {
            if (open && filtered[activeIdx]) {
              e.preventDefault();
              pick(filtered[activeIdx]);
            }
          } else if (e.key === 'Escape') {
            setOpen(false);
            setQuery('');
          }
        }}
      />
      <span
        style="position:absolute; right:6px; top:50%; transform:translateY(-50%); pointer-events:none; font-size:10px; opacity:0.65;"
      >
        ▾
      </span>
      {open && !disabled && menuRect && (
        <div
          style={`position:fixed; left:${menuRect.left}px; ${
            menuRect.flipUp
              ? `bottom:${window.innerHeight - menuRect.top}px;`
              : `top:${menuRect.top}px;`
          } min-width:${menuRect.width}px; max-width:min(460px, 90vw); z-index:9999; max-height:${menuRect.maxHeight}px; overflow-y:auto; background:#0d1220; border:1px solid #4d6288; box-shadow:0 4px 14px rgba(0,0,0,0.75);`}
        >
          {filtered.length === 0 ? (
            <div class="muted" style={`padding:5px 8px; font-size:${fontSize};`}>No matches</div>
          ) : (
            filtered.map((opt, idx) => (
              <div
                key={opt.value + ':' + idx}
                style={`padding:3px 8px; cursor:pointer; font-size:${fontSize}; line-height:1.3; display:flex; justify-content:space-between; align-items:baseline; gap:8px; background:${
                  idx === activeIdx ? '#24355a' : (opt.value === value ? '#182238' : 'transparent')
                };`}
                onMouseEnter={() => setActiveIdx(idx)}
                onMouseDown={(e: any) => {
                  e.preventDefault();
                  pick(opt);
                }}
              >
                <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">{opt.label}</span>
                {opt.sublabel && <span class="muted" style="font-size:10px; white-space:nowrap;">{opt.sublabel}</span>}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}

export interface NumberTransformer {
  toValue(pos: number): number;
  toPosition(val: number): number;
}

export function logTransformer(digits: number): NumberTransformer {
  return {
    toValue(x: number) {
      if (!x) return 0;
      if (x < 0) return -this.toValue(-x);
      return Math.round(10 ** (x - digits + 2)) / 100;
    },
    toPosition(x: number) {
      if (!x) return 0;
      if (x < 0) return -this.toPosition(-x);
      return Math.round(Math.log10(x) * 100) / 100 + digits;
    },
  };
}

const ID_TRANSFORMER: NumberTransformer = {
  toValue: x => x,
  toPosition: x => x,
};

const LOG_FIELDS: Record<string, {min: number; max: number; step: number; xf: NumberTransformer}> = {
  checkBeta: {min: -1, max: 2, step: 0.1, xf: logTransformer(1)},
  itemBeta: {min: -1, max: 2, step: 0.1, xf: logTransformer(1)},
  checkDistributionWeight: {min: -1, max: 2, step: 0.1, xf: logTransformer(1)},
};

export function PixelBar(props: {min: number; max: number; value: number}) {
  const {min, max, value} = props;
  const span = Math.max(1e-6, max - min);
  const pct = 100 / span;
  const clamped = Math.max(min, Math.min(value, max));
  const fullStyle: Record<string, string> = {};
  const zeroStyle: Record<string, string> = {};

  if (min >= 0) {
    zeroStyle.display = 'none';
    fullStyle.left = '0';
    fullStyle.width = `${(clamped - min) * pct}%`;
  } else if (max <= 0) {
    zeroStyle.display = 'none';
    fullStyle.right = '0';
    fullStyle.width = `${(max - clamped) * pct}%`;
  } else {
    const zero = -min * pct;
    zeroStyle.left = `${zero}%`;
    if (clamped < 0) {
      fullStyle.right = `${100 - zero}%`;
      fullStyle.width = `${-clamped * pct}%`;
      fullStyle.backgroundPositionX = 'right';
    } else {
      fullStyle.left = `${zero}%`;
      fullStyle.width = `${clamped * pct}%`;
      fullStyle.backgroundPositionX = 'left';
    }
  }

  return (
    <div class="bar">
      <div class="inner">
        <div class="full" style={fullStyle} />
        <div class="zero" style={zeroStyle} />
      </div>
    </div>
  );
}

/** Cleans float32 rounding artifacts like 0.07999999821186066 -> 0.08. */
export function cleanNumber(n: number): number {
  if (!Number.isFinite(n) || Number.isInteger(n)) return n;
  return Number(n.toPrecision(6));
}

export function PixelSlider(props: {
  value: number;
  min: number;
  max: number;
  step: number;
  transform?: NumberTransformer;
  disabled?: boolean;
  onChange: (val: number) => void;
}) {
  const xf = props.transform ?? ID_TRANSFORMER;
  const displayVal = cleanNumber(props.value);
  const pos = xf.toPosition(displayVal);
  const min = Math.min(props.min, pos);
  const max = Math.max(props.max, pos);

  return (
    <>
      <input
        type="number"
        disabled={props.disabled}
        step={props.transform ? 'any' : props.step}
        value={displayVal}
        onChange={(e: any) => {
          const n = Number(e.currentTarget.value);
          if (!Number.isNaN(n)) props.onChange(n);
        }}
      />
      <div class="pixel-slider">
        <PixelBar min={min} max={max} value={pos} />
        <input
          type="range"
          disabled={props.disabled}
          min={min}
          max={max}
          step={props.step}
          value={pos}
          onInput={(e: any) => {
            const p = Number(e.currentTarget.value);
            props.onChange(xf.toValue(p));
          }}
        />
      </div>
    </>
  );
}

export function getFieldDefault(field: FieldInfo<any, any>): unknown {
  if (field.isRepeated()) return [];
  if (field.isMap()) return new Map();
  const d = field.default;
  if (d instanceof Script) return d;
  if (d != null) return d;
  if (field.type.name === 'bool') return false;
  if (field.type instanceof EnumType) return field.type.values[0]?.value ?? 0;
  if (field.type.name === 'uint32' || field.type.name === 'int32' || field.type.name === 'float') {
    return field.range?.[0] ?? 0;
  }
  return '';
}

export interface FieldDoc {
  title: string;
  text: string;
  enumDocs: Array<{name: string; comment: string}>;
  unimplemented?: boolean;
}

export function getFieldDoc(field: FieldInfo<any, any>): FieldDoc {
  const text = (field.comment || '').replace(/\s+/g, ' ').trim();
  const enumDocs: Array<{name: string; comment: string}> = [];
  if (field.type instanceof EnumType) {
    for (const v of field.type.values) {
      const c = (v.comment || '').replace(/\s+/g, ' ').trim();
      if (c) enumDocs.push({name: formatEnumName(v.name), comment: c});
    }
  }
  return {
    title: formatFieldName(field.name),
    text,
    enumDocs,
    unimplemented: Boolean(field.options.unimplemented),
  };
}

/** Rewrites `rand() < 0.33` / `rand()<.33` into friendly `33%` shorthand for display. */
export function formatScriptForDisplay(script: string): string {
  const s = script.trim();
  const m = /^\(?\s*rand\s*\(\s*\)\s*<\s*(0?\.\d+|1(?:\.0+)?|0)\s*\)?$/.exec(s);
  if (m) {
    const pct = Math.round(Number(m[1]) * 10000) / 100;
    return `${pct}%`;
  }
  return s;
}

export function formatFieldValue(field: FieldInfo<any, any>, val: unknown): string {
  if (val instanceof Script) return '=' + formatScriptForDisplay(val.script);
  if (field.isRepeated() && Array.isArray(val)) {
    if (val.length === 0) return '(empty)';
    const items = val.map(v => {
      if (field.type instanceof EnumType && typeof v === 'number') {
        try { return formatEnumName(String(field.type.toJson(v))); } catch { return String(v); }
      }
      return String(v);
    });
    return items.length <= 4 ? items.join(', ') : `${items.slice(0, 3).join(', ')} (+${items.length - 3} more)`;
  }
  if (field.isMap() && val instanceof Map) {
    if (val.size === 0) return '(empty)';
    const keyType = (field.type as any).keyType;
    const parts: string[] = [];
    for (const [k, v] of val.entries()) {
      const kStr = keyType instanceof EnumType && typeof k === 'number'
        ? formatEnumName(String(keyType.toJson(k)))
        : String(k);
      parts.push(`${kStr}=${v}`);
    }
    return parts.length <= 4 ? parts.join(', ') : `${parts.slice(0, 3).join(', ')} (+${parts.length - 3} more)`;
  }
  if (field.type instanceof EnumType && typeof val === 'number') {
    try {
      return formatEnumName(String(field.type.toJson(val)));
    } catch {
      return String(val);
    }
  }
  if (typeof val === 'boolean') return val ? 'ON' : 'OFF';
  if (typeof val === 'number') return String(cleanNumber(val));
  return String(val ?? '');
}

function getEnumVisual(enumName: string, valueName: string): {icon: string; cls: string} {
  // Special case for WildWarp: MEZAME is off/default, VANILLA is standard/on, RANDOM is star, FIXED is diamond
  if (enumName === 'WildWarp') {
    if (valueName === 'MEZAME') return {icon: '☐', cls: 'mt-off'};
    if (valueName === 'VANILLA') return {icon: '☑', cls: 'mt-on'};
    if (valueName === 'RANDOM') return {icon: '✦', cls: 'mt-rand'};
    if (valueName === 'FIXED') return {icon: '◆', cls: 'mt-fixed'};
  }
  switch (valueName) {
    case 'FORBID':
    case 'VANILLA':
    case 'NONE':
    case 'NOTHING':
    case 'STUDENT':
      return {icon: '☐', cls: 'mt-off'};
    case 'REQUIRE':
    case 'SHUFFLE':
    case 'START':
    case 'ASSUMED_FILL':
      return {icon: '☑', cls: 'mt-on'};
    case 'ALLOW':
      return {icon: '◈', cls: 'mt-alt'};
    case 'RANDOM':
    case 'RANDOM_TOWN':
      return {icon: '✦', cls: 'mt-rand'};
    case 'FIXED':
      return {icon: '◆', cls: 'mt-fixed'};
    default:
      return {icon: '◉', cls: 'mt-alt'};
  }
}

function MultiStateToggle(props: {
  enumType: EnumType;
  value: number;
  disabled?: boolean;
  onChange: (next: number) => void;
}) {
  const {enumType, value, disabled, onChange} = props;
  const vals = enumType.values;
  const idx = Math.max(0, vals.findIndex(v => v.value === value));
  const cur = vals[idx] || vals[0];
  const vis = getEnumVisual(enumType.name, cur.name);

  const cycle = (delta: 1 | -1) => {
    if (disabled) return;
    const nextIdx = (idx + delta + vals.length) % vals.length;
    onChange(vals[nextIdx].value);
  };

  return (
    <button
      type="button"
      class={`multi-toggle ${vis.cls}`}
      disabled={disabled}
      title={`${formatEnumName(cur.name)}${cur.comment ? ': ' + cur.comment.trim() : ''} (click to cycle, right-click for previous)`}
      onClick={(e: any) => cycle(e.shiftKey ? -1 : 1)}
      onContextMenu={(e: any) => { e.preventDefault(); cycle(-1); }}
    >
      <span class="mt-icon">{vis.icon}</span>
      <span class="mt-label">{formatEnumName(cur.name)}</span>
      <span class="mt-pips">
        {vals.map((v, i) => (
          <span key={v.value} class={i === idx ? 'pip active' : 'pip'} />
        ))}
      </span>
    </button>
  );
}

function DiscreteBoxPicker(props: {
  value: number;
  min: number;
  max: number;
  disabled?: boolean;
  onChange: (val: number) => void;
}) {
  const {value, min, max, disabled, onChange} = props;
  const clamped = Math.max(min, Math.min(max, Math.round(value)));
  const span = max - min + 1;

  const cycle = (delta: 1 | -1) => {
    if (disabled) return;
    const next = ((clamped - min + delta + span) % span) + min;
    onChange(next);
  };

  // For min === 0, render boxes 1..max (first N filled); clicking box 1 when value === 1 toggles to 0.
  // For min >= 1, render boxes min..max (first N filled).
  // For min < 0, render boxes min..max with a zero divider.
  const boxes: number[] = [];
  const start = min === 0 ? 1 : min;
  for (let i = start; i <= max; i++) boxes.push(i);

  const isFilled = (b: number) => {
    if (min < 0) {
      if (clamped === 0) return b === 0;
      if (clamped > 0) return b > 0 && b <= clamped;
      return b < 0 && b >= clamped;
    }
    return b <= clamped;
  };

  return (
    <div class="box-picker">
      <button
        type="button"
        class="box-val"
        disabled={disabled}
        title={`Current: ${clamped} (click to cycle ${min}..${max}, right-click for previous)`}
        onClick={(e: any) => cycle(e.shiftKey ? -1 : 1)}
        onContextMenu={(e: any) => { e.preventDefault(); cycle(-1); }}
      >
        {clamped}
      </button>
      <div class="box-strip">
        {boxes.map(b => {
          const filled = isFilled(b);
          const isZero = min < 0 && b === 0;
          return (
            <button
              key={b}
              type="button"
              disabled={disabled}
              class={`pip-box${filled ? ' filled' : ''}${isZero ? ' zero-box' : ''}`}
              title={min === 0 && b === clamped ? `Set to ${b - 1}` : `Set to ${b}`}
              onClick={() => {
                if (min === 0 && b === clamped) {
                  onChange(b - 1);
                } else {
                  onChange(b);
                }
              }}
            />
          );
        })}
      </div>
    </div>
  );
}

const REPEATED_MAX: Record<string, number> = {
  wildWarpLocations: 15,
  startingItems: 16,
  thunderSwordWarpItems: 16,
};

function RepeatedEnumControl(props: {
  field: FieldInfo<any, any>;
  enumType: EnumType;
  value: number[];
  disabled?: boolean;
  onChange: (next: number[] | undefined) => void;
}) {
  const {field, enumType, value, disabled, onChange} = props;
  const maxItems = REPEATED_MAX[field.name] ?? 32;
  const list = Array.isArray(value) ? value : [];
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [overIdx, setOverIdx] = useState<number | null>(null);

  const updateAt = (i: number, nextVal: number) => {
    const copy = [...list];
    copy[i] = nextVal;
    onChange(copy);
  };
  const removeAt = (i: number) => {
    const copy = list.filter((_, idx) => idx !== i);
    onChange(copy.length ? copy : undefined);
  };
  const reorder = (from: number, to: number) => {
    if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return;
    const copy = [...list];
    const [item] = copy.splice(from, 1);
    copy.splice(to, 0, item);
    onChange(copy);
  };
  const addItem = () => {
    if (list.length >= maxItems) return;
    const def = field.name === 'wildWarpLocations'
      ? (enumType.values[1]?.value ?? enumType.values[0]?.value ?? 0)
      : (enumType.values[0]?.value ?? 0);
    onChange([...list, def]);
  };

  return (
    <div class="repeated-list">
      <div class="repeated-header">
        <button
          type="button"
          class="mini primary"
          disabled={disabled || list.length >= maxItems}
          onClick={addItem}
        >
          + Add ({list.length}/{maxItems})
        </button>
        {list.length === 0 && (
          <span class="muted">
            {field.name === 'startingItems'
              ? 'No starting items'
              : field.name === 'wildWarpLocations'
                ? 'Only Mezame Shrine (#0)'
                : 'No locations configured'}
          </span>
        )}
      </div>
      {field.name === 'wildWarpLocations' && (
        <div class="repeated-item" style="opacity:0.75;">
          <span class="drag-handle" style="visibility:hidden;">≡</span>
          <span class="muted" style="min-width:22px;">#0</span>
          <span style="flex:1;">Mezame Shrine (pinned)</span>
        </div>
      )}
      {list.map((v, i) => (
        <div
          key={i}
          class={`repeated-item${overIdx === i && dragIdx !== i ? ' drag-over' : ''}`}
          draggable={!disabled}
          onDragStart={(e: any) => {
            setDragIdx(i);
            e.dataTransfer?.setData('text/plain', String(i));
          }}
          onDragOver={(e: any) => {
            e.preventDefault();
            if (overIdx !== i) setOverIdx(i);
          }}
          onDrop={(e: any) => {
            e.preventDefault();
            if (dragIdx != null) reorder(dragIdx, i);
            setDragIdx(null);
            setOverIdx(null);
          }}
          onDragEnd={() => {
            setDragIdx(null);
            setOverIdx(null);
          }}
        >
          <span class="drag-handle" title="Drag to reorder">≡</span>
          <span class="muted" style="min-width:22px;">#{i + 1}</span>
          <SearchableSelect
            disabled={disabled}
            value={String(v)}
            options={enumType.values.map(ev => {
              let label = formatEnumName(ev.name);
              if (field.name === 'startingItems') {
                if (ev.value === 0x2f) label = 'Leather Boots (Speed Boots)';
                else if (ev.value === 0x29) label = 'Gas Mask (Hazmat Suit)';
              }
              return {value: String(ev.value), label};
            })}
            onChange={val => updateAt(i, Number(val))}
            minWidth={210}
          />
          <button type="button" class="danger mini" disabled={disabled} onClick={() => removeAt(i)} title="Remove">✕</button>
        </div>
      ))}
    </div>
  );
}

function MapFieldControl(props: {
  field: FieldInfo<any, any>;
  value: Map<number, number>;
  disabled?: boolean;
  onChange: (next: Map<number, number> | undefined) => void;
}) {
  const {field, value, disabled, onChange} = props;
  const keyType = (field.type as any).keyType as EnumType | undefined;
  const entries = value instanceof Map ? [...value.entries()] : [];

  const isArmorDefense = field.name === 'armorDefense';
  const isBury = field.name === 'bury';
  const isEarly = field.name === 'early';
  const minVal = 0;
  const maxVal = (isBury || isEarly) ? 20 : 255;
  const defaultVal = isBury ? 3 : isEarly ? 1 : 10;
  const addLabel = isArmorDefense ? '+ Add Override' : '+ Add Item';
  const emptyLabel = isArmorDefense
    ? 'Using default defense values'
    : isBury
      ? 'No buried items'
      : isEarly
        ? 'No early items'
        : 'No entries';
  const unitLabel = isArmorDefense ? 'def' : isBury ? 'min sphere' : isEarly ? 'max sphere' : '';

  // For armorDefense, filter ItemName to shields (0x0d..0x14) and armors (0x15..0x1c).
  const keyOptions = keyType instanceof EnumType
    ? (isArmorDefense
      ? keyType.values.filter(v => v.value >= 0x0d && v.value <= 0x1c)
      : keyType.values)
    : [];

  const setMap = (pairs: Array<[number, number]>) => {
    onChange(pairs.length ? new Map(pairs) : undefined);
  };

  const addEntry = () => {
    const used = new Set(entries.map(([k]) => k));
    const nextKey = keyOptions.find(v => !used.has(v.value))?.value ?? keyOptions[0]?.value ?? 0;
    setMap([...entries, [nextKey, defaultVal]]);
  };

  return (
    <div class="repeated-list">
      <div class="repeated-header">
        <button
          type="button"
          class="mini primary"
          disabled={disabled || (keyOptions.length > 0 && entries.length >= keyOptions.length)}
          onClick={addEntry}
        >
          {addLabel}
        </button>
        {entries.length === 0 && <span class="muted">{emptyLabel}</span>}
      </div>
      {entries.map(([k, v], i) => (
        <div key={i} class="repeated-item">
          <SearchableSelect
            disabled={disabled}
            value={String(k)}
            options={keyOptions.map(ev => ({
              value: String(ev.value),
              label: formatEnumName(ev.name),
            }))}
            onChange={val => {
              const copy: Array<[number, number]> = [...entries];
              copy[i] = [Number(val), v];
              setMap(copy);
            }}
            minWidth={190}
          />
          <span class="muted">→</span>
          <input
            type="number"
            min={minVal}
            max={maxVal}
            step={1}
            disabled={disabled}
            value={v}
            onChange={(e: any) => {
              const n = Number(e.currentTarget.value);
              if (Number.isNaN(n)) return;
              const copy: Array<[number, number]> = [...entries];
              copy[i] = [k, Math.max(minVal, Math.min(maxVal, Math.round(n)))];
              setMap(copy);
            }}
          />
          {unitLabel && <span class="muted">{unitLabel}</span>}
          <button
            type="button"
            class="danger mini"
            disabled={disabled}
            onClick={() => setMap(entries.filter((_, idx) => idx !== i))}
            title="Remove entry"
          >
            ✕
          </button>
        </div>
      ))}
    </div>
  );
}

/** Controlled script expression input that preserves in-progress edits across parent re-renders. */
function ExprInput(props: {
  displayValue: string;
  disabled?: boolean;
  onCommit: (raw: string) => void;
}) {
  const {displayValue, disabled, onCommit} = props;
  const [draft, setDraft] = useState(displayValue);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) setDraft(displayValue);
  }, [displayValue, focused]);

  return (
    <input
      type="text"
      class="expr-input"
      disabled={disabled}
      value={focused ? draft : displayValue}
      onFocus={() => {
        setDraft(displayValue);
        setFocused(true);
      }}
      onInput={(e: any) => setDraft(String(e.currentTarget.value))}
      onBlur={() => {
        setFocused(false);
        if (draft !== displayValue) onCommit(draft.trim());
      }}
      onKeyDown={(e: any) => {
        if (e.key === 'Enter') {
          e.currentTarget.blur();
        } else if (e.key === 'Escape') {
          setDraft(displayValue);
          setFocused(false);
          e.currentTarget.blur();
        }
      }}
    />
  );
}

export function FieldControl(props: {
  field: FieldInfo<any, any>;
  value: unknown;
  resolvedDefault?: unknown;
  comment?: string;
  disabled?: boolean;
  isHiddenValue?: boolean;
  hasLocalOverride?: boolean;
  sourceLabel?: string;
  isDependent?: boolean;
  dependentHint?: string;
  highlighted?: boolean;
  domId?: string;
  onChange: (next: unknown) => void;
  onHover?: (doc: FieldDoc) => void;
}) {
  const {
    field, value, resolvedDefault, disabled, isHiddenValue,
    hasLocalOverride, sourceLabel, isDependent, dependentHint,
    highlighted, domId, onChange, onHover,
  } = props;
  const [showHelp, setShowHelp] = useState(false);

  const doc = getFieldDoc(field);
  const helpText = props.comment?.trim() || doc.text;
  const hasHelp = Boolean(helpText || doc.enumDocs.length > 0);
  const tooltipText = [
    helpText,
    ...doc.enumDocs.map(e => `${e.name}: ${e.comment}`),
  ].filter(Boolean).join('\n');

  const isRepeated = field.isRepeated();
  const isMap = field.isMap();
  const isScript = !isHiddenValue && value instanceof Script;
  const isRandomPick = isScript && (value as Script).script.trim() === '?';
  const defVal = resolvedDefault ?? getFieldDefault(field);
  const concreteDefVal = defVal instanceof Script
    ? (field.type.name === 'bool'
      ? false
      : field.type instanceof EnumType
        ? (field.type.values[0]?.value ?? 0)
        : (field.range?.[0] ?? 0))
    : defVal;
  const effective = value === undefined ? defVal : value;
  const isModified = !isHiddenValue && value !== undefined && !isScript && (
    isRepeated
      ? Array.isArray(value) && value.length > 0
      : isMap
        ? value instanceof Map && value.size > 0
        : value !== defVal
  );

  let rowClass = 'field-row';
  if (doc.unimplemented) rowClass += ' unimplemented';
  if (isDependent) rowClass += ' dependent';
  if (isRepeated || isMap) rowClass += ' wide-row';
  if (highlighted) rowClass += ' field-highlight';
  if (isHiddenValue) {
    rowClass += ' field-hidden';
  } else if (isScript) {
    rowClass += ' changed-rand';
  } else if (isModified) {
    rowClass += effective === false ? ' changed-off' : ' changed-on';
  }

  const canScript = !isRepeated && !isMap && field.isScriptable();
  const canPick = canScript && typeof field.type.pick === 'function' && (
      field.type.name === 'bool' ||
      field.type instanceof EnumType ||
      (field.range != null && Number.isFinite(field.range[0]) && Number.isFinite(field.range[1]))
  );

  const toggleRandom = () => {
    if (isRandomPick) {
      // If the =? came from a base preset (e.g. Mystery), set a concrete local override
      // instead of clearing localOverrides (which would fall right back to =?).
      onChange(hasLocalOverride ? undefined : concreteDefVal);
    } else {
      onChange(new Script('?'));
    }
  };

  const toggleExpr = () => {
    if (isScript && !isRandomPick) {
      onChange(hasLocalOverride ? undefined : concreteDefVal);
    } else {
      const seedExpr = isRandomPick ? '?' : String(effective ?? 0);
      onChange(new Script(seedExpr));
    }
  };

  const renderInput = () => {
    if (isHiddenValue) {
      return (
        <div style="display:flex; align-items:center; gap:8px;">
          <span class="hidden-field-pill">🔒 HIDDEN{sourceLabel ? ` (${sourceLabel})` : ''}</span>
          <button
            type="button"
            class="mini"
            disabled={disabled}
            title="Set an explicit visible override on top of the hidden preset"
            onClick={() => onChange(defVal)}
          >
            Override
          </button>
        </div>
      );
    }

    if (isScript) {
      return (
        <ExprInput
          displayValue={'=' + formatScriptForDisplay((value as Script).script)}
          disabled={disabled}
          onCommit={raw => {
            if (!raw) {
              onChange(hasLocalOverride ? undefined : concreteDefVal);
            } else {
              onChange(new Script(raw.startsWith('=') ? raw.slice(1) : raw));
            }
          }}
        />
      );
    }

    if (isRepeated && field.type instanceof EnumType) {
      return (
        <RepeatedEnumControl
          field={field}
          enumType={field.type}
          value={Array.isArray(effective) ? effective : []}
          disabled={disabled}
          onChange={v => onChange(v)}
        />
      );
    }

    if (isMap) {
      return (
        <MapFieldControl
          field={field}
          value={effective instanceof Map ? effective : new Map()}
          disabled={disabled}
          onChange={v => onChange(v)}
        />
      );
    }

    if (field.type.name === 'bool') {
      return (
        <label style="cursor:pointer; display:flex; align-items:center;">
          <input
            type="checkbox"
            disabled={disabled}
            checked={Boolean(effective)}
            onChange={(e: any) => onChange(Boolean(e.currentTarget.checked))}
          />
          <span class="muted">{Boolean(effective) ? 'ON' : 'OFF'}</span>
        </label>
      );
    }

    if (field.type instanceof EnumType) {
      const numVal = typeof effective === 'number' ? effective : (field.type.values[0]?.value ?? 0);
      if (field.type.values.length >= 2 && field.type.values.length <= 4) {
        return (
          <MultiStateToggle
            enumType={field.type}
            value={numVal}
            disabled={disabled}
            onChange={v => onChange(v)}
          />
        );
      }
      return (
        <SearchableSelect
          disabled={disabled}
          value={String(numVal)}
          options={field.type.values.map(v => ({
            value: String(v.value),
            label: formatEnumName(v.name),
          }))}
          onChange={val => onChange(Number(val))}
          minWidth={200}
        />
      );
    }

    if (field.type.name === 'float' || field.type.name === 'uint32' || field.type.name === 'int32') {
      const isFloat = field.type.name === 'float';
      const numVal = typeof effective === 'number' ? effective : 0;
      const logCfg = LOG_FIELDS[field.name];
      const min = logCfg ? logCfg.min : (field.range?.[0] ?? (field.type.name === 'uint32' ? 0 : -10));
      const max = logCfg ? logCfg.max : (field.range?.[1] ?? (isFloat ? 5 : 100));
      const step = logCfg ? logCfg.step : (isFloat ? 0.05 : 1);
      if (!isFloat && !logCfg && max - min <= 16) {
        return (
          <DiscreteBoxPicker
            value={numVal}
            min={min}
            max={max}
            disabled={disabled}
            onChange={v => onChange(Math.round(v))}
          />
        );
      }
      return (
        <PixelSlider
          value={numVal}
          min={min}
          max={max}
          step={step}
          transform={logCfg?.xf}
          disabled={disabled}
          onChange={v => onChange(isFloat ? Math.round(v * 1000) / 1000 : Math.round(v))}
        />
      );
    }

    return (
      <input
        type="text"
        disabled={disabled}
        value={String(effective ?? '')}
        onChange={(e: any) => onChange(e.currentTarget.value)}
      />
    );
  };

  return (
    <div
      id={domId}
      class={rowClass}
      onMouseEnter={() => onHover?.({...doc, text: helpText})}
      onFocusIn={() => onHover?.({...doc, text: helpText})}
    >
      <div class="field-label" title={tooltipText || undefined}>
        {isDependent && <span class="dep-branch">└</span>}
        <span>{formatFieldName(field.name)}</span>
        {dependentHint && <span class="dep-hint">({dependentHint})</span>}
        {doc.unimplemented && <span class="wip-badge" title="Not yet wired into the shuffle">WIP</span>}
      </div>
      <div class="field-control">{renderInput()}</div>
      <div class="field-actions">
        {!isHiddenValue && canPick && (
          <button
            type="button"
            class={isRandomPick ? 'mini active-rand' : 'mini'}
            disabled={disabled}
            title="Toggle uniform random (=?)"
            onClick={toggleRandom}
          >
            ?
          </button>
        )}
        {!isHiddenValue && canScript && (
          <button
            type="button"
            class={isScript && !isRandomPick ? 'mini active-rand' : 'mini'}
            disabled={disabled}
            title="Enter custom expression (=...)"
            onClick={toggleExpr}
          >
            =
          </button>
        )}
        {!isHiddenValue && (
          <button
            type="button"
            class="mini"
            disabled={disabled || !(hasLocalOverride ?? value !== undefined)}
            title={
              (hasLocalOverride ?? value !== undefined)
                ? (hasLocalOverride ? 'Clear local override (revert to layer/default)' : 'Reset to default')
                : 'Already at default'
            }
            onClick={() => onChange(undefined)}
          >
            ↺
          </button>
        )}
        {hasHelp && (
          <button
            type="button"
            class={showHelp ? 'mini active-help' : 'mini'}
            title="Toggle inline help"
            onClick={() => setShowHelp(s => !s)}
          >
            i
          </button>
        )}
      </div>
      {showHelp && hasHelp && (
        <div class="field-help">
          {helpText && <div>{helpText}</div>}
          {doc.enumDocs.length > 0 && (
            <ul class="enum-help-list">
              {doc.enumDocs.map(e => (
                <li key={e.name}><strong>{e.name}:</strong> {e.comment}</li>
              ))}
            </ul>
          )}
          {doc.unimplemented && (
            <div class="warn" style="margin-top:4px;">Note: This option is not yet wired into the shuffle.</div>
          )}
        </div>
      )}
    </div>
  );
}
