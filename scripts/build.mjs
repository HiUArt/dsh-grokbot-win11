import { mkdtemp, rm, rename, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const tmpDir = await mkdtemp(join(tmpdir(), 'grokbot-lib.'));
try {
  execFileSync('npx', ['tsdown', '--config', './tsdown.config.ts', '--outDir', tmpDir], { stdio: 'inherit' });
  for (const f of ['index.mjs', 'client.js']) {
    if (!(await stat(join(tmpDir, f)).catch(() => null))) {
      console.error(`BUILD OUTPUT MISSING: ${f}`);
      process.exit(1);
    }
  }
  if (existsSync('lib')) await rename('lib', 'lib.old');
  await rename(tmpDir, 'lib');
  await rm('lib.old', { recursive: true, force: true });
  console.log('deployed');
} catch (e) {
  await rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  throw e;
}
