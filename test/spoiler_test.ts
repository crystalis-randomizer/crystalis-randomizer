import {describe, expect, it} from 'bun:test';
import {Config, ConfigGenerator} from '../src/js/config';
import {ScriptEvaluator} from '../src/js/config/script';
import {Random} from '../src/js/random';
import {Spoiler} from '../src/js/rom/spoiler';

describe('Spoiler.populateConfig', () => {
  it('logs resolved mystery options and marks optional sections possible even when they roll off', () => {
    const gen = ConfigGenerator.fromJson({
      presets: [Config.Preset.VANILLA],
      towns: {shuffleTrades: '=0%'},
      items: {unidentifiedItems: '=0%'},
      maps: {wallElements: '=0'},
    });
    const resolved = gen.generate(new ScriptEvaluator(new Random(1)));
    expect(resolved.towns.shuffleTrades).toBe(false);
    expect(resolved.items.unidentifiedItems).toBe(false);
    expect(resolved.maps.wallElements).toBe(Config.Randomization.VANILLA);

    const spoiler = new Spoiler(null as any);
    spoiler.populateConfig(gen, resolved);

    // All three rolled off, yet all three must be in possibleSections so
    // collapsed spoiler headers never leak mystery outcomes.
    expect(spoiler.possibleSections.has('resolvedOptions')).toBe(true);
    expect(spoiler.possibleSections.has('trades')).toBe(true);
    expect(spoiler.possibleSections.has('unidentifiedItems')).toBe(true);
    expect(spoiler.possibleSections.has('walls')).toBe(true);
    // Unconditionally off sections are omitted.
    expect(spoiler.possibleSections.has('npcs')).toBe(false);
    expect(spoiler.possibleSections.has('houses')).toBe(false);

    const byKey = new Map(spoiler.resolvedOptions.map(o => [`${o.section}.${o.field}`, o]));
    expect(byKey.get('towns.shuffleTrades')?.value).toBe('No');
    expect(byKey.get('items.unidentifiedItems')?.value).toBe('No');
    expect(byKey.get('maps.wallElements')?.value).toBe('Vanilla');
  });

  it('logs hidden preset options and marks all optional sections possible under hideConfig', () => {
    const gen = ConfigGenerator.fromJson({
      hideConfig: true,
      presets: [Config.Preset.VANILLA],
      maps: {wallElements: Config.Randomization.SHUFFLE},
    });
    const resolved = gen.generate(new ScriptEvaluator(new Random(1)));

    const spoiler = new Spoiler(null as any);
    spoiler.populateConfig(gen, resolved);

    expect(spoiler.possibleSections.has('resolvedOptions')).toBe(true);
    expect(spoiler.possibleSections.has('trades')).toBe(true);
    expect(spoiler.possibleSections.has('unidentifiedItems')).toBe(true);
    expect(spoiler.possibleSections.has('walls')).toBe(true);
    expect(spoiler.possibleSections.has('wildWarps')).toBe(true);
    expect(spoiler.possibleSections.has('houses')).toBe(true);
    expect(spoiler.possibleSections.has('mazes')).toBe(true);
    expect(spoiler.possibleSections.has('npcs')).toBe(true);

    const wallOpt = spoiler.resolvedOptions.find(o => o.section === 'maps' && o.field === 'wallElements');
    expect(wallOpt?.value).toBe('Shuffle');
    expect(wallOpt?.reason).toBe('hidden');
  });
});
