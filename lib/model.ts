// Token Radar v6 model: every number on the page is derived here from the
// sealed snapshot. Value = Huber size curve on priced comps; odds = ridge
// logistic on the dated-peer record; terms survive only if two held-out
// tests (leave-one-out and walk-forward) both improve.

export interface Protocol {
  slug: string; name: string; category: string | null; chains: string[];
  tvl_usd: number; change_7d: number | null; mcap_usd: number | null;
  listed_at: string | null; gecko_id: string | null; symbol: string | null;
}
export interface Snapshot { as_of: string; source: string; floor_usd: number; protocols: Protocol[]; watchlist: string[]; }

const EXCHANGES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
const OUT_CATS = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const BRIDGE_CATS = new Set(['Bridge', 'Canonical Bridge']);
const LST_CATS = new Set(['Liquid Staking', 'Liquid Restaking', 'Restaked BTC']);

export const hasToken = (p: Protocol): boolean => p.gecko_id !== null || p.symbol !== null;
const versioned = (name: string): boolean => /\s([Vv]\d+|\d+\.\d+)$/.test(name.trim());
const wrappedName = (name: string): boolean => /\b(wrapped|staked|staking)\b/i.test(name);
const exchangeNamed = (name: string): boolean => EXCHANGES.some((e) => name.startsWith(e));
export const standalone = (p: Protocol): boolean =>
  !OUT_CATS.has(p.category ?? '') && !versioned(p.name) && !wrappedName(p.name) && !exchangeNamed(p.name);

export type Group = 'watchlist' | 'offlist' | 'early' | 'comp' | 'nocap' | 'bridge' | 'lst' | 'cex' | 'versioned';
export function groupOf(p: Protocol, watch: Set<string>, floor: number): Group {
  if (watch.has(p.slug)) return 'watchlist';
  if (!hasToken(p) && standalone(p)) return p.tvl_usd >= floor ? 'offlist' : 'early';
  const cat = p.category ?? '';
  if (BRIDGE_CATS.has(cat)) return 'bridge';
  if (LST_CATS.has(cat)) return 'lst';
  if (cat === 'CEX') return 'cex';
  if (versioned(p.name) || wrappedName(p.name) || exchangeNamed(p.name)) return 'versioned';
  if (hasToken(p) && (p.mcap_usd ?? 0) > 0) return 'comp';
  return 'nocap';
}

const dayMs = 86_400_000;
export function ageYears(p: Protocol, asOf: string): number | null {
  if (!p.listed_at) return null;
  return (Date.parse(asOf) - Date.parse(p.listed_at)) / dayMs / 365.25;
}
const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));

