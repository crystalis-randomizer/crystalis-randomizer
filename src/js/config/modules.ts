import {Config, ConfigGenerator, ModuleGenerator} from './index';
import {FieldInfo, MessageType, Script} from './runtime';

export function makeChargeShotsOnlyConfig(): ConfigGenerator {
  const g = new ConfigGenerator();
  g.items = new Config.ItemsGenerator();
  g.items.noStabs = true;
  g.items.chargeWhileWalkingSpeed = 7;
  g.items.chargeWithItemSpeed = 8;
  g.items.chargeWhileWalkingWithItemSpeed = 8;
  g.items.warriorRingTurret = true;
  return g;
}

export function makeVanillaBonusItemsConfig(): ConfigGenerator {
  const g = new ConfigGenerator();
  g.items = new Config.ItemsGenerator();
  g.items.hazmatSuit = false;
  g.items.addSpeedBoots = false;
  g.items.rabbitBootsChargeWhileWalking = false;
  g.items.ceramicShieldPreventsParalysis = false;
  g.items.sacredShieldPreventsCurse = false;
  return g;
}

export function makeVanillaDolphinConfig(): ConfigGenerator {
  const g = new ConfigGenerator();
  g.triggers = new Config.TriggersGenerator();
  g.triggers.rideDolphin = Config.Triggers.RideDolphin.BEACH_KENSU;
  g.triggers.spawnFisherman = Config.Triggers.SpawnFisherman.HEALED_AND_SHELL_FLUTE;
  g.triggers.spawnBeachKensu = Config.Triggers.SpawnBeachKensu.NOTHING;
  g.triggers.beachKensuGivesItem = false;
  return g;
}

export function makeNoBowModeConfig(): ConfigGenerator {
  const g = new ConfigGenerator();
  g.triggers = new Config.TriggersGenerator();
  g.triggers.draygon2PortalAtStart = true;
  g.triggers.draygon2SpawnsWithoutBowOfTruth = true;
  return g;
}

export function makeModule(
    title: string,
    section: string,
    config: ConfigGenerator,
    condition?: string,
    description?: string,
): ModuleGenerator {
  const m = new ModuleGenerator();
  m.title = title;
  if (description) m.description = description;
  m.section = section;
  if (condition) m.condition = condition;
  m.config = config;
  return m;
}

const SEED_SECTIONS = [
  'placement', 'items', 'maps', 'triggers', 'enemies', 'towns', 'glitches', 'debug',
] as const;

function valueToScriptExpr(field: FieldInfo<any, any>, val: unknown): string | null {
  if (val instanceof Script) {
    const s = val.script.trim();
    return s && s !== '?' ? `(${s})` : null;
  }
  if (typeof val === 'boolean') return val ? 'true' : 'false';
  if (typeof val === 'number') return String(val);
  if (typeof val === 'string') return JSON.stringify(val);
  if (val === undefined) {
    const d = field.default;
    if (d instanceof Script) {
      const s = d.script.trim();
      return s && s !== '?' ? `(${s})` : null;
    }
    if (typeof d === 'boolean') return d ? 'true' : 'false';
    if (typeof d === 'number') return String(d);
    if (field.type.name === 'bool') return 'false';
    return '0';
  }
  return null;
}

/**
 * Expands any attached `gen.modules` into a flat `ConfigGenerator` ready for
 * `ConfigGenerator.generate()`, preserving explicit fields on `gen` as overrides
 * on top of its modules. Used by `FlagSet.config` (CLI/tests) when no UI merge
 * layer has already expanded modules.
 */
export function expandConfigModules(gen: ConfigGenerator): ConfigGenerator {
  if (!gen.modules?.length) return gen;
  const out = new ConfigGenerator();
  if (gen.race !== undefined) out.race = gen.race;
  if (gen.seed !== undefined) out.seed = gen.seed;
  if (gen.hideConfig) out.hideConfig = true;
  if (gen.presets?.length) out.presets = [...gen.presets];
  if (gen.scripts?.length) out.scripts = [...gen.scripts];

  const outRec = out as unknown as Record<string, Record<string, unknown> | undefined>;
  const usedVars = new Set<string>();

  const applyConfig = (src: ConfigGenerator, condVar?: string, depth = 0) => {
    if (depth > 16) return;
    if (src.modules?.length) {
      for (const sub of src.modules) {
        if (!sub?.config) continue;
        const rawCond = (sub.condition ?? '').trim().replace(/^=/, '').trim();
        let nextCond = condVar;
        if (rawCond) {
          const base = (sub.title || 'mod').replace(/[^a-zA-Z0-9]+/g, '');
          let v = `mod_${base}`;
          let n = 2;
          while (usedVars.has(v)) v = `mod_${base}${n++}`;
          usedVars.add(v);
          const expr = rawCond === '?' ? '50%' : rawCond;
          const full = condVar ? `(${condVar}) ? (${expr}) : false` : `(${expr})`;
          out.scripts = [...(out.scripts || []), `${v} = ${full}`];
          nextCond = v;
        }
        applyConfig(sub.config, nextCond, depth + 1);
      }
    }
    const srcRec = src as unknown as Record<string, Record<string, unknown> | undefined>;
    for (const sec of SEED_SECTIONS) {
      const sObj = srcRec[sec];
      if (!sObj) continue;
      const secField = Config.descriptor.fieldsByCanonicalizedName.get(sec);
      if (!secField || !(secField.type instanceof MessageType)) continue;
      for (const sf of secField.type.fieldsById.values()) {
        if (sf.type instanceof MessageType || sf.name === 'scripts' || sf.name === 'presets') continue;
        const val = sObj[sf.name];
        if (val === undefined) continue;
        if (!outRec[sec]) outRec[sec] = new secField.type.generatorCtor();
        if (condVar && sf.isScriptable() && !sf.isRepeated() && !sf.isMap()) {
          const modExpr = valueToScriptExpr(sf, val);
          const prevExpr = valueToScriptExpr(sf, outRec[sec]![sf.name]);
          if (modExpr && prevExpr) {
            if (modExpr === 'true' && prevExpr === 'false') {
              outRec[sec]![sf.name] = new Script(condVar);
            } else if (modExpr === 'false' && prevExpr === 'true') {
              outRec[sec]![sf.name] = new Script(`!${condVar}`);
            } else {
              outRec[sec]![sf.name] = new Script(`${condVar} ? ${modExpr} : ${prevExpr}`);
            }
          } else {
            outRec[sec]![sf.name] = val;
          }
        } else {
          outRec[sec]![sf.name] = val;
        }
      }
    }
    if (src.options) {
      if (!out.options) out.options = new Config.OptionsGenerator();
      const outOpts = out.options as unknown as Record<string, Record<string, unknown> | undefined>;
      const srcOpts = src.options as unknown as Record<string, Record<string, unknown> | undefined>;
      for (const sec of ['quality', 'fun', 'accessibility'] as const) {
        const sObj = srcOpts[sec];
        if (!sObj) continue;
        const secField = Config.Options.descriptor.fieldsByCanonicalizedName.get(sec);
        if (!secField || !(secField.type instanceof MessageType)) continue;
        for (const sf of secField.type.fieldsById.values()) {
          if (sf.type instanceof MessageType || sf.name === 'scripts' || sf.name === 'presets') continue;
          const val = sObj[sf.name];
          if (val === undefined) continue;
          if (!outOpts[sec]) outOpts[sec] = new secField.type.generatorCtor();
          outOpts[sec]![sf.name] = val;
        }
      }
    }
  };

  applyConfig(gen);
  return out;
}
