const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const WebSocket = require('ws');

const { createServer } = require('../server');
const { createScreenerService } = require('../src/services/screener.service');

/**
 * Generates deterministic OHLCV candles for testing mathematical indicators.
 */
function buildTrendCandles({
  count = 220,
  startPrice = 100,
  step = 0.6,
  baseVolume = 1000,
  closedBarVolume = null,
  prevBarClose = null,
  lastBarClose = null,
  intervalSec = 3600,
} = {}) {
  const baseTime = 1700000000;
  const candles = [];
  let price = startPrice;

  for (let i = 0; i < count; i++) {
    const open = price;
    const close = Math.max(0.0001, open + step + (i % 3 === 0 ? step * 0.2 : -step * 0.05));
    const high = Math.max(open, close) + Math.abs(step) * 0.8 + price * 0.004;
    const low = Math.max(0.00005, Math.min(open, close) - Math.abs(step) * 0.8 - price * 0.004);
    candles.push({
      time: baseTime + i * intervalSec,
      open,
      high,
      low,
      close,
      volume: baseVolume,
      isClosed: i < count - 1,
    });
    price = close;
  }

  if (prevBarClose !== null && candles.length >= 2) {
    const prev = candles[candles.length - 2];
    prev.close = prevBarClose;
    prev.high = Math.max(prev.open, prev.high, prevBarClose * 1.005);
    prev.low = Math.min(prev.open, prev.low, prevBarClose * 0.995);
  }

  if (closedBarVolume !== null && candles.length >= 2) {
    candles[candles.length - 2].volume = closedBarVolume;
  }

  if (lastBarClose !== null && candles.length >= 1) {
    const last = candles[candles.length - 1];
    last.open = prevBarClose !== null ? prevBarClose : last.open;
    last.close = lastBarClose;
    last.high = Math.max(last.open, last.close) * 1.004;
    last.low = Math.min(last.open, last.close) * 0.996;
  }

  return candles;
}

function createFixtureUpstream({ tickers = [], klinesByKey = {}, klineDelayMs = 0 } = {}) {
  const bus = new EventEmitter();
  bus.activeProvider = 'binance';
  bus.tickersMap = new Map();
  bus.inflightKlines = 0;
  bus.maxObservedInflightKlines = 0;

  for (const t of tickers) {
    bus.tickersMap.set(t.symbol, t);
  }

  bus.getCachedTickers = () => Array.from(bus.tickersMap.values());
  bus.getTickers = async () => ({
    tickers: Array.from(bus.tickersMap.values()),
    source: 'binance',
    updatedAt: Date.now(),
  });
  bus.getHealth = () => ({
    ok: true,
    activeProvider: 'binance',
    upstreamState: 'LIVE',
    measuredLatencyMs: 9,
    lastUpdatedAt: Date.now(),
    cachedTickersCount: bus.tickersMap.size,
  });

  bus.getKlines = async (symbol, interval = '1h') => {
    bus.inflightKlines += 1;
    if (bus.inflightKlines > bus.maxObservedInflightKlines) {
      bus.maxObservedInflightKlines = bus.inflightKlines;
    }
    try {
      if (klineDelayMs > 0) {
        await new Promise((r) => setTimeout(r, klineDelayMs));
      }
      const normSym = String(symbol).toUpperCase();
      const candles =
        klinesByKey[`${normSym}:${interval}`] ||
        klinesByKey[normSym] ||
        buildTrendCandles({ count: 120, startPrice: 50, step: 0.15 });
      return {
        symbol: normSym,
        interval,
        candles,
        source: 'binance',
        updatedAt: Date.now(),
      };
    } finally {
      bus.inflightKlines -= 1;
    }
  };

  bus.emitTickerUpdate = (tick) => {
    const norm = String(tick.symbol).toUpperCase();
    const existing = bus.tickersMap.get(norm) || {};
    const merged = {
      ...existing,
      ...tick,
      symbol: norm,
      baseAsset: tick.baseAsset || existing.baseAsset || norm.replace(/USDT$/, ''),
      updatedAt: Date.now(),
    };
    bus.tickersMap.set(norm, merged);
    bus.emit('tickers', [merged]);
    return merged;
  };

  bus.start = async () => {};
  bus.stop = async () => {};
  return bus;
}