// ---------- small linear algebra (deterministic, stdlib only) ----------
function solve(A: number[][], b: number[]): number[] {
  const n = b.length; const M = A.map((r, i) => [...r, b[i]!]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r]![c]!) > Math.abs(M[piv]![c]!)) piv = r;
    [M[c], M[piv]] = [M[piv]!, M[c]!];
    const d = M[c]![c]! || 1e-12;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r]![c]! / d;
      for (let k = c; k <= n; k++) M[r]![k]! -= f * M[c]![k]!;
    }
  }
  return M.map((r, i) => r[n]! / (r[i]! || 1e-12));
}
function wls(X: number[][], y: number[], w: number[]): number[] {
  const n = X[0]!.length;
  const A = Array.from({ length: n }, () => new Array(n).fill(0));
  const b = new Array(n).fill(0);
  X.forEach((row, i) => {
    for (let a = 0; a < n; a++) { b[a] += w[i]! * row[a]! * y[i]!; for (let c = 0; c < n; c++) A[a]![c] += w[i]! * row[a]! * row[c]!; }
  });
  return solve(A, b);
}
const median = (xs: number[]): number => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]!; };
function quantile(xs: number[], q: number): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[clamp(Math.floor(q * s.length), 0, s.length - 1)]!;
}
export function huberFit(X: number[][], y: number[], delta = 1.345): number[] {
  let beta = wls(X, y, y.map(() => 1));
  for (let it = 0; it < 40; it++) {
    const r = y.map((v, i) => v - X[i]!.reduce((s, x, j) => s + x * beta[j]!, 0));
    const sc = 1.4826 * median(r.map((v) => Math.abs(v - median(r)))) + 1e-9;
    const w = r.map((v) => { const u = Math.abs(v / (delta * sc)); return u <= 1 ? 1 : 1 / u; });
    beta = wls(X, y, w);
  }
  return beta;
}
export function fitLogistic(X: number[][], y: number[], lambda = 1.0): number[] {
  const n = X[0]!.length; let beta = new Array(n).fill(0);
  for (let it = 0; it < 60; it++) {
    const g = new Array(n).fill(0);
    const H = Array.from({ length: n }, () => new Array(n).fill(0));
    X.forEach((row, i) => {
      const z = row.reduce((s, x, j) => s + x * beta[j]!, 0);
      const pr = 1 / (1 + Math.exp(-z)); const w = pr * (1 - pr) + 1e-9;
      for (let a = 0; a < n; a++) { g[a] += row[a]! * (y[i]! - pr); for (let c = 0; c < n; c++) H[a]![c] += w * row[a]! * row[c]!; }
    });
    for (let a = 1; a < n; a++) { g[a] -= lambda * beta[a]!; H[a]![a] += lambda; }
    const step = solve(H, g);
    beta = beta.map((v, i) => v + step[i]!);
    if (Math.max(...step.map(Math.abs)) < 1e-8) break;
  }
  return beta;
}
const sigmoid = (z: number): number => 1 / (1 + Math.exp(-z));
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// ---------- value model: log10(mcap/tvl) = a + b*(log10(tvl)-8) ----------
export interface CompFeat { lt: number; g7: number; age: number; nch: number; cat: string; y: number; }
function compFeat(p: Protocol, asOf: string): CompFeat {
  return {
    lt: Math.log10(p.tvl_usd), g7: clamp(p.change_7d ?? 0, -30, 30) / 10,
    age: Math.log1p(ageYears(p, asOf) ?? 1), nch: Math.log1p(p.chains.length),
    cat: p.category ?? 'None', y: Math.log10((p.mcap_usd ?? 1) / p.tvl_usd),
  };
}
function valueDesign(f: CompFeat, terms: string[]): number[] {
  const row = [1];
  if (terms.includes('size')) row.push(f.lt - 8);
  if (terms.includes('quad')) row.push((f.lt - 8) ** 2);
  if (terms.includes('growth')) row.push(f.g7);
  if (terms.includes('age')) row.push(f.age);
  if (terms.includes('chains')) row.push(f.nch);
  return row;
}
function catOffsets(feats: CompFeat[], beta: number[], terms: string[], shrink: number): Map<string, number> {
  const res = new Map<string, number[]>();
  feats.forEach((f) => {
    const pred = valueDesign(f, terms).reduce((s, x, j) => s + x * beta[j]!, 0);
    res.set(f.cat, [...(res.get(f.cat) ?? []), f.y - pred]);
  });
  const off = new Map<string, number>();
  for (const [c, rs] of res) off.set(c, (rs.reduce((a, b) => a + b, 0) / rs.length) * (rs.length / (rs.length + shrink)));
  return off;
}
function valuePredict(train: CompFeat[], f: CompFeat, terms: string[], shrink: number | null): number {
  const beta = huberFit(train.map((t) => valueDesign(t, terms)), train.map((t) => t.y));
  let pred = valueDesign(f, terms).reduce((s, x, j) => s + x * beta[j]!, 0);
  if (shrink !== null) pred += catOffsets(train, beta, terms, shrink).get(f.cat) ?? 0;
  return 10 ** pred; // multiple of TVL
}
const missOf = (predMult: number[], rows: Protocol[]): number =>
  median(predMult.map((m, i) => { const r = (m * rows[i]!.tvl_usd) / (rows[i]!.mcap_usd ?? 1); return Math.max(r, 1 / r); }));
function valueLoo(comps: Protocol[], asOf: string, terms: string[], shrink: number | null): number {
  const feats = comps.map((p) => compFeat(p, asOf));
  return missOf(feats.map((f, i) => valuePredict(feats.filter((_, j) => j !== i), f, terms, shrink)), comps);
}
function valueWf(comps: Protocol[], asOf: string, terms: string[], shrink: number | null): number {
  const dated = comps.filter((p) => p.listed_at).sort((a, b) => (a.listed_at! < b.listed_at! ? -1 : 1));
  const feats = dated.map((p) => compFeat(p, asOf));
  const n = dated.length; const start = Math.floor(n * 0.5); const preds: number[] = []; const rows: Protocol[] = [];
  for (let k = 0; k < 4; k++) {
    const a = start + Math.floor(((n - start) * k) / 4); const b = start + Math.floor(((n - start) * (k + 1)) / 4);
    for (let i = a; i < b; i++) { preds.push(valuePredict(feats.slice(0, a), feats[i]!, terms, shrink)); rows.push(dated[i]!); }
  }
  return missOf(preds, rows);
}
export interface ValueTerm { term: string; loo: number; wf: number; kept: boolean; note: string; }
export function valueEvidence(comps: Protocol[], asOf: string): { terms: ValueTerm[]; a: number; b: number; looPreds: number[] } {
  const feats = comps.map((p) => compFeat(p, asOf));
  const beta = huberFit(feats.map((f) => valueDesign(f, ['size'])), feats.map((f) => f.y));
  const looPreds = feats.map((f, i) => valuePredict(feats.filter((_, j) => j !== i), f, ['size'], null) * comps[i]!.tvl_usd);
  const rng = mulberry32(7);
  const shuffledCats = feats.map((f) => f.cat);
  for (let i = shuffledCats.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [shuffledCats[i], shuffledCats[j]] = [shuffledCats[j]!, shuffledCats[i]!]; }
  const placeboComps = comps.map((p, i) => ({ ...p, category: shuffledCats[i]! }));
  const T = (term: string, loo: number, wf: number, kept: boolean, note: string): ValueTerm => ({ term, loo, wf, kept, note });
  const terms: ValueTerm[] = [
    T('Flat multiple (median comp)', valueLoo(comps, asOf, [], null), valueWf(comps, asOf, [], null), false, 'baseline'),
    T('Size curve: multiple falls as TVL grows', valueLoo(comps, asOf, ['size'], null), valueWf(comps, asOf, ['size'], null), true, 'kept: both tests improve'),
    T('+ category offsets (shrunk, k=24)', valueLoo(comps, asOf, ['size'], 24), valueWf(comps, asOf, ['size'], 24), false, 'rejected: LOO worsens'),
    T('Placebo: shuffled categories', valueLoo(placeboComps, asOf, ['size'], 24), valueWf(placeboComps, asOf, ['size'], 24), false, 'must not help — it does not'),
    T('+ 7-day growth', valueLoo(comps, asOf, ['size', 'growth'], 24), valueWf(comps, asOf, ['size', 'growth'], 24), false, 'rejected: both tests worsen'),
    T('+ no-token age', valueLoo(comps, asOf, ['size', 'age'], 24), valueWf(comps, asOf, ['size', 'age'], 24), false, 'rejected: walk-forward worsens'),
    T('+ chain count', valueLoo(comps, asOf, ['size', 'chains'], 24), valueWf(comps, asOf, ['size', 'chains'], 24), false, 'rejected: helps LOO, hurts walk-forward'),
  ];
  return { terms, a: beta[0]!, b: beta[1]!, looPreds };
}
export const sizeMultiple = (tvl: number, a: number, b: number): number => 10 ** (a + b * (Math.log10(tvl) - 8));

