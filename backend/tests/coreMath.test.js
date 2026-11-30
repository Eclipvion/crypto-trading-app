const test = require('node:test');
const assert = require('node:assert/strict');
const ta = require('../src/shared/taEngine.mjs');
const filters = require('../src/shared/exchangeFilters.mjs');

test('calcSMA and calcEMA match exact reference math and return null on insufficient candles', () => {
  const vals = [10, 11, 12, 13, 14, 15, 16];
  const sma5 = ta.calcSMA(vals, 5);
  assert.equal(sma5[3], null);
  assert.equal(sma5[4], 12);
  assert.equal(sma5[6], 14);

  const ema5 = ta.calcEMA(vals, 5);
  assert.equal(ema5[3], null);
  assert.equal(ema5[4], 12); // Seed SMA = 12
  // k = 2/(5+1) = 1/3 -> 15*(1/3) + 12*(2/3) = 13
  assert.ok(Math.abs(ema5[5] - 13) < 1e-9);
  // next: 16*(1/3) + 13*(2/3) = 14
  assert.ok(Math.abs(ema5[6] - 14) < 1e-9);
});

test('calcRSI matches Wilder classical 14-period test vector', () => {
  // Classic Wilder 14-period RSI textbook prices
  const closes = [
    44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.10, 45.42, 45.84, 46.08,
    45.89, 46.03, 45.61, 46.28, 46.28, 46.00, 46.03, 46.41, 46.22, 45.64,
  ];
  const rsi = ta.calcRSI(closes, 14);
  assert.equal(rsi[13], null);
  // Textbook Wilder RSI[14] ~ 70.46 / 70.53 depending on rounding of input table
  assert.ok(rsi[14] > 70.4 && rsi[14] < 70.6, `Expected ~70.46, got ${rsi[14]}`);
  assert.ok(rsi[19] > 57.8 && rsi[19] < 58.1, `Expected ~57.97, got ${rsi[19]}`);
});

test('calcATR, calcADX, calcSuperTrend, calcIchimoku, and analyzeCandles handle 500 candles accurately', () => {
  const candles = [];
  let price = 100;
  for (let i = 0; i < 520; i++) {
    const drift = i < 260 ? 0.35 : i < 380 ? -0.25 : 0.45;
    const open = price;
    const close = price + drift + (i % 3 === 0 ? 0.2 : -0.1);
    const high = Math.max(open, close) + 0.8;
    const low = Math.min(open, close) - 0.6;
    candles.push({
      time: 1700000000 + i * 3600,
      open,
      high,
      low,
      close,
      volume: 1000 + (i % 15) * 120,
    });
    price = close;
  }

  const full = ta.analyzeCandles(candles, true);
  assert.equal(full.candleCount, 520);
  assert.equal(full.isLiveIncomplete, true);
  assert.ok(full.ema200 !== null && full.sma200 !== null);
  assert.ok(full.rsi14 > 50 && full.rsi14 <= 100);
  assert.ok(full.atr14 > 0);
  assert.ok(full.adx14.adx > 20, `Expected trending ADX > 20, got ${full.adx14.adx}`);
  assert.equal(full.supertrend.direction, 1);
  assert.ok(full.ichimoku.tenkan !== null && full.ichimoku.senkouB !== null);
  assert.equal(full.confluence.state, 'Bullish');
  assert.equal(full.series.heikinAshi.length, 520);

  // Insufficient history check (< 200 candles -> ema200 MUST be null, never invented)
  const shortSnap = ta.analyzeCandles(candles.slice(0, 50), false);
  assert.equal(shortSnap.ema200, null);
  assert.equal(shortSnap.sma200, null);
  assert.ok(shortSnap.ema21 !== null);
});

test('exchangeFilters enforces tickSize, stepSize, minNotional, and paper PnL/liquidation math', () => {
  assert.equal(filters.roundPrice(95123.4567, '0.10'), 95123.5);
  assert.equal(filters.roundPrice(0.0000123456, '0.00000001'), 0.00001235);
  assert.equal(filters.roundQuantity(1.234567, '0.001'), 1.234);

  const tooSmall = filters.validateOrderFilters(50000, 0.00005, {
    tickSize: '0.01',
    stepSize: '0.00001',
    minQty: '0.00001',
    minNotional: '5',
  });
  assert.equal(tooSmall.valid, false);

  const okOrder = filters.validateOrderFilters(50000, 0.01, {
    tickSize: '0.01',
    stepSize: '0.001',
    minQty: '0.001',
    minNotional: '5',
  });
  assert.equal(okOrder.valid, true);
  assert.equal(okOrder.notional, 500);

  const pos = filters.calculatePaperPositionMetrics({
    side: 'long',
    marketType: 'futures',
    entryPrice: 100,
    markPrice: 110,
    quantity: 10,
    leverage: 10,
  });
  assert.equal(pos.notional, 1000);
  assert.equal(pos.margin, 100);
  assert.equal(pos.unrealizedPnl, 100);
  assert.equal(pos.roePct, 100);
  assert.ok(pos.liquidationPrice > 90 && pos.liquidationPrice < 91);
});
