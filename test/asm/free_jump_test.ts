import {describe, it, expect} from 'bun:test';
import * as fs from 'fs';
import * as path from 'path';

const ASM_DIR = path.resolve(import.meta.dir, '../../src/asm');

interface FreeRange {
  seg: string;
  start: number;
  end: number;
  file: string;
  line: number;
}

function parseFreeRanges(files: string[]): FreeRange[] {
  const ranges: FreeRange[] = [];
  const freeRe =
      /^\s*FREE\s+"([0-9a-fA-F]{2})"\s*\[\s*\$([0-9a-fA-F]+)\s*,\s*\$([0-9a-fA-F]+)\s*([)\]])/;
  for (const file of files) {
    const lines = fs.readFileSync(path.join(ASM_DIR, file), 'utf8').split('\n');
    for (let i = 0; i < lines.length; i++) {
      const m = freeRe.exec(lines[i]);
      if (!m) continue;
      const seg = m[1].toLowerCase();
      const start = parseInt(m[2], 16);
      const end = parseInt(m[3], 16) + (m[4] === ']' ? 1 : 0);
      ranges.push({seg, start, end, file, line: i + 1});
    }
  }
  return ranges;
}

describe('ASM safety checks', () => {
  it('has no hardcoded numeric jmp/jsr into FREE ranges', () => {
    const files = fs.readdirSync(ASM_DIR).filter(f => f.endsWith('.s')).sort();
    const freeRanges = parseFreeRanges(files);
    expect(freeRanges.length).toBeGreaterThan(20);

    const violations: string[] = [];
    const segRe = /^\s*\.segment\s+(.*)/;
    const bankSwitchRe = /\blda\s+#\$([0-9a-fA-F]{2})\b/;
    const jmpRe = /\b(jmp|jsr)\s+\$([0-9a-fA-F]{4})\b/i;

    for (const file of files) {
      const lines = fs.readFileSync(path.join(ASM_DIR, file), 'utf8').split('\n');
      let currentSegs: string[] = [];
      let switchedBank: string | null = null;

      for (let i = 0; i < lines.length; i++) {
        // Strip comments before scanning.
        const code = lines[i].split(';')[0];
        if (!code.trim()) continue;

        const sm = segRe.exec(code);
        if (sm) {
          currentSegs = [...sm[1].matchAll(/"([0-9a-fA-F]{2})"/g)]
              .map(m => m[1].toLowerCase());
          switchedBank = null;
          continue;
        }
        if (/^\s*\.(reloc|org)\b/.test(code)) {
          switchedBank = null;
        }

        const bm = bankSwitchRe.exec(code);
        if (bm && i + 1 < lines.length &&
            /BankSwitch8k_/.test(lines[i + 1].split(';')[0])) {
          switchedBank = bm[1].toLowerCase();
        }

        const jm = jmpRe.exec(code);
        if (!jm) continue;
        const op = jm[1].toLowerCase();
        const addr = parseInt(jm[2], 16);

        // Determine candidate segments for this target address.
        let candidateSegs: string[];
        if (addr >= 0xe000) {
          candidateSegs = ['ff'];
        } else if (addr >= 0xc000) {
          candidateSegs = ['fe'];
        } else if (addr >= 0x8000) {
          candidateSegs = switchedBank ? [switchedBank] :
              currentSegs.filter(s => s !== 'fe' && s !== 'ff');
        } else {
          continue;
        }

        for (const r of freeRanges) {
          if (candidateSegs.includes(r.seg) && addr >= r.start && addr < r.end) {
            violations.push(
                `${file}:${i + 1}: ${op} $${addr.toString(16)} jumps into ` +
                `FREE "${r.seg}" [$${r.start.toString(16)}, $${r.end.toString(16)}) ` +
                `(freed at ${r.file}:${r.line})`);
          }
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
