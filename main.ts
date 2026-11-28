// Token Radar — token-radar-01 entry (Node 22.18+, standard library only).
//
// Reads the sealed snapshot, ranks every pre-token protocol by an implied value,
// writes /output/board.json, /output/data.js (the page's data), copies dashboard/
// and screenshots/, and writes /output/dossier.json with the vendored library.
//
// The value model and farm planner live in dashboard/model.js so the page and
// this program run the same code. Locally:
//   MAKEFUN_OUTPUT_DIR=out node main.ts --input <kit>/input/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const Model = createRequire(import.meta.url)('./dashboard/model.js');

interface Protocol {
  slug: string; name: string; category: string | null; chains: string[]; tvl_usd: number;
  change_7d: number | null; mcap_usd: number | null; listed_at: string | null;
  gecko_id: string | null; symbol: string | null;
}
interface Snapshot { as_of: string; source: string; floor_usd: number; protocols: Protocol[]; watchlist: string[] }

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}

function fail(msg: string): never {
  process.stderr.write(`token radar: ${msg}\n`);
  process.exit(1);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) fail(`no snapshot at ${inputFile}: pass --input <snapshot.json|dir>`);
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot: Snapshot = JSON.parse(readFileSync(inputFile, 'utf8'));
const radar = Model.buildRadar(snapshot);

const round3 = (x: number) => Math.round(x * 1000) / 1000;

const board = radar.rows.map((r: any, i: number) => ({
  rank: i + 1,
  slug: r.p.slug,
  name: r.p.name,
  implied_value_usd: r.implied,
  token_status: 'no token recorded',
  on_watchlist: r.watch,
  category: r.p.category,
  tvl_usd: r.p.tvl_usd,
  change_7d: r.p.change_7d,
  days_without_token: r.f.age,
  value_terms: Object.fromEntries([['base', round3(r.f.base)], ...r.f.kept.map((t: string) => [t, round3(r.f[t])])]),
  launch_odds: round3(r.odds),
  expected_value_usd: Math.round(r.implied * r.odds),
  plan: {
    verdict: r.totals.verdict, ticket_usd: r.totals.capital, gas_usd: Math.round(r.totals.gas * 100) / 100, days: r.totals.days,
    hands_on_hours: round3(r.totals.hours), expected_payoff_usd: Math.round(r.totals.payoff), net_per_hour_usd: Math.round(r.totals.perHour),
    expected_apy: round3(r.totals.apy), break_even_ticket_usd: Math.round(r.totals.breakEven),
  },
  farm_steps: r.steps.map(Model.stepText),
}));

/** The gate's board rules, checked before anything is written. */
function boardIssue(): string | null {
  const known = new Set(snapshot.protocols.map((p) => p.slug));
  const slugs = new Set(board.map((r: any) => r.slug));
  if (board.length < 100 || board.length > 4000) return `${board.length} rows (needs 100 to 4,000)`;
  if (slugs.size !== board.length) return 'a slug appears twice';
  for (const [i, r] of board.entries()) {
    if (!known.has(r.slug)) return `${r.slug} is not in the snapshot`;
    if (r.rank !== i + 1) return `rank ${r.rank} at position ${i + 1}`;
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd < 1 || r.implied_value_usd > 1e14) return `${r.slug} implied value ${r.implied_value_usd}`;
    if (i > 0 && r.implied_value_usd > board[i - 1].implied_value_usd) return `${r.slug} rises above rank ${i}`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) if (s.trim().length < 20 || s.trim().length > 600) return `${r.slug} step of ${s.trim().length} chars`;
  }
  if (new Set(board.map((r: any) => r.implied_value_usd)).size < 2) return 'every implied value is the same';
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length) return `watchlist not covered: ${missing.join(', ')}`;
  return null;
}
const issue = boardIssue();
if (issue) fail(`board refused: ${issue}`);

// The page's data: the board plus the raw inputs, factors and live comparables.
const data = {
  as_of: snapshot.as_of,
  source: snapshot.source,
  floor_usd: snapshot.floor_usd,
  protocol_count: snapshot.protocols.length,
  watchlist_size: snapshot.watchlist.length,
  calibration: radar.calibration,
  excluded: radar.excluded,
  rows: radar.rows.map((r: any, i: number) => ({
    rank: i + 1, slug: r.p.slug, name: r.p.name, category: r.p.category, chains: r.p.chains,
    tvl_usd: r.p.tvl_usd, change_7d: r.p.change_7d, listed_at: r.p.listed_at, watch: r.watch,
    implied: r.implied, odds: r.odds, steps: r.steps,
  })),
  live: radar.live.map((p: Protocol) => ({
    slug: p.slug, name: p.name, symbol: p.symbol, category: p.category, chains: p.chains,
    tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, change_7d: p.change_7d,
  })),
};

// Clear what a previous local run left, never the directory itself: in the
// grader /output is a mount point on a read-only root and cannot be removed.
mkdirSync(out, { recursive: true });
for (const name of readdirSync(out)) rmSync(join(out, name), { recursive: true, force: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ as_of: snapshot.as_of, rows: board })}\n`);
writeFileSync(join(out, 'data.js'), `window.RADAR=${JSON.stringify(data)};\n`);

function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const names = readdirSync(from).filter((n) => !n.startsWith('.') && statSync(join(from, n)).isFile()).sort();
  for (const n of names) copyFileSync(join(from, n), join(to, n));
  return names;
}
copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) fail(`screenshots/ holds ${shots.length} images: hand in the board, a detail view and a filtered view`);

writeFileSync(
  join(out, 'dossier.json'),
  buildDossier(out, { text_max_bytes: 65_536, screenshots: { max: 4, max_bytes: 524_288 }, dashboard: { max_files: 400, max_bytes: 4_194_304 } }),
);

const w = board.filter((r: any) => r.on_watchlist).length;
process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols -> ${board.length} ranked (${w} watchlist, ${board.length - w} below the floor), ` +
    `${radar.live.length} live comparables, base mcap/TVL ${radar.calibration.base.toFixed(3)}, kept terms [${radar.calibration.terms.join(', ')}], ` +
    `verdicts ${['Farm', 'Marginal', 'Skip'].map((v) => `${v} ${radar.rows.filter((r: any) => r.totals.verdict === v).length}`).join(' / ')}\n`,
);
