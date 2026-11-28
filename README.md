# token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/asampat3090/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/asampat3090/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar: it finds the DeFi protocols whose DefiLlama record shows no token, ranks every one by what a token would be worth if its record stayed as it is, and gives each a six-step farm plan, with a cost and a time on every step.

![The board](screenshots/1-board.png)

## The value model

```
implied  = TVL × base × category × growth × maturity     (terms kept by two blind tests)
expected = implied × launch odds
```

| Term | Rule | Source |
|---|---|---|
| base | median mcap/TVL of the snapshot's protocols whose token trades (0.214) | learned |
| category | 1 + (category median / base − 1) × n/(n+5), clamped 0.70–1.50; fewer than 3 trading comps → 1.00 | learned |
| growth | 1 + clamp(7-day TVL %, −60, +120) / 100 × 0.75 | `change_7d` |
| maturity | 0.60 + min(days tracked with no token, 1095) / 1095 × 0.40; unknown = 365 | `listed_at` |
| ~~chains~~ | 1 + 0.015 × min(chains − 1, 8): **dropped**, see below | `chains` |

**Which terms are kept is decided by the data.** Each candidate term is tested on the 128 tokens that already trade, in two blind tests: leave-one-out, and a two-fold split. Backward elimination drops a term while removing it lowers the median |ln(predicted / actual mcap)| on both tests. On this snapshot that drops `chains` and keeps the rest (leave-one-out 1.557 against 1.623 for TVL × base alone).

**Launch odds.** The share of protocols recording a token rises with age: 26% under 6 months, 80% beyond 4 years. A protocol still without a token at age *a* launches eventually with probability (S_final − S_a) / (1 − S_a), the gap its older peers have closed. That is then adjusted by how often its category's peers record a token, shrunk by n/(n+10). Odds fall with age, from 73% to a 3% floor.

Every input is a snapshot field. No protocol name is special-cased. Protocols whose token already trades are never ranked: they are only the calibration set, shown on their own tab.

**Eligibility.** The board covers all 40 watchlist protocols plus every protocol below the $50M floor that passes the watchlist's own rule: it records no token; it is not a CEX, Bridge, Canonical Bridge, Liquid Staking, Liquid Restaking or Restaked BTC protocol; and its name has no version suffix, no "wrapped/staked/staking", and no exchange prefix. That gives 178 rows. Protocols above the floor that the house left off the watchlist are set aside, because their parent token already trades.

**Farm plans and verdicts.** Six steps per protocol, each with a cost and a time, built from its category (what to do), its cheapest listed chain (gas per transaction, which also sizes the ticket), its TVL and 7-day trend (sizing and the exit trigger) and its age (the holding period). The expected airdrop is the expected value × a 7.5% depositor allocation × the ticket's share of TVL. Net of gas and annualised over the holding period, that sets the verdict: **Farm** at 5% a year or more, **Marginal** from 2%, **Skip** below that. Value ranks the board and the verdict says what to do: the #1 protocol by value is a Skip, because its category rarely issues tokens.

**Integrity strip.** The page re-checks its own claims in the browser: ranks, ordering, watchlist coverage, every implied value and launch odds recomputed from raw fields, and every plan costed and timed.

## Layout

- `main.ts`: reads the snapshot and writes `board.json`, `data.js`, the dashboard, the screenshots and `dossier.json`
- `dashboard/model.js`: the value model and the farm planner. `main.ts` ranks with it, and the page runs it again in the browser to show each protocol's breakdown
- `dashboard/app.js`, `app.css`, `index.html`: a static page with no network calls. It has a sortable, filterable board, a detail view, the trading comparables and a statement of the model
- `scripts/gate.ts`: a local check against the gate's seven rules; `scripts/screenshots.sh`: captures the three views at 1440×900

## Run it

```sh
MAKEFUN_OUTPUT_DIR=out node main.ts --input path/to/snapshot.json
open out/dashboard/index.html
```

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
