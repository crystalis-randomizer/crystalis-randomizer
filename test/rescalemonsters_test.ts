import {describe, expect, it} from 'bun:test';
import {existsSync, readFileSync} from 'fs';
import {Config, ConfigGenerator} from '../src/js/config';
import {FlagSet} from '../src/js/flagset';
import {deterministicPreParse} from '../src/js/pass/deterministic';
import {rescaleMonsters, sampleBetaInterpolated} from '../src/js/pass/rescalemonsters';
import {expandRom} from '../src/js/patch';
import {Random} from '../src/js/random';
import {Rom} from '../src/js/rom';

function mean(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}
function std(xs: number[]): number {
  const m = mean(xs);
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / xs.length);
}
function pearson(xs: number[], ys: number[]): number {
  const mx = mean(xs);
  const my = mean(ys);
  let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < xs.length; i++) {
    num += (xs[i] - mx) * (ys[i] - my);
    dx += (xs[i] - mx) ** 2;
    dy += (ys[i] - my) ** 2;
  }
  return num / Math.sqrt(dx * dy);
}

describe('sampleBetaInterpolated', () => {
  it('returns exact delta at variance = 0', () => {
    const r = new Random(42);
    for (const mu of [0, 0.2, 0.5, 0.8, 1]) {
      for (let i = 0; i < 10; i++) {
        expect(sampleBetaInterpolated(r, mu, 0)).toBe(mu);
      }
    }
  });

  it('produces a tight bell curve near mu at small variance', () => {
    const r = new Random(123);
    const n = 2000;
    const sLow = Array.from({length: n}, () => sampleBetaInterpolated(r, 0.2, 0.1));
    const sMid = Array.from({length: n}, () => sampleBetaInterpolated(r, 0.5, 0.1));
    const sHigh = Array.from({length: n}, () => sampleBetaInterpolated(r, 0.8, 0.1));
    expect(Math.abs(mean(sLow) - 0.2)).toBeLessThan(0.04);
    expect(Math.abs(mean(sMid) - 0.5)).toBeLessThan(0.03);
    expect(Math.abs(mean(sHigh) - 0.8)).toBeLessThan(0.04);
    expect(std(sMid)).toBeLessThan(0.13);
    expect(std(sMid)).toBeGreaterThan(0.07);
  });

  it('produces exact Uniform(0, 1) with zero correlation at variance = 1', () => {
    const r = new Random(999);
    const n = 4000;
    const mus: number[] = [];
    const samples: number[] = [];
    for (let i = 0; i < n; i++) {
      const mu = (i % 10) / 9;
      mus.push(mu);
      samples.push(sampleBetaInterpolated(r, mu, 1));
    }
    expect(Math.abs(mean(samples) - 0.5)).toBeLessThan(0.02);
    // Uniform(0, 1) std is 1 / sqrt(12) ~= 0.2887
    expect(Math.abs(std(samples) - 1 / Math.sqrt(12))).toBeLessThan(0.015);
    // Zero correlation with target mu
    expect(Math.abs(pearson(mus, samples))).toBeLessThan(0.05);
  });
});

