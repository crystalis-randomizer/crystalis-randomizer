import {describe, expect, it} from 'bun:test';
import {Config, ConfigGenerator} from '../src/js/config';
import {ScriptEvaluator} from '../src/js/config/script';
import {Random} from '../src/js/random';
import {buildRandomConfig, estimateConfigDifficulty} from '../src/js/ui/builder';

function presetScore(preset?: string): number {
  const g = new ConfigGenerator();
  if (preset) g.presets = [preset];
  return estimateConfigDifficulty(g).score;
}

describe('Difficulty estimator & Build Me a Config', () => {
  it('orders built-in presets monotonically from Casual to Full Stupid', () => {
    const casual = presetScore('CASUAL');
    const basic = presetScore('BASIC');
    const standard = presetScore();
    const advanced = presetScore('ADVANCED');
    const hardcore = presetScore('HARDCORE');
    const fullStupid = presetScore('FULL_STUPID');

    expect(casual).toBeLessThan(basic);
    expect(basic).toBeLessThan(standard);
    expect(standard).toBeLessThan(advanced);
    expect(advanced).toBeLessThan(hardcore);
    expect(hardcore).toBeGreaterThanOrEqual(advanced + 30);
    expect(fullStupid).toBeGreaterThanOrEqual(hardcore + 50);
  });

  it('respects glitch, map, and challenge constraints while hitting target difficulty', () => {
    const {gen, score} = buildRandomConfig({
      targetDifficulty: 40,
      allowMinorGlitches: false,
      allowMajorGlitches: false,
      allowMinorMaps: true,
      allowMajorMaps: false,
      allowChallenge: false,
    }, 12345);

    const cfg = gen.generate(new ScriptEvaluator(new Random(1)));
    // Disallowed categories stay off
    expect(cfg.glitches.statueGlitch).toBe(Config.GlitchMode.FORBID);
    expect(cfg.glitches.teleportSkip).toBe(Config.GlitchMode.FORBID);
    expect(cfg.glitches.rabbitSkip).toBe(Config.GlitchMode.FORBID);
    expect(cfg.glitches.ghettoFlight).toBe(Config.GlitchMode.FORBID);
    expect(cfg.maps.shuffleAreaConnections).toBe(0);
    expect(cfg.maps.dungeonMaps).toBe(false);
    expect(cfg.towns.shuffleNpcs).toBe(false);
    expect(cfg.enemies.permadeath).toBe(false);
    expect(cfg.maps.blackout).toBe(false);
    expect(cfg.items.noStabs).toBe(false);

    // Score lands close to target
    expect(Math.abs(score - 40)).toBeLessThanOrEqual(5);
  });

  it('produces varied configs across different seeds at the same target', () => {
    const constraints = {
      targetDifficulty: 50,
      allowMinorGlitches: true,
      allowMajorGlitches: true,
      allowMinorMaps: true,
      allowMajorMaps: true,
      allowChallenge: false,
    };
    const r1 = buildRandomConfig(constraints, 101);
    const r2 = buildRandomConfig(constraints, 202);
    expect(Math.abs(r1.score - 50)).toBeLessThanOrEqual(5);
    expect(Math.abs(r2.score - 50)).toBeLessThanOrEqual(5);
    expect(JSON.stringify(r1.gen.toJson())).not.toBe(JSON.stringify(r2.gen.toJson()));
  });
});