async function jsonReq(baseUrl, method, routePath, body, extraHeaders = {}) {
  const headers = { ...extraHeaders };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(`${baseUrl}${routePath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await res.json() : await res.text();
  return { status: res.status, headers: res.headers, data };
}

test('Top-100 Screener ranks by quoteVolume, bounds concurrency, computes real 1h change/RSI/ATR/volumeBreakout, aggregates sectors, and marks >100 as OUTSIDE_TOP_100', async () => {
  const tickers = [
    {
      symbol: 'BTCUSDT',
      baseAsset: 'BTC',
      price: 96900,
      priceChangePercent: 6.4, // 24h change deliberately different from +2.00% 1h change
      quoteVolume: 2_500_000_000,
      volume: 25800,
    },
    {
      symbol: 'ETHUSDT',
      baseAsset: 'ETH',
      price: 2800,
      priceChangePercent: -4.2,
      quoteVolume: 1_400_000_000,
      volume: 500000,
    },
    {
      symbol: 'SOLUSDT',
      baseAsset: 'SOL',
      price: 195,
      priceChangePercent: 8.5,
      quoteVolume: 950_000_000,
      volume: 4870000,
    },
    {
      symbol: 'PEPEUSDT',
      baseAsset: 'PEPE',
      price: 0.000018,
      priceChangePercent: 12.0,
      quoteVolume: 600_000_000,
      volume: 33_000_000_000_000,
    },
  ];

  // Fill ranks 5..105 so we can verify strict Top-100 boundary
  for (let i = 5; i <= 105; i++) {
    const sym = `COIN${String(i).padStart(3, '0')}USDT`;
    tickers.push({
      symbol: sym,
      baseAsset: `COIN${String(i).padStart(3, '0')}`,
      price: 10 + i * 0.1,
      priceChangePercent: 1.5,
      quoteVolume: 500_000_000 - i * 1_000_000,
      volume: 100_000,
    });
  }

  const klinesByKey = {
    // BTC prev 1h close = 95,000, live price = 96,900 => exact +2.00% 1h change
    'BTCUSDT:1h': buildTrendCandles({
      count: 120,
      startPrice: 90000,
      step: 42,
      prevBarClose: 95000,
      lastBarClose: 96900,
    }),
    // ETH strong downtrend => RSI14 < 30
    'ETHUSDT:1h': buildTrendCandles({
      count: 120,
      startPrice: 3600,
      step: -7.5,
    }),
    // SOL closed candle volume 5,000 vs 1,000 SMA20 => 5x volume breakout!
    'SOLUSDT:1h': buildTrendCandles({
      count: 120,
      startPrice: 140,
      step: 0.45,
      baseVolume: 1000,
      closedBarVolume: 5000,
      prevBarClose: 190,
      lastBarClose: 195,
    }),
  };

  const upstream = createFixtureUpstream({
    tickers: tickers.slice().reverse(), // pass unsorted to prove descending quoteVolume sort
    klinesByKey,
    klineDelayMs: 2,
  });

  const screener = createScreenerService({
    upstreamManager: upstream,
    concurrency: 3,
    cacheTtlMs: 90000,
  });

  try {
    // Immediate call returns non-blocking PENDING while background queue runs
    const initialSnap = await screener.getSnapshot();
    assert.equal(initialSnap.scopeRule, 'Top 100 USDT pairs by 24h quoteVolume');
    assert.equal(initialSnap.change1hBasis, '1h_kline_prev_close');
    assert.equal(initialSnap.count, 100);
    assert.equal(initialSnap.items[0].symbol, 'BTCUSDT');
    assert.equal(initialSnap.items[0].rank, 1);

    // Wait for bounded background enrichment to finish
    const fullSnap = await screener.getSnapshot({
      waitForIndicators: true,
      includeOutsideTop100: true,
    });

    assert.ok(
      upstream.maxObservedInflightKlines <= 3,
      `Expected bounded concurrency <= 3, got ${upstream.maxObservedInflightKlines}`
    );
    assert.equal(fullSnap.items.length, 105);
    assert.equal(fullSnap.readyCount, 100);

    const btc = fullSnap.items[0];
    assert.equal(btc.symbol, 'BTCUSDT');
    assert.equal(btc.category, 'POW');
    assert.equal(btc.inTop100, true);
    assert.equal(btc.indicatorStatus, 'READY');
    // Real 1h % change: (96900 - 95000) / 95000 * 100 = 2.0% (NOT 6.4% 24h!)
    assert.ok(Math.abs(btc.change1hPct - 2.0) < 1e-6);
    assert.ok(Number.isFinite(btc.rsi14) && btc.rsi14 > 50);
    assert.ok(Number.isFinite(btc.atrPct) && btc.atrPct > 0);

    const eth = fullSnap.items[1];
    assert.equal(eth.symbol, 'ETHUSDT');
    assert.equal(eth.category, 'L1');
    assert.ok(eth.rsi14 !== null && eth.rsi14 < 30, `Expected oversold ETH RSI < 30, got ${eth.rsi14}`);

    const sol = fullSnap.items[2];
    assert.equal(sol.symbol, 'SOLUSDT');
    assert.equal(sol.category, 'L1');
    assert.equal(sol.volumeBreakout, true);
    // Exact 20-SMA at closed bar = (19*1000 + 5000)/20 = 1200 => ratio = 5000/1200 = 4.166666...
    assert.ok(Math.abs(sol.volumeRatio - 5000 / 1200) < 1e-6);

    // Sector aggregation sorted by quoteVolume desc
    assert.ok(Array.isArray(fullSnap.sectors) && fullSnap.sectors.length >= 3);
    for (let i = 1; i < fullSnap.sectors.length; i++) {
      assert.ok(fullSnap.sectors[i - 1].quoteVolume >= fullSnap.sectors[i].quoteVolume);
    }
    const l1Sector = fullSnap.sectors.find((s) => s.sector === 'L1');
    assert.ok(l1Sector);
    assert.equal(l1Sector.count, 2);
    assert.equal(l1Sector.quoteVolume, 1_400_000_000 + 950_000_000);
    assert.ok(Number.isFinite(l1Sector.avgChange1h));

    // Items outside Top-100 (ranks 101..105) must strictly be OUTSIDE_TOP_100 with null indicators
    const outsideItems = fullSnap.items.slice(100);
    assert.equal(outsideItems.length, 5);
    for (const item of outsideItems) {
      assert.equal(item.inTop100, false);
      assert.equal(item.indicatorStatus, 'OUTSIDE_TOP_100');
      assert.equal(item.change1hPct, null);
      assert.equal(item.rsi14, null);
      assert.equal(item.atrPct, null);
      assert.equal(item.volumeBreakout, null);
    }
  } finally {
    screener.shutdown();
  }
});

test('GET /api/v1/screener/confluence/:symbol evaluates all 5 canonical timeframes with summary and educational disclaimer', async () => {
  const klinesByKey = {
    'BTCUSDT:5m': buildTrendCandles({ count: 220, startPrice: 90000, step: 30, intervalSec: 300 }),
    'BTCUSDT:15m': buildTrendCandles({ count: 220, startPrice: 88000, step: 40, intervalSec: 900 }),
    'BTCUSDT:1h': buildTrendCandles({ count: 220, startPrice: 82000, step: 65, intervalSec: 3600 }),
    'BTCUSDT:4h': buildTrendCandles({ count: 220, startPrice: 70000, step: 120, intervalSec: 14400 }),
    // 1d deliberately bearish so confluence is 4 Bullish / 1 Bearish => Strong Bullish
    'BTCUSDT:1d': buildTrendCandles({ count: 220, startPrice: 120000, step: -140, intervalSec: 86400 }),
  };

  const upstream = createFixtureUpstream({
    tickers: [{ symbol: 'BTCUSDT', baseAsset: 'BTC', price: 96500, quoteVolume: 1_800_000_000 }],
    klinesByKey,
  });

  const gateway = createServer({
    startUpstream: false,
    dbPath: ':memory:',
    upstreamManager: upstream,
  });

  const { url } = await gateway.listen(0, '127.0.0.1');

  try {
    // Pass shorthand 'btc' to verify symbol normalization -> BTCUSDT
    const res = await jsonReq(url, 'GET', '/api/v1/screener/confluence/btc');
    assert.equal(res.status, 200);
    assert.equal(res.data.ok, true);
    assert.equal(res.data.symbol, 'BTCUSDT');
    assert.equal(
      res.data.rule,
      'EMA21>EMA50, Price>EMA21, RSI14(53/47), MACD Hist, SuperTrend(10,3)'
    );
    assert.ok(res.data.disclaimer.toLowerCase().includes('not financial advice'));

    const expectedTfs = ['5m', '15m', '1h', '4h', '1d'];
    for (const tf of expectedTfs) {
      const tfEntry = res.data.timeframes[tf];
      assert.ok(tfEntry, `Missing timeframe ${tf}`);
      assert.equal(tfEntry.timeframe, tf);
      assert.equal(tfEntry.totalChecks, 5);
      assert.ok(Number.isFinite(tfEntry.rsi14));
      assert.ok(Number.isFinite(tfEntry.ema21));
      assert.ok(Number.isFinite(tfEntry.ema50));
      assert.ok(Number.isFinite(tfEntry.price));
    }

    assert.equal(res.data.summary.totalTimeframes, 5);
    assert.equal(res.data.summary.bullishTimeframes, 4);
    assert.equal(res.data.summary.bearishTimeframes, 1);
    assert.equal(res.data.summary.overallState, 'Strong Bullish');
    assert.equal(res.data.summary.label, '4/5 Bullish Confluence');

    // Also verify /api/v1/screener/snapshot HTTP route
    const snapRes = await jsonReq(url, 'GET', '/api/v1/screener/snapshot?wait=true');
    assert.equal(snapRes.status, 200);
    assert.equal(snapRes.data.ok, true);
    assert.equal(snapRes.data.items.length, 1);
    assert.equal(snapRes.data.items[0].indicatorStatus, 'READY');
  } finally {
    await gateway.close();
  }
});

test('Alerts CRUD, live price/pct + technical RSI/volume triggers, WS alerts:events broadcast, VAPID push & 410 Gone cleanup, and sync import', async () => {
  const tempVapidPath = path.resolve(
    __dirname,
    `../data/test-vapid-${Date.now()}-${Math.random().toString(16).slice(2)}.json`
  );

  const klinesByKey = {
    'ETHUSDT:1h': buildTrendCandles({
      count: 120,
      startPrice: 3600,
      step: -8,
    }),
    'SOLUSDT:1h': buildTrendCandles({
      count: 120,
      startPrice: 150,
      step: 0.4,
      baseVolume: 1000,
      closedBarVolume: 4200, // 4.2x > 2x breakout
      prevBarClose: 196,
      lastBarClose: 198,
    }),
  };

  const upstream = createFixtureUpstream({
    tickers: [
      { symbol: 'BTCUSDT', baseAsset: 'BTC', price: 95000, priceChangePercent: 1.2, quoteVolume: 2e9 },
      { symbol: 'ETHUSDT', baseAsset: 'ETH', price: 2640, priceChangePercent: -3.5, quoteVolume: 1e9 },
      { symbol: 'SOLUSDT', baseAsset: 'SOL', price: 198, priceChangePercent: 4.1, quoteVolume: 8e8 },
      { symbol: 'PEPEUSDT', baseAsset: 'PEPE', price: 0.00002, priceChangePercent: -2.0, quoteVolume: 5e8 },
    ],
    klinesByKey,
  });

  const sentPushes = [];
  const customPushSender = async (sub, payload) => {
    if (sub.endpoint.includes('stale-410')) {
      const err = new Error('Subscription expired');
      err.statusCode = 410;
      throw err;
    }
    sentPushes.push({ sub, payload: JSON.parse(payload) });
    return { statusCode: 201 };
  };

  const gateway = createServer({
    startUpstream: false,
    dbPath: ':memory:',
    vapidPath: tempVapidPath,
    sendNotification: customPushSender,
    upstreamManager: upstream,
  });

  const { url, wsUrl } = await gateway.listen(0, '127.0.0.1');
  const ws = new WebSocket(wsUrl);
  const wsAlertEvents = [];

  try {
    // 1. Verify persisted VAPID file & /api/v1/health + /api/v1/alerts/vapid-public-key
    assert.equal(fs.existsSync(tempVapidPath), true);
    const savedVapid = JSON.parse(fs.readFileSync(tempVapidPath, 'utf8'));
    assert.ok(savedVapid.publicKey && savedVapid.privateKey);

    const healthRes = await jsonReq(url, 'GET', '/api/v1/health');
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.data.vapidPublicKey, savedVapid.publicKey);
    assert.equal(healthRes.data.pushEnabled, true);

    const vapidRes = await jsonReq(url, 'GET', '/api/v1/alerts/vapid-public-key');
    assert.equal(vapidRes.status, 200);
    assert.equal(vapidRes.data.vapidPublicKey, savedVapid.publicKey);
    assert.ok(vapidRes.data.runtimeNote.includes('backend process is running'));

    // 2. Connect WS client and subscribe to alerts:events
    if (ws.readyState !== WebSocket.OPEN) {
      await new Promise((resolve, reject) => {
        ws.once('open', resolve);
        ws.once('error', reject);
      });
    }

    const subscribedAck = new Promise((resolve) => {
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'subscribed') resolve(msg);
        if (msg.type === 'alert:triggered' && msg.channel === 'alerts:events') {
          wsAlertEvents.push(msg);
        }
      });
    });
    ws.send(JSON.stringify({ op: 'subscribe', channels: ['alerts:events'] }));
    const ack = await subscribedAck;
    assert.deepEqual(ack.channels, ['alerts:events']);

    // 3. Subscribe 2 push endpoints (1 valid, 1 stale 410)
    const sub1 = await jsonReq(url, 'POST', '/api/v1/alerts/push-subscribe', {
      endpoint: 'https://push.example.test/valid-1',
      keys: { p256dh: 'BValidKey123', auth: 'AuthSecret123' },
    });
    assert.equal(sub1.status, 200);
    assert.equal(sub1.data.subscriptionCount, 1);

    const sub2 = await jsonReq(url, 'POST', '/api/v1/alerts/push-subscribe', {
      endpoint: 'https://push.example.test/stale-410',
      keys: { p256dh: 'BStaleKey456', auth: 'AuthSecret456' },
    });
    assert.equal(sub2.status, 200);
    assert.equal(sub2.data.subscriptionCount, 2);

    // 4. Alerts CRUD lifecycle
    const createBtc = await jsonReq(url, 'POST', '/api/v1/alerts', {
      symbol: 'btc',
      conditionType: 'price_above',
      threshold: 96500,
      note: 'Breakout target',
    });
    assert.equal(createBtc.status, 201);
    assert.equal(createBtc.data.alert.symbol, 'BTCUSDT');
    assert.equal(createBtc.data.alert.active, true);
    const btcAlertId = createBtc.data.alert.id;

    // PATCH threshold to 97000
    const patchBtc = await jsonReq(url, 'PATCH', `/api/v1/alerts/${btcAlertId}`, {
      threshold: 97000,
    });
    assert.equal(patchBtc.status, 200);
    assert.equal(patchBtc.data.alert.threshold, 97000);

    // Create temporary alert and DELETE it
    const tempAlert = await jsonReq(url, 'POST', '/api/v1/alerts', {
      symbol: 'BTCUSDT',
      conditionType: 'price_below',
      threshold: 80000,
    });
    assert.equal(tempAlert.status, 201);
    const delTemp = await jsonReq(url, 'DELETE', `/api/v1/alerts/${tempAlert.data.alert.id}`);
    assert.equal(delTemp.status, 200);
    assert.equal(delTemp.data.deletedId, tempAlert.data.alert.id);

    // Create pct_drop (via alias 24h_pct_below), rsi_below, and volume_breakout alerts
    const createPepe = await jsonReq(url, 'POST', '/api/v1/alerts', {
      symbol: 'PEPEUSDT',
      conditionType: '24h_pct_below',
      threshold: 8,
    });
    assert.equal(createPepe.status, 201);
    assert.equal(createPepe.data.alert.conditionType, 'pct_drop');

    const createEthRsi = await jsonReq(url, 'POST', '/api/v1/alerts', {
      symbol: 'ETHUSDT',
      conditionType: 'rsi_below',
      threshold: 30,
      timeframe: '1h',
    });
    assert.equal(createEthRsi.status, 201);

    const createSolVol = await jsonReq(url, 'POST', '/api/v1/alerts', {
      symbol: 'SOLUSDT',
      conditionType: 'vol_breakout',
      timeframe: '1h',
    });
    assert.equal(createSolVol.status, 201);
    assert.equal(createSolVol.data.alert.conditionType, 'volume_breakout');
    assert.equal(createSolVol.data.alert.threshold, 2); // default 2x

    // 5. Emit live BTC ticker crossing 97,000 -> triggers price_above, dispatches push, cleans up 410 sub!
    upstream.emitTickerUpdate({
      symbol: 'BTCUSDT',
      price: 97250,
      priceChangePercent: 3.1,
    });
    await gateway.alertPushService.flushDispatches();

    // Subsequent tick must NOT re-trigger disarmed one-shot alert
    upstream.emitTickerUpdate({
      symbol: 'BTCUSDT',
      price: 97800,
      priceChangePercent: 3.6,
    });
    await gateway.alertPushService.flushDispatches();

    assert.equal(sentPushes.length, 1);
    assert.equal(sentPushes[0].sub.endpoint, 'https://push.example.test/valid-1');
    assert.equal(sentPushes[0].payload.symbol, 'BTCUSDT');
    assert.equal(sentPushes[0].payload.conditionType, 'price_above');
    assert.equal(sentPushes[0].payload.triggerValue, 97250);

    // Verify 410 Gone subscription was automatically pruned from SQLite
    const afterBtcList = await jsonReq(url, 'GET', '/api/v1/alerts');
    assert.equal(afterBtcList.data.subscriptionCount, 1);
    const disarmedBtc = afterBtcList.data.alerts.find((a) => a.id === btcAlertId);
    assert.equal(disarmedBtc.active, false);
    assert.equal(disarmedBtc.triggeredCount, 1);
    assert.ok(disarmedBtc.lastTriggeredAt > 0);

    // 6. Trigger pct_drop + technical alerts (ETH rsi_below + SOL volume_breakout)
    upstream.tickersMap.set('PEPEUSDT', {
      symbol: 'PEPEUSDT',
      baseAsset: 'PEPE',
      price: 0.000016,
      priceChangePercent: -9.5,
      quoteVolume: 5e8,
    });

    const evalRes = await gateway.alertPushService.evaluateNow();
    assert.equal(evalRes.triggered.length, 3); // PEPE pct_drop, ETH rsi_below, SOL volume_breakout
    const triggeredTypes = evalRes.triggered.map((t) => t.conditionType).sort();
    assert.deepEqual(triggeredTypes, ['pct_drop', 'rsi_below', 'volume_breakout']);
    assert.equal(sentPushes.length, 4); // 1 earlier + 3 new pushes to the surviving valid subscription

    // Wait briefly for WS frames to arrive on loopback socket
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(wsAlertEvents.length, 4);
    assert.equal(wsAlertEvents[0].data.symbol, 'BTCUSDT');

    // 7. Remove push subscription & test /api/v1/sync/import-local alerts migration
    const delSub = await jsonReq(url, 'DELETE', '/api/v1/alerts/push-subscribe', {
      endpoint: 'https://push.example.test/valid-1',
    });
    assert.equal(delSub.status, 200);
    assert.equal(delSub.data.subscriptionCount, 0);

    const syncImport = await jsonReq(url, 'POST', '/api/v1/sync/import-local', {
      alerts: [
        {
          id: 'alt_migrated_1',
          symbol: 'BTCUSDT',
          conditionType: 'price_above',
          threshold: 105000,
          note: 'Migrated from browser storage',
        },
      ],
    });
    assert.equal(syncImport.status, 200);
    assert.equal(syncImport.data.imported.alerts, 1);
    assert.equal(syncImport.data.alerts.length, 1);
    assert.equal(syncImport.data.alerts[0].id, 'alt_migrated_1');
  } finally {
    ws.close();
    await gateway.close();
    try {
      fs.unlinkSync(tempVapidPath);
    } catch (_err) {}
  }
});

test('Security middleware enforces API_TOKEN on protected routes & WS, WS maxClients (1013), and 429 rate limiting', async () => {
  const upstream = createFixtureUpstream({
    tickers: [{ symbol: 'BTCUSDT', baseAsset: 'BTC', price: 96000, quoteVolume: 1e9 }],
  });

  const secretToken = 'eclipvion-wave4-secret-token';
  const gateway = createServer({
    startUpstream: false,
    dbPath: ':memory:',
    upstreamManager: upstream,
    apiToken: secretToken,
    wsMaxClients: 2,
    rateLimitMaxPerMin: 7,
  });

  const { url, wsUrl } = await gateway.listen(0, '127.0.0.1');
  const openSockets = [];

  try {
    // 1. Public routes remain accessible without token
    const health = await jsonReq(url, 'GET', '/api/v1/health');
    assert.equal(health.status, 200);

    const vapidPub = await jsonReq(url, 'GET', '/api/v1/alerts/vapid-public-key');
    assert.equal(vapidPub.status, 200);

    // 2. Protected routes (/portfolio, /alerts, /sync) reject missing/invalid token with 401
    const unauthPortfolio = await jsonReq(url, 'GET', '/api/v1/portfolio/summary');
    assert.equal(unauthPortfolio.status, 401);

    const unauthAlerts = await jsonReq(url, 'GET', '/api/v1/alerts');
    assert.equal(unauthAlerts.status, 401);

    const wrongTokenSync = await jsonReq(
      url,
      'GET',
      '/api/v1/sync/preferences',
      undefined,
      { Authorization: 'Bearer wrong-token' }
    );
    assert.equal(wrongTokenSync.status, 401);

    // 3. Valid Bearer token & x-api-token header succeed
    const authAlerts = await jsonReq(url, 'GET', '/api/v1/alerts', undefined, {
      Authorization: `Bearer ${secretToken}`,
    });
    assert.equal(authAlerts.status, 200);

    const authSync = await jsonReq(url, 'GET', '/api/v1/sync/preferences', undefined, {
      'x-api-token': secretToken,
    });
    assert.equal(authSync.status, 200);

    // 4. Exceeding rateLimitMaxPerMin (7 requests already made above!) returns 429 Too Many Requests
    const rateLimited = await jsonReq(url, 'GET', '/api/v1/health');
    assert.equal(rateLimited.status, 429);
    assert.equal(rateLimited.data.ok, false);
    assert.ok(rateLimited.headers.get('retry-after'));

    // 5. WebSocket token auth + maxClients = 2 enforcement
    const wsUnauth = new WebSocket(wsUrl);
    openSockets.push(wsUnauth);
    const unauthCloseCode = await new Promise((resolve) => {
      wsUnauth.once('close', (code) => resolve(code));
    });
    assert.equal(unauthCloseCode, 1008);

    const ws1 = new WebSocket(`${wsUrl}?token=${secretToken}`);
    openSockets.push(ws1);
    await new Promise((resolve, reject) => {
      ws1.once('open', resolve);
      ws1.once('error', reject);
    });

    const ws2 = new WebSocket(wsUrl, {
      headers: { 'x-api-token': secretToken },
    });
    openSockets.push(ws2);
    await new Promise((resolve, reject) => {
      ws2.once('open', resolve);
      ws2.once('error', reject);
    });

    // 3rd client exceeds wsMaxClients=2 -> closed with 1013 Try Again Later
    const ws3 = new WebSocket(`${wsUrl}?token=${secretToken}`);
    openSockets.push(ws3);
    const excessCloseCode = await new Promise((resolve) => {
      ws3.once('close', (code) => resolve(code));
    });
    assert.equal(excessCloseCode, 1013);
  } finally {
    for (const s of openSockets) {
      try {
        s.close();
      } catch (_err) {}
    }
    await gateway.close();
  }
});