const ROM_PATH = 'Crystalis.nes';
describe.skipIf(!existsSync(ROM_PATH))('rescaleMonsters randomizeStats', () => {
  function runWith(mode: number, variance: number, seed = 7) {
    const bytes = expandRom(new Uint8Array(readFileSync(ROM_PATH)), false);
    deterministicPreParse(bytes.subarray(0x10));
    const flags = FlagSet.fromConfig(ConfigGenerator.fromJson({
      presets: [Config.Preset.STANDARD],
      enemies: {
        randomizeStats: mode,
        rewardVariance: variance,
      },
    })).filterRandom(new Random(seed));
    const rom = new Rom(bytes);
    rescaleMonsters({rom, config: flags.config, random: new Random(seed)});
    return rom;
  }

  it('randomizes normal monster stats, normalizes Tomb Guardian, keeps robots gold-free and Mimic gold-rich', () => {
    const rom = runWith(Config.Randomization.RANDOM, 0.25, 7);

    // Sorcerer action $4e now has projectile difficulty
    expect(rom.objectActions[0x4e].data.projectile).toBe(4);

    // Tomb Guardian ($9a) normalized out of 60-hit brick wall
    const tg = rom.objects[0x9a].data;
    expect(tg[6]).toBeGreaterThanOrEqual(1);
    expect(tg[6]).toBeLessThanOrEqual(12);

    // Tower robots keep dgld = 0 and normal sexp
    for (const id of [0xa0, 0xa1, 0xa3]) {
      const d = rom.objects[id].data;
      expect(d[16] >>> 4).toBe(0);
      expect(d[17]).toBeGreaterThanOrEqual(24);
      expect(d[17]).toBeLessThanOrEqual(110);
    }

    // Mimic ($73) has bumped gold (8..15) and normal-range EXP
    const mimic = rom.objects[0x73].data;
    expect(mimic[16] >>> 4).toBeGreaterThanOrEqual(8);
    expect(mimic[16] >>> 4).toBeLessThanOrEqual(15);
    expect(mimic[17]).toBeGreaterThanOrEqual(16);
    expect(mimic[17]).toBeLessThanOrEqual(110);

    // Giant Red Slime ($69) and Dyna ($a4) untouched; Kelbesque ($68) randomized with bosses
    expect(rom.objects[0x69].data[6]).toBe(40);
    expect(rom.objects[0xa4].data[6]).toBe(32);
    expect(rom.objects[0x68].data[6]).toBeGreaterThanOrEqual(8);
    expect(rom.objects[0x68].data[6]).toBeLessThanOrEqual(28);
  });

  it('supports SHUFFLE mode cleanly across seeds', () => {
    const rom1 = runWith(Config.Randomization.SHUFFLE, 0, 1);
    const rom2 = runWith(Config.Randomization.SHUFFLE, 0, 2);
    // Different seeds produce different stat permutations
    const hits1 = [0x50, 0x51, 0x52, 0x53, 0x54, 0x58, 0x64, 0x9a].map(id => rom1.objects[id].data[6]);
    const hits2 = [0x50, 0x51, 0x52, 0x53, 0x54, 0x58, 0x64, 0x9a].map(id => rom2.objects[id].data[6]);
    expect(hits1).not.toEqual(hits2);
    for (const h of [...hits1, ...hits2]) {
      expect(h).toBeGreaterThanOrEqual(1);
      expect(h).toBeLessThanOrEqual(12);
    }
  });

  it('randomizes boss stats independently via randomizeBossStats (leaving Dyna untouched)', () => {
    const bytes = expandRom(new Uint8Array(readFileSync(ROM_PATH)), false);
    deterministicPreParse(bytes.subarray(0x10));
    const flags = FlagSet.fromConfig(ConfigGenerator.fromJson({
      presets: [Config.Preset.STANDARD],
      enemies: {
        randomizeStats: Config.Randomization.VANILLA,
        randomizeBossStats: Config.Randomization.RANDOM,
        rewardVariance: 0.25,
      },
    })).filterRandom(new Random(11));
    const rom = new Rom(bytes);
    rescaleMonsters({rom, config: flags.config, random: new Random(11)});

    // Normal monsters stay vanilla (Blue Slime = 1 hit, Tomb Guardian = 60 hits)
    expect(rom.objects[0x50].data[6]).toBe(1);
    expect(rom.objects[0x9a].data[6]).toBe(60);

    // Bosses randomized within [8..28] hits, [12..42] satk, [80..150] sexp, swrd preserved
    for (const [id, swrd] of [[0x57, 0], [0x68, 6], [0x7d, 7], [0x88, 8], [0x9b, 6]] as const) {
      const d = rom.objects[id].data;
      expect(d[6]).toBeGreaterThanOrEqual(8);
      expect(d[6]).toBeLessThanOrEqual(28);
      expect(d[7]).toBeGreaterThanOrEqual(12);
      expect(d[7]).toBeLessThanOrEqual(42);
      expect(d[8] >>> 4).toBe(swrd);
      expect(d[17]).toBeGreaterThanOrEqual(80);
      expect(d[17]).toBeLessThanOrEqual(150);
    }

    // Draygon 2 ($9e) keeps sexp = 0 and swrd = 6
    expect(rom.objects[0x9e].data[17]).toBe(0);
    expect(rom.objects[0x9e].data[8] >>> 4).toBe(6);

    // Dyna ($a4) and Dyna Pod ($b4) untouched
    expect(rom.objects[0xa4].data[6]).toBe(32);
    expect(rom.objects[0xb4].data[6]).toBe(48);
  });
});
