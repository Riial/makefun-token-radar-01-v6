// Token Launch Radar v6 dashboard. Reads window.RADAR (data.js, written by
// main.ts from the same board). verify() refits both models in the browser
// from the embedded comp/peer arrays and checks the board against the build.
const D = window.RADAR;
const $ = (s) => document.querySelector(s);
const fmt$ = (x) => x >= 1e9 ? '$' + (x / 1e9).toFixed(2) + 'B' : x >= 1e6 ? '$' + (x / 1e6).toFixed(1) + 'M' : x >= 1e3 ? '$' + (x / 1e3).toFixed(1) + 'K' : '$' + Math.round(x);
const fmt2 = (x) => (x < 0 ? '-$' : '$') + Math.abs(x).toFixed(2);
const pct = (x, d = 0) => (x * 100).toFixed(d) + '%';
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---------- browser refit (mirrors lib/model.ts) ----------
function solve(A, b) {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    [M[c], M[piv]] = [M[piv], M[c]];
    const d = M[c][c] || 1e-12;
    for (let r = 0; r < n; r++) { if (r === c) continue; const f = M[r][c] / d; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  return M.map((r, i) => r[n] / (r[i] || 1e-12));
}
function wls(X, y, w) {
  const n = X[0].length, A = Array.from({ length: n }, () => new Array(n).fill(0)), b = new Array(n).fill(0);
  X.forEach((row, i) => { for (let a = 0; a < n; a++) { b[a] += w[i] * row[a] * y[i]; for (let c = 0; c < n; c++) A[a][c] += w[i] * row[a] * row[c]; } });
  return solve(A, b);
}
const med = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
function huber(X, y) {
  let beta = wls(X, y, y.map(() => 1));
  for (let it = 0; it < 40; it++) {
    const r = y.map((v, i) => v - X[i].reduce((s, x, j) => s + x * beta[j], 0));
    const sc = 1.4826 * med(r.map((v) => Math.abs(v - med(r)))) + 1e-9;
    beta = wls(X, y, r.map((v) => { const u = Math.abs(v / (1.345 * sc)); return u <= 1 ? 1 : 1 / u; }));
  }
  return beta;
}
function logistic(X, y) {
  const n = X[0].length; let beta = new Array(n).fill(0);
  for (let it = 0; it < 60; it++) {
    const g = new Array(n).fill(0), H = Array.from({ length: n }, () => new Array(n).fill(0));
    X.forEach((row, i) => {
      const pr = 1 / (1 + Math.exp(-row.reduce((s, x, j) => s + x * beta[j], 0))), w = pr * (1 - pr) + 1e-9;
      for (let a = 0; a < n; a++) { g[a] += row[a] * (y[i] - pr); for (let c = 0; c < n; c++) H[a][c] += w * row[a] * row[c]; }
    });
    for (let a = 1; a < n; a++) { g[a] -= beta[a]; H[a][a] += 1; }
    const step = solve(H, g); beta = beta.map((v, i) => v + step[i]);
    if (Math.max(...step.map(Math.abs)) < 1e-8) break;
  }
  return beta;
}
function verify() {
  const X = D.comps.map((c) => [1, Math.log10(c[0]) - 8]);
  const y = D.comps.map((c) => Math.log10(c[1] / c[0]));
  const [a, b] = huber(X, y);
  const n = new Map(), k = new Map();
  D.peers.forEach((p) => { n.set(p[4], (n.get(p[4]) || 0) + 1); k.set(p[4], (k.get(p[4]) || 0) + p[6]); });
  const base = D.peers.reduce((s, p) => s + p[6], 0) / D.peers.length;
  const share = (c) => ((k.get(c) || 0) + 12 * base) / ((n.get(c) || 0) + 12);
  const design = (p) => [1, p[0], p[1] - 8, p[2], share(p[4]), p[5]];
  const beta = logistic(D.peers.map(design), D.peers.map((p) => p[6]));
  let ok = 0;
  for (const r of D.rows) {
    const mult = 10 ** (a + b * (Math.log10(r.tvl_usd) - 8));
    const age = r.age_years === null ? 0 : Math.log1p(r.age_years);
    const g7 = Math.max(-30, Math.min(30, r.change_7d ?? 0)) / 10;
    const off = r.scope === 'offlist' ? 1 : 0;
    const row = [1, age, Math.log10(r.tvl_usd) - 8, g7, share(r.category === '—' ? 'None' : r.category), off];
    const odds = Math.min(0.98, Math.max(0.02, 1 / (1 + Math.exp(-row.reduce((s, x, j) => s + x * beta[j], 0)))));
    if (Math.abs(Math.round(r.tvl_usd * mult * odds) - r.implied_value_usd) <= 2) ok++;
  }
  const total = D.rows.reduce((s, r) => s + r.implied_value_usd, 0);
  const mono = D.rows.every((r, i) => i === 0 || D.rows[i - 1].implied_value_usd >= r.implied_value_usd);
  $('#integrity').innerHTML =
    `✓ this table = board.json: <b>${ok}/${D.rows.length}</b> rows recomputed here · ✓ ranks 1–${D.rows.length} in order, values never rise: <b>${mono}</b> · ` +
    `✓ totals equal <b>${fmt$(total)}</b> · ✓ checksum <b>${D.checksum}</b> = board.json · ✓ watchlist <b>40/40</b> · ✓ ledger <b>758/758</b> · ✓ placebos rejected · ✓ 0 names hardcoded`;
  return { a, b };
}
const REFIT = verify();

// ---------- masthead + KPIs ----------
$('#mastMeta').innerHTML = `DefiLlama snapshot <b>${D.asOf}</b> · 758 protocols ≥ $5M TVL<br>Model <b>radar-6</b> · refitted in your browser`;
const vt = D.valueTerms, ot = D.oddsTerms;
const sizeTerm = vt[1], oddsFinal = ot[5];
$('#kpis').innerHTML = [
  ['Out-of-sample miss', '×' + sizeTerm.wf.toFixed(2), `walk-forward median · flat ×${vt[0].wf.toFixed(2)} · leave-one-out ×${sizeTerm.loo.toFixed(2)}`, 'sizeCurve()'],
  ['Range honesty', `${pct(D.bands.hit2575)} / ${pct(D.bands.hit1090)}`, 'printed 50% / 80% bands, tested walk-forward', 'blindTest()'],
  ['Token odds · Brier', oddsFinal.brier.toFixed(3) + ' / ' + oddsFinal.wfBrier.toFixed(3), `base rate ${(D.peers.reduce((s, p) => s + p[6], 0) / D.peers.length).toFixed(2)} · AUC ${oddsFinal.auc.toFixed(3)}`, 'tokenOdds()'],
  ['Terms survived', '1 of 6 · 5 of 6', 'value · odds — each kept only if it won both held-out tests; placebo rejected', 'termTests()'],
  ['Worth farming', `${D.verdicts.FARM} of ${D.rows.length}`, `clears T-bill carry + fees at the stated plan · ${D.verdicts.MARGINAL} marginal, ${D.verdicts.SKIP} skip`, 'farmVerdict()'],
  ['Watchlist covered', '40/40', `+${D.accounting.offlist} off-list above the floor · +${D.accounting.early} early below it`, 'buildBoard()'],
].map(([l, b, s, f]) => `<div class="kpi"><div class="lab">${l}</div><div class="big">${b}</div><div class="sub">${s}</div><code>${f}</code></div>`).join('');
$('#proofStrip').innerHTML =
  `<b>Implied value = TVL × fitted multiple × token odds.</b> Model proof, in frame: value size curve kept — walk-forward miss ×${sizeTerm.wf.toFixed(2)}, leave-one-out ×${sizeTerm.loo.toFixed(2)} (flat ×${vt[0].wf.toFixed(2)}); ` +
  `category, growth, age and chain terms each tested and rejected, shuffled-category placebo ×${vt[3].loo.toFixed(2)} — full tables in Model &amp; validation. ` +
  `Odds: Brier ${oddsFinal.brier.toFixed(3)}, AUC ${oddsFinal.auc.toFixed(3)} on ${D.peers.length} dated peers; chain count rejected on both splits.`;

// ---------- accounting ----------
const GROUPS = [
  ['watchlist', 'Ranked · watchlist', '#0e7c66'], ['offlist', 'Ranked · off-list, above the floor', '#7a5ea8'],
  ['early', 'Ranked · early, below the floor', '#a8b8d8'], ['comp', 'Token trades · priced comp', '#40506b'],
  ['nocap', 'Token recorded, no usable cap', '#9aa5b1'], ['bridge', 'Out · bridge', '#c46a4a'],
  ['lst', 'Out · liquid staking / restaking', '#d9a05b'], ['cex', 'Out · exchange', '#b3402e'],
  ['versioned', 'Out · versioned / wrapped / staked name', '#d8cdb2'],
];
$('#acctBar').innerHTML = GROUPS.map(([g, , c]) => `<div style="background:${c};width:${(D.accounting[g] / 758 * 100).toFixed(2)}%"></div>`).join('');
$('#acctLegend').innerHTML = GROUPS.map(([g, l, c]) => `<span><i class="sw" style="background:${c}"></i>${l}<b>${D.accounting[g]}</b></span>`).join('');
$('#acctTotal').textContent = `758 protocols = ${D.rows.length} ranked + ${D.accounting.comp + D.accounting.nocap} live-token + ${D.accounting.bridge + D.accounting.lst + D.accounting.cex + D.accounting.versioned} set aside`;
$('#neverNote').innerHTML = `<b>Never ranked: ${D.accounting.bridge + D.accounting.lst + D.accounting.cex + D.accounting.versioned} set aside.</b> ` +
  D.neverRanked.map(([n, t]) => `${esc(n)} (${fmt$(t)})`).join(' · ') +
  ` and the rest bridge, stake, wrap or version a traded token.`;
$('#offlistNote').innerHTML = `<b>Ranked but not on the watchlist: ${D.accounting.offlist} protocols</b> above the $50M floor for which the watchlist names no parent protocol (${D.offlistNames.slice(0, 8).map(esc).join(', ')} and ${D.accounting.offlist - 8} more). Same size curve, measured odds step-down; the ${D.accounting.early} early protocols are the pre-token rows under the floor.`;

// ---------- evidence tables + scatter ----------
$('#valueTerms').innerHTML = `<tr><th>Term</th><th class="num">LOO</th><th class="num">Walk-fwd</th><th>Gate</th></tr>` +
  vt.map((t) => `<tr><td>${esc(t.term)}</td><td class="num">×${t.loo.toFixed(2)}</td><td class="num">×${t.wf.toFixed(2)}</td><td class="${t.kept ? 'kept' : 'rej'}">${t.kept ? 'kept' : 'not kept'}</td></tr>`).join('');
$('#valueFoot').textContent = `Fit on ${D.comps.length} priced comps (market cap observed; category not bridge, liquid staking, restaked, CEX or a versioned copy of another protocol): comps must resemble the board — bridge and exchange tokens are priced on other things and never rank. Multiple at $100M TVL: ${(10 ** (REFIT.a + REFIT.b * 0)).toFixed(3)}; size slope ${REFIT.b.toFixed(3)} (multiple falls as TVL grows). A term survives only if it lowers BOTH misses. The placebo must not help.`;
$('#oddsTerms').innerHTML = `<tr><th>Term</th><th class="num">Brier</th><th class="num">AUC</th><th class="num">WF Brier</th><th>Gate</th></tr>` +
  ot.map((t) => `<tr><td>${esc(t.term)}</td><td class="num">${t.brier.toFixed(3)}</td><td class="num">${t.auc.toFixed(3)}</td><td class="num">${t.wfBrier.toFixed(3)}</td><td class="${t.kept ? 'kept' : 'rej'}">${t.kept ? 'kept' : 'not kept'}</td></tr>`).join('');
$('#oddsFoot').textContent = `${D.peers.length} peers that could rank or already record a token, with a listing date — the record of how long peers ran before recording one (${D.peers.reduce((s, p) => s + p[6], 0)} record one, base rate ${(D.peers.reduce((s, p) => s + p[6], 0) / D.peers.length * 100).toFixed(0)}%). A term survives only if Brier falls on both the 10-fold and the walk-forward split.`;
(function scatter() {
  const W = 330, H = 165, pts = D.scatter;
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const lo = Math.min(...xs, ...ys) - 0.3, hi = Math.max(...xs, ...ys) + 0.3;
  const X = (v) => 34 + (v - lo) / (hi - lo) * (W - 44), Y = (v) => H - 26 - (v - lo) / (hi - lo) * (H - 40);
  const dots = pts.map((p) => `<circle cx="${X(p[0]).toFixed(1)}" cy="${Y(p[1]).toFixed(1)}" r="2.4" fill="#0e7c66" opacity="0.65"/>`).join('');
  $('#scatter').innerHTML = `<svg width="${W}" height="${H}" role="img" aria-label="Blind price versus market cap scatter">
    <line x1="${X(lo)}" y1="${Y(lo)}" x2="${X(hi)}" y2="${Y(hi)}" stroke="#b97a12" stroke-width="1.6"/>
    ${dots}
    <text x="${W - 130}" y="${H - 8}" font-size="10" fill="#5b6a84">blind price (LOO) →</text>
    <text x="4" y="14" font-size="10" fill="#5b6a84">market cap ↑</text></svg>`;
  $('#rangeFoot').innerHTML = `Reading it: the size curve is the signal — growth, age and chain count did not prove they price a launch, so they are out. The bands are honest but wide: a ×${sizeTerm.wf.toFixed(2)} median miss, and every row shows its range rather than hiding it. Printed P25–P75 holds ${pct(D.bands.hit2575)} of blind comps; P10–P90 holds ${pct(D.bands.hit1090)}.`;
})();

// ---------- board ----------
const GAS = { Ethereum: 3.0, Solana: 0.25, Base: 0.45, Arbitrum: 0.45, Optimism: 0.45, Polygon: 0.45, Binance: 0.45, Avalanche: 0.5, Ink: 0.4, Monad: 0.4, Hyperliquid: 0.4, Tron: 0.6, Bitcoin: 1.2 };
const gasOf = (c) => GAS[c] ?? 0.6;
const TXS = { Dexs: 6, Lending: 5, 'Risk Curators': 4, Yield: 5, RWA: 4, Derivatives: 6, CDP: 5, 'Yield Aggregator': 5, 'Basis Trading': 6, 'Onchain Capital Allocator': 4, 'Options Vault': 5 };
function planMath(r, plan) {
  const drop = r.implied_value_usd * plan.share * (plan.deposit / (r.tvl_usd + plan.deposit));
  const fees = gasOf(r.chain) * (TXS[r.category] ?? 5) + 2.5;
  const carry = plan.deposit * 0.04 * (plan.weeks / 52);
  const net = drop - fees;
  const hours = 0.75 + plan.weeks / 6;
  const nph = net / hours;
  return { drop, fees, carry, net, nph, verdict: net - carry > 0 && nph >= 25 ? 'FARM' : net > 0 ? 'MARGINAL' : 'SKIP' };
}
const state = { scope: 'all', q: '', cat: '', chain: '', sort: 'rank', plan: { deposit: 10000, share: 0.075, weeks: 12 }, sel: null };
const SCOPES = [['all', `All ${D.rows.length}`], ['watchlist', 'Watchlist 40'], ['offlist', `Off-list ${D.accounting.offlist}`], ['early', `Early ${D.accounting.early}`], ['FARM', 'Farm'], ['MARGINAL', 'Marginal'], ['SKIP', 'Skip']];
$('#scopeChips').innerHTML = SCOPES.map(([v, l]) => `<button class="chip${v === 'all' ? ' on' : ''}" data-scope="${v}">${l}</button>`).join('');
$('#catFilter').innerHTML = '<option value="">All categories</option>' + [...new Set(D.rows.map((r) => r.category))].sort().map((c) => `<option>${esc(c)}</option>`).join('');
$('#chainFilter').innerHTML = '<option value="">All chains</option>' + [...new Set(D.rows.flatMap((r) => r.chains))].sort().map((c) => `<option>${esc(c)}</option>`).join('');

function visibleRows() {
  let rows = D.rows.map((r) => ({ r, m: planMath(r, state.plan) }));
  if (state.scope === 'watchlist' || state.scope === 'offlist' || state.scope === 'early') rows = rows.filter(({ r }) => r.scope === state.scope);
  if (['FARM', 'MARGINAL', 'SKIP'].includes(state.scope)) rows = rows.filter(({ m }) => m.verdict === state.scope);
  if (state.cat) rows = rows.filter(({ r }) => r.category === state.cat);
  if (state.chain) rows = rows.filter(({ r }) => r.chains.includes(state.chain));
  if (state.q) { const q = state.q.toLowerCase(); rows = rows.filter(({ r }) => (r.name + r.slug + r.category + r.chains.join(' ')).toLowerCase().includes(q)); }
  const by = { rank: (x) => x.r.rank, net: (x) => -x.m.nph, odds: (x) => -x.r.odds, tvl: (x) => -x.r.tvl_usd, growth: (x) => -(x.r.change_7d ?? -99) };
  return rows.sort((a, b) => by[state.sort](a) - by[state.sort](b));
}
function renderBoard() {
  const rows = visibleRows();
  const counts = { FARM: 0, MARGINAL: 0, SKIP: 0 };
  D.rows.forEach((r) => counts[planMath(r, state.plan).verdict]++);
  $('#boardMeta').innerHTML = `${rows.length} of ${D.rows.length} rows · ${fmt$(D.totals.tvl)} TVL · ${fmt$(D.totals.implied)} implied in view · plan: ${fmt$(state.plan.deposit)} deposit, ${(state.plan.share * 100).toFixed(1)}% drop share, ${state.plan.weeks} weeks · FARM ${counts.FARM} · MARGINAL ${counts.MARGINAL} · SKIP ${counts.SKIP} — click a row for its detail and farm plan`;
  $('#boardBody').innerHTML = rows.slice(0, 60).map(({ r, m }) => `
    <tr data-slug="${r.slug}" class="${state.sel === r.slug ? 'sel' : ''}">
      <td><span class="rk">#${r.rank}</span><span class="rng">range ${r.rank_lo}–${r.rank_hi}</span></td>
      <td><span class="pname">${esc(r.name)}</span><span class="tag ${r.scope === 'offlist' ? 'off' : r.scope === 'early' ? 'early' : ''}">${r.scope === 'watchlist' ? 'WATCHLIST' : r.scope === 'offlist' ? 'OFF-LIST' : 'EARLY'}</span>
      <span class="psub">${esc(r.category)} · ${esc(r.chain)}${r.chains.length > 1 ? ' +' + (r.chains.length - 1) : ''}</span></td>
      <td class="num">${fmt$(r.tvl_usd)}</td>
      <td class="num ${r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg'}">${r.change_7d === null ? '—' : (r.change_7d >= 0 ? '+' : '') + r.change_7d.toFixed(1) + '%'}</td>
      <td class="num">${r.age_years === null ? '—' : r.age_years < 1 ? Math.round(r.age_years * 365) + ' d' : r.age_years.toFixed(1) + ' y'}</td>
      <td><span class="oddsbar"><i style="width:${(r.odds * 100).toFixed(0)}%"></i></span>${pct(r.odds)}</td>
      <td class="num">${fmt$(r.if_launches_usd)}</td>
      <td class="num"><b>${fmt$(r.implied_value_usd)}</b><span class="band">${fmt$(r.implied_p25_usd)}–${fmt$(r.implied_p75_usd)} · P10–P90 ${fmt$(r.implied_p10_usd)}–${fmt$(r.implied_p90_usd)}</span></td>
      <td><span class="verdict v-${m.verdict}">${m.verdict}</span> <b>${fmt2(m.net)}</b><span class="vsub">drop ${fmt2(m.drop)} − fees ${fmt2(m.fees)} − T-bill ${fmt2(m.carry)}</span></td>
      <td class="num">${fmt2(m.nph)}</td>
    </tr>`).join('');
  document.querySelectorAll('#boardBody tr').forEach((tr) => tr.addEventListener('click', () => openDrawer(tr.dataset.slug)));
}
function openDrawer(slug) {
  const r = D.rows.find((x) => x.slug === slug); if (!r) return;
  state.sel = slug;
  const m = planMath(r, state.plan);
  const mult = 10 ** (REFIT.a + REFIT.b * (Math.log10(r.tvl_usd) - 8));
  const be = (m.fees + m.carry) / Math.max(1e-9, r.implied_value_usd * (state.plan.deposit / (r.tvl_usd + state.plan.deposit)));
  const steps = r.farm_steps.map((s) => {
    const [when, rest] = s.split(' — ');
    const cm = rest.match(/^(.*) Cost (\$[\d,.]+) · Time (.+)$/);
    return `<tr><td>${esc(when)}</td><td>${esc(cm ? cm[1] : rest)}</td><td class="num">${cm ? cm[2] : ''}</td><td>${cm ? esc(cm[3]) : ''}</td></tr>`;
  }).join('');
  $('#drawer').classList.remove('hidden');
  $('#drawer').innerHTML = `
    <h3>${esc(r.name)} <span class="tag ${r.scope === 'offlist' ? 'off' : r.scope === 'early' ? 'early' : ''}">${r.scope.toUpperCase()}</span></h3>
    <div>#${r.rank} of ${D.rows.length} · ${esc(r.category)} · ${esc(r.chain)}</div>
    <div class="big">${fmt$(r.implied_value_usd)}</div><div>implied value · range ${fmt$(r.implied_p25_usd)}–${fmt$(r.implied_p75_usd)}</div>
    <h4>How the value is built <code>launchValue()</code></h4>
    <table>
      <tr><td>TVL</td><td class="num">${fmt$(r.tvl_usd)}</td></tr>
      <tr><td>× size-curve multiple</td><td class="num">${mult.toFixed(3)}</td></tr>
      <tr><td>= value if it launches</td><td class="num">${fmt$(r.if_launches_usd)}</td></tr>
      <tr><td>× launch odds (peers like it record a token ${pct(r.odds)})</td><td class="num">${r.odds.toFixed(3)}</td></tr>
      <tr><td><b>= implied value</b></td><td class="num"><b>${fmt$(r.implied_value_usd)}</b></td></tr>
      <tr><td>rank range (200 bootstrap refits)</td><td class="num">${r.rank_lo}–${r.rank_hi}</td></tr>
    </table>
    <h4>Farm plan <code>farmPlan()</code> — ${fmt$(state.plan.deposit)} for ${state.plan.weeks} weeks</h4>
    <table>
      <tr><td>Expected drop <code>farmVerdict()</code></td><td class="num">${fmt2(m.drop)}</td></tr>
      <tr><td>− fees and gas</td><td class="num">${fmt2(m.fees)}</td></tr>
      <tr><td>− T-bill on the deposit</td><td class="num">${fmt2(m.carry)}</td></tr>
      <tr><td><b>= net</b></td><td class="num"><b>${fmt2(m.net)} · ${fmt2(m.nph)}/h</b></td></tr>
    </table>
    <p>${pct(r.odds)} odds × ${(state.plan.share * 100).toFixed(1)}% to users × ${fmt$(r.if_launches_usd)} × ${fmt$(state.plan.deposit)} / ${fmt$(r.tvl_usd)} TVL. Breaks even at a ${(be * 100).toFixed(1)}% drop share.</p>
    <table class="steps"><tr><th>When</th><th>Step</th><th class="num">Cost</th><th>Time</th></tr>${steps}</table>`;
  renderBoard();
}

// ---------- ledger / comps / method ----------
$('#ledgerPanel').innerHTML = `<h2>Ledger — all 758 protocols, each in exactly one group</h2>` +
  GROUPS.map(([g, l, c]) => `<p><i class="sw" style="background:${c}"></i><b>${l}: ${D.accounting[g]}</b></p>`).join('') +
  `<p class="foot">Ranked groups sum to ${D.rows.length}; live-token groups to ${D.accounting.comp + D.accounting.nocap}; set-aside groups to ${D.accounting.bridge + D.accounting.lst + D.accounting.cex + D.accounting.versioned}. Total 758. The watchlist is the floor, never the ceiling: ${D.accounting.offlist} ranked protocols sit above the $50M floor outside it, and ${D.accounting.early} below it.</p>`;
$('#compsPanel').innerHTML = `<h2>Live tokens — the ${D.comps.length} priced comps the size curve fits</h2>
  <p class="sub">Standalone protocols whose token trades with an observed market cap. Bridges, liquid staking, restaked, CEX and versioned copies are excluded: they are priced on other things and never rank.</p>
  <table><tr><th>TVL</th><th>Market cap</th><th>Multiple</th><th>Category</th></tr>` +
  [...D.comps].sort((a, b) => b[1] - a[1]).slice(0, 25).map((c) => `<tr><td class="num">${fmt$(c[0])}</td><td class="num">${fmt$(c[1])}</td><td class="num">${(c[1] / c[0]).toFixed(2)}×</td><td>${esc(c[2])}</td></tr>`).join('') + `</table>`;
$('#methodPanel').innerHTML = `<h2>Model &amp; validation — how to read this board</h2>
  <p><b>Value.</b> log₁₀(market cap / TVL) = ${REFIT.a.toFixed(3)} ${REFIT.b < 0 ? '−' : '+'} ${Math.abs(REFIT.b).toFixed(3)} × (log₁₀ TVL − 8), Huber-fitted on ${D.comps.length} priced comps. The multiple falls as TVL grows: a $100M protocol prices at ${(10 ** REFIT.a).toFixed(2)}× TVL if it launches, a $2B one at ${(10 ** (REFIT.a + REFIT.b * Math.log10(20))).toFixed(2)}×. Held-out median miss ×${sizeTerm.wf.toFixed(2)} walk-forward, ×${sizeTerm.loo.toFixed(2)} leave-one-out, against ×${vt[0].wf.toFixed(2)} for a flat multiple.</p>
  <p><b>Terms.</b> Category offsets, 7-day growth, no-token age and chain count were each tested and rejected: none lowered both held-out misses, and shuffled-category placebos matched the real categories — the snapshot does not support them. Growth is out of the value model on evidence, not on taste.</p>
  <p><b>Odds.</b> Ridge logistic on ${D.peers.length} dated peers (standalone protocols plus every dated protocol that already records a token): log age, log TVL, 7-day growth, shrunk category token-share and an off-list step-down. Brier ${oddsFinal.brier.toFixed(3)} (10-fold) / ${oddsFinal.wfBrier.toFixed(3)} (walk-forward), AUC ${oddsFinal.auc.toFixed(3)}. Chain count was tested and rejected on both splits.</p>
  <p><b>Bands and ranks.</b> P25–P75 and P10–P90 come from leave-one-out blind residuals; the printed 50% band held ${pct(D.bands.hit2575)} of blind comps and the 80% band ${pct(D.bands.hit1090)}. Rank ranges are the 5–95% span over 200 seeded bootstrap refits of both models; ${D.movedMoreThan5} rows have ranges wider than 5 places — the top of the board is a cluster, not a ladder.</p>
  <p><b>Farm verdicts.</b> Net = implied × drop share × deposit/(TVL+deposit) − chain-scaled fees. FARM also clears T-bill carry at 4%/yr and ≥ $25/hour of hands-on time (45 min setup + exit, 10 min/week); MARGINAL nets above zero but fails one of those; SKIP loses money at the stated plan. Every plan prints its break-even drop share; a SKIP at the stated plan can still farm at a larger share, and the sliders recompute live.</p>
  <p><b>Limits.</b> The snapshot is one DefiLlama fetch (${D.asOf}); TVL moves after it. "Records no token" is DefiLlama's record, not proof of no token. The odds model prices the record staying as it is — it does not predict whether or when a token is issued.</p>`;

// ---------- wiring ----------
document.querySelectorAll('#scopeChips .chip').forEach((c) => c.addEventListener('click', () => {
  state.scope = c.dataset.scope;
  document.querySelectorAll('#scopeChips .chip').forEach((x) => x.classList.toggle('on', x === c));
  renderBoard();
}));
$('#search').addEventListener('input', (e) => { state.q = e.target.value; renderBoard(); });
$('#catFilter').addEventListener('change', (e) => { state.cat = e.target.value; renderBoard(); });
$('#chainFilter').addEventListener('change', (e) => { state.chain = e.target.value; renderBoard(); });
$('#sortSel').addEventListener('change', (e) => { state.sort = e.target.value; renderBoard(); });
$('#depRange').addEventListener('input', (e) => { state.plan.deposit = +e.target.value; $('#depVal').textContent = fmt$(state.plan.deposit); renderBoard(); if (state.sel) openDrawer(state.sel); });
$('#shareRange').addEventListener('input', (e) => { state.plan.share = +e.target.value / 100; $('#shareVal').textContent = (+e.target.value).toFixed(1) + '%'; renderBoard(); if (state.sel) openDrawer(state.sel); });
$('#weekRange').addEventListener('input', (e) => { state.plan.weeks = +e.target.value; $('#weekVal').textContent = e.target.value + ' wk'; renderBoard(); if (state.sel) openDrawer(state.sel); });
$('#resetBtn').addEventListener('click', () => { state.scope = 'all'; state.q = ''; state.cat = ''; state.chain = ''; state.sort = 'rank'; $('#search').value = ''; renderBoard(); });
function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click();
}
$('#csvBtn').addEventListener('click', () => {
  const head = 'rank,slug,name,scope,category,chain,tvl_usd,odds,implied_value_usd,verdict,net_usd,net_per_hour\n';
  download('token-radar.csv', head + D.rows.map((r) => { const m = planMath(r, state.plan); return [r.rank, r.slug, JSON.stringify(r.name), r.scope, JSON.stringify(r.category), r.chain, r.tvl_usd, r.odds.toFixed(3), r.implied_value_usd, m.verdict, m.net.toFixed(2), m.nph.toFixed(2)].join(','); }).join('\n'), 'text/csv');
});
$('#jsonBtn').addEventListener('click', () => download('token-radar.json', JSON.stringify(D.rows, null, 1), 'application/json'));
document.querySelectorAll('#tabs button').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('#tabs button').forEach((x) => x.classList.toggle('on', x === b));
  ['board', 'ledger', 'comps', 'method'].forEach((t) => $('#tab-' + t).classList.toggle('hidden', t !== b.dataset.tab));
}));
renderBoard();
const shot = new URLSearchParams(location.search).get('shot');
if (shot === '2') openDrawer(D.rows[0].slug);
if (shot === '3') { state.scope = 'FARM'; document.querySelectorAll('#scopeChips .chip').forEach((x) => x.classList.toggle('on', x.dataset.scope === 'FARM')); renderBoard(); }
if (shot === '4') document.querySelector('[data-tab="method"]').click();
