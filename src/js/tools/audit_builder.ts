#!/usr/bin/env bun

/**
 * Bulk audit & validation report for the v2 Config Builder difficulty catalog.
 *
 * Usage:
 *   bun run audit-builder
 *   bun src/js/tools/audit_builder.ts [--samples=10] [--all-allowed]
 */

import {Config, ConfigGenerator} from '../config';
import {EnumType, MessageType} from '../config/runtime';
import {
  buildRandomConfig,
  DIFFICULTY_CATALOG,
  estimateConfigDifficulty,
  getDifficultyRange,
  type BuilderConstraints,
  type OptionCategory,
} from '../ui/builder';

function formatChoiceValue(section: string, field: string, value: unknown): string {
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  const secField = Config.descriptor.fieldsByCanonicalizedName.get(section);
  if (secField?.type instanceof MessageType) {
    const f = secField.type.fieldsByCanonicalizedName.get(field.toLowerCase());
    if (f?.type instanceof EnumType && typeof value === 'number') {
      const ev = f.type.values.find(v => v.value === value);
      if (ev) return ev.name;
    }
  }
  return String(value);
}

function fmtDelta(d: number): string {
  return d > 0 ? `+${d}` : String(d);
}

function pad(s: string, n: number): string {
  return s.length >= n ? s : s + ' '.repeat(n - s.length);
}

function main() {
  const args = process.argv.slice(2);
  const allAllowed = args.includes('--all-allowed');
  const samplesArg = args.find(a => a.startsWith('--samples='));
  const samples = samplesArg ? Math.max(1, Number(samplesArg.split('=')[1]) || 10) : 10;

  // 1. Catalog table grouped by category
  console.log('=== 1. DIFFICULTY CATALOG BY CATEGORY ===\n');
  const byCategory = new Map<OptionCategory, typeof DIFFICULTY_CATALOG[number][]>();
  for (const spec of DIFFICULTY_CATALOG) {
    let list = byCategory.get(spec.category);
    if (!list) byCategory.set(spec.category, list = []);
    list.push(spec);
  }

  let globalMin = 0;
  let globalMax = 0;
  for (const [cat, specs] of byCategory) {
    let catMin = 0;
    let catMax = 0;
    console.log(`[${cat}] (${specs.length} options)`);
    for (const spec of specs) {
      const deltas = spec.choices.map(c => c.delta);
      const lo = Math.min(...deltas);
      const hi = Math.max(...deltas);
      catMin += lo;
      catMax += hi;
      const choicesStr = spec.choices
          .map(c => `${formatChoiceValue(spec.section, spec.field, c.value)}(${fmtDelta(c.delta)})`)
          .join(', ');
      const dep = spec.requires ? ' *' : '';
      console.log(`  ${pad(`${spec.section}.${spec.field}${dep}`, 38)} ${choicesStr}`);
    }
    globalMin += catMin;
    globalMax += catMax;
    console.log(`  => category delta range: [${fmtDelta(catMin)}, ${fmtDelta(catMax)}]\n`);
  }
  console.log(`Total raw delta range across all ${DIFFICULTY_CATALOG.length} options: [${fmtDelta(globalMin)}, ${fmtDelta(globalMax)}]`);
  console.log('(* = conditional on another option via requires())\n');

  // 2. Built-in presets breakdown
  console.log('=== 2. BUILT-IN PRESET SCORES & BREAKDOWN ===\n');
  const presets: Array<{name: string; preset?: string}> = [
    {name: 'Vanilla', preset: 'vanilla'},
    {name: 'Casual', preset: 'casual'},
    {name: 'Basic', preset: 'basic'},
    {name: 'Classic', preset: 'classic'},
    {name: 'Standard'}, // proto defaults
    {name: 'Advanced', preset: 'advanced'},
    {name: 'Hardcore', preset: 'hardcore'},
    {name: 'Full Stupid', preset: 'full_stupid'},
  ];

  for (const {name, preset} of presets) {
    const gen = new ConfigGenerator();
    if (preset != null) gen.presets = [preset];
    const {score, breakdown} = estimateConfigDifficulty(gen);
    const sorted = [...breakdown].sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
    console.log(`${pad(name, 13)} score = ${String(score).padStart(3)}  (${sorted.length} non-zero terms)`);
    if (sorted.length) {
      const terms = sorted.map(b => `${b.label} (${fmtDelta(b.delta)})`);
      // Wrap at ~100 chars for readability
      let line = '    ';
      for (const t of terms) {
        if (line.length + t.length + 2 > 104 && line.trim().length > 0) {
          console.log(line);
          line = '    ';
        }
        line += (line.trim().length > 0 ? ', ' : '') + t;
      }
      if (line.trim().length > 0) console.log(line);
    }
  }

  // 3. Target difficulty sampling
  const baseConstraints = {
    allowMinorGlitches: true,
    allowMajorGlitches: allAllowed,
    allowMinorMaps: true,
    allowMajorMaps: allAllowed,
    allowChallenge: allAllowed,
  };
  const range = getDifficultyRange(baseConstraints);
  console.log(`\n=== 3. BUILDER TARGET SAMPLING (${allAllowed ? 'all categories allowed' : 'default constraints'}, range=${range.min}..${range.max}, n=${samples}) ===\n`);
  console.log('Target | Min | Med | Max | AvgErr | Sample (seed=1) non-default options');
  console.log('-------|-----|-----|-----|--------|----------------------------------------------------');
  const step = Math.max(10, Math.round((range.max - range.min) / 8 / 5) * 5);
  const targets: number[] = [];
  for (let t = Math.max(10, Math.ceil(range.min / 5) * 5); t <= range.max; t += step) {
    targets.push(t);
  }
  for (const targetDifficulty of targets) {
    const constraints: BuilderConstraints = {
      ...baseConstraints,
      targetDifficulty,
    };
    const scores: number[] = [];
    let sampleSummary = '';
    for (let s = 1; s <= samples; s++) {
      const {gen, score} = buildRandomConfig(constraints, s * 9973 + targetDifficulty);
      scores.push(score);
      if (s === 1) {
        const {breakdown} = estimateConfigDifficulty(gen);
        sampleSummary = breakdown
            .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
            .slice(0, 6)
            .map(b => `${b.label}(${fmtDelta(b.delta)})`)
            .join(', ');
      }
    }
    scores.sort((a, b) => a - b);
    const min = scores[0];
    const med = scores[Math.floor(scores.length / 2)];
    const max = scores[scores.length - 1];
    const avgErr = (scores.reduce((a, x) => a + Math.abs(x - targetDifficulty), 0) / scores.length).toFixed(1);
    console.log(
        `${String(targetDifficulty).padStart(6)} | ${String(min).padStart(3)} | ${String(med).padStart(3)} | ${String(max).padStart(3)} | ${avgErr.padStart(6)} | ${sampleSummary}`);
  }
}

main();