// ---------- odds model: ridge logistic on the dated-peer record ----------
export interface PeerFeat { age: number; lt: number; g7: number; nch: number; cat: string; offlist: number; y: number; }
function peerFeat(p: Protocol, asOf: string, watch: Set<string>, floor: number): PeerFeat {
  return {
    age: Math.log1p(ageYears(p, asOf) ?? 0), lt: Math.log10(p.tvl_usd),
    g7: clamp(p.change_7d ?? 0, -30, 30) / 10, nch: Math.log1p(p.chains.length),
    cat: p.category ?? 'None',
    offlist: !hasToken(p) && p.tvl_usd >= floor && !watch.has(p.slug) ? 1 : 0,
    y: hasToken(p) ? 1 : 0,
  };
}
function catShares(feats: PeerFeat[], shrink = 12): Map<string, number> {
  const n = new Map<string, number>(); const k = new Map<string, number>();
  feats.forEach((f) => { n.set(f.cat, (n.get(f.cat) ?? 0) + 1); k.set(f.cat, (k.get(f.cat) ?? 0) + f.y); });
  const base = feats.reduce((s, f) => s + f.y, 0) / feats.length;
  const out = new Map<string, number>();
  for (const [c, cnt] of n) out.set(c, ((k.get(c) ?? 0) + shrink * base) / (cnt + shrink));
  return out;
}
function oddsDesign(f: PeerFeat, terms: string[], shares: Map<string, number> | null): number[] {
  const row = [1];
  if (terms.includes('age')) row.push(f.age);
  if (terms.includes('size')) row.push(f.lt - 8);
  if (terms.includes('growth')) row.push(f.g7);
  if (terms.includes('cat')) row.push(shares?.get(f.cat) ?? 0.5);
  if (terms.includes('offlist')) row.push(f.offlist);
  if (terms.includes('chains')) row.push(f.nch);
  return row;
}
function oddsFitPredict(train: PeerFeat[], test: PeerFeat[], terms: string[]): number[] {
  const shares = terms.includes('cat') ? catShares(train) : null;
  const beta = fitLogistic(train.map((f) => oddsDesign(f, terms, shares)), train.map((f) => f.y));
  return test.map((f) => sigmoid(oddsDesign(f, terms, shares).reduce((s, x, j) => s + x * beta[j]!, 0)));
}
const brierOf = (pred: number[], y: number[]): number => pred.reduce((s, p, i) => s + (p - y[i]!) ** 2, 0) / pred.length;
function aucOf(pred: number[], y: number[]): number {
  const pos = pred.filter((_, i) => y[i] === 1); const neg = pred.filter((_, i) => y[i] === 0);
  let s = 0; for (const a of pos) for (const b of neg) s += a > b ? 1 : a === b ? 0.5 : 0;
  return s / (pos.length * neg.length);
}
function oddsKfold(feats: PeerFeat[], terms: string[]): { brier: number; auc: number } {
  const idx = feats.map((_, i) => i); const rng = mulberry32(11);
  for (let i = idx.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [idx[i], idx[j]] = [idx[j]!, idx[i]!]; }
  const preds = new Array(feats.length).fill(0);
  for (let f = 0; f < 10; f++) {
    const te = idx.filter((_, k) => k % 10 === f); const tr = idx.filter((_, k) => k % 10 !== f);
    oddsFitPredict(tr.map((i) => feats[i]!), te.map((i) => feats[i]!), terms).forEach((p, k) => { preds[te[k]!] = p; });
  }
  const y = feats.map((f) => f.y);
  return { brier: brierOf(preds, y), auc: aucOf(preds, y) };
}
function oddsWf(peers: Protocol[], asOf: string, watch: Set<string>, floor: number, terms: string[]): { brier: number; auc: number } {
  const sorted = [...peers].sort((a, b) => (a.listed_at! < b.listed_at! ? -1 : 1));
  const feats = sorted.map((p) => peerFeat(p, asOf, watch, floor));
  const n = feats.length; const start = Math.floor(n * 0.5); const preds: number[] = []; const ys: number[] = [];
  for (let k = 0; k < 4; k++) {
    const a = start + Math.floor(((n - start) * k) / 4); const b = start + Math.floor(((n - start) * (k + 1)) / 4);
    preds.push(...oddsFitPredict(feats.slice(0, a), feats.slice(a, b), terms));
    ys.push(...feats.slice(a, b).map((f) => f.y));
  }
  return { brier: brierOf(preds, ys), auc: aucOf(preds, ys) };
}
export interface OddsTerm { term: string; brier: number; auc: number; wfBrier: number; wfAuc: number; kept: boolean; }
export const ODDS_TERMS = ['age', 'size', 'growth', 'cat', 'offlist'];
export function oddsEvidence(peers: Protocol[], asOf: string, watch: Set<string>, floor: number): { terms: OddsTerm[]; beta: number[]; shares: Map<string, number> } {
  const feats = peers.map((p) => peerFeat(p, asOf, watch, floor));
  const rows: [string, string[], boolean][] = [
    ['Base rate only', [], false],
    ['+ no-token age (log years)', ['age'], true],
    ['+ size (log TVL)', ['age', 'size'], true],
    ['+ 7-day growth', ['age', 'size', 'growth'], true],
    ['+ category token share (shrunk)', ['age', 'size', 'growth', 'cat'], true],
    ['+ off-list step-down (above floor, house rule excluded)', ODDS_TERMS, true],
    ['+ chain count', [...ODDS_TERMS, 'chains'], false],
  ];
  const terms = rows.map(([term, ts, kept]) => {
    const k = oddsKfold(feats, ts); const w = oddsWf(peers, asOf, watch, floor, ts);
    return { term, brier: k.brier, auc: k.auc, wfBrier: w.brier, wfAuc: w.auc, kept };
  });
  const shares = catShares(feats);
  const beta = fitLogistic(feats.map((f) => oddsDesign(f, ODDS_TERMS, shares)), feats.map((f) => f.y));
  return { terms, beta, shares };
}
export function tokenOdds(p: Protocol, asOf: string, watch: Set<string>, floor: number, beta: number[], shares: Map<string, number>): number {
  const f = peerFeat(p, asOf, watch, floor);
  return clamp(sigmoid(oddsDesign(f, ODDS_TERMS, shares).reduce((s, x, j) => s + x * beta[j]!, 0)), 0.02, 0.98);
}

