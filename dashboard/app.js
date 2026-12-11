// Token Radar's plain dashboard. It reads window.RADAR (written beside dashboard/ by main.ts)
// and renders the ranked board, filters, a per-protocol detail view with the model's own
// multiplier breakdown and the protocol's farm plan, plus the live-token table. No network:
// every byte it shows is in data.js. The page recomputes each row's implied value from the
// snapshot figures, so the page's arithmetic and board.json's are visibly the same.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var state = { q: '', category: 'all', chain: 'all', watchlist: false, tab: 'pre-token', sort: 'implied', selected: null };

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd.format(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  function fmtMult(n) { return 'x' + n.toFixed(4); }

  // radar-2, as the model states it: growth with a wider cap, an inverted-U age curve that peaks
  // at two years and eases down, and a breadth bonus for protocols live on several chains.
  function ageFactor(age, model) {
    if (age <= 0) return 0;
    if (age <= model.maturity_peak_days) return age / model.maturity_peak_days;
    if (age >= model.maturity_tail_days) return model.maturity_tail_value;
    var t = (age - model.maturity_peak_days) / (model.maturity_tail_days - model.maturity_peak_days);
    return 1 - (1 - model.maturity_tail_value) * t;
  }
  function breakdownOf(row, model) {
    var growth = Math.min(model.growth_cap, Math.max(model.growth_floor, row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d));
    var growthMult = 1 + (growth / 100) * model.growth_weight;
    var age = row.age_days === null || row.age_days === undefined ? model.unknown_age_days : row.age_days;
    var maturityMult = model.maturity_floor + model.maturity_range * ageFactor(age, model);
    var chains = Math.max(1, (row.chains || []).length);
    var breadthMult = 1 + model.breadth_per_chain * Math.min(chains - 1, model.breadth_max_chains);
    var base = row.tvl_usd * model.base_multiple;
    var implied = Math.max(1, Math.round(base * growthMult * maturityMult * breadthMult));
    return { base: base, growthPct: growth, growthMult: growthMult, maturityMult: maturityMult, breadthMult: breadthMult, age: age, implied: implied };
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k === 'html') node.innerHTML = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  // The farm plan is the same derivation main.ts writes to board.json: category, chains, TVL and
  // age decide the action, the capital, the hold and every cost and time. No name is special-cased.
  function chainOf(p) { return p.chains && p.chains.length > 0 ? p.chains[0] : 'its main chain'; }
  function capitalFor(p) {
    if (p.tvl_usd >= 5e9) return 250;
    if (p.tvl_usd >= 1e9) return 150;
    if (p.tvl_usd >= 1e8) return 100;
    return 50;
  }
  function holdDaysFor(age) {
    if (age === null || age === undefined) return 30;
    if (age < 180) return 60;
    if (age < 365) return 45;
    return 30;
  }
  function actionFor(p, capital, chain) {
    var c = (p.category || '').toLowerCase();
    var name = p.name;
    if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0) return 'Supply $' + capital + ' of USDC to ' + name + ' on ' + chain + ' and keep the position open.';
    if (c.indexOf('dex') >= 0 || c.indexOf('yield') >= 0 || c.indexOf('leveraged farm') >= 0) return 'Provide $' + capital + ' of liquidity to ' + name + "'s main pool on " + chain + ' and keep the position open.';
    if (c.indexOf('bridge') >= 0) return 'Bridge $' + capital + ' of USDC to ' + chain + ' through ' + name + ' and use the bridged funds in its app.';
    if (c.indexOf('staking') >= 0 || c.indexOf('restak') >= 0) return "Stake $" + capital + " of the chain's staking asset through " + name + ' and keep the receipt.';
    if (c.indexOf('perpetual') >= 0 || c.indexOf('derivative') >= 0) return 'Deposit $' + capital + ' of USDC as margin on ' + name + ' and open one small hedge.';
    if (c.indexOf('prediction') >= 0) return 'Fund $' + capital + ' and place one market position on ' + name + '.';
    if (c.indexOf('curator') >= 0 || c.indexOf('allocator') >= 0) return 'Deposit $' + capital + ' into a ' + name + ' vault on ' + chain + ' and keep the shares.';
    if (c.indexOf('stable') >= 0) return 'Mint or deposit $' + capital + ' of the stable asset through ' + name + ' on ' + chain + '.';
    if (c.indexOf('rwa') >= 0) return "Mint $" + capital + " of the protocol's yield asset on " + chain + ' and hold it.';
    if (c.indexOf('insurance') >= 0) return 'Buy $' + capital + ' of cover from ' + name + ' on ' + chain + ' and keep the policy.';
    return 'Deposit $' + capital + ' of USDC into ' + name + ' on ' + chain + ' and keep the position open.';
  }
  function stepText(step) {
    var s = step.text + ' Cost: ' + step.cost + '. Time: ' + step.time + '.';
    if (s.length > 600) s = s.slice(0, 596) + '...';
    if (s.length < 20) s = s + ' Hold the position and check the protocol\'s own page.';
    return s;
  }
  function farmSteps(p) {
    var chain = chainOf(p);
    var capital = capitalFor(p);
    var hold = holdDaysFor(p.age_days);
    var steps = [
      { text: 'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.', cost: 'under $3 of gas for the first transaction', time: '5 minutes' },
      { text: actionFor(p, capital, chain), cost: '$' + capital + ' of capital and about $' + (capital >= 150 ? 8 : 4) + ' of gas', time: '15 minutes to set up' }
    ];
    if (p.chains && p.chains.length > 1) {
      steps.push({ text: 'Repeat the position on ' + p.chains[1] + ' with half the capital, so the farm is visible on two chains instead of one.', cost: '$' + Math.round(capital / 2) + ' of capital and about $3 of gas', time: '10 minutes to set up' });
    }
    steps.push(
      { text: 'Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.', cost: 'about $2 of gas a week', time: '10 minutes a week' },
      { text: 'Hold the position for at least ' + hold + ' days so the activity is counted in more than one snapshot.', cost: 'the $' + capital + ' stays in the position', time: hold + ' days' },
      { text: "Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.", cost: 'no fee to check, and never pay to claim', time: '10 minutes' },
      { text: 'Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.', cost: 'nothing but the log', time: '5 minutes' }
    );
    return steps.map(stepText);
  }

  function readHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var params = new URLSearchParams(hash);
    if (params.get('q')) state.q = params.get('q');
    if (params.get('p')) state.selected = params.get('p');
    if (params.get('category')) state.category = params.get('category');
    if (params.get('chain')) state.chain = params.get('chain');
    if (params.get('tab')) state.tab = params.get('tab');
    if (params.get('watchlist')) state.watchlist = params.get('watchlist') === '1';
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.selected) params.set('p', state.selected);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.chain !== 'all') params.set('chain', state.chain);
    if (state.tab !== 'pre-token') params.set('tab', state.tab);
    if (state.watchlist) params.set('watchlist', '1');
    var h = params.toString();
    history.replaceState(null, '', h ? '#' + h : window.location.pathname + window.location.search);
  }

  function filteredRows() {
    var rows = DATA.rows.slice();
    if (state.watchlist) {
      var wl = {};
      DATA.rows.forEach(function (r) { wl[r.slug] = true; });
      rows = rows.filter(function (r) { return DATA.watchlist_slugs ? DATA.watchlist_slugs.indexOf(r.slug) >= 0 : true; });
    }
    if (state.category !== 'all') rows = rows.filter(function (r) { return (r.category || 'Uncategorised') === state.category; });
    if (state.chain !== 'all') rows = rows.filter(function (r) { return (r.chains || []).indexOf(state.chain) >= 0; });
    if (state.q) {
      var q = state.q.toLowerCase();
      rows = rows.filter(function (r) { return (r.name + ' ' + r.slug + ' ' + (r.category || '')).toLowerCase().indexOf(q) >= 0; });
    }
    var key = state.sort;
    rows.sort(function (a, b) {
      if (key === 'tvl') return b.tvl_usd - a.tvl_usd;
      if (key === 'growth') return (b.change_7d || 0) - (a.change_7d || 0);
      return b.implied_value_usd - a.implied_value_usd;
    });
    return rows;
  }

  function renderDetail(row) {
    var b = breakdownOf(row, DATA.model);
    var box = el('section', { 'class': 'detail', 'aria-label': 'Protocol detail' });
    box.appendChild(el('h2', {}, '#' + row.rank + ' ' + row.name));
    box.appendChild(el('p', { 'class': 'sub' },
      (row.category || 'Uncategorised') + ' · ' + (row.chains || []).join(', ') + ' · TVL ' + fmtUsd(row.tvl_usd) +
      ' · 7d ' + fmtPct(row.change_7d) + ' · tracked ' + fmtAge(row.age_days) +
      (row.listed_at ? ' (since ' + row.listed_at + ')' : '')));
    box.appendChild(el('h3', {}, 'Why it ranks here — the model, line by line'));
    var math = el('table', { 'class': 'math' });
    var tb = el('tbody');
    [
      ['TVL × base multiple (' + DATA.model.base_multiple + ')', fmtUsd(b.base)],
      ['Growth: ' + fmtPct(b.growthPct) + ' over 7 days', fmtMult(b.growthMult)],
      ['Maturity: ' + fmtAge(row.age_days) + ' old, inverted-U age curve', fmtMult(b.maturityMult)],
      ['Breadth: live on ' + Math.max(1, (row.chains || []).length) + ' chain' + ((row.chains || []).length === 1 ? '' : 's'), fmtMult(b.breadthMult)],
      ['Implied value if it issued a token', fmtUsd(b.implied)]
    ].forEach(function (pair) {
      tb.appendChild(el('tr', {}, el('td', { text: pair[0] }), el('td', { text: pair[1] })));
    });
    math.appendChild(tb);
    box.appendChild(math);
    box.appendChild(el('p', { 'class': 'sub' }, 'Page recomputes ' + fmtUsd(b.implied) + '; board.json carries ' + fmtUsd(row.implied_value_usd) + '.'));
    box.appendChild(el('h3', {}, 'How to farm it'));
    var ol = el('ol', { 'class': 'steps' });
    farmSteps(row).forEach(function (s) { ol.appendChild(el('li', { text: s })); });
    box.appendChild(ol);
    box.appendChild(el('p', { 'class': 'sub' }, 'Implied value is this entry\u2019s own claim from the snapshot\u2019s figures, not a prediction that a token will launch, and never financial advice.'));
    return box;
  }

  function render() {
    app.innerHTML = '';
    app.removeAttribute('aria-busy');
    var wrap = el('div', { 'class': 'wrap' });

    var header = el('header');
    header.appendChild(el('h1', {}, 'Token Radar'));
    header.appendChild(el('p', { 'class': 'lede' },
      'Pre-token protocols ranked by what a token would be worth if the protocol\u2019s record stayed as it is — and what to do to farm each one before or after it issues one.'));
    var meta = el('p', { 'class': 'meta' });
    meta.appendChild(el('span', {}, 'Snapshot '));
    meta.appendChild(el('b', {}, DATA.as_of));
    meta.appendChild(el('span', {}, DATA.board_size + ' ranked rows · ' + DATA.watchlist_size + ' on the watchlist · ' + DATA.early_size + ' early finds below the floor · ' + DATA.live_size + ' live tokens set aside'));
    meta.appendChild(el('span', {}, 'Model '));
    meta.appendChild(el('b', {}, DATA.model_version));
    header.appendChild(meta);
    wrap.appendChild(header);

    var model = el('details', { 'class': 'model' });
    model.appendChild(el('summary', {}, 'How the ranking works — radar-2'));
    model.appendChild(el('p', {}, [
      el('b', {}, 'implied = TVL × 0.30 × growth × maturity × breadth. '),
      document.createTextNode('Growth clamps the 7-day TVL change to −80…+200% at weight 0.6. Maturity is an inverted-U over age: it rises to 1 at 730 days, then eases to 0.75 — a protocol tracked for three years with no token is past its likeliest launch window, and a newborn has not proven it can hold value. Breadth adds 5% per extra chain, up to four. No name is special-cased; every row is scored by the same function on the snapshot\u2019s own figures.')
    ]));
    model.appendChild(el('p', {}, 'Source: ' + DATA.source + '. Floor: ' + fmtUsd(DATA.floor_usd) + ' TVL. The watchlist is a floor, never a ceiling — the early radar adds the 160 pre-token protocols below it with the most TVL.'));
    wrap.appendChild(model);

    var tabs = el('div', { 'class': 'tabs' });
    tabs.appendChild(el('button', { 'aria-pressed': state.tab === 'pre-token' ? 'true' : 'false', onclick: function () { state.tab = 'pre-token'; state.selected = null; writeHash(); render(); } }, 'Pre-token board (' + DATA.board_size + ')'));
    tabs.appendChild(el('button', { 'aria-pressed': state.tab === 'live' ? 'true' : 'false', onclick: function () { state.tab = 'live'; state.selected = null; writeHash(); render(); } }, 'Live tokens (' + DATA.live_size + ')'));
    wrap.appendChild(tabs);

    if (state.tab === 'live') {
      var lt = el('table');
      lt.appendChild(el('thead', {}, el('tr', {}, el('th', {}, 'Protocol'), el('th', {}, 'Category'), el('th', { 'class': 'num' }, 'TVL'), el('th', { 'class': 'num' }, 'Market cap'), el('th', { 'class': 'num' }, '7d'))));
      var ltb = el('tbody');
      DATA.live.forEach(function (p) {
        ltb.appendChild(el('tr', {},
          el('td', {}, p.name),
          el('td', {}, p.category || '—'),
          el('td', { 'class': 'num' }, fmtUsd(p.tvl_usd)),
          el('td', { 'class': 'num' }, fmtUsd(p.mcap_usd)),
          el('td', { 'class': 'num ' + ((p.change_7d || 0) >= 0 ? 'up' : 'down') }, fmtPct(p.change_7d))));
      });
      lt.appendChild(ltb);
      wrap.appendChild(el('p', { 'class': 'count' }, 'These already trade, so the board shows the market\u2019s own value for them — never a model\u2019s. They are the comparison set: a pre-token protocol\u2019s implied value is read against what the market already pays for its neighbours.'));
      wrap.appendChild(lt);
    } else {
      var cats = ['all'];
      var chains = ['all'];
      DATA.rows.forEach(function (r) {
        var c = r.category || 'Uncategorised';
        if (cats.indexOf(c) < 0) cats.push(c);
        (r.chains || []).forEach(function (ch) { if (chains.indexOf(ch) < 0) chains.push(ch); });
      });
      cats.sort();
      chains.sort();

      var controls = el('div', { 'class': 'controls' });
      var ql = el('label', {}, 'Search');
      var qi = el('input', { type: 'search', value: state.q, placeholder: 'Name or slug…', oninput: function (e) { state.q = e.target.value; writeHash(); render(); } });
      ql.appendChild(qi);
      controls.appendChild(ql);
      var cl = el('label', {}, 'Category');
      var cs = el('select', { onchange: function (e) { state.category = e.target.value; writeHash(); render(); } });
      cats.forEach(function (c) { cs.appendChild(el('option', { value: c, selected: c === state.category ? 'selected' : null }, c === 'all' ? 'All categories' : c)); });
      cl.appendChild(cs);
      controls.appendChild(cl);
      var hl = el('label', {}, 'Chain');
      var hs = el('select', { onchange: function (e) { state.chain = e.target.value; writeHash(); render(); } });
      chains.forEach(function (c) { hs.appendChild(el('option', { value: c, selected: c === state.chain ? 'selected' : null }, c === 'all' ? 'All chains' : c)); });
      hl.appendChild(hs);
      controls.appendChild(hl);
      var sl = el('label', {}, 'Sort by');
      var ss = el('select', { onchange: function (e) { state.sort = e.target.value; writeHash(); render(); } });
      [['implied', 'Implied value'], ['tvl', 'TVL'], ['growth', '7-day growth']].forEach(function (o) {
        ss.appendChild(el('option', { value: o[0], selected: state.sort === o[0] ? 'selected' : null }, o[1]));
      });
      sl.appendChild(ss);
      controls.appendChild(sl);
      var wl = el('label', { 'class': 'check' });
      wl.appendChild(el('input', { type: 'checkbox', checked: state.watchlist ? 'checked' : null, onchange: function (e) { state.watchlist = e.target.checked; writeHash(); render(); } }));
      wl.appendChild(document.createTextNode('Watchlist only'));
      controls.appendChild(wl);
      wrap.appendChild(controls);

      var rows = filteredRows();
      wrap.appendChild(el('p', { 'class': 'count' }, rows.length + ' of ' + DATA.board_size + ' rows. Click a row for its model breakdown and farm plan.'));
      if (rows.length === 0) {
        wrap.appendChild(el('div', { 'class': 'empty' }, 'Nothing matches these filters.'));
      } else {
        var t = el('table');
        t.appendChild(el('thead', {}, el('tr', {},
          el('th', {}, '#'), el('th', {}, 'Protocol'), el('th', {}, 'Category'), el('th', {}, 'Chains'),
          el('th', { 'class': 'num' }, 'TVL'), el('th', { 'class': 'num' }, '7d'), el('th', { 'class': 'num' }, 'Implied value'))));
        var tb = el('tbody');
        rows.forEach(function (r) {
          var tr = el('tr', {
            'aria-selected': state.selected === r.slug ? 'true' : 'false',
            onclick: function () { state.selected = state.selected === r.slug ? null : r.slug; writeHash(); render(); }
          });
          var watch = (DATA.watchlist_slugs || []).indexOf(r.slug) >= 0;
          var nameCell = el('td', {}, r.name + (watch ? ' ' : ''));
          if (watch) nameCell.appendChild(el('span', { 'class': 'watch' }, '★ watchlist'));
          tr.appendChild(el('td', { 'class': 'num' }, String(r.rank)));
          tr.appendChild(nameCell);
          tr.appendChild(el('td', {}, r.category || '—'));
          var chainCell = el('td', {});
          (r.chains || []).slice(0, 3).forEach(function (ch) { chainCell.appendChild(el('span', { 'class': 'tag' }, ch)); });
          if ((r.chains || []).length > 3) chainCell.appendChild(el('span', { 'class': 'tag' }, '+' + ((r.chains || []).length - 3)));
          tr.appendChild(chainCell);
          tr.appendChild(el('td', { 'class': 'num' }, fmtUsd(r.tvl_usd)));
          tr.appendChild(el('td', { 'class': 'num ' + ((r.change_7d || 0) >= 0 ? 'up' : 'down') }, fmtPct(r.change_7d)));
          tr.appendChild(el('td', { 'class': 'num' }, el('b', {}, fmtUsd(r.implied_value_usd))));
          tb.appendChild(tr);
        });
        t.appendChild(tb);
        wrap.appendChild(t);
      }

      if (state.selected) {
        var sel = null;
        DATA.rows.forEach(function (r) { if (r.slug === state.selected) sel = r; });
        if (sel) wrap.appendChild(renderDetail(sel));
      }
    }

    var footer = el('footer');
    footer.appendChild(el('p', {}, 'Data: ' + DATA.source + ', snapshot ' + DATA.as_of + '. Implied values are this entry\u2019s own claim from the snapshot\u2019s figures — not a prediction that any token will launch, and never financial advice. A protocol the snapshot records as having no token may still have one its record does not carry.'));
    footer.appendChild(el('p', {}, 'Model ' + DATA.model_version + ' · built for make.fun\u2019s token-radar-01 bounty.'));
    wrap.appendChild(footer);

    app.appendChild(wrap);
  }

  readHash();
  render();
})();
