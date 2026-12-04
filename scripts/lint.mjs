import { readdirSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, relative } from 'node:path';

function walk(dir, acc = []) {
  for (const e of readdirSync(dir)) {
    const full = join(dir, e);
    const s = statSync(full);
    if (s.isDirectory()) walk(full, acc);
    else if (e.endsWith('.mjs')) acc.push(full);
  }
  return acc;
}

const files = walk('src');
let failed = 0;
for (const f of files) {
  const rel = relative(process.cwd(), f);
  try {
    execFileSync('node', ['--check', f], { stdio: 'inherit' });
  } catch {
    console.error(`FAIL ${rel}`);
    failed++;
  }
}
console.log(`checked ${files.length} files, ${failed} failed`);
process.exit(failed ? 1 : 0);