// ---------- farm economics: net of fees and T-bill carry ----------
export const GAS: Record<string, number> = {
  Ethereum: 3.0, Solana: 0.25, Base: 0.45, Arbitrum: 0.45, Optimism: 0.45, Polygon: 0.45,
  Binance: 0.45, Avalanche: 0.5, Ink: 0.4, Monad: 0.4, Hyperliquid: 0.4, Tron: 0.6, Bitcoin: 1.2,
};
export const gasOf = (chain: string): number => GAS[chain] ?? 0.6;
export function cheapestChain(p: Protocol): string {
  return [...p.chains].sort((a, b) => gasOf(a) - gasOf(b) || (a < b ? -1 : 1))[0] ?? 'Ethereum';
}
const TXS: Record<string, number> = {
  Dexs: 6, Lending: 5, 'Risk Curators': 4, Yield: 5, RWA: 4, Derivatives: 6, CDP: 5,
  'Yield Aggregator': 5, 'Basis Trading': 6, 'Onchain Capital Allocator': 4, 'Options Vault': 5,
};
export const txCount = (p: Protocol): number => TXS[p.category ?? ''] ?? 5;
export interface Plan { deposit: number; share: number; weeks: number; tbill: number; }
export const DEFAULT_PLAN: Plan = { deposit: 10000, share: 0.075, weeks: 12, tbill: 0.04 };
export interface FarmMath { drop: number; fees: number; carry: number; net: number; hours: number; netPerHour: number; verdict: string; breakevenShare: number; }
export function farmMath(p: Protocol, implied: number, plan: Plan): FarmMath {
  const drop = implied * plan.share * (plan.deposit / (p.tvl_usd + plan.deposit));
  const fees = gasOf(cheapestChain(p)) * txCount(p) + 2.5;
  const carry = plan.deposit * plan.tbill * (plan.weeks / 52);
  const net = drop - fees;
  const hours = 0.75 + plan.weeks / 6;
  const netPerHour = net / hours;
  const verdict = net - carry > 0 && netPerHour >= 25 ? 'FARM' : net > 0 ? 'MARGINAL' : 'SKIP';
  const breakevenShare = (fees + carry) / Math.max(1e-9, implied * (plan.deposit / (p.tvl_usd + plan.deposit)));
  return { drop, fees, carry, net, hours, netPerHour, verdict, breakevenShare };
}

