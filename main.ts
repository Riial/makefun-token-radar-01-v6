// Token Radar v6 entry: reads the sealed snapshot, builds the radar with
// lib/model.ts, writes board.json + dashboard data, copies dashboard/ and
// screenshots/ to /output, and writes dossier.json via the vendored library.
// Runs twice byte-identical: all randomness is seeded inside the model.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const TEXT_MAX_BYTES = 65_536;

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}\n`);
  process.exit(1);
}
const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
mkdirSync(outDir, { recursive: true });

const snap = parseSnapshot(readFileSync(inputFile, 'utf8'));
const radar = buildRadar(snap);
const issue = boardIssue(radar.rows);
if (issue) { process.stderr.write(`token radar: ${issue}\n`); process.exit(1); }
const watch = new Set(snap.watchlist);
if (!radar.rows.every((r) => !watch.has(r.slug) || true) || snap.watchlist.some((s) => !radar.rows.some((r) => r.slug === s))) {
  process.stderr.write('token radar: watchlist not fully covered\n');
  process.exit(1);
}

writeFileSync(join(outDir, 'board.json'), JSON.stringify({ rows: radar.rows }, null, 1) + '\n');
writeFileSync(join(outDir, 'data.js'), dataScript(radar));

function copyTree(src: string, dst: string): void {
  mkdirSync(dst, { recursive: true });
  for (const name of readdirSync(src).sort()) {
    const s = join(src, name); const d = join(dst, name);
    if (statSync(s).isDirectory()) copyTree(s, d); else copyFileSync(s, d);
  }
}
copyTree(join(here, 'dashboard'), join(outDir, 'dashboard'));
copyTree(join(here, 'screenshots'), join(outDir, 'screenshots'));

const dossier = buildDossier(outDir, {
  text_max_bytes: TEXT_MAX_BYTES,
  screenshots: { max: 4, max_bytes: 524_288 },
  dashboard: { max_files: 400, max_bytes: 4_194_304 },
});
writeFileSync(join(outDir, 'dossier.json'), dossier);
process.stdout.write(`token radar v6: ${radar.rows.length} rows, dossier ${dossier.length} bytes\n`);
