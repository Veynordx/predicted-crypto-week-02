// Veynord Crypto Momentum — conservative crypto perp momentum bot for
// make.fun predicted-crypto-week-02 on predicted.gg (paper only).
//
// Strategy in one line: follow the sign of 72-hour momentum on BTC/ETH/SOL
// perpetuals, sized small enough that a bad day cannot sink the MPPM(gamma=10)
// score, and staged across sessions so the >=10 tagged-fill gate is met by
// pacing rather than churn. See STRATEGY.md for the full reasoning.
//
// Safety rails baked in (not env-tunable upward):
//   - gross target <= 15% of equity, per symbol <= 5%
//   - flat when |72h momentum| < 1% (weak signal = no trade)
//   - each session moves at most 34% of the distance to target
//   - equity at/below 99.2% of starting cash => flatten and halt
//   - auto-flatten from 2027-01-04T20:30Z, ahead of the 21:54Z deadline
//   - live mode refuses to run without a final MF_COMMIT8 plus explicit
//     MF_CLAIMED=1 / MF_SUBMITTED=1 verification flags
//   - every order intent is appended to order-intents.jsonl BEFORE the POST;
//     a timeout/5xx is UNKNOWN and reconciled against GET /v1/orders before
//     anything else is sent; HTTP 429 is a hard stop, never retried
//   - crypto purity: only the three *-PERP.HYPERLIQUID symbols below, always
//     asset_class "crypto"; any foreign position aborts the session
//
// Prices come from Kraken's public API (no key): hourly OHLC for momentum and
// the ticker mid as an independent sanity cross-check. predicted.gg serves
// no quotes. A stale, missing, or disagreeing price aborts the session
// instead of trading on bad data. There is no fallback/default price.
//
// Usage:
//   node bot.mjs            dry-run: fresh prices + planned orders, no orders
//   node bot.mjs --live     live paper session (needs CT_API_KEY + gates)
//   FLATTEN=1 node bot.mjs --live   close everything

import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ASSET_CLASS = 'crypto';
export const GROSS_CAP = 0.15;
export const PER_SYMBOL_CAP = 0.05;
export const FLAT_BAND = 0.01;
export const FULL_SIGNAL = 0.05;
export const STAGE_FRAC = 0.34;
export const MIN_ORDER_USD = 120;
export const STOP_EQUITY_FRAC = 0.992;
export const FLATTEN_AFTER = Date.parse('2027-01-04T20:30:00Z');
export const DEADLINE = Date.parse('2027-01-04T21:54:00Z');
const LEDGER = join(dirname(fileURLToPath(import.meta.url)), 'order-intents.jsonl');

// coin -> predicted.gg perp symbol, Kraken pair, broad sanity band, qty dp.
export const MARKETS = [
  { coin: 'BTC', symbol: 'BTC-PERP.HYPERLIQUID', kraken: 'XBTUSD', lo: 1000, hi: 500000, qtyDp: 4 },
  { coin: 'ETH', symbol: 'ETH-PERP.HYPERLIQUID', kraken: 'ETHUSD', lo: 50, hi: 50000, qtyDp: 4 },
  { coin: 'SOL', symbol: 'SOL-PERP.HYPERLIQUID', kraken: 'SOLUSD', lo: 1, hi: 5000, qtyDp: 2 },
];
const ALLOWED = new Set(MARKETS.map((m) => m.symbol));

