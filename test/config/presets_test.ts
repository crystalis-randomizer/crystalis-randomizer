import {describe, it, expect} from 'bun:test';
import {Config, ConfigGenerator, ModuleGenerator} from '../../src/js/config';
import {Script} from '../../src/js/config/runtime';
import {ScriptEvaluator} from '../../src/js/config/script';
import {FlagSet} from '../../src/js/flagset';
import {Random} from '../../src/js/random';
import {
  base64UrlToBytes,
  bytesToBase64Url,
  configVerificationHash,
  decodeGeneratorFromHash,
  disambiguatePresetNames,
  mergePresetLayers,
  PresetLayer,
} from '../../src/js/ui/presets';

describe('v2 preset encoding & verification', () => {
  it('round-trips ConfigGenerator with scripts and hideConfig via base64url', () => {
    const gen = new ConfigGenerator();
    gen.hideConfig = true;
    gen.scripts = ['chaos = rand() < 0.5'];
    gen.placement = new Config.PlacementGenerator();
    gen.placement.mimicCount = new Script('?');
    gen.maps = new Config.MapsGenerator();
    gen.maps.dungeonMaps = true;

    const encoded = bytesToBase64Url(gen.toBinary());
    const decoded = ConfigGenerator.fromBinary(base64UrlToBytes(encoded));
    expect(decoded.hideConfig).toBe(true);
    expect(decoded.scripts).toEqual(['chaos = rand() < 0.5']);
    expect(decoded.maps?.dungeonMaps).toBe(true);
    expect(decoded.placement?.mimicCount).toBeInstanceOf(Script);
    expect((decoded.placement?.mimicCount as Script).script).toBe('?');

    const fromHash = decodeGeneratorFromHash(`#cfg=${encoded}&name=Mystery%20Test&seed=abcd1234`);
    expect(fromHash.name).toBe('Mystery Test');
    expect(fromHash.seed).toBe('abcd1234');
    expect(fromHash.gen?.hideConfig).toBe(true);
  });

  it('excludes non-seed-affecting options from verification hash', () => {
    const g1 = new ConfigGenerator();
    g1.maps = new Config.MapsGenerator();
    g1.maps.dungeonMaps = true;

    const g2 = ConfigGenerator.fromBinary(g1.toBinary());
    g2.options = new Config.OptionsGenerator();
    g2.options.fun = new Config.FunGenerator();
    g2.options.fun.randomizeMusic = true;

    expect(configVerificationHash(g1)).toBe(configVerificationHash(g2));

    // Changing a seed-affecting field changes the hash.
    g2.maps!.dungeonMaps = false;
    expect(configVerificationHash(g1)).not.toBe(configVerificationHash(g2));
  });

  it('FlagSet.fromConfig preserves explicit ConfigGenerator across filterRandom', () => {
    const gen = new ConfigGenerator();
    gen.maps = new Config.MapsGenerator();
    gen.maps.wildWarpCount = 11;
    const fs = FlagSet.fromConfig(gen, '@Standard');
    const filtered = fs.filterRandom(new Random(42));
    expect(filtered.config.maps.wildWarpCount).toBe(11);
  });

  it('merges ordered partial preset layers without clobbering unset fields', () => {
    const base = new ConfigGenerator();
    base.enemies = new Config.EnemiesGenerator();
    base.enemies.expScalingFactor = 2.5;
    base.enemies.permadeath = false;
    base.placement = new Config.PlacementGenerator();
    base.placement.earlySword = true;

    const mod = new ConfigGenerator();
    mod.enemies = new Config.EnemiesGenerator();
    mod.enemies.permadeath = true; // overrides only permadeath, leaves expScalingFactor & earlySword alone

    const layers: PresetLayer[] = [
      {id: '1', name: 'Base', gen: base, hidden: false, hash: configVerificationHash(base)},
      {id: '2', name: 'Permadeath', gen: mod, hidden: false, hash: configVerificationHash(mod)},
    ];
    const res = mergePresetLayers(layers);
    expect(res.hasHiddenLayer).toBe(false);
    expect(res.hiddenFields.size).toBe(0);
    expect(res.merged.enemies?.expScalingFactor).toBe(2.5);
    expect(res.merged.enemies?.permadeath).toBe(true);
    expect(res.merged.placement?.earlySword).toBe(true);
    expect(res.fieldSource.get('enemies.expScalingFactor')).toBe('Base');
    expect(res.fieldSource.get('enemies.permadeath')).toBe('Permadeath');
  });

  it('supports partial hidden settings when non-hidden modules or local edits sit on top', () => {
    const mystery = new ConfigGenerator();
    mystery.hideConfig = true;
    mystery.enemies = new Config.EnemiesGenerator();
    mystery.enemies.permadeath = true;
    mystery.placement = new Config.PlacementGenerator();
    mystery.placement.earlySword = true;

    const visibleMod = new ConfigGenerator();
    visibleMod.enemies = new Config.EnemiesGenerator();
    visibleMod.enemies.expScalingFactor = 2.5;

    const local = new ConfigGenerator();
    local.debug = new Config.DebugGenerator();
    local.debug.trainer = true;

    const layers: PresetLayer[] = [
      {id: 'm', name: 'Mystery', gen: mystery, hidden: true, hash: configVerificationHash(mystery)},
      {id: 'v', name: 'Fast EXP', gen: visibleMod, hidden: false, hash: configVerificationHash(visibleMod)},
    ];
    const res = mergePresetLayers(layers, local);
    expect(res.hasHiddenLayer).toBe(true);
    // Fields from the hidden layer (and untouched defaults) remain hidden:
    expect(res.hiddenFields.has('enemies.permadeath')).toBe(true);
    expect(res.hiddenFields.has('placement.earlySword')).toBe(true);
    expect(res.hiddenFields.has('maps.addEastCave')).toBe(true);
    // Fields explicitly set by the visible layer stacked AFTER it or by localOverrides are visible:
    expect(res.hiddenFields.has('enemies.expScalingFactor')).toBe(false);
    expect(res.hiddenFields.has('debug.trainer')).toBe(false);
    // Effective values are all merged properly:
    expect(res.merged.enemies?.permadeath).toBe(true);
    expect(res.merged.enemies?.expScalingFactor).toBe(2.5);
    expect(res.merged.debug?.trainer).toBe(true);
  });

  it('merges repeated wildWarpLocations and map armorDefense across layers', () => {
    const base = new ConfigGenerator();
    base.maps = new Config.MapsGenerator();
    base.maps.wildWarp = Config.Maps.WildWarp.FIXED;
    base.maps.wildWarpLocations = [0x02, 0x18]; // LEAF, BRYNMAER
    base.items = new Config.ItemsGenerator();
    base.items.armorDefense = new Map([[0x0d, 5]]);

    const mod = new ConfigGenerator();
    mod.items = new Config.ItemsGenerator();
    mod.items.armorDefense = new Map([[0x15, 12]]);

    const res = mergePresetLayers([
      {id: '1', name: 'Base', gen: base, hidden: false, hash: configVerificationHash(base)},
      {id: '2', name: 'Mod', gen: mod, hidden: false, hash: configVerificationHash(mod)},
    ]);
    expect(res.merged.maps?.wildWarpLocations).toEqual([0x02, 0x18]);
    expect(res.merged.items?.armorDefense?.get(0x0d)).toBe(5);
    expect(res.merged.items?.armorDefense?.get(0x15)).toBe(12);
  });

  it('round-trips proto Module container with metadata and condition via #mod=', () => {
    const mod = new ModuleGenerator();
    mod.title = 'Chaos Turbo';
    mod.description = 'Fast EXP when chaos is true';
    mod.section = 'enemies';
    mod.condition = 'chaos';
    mod.config = new ConfigGenerator();
    mod.config.enemies = new Config.EnemiesGenerator();
    mod.config.enemies.expScalingFactor = 2.5;

    const encoded = bytesToBase64Url(mod.toBinary());
    const dec = decodeGeneratorFromHash(`#mod=${encoded}`);
    expect(dec.mod?.title).toBe('Chaos Turbo');
    expect(dec.mod?.description).toBe('Fast EXP when chaos is true');
    expect(dec.mod?.section).toBe('enemies');
    expect(dec.mod?.condition).toBe('chaos');
    expect(dec.gen?.enemies?.expScalingFactor).toBe(2.5);
  });

  it('applies conditional module layers via script variables during generate()', () => {
    const base = new ConfigGenerator();
    base.scripts = ['chaos = 1'];
    base.enemies = new Config.EnemiesGenerator();
    base.enemies.expScalingFactor = 1;

    const turbo = new ConfigGenerator();
    turbo.enemies = new Config.EnemiesGenerator();
    turbo.enemies.expScalingFactor = 2.5;

    const resOn = mergePresetLayers([
      {id: 'b', name: 'Base', gen: base, hidden: false, hash: '0', isBase: true},
      {id: 'm', name: 'Turbo', gen: turbo, hidden: false, hash: '1', condition: 'chaos'},
    ]);
    const cfgOn = resOn.merged.generate(new ScriptEvaluator(new Random(1)));
    expect(cfgOn.enemies.expScalingFactor).toBe(2.5);

    const baseOff = new ConfigGenerator();
    baseOff.scripts = ['chaos = 0'];
    baseOff.enemies = new Config.EnemiesGenerator();
    baseOff.enemies.expScalingFactor = 1;
    const resOff = mergePresetLayers([
      {id: 'b', name: 'Base', gen: baseOff, hidden: false, hash: '0', isBase: true},
      {id: 'm', name: 'Turbo', gen: turbo, hidden: false, hash: '1', condition: 'chaos'},
    ]);
    const cfgOff = resOff.merged.generate(new ScriptEvaluator(new Random(1)));
    expect(cfgOff.enemies.expScalingFactor).toBe(1);
  });

  it('supports percentage shorthand =33% in ScriptEvaluator without breaking modulo', () => {
    const gen0 = new ConfigGenerator();
    gen0.enemies = new Config.EnemiesGenerator();
    gen0.enemies.permadeath = new Script('0%');
    expect(gen0.generate(new ScriptEvaluator(new Random(1))).enemies.permadeath).toBe(false);

    const gen100 = new ConfigGenerator();
    gen100.enemies = new Config.EnemiesGenerator();
    gen100.enemies.permadeath = new Script('100%');
    expect(gen100.generate(new ScriptEvaluator(new Random(1))).enemies.permadeath).toBe(true);

    // Modulo operator still works normally
    const genMod = new ConfigGenerator();
    genMod.placement = new Config.PlacementGenerator();
    genMod.placement.mimicCount = new Script('10 % 4');
    expect(genMod.generate(new ScriptEvaluator(new Random(1))).placement.mimicCount).toBe(2);
  });

  it('couples all fields of a conditional module to one shared script variable', () => {
    const base = new ConfigGenerator();
    const mod = new ConfigGenerator();
    mod.items = new Config.ItemsGenerator();
    mod.items.noStabs = true;
    mod.items.chargeWhileWalkingSpeed = 7;
    mod.items.warriorRingTurret = true;

    const res = mergePresetLayers([
      {id: 'b', name: 'Base', gen: base, hidden: false, hash: '0', isBase: true},
      {id: 'm', name: 'Charge Shots Only', gen: mod, hidden: false, hash: '1', condition: '?'},
    ]);
    expect(res.merged.scripts?.some(s => s.startsWith('mod_chargeShotsOnly ='))).toBe(true);

    let onCount = 0;
    let offCount = 0;
    for (let seed = 1; seed <= 30; seed++) {
      const cfg = res.merged.generate(new ScriptEvaluator(new Random(seed)));
      // All 3 fields must ALWAYS agree on every seed!
      if (cfg.items.noStabs) {
        onCount++;
        expect(cfg.items.chargeWhileWalkingSpeed).toBe(7);
        expect(cfg.items.warriorRingTurret).toBe(true);
      } else {
        offCount++;
        expect(cfg.items.chargeWhileWalkingSpeed).toBe(0);
        expect(cfg.items.warriorRingTurret).toBe(false);
      }
    }
    expect(onCount).toBeGreaterThan(0);
    expect(offCount).toBeGreaterThan(0);
  });

  it('expands proto-level presets like VANILLA in mergePresetLayers', () => {
    const vanilla = new ConfigGenerator();
    vanilla.presets = ['VANILLA'];
    const res = mergePresetLayers([
      {id: 'v', name: 'Vanilla', gen: vanilla, hidden: false, hash: '0', isBase: true},
    ]);
    expect(res.merged.placement?.algorithm).toBe(0); // VANILLA
    expect(res.merged.placement?.mimics).toBe(0); // VANILLA
    expect(res.merged.placement?.consumables).toBe(0); // VANILLA
    expect(res.merged.enemies?.randomizeEnemies).toBe(0); // VANILLA
    expect(res.merged.towns?.shopContents).toBe(0); // VANILLA
    expect(res.merged.maps?.wildWarp).toBe(1); // VANILLA
    expect(res.fieldSource.get('placement.algorithm')).toBe('Vanilla');
  });

  it('recursively expands nested conditional modules with compound parent/child conditions', () => {
    const base = new ConfigGenerator();
    base.items = new Config.ItemsGenerator();
    base.items.noStabs = false;
    base.enemies = new Config.EnemiesGenerator();
    base.enemies.permadeath = false;

    const innerCfg = new ConfigGenerator();
    innerCfg.enemies = new Config.EnemiesGenerator();
    innerCfg.enemies.permadeath = true;

    const innerMod = new ModuleGenerator();
    innerMod.title = 'Inner';
    innerMod.condition = '50%';
    innerMod.config = innerCfg;

    const outerCfg = new ConfigGenerator();
    outerCfg.items = new Config.ItemsGenerator();
    outerCfg.items.noStabs = true;
    outerCfg.modules = [innerMod];

    const res = mergePresetLayers([
      {id: 'b', name: 'Base', gen: base, hidden: false, hash: '0', isBase: true},
      {id: 'o', name: 'Outer', gen: outerCfg, hidden: false, hash: '1', condition: '50%'},
    ]);

    let outerOff = 0;
    let outerOnInnerOff = 0;
    let bothOn = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const cfg = res.merged.generate(new ScriptEvaluator(new Random(seed)));
      if (!cfg.items.noStabs) {
        // Inner MUST NEVER activate when Outer is false!
        expect(cfg.enemies.permadeath).toBe(false);
        outerOff++;
      } else if (cfg.enemies.permadeath) {
        bothOn++;
      } else {
        outerOnInnerOff++;
      }
    }
    expect(outerOff).toBeGreaterThan(0);
    expect(outerOnInnerOff).toBeGreaterThan(0);
    expect(bothOn).toBeGreaterThan(0);
  });

  it('isolates script variables per module instantiation so modules cannot clobber each other', () => {
    const base = new ConfigGenerator();

    const modA = new ConfigGenerator();
    modA.scripts = ['x = true'];
    modA.items = new Config.ItemsGenerator();
    modA.items.noStabs = new Script('x');

    const modB = new ConfigGenerator();
    modB.scripts = ['x = false'];
    modB.enemies = new Config.EnemiesGenerator();
    modB.enemies.permadeath = new Script('x');

    const res = mergePresetLayers([
      {id: 'b', name: 'Base', gen: base, hidden: false, hash: '0', isBase: true},
      {id: 'a', name: 'Mod A', gen: modA, hidden: false, hash: '1'},
      {id: 'c', name: 'Mod B', gen: modB, hidden: false, hash: '2'},
    ]);

    const cfg = res.merged.generate(new ScriptEvaluator(new Random(1)));
    // Mod A's x=true must not be overwritten by Mod B's x=false!
    expect(cfg.items.noStabs).toBe(true);
    expect(cfg.enemies.permadeath).toBe(false);
  });

  it('applies blanket hidden semantics for nested hidden submodules with selective local reveal', () => {
    const base = new ConfigGenerator();
    base.items = new Config.ItemsGenerator();
    base.items.noStabs = false;

    const secretCfg = new ConfigGenerator();
    secretCfg.hideConfig = true;
    secretCfg.enemies = new Config.EnemiesGenerator();
    secretCfg.enemies.permadeath = true;

    const secretMod = new ModuleGenerator();
    secretMod.title = 'Secret Sub';
    secretMod.config = secretCfg;

    const outerCfg = new ConfigGenerator();
    outerCfg.modules = [secretMod];

    const local = new ConfigGenerator();
    local.items = new Config.ItemsGenerator();
    local.items.noStabs = true;

    const res = mergePresetLayers(
      [
        {id: 'b', name: 'Base', gen: base, hidden: false, hash: '0', isBase: true},
        {id: 'o', name: 'Outer', gen: outerCfg, hidden: false, hash: '1'},
      ],
      local,
    );

    expect(res.hasHiddenLayer).toBe(true);
    // Unrelated seed fields AND secret module's fields are both hidden (no leakage of which fields were touched)
    expect(res.hiddenFields.has('enemies.permadeath')).toBe(true);
    expect(res.hiddenFields.has('maps.addEastCave')).toBe(true);
    // Local override on top reveals ONLY the field it explicitly sets
    expect(res.hiddenFields.has('items.noStabs')).toBe(false);
  });

  it('never leaks nested submodule names or conditions in fieldSource when outer preset is hidden', () => {
    const noBowCfg = new ConfigGenerator();
    noBowCfg.triggers = new Config.TriggersGenerator();
    noBowCfg.triggers.draygon2SpawnsWithoutBowOfTruth = true;
    noBowCfg.triggers.draygon2PortalAtStart = true;

    const noBowMod = new ModuleGenerator();
    noBowMod.title = 'No Bow Mode';
    noBowMod.condition = '?';
    noBowMod.config = noBowCfg;

    const superSecret = new ConfigGenerator();
    superSecret.hideConfig = true;
    superSecret.triggers = new Config.TriggersGenerator();
    superSecret.triggers.draygon2SpawnsWithoutBowOfTruth = new Script('mod_noBowMode ? (30%) : (70%)');
    superSecret.triggers.thunderSwordWarp = Config.Triggers.ThunderSwordWarp.FIXED;
    superSecret.modules = [noBowMod];
    superSecret.scripts = ['mod_noBowMode = (50%)'];

    const res = mergePresetLayers([
      {id: 's', name: 'Super Secret', gen: superSecret, hidden: true, hash: '0', isBase: true},
    ]);

    expect(res.hasHiddenLayer).toBe(true);
    // Every hidden seed field MUST attribute solely to 'Super Secret', NEVER 'No Bow Mode' or '(if ?)'.
    for (const [key, src] of res.fieldSource.entries()) {
      expect(src).toBe('Super Secret');
      expect(res.hiddenFields.has(key)).toBe(true);
    }
    // Outer explicit override must win over its bundled submodule.
    expect((res.merged.triggers?.draygon2SpawnsWithoutBowOfTruth as Script)?.script).toBe('mod_noBowMode ? (30%) : (70%)');
  });

  it('disambiguates saved presets/modules with colliding names using short hash suffixes', () => {
    const out = disambiguatePresetNames([
      {id: 'a', name: 'Super Secret', binary: '', hash: 'a1b2c3d4', hidden: true, addedAt: 1},
      {id: 'b', name: 'Super Secret', binary: '', hash: 'ef567890', hidden: true, addedAt: 2},
      {id: 'c', name: 'Unique Name', binary: '', hash: '11223344', hidden: false, addedAt: 3},
    ]);
    expect(out[0].name).toBe('Super Secret [a1b2]');
    expect(out[1].name).toBe('Super Secret [ef56]');
    expect(out[2].name).toBe('Unique Name');
  });

  it('supports short-circuiting && and || in ScriptEvaluator', () => {
    const ev = new ScriptEvaluator(new Random(1));
    const f = Config.Enemies.permadeath;
    expect(ev.evaluate('true && true', f)).toBe(true);
    expect(ev.evaluate('true && false', f)).toBe(false);
    expect(ev.evaluate('false && true', f)).toBe(false);
    expect(ev.evaluate('false || true', f)).toBe(true);
    expect(ev.evaluate('false || false', f)).toBe(false);
    expect(ev.evaluate('(100%) && (100%)', f)).toBe(true);
    expect(ev.evaluate('(0%) && (100%)', f)).toBe(false);
  });
});