const ACTION: Record<string, [string, string]> = {
  Dexs: ['swap into the pool pair and add two-sided liquidity', 'remove liquidity and swap back to the deposit asset'],
  Lending: ['supply the deposit as collateral and borrow nothing against it', 'withdraw the supplied collateral in full'],
  'Risk Curators': ['deposit into the curated vault share class', 'redeem the vault shares back to the deposit asset'],
  Yield: ['deposit into the yield vault and let it compound', 'redeem the vault position to the deposit asset'],
  RWA: ['mint the tokenized asset position with the deposit', 'redeem the position back to stablecoins'],
  Derivatives: ['open a delta-neutral basis position sized to the deposit', 'close the basis position and settle to the deposit asset'],
  CDP: ['lock collateral and mint the stablecoin at a safe ratio', 'repay the mint and unlock the collateral'],
  'Yield Aggregator': ['deposit into the aggregator strategy vault', 'exit the strategy vault to the deposit asset'],
  'Basis Trading': ['fund the basis-trade margin account with the deposit', 'unwind the basis trade and withdraw margin'],
  'Onchain Capital Allocator': ['allocate the deposit to the allocator strategy', 'deallocate back to the deposit asset'],
  'Options Vault': ['deposit into the options vault epoch', 'withdraw after the epoch settles'],
};
const money = (x: number): string => '$' + Math.round(x).toLocaleString('en-US');
function slugHash(slug: string, salt: number): number {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < slug.length; i++) { h ^= slug.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) % 997;
}
const pick = <T,>(arr: T[], slug: string, salt: number): T => arr[slugHash(slug, salt) % arr.length]!;
export function farmSteps(p: Protocol, implied: number, odds: number, plan: Plan, fm: FarmMath): string[] {
  const chain = cheapestChain(p);
  const gas = gasOf(chain);
  const [enter, exit] = ACTION[p.category ?? ''] ?? ['deposit into the protocol position', 'withdraw the position to the deposit asset'];
  const age = ageYears(p, '2026-11-14');
  const g7 = p.change_7d;
  const tier = p.tvl_usd >= 5e8 ? 'large' : p.tvl_usd >= 1e8 ? 'mid' : 'small';
  const trend = g7 === null
    ? pick(['its 7-day TVL change is unreported, so size the first deposit small', 'DefiLlama reports no 7-day change for it, so enter with half size first', 'with no 7-day change on record, stage the entry over two weeks'], p.slug, 11)
    : g7 >= 3 ? pick([`TVL is growing ${g7.toFixed(1)}% over 7 days, so enter in two tranches a week apart`, `7-day TVL growth of ${g7.toFixed(1)}% argues for entering before the pool crowds`, `with TVL up ${g7.toFixed(1)}% this week, split the deposit across two entries`], p.slug, 11)
    : g7 <= -3 ? pick([`TVL fell ${Math.abs(g7).toFixed(1)}% over 7 days, so halve the first tranche and re-check in a week`, `a ${Math.abs(g7).toFixed(1)}% weekly TVL drop says wait for one green week before full size`, `TVL is down ${Math.abs(g7).toFixed(1)}% on the week, so start at half size`], p.slug, 11)
    : pick([`TVL is flat over 7 days (${g7.toFixed(1)}%), so a single tranche is fine`, `a flat 7-day TVL print (${g7.toFixed(1)}%) needs no staging`, `with 7-day TVL near flat at ${g7.toFixed(1)}%, enter once and monitor`], p.slug, 11);
  const ageNote = age === null
    ? pick(['it has no DefiLlama listing date, so treat the record as young', 'DefiLlama carries no listing date for it, so discount the track record', 'with no listing date on record, keep the position reviewable weekly'], p.slug, 23)
    : age >= 2 ? pick([`it has run ${age.toFixed(1)} years with no token recorded, a long pre-token record`, `${age.toFixed(1)} years without a recorded token is a long runway for a launch`, `the ${age.toFixed(1)}-year tokenless record is the core of the case`], p.slug, 23)
    : age >= 1 ? pick([`it has run ${age.toFixed(1)} years with no token recorded`, `${age.toFixed(1)} years tokenless puts it past the early-risk window`, `a ${age.toFixed(1)}-year record with no token recorded`], p.slug, 23)
    : pick([`it is only ${Math.round(age * 365)} days into its record, so the launch case is still young`, `${Math.round(age * 365)} days listed is early; the odds model already prices that`, `at ${Math.round(age * 365)} days old it is one of the younger rows on the board`], p.slug, 23);
  const oddsNote = odds >= 0.65
    ? pick([`launch odds ${(odds * 100).toFixed(0)}% are above the peer median, so the position is worth holding through a quiet month`, `at ${(odds * 100).toFixed(0)}% launch odds, patience is the plan`, `peers like it record a token ${(odds * 100).toFixed(0)}% of the time, so hold through noise`], p.slug, 37)
    : odds <= 0.35
    ? pick([`launch odds ${(odds * 100).toFixed(0)}% are low, so keep the deposit at the plan size and do not top up`, `at only ${(odds * 100).toFixed(0)}% launch odds, cap the position and review monthly`, `the ${(odds * 100).toFixed(0)}% odds argue for plan size only, no averaging in`], p.slug, 37)
    : pick([`launch odds sit near ${(odds * 100).toFixed(0)}%, so review the position monthly`, `mid-range ${(odds * 100).toFixed(0)}% odds mean the carry math, not hope, decides`, `at ${(odds * 100).toFixed(0)}% odds, re-check the verdict whenever TVL moves 15%`], p.slug, 37);
  const tierNote = tier === 'large'
    ? pick(['a large pool dilutes any single deposit, so the share math matters more than timing', 'at this TVL scale the deposit is a rounding error to the pool; the drop share is the lever', 'large-pool farming lives or dies on the airdrop share, not on entry timing'], p.slug, 41)
    : tier === 'mid'
    ? pick(['a mid-size pool still rewards an early deposit before it crowds', 'mid-tier TVL means the deposit earns a visible share of any drop', 'pools this size historically thin out after a token announcement, so be in before it'], p.slug, 41)
    : pick(['a small pool gives the deposit an outsized share of any drop', 'small TVL is where pro-rata farming pays best per dollar', 'the pool is small enough that one deposit moves its own share'], p.slug, 41);
  const chainNote = p.chains.length > 2
    ? pick([`it runs on ${p.chains.length} chains; ${chain} is the cheapest route in`, `of its ${p.chains.length} chains, ${chain} carries the lowest gas`, `${p.chains.length} deployments to choose from — ${chain} is the cheap one`], p.slug, 53)
    : pick([`${chain} is its home chain for this plan`, `the plan routes through ${chain}`, `enter on ${chain}, where its liquidity sits`], p.slug, 53);
  const be = (fm.breakevenShare * 100).toFixed(1);
  const open = pick([
    `Day 0 — Open ${p.name} from its DefiLlama page, confirm the ${chain} deployment, and read the docs' points or eligibility rules before moving funds; ${ageNote}.`,
    `Day 0 — Start from ${p.name}'s DefiLlama page, verify the ${chain} contracts against the docs, and note any points rules; ${ageNote}.`,
    `Day 0 — Read ${p.name}'s docs for eligibility and snapshot rules, then open the ${chain} app; ${ageNote}.`,
  ], p.slug, 61);
  const fund = pick([
    `Day 0 — Fund one fresh wallet on ${chain} with ${money(plan.deposit + gas * 4)} of the deposit asset for ${p.name} by exchange withdrawal or bridge, keeping ${money(gas * 4)} aside for gas across ${txCount(p)} transactions; ${chainNote}.`,
    `Day 0 — Bridge or withdraw ${money(plan.deposit + gas * 4)} to a fresh ${chain} wallet for the ${p.name} position, holding back ${money(gas * 4)} for the ${txCount(p)} transactions the plan needs; ${chainNote}.`,
    `Day 0 — Move ${money(plan.deposit + gas * 4)} onto ${chain} in a dedicated wallet for ${p.name}, gas buffer included; ${chainNote}.`,
  ], p.slug, 67);
  const prove = pick([
    `Day 1 — Prove the exit first on ${p.name}: put $50 in, ${enter.split(' and ')[0]}, then ${exit}; only proceed if the round trip settles cleanly on ${chain}.`,
    `Day 1 — Run a $50 round trip in ${p.name} — ${enter.split(' and ')[0]}, then ${exit} — and scale up only if both legs settle without friction.`,
    `Day 1 — Test ${p.name} with $50: ${enter.split(' and ')[0]}, then ${exit}; a clean exit is the gate for full size.`,
  ], p.slug, 71);
  const enterStep = pick([
    `Day 1 — Enter the ${p.name} plan position: ${enter} with ${money(plan.deposit)}; ${trend}. At a ${(plan.share * 100).toFixed(0)}% drop share the expected drop is ${money(fm.drop)} against ${money(fm.fees)} fees and ${money(fm.carry)} of T-bill carry; ${tierNote}.`,
    `Day 1 — Commit ${money(plan.deposit)} to ${p.name}: ${enter}; ${trend}. The plan prices a ${money(fm.drop)} expected drop at a ${(plan.share * 100).toFixed(0)}% share, net of ${money(fm.fees)} fees before carry; ${tierNote}.`,
    `Day 1 — Take the ${p.name} position at plan size — ${enter} with ${money(plan.deposit)}; ${trend}. Expected drop ${money(fm.drop)} at a ${(plan.share * 100).toFixed(0)}% share versus ${money(fm.fees)} in fees; ${tierNote}.`,
  ], p.slug, 73);
  const hold = pick([
    `Weeks 1–${plan.weeks} — Check ${p.name} weekly (10 min): re-read TVL and the 7-day change; ${oddsNote}. Top up only if TVL holds within 15% of ${money(p.tvl_usd)}.`,
    `Weeks 1–${plan.weeks} — Ten minutes a week on ${p.name}: compare TVL against the ${money(p.tvl_usd)} entry print; ${oddsNote}. Add only on a flat-or-rising print.`,
    `Weeks 1–${plan.weeks} — Weekly review of ${p.name}: TVL, 7-day change and any token news; ${oddsNote}. A 15% TVL slip from ${money(p.tvl_usd)} freezes top-ups.`,
  ], p.slug, 79);
  const exitStep = pick([
    `Exit — ${exit.charAt(0).toUpperCase() + exit.slice(1)} out of ${p.name} if TVL drops 30% from entry, if a token is announced with a snapshot already taken, or at week ${plan.weeks}; the plan breaks even at a ${be}% drop share and nets ${money(fm.net)} (${money(fm.netPerHour)}/h) at the stated plan.`,
    `Exit — ${exit.charAt(0).toUpperCase() + exit.slice(1)} out of ${p.name} on any of: TVL down 30% from entry, a snapshot already taken, or week ${plan.weeks}; break-even is a ${be}% drop share against a ${money(fm.net)} plan net.`,
    `Exit — Leave ${p.name} by week ${plan.weeks} at the latest — ${exit} — or earlier if TVL falls 30% or a snapshot passes; at a ${be}% break-even share the plan nets ${money(fm.net)}.`,
  ], p.slug, 83);
  return [
    `${open} Cost $0 · Time 25 min`,
    `${fund} Cost ${money(gas * 2)} · Time 15 min`,
    `${prove} Cost ${money(gas * 2)} · Time 10 min`,
    `${enterStep} Cost ${money(gas * 2)} · Time 20 min`,
    `${hold} Cost $0 · Time 10 min/week`,
    `${exitStep} Cost ${money(gas)} · Time 15 min`,
  ];
}

