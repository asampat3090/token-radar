// Local stand-in for the sealed gate's seven rows (the real scorer runs server-side).
//   node scripts/gate.ts <out dir> <snapshot.json>
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { buildDossier } from '../vendor/makefun-board.ts';

const [out = 'out', snapPath = ''] = process.argv.slice(2);
const snap = JSON.parse(readFileSync(snapPath, 'utf8'));
const results: [string, boolean, string][] = [];
const check = (name: string, ok: boolean, detail = '') => results.push([name, ok, detail]);

// dashboard_files
const dash = join(out, 'dashboard');
const files = readdirSync(dash);
const dashBytes = files.reduce((n, f) => n + statSync(join(dash, f)).size, 0);
const withUrl = files.filter((f) => /https?:\/\//.test(readFileSync(join(dash, f), 'utf8')));
check('dashboard_files', files.includes('index.html') && files.some((f) => f.endsWith('.css')) && files.some((f) => f.endsWith('.js')) && withUrl.length === 0 && dashBytes < 65_536,
  `${files.length} files, ${dashBytes} bytes, url-bearing: ${withUrl.join(',') || 'none'}`);

// board_file + sorted_by_value + coverage + farm_steps
const boardBytes = statSync(join(out, 'board.json')).size;
const rows = JSON.parse(readFileSync(join(out, 'board.json'), 'utf8')).rows;
const known = new Set(snap.protocols.map((p: any) => p.slug));
check('board_file', rows.length >= 100 && rows.length <= 4000 && boardBytes < 8 * 1024 * 1024 && rows.every((r: any) => known.has(r.slug) && r.name && Number.isInteger(r.implied_value_usd) && r.implied_value_usd > 0),
  `${rows.length} rows, ${boardBytes} bytes`);
const ranks = rows.map((r: any) => r.rank).sort((a: number, b: number) => a - b);
const byRank = [...rows].sort((a: any, b: any) => a.rank - b.rank);
check('sorted_by_value', ranks.every((r: number, i: number) => r === i + 1) && byRank.every((r: any, i: number) => i === 0 || r.implied_value_usd <= byRank[i - 1].implied_value_usd) && new Set(rows.map((r: any) => r.implied_value_usd)).size > 1,
  `ranks 1..${rows.length}`);
const slugs = new Set(rows.map((r: any) => r.slug));
const missing = snap.watchlist.filter((s: string) => !slugs.has(s));
check('coverage', missing.length === 0, `${snap.watchlist.length - missing.length}/${snap.watchlist.length} watchlist`);
const badSteps = rows.filter((r: any) => r.farm_steps.length < 3 || r.farm_steps.length > 12 || r.farm_steps.some((s: string) => s.trim().length < 20 || s.trim().length > 600));
const lens = rows.flatMap((r: any) => r.farm_steps.map((s: string) => s.trim().length));
check('farm_steps', badSteps.length === 0, `${[...new Set(rows.map((r: any) => r.farm_steps.length))].join('/')} steps/row, ${Math.min(...lens)}-${Math.max(...lens)} chars`);

// screenshots
const shots = readdirSync(join(out, 'screenshots')).filter((f) => !f.startsWith('.'));
const shotInfo = shots.map((f) => {
  const b = readFileSync(join(out, 'screenshots', f));
  const png = b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const w = b.readUInt32BE(16), h = b.readUInt32BE(20);
  return { f, ok: png && b.length <= 524_288 && Math.max(w, h) <= 1440 && Math.min(w, h) >= 800, d: `${f} ${w}x${h} ${b.length}B` };
});
check('screenshots', shots.length >= 3 && shots.length <= 4 && shotInfo.every((s) => s.ok), shotInfo.map((s) => s.d).join('; '));

// dossier_matches
const dossier = readFileSync(join(out, 'dossier.json'));
const rebuilt = Buffer.from(buildDossier(out, { text_max_bytes: 65_536, screenshots: { max: 4, max_bytes: 524_288 }, dashboard: { max_files: 400, max_bytes: 4_194_304 } }));
const text = JSON.parse(dossier.toString('utf8')).text ?? '';
check('dossier_matches', dossier.equals(rebuilt) && dossier.length <= 1.5 * 1024 * 1024 && Buffer.byteLength(text) < 65_536 && !/files? .*left out/.test(text.split('\n').slice(-2).join(' ')),
  `${dossier.length} bytes, text ${Buffer.byteLength(text)} bytes`);

for (const [name, ok, detail] of results) console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(16)} ${detail}`);
process.exit(results.every((r) => r[1]) ? 0 : 1);
