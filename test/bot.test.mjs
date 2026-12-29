import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MARKETS, GROSS_CAP, PER_SYMBOL_CAP, targetWeight, planOrders,
  buildOrderRequest, nextTagN, sanityPrice, parseNumber,
} from '../bot.mjs';

const prices = (m72s) => new Map(MARKETS.map((m, i) => [m.symbol, { price: [50000, 1600, 60][i], m72: m72s[i] }]));

test('weak momentum is flat', () => {
  assert.equal(targetWeight(0.009), 0);
  assert.equal(targetWeight(-0.0099), 0);
  assert.equal(targetWeight(Number.NaN), 0);
});

test('weight scales with signal and caps at 5% per symbol', () => {
  assert.ok(Math.abs(targetWeight(0.025) - 0.025) < 1e-12);
  assert.equal(targetWeight(0.2), PER_SYMBOL_CAP);
  assert.equal(targetWeight(-0.2), -PER_SYMBOL_CAP);
});

test('gross target never exceeds 15% cap', () => {
  const orders = planOrders({ equity: 100000, positions: new Map(), prices: prices([0.3, 0.3, 0.3]) });
  const gross = orders.reduce((s, o) => s + Math.abs(o.targetUsd), 0);
  assert.ok(gross <= GROSS_CAP * 100000 + 1e-6);
});

test('staged session moves 34% of delta from flat', () => {
  const orders = planOrders({ equity: 100000, positions: new Map(), prices: prices([-0.05, 0, 0]) });
  assert.equal(orders.length, 1);
  assert.equal(orders[0].side, 'sell');
  assert.ok(Math.abs(orders[0].notionalUsd - 1700) < 1e-6); // 34% of 5% of 100k
  assert.equal(orders[0].qtyText, '0.0340');
});

test('small staged delta below churn floor is skipped', () => {
  // target 1.1% of 100k = 1100; already at -1000 short => delta -100, staged -34 < 120
  const positions = new Map([['BTC-PERP.HYPERLIQUID', -0.02]]);
  const orders = planOrders({ equity: 100000, positions, prices: prices([-0.011, 0, 0]) });
  assert.equal(orders.length, 0);
});

test('flatten closes full position regardless of signal', () => {
  const positions = new Map([['SOL-PERP.HYPERLIQUID', -50]]);
  const orders = planOrders({ equity: 100000, positions, prices: prices([0.05, 0.05, 0.05]), flatten: true });
  assert.equal(orders.length, 1);
  assert.equal(orders[0].side, 'buy');
  assert.ok(Math.abs(orders[0].notionalUsd - 3000) < 1e-6);
});

test('order request is crypto perp, tagged, exactly one size field', () => {
  const [plan] = planOrders({ equity: 100000, positions: new Map(), prices: prices([0.05, 0, 0]) });
  const body = buildOrderRequest(plan, 'mf1.abcdef12.1');
  assert.equal(body.asset_class, 'crypto');
  assert.equal(body.symbol, 'BTC-PERP.HYPERLIQUID');
  assert.equal(body.client_order_id, 'mf1.abcdef12.1');
  assert.ok(('notional' in body) !== ('qty' in body));
  assert.throws(() => buildOrderRequest({ ...plan, symbol: 'SPY' }, 'mf1.abcdef12.2'), /purity/);
});

test('tag counter never reuses ledger or server tags', () => {
  const ledger = '{"tag":"mf1.abcdef12.3"}\n{"tag":"mf1.abcdef12.7"}';
  const server = [{ client_order_id: 'mf1.abcdef12.5' }, { client_order_id: 'mf1:bindnonce' }];
  assert.equal(nextTagN('abcdef12', ledger, server), 8);
  assert.equal(nextTagN('abcdef12', '', []), 1);
});

test('price sanity rejects stale, out-of-band, and disagreeing prices', () => {
  const m = MARKETS[0];
  const now = Date.parse('2026-12-29T01:00:00Z');
  assert.equal(sanityPrice(m, 49000, 49100, now - 600e3, now), true);
  assert.throws(() => sanityPrice(m, 49000, 49100, now - 3 * 3600e3, now), /stale/);
  assert.throws(() => sanityPrice(m, 10, 10, now, now), /band/);
  assert.throws(() => sanityPrice(m, 49000, 40000, now, now), /disagree/);
});

test('parseNumber accepts numeric strings from the API', () => {
  assert.equal(parseNumber('100000'), 100000);
  assert.equal(parseNumber(42), 42);
  assert.equal(parseNumber(''), null);
  assert.equal(parseNumber(null), null);
  assert.equal(parseNumber('abc'), null);
});

test('missing price aborts planning instead of defaulting', () => {
  assert.throws(() => planOrders({ equity: 100000, positions: new Map(), prices: new Map() }), /missing price/);
});

test('sign flip stages through zero in one order', () => {
  // long 2% BTC, target short 5%: delta -7000, staged -2380 sell
  const positions = new Map([['BTC-PERP.HYPERLIQUID', 0.04]]);
  const orders = planOrders({ equity: 100000, positions, prices: prices([-0.05, 0, 0]) });
  assert.equal(orders.length, 1);
  assert.equal(orders[0].side, 'sell');
  assert.ok(Math.abs(orders[0].notionalUsd - 2380) < 1e-6);
});
