import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const sumsPath = resolve(process.cwd(), 'SHA256SUMS');
if (!existsSync(sumsPath)) {
  console.error('SHA256SUMS not found. Download it from GitHub Release.');
  process.exit(1);
}

const sums = readFileSync(sumsPath, 'utf8').split('\n').filter(Boolean);
let ok = true;
for (const line of sums) {
  const m = line.match(/^([a-f0-9]{64})\s+(.+)$/);
  if (!m) { console.error(`bad line: ${line}`); ok = false; continue; }
  const [, expected, name] = m;
  if (!existsSync(name)) { console.error(`MISSING ${name}`); ok = false; continue; }
  const actual = createHash('sha256').update(readFileSync(name)).digest('hex');
  const match = actual === expected;
  console.log(`${match ? 'OK' : 'FAIL'} ${name}`);
  if (!match) ok = false;
}
process.exit(ok ? 0 : 1);
