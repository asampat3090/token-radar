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

  /** Learn mcap/TVL from protocols whose token trades: a global base and a multiplier per category. */
  function calibrate(protocols) {
    var live = protocols.filter(function (p) { return p.mcap_usd > 0 && p.tvl_usd > 0; });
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

  // --- Implied value ---
  var GROWTH_CLAMP = [-60, 120]; // per cent over seven days
  var GROWTH_WEIGHT = 0.75;
  var MATURITY_CAP_DAYS = 1095;  // three years running without a token
  var UNKNOWN_AGE_DAYS = 365;
  var CHAIN_STEP = 0.015, CHAIN_CAP = 8;

  function ageDays(listedAt, asOf) {
    if (!listedAt) return null;
    return Math.max(0, Math.round((Date.parse(asOf) - Date.parse(listedAt)) / 86400000));
  }

  /** Each multiplier with its reason, so the page can show the whole product. */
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
    };
  }

  /** What a token would be worth if the record stayed as it is: TVL x every multiplier. */
  function impliedValue(p, f) {
    return Math.max(1, Math.round(p.tvl_usd * f.base * f.growth * f.maturity * f.category * f.chains));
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

  /** Six steps, each with what to do, what it costs and how long it takes. */
  function gasOn(chain) {
    return GAS_USD.hasOwnProperty(chain) ? GAS_USD[chain] : DEFAULT_GAS_USD;
  }

  /** The cheapest chain the protocol runs on (first listed wins a tie). */
  function cheapestChain(chains) {
    var best = chains[0] || 'Ethereum';
    chains.forEach(function (c) { if (gasOn(c) < gasOn(best)) best = c; });
    return best;
  }

  function farmPlan(p, f, implied) {
    var chain = cheapestChain(p.chains);
    var gas = gasOn(chain);
    var play = playFor(p.category);
    // ticket sized so a full round trip of gas stays under 1% of it, never below $1,000
    var ticket = Math.max(1000, Math.ceil((gas * (play.txs + 2) * 100) / 250) * 250);
    var holdDays = f.age !== null && f.age < 180 ? 90 : f.age !== null && f.age > 730 ? 30 : 60;
    var per1k = implied * DEPOSITOR_SHARE * (1000 / p.tvl_usd);
    var falling = p.change_7d !== null && p.change_7d < -10;
    var more = p.chains.length > 1 ? ' Of its ' + p.chains.length + ' chains, ' + chain + ' has the cheapest gas, so start there.' : '';
    var weeks = Math.ceil(holdDays / 7);
    var planGas = gas * (2 + play.txs + 2 * weeks + 2);
    var breakEven = Math.ceil(planGas / (per1k / 1000) / 50) * 50; // ticket where the modelled payoff covers all gas
    // gas: dollars of network fees the step spends in total, summed into the plan's cost
    return [
      { do: 'Check the protocol still records no token: open its app on ' + chain + ', read the docs for a points or season page, and note the deposit caps.' + more, cost: '$0', time: '20 min', gas: 0 },
      { do: 'Fund a fresh wallet with ' + usd(ticket) + ' on ' + chain + ' (bridge or withdraw from an exchange), keeping gas for ' + (play.txs + 2) + ' transactions.', cost: '~' + usd(gas * 2) + ' gas', time: '15 min', gas: gas * 2 },
      { do: play.act + '.', cost: '~' + usd(gas * play.txs) + ' gas', time: p.category === 'RWA' ? '1-3 days (KYC)' : '30 min', gas: gas * play.txs },
      { do: play.second + '.', cost: '~' + usd(gas * 2) + ' gas a week (' + usd(gas * 2 * weeks) + ' over ' + weeks + ' weeks)', time: '10 min a week', gas: gas * 2 * weeks },
      { do: 'Hold for ' + holdDays + ' days and log the points or balance weekly.' + (falling ? ' TVL fell ' + Math.abs(p.change_7d).toFixed(1) + '% this week: start at half size and add only if it stabilises.' : ' Exit early if TVL drops 30% from today\'s ' + usd(p.tvl_usd) + '.'), cost: 'capital at risk: ' + usd(ticket), time: holdDays + ' days', gas: 0, capital: ticket, days: holdDays },
      { do: 'Model check: at an implied ' + usd(implied) + ' launch, a ' + (DEPOSITOR_SHARE * 100) + '% depositor allocation pays about ' + usd(per1k * ticket / 1000) + ' on this ' + usd(ticket) + ' ticket (' + usd(per1k) + ' per $1,000). The plan\'s ' + usd(planGas) + ' of gas breaks even at a ' + usd(breakEven) + ' ticket. Claim on launch, then exit.', cost: '~' + usd(gas * 2) + ' gas to claim + exit', time: '15 min', gas: gas * 2 },
    ];
  }

  /** One line a reader can budget with: total gas, capital tied up, days, and the modelled payoff. */
  function planTotals(steps, implied, tvl) {
    var gas = 0, capital = 0, days = 0;
    steps.forEach(function (s) { gas += s.gas || 0; capital = Math.max(capital, s.capital || 0); days = Math.max(days, s.days || 0); });
    var payoff = implied * DEPOSITOR_SHARE * capital / tvl;
    var breakEven = gas / (implied * DEPOSITOR_SHARE / tvl);
    return { gas: gas, capital: capital, days: days, payoff: payoff, net: payoff - gas, breakEven: breakEven };
  }

  function stepText(s) {
    return s.do + ' Cost: ' + s.cost + '. Time: ' + s.time + '.';
  }

  /** The whole radar: ranked pre-token rows, the live comparables and what was set aside. */
  function buildRadar(snapshot) {
    var cal = calibrate(snapshot.protocols);
    var watch = {};
    snapshot.watchlist.forEach(function (s) { watch[s] = true; });
    var rows = [], excluded = {};
    snapshot.protocols.forEach(function (p) {
      // above the floor but off the watchlist: the house found a parent token that trades
      var why = watch[p.slug] ? null : exclusion(p) || (p.tvl_usd >= snapshot.floor_usd ? 'parent token trades' : null);
      if (why !== null) { excluded[why] = (excluded[why] || 0) + 1; return; }
      var f = factors(p, snapshot.as_of, cal);
      var implied = impliedValue(p, f);
      rows.push({ p: p, f: f, implied: implied, watch: !!watch[p.slug] });
    });
    rows.sort(function (a, b) {
      return b.implied - a.implied || b.p.tvl_usd - a.p.tvl_usd || (a.p.slug < b.p.slug ? -1 : 1);
    });
    var live = snapshot.protocols
      .filter(function (p) { return p.mcap_usd > 0 && p.tvl_usd > 0; })
      .sort(function (a, b) { return b.mcap_usd - a.mcap_usd || (a.slug < b.slug ? -1 : 1); });
    return { calibration: cal, rows: rows, live: live, excluded: excluded };
  }

  var api = {
    exclusion: exclusion, calibrate: calibrate, ageDays: ageDays, factors: factors,
    impliedValue: impliedValue, farmPlan: farmPlan, planTotals: planTotals, stepText: stepText, buildRadar: buildRadar, usd: usd,
    DEPOSITOR_SHARE: DEPOSITOR_SHARE,
  };
  root.RadarModel = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
