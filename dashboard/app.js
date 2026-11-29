// Token Radar page. Data: ../data.js (window.RADAR, written by main.ts).
// Model: model.js (window.RadarModel), the same code main.ts ranked with, so
// the detail view recomputes each implied value in the browser and shows it agree.
(function () {
  'use strict';
  var D = window.RADAR, M = window.RadarModel;
  var usd = M.usd;
  var $ = function (s) { return document.querySelector(s); };

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; });
  }
  function pct(x) { return x === null ? '<span class="muted">n/a</span>' : '<span class="' + (x >= 0 ? 'up' : 'down') + '">' + (x >= 0 ? '+' : '') + x.toFixed(2) + '%</span>'; }
  function ageText(d) { return d === null ? 'unknown' : d >= 365 ? (d / 365).toFixed(1) + ' y' : d + ' d'; }

  // Enrich each row once: factors recomputed from its raw fields.
  D.rows.forEach(function (r) {
    r.f = M.factors(r, D.as_of, D.calibration);
    r.check = M.impliedValue(r, r.f);
    r.age = r.f.age;
    r.lo = M.launchOdds(r, D.as_of, D.calibration);
    r.t = M.planTotals(r.steps, r.implied, r.tvl_usd, r.lo.odds);
    r.apy = r.t.apy;
    r.verdict = r.t.verdict;
  });
  var VERDICT_ORDER = { Farm: 3, Marginal: 2, Skip: 1 };
  var maxImplied = D.rows[0].implied;

  // --- State lives in the URL hash so any view can be linked or captured ---
  var S = { tab: 'board', q: '', cat: '', chain: '', list: '', verdict: '', age: '', trend: '', sort: 'rank', dir: 'asc', p: '' };
  function readHash() {
    location.hash.slice(1).split('&').forEach(function (kv) {
      var i = kv.indexOf('=');
      if (i > 0 && kv.slice(0, i) in S) S[kv.slice(0, i)] = decodeURIComponent(kv.slice(i + 1));
    });
  }
  function writeHash() {
    var parts = [];
    for (var k in S) if (S[k] && !(k === 'tab' && S[k] === 'board') && !(k === 'sort' && S[k] === 'rank') && !(k === 'dir' && S[k] === 'asc')) parts.push(k + '=' + encodeURIComponent(S[k]));
    history.replaceState(null, '', parts.length ? '#' + parts.join('&') : location.pathname);
  }

  // --- Header ---
  function header() {
    var w = D.rows.filter(function (r) { return r.watch; }).length;
    $('#asof').textContent = 'Snapshot ' + D.as_of + ' · ' + D.protocol_count + ' protocols from DefiLlama · every figure derived, none typed in';
    var farm = D.rows.filter(function (r) { return r.verdict === 'Farm'; }).length;
    var stats = [['Ranked', D.rows.length], ['Watchlist', w + '/' + D.watchlist_size], ['Below floor', D.rows.length - w], ['Farm verdicts', farm], ['Trading comps', D.live.length]];
    $('#stats').innerHTML = stats.map(function (s) { return '<div><dt>' + s[0] + '</dt><dd>' + s[1] + '</dd></div>'; }).join('');
  }

  // --- Filters ---
  function countBy(key) {
    var m = {};
    D.rows.forEach(function (r) { [].concat(r[key]).forEach(function (v) { if (v) m[v] = (m[v] || 0) + 1; }); });
    return Object.keys(m).sort(function (a, b) { return m[b] - m[a] || (a < b ? -1 : 1); }).map(function (k) { return [k, k + ' (' + m[k] + ')']; });
  }
  function select(name, label, opts) {
    return '<label>' + label + '<select name="' + name + '"><option value="">All</option>' +
      opts.map(function (o) { return '<option value="' + esc(o[0]) + '">' + esc(o[1]) + '</option>'; }).join('') + '</select></label>';
  }
  function filters() {
    $('#filters').innerHTML =
      '<label>Search<input type="search" name="q" placeholder="Protocol, category, chain"></label>' +
      select('list', 'List', [['watch', 'Watchlist (≥ ' + usd(D.floor_usd) + ')'], ['early', 'Below the floor']]) +
      select('verdict', 'Verdict', [['Farm', 'Farm'], ['Marginal', 'Marginal'], ['Skip', 'Skip']]) +
      select('cat', 'Category', countBy('category')) +
      select('chain', 'Chain', countBy('chains')) +
      select('age', 'Time without token', [['young', 'Under 6 months'], ['mid', '6 to 24 months'], ['old', 'Over 2 years'], ['unknown', 'Unknown']]) +
      select('trend', '7-day TVL', [['up', 'Growing'], ['down', 'Shrinking'], ['hot', 'Up 10%+']]) +
      '<button type="button" class="reset">Reset</button><span class="count"></span>';
    var form = $('#filters');
    ['q', 'list', 'verdict', 'cat', 'chain', 'age', 'trend'].forEach(function (k) { form.elements[k].value = S[k]; });
    form.addEventListener('input', function (e) { S[e.target.name] = e.target.value; render(); });
    form.querySelector('.reset').addEventListener('click', function () {
      ['q', 'list', 'verdict', 'cat', 'chain', 'age', 'trend'].forEach(function (k) { S[k] = ''; form.elements[k].value = ''; });
      render();
    });
  }
  function keep(r) {
    if (S.list && (S.list === 'watch') !== r.watch) return false;
    if (S.verdict && r.verdict !== S.verdict) return false;
    if (S.cat && r.category !== S.cat) return false;
    if (S.chain && r.chains.indexOf(S.chain) < 0) return false;
    if (S.age === 'unknown' ? r.age !== null : S.age && (r.age === null || (S.age === 'young' ? r.age >= 182 : S.age === 'mid' ? r.age < 182 || r.age > 730 : r.age <= 730))) return false;
    if (S.trend && (r.change_7d === null || (S.trend === 'up' ? r.change_7d <= 0 : S.trend === 'down' ? r.change_7d >= 0 : r.change_7d < 10))) return false;
    if (S.q) {
      var hay = (r.name + ' ' + r.slug + ' ' + r.category + ' ' + r.chains.join(' ')).toLowerCase();
      if (hay.indexOf(S.q.toLowerCase()) < 0) return false;
    }
    return true;
  }

  function verdictChip(v) { return '<span class="chip v-' + v.toLowerCase() + '">' + v.toUpperCase() + '</span>'; }

  // --- Integrity strip: the board's claims, re-checked in this browser from the data ---
  function integrity() {
    var rows = D.rows, n = rows.length, w = rows.filter(function (r) { return r.watch; }).length;
    var checks = [
      ['ranks 1-' + n + ', once each', rows.every(function (r, i) { return r.rank === i + 1; })],
      ['value never rises down the ranks', rows.every(function (r, i) { return i === 0 || r.implied <= rows[i - 1].implied; })],
      ['watchlist ' + w + '/' + D.watchlist_size + ' covered', w === D.watchlist_size],
      ['every value recomputed here matches', rows.every(function (r) { return r.check === r.implied; })],
      ['every launch odds recomputed here matches', rows.every(function (r) { return Math.abs(r.lo.odds - r.odds) < 1e-9; })],
      ['every plan: 6 steps, each costed and timed', rows.every(function (r) { return r.steps.length === 6 && r.steps.every(function (s) { return s.cost && s.time; }); })],
    ];
    $('#integrity').innerHTML = checks.map(function (c) {
      return '<span class="' + (c[1] ? 'ok' : 'bad') + '">' + (c[1] ? '\u2713 ' : '\u2717 ') + c[0] + '</span>';
    }).join('');
  }

  // --- Picks: four questions the board answers first, each derived by a rule shown on the card ---
  function best(rows, key) { return rows.slice().sort(function (a, b) { return b[key] - a[key] || a.rank - b.rank; })[0]; }
  function picks() {
    var farms = D.rows.filter(function (r) { return r.verdict === 'Farm'; });
    var cards = [
      ['Largest implied value', D.rows[0], usd(D.rows[0].implied), 'rank 1 by TVL \u00d7 learned multiple'],
      ['Most likely to launch', best(D.rows.filter(function (r) { return r.watch; }), 'odds'), Math.round(best(D.rows.filter(function (r) { return r.watch; }), 'odds').odds * 100) + '% odds', 'watchlist, highest launch odds by age band'],
      ['Best farm yield', farms.length ? best(farms, 'apy') : null, null, 'expected airdrop yield after gas'],
      ['Best watchlist farm', best(farms.filter(function (r) { return r.watch; }), 'apy') || null, null, 'same rule, watchlist only'],
    ];
    $('#picks').innerHTML = cards.filter(function (c) { return c[1]; }).map(function (c) {
      var r = c[1], big = c[2] || (c[0].indexOf('yield') >= 0 || c[0].indexOf('farm') >= 0 ? (r.apy * 100).toFixed(1) + '%/yr' : usd(r.ev));
      return '<button type="button" class="pick" data-slug="' + esc(r.slug) + '"><small>' + c[0] + '</small><b>' + esc(r.name) + '</b>' +
        '<span class="big">' + big + '</span>' + verdictChip(r.verdict) +
        '<span class="sub">' + usd(r.t.capital) + ' in \u00b7 ' + r.t.days + ' d \u00b7 ' + r.t.hours.toFixed(1) + ' h \u2192 ' + usd(r.t.payoff) + '</span>' +
        '<span class="rule">' + c[3] + '</span></button>';
    }).join('');
  }

  // --- Board ---
  var COLS = [
    ['rank', '#', 'num'], ['name', 'Protocol', ''], ['implied', 'Implied value', 'num'], ['tvl_usd', 'TVL', 'num'],
    ['change_7d', '7d', 'num'], ['age', 'No token for', 'num'], ['odds', 'Launch odds', 'num'], ['apy', 'Exp. yield', 'num'], ['verdict', 'Verdict', ''], ['watch', 'List', ''],
  ];
  function sortVal(r, k) {
    if (k === 'chains') return r.chains.length;
    if (k === 'watch') return r.watch ? 1 : 0;
    if (k === 'verdict') return VERDICT_ORDER[r.verdict];
    if (k === 'name') return r.name.toLowerCase();
    return r[k] === null ? -Infinity : r[k];
  }
  function board() {
    var rows = D.rows.filter(keep);
    var dir = S.dir === 'asc' ? 1 : -1;
    rows.sort(function (a, b) {
      var x = sortVal(a, S.sort), y = sortVal(b, S.sort);
      return (x < y ? -1 : x > y ? 1 : 0) * dir || a.rank - b.rank;
    });
    $('#filters .count').textContent = 'Showing ' + rows.length + ' of ' + D.rows.length;
    var head = '<thead><tr>' + COLS.map(function (c) {
      var sorted = S.sort === c[0] ? ' aria-sort="' + (S.dir === 'asc' ? 'ascending' : 'descending') + '"' : '';
      return '<th data-k="' + c[0] + '" class="' + c[2] + '"' + sorted + '>' + c[1] + '</th>';
    }).join('') + '</tr></thead>';
    var body = rows.map(function (r) {
      var w = Math.max(2, Math.sqrt(r.implied / maxImplied) * 100);
      return '<tr data-slug="' + esc(r.slug) + '"' + (r.slug === S.p ? ' class="sel"' : '') + '>' +
        '<td class="rank">' + r.rank + '</td>' +
        '<td><div class="pname">' + esc(r.name) + '</div><div class="cat">' + esc(r.category || 'Uncategorised') + '</div></td>' +
        '<td class="num"><div class="bar"><span class="track"><i style="width:' + w.toFixed(1) + '%"></i></span><b>' + usd(r.implied) + '</b></div></td>' +
        '<td class="num">' + usd(r.tvl_usd) + '</td>' +
        '<td class="num">' + pct(r.change_7d) + '</td>' +
        '<td class="num">' + ageText(r.age) + '</td>' +
        '<td class="num">' + Math.round(r.odds * 100) + '%</td>' +
        '<td class="num">' + (r.apy < 0 ? '&lt;0%' : (r.apy * 100).toFixed(1) + '%') + '</td>' +
        '<td>' + verdictChip(r.verdict) + '</td>' +
        '<td>' + (r.watch ? '<span class="chip watch">WATCHLIST</span>' : '<span class="chip early">EARLY</span>') + '</td></tr>';
    }).join('');
    $('#board').innerHTML = head + '<tbody>' + (body || '<tr><td colspan="10" class="muted">No protocol matches these filters.</td></tr>') + '</tbody>';
  }

  // --- Detail view ---
  function detail() {
    var el = $('#detail'), r = D.rows.filter(function (x) { return x.slug === S.p; })[0];
    if (!r) { el.hidden = true; return; }
    var f = r.f, cat = D.calibration.categories[r.category || 'Uncategorised'];
    var lines = [
      ['TVL', usd(r.tvl_usd), 'Snapshot value, whole dollars'],
      ['× base mcap/TVL', f.base.toFixed(3), 'Median mcap/TVL of the ' + D.calibration.live + ' protocols whose token trades'],
      ['× growth', f.growth.toFixed(3), r.change_7d === null ? 'No 7-day change reported: neutral' : '7-day TVL ' + r.change_7d.toFixed(2) + '%, clamped to ' + f.growth_pct_used.toFixed(2) + '%, weighted 0.75'],
      ['× maturity', f.maturity.toFixed(3), f.age === null ? 'Listing date unknown: treated as 1 year' : ageText(f.age) + ' tracked with no token (full credit at 3 years)'],
      ['× category', f.category.toFixed(3), cat && cat.n >= 3 ? r.category + ': ' + cat.n + ' trading comps, median mcap/TVL ' + cat.median.toFixed(3) + ', shrunk toward 1' : 'Under 3 trading comps in ' + (r.category || 'its category') + ': neutral'],
      ['× chains', f.chains.toFixed(3), r.chains.length + ' chain' + (r.chains.length > 1 ? 's' : '') + ': +1.5% per extra chain, capped at +12%'],
    ];
    var kept = D.calibration.terms;
    lines = lines.map(function (l, i) {
      var term = [null, null, 'growth', 'maturity', 'category', 'chains'][i];
      if (term && kept.indexOf(term) < 0) return [l[0].replace('\u00d7', '\u2205'), '1.000', l[2] + ' \u00b7 dropped: removing it lowered error on both blind tests'];
      return l;
    });
    var ok = r.check === r.implied, lo = r.lo;
    el.innerHTML = '<button class="close" type="button">Close ✕</button>' +
      '<h2>' + esc(r.name) + '</h2>' +
      '<div class="muted">#' + r.rank + ' of ' + D.rows.length + ' · ' + esc(r.category || 'Uncategorised') + ' · ' + esc(r.chains.join(', ')) + ' ' +
      (r.watch ? '<span class="chip watch">WATCHLIST</span>' : '<span class="chip early">EARLY</span>') + '</div>' +
      '<div class="hero"><div><small>Implied value</small><b class="amber">' + usd(r.implied) + '</b></div><div><small>TVL · 7d</small><b>' + usd(r.tvl_usd) + '</b>' + pct(r.change_7d) + '</div><div><small>Launch odds</small><b>' + Math.round(r.odds * 100) + '%</b>' + usd(r.implied * r.odds) + '</div></div>' +
      '<h3>Why this value</h3><div class="factors">' + lines.map(function (l) {
        return '<span>' + l[0] + '</span><span class="num">' + l[1] + '</span><span class="why">' + l[2] + '</span>';
      }).join('') + '<span class="total">= implied value</span><span class="num total">' + usd(r.check) + '</span>' +
      '<span class="why">' + (ok ? '✓ Recomputed in your browser by RadarModel.impliedValue: matches the board.' : '⚠ Recompute differs from the board.') + '</span></div>' +
      '<h3>Launch odds \u00b7 ' + Math.round(lo.odds * 100) + '%</h3><div class="factors">' +
      '<span>Peers tracked ' + lo.band.label + ' that still launch</span><span class="num">' + Math.round(lo.band.launch * 100) + '%</span>' +
      '<span class="why">' + Math.round(lo.band.share * 100) + '% of ' + lo.band.n + ' protocols this age record a token, against ' + Math.round(D.calibration.odds.bands[D.calibration.odds.bands.length - 1].share * 100) + '% of the oldest: the gap left is the chance it closes</span>' +
      '<span>\u00d7 category record</span><span class="num">' + lo.catFactor.toFixed(3) + '</span>' +
      '<span class="why">' + lo.peers.tokens + ' of ' + lo.peers.n + ' ' + esc(r.category || 'uncategorised') + ' protocols record a token, against ' + Math.round(D.calibration.odds.global * 100) + '% overall (shrunk by n/(n+10))</span>' +
      '<span class="total">Expected launch value</span><span class="num total">' + usd(r.implied * lo.odds) + '</span></div>' +
      '<h3>Farm plan \u00b7 ' + r.steps.length + ' steps \u00b7 ' + verdictChip(r.verdict) + '</h3>' + totals(r.t) + '<ol class="steps">' + r.steps.map(function (s) {
        return '<li><span>' + esc(s.do) + '</span><span class="meta">' + esc(s.cost) + ' · ' + esc(s.time) + '</span></li>';
      }).join('') + '</ol>' +
      '<h3>Trading comparables in ' + esc(r.category || 'this category') + '</h3>' + comps(r.category);
    el.hidden = false;
    el.querySelector('.close').addEventListener('click', function () { S.p = ''; render(); });
  }
  function totals(t) {
    return '<div class="budget"><span>Ticket <b>' + usd(t.capital) + '</b></span><span>Gas <b>' + usd(t.gas) + '</b></span><span>Hold <b>' + t.days + ' d</b></span><span>Hands-on <b>' + t.hours.toFixed(1) + ' h</b></span>' +
      '<span>Expected payoff <b class="' + (t.net > 0 ? 'up' : 'down') + '">' + usd(t.payoff) + '</b></span><span>Yield <b>' + (t.apy * 100).toFixed(1) + '%/yr</b></span><span>Break-even <b>' + usd(t.breakEven) + '</b></span></div>';
  }
  function comps(category) {
    var list = D.live.filter(function (p) { return p.category === category; }).slice(0, 5);
    if (!list.length) return '<p class="muted">None trade in this category, so the category multiplier is neutral.</p>';
    return '<div class="factors">' + list.map(function (p) {
      return '<span>' + esc(p.name) + ' <span class="muted">' + esc(p.symbol || '') + '</span></span><span class="num">' + usd(p.mcap_usd) + ' / ' + usd(p.tvl_usd) + ' = ' + (p.mcap_usd / p.tvl_usd).toFixed(2) + '×</span>';
    }).join('') + '</div>';
  }

  // --- Tokens already trading: kept apart from the board, used only to calibrate ---
  function live() {
    var rows = D.live.map(function (p, i) {
      return '<tr><td class="rank">' + (i + 1) + '</td><td><div class="pname">' + esc(p.name) + ' <span class="muted">' + esc(p.symbol || '') + '</span></div><div class="cat">' + esc(p.category || 'Uncategorised') + '</div></td>' +
        '<td class="num">' + usd(p.mcap_usd) + '</td><td class="num">' + usd(p.tvl_usd) + '</td><td class="num">' + (p.mcap_usd / p.tvl_usd).toFixed(3) + '</td><td class="num">' + pct(p.change_7d) + '</td></tr>';
    }).join('');
    $('#tab-live').innerHTML = '<p class="prose">These ' + D.live.length + ' protocols already have a trading token with a market cap. They are <b>never ranked</b> on the board; their mcap/TVL ratios are what the model learns from.</p>' +
      '<div class="table-wrap"><table class="grid"><thead><tr><th class="num">#</th><th>Protocol</th><th class="num">Market cap</th><th class="num">TVL</th><th class="num">mcap/TVL</th><th class="num">7d</th></tr></thead><tbody>' + rows + '</tbody></table></div>';
  }

  // --- The model, stated ---
  function model() {
    var cats = Object.keys(D.calibration.categories).map(function (k) { return [k, D.calibration.categories[k]]; })
      .filter(function (c) { return c[1].n >= 3; }).sort(function (a, b) { return b[1].mult - a[1].mult; });
    var ex = Object.keys(D.excluded).map(function (k) { return k + ': ' + D.excluded[k]; }).join(' · ');
    $('#tab-model').innerHTML = '<div class="prose">' +
      '<p>The implied value answers one question: <b>what would this protocol\'s token be worth if its record stayed as it is?</b> It is this dashboard\'s own estimate, worked out from the snapshot alone. It is not a prediction that a token will launch.</p>' +
      '<div class="formula">implied = TVL \u00d7 base \u00d7 ' + esc(D.calibration.terms.join(' \u00d7 ')) + ' &nbsp;<span class="muted">(kept by the blind tests below)</span><br>' +
      'expected = implied \u00d7 launch odds<br>' +
      'base &nbsp;&nbsp;&nbsp;&nbsp;= median mcap/TVL of trading tokens = ' + D.calibration.base.toFixed(3) + '<br>' +
      'growth &nbsp;&nbsp;= 1 + clamp(7d %, −60, +120) / 100 × 0.75<br>' +
      'maturity = 0.60 + min(days with no token, 1095) / 1095 × 0.40 &nbsp;(unknown = 365)<br>' +
      'category = 1 + (category median / base − 1) × n/(n+5), clamped 0.70–1.50 (n &lt; 3: 1.00)<br>' +
      'chains &nbsp;&nbsp;= 1 + 0.015 × min(chains − 1, 8)</div>' +
      '<p>Pre-token means DefiLlama <b>records no token</b> (no gecko id, no symbol). The board ranks all ' + D.rows.length + ' that pass the watchlist\'s own rule, covering every watchlist protocol and every one below the ' + usd(D.floor_usd) + ' floor. Set aside: ' + esc(ex) + '.</p>' +
      '<p>Farm plans come from the category (what to do), the cheapest listed chain (gas per transaction), TVL (exit trigger) and age (holding period). Payoffs assume ' + (M.DEPOSITOR_SHARE * 100) + '% of supply goes to depositors pro rata.</p>' +
      '<h3>Which terms survive two blind tests</h3><p>Each candidate term is tested on the ' + D.calibration.live + ' trading tokens: leave-one-out, and a two-fold split. A term is dropped while removing it lowers the median |ln(predicted / actual mcap)| on both.</p>' +
      '<table class="grid mini"><thead><tr><th>Step</th><th>Terms</th><th class="num">Leave-one-out</th><th class="num">Two-fold</th></tr></thead><tbody>' +
      D.calibration.selection.map(function (s) { return '<tr><td>' + esc(s.step) + '</td><td>' + esc(s.terms.join(', ') || 'none') + '</td><td class="num">' + s.loo.toFixed(3) + '</td><td class="num">' + s.split.toFixed(3) + '</td></tr>'; }).join('') + '</tbody></table>' +
      '<h3>Launch odds by time without a token</h3><table class="grid mini"><thead><tr><th>Tracked for</th><th class="num">Protocols</th><th class="num">Record a token</th><th class="num">Odds a token-less one launches</th></tr></thead><tbody>' +
      D.calibration.odds.bands.map(function (b) { return '<tr><td>' + esc(b.label) + '</td><td class="num">' + b.n + '</td><td class="num">' + Math.round(b.share * 100) + '%</td><td class="num">' + Math.round(b.launch * 100) + '%</td></tr>'; }).join('') + '</tbody></table>' +
      '<p>Verdict: <b>Farm</b> when the expected airdrop, net of gas, yields at least 5% a year on the ticket; <b>Marginal</b> from 2%; <b>Skip</b> below that or when gas eats the payoff.</p>' +
      '<h3>Category multipliers learned from trading tokens</h3><div class="cards">' + cats.map(function (c) {
        return '<div>' + esc(c[0]) + '<br><b>' + c[1].mult.toFixed(3) + '×</b> <span class="muted">n=' + c[1].n + ', median ' + c[1].median.toFixed(3) + '</span></div>';
      }).join('') + '</div></div>';
  }

  // --- Wiring ---
  function render() {
    document.querySelectorAll('.tabs button').forEach(function (b) { b.setAttribute('aria-selected', String(b.dataset.tab === S.tab)); });
    ['board', 'live', 'model'].forEach(function (t) { $('#tab-' + t).hidden = t !== S.tab; });
    board();
    picks();
    integrity();
    detail();
    writeHash();
  }
  $('.tabs').addEventListener('click', function (e) {
    if (e.target.dataset.tab) { S.tab = e.target.dataset.tab; S.p = ''; render(); }
  });
  $('#board').addEventListener('click', function (e) {
    var th = e.target.closest('th');
    if (th) {
      var k = th.dataset.k;
      if (S.sort === k) S.dir = S.dir === 'asc' ? 'desc' : 'asc';
      else { S.sort = k; S.dir = k === 'rank' || k === 'name' ? 'asc' : 'desc'; }
      return render();
    }
    var tr = e.target.closest('tr[data-slug]');
    if (tr) { S.p = tr.dataset.slug; render(); }
  });
  $('#picks').addEventListener('click', function (e) {
    var b = e.target.closest('.pick');
    if (b) { S.p = b.dataset.slug; render(); }
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && S.p) { S.p = ''; render(); } });

  readHash();
  header();
  filters();
  live();
  model();
  render();
})();