export function parseNumber(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

/** Signed target weight for one symbol from its 72h momentum. */
export function targetWeight(m72) {
  if (!Number.isFinite(m72) || Math.abs(m72) < FLAT_BAND) return 0;
  const scaled = PER_SYMBOL_CAP * Math.min(1, Math.abs(m72) / FULL_SIGNAL);
  return Math.sign(m72) * scaled;
}

export function sanityPrice(market, price, tickerMid, lastCandleMs, nowMs) {
  if (!Number.isFinite(price) || price < market.lo || price > market.hi) {
    throw new Error(`${market.coin} price ${price} outside sanity band`);
  }
  if (!Number.isFinite(tickerMid) || Math.abs(price / tickerMid - 1) > 0.02) {
    throw new Error(`${market.coin} OHLC/ticker disagree: ${price} vs ${tickerMid}`);
  }
  if (nowMs - lastCandleMs > 2 * 3600e3 || lastCandleMs - nowMs > 3600e3) {
    throw new Error(`${market.coin} candle stale: ${new Date(lastCandleMs).toISOString()}`);
  }
  return true;
}

/**
 * Plan this session's staged orders.
 * positions: Map symbol -> signed qty. prices: Map symbol -> {price, m72}.
 * Returns [{symbol, side, notionalUsd, qtyText|null, targetWeight, m72}].
 */
export function planOrders({ equity, positions, prices, flatten = false }) {
  if (!(equity > 0)) throw new Error(`bad equity ${equity}`);
  const targets = MARKETS.map((m) => {
    const info = prices.get(m.symbol);
    if (!info) throw new Error(`missing price for ${m.symbol}`);
    const weight = flatten ? 0 : targetWeight(info.m72);
    return { market: m, info, weight, targetUsd: weight * equity };
  });
  const gross = targets.reduce((s, t) => s + Math.abs(t.targetUsd), 0);
  if (gross > GROSS_CAP * equity + 1e-6) {
    throw new Error(`gross target ${gross} exceeds cap ${GROSS_CAP * equity}`);
  }
  const orders = [];
  for (const { market, info, weight, targetUsd } of targets) {
    const qty = positions.get(market.symbol) ?? 0;
    const currentUsd = qty * info.price;
    const delta = targetUsd - currentUsd;
    const staged = flatten ? -currentUsd : delta * STAGE_FRAC;
    if (flatten ? Math.abs(currentUsd) < 10 : Math.abs(staged) < MIN_ORDER_USD) continue;
    const side = staged > 0 ? 'buy' : 'sell';
    let qtyText = null;
    if (side === 'sell') {
      const raw = Math.abs(staged) / info.price;
      const floored = Math.floor(raw * 10 ** market.qtyDp) / 10 ** market.qtyDp;
      if (!(floored > 0)) continue;
      qtyText = floored.toFixed(market.qtyDp);
    }
    orders.push({
      symbol: market.symbol,
      side,
      notionalUsd: Math.abs(staged),
      qtyText,
      targetWeight: weight,
      m72: info.m72,
      currentUsd,
      targetUsd,
    });
  }
  return orders;
}

export function buildOrderRequest(plan, tag) {
  if (!ALLOWED.has(plan.symbol)) throw new Error(`purity: refusing ${plan.symbol}`);
  const body = {
    client_order_id: tag,
    symbol: plan.symbol,
    asset_class: ASSET_CLASS,
    side: plan.side,
    type: 'market',
    time_in_force: 'gtc',
  };
  if (plan.side === 'buy') body.notional = plan.notionalUsd.toFixed(2);
  else body.qty = plan.qtyText;
  return body;
}

/** Next tag counter: never reuse, from ledger + server orders. */
export function nextTagN(commit8, ledgerText, serverOrders) {
  let max = 0;
  const re = new RegExp(`mf1\\.${commit8}\\.(\\d+)`, 'g');
  for (const match of String(ledgerText ?? '').matchAll(re)) max = Math.max(max, Number(match[1]));
  for (const o of serverOrders ?? []) {
    const m = new RegExp(`^mf1\\.${commit8}\\.(\\d+)$`).exec(String(o.client_order_id ?? ''));
    if (m) max = Math.max(max, Number(m[1]));
  }
  return max + 1;
}

class HardStop extends Error {}

async function fetchJson(url, init = {}, { timeoutMs = 20000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal });
    if (res.status === 429) throw new HardStop(`429 from ${url} — hard stop, no retry`);
    const text = await res.text();
    let doc = null;
    try { doc = JSON.parse(text); } catch { /* keep null */ }
    return { status: res.status, doc, text };
  } finally {
    clearTimeout(timer);
  }
}

async function krakenPrices(nowMs) {
  const prices = new Map();
  for (const market of MARKETS) {
    const ohlc = await fetchJson(`https://api.kraken.com/0/public/OHLC?pair=${market.kraken}&interval=60`);
    if (ohlc.status !== 200 || ohlc.doc?.error?.length) throw new Error(`Kraken OHLC ${market.coin} failed`);
    const key = Object.keys(ohlc.doc.result).find((k) => k !== 'last');
    const rows = ohlc.doc.result[key];
    if (!Array.isArray(rows) || rows.length < 73) throw new Error(`Kraken OHLC ${market.coin}: ${rows?.length} candles`);
    const closes = rows.map((r) => Number(r[4]));
    const price = closes.at(-1);
    const m72 = price / closes.at(-73) - 1;
    if (!Number.isFinite(m72) || Math.abs(m72) > 0.5) throw new Error(`${market.coin} m72 implausible ${m72}`);
    const tick = await fetchJson(`https://api.kraken.com/0/public/Ticker?pair=${market.kraken}`);
    if (tick.status !== 200 || tick.doc?.error?.length) throw new Error(`Kraken ticker ${market.coin} failed`);
    const tKey = Object.keys(tick.doc.result)[0];
    const t = tick.doc.result[tKey];
    const mid = (Number(t.a[0]) + Number(t.b[0])) / 2;
    sanityPrice(market, price, mid, Number(rows.at(-1)[0]) * 1000, nowMs);
    prices.set(market.symbol, { price, m72, tickerMid: mid });
  }
  return prices;
}

function ledgerAppend(entry) {
  appendFileSync(LEDGER, JSON.stringify({ ts: new Date().toISOString(), ...entry }) + '\n');
}

