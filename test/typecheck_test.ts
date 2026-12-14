import {describe, expect, test} from 'bun:test';
import * as path from 'path';

describe('TypeScript typecheck', () => {
  test('tsc --noEmit passes with zero errors', () => {
    const root = path.resolve(import.meta.dir, '..');
    const tsc = path.join(root, 'node_modules', '.bin', 'tsc');
    const result = Bun.spawnSync([process.execPath, tsc, '--noEmit'], {
      cwd: root,
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const out = new TextDecoder().decode(result.stdout) +
                new TextDecoder().decode(result.stderr);
    expect(out.trim()).toBe('');
    expect(result.exitCode).toBe(0);
  });
});