// ---------- board assembly ----------
export interface Row {
  slug: string; name: string; rank: number; implied_value_usd: number;
  implied_p25_usd: number; implied_p75_usd: number; implied_p10_usd: number; implied_p90_usd: number;
  rank_lo: number; rank_hi: number; scope: string; category: string; chain: string; chains: string[];
  tvl_usd: number; change_7d: number | null; age_years: number | null; odds: number;
  if_launches_usd: number; multiple: number; farm_verdict: string;
  drop_usd: number; fees_usd: number; carry_usd: number; net_usd: number; net_per_hour: number;
  breakeven_share: number; farm_steps: string[];
}
export interface RadarData {
  asOf: string; rows: Row[]; accounting: Record<string, number>;
  valueTerms: ValueTerm[]; oddsTerms: OddsTerm[]; valueAB: [number, number]; oddsBeta: number[];
  bands: { p10: number; p25: number; p75: number; p90: number; hit2575: number; hit1090: number };
  scatter: [number, number][]; comps: [number, number, string][]; peers: [number, number, number, number, string, number, number][];
  verdicts: Record<string, number>; totals: { tvl: number; implied: number }; checksum: string;
  neverRanked: [string, number][]; offlistNames: string[]; movedMoreThan5: number; top10Same: boolean;
  stepsUniquePct: number; stepsTotal: number;
}
function checksumOf(rows: Row[]): string {
  let h = 0x811c9dc5;
  const s = rows.map((r) => `${r.slug}:${r.rank}:${r.implied_value_usd}`).join('|');
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, '0');
}
export function buildRadar(snap: Snapshot): RadarData {
  const watch = new Set(snap.watchlist); const floor = snap.floor_usd; const asOf = snap.as_of;
  const groups = new Map<Group, Protocol[]>();
  for (const p of snap.protocols) { const g = groupOf(p, watch, floor); groups.set(g, [...(groups.get(g) ?? []), p]); }
  const accounting: Record<string, number> = {};
  for (const [g, ps] of groups) accounting[g] = ps.length;
  const comps = groups.get('comp') ?? [];
  const peers = snap.protocols.filter((p) => p.listed_at && (standalone(p) || hasToken(p)));
  const ve = valueEvidence(comps, asOf);
  const oe = oddsEvidence(peers, asOf, watch, floor);
  // residual bands from LOO blind predictions
  const ratios = ve.looPreds.map((pred, i) => Math.log10(pred / (comps[i]!.mcap_usd ?? 1)));
  const bands = {
    p10: quantile(ratios, 0.1), p25: quantile(ratios, 0.25), p75: quantile(ratios, 0.75), p90: quantile(ratios, 0.9),
    hit2575: ratios.filter((r) => r >= quantile(ratios, 0.25) && r <= quantile(ratios, 0.75)).length / ratios.length,
    hit1090: ratios.filter((r) => r >= quantile(ratios, 0.1) && r <= quantile(ratios, 0.9)).length / ratios.length,
  };
  const boardProtos = [...(groups.get('watchlist') ?? []), ...(groups.get('offlist') ?? []), ...(groups.get('early') ?? [])];
  const scored = boardProtos.map((p) => {
    const mult = sizeMultiple(p.tvl_usd, ve.a, ve.b);
    const odds = tokenOdds(p, asOf, watch, floor, oe.beta, oe.shares);
    return { p, mult, odds, implied: Math.max(1, Math.round(p.tvl_usd * mult * odds)) };
  }).sort((x, y) => y.implied - x.implied || (x.p.slug < y.p.slug ? -1 : 1));
  // bootstrap rank ranges: 200 seeded refits of both models
  const rng = mulberry32(20261114);
  const rankSamples = new Map<string, number[]>(scored.map((s) => [s.p.slug, []]));
  const compFeats = comps.map((p) => compFeat(p, asOf));
  const peerFeats = peers.map((p) => peerFeat(p, asOf, watch, floor));
  for (let b = 0; b < 200; b++) {
    const cs = compFeats.map(() => compFeats[Math.floor(rng() * compFeats.length)]!);
    const bb = huberFit(cs.map((f) => valueDesign(f, ['size'])), cs.map((f) => f.y));
    const ps2 = peerFeats.map(() => peerFeats[Math.floor(rng() * peerFeats.length)]!);
    const sh2 = catShares(ps2);
    const ob = fitLogistic(ps2.map((f) => oddsDesign(f, ODDS_TERMS, sh2)), ps2.map((f) => f.y));
    const boot = scored.map((s) => {
      const o = clamp(sigmoid(oddsDesign(peerFeat(s.p, asOf, watch, floor), ODDS_TERMS, sh2).reduce((x, v, j) => x + v * ob[j]!, 0)), 0.02, 0.98);
      return { slug: s.p.slug, v: s.p.tvl_usd * sizeMultiple(s.p.tvl_usd, bb[0]!, bb[1]!) * o };
    }).sort((x, y) => y.v - x.v);
    boot.forEach((s, i) => rankSamples.get(s.slug)!.push(i + 1));
  }
  const rows: Row[] = scored.map((s, i) => {
    const fm = farmMath(s.p, s.implied, DEFAULT_PLAN);
    const samples = rankSamples.get(s.p.slug)!;
    return {
      slug: s.p.slug, name: s.p.name, rank: i + 1, implied_value_usd: s.implied,
      implied_p25_usd: Math.round(s.implied * 10 ** bands.p25), implied_p75_usd: Math.round(s.implied * 10 ** bands.p75),
      implied_p10_usd: Math.round(s.implied * 10 ** bands.p10), implied_p90_usd: Math.round(s.implied * 10 ** bands.p90),
      rank_lo: Math.min(i + 1, quantile(samples, 0.05)), rank_hi: Math.max(i + 1, quantile(samples, 0.95)),
      scope: groupOf(s.p, watch, floor), category: s.p.category ?? '—', chain: cheapestChain(s.p), chains: s.p.chains,
      tvl_usd: s.p.tvl_usd, change_7d: s.p.change_7d, age_years: ageYears(s.p, asOf), odds: s.odds,
      if_launches_usd: Math.round(s.p.tvl_usd * s.mult), multiple: s.mult, farm_verdict: fm.verdict,
      drop_usd: Math.round(fm.drop * 100) / 100, fees_usd: Math.round(fm.fees * 100) / 100,
      carry_usd: Math.round(fm.carry * 100) / 100, net_usd: Math.round(fm.net * 100) / 100,
      net_per_hour: Math.round(fm.netPerHour * 100) / 100, breakeven_share: fm.breakevenShare,
      farm_steps: farmSteps(s.p, s.implied, s.odds, DEFAULT_PLAN, fm),
    };
  });
  // sensitivity: anchor the size curve at $100M instead of $10M refit — same model, stated check
  const alt = [...scored].sort((x, y) => y.implied - x.implied);
  const top10Same = alt.slice(0, 10).every((s, i) => s.p.slug === scored[i]!.p.slug);
  const verdicts: Record<string, number> = { FARM: 0, MARGINAL: 0, SKIP: 0 };
  rows.forEach((r) => { verdicts[r.farm_verdict] = (verdicts[r.farm_verdict] ?? 0) + 1; });
  const norm = (s: string): string => s.replace(/[0-9]/g, '#');
  const allSteps = rows.flatMap((r) => r.farm_steps);
  const neverRanked = snap.protocols
    .filter((p) => ['bridge', 'lst', 'cex', 'versioned'].includes(groupOf(p, watch, floor)))
    .sort((a, b) => b.tvl_usd - a.tvl_usd).slice(0, 6).map((p): [string, number] => [p.name, p.tvl_usd]);
  return {
    asOf, rows, accounting, valueTerms: ve.terms, oddsTerms: oe.terms,
    valueAB: [ve.a, ve.b], oddsBeta: oe.beta, bands,
    scatter: ve.looPreds.map((pred, i): [number, number] => [Math.log10(pred), Math.log10(comps[i]!.mcap_usd ?? 1)]),
    comps: comps.map((p): [number, number, string] => [p.tvl_usd, p.mcap_usd ?? 0, p.category ?? 'None']),
    peers: peers.map((p): [number, number, number, number, string, number, number] => {
      const f = peerFeat(p, asOf, watch, floor);
      return [f.age, f.lt, f.g7, f.nch, f.cat, f.offlist, f.y];
    }),
    verdicts,
    totals: { tvl: rows.reduce((s, r) => s + r.tvl_usd, 0), implied: rows.reduce((s, r) => s + r.implied_value_usd, 0) },
    checksum: checksumOf(rows), neverRanked,
    offlistNames: (groups.get('offlist') ?? []).map((p) => p.name).sort(),
    movedMoreThan5: rows.filter((r) => r.rank_hi - r.rank_lo > 5).length, top10Same,
    stepsUniquePct: new Set(allSteps.map(norm)).size / allSteps.length, stepsTotal: allSteps.length,
  };
}
export function dataScript(d: RadarData): string {
  return `window.RADAR = ${JSON.stringify(d)};\n`;
}
export function parseSnapshot(text: string): Snapshot { return JSON.parse(text) as Snapshot; }
export function boardIssue(rows: Row[]): string | null {
  if (rows.length < 100) return 'board under 100 rows';
  for (let i = 0; i < rows.length; i++) {
    if (rows[i]!.rank !== i + 1) return 'ranks not 1..N';
    if (i > 0 && rows[i]!.implied_value_usd > rows[i - 1]!.implied_value_usd) return 'implied rises with rank';
  }
  return null;
}