async function api(base, key, path, init = {}) {
  return fetchJson(`${base}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
  });
}

async function main() {
  const live = process.argv.includes('--live');
  const nowMs = Date.now();
  const prices = await krakenPrices(nowMs);
  const priceSummary = MARKETS.map((m) => {
    const p = prices.get(m.symbol);
    return { symbol: m.symbol, price: p.price, m72pct: +(p.m72 * 100).toFixed(3), targetWeightPct: +(targetWeight(p.m72) * 100).toFixed(3) };
  });

  if (!live) {
    const orders = planOrders({ equity: 100000, positions: new Map(), prices });
    console.log(JSON.stringify({ mode: 'dry-run', prices: priceSummary, plannedFromFlat: orders }, null, 2));
    return;
  }

  // Live gates: final commit tag + claim/submission verified by the runner.
  const commit8 = process.env.MF_COMMIT8 ?? '';
  if (!/^[0-9a-f]{8}$/.test(commit8)) throw new Error('live refused: MF_COMMIT8 (final submitted commit) missing/invalid');
  if (process.env.MF_CLAIMED !== '1') throw new Error('live refused: MF_CLAIMED=1 not set (agent claim unverified)');
  if (process.env.MF_SUBMITTED !== '1') throw new Error('live refused: MF_SUBMITTED=1 not set (entry submission unverified)');
  const key = process.env.CT_API_KEY;
  if (!key) throw new Error('live refused: CT_API_KEY missing');
  if (nowMs > DEADLINE) throw new Error('live refused: past deadline');
  const base = process.env.PREDICTED_API_URL ?? 'https://api.predicted.gg';

  const acctRes = await api(base, key, '/v1/account');
  if (acctRes.status !== 200) throw new Error(`account HTTP ${acctRes.status}`);
  const equity = parseNumber(acctRes.doc.equity);
  const starting = parseNumber(acctRes.doc.starting_cash) ?? 100000;
  if (!(equity > 0)) throw new Error('account equity unparsable');

  const posRes = await api(base, key, '/v1/positions');
  if (posRes.status !== 200) throw new Error(`positions HTTP ${posRes.status}`);
  const positions = new Map();
  for (const p of posRes.doc.items ?? []) {
    if (!ALLOWED.has(p.symbol)) throw new Error(`purity: foreign position ${p.symbol} — aborting`);
    positions.set(p.symbol, parseNumber(p.qty) ?? 0);
  }

  const flatten = process.env.FLATTEN === '1' || nowMs >= FLATTEN_AFTER || equity <= STOP_EQUITY_FRAC * starting;
  const orders = planOrders({ equity, positions, prices, flatten });
  console.log(JSON.stringify({ mode: 'live', equity, flatten, prices: priceSummary, planned: orders }, null, 2));
  if (orders.length === 0) return;

  const ordRes = await api(base, key, '/v1/orders');
  if (ordRes.status !== 200) throw new Error(`orders HTTP ${ordRes.status}`);
  const ledgerText = existsSync(LEDGER) ? readFileSync(LEDGER, 'utf8') : '';
  let n = nextTagN(commit8, ledgerText, ordRes.doc.items ?? []);

  for (const plan of orders) {
    const tag = `mf1.${commit8}.${n++}`;
    const body = buildOrderRequest(plan, tag);
    ledgerAppend({ tag, symbol: plan.symbol, side: plan.side, body, status: 'intent' });
    let res;
    try {
      res = await api(base, key, '/v1/orders', { method: 'POST', body: JSON.stringify(body) });
    } catch (err) {
      if (err instanceof HardStop) { ledgerAppend({ tag, status: 'hard-stop-429' }); throw err; }
      // UNKNOWN: the order may or may not exist. Reconcile before sending more.
      ledgerAppend({ tag, status: 'unknown', error: String(err?.message ?? err) });
      const check = await api(base, key, '/v1/orders');
      const found = (check.doc?.items ?? []).find((o) => o.client_order_id === tag);
      ledgerAppend({ tag, status: found ? 'reconciled-found' : 'reconciled-absent', orderStatus: found?.status ?? null });
      throw new Error(`order ${tag} UNKNOWN (${err?.message}); reconciled=${found ? 'found' : 'absent'}; session aborted`);
    }
    if (res.status >= 500) {
      ledgerAppend({ tag, status: 'unknown', http: res.status });
      const check = await api(base, key, '/v1/orders');
      const found = (check.doc?.items ?? []).find((o) => o.client_order_id === tag);
      ledgerAppend({ tag, status: found ? 'reconciled-found' : 'reconciled-absent', orderStatus: found?.status ?? null });
      throw new Error(`order ${tag} HTTP ${res.status} UNKNOWN; reconciled=${found ? 'found' : 'absent'}; session aborted`);
    }
    const order = res.doc?.order ?? res.doc;
    ledgerAppend({ tag, status: res.status < 300 ? 'accepted' : 'refused', http: res.status, orderStatus: order?.status ?? null, filledQty: order?.filled_qty ?? null });
    if (res.status >= 300) throw new Error(`order ${tag} refused HTTP ${res.status}: ${res.text.slice(0, 200)}`);
    console.log(`${plan.side} ${plan.symbol} tag=${tag} status=${order?.status}`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => { console.error(`bot: ${err.message}`); process.exit(1); });
}
