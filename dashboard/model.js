// Token Radar value model + farm planner.
// One file, two readers: main.ts imports it to build board.json, and the page
// loads it to draw each protocol's value breakdown, so the numbers on screen
// are computed by exactly this code. Every input is a snapshot field; no
// protocol name appears anywhere below.
(function (root) {
  'use strict';

  // --- Eligibility: the watchlist's own rule, applied to every protocol ---
  var EXCLUDED_CATEGORIES = ['CEX', 'Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC'];
  var VERSIONED = /\s(?:v\d+(?:\.\d+)*|\d+\.\d+)$/i;
  var DERIVATIVE_WORD = /\b(?:wrapped|staked|staking)\b/i;
  var EXCHANGE_PREFIX = /^(?:binance|coinbase|bybit|kraken|bitget|okx|bitfinex|gemini)\b/i;

  function recordsToken(p) {
    return p.gecko_id !== null || p.symbol !== null;
  }

  /** Why a protocol cannot be ranked as pre-token, or null when it can. */
  function exclusion(p) {
    if (recordsToken(p)) return 'records a token';
    if (EXCLUDED_CATEGORIES.indexOf(p.category) >= 0) return p.category;
    if (VERSIONED.test(p.name)) return 'versioned name';
    if (DERIVATIVE_WORD.test(p.name)) return 'wrapped/staked name';
    if (EXCHANGE_PREFIX.test(p.name)) return 'exchange product';
    if (!(p.tvl_usd > 0)) return 'no TVL';
    return null;
  }

  // --- Calibration: what traded tokens are worth per dollar of TVL ---
  var MIN_COMPS = 3;     // fewer live examples than this: category stays neutral
  var SHRINK_K = 5;      // n/(n+K) pulls thin categories toward 1.00
  var CAT_CLAMP = [0.70, 1.50];

  function median(xs) {
    var s = xs.slice().sort(function (a, b) { return a - b; });
    var m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  function clamp(x, lo, hi) { return Math.min(hi, Math.max(lo, x)); }

  function isLive(p) { return p.mcap_usd > 0 && p.tvl_usd > 0; }

  /** Learn mcap/TVL from protocols whose token trades: a global base and a multiplier per category. */
  function fitRatios(live) {
    var base = median(live.map(function (p) { return p.mcap_usd / p.tvl_usd; }));
    var byCat = {};
    live.forEach(function (p) {
      var c = p.category || 'Uncategorised';
      (byCat[c] = byCat[c] || []).push(p.mcap_usd / p.tvl_usd);
    });
    var categories = {};
    Object.keys(byCat).sort().forEach(function (c) {
      var ratios = byCat[c], n = ratios.length, med = median(ratios);
      var mult = 1;
      if (n >= MIN_COMPS) mult = clamp(1 + (med / base - 1) * n / (n + SHRINK_K), CAT_CLAMP[0], CAT_CLAMP[1]);
      categories[c] = { n: n, median: med, mult: round3(mult) };
    });
    return { base: base, live: live.length, categories: categories };
  }

  function round3(x) { return Math.round(x * 1000) / 1000; }

  // --- Candidate value terms: each must earn its place on held-out tokens ---
  var GROWTH_CLAMP = [-60, 120]; // per cent over seven days
  var GROWTH_WEIGHT = 0.75;
  var MATURITY_CAP_DAYS = 1095;  // three years running without a token
  var UNKNOWN_AGE_DAYS = 365;
  var CHAIN_STEP = 0.015, CHAIN_CAP = 8;
  var TERMS = ['category', 'chains', 'growth', 'maturity'];

  function ageDays(listedAt, asOf) {
    if (!listedAt) return null;
    return Math.max(0, Math.round((Date.parse(asOf) - Date.parse(listedAt)) / 86400000));
  }

  /** Every candidate multiplier, kept or not, so the page can show the whole product. */
  function factors(p, asOf, cal) {
    var age = ageDays(p.listed_at, asOf);
    var g = clamp(p.change_7d === null ? 0 : p.change_7d, GROWTH_CLAMP[0], GROWTH_CLAMP[1]);
    var cat = cal.categories[p.category || 'Uncategorised'];
    var chains = p.chains.length || 1;
    return {
      base: cal.base,
      growth: 1 + (g / 100) * GROWTH_WEIGHT,
      maturity: 0.6 + (Math.min(age === null ? UNKNOWN_AGE_DAYS : age, MATURITY_CAP_DAYS) / MATURITY_CAP_DAYS) * 0.4,
      category: cat && cat.n >= MIN_COMPS ? cat.mult : 1,
      chains: 1 + CHAIN_STEP * Math.min(chains - 1, CHAIN_CAP),
      age: age,
      growth_pct_used: g,
      kept: cal.terms || TERMS,
    };
  }

  /** What a token would be worth if the record stayed as it is: TVL x base x the kept terms. */
  function impliedValue(p, f) {
    var v = p.tvl_usd * f.base;
    f.kept.forEach(function (t) { v *= f[t]; });
    return Math.max(1, Math.round(v));
  }

  /** Median |ln(predicted / actual mcap)| over `test`, fitting ratios on `train` alone. */
  function heldOutError(train, test, terms, asOf) {
    var cal = fitRatios(train);
    cal.terms = terms;
    var errs = test.map(function (p) {
      return Math.abs(Math.log(impliedValue(p, factors(p, asOf, cal)) / p.mcap_usd));
    });
    return median(errs);
  }

  /** Two blind tests: leave-one-out, and a two-fold split (alternate slugs train, the rest test). */
  function blindTests(live, terms, asOf) {
    var loo = median(live.map(function (p, i) {
      var cal = fitRatios(live.filter(function (_, j) { return j !== i; }));
      cal.terms = terms;
      return Math.abs(Math.log(impliedValue(p, factors(p, asOf, cal)) / p.mcap_usd));
    }));
    var even = live.filter(function (_, i) { return i % 2 === 0; });
    var odd = live.filter(function (_, i) { return i % 2 === 1; });
    var split = (heldOutError(even, odd, terms, asOf) + heldOutError(odd, even, terms, asOf)) / 2;
    return { loo: round3(loo), split: round3(split) };
  }

  /** Backward elimination: drop a term while removing it lowers the error on both blind tests. */
  function selectTerms(live, asOf) {
    var kept = TERMS.slice(), log = [];
    var current = blindTests(live, kept, asOf);
    log.push({ step: 'all candidate terms', terms: kept.slice(), loo: current.loo, split: current.split });
    for (;;) {
      var best = null;
      kept.forEach(function (t) {
        var trial = kept.filter(function (x) { return x !== t; });
        var r = blindTests(live, trial, asOf);
        if (r.loo < current.loo && r.split < current.split) {
          var gain = current.loo - r.loo + current.split - r.split;
          if (!best || gain > best.gain) best = { term: t, terms: trial, r: r, gain: gain };
        }
      });
      if (!best) break;
      kept = best.terms;
      current = best.r;
      log.push({ step: 'drop ' + best.term, terms: kept.slice(), loo: current.loo, split: current.split });
    }
    var baseline = blindTests(live, [], asOf);
    log.push({ step: 'TVL x base alone, for reference', terms: [], loo: baseline.loo, split: baseline.split });
    return { terms: kept, log: log };
  }

  // --- Launch odds: from how often peers of the same age and category record a token ---
  var AGE_BANDS = [[0, 182, 'under 6 months'], [182, 365, '6-12 months'], [365, 730, '1-2 years'], [730, 1460, '2-4 years'], [1460, Infinity, 'over 4 years']];
  var ODDS_CLAMP = [0.03, 0.95];
  var CAT_ODDS_K = 10;

  function bandOf(age) {
    var a = age === null ? UNKNOWN_AGE_DAYS : age;
    for (var i = 0; i < AGE_BANDS.length; i++) if (a < AGE_BANDS[i][1]) return i;
    return AGE_BANDS.length - 1;
  }

  /**
   * Share recording a token in each age band. A protocol still token-less at age a launches
   * eventually with chance (S_final - S_a) / (1 - S_a): the gap its older peers have closed.
   */
  function fitOdds(protocols, asOf) {
    var bands = AGE_BANDS.map(function (b) { return { label: b[2], n: 0, tokens: 0 }; });
    var cats = {}, tokens = 0;
    protocols.forEach(function (p) {
      var b = bands[bandOf(ageDays(p.listed_at, asOf))], has = recordsToken(p), c = p.category || 'Uncategorised';
      b.n++; if (has) { b.tokens++; tokens++; }
      cats[c] = cats[c] || { n: 0, tokens: 0 };
      cats[c].n++; if (has) cats[c].tokens++;
    });
    bands.forEach(function (b) { b.share = round3(b.tokens / b.n); });
    var final = bands[bands.length - 1].share;
    bands.forEach(function (b) { b.launch = round3(Math.max(0, (final - b.share) / (1 - b.share))); });
    return { global: round3(tokens / protocols.length), bands: bands, categories: cats };
  }

  function launchOdds(p, asOf, cal) {
    var o = cal.odds, band = o.bands[bandOf(ageDays(p.listed_at, asOf))];
    var c = o.categories[p.category || 'Uncategorised'] || { n: 0, tokens: 0 };
    var ratio = c.n ? (c.tokens / c.n) / o.global : 1;
    var catFactor = 1 + (ratio - 1) * c.n / (c.n + CAT_ODDS_K);
    return { odds: clamp(band.launch * catFactor, ODDS_CLAMP[0], ODDS_CLAMP[1]), band: band, catFactor: catFactor, peers: c };
  }

  /** Everything learned from the snapshot: ratios, the kept terms and the launch-odds curve. */
  function calibrate(protocols, asOf) {
    var live = protocols.filter(isLive).sort(function (a, b) { return a.slug < b.slug ? -1 : 1; });
    var cal = fitRatios(live);
    var sel = selectTerms(live, asOf);
    cal.terms = sel.terms;
    cal.selection = sel.log;
    cal.odds = fitOdds(protocols, asOf);
    return cal;
  }

  // --- Farm planner: cost and time come from chain gas, TVL and age ---
  var GAS_USD = { Ethereum: 3, Bitcoin: 2.5, Tron: 1.2, Solana: 0.01 }; // per tx; any other chain:
  var DEFAULT_GAS_USD = 0.08;
  var DEPOSITOR_SHARE = 0.075; // assumed slice of supply sent to depositors pro rata

  var PLAYBOOK = [
    { cats: ['Lending', 'CDP', 'CDP Manager', 'Dual-Token Stablecoin', 'Algo-Stables'], act: 'Supply a blue-chip asset as collateral, then borrow a small amount against it (keep health factor above 2)', second: 'Repay and re-borrow once a week so the account shows recurring use, not a one-off deposit', txs: 4 },
    { cats: ['Dexs'], act: 'Add a concentrated or full-range LP position in its deepest pair, and make two or three swaps through the router', second: 'Rebalance the LP range if price leaves it; keep the position active on at least two distinct weeks', txs: 5 },
    { cats: ['Risk Curators', 'Onchain Capital Allocator', 'Yield', 'Yield Aggregator', 'Basis Trading', 'Liquidity Manager', 'Leveraged Farming', 'Indexes', 'Farm', 'Restaking'], act: 'Deposit a stablecoin or ETH into its largest vault (the one carrying most TVL) and keep the receipt token in your wallet', second: 'Split a second deposit into a different vault or chain so you count as a multi-product user', txs: 3 },
    { cats: ['RWA', 'Private Credit', 'Treasury Bills'], act: 'Complete the issuer KYC, then subscribe the minimum ticket to its tokenised fund or pool', second: 'Hold through at least one distribution date so the wallet records yield received', txs: 2 },
    { cats: ['Derivatives', 'Options', 'Synthetics', 'Prediction Market', 'Perps'], act: 'Deposit margin and trade small, hedged positions (open/close pairs) to build volume without directional risk', second: 'Trade on at least three separate days a week; volume across days counts for more than one burst', txs: 8 },
    { cats: ['Chain', 'Cross Chain Bridge', 'Interface', 'Payments'], act: 'Route a transfer through it and use two native apps on the destination, so activity spans more than one contract', second: 'Repeat a small transfer weekly; breadth of use beats a single large one', txs: 4 },
  ];
  var FALLBACK_PLAY = { act: 'Use its core product with a modest position, following the app\'s own first-run flow', second: 'Return weekly and repeat the core action so the wallet shows sustained use', txs: 3 };

  function playFor(category) {
    for (var i = 0; i < PLAYBOOK.length; i++) if (PLAYBOOK[i].cats.indexOf(category) >= 0) return PLAYBOOK[i];
    return FALLBACK_PLAY;
  }

  function usd(n) {
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e5) return '$' + Math.round(n / 1e3) + 'k';
    if (n >= 1e3) return '$' + Math.round(n).toLocaleString('en-US');
    return '$' + (n >= 10 ? Math.round(n) : n.toFixed(2));
  }

  function gasOn(chain) {
    return GAS_USD.hasOwnProperty(chain) ? GAS_USD[chain] : DEFAULT_GAS_USD;
  }

  /** The cheapest chain the protocol runs on (first listed wins a tie). */
  function cheapestChain(chains) {
    var best = chains[0] || 'Ethereum';
    chains.forEach(function (c) { if (gasOn(c) < gasOn(best)) best = c; });
    return best;
  }

  /** Six steps, each with what to do, what it costs and how long it takes (mins: hands-on minutes). */
  function farmPlan(p, f, implied, odds) {
    var chain = cheapestChain(p.chains);
    var gas = gasOn(chain);
    var play = playFor(p.category);
    // ticket sized so a full round trip of gas stays under 1% of it, never below $1,000
    var ticket = Math.max(1000, Math.ceil((gas * (play.txs + 2) * 100) / 250) * 250);
    var holdDays = f.age !== null && f.age < 180 ? 90 : f.age !== null && f.age > 730 ? 30 : 60;
    var expected = implied * odds;
    var per1k = expected * DEPOSITOR_SHARE * (1000 / p.tvl_usd);
    var trend = p.change_7d === null ? '' : p.change_7d < -10 ? ' TVL fell ' + Math.abs(p.change_7d).toFixed(1) + '% this week: start at half size and add only if it stabilises.'
      : p.change_7d > 10 ? ' TVL rose ' + p.change_7d.toFixed(1) + '% this week: deposits are arriving, so enter now rather than late in the window.' : '';
    var more = p.chains.length > 1 ? ' Of its ' + p.chains.length + ' chains, ' + chain + ' has the cheapest gas, so start there.' : '';
    var weeks = Math.ceil(holdDays / 7);
    var planGas = gas * (2 + play.txs + 2 * weeks + 2);
    var breakEven = Math.ceil(planGas / (per1k / 1000) / 50) * 50; // ticket where the expected payoff covers all gas
    var kyc = p.category === 'RWA';
    return [
      { do: 'Check the protocol still records no token: open its app on ' + chain + ', read the docs for a points or season page, and note the deposit caps.' + more, cost: '$0', time: '20 min', gas: 0, mins: 20 },
      { do: 'Fund a fresh wallet with ' + usd(ticket) + ' on ' + chain + ' (bridge or withdraw from an exchange), keeping gas for ' + (play.txs + 2) + ' transactions.', cost: '~' + usd(gas * 2) + ' gas', time: '15 min', gas: gas * 2, mins: 15 },
      { do: play.act + '.', cost: '~' + usd(gas * play.txs) + ' gas', time: kyc ? '1-3 days (KYC, ~1 h hands-on)' : '30 min', gas: gas * play.txs, mins: kyc ? 60 : 30 },
      { do: play.second + '.', cost: '~' + usd(gas * 2) + ' gas a week (' + usd(gas * 2 * weeks) + ' over ' + weeks + ' weeks)', time: '10 min a week', gas: gas * 2 * weeks, mins: 10 * weeks },
      { do: 'Hold for ' + holdDays + ' days and log the points or balance weekly.' + (trend || ' Exit early if TVL drops 30% from today\'s ' + usd(p.tvl_usd) + '.'), cost: 'capital at risk: ' + usd(ticket), time: holdDays + ' days', gas: 0, mins: 0, capital: ticket, days: holdDays },
      { do: 'Expected value: an implied ' + usd(implied) + ' launch x ' + Math.round(odds * 100) + '% launch odds = ' + usd(expected) + '. A ' + (DEPOSITOR_SHARE * 100) + '% depositor allocation then pays about ' + usd(per1k * ticket / 1000) + ' on this ticket; the plan\'s ' + usd(planGas) + ' of gas breaks even at ' + usd(breakEven) + '. Claim on launch, then exit.', cost: '~' + usd(gas * 2) + ' gas to claim + exit', time: '15 min', gas: gas * 2, mins: 15 },
    ];
  }

  // Verdict bars on the annualised expected airdrop yield, earned on top of the deposit's own yield.
  var FARM_APY = 0.05, MARGINAL_APY = 0.02;

  /** The budget line and the verdict: expected payoff net of gas, as a yield and per hands-on hour. */
  function planTotals(steps, implied, tvl, odds) {
    var gas = 0, capital = 0, days = 0, mins = 0;
    steps.forEach(function (s) { gas += s.gas || 0; mins += s.mins || 0; capital = Math.max(capital, s.capital || 0); days = Math.max(days, s.days || 0); });
    var perDollar = implied * odds * DEPOSITOR_SHARE / tvl;
    var payoff = perDollar * capital, net = payoff - gas, hours = mins / 60;
    var apy = (net / capital) * (365 / days);
    var verdict = net <= 0 ? 'Skip' : apy >= FARM_APY ? 'Farm' : apy >= MARGINAL_APY ? 'Marginal' : 'Skip';
    return { gas: gas, capital: capital, days: days, hours: hours, payoff: payoff, net: net, perHour: net / hours, apy: apy, breakEven: gas / perDollar, verdict: verdict };
  }

  function stepText(s) {
    return s.do + ' Cost: ' + s.cost + '. Time: ' + s.time + '.';
  }

  /** The whole radar: ranked pre-token rows, the live comparables and what was set aside. */
  function buildRadar(snapshot) {
    var cal = calibrate(snapshot.protocols, snapshot.as_of);
    var watch = {};
    snapshot.watchlist.forEach(function (s) { watch[s] = true; });
    var rows = [], excluded = {};
    snapshot.protocols.forEach(function (p) {
      // above the floor but off the watchlist: the house found a parent token that trades
      var why = watch[p.slug] ? null : exclusion(p) || (p.tvl_usd >= snapshot.floor_usd ? 'parent token trades' : null);
      if (why !== null) { excluded[why] = (excluded[why] || 0) + 1; return; }
      var f = factors(p, snapshot.as_of, cal);
      var implied = impliedValue(p, f);
      var lo = launchOdds(p, snapshot.as_of, cal);
      var steps = farmPlan(p, f, implied, lo.odds);
      rows.push({ p: p, f: f, implied: implied, odds: lo.odds, steps: steps, totals: planTotals(steps, implied, p.tvl_usd, lo.odds), watch: !!watch[p.slug] });
    });
    rows.sort(function (a, b) {
      return b.implied - a.implied || b.p.tvl_usd - a.p.tvl_usd || (a.p.slug < b.p.slug ? -1 : 1);
    });
    var live = snapshot.protocols
      .filter(isLive)
      .sort(function (a, b) { return b.mcap_usd - a.mcap_usd || (a.slug < b.slug ? -1 : 1); });
    return { calibration: cal, rows: rows, live: live, excluded: excluded };
  }

  var api = {
    exclusion: exclusion, calibrate: calibrate, ageDays: ageDays, factors: factors, launchOdds: launchOdds, TERMS: TERMS,
    impliedValue: impliedValue, farmPlan: farmPlan, planTotals: planTotals, stepText: stepText, buildRadar: buildRadar, usd: usd,
    DEPOSITOR_SHARE: DEPOSITOR_SHARE,
  };
  root.RadarModel = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
