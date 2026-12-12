import {useState} from 'preact/hooks';
import {EnumType, FieldInfo, Script} from '../config/runtime';
import {formatEnumName, formatFieldName} from './presets';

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
  checkBeta: {min: -4, max: 4, step: 0.1, xf: logTransformer(2)},
  itemBeta: {min: -4, max: 4, step: 0.1, xf: logTransformer(2)},
  checkDistributionWeight: {min: 0, max: 2, step: 0.1, xf: logTransformer(1)},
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
  const pos = xf.toPosition(props.value);
  const min = Math.min(props.min, pos);
  const max = Math.max(props.max, pos);

  return (
    <>
      <input
        type="number"
        disabled={props.disabled}
        step={props.transform ? 'any' : props.step}
        value={props.value}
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

export function formatFieldValue(field: FieldInfo<any, any>, val: unknown): string {
  if (val instanceof Script) return '=' + val.script;
  if (field.type instanceof EnumType && typeof val === 'number') {
    try {
      return formatEnumName(String(field.type.toJson(val)));
    } catch {
      return String(val);
    }
  }
  if (typeof val === 'boolean') return val ? 'ON' : 'OFF';
  return String(val ?? '');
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
  onChange: (next: unknown) => void;
  onHover?: (doc: FieldDoc) => void;
}) {
  const {
    field, value, resolvedDefault, disabled, isHiddenValue,
    hasLocalOverride, sourceLabel, onChange, onHover,
  } = props;
  const [showHelp, setShowHelp] = useState(false);

  const doc = getFieldDoc(field);
  const helpText = props.comment?.trim() || doc.text;
  const hasHelp = Boolean(helpText || doc.enumDocs.length > 0);
  const tooltipText = [
    helpText,
    ...doc.enumDocs.map(e => `${e.name}: ${e.comment}`),
  ].filter(Boolean).join('\n');

  const isScript = !isHiddenValue && value instanceof Script;
  const isRandomPick = isScript && (value as Script).script.trim() === '?';
  const defVal = resolvedDefault ?? getFieldDefault(field);
  const effective = value === undefined ? defVal : value;
  const isModified = !isHiddenValue && value !== undefined && !isScript && value !== defVal;

  let rowClass = 'field-row';
  if (doc.unimplemented) rowClass += ' unimplemented';
  if (isHiddenValue) {
    rowClass += ' field-hidden';
  } else if (isScript) {
    rowClass += ' changed-rand';
  } else if (isModified) {
    rowClass += effective === false ? ' changed-off' : ' changed-on';
  }

  const canScript = field.isScriptable();
  const canPick = canScript && typeof field.type.pick === 'function' && (
      field.type.name === 'bool' ||
      field.type instanceof EnumType ||
      (field.range != null && Number.isFinite(field.range[0]) && Number.isFinite(field.range[1]))
  );

  const toggleRandom = () => {
    if (isRandomPick) {
      onChange(undefined);
    } else {
      onChange(new Script('?'));
    }
  };

  const toggleExpr = () => {
    if (isScript && !isRandomPick) {
      onChange(undefined);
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
        <input
          type="text"
          class="expr-input"
          disabled={disabled}
          value={'=' + (value as Script).script}
          onChange={(e: any) => {
            const raw = String(e.currentTarget.value).trim();
            if (!raw) {
              onChange(undefined);
            } else {
              onChange(new Script(raw.startsWith('=') ? raw.slice(1) : raw));
            }
          }}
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
      const numVal = typeof effective === 'number' ? effective : 0;
      return (
        <select
          disabled={disabled}
          value={numVal}
          onChange={(e: any) => onChange(Number(e.currentTarget.value))}
        >
          {field.type.values.map(v => (
            <option key={v.value} value={v.value}>
              {formatEnumName(v.name)}
            </option>
          ))}
        </select>
      );
    }

    if (field.type.name === 'float' || field.type.name === 'uint32' || field.type.name === 'int32') {
      const isFloat = field.type.name === 'float';
      const numVal = typeof effective === 'number' ? effective : 0;
      const logCfg = LOG_FIELDS[field.name];
      const min = logCfg ? logCfg.min : (field.range?.[0] ?? (field.type.name === 'uint32' ? 0 : -10));
      const max = logCfg ? logCfg.max : (field.range?.[1] ?? (isFloat ? 5 : 100));
      const step = logCfg ? logCfg.step : (isFloat ? 0.05 : 1);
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
      class={rowClass}
      onMouseEnter={() => onHover?.({...doc, text: helpText})}
      onFocusIn={() => onHover?.({...doc, text: helpText})}
    >
      <div class="field-label" title={tooltipText || undefined}>
        <span>{formatFieldName(field.name)}</span>
        {doc.unimplemented && <span class="wip-badge" title="Not yet wired into the shuffle">WIP</span>}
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
      <div class="field-control">{renderInput()}</div>
      <div style="display:flex; align-items:center;">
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
        {!isHiddenValue && (hasLocalOverride ?? value !== undefined) && (
          <button
            type="button"
            class="mini"
            disabled={disabled}
            title={hasLocalOverride ? 'Clear local override (revert to layer/default)' : 'Reset to default'}
            onClick={() => onChange(undefined)}
          >
            ↺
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
