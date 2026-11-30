const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const WebSocket = require('ws');

const { CandleCache } = require('../src/services/candleCache');
const { createTaWorkerService } = require('../src/services/taWorkerService');
const { createUpstreamManager, UPSTREAM_STATES } = require('../src/services/upstreamManager');
const { createBybitProvider, mapBybitInterval } = require('../src/providers/bybitProvider');
const { createOkxProvider, mapOkxInterval, toOkxInstId } = require('../src/providers/okxProvider');
const { createBinanceSpotProvider } = require('../src/providers/binanceSpotProvider');
const { UpstreamHttpError } = require('../src/providers/providerUtils');
const { createServer } = require('../server');

function generateSampleCandles(count = 520, startTime = 1700000000) {
  const candles = [];
  let price = 42000;
  for (let i = 0; i < count; i++) {
    const drift = i < 250 ? 25 : i < 360 ? -15 : 35;
    const open = price;
    const close = price + drift + (i % 2 === 0 ? 10 : -5);
    const high = Math.max(open, close) + 40;
    const low = Math.min(open, close) - 30;
    candles.push({
      time: startTime + i * 3600,
      open,
      high,
      low,
      close,
      volume: 150 + (i % 10) * 20,
      isClosed: i < count - 1,
    });
    price = close;
  }
  return candles;
}

test('CandleCache deduplicates concurrent inflight requests and applies live WS klines', async () => {
  const cache = new CandleCache({ maxKeys: 20, maxBars: 550 });
  const sample = generateSampleCandles(520);
  let upstreamCalls = 0;

  const slowFetcher = async () => {
    upstreamCalls += 1;
    await new Promise((r) => setTimeout(r, 40));
    return { candles: sample, source: 'binance' };
  };

  // Fire 8 concurrent requests for the same symbol:interval
  const concurrent = Array.from({ length: 8 }, (_, idx) =>
    cache.getOrFetch('BTCUSDT', '1h', idx % 2 === 0 ? 500 : 200, slowFetcher)
  );
  assert.equal(cache.inflightMap.size, 1, 'Expected single shared inflight promise');

  const results = await Promise.all(concurrent);
  assert.equal(upstreamCalls, 1, 'Concurrent requests must share 1 upstream call');
  assert.equal(cache.inflightMap.size, 0, 'Inflight entry must clean up after resolution');
  assert.equal(results[0].candles.length, 500);
  assert.equal(results[1].candles.length, 200);
  assert.equal(results[0].source, 'binance');

  // Subsequent request hits RAM cache without calling fetcher again
  const cachedHit = await cache.getOrFetch('BTCUSDT', '1h', 500, slowFetcher);
  assert.equal(upstreamCalls, 1);
  assert.equal(cachedHit.fromCache, true);

  // Update current incomplete candle in place
  const lastBar = sample[sample.length - 1];
  cache.applyLiveKline(
    'BTCUSDT',
    '1h',
    {
      time: lastBar.time,
      open: lastBar.open,
      high: lastBar.high + 200,
      low: lastBar.low,
      close: lastBar.close + 150,
      volume: lastBar.volume + 50,
      isClosed: false,
    },
    'binance'
  );
  const afterUpdate = cache.get('BTCUSDT', '1h');
  assert.equal(afterUpdate.candles.length, 520);
  assert.equal(afterUpdate.candles[519].close, lastBar.close + 150);

  // Append next candle and mark prior candle closed
  cache.applyLiveKline(
    'BTCUSDT',
    '1h',
    {
      time: lastBar.time + 3600,
      open: lastBar.close + 150,
      high: lastBar.close + 250,
      low: lastBar.close + 100,
      close: lastBar.close + 220,
      volume: 12.5,
      isClosed: false,
    },
    'binance'
  );
  const afterAppend = cache.get('BTCUSDT', '1h');
  assert.equal(afterAppend.candles.length, 521);
  assert.equal(afterAppend.candles[519].isClosed, true);
  assert.equal(afterAppend.candles[520].close, lastBar.close + 220);
});

test('Bybit and OKX providers map intervals cleanly and normalize klines, tickers, and exchangeInfo', async () => {
  // Interval mapping checks (including case-sensitive 1m vs 1M)
  assert.equal(mapBybitInterval('1m'), '1');
  assert.equal(mapBybitInterval('15m'), '15');
  assert.equal(mapBybitInterval('1h'), '60');
  assert.equal(mapBybitInterval('4h'), '240');
  assert.equal(mapBybitInterval('1d'), 'D');
  assert.equal(mapBybitInterval('1w'), 'W');
  assert.equal(mapBybitInterval('1M'), 'M');

  assert.equal(toOkxInstId('BTCUSDT'), 'BTC-USDT');
  assert.equal(mapOkxInterval('1m'), '1m');
  assert.equal(mapOkxInterval('1h'), '1H');
  assert.equal(mapOkxInterval('4h'), '4H');
  assert.equal(mapOkxInterval('1d'), '1D');
  assert.equal(mapOkxInterval('1w'), '1W');
  assert.equal(mapOkxInterval('1M'), '1M');

  const bybitUrls = [];
  const bybit = createBybitProvider({
    baseUrl: 'https://api.bybit.com',
    fetchFn: async (url) => {
      bybitUrls.push(url);
      if (url.includes('/v5/market/kline')) {
        // Bybit returns newest candle first
        return {
          ok: true,
          status: 200,
          json: async () => ({
            retCode: 0,
            result: {
              list: [
                ['1700007200000', '42200', '42500', '42100', '42450', '98.5', '4170000'],
                ['1700003600000', '42000', '42300', '41950', '42200', '110.2', '4640000'],
                ['1700000000000', '41800', '42050', '41700', '42000', '85.0', '3570000'],
              ],
            },
          }),
        };
      }
      if (url.includes('/v5/market/tickers')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            retCode: 0,
            time: 1700007200000,
            result: {
              list: [
                {
                  symbol: 'FETUSDT',
                  lastPrice: '2.50',
                  prevPrice24h: '2.00',
                  highPrice24h: '2.60',
                  lowPrice24h: '1.95',
                  price24hPcnt: '0.25',
                  volume24h: '1000000',
                  turnover24h: '2500000',
                },
              ],
            },
          }),
        };
      }
      throw new Error(`Unexpected Bybit URL: ${url}`);
    },
  });

  const bybitKlines = await bybit.getKlines('BTCUSDT', '1h', 3);
  assert.ok(bybitUrls[0].includes('interval=60'));
  assert.equal(bybitKlines.length, 3);
  assert.ok(bybitKlines[0].time < bybitKlines[1].time && bybitKlines[1].time < bybitKlines[2].time);
  assert.equal(bybitKlines[0].time, 1700000000);
  assert.equal(bybitKlines[2].close, 42450);

  const bybitTickers = await bybit.getTickers();
  assert.equal(bybitTickers.length, 1);
  assert.equal(bybitTickers[0].symbol, 'FETUSDT');
  assert.equal(bybitTickers[0].priceChangePercent, 25);
  assert.equal(bybitTickers[0].category, 'AI');
  assert.equal(bybitTickers[0].source, 'bybit');

  const okxUrls = [];
  const okx = createOkxProvider({
    baseUrl: 'https://www.okx.com',
    fetchFn: async (url) => {
      okxUrls.push(url);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          code: '0',
          data: [
            ['1700014400000', '42300', '42600', '42200', '42550', '55.2', '2340000', '2340000', '0'],
            ['1700000000000', '42000', '42400', '41900', '42300', '75.0', '3150000', '3150000', '1'],
          ],
        }),
      };
    },
  });

  const okxKlines = await okx.getKlines('BTCUSDT', '4h', 2);
  assert.ok(okxUrls[0].includes('instId=BTC-USDT'));
  assert.ok(okxUrls[0].includes('bar=4H'));
  assert.equal(okxKlines.length, 2);
  assert.equal(okxKlines[0].time, 1700000000);
  assert.equal(okxKlines[0].isClosed, true);
  assert.equal(okxKlines[1].time, 1700014400);
  assert.equal(okxKlines[1].isClosed, false);

  // Also check Binance exchangeInfo enrichment
  const binance = createBinanceSpotProvider({
    fetchFn: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        symbols: [
          {
            symbol: 'SOLUSDT',
            status: 'TRADING',
            baseAsset: 'SOL',
            quoteAsset: 'USDT',
            isSpotTradingAllowed: true,
            filters: [
              { filterType: 'PRICE_FILTER', tickSize: '0.01000000' },
              { filterType: 'LOT_SIZE', stepSize: '0.00100000', minQty: '0.00100000' },
              { filterType: 'NOTIONAL', minNotional: '5.00000000' },
            ],
          },
        ],
      }),
    }),
  });
  const exInfo = await binance.getExchangeInfo();
  assert.equal(exInfo.length, 1);
  assert.deepEqual(exInfo[0], {
    symbol: 'SOLUSDT',
    baseAsset: 'SOL',
    quoteAsset: 'USDT',
    tickSize: '0.01',
    stepSize: '0.001',
    minQty: '0.001',
    minNotional: '5',
    category: 'L1',
  });
});

test('UpstreamManager honors 429 Retry-After failover, reference counts WS streams, and pre-rotates cleanly', async () => {
  const sentFrames = [];
  const socketLog = [];

  class FakeSocket extends EventEmitter {
    constructor(url) {
      super();
      this.url = url;
      this.readyState = WebSocket.CONNECTING;
      socketLog.push(this);
      setImmediate(() => {
        this.readyState = WebSocket.OPEN;
        this.emit('open');
      });
    }
    send(payload) {
      sentFrames.push(JSON.parse(payload));
    }
    close() {
      this.readyState = WebSocket.CLOSED;
      this.emit('close');
    }
  }

  const mgr = createUpstreamManager({
    candleCache: new CandleCache(),
    wsFactory: (url) => new FakeSocket(url),
    providers: {
      binance: {
        getTickers: async () => {
          throw new UpstreamHttpError('Rate limited', {
            status: 429,
            provider: 'binance',
            retryAfterMs: 45000,
          });
        },
        getKlines: async () => {
          throw new UpstreamHttpError('Rate limited', {
            status: 429,
            provider: 'binance',
            retryAfterMs: 45000,
          });
        },
      },
      'binance-vision': {
        getTickers: async () => {
          throw new UpstreamHttpError('Blocked', {
            status: 418,
            provider: 'binance-vision',
            retryAfterMs: 90000,
          });
        },
      },
      bybit: {
        getTickers: async () => [
          {
            symbol: 'BTCUSDT',
            baseAsset: 'BTC',
            price: 95000,
            openPrice: 94000,
            highPrice: 96000,
            lowPrice: 93500,
            priceChangePercent: 1.06,
            volume: 12000,
            quoteVolume: 1140000000,
            count: null,
            source: 'bybit',
            updatedAt: Date.now(),
          },
        ],
      },
      okx: {
        getTickers: async () => [],
      },
    },
  });

  // Failover across 429 + 418 to Bybit
  const tickerRes = await mgr.fetchTickersWithFailover();
  assert.equal(tickerRes.source, 'bybit');
  assert.equal(mgr.isProviderCoolingDown('binance'), true);
  assert.equal(mgr.isProviderCoolingDown('binance-vision'), true);
  assert.equal(mgr.upstreamState, UPSTREAM_STATES.BACKUP_EXCHANGE);
  assert.equal(mgr.activeProvider, 'bybit');

  // Clear cooldown to test live WS ref-counting and pre-rotation
  mgr.providerCooldownUntil.clear();
  mgr.running = true;
  const opened = await mgr._tryOpenWs('binance');
  assert.equal(opened, true);
  assert.equal(mgr.upstreamState, UPSTREAM_STATES.LIVE);
  const firstSock = mgr.ws;

  // Reference-counted dynamic kline subscriptions
  assert.equal(mgr.subscribeSymbolKline('BTCUSDT', '1h'), 1);
  assert.equal(mgr.subscribeSymbolKline('BTCUSDT', '1h'), 2);
  assert.equal(sentFrames.length, 1);
  assert.equal(sentFrames[0].method, 'SUBSCRIBE');
  assert.deepEqual(sentFrames[0].params, ['btcusdt@kline_1h']);

  assert.equal(mgr.unsubscribeSymbolKline('BTCUSDT', '1h'), 1);
  assert.equal(sentFrames.length, 1, 'Must not send UNSUBSCRIBE while refCount > 0');

  // Pre-rotate opens second socket BEFORE closing first socket
  let firstWasOpenWhenSecondOpened = false;
  const origClose = firstSock.close.bind(firstSock);
  firstSock.close = () => {
    if (socketLog[1] && socketLog[1].readyState === WebSocket.OPEN) {
      firstWasOpenWhenSecondOpened = true;
    }
    origClose();
  };

  const rotated = await mgr._preRotateWebSocket('binance');
  assert.equal(rotated, true);
  assert.equal(firstWasOpenWhenSecondOpened, true, 'New WS must open before old WS closes');
  assert.ok(socketLog[1].url.includes('btcusdt@kline_1h'));

  assert.equal(mgr.unsubscribeSymbolKline('BTCUSDT', '1h'), 0);
  assert.equal(sentFrames[1].method, 'UNSUBSCRIBE');

  await mgr.stop();
});

test('HTTP routes (/api/v1/health, /api/v1/market/indicators, legacy) and /ws hub lifecycle work end-to-end', async () => {
  const cache = new CandleCache();
  const workerSvc = createTaWorkerService();
  const sampleCandles = generateSampleCandles(520);
  cache.set('BTCUSDT', '1h', sampleCandles, 'binance');

  const mgr = createUpstreamManager({
    candleCache: cache,
    providers: {
      binance: {
        getExchangeInfo: async () => [
          {
            symbol: 'BTCUSDT',
            baseAsset: 'BTC',
            quoteAsset: 'USDT',
            tickSize: '0.01',
            stepSize: '0.00001',
            minQty: '0.00001',
            minNotional: '5',
            category: 'POW',
          },
        ],
        getTickers: async () => [],
        getKlines: async () => sampleCandles,
      },
    },
  });

  mgr.seedTickers(
    [
      {
        symbol: 'BTCUSDT',
        baseAsset: 'BTC',
        price: 96500.5,
        openPrice: 95000,
        highPrice: 97000,
        lowPrice: 94500,
        priceChangePercent: 1.58,
        volume: 18500,
        quoteVolume: 1785250000,
        count: 954321,
        category: 'POW',
        source: 'binance',
        updatedAt: Date.now(),
      },
    ],
    'binance'
  );
  mgr.measuredLatencyMs = 18;
  mgr._setState(UPSTREAM_STATES.LIVE, 'binance');

  const gateway = createServer({
    startUpstream: false,
    upstreamManager: mgr,
    candleCache: cache,
    taWorkerService: workerSvc,
    batchIntervalMs: 80,
  });

  const { url, wsUrl } = await gateway.listen(0, '127.0.0.1');

  try {
    // 1. /api/v1/health
    const healthRes = await fetch(`${url}/api/v1/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.ok, true);
    assert.equal(health.activeProvider, 'binance');
    assert.equal(health.upstreamState, 'LIVE');
    assert.equal(health.measuredLatencyMs, 18);
    assert.equal(health.cachedTickersCount, 1);

    // 1b. /api/v1/market/exchange-info, /tickers, /ticker/:symbol, /klines
    const exRes = await fetch(`${url}/api/v1/market/exchange-info`);
    assert.equal(exRes.status, 200);
    const exBody = await exRes.json();
    assert.equal(exBody.ok, true);
    assert.equal(exBody.symbols[0].symbol, 'BTCUSDT');
    assert.equal(exBody.symbols[0].category, 'POW');

    const tickersRes = await fetch(`${url}/api/v1/market/tickers?category=POW`);
    assert.equal(tickersRes.status, 200);
    const tickersBody = await tickersRes.json();
    assert.equal(tickersBody.count, 1);
    assert.equal(tickersBody.tickers[0].symbol, 'BTCUSDT');

    const singleTickerRes = await fetch(`${url}/api/v1/market/ticker/BTCUSDT`);
    assert.equal(singleTickerRes.status, 200);
    const singleTickerBody = await singleTickerRes.json();
    assert.equal(singleTickerBody.ticker.price, 96500.5);

    const klinesRes = await fetch(`${url}/api/v1/market/klines?symbol=BTCUSDT&interval=1h&limit=500`);
    assert.equal(klinesRes.status, 200);
    const klinesBody = await klinesRes.json();
    assert.equal(klinesBody.ok, true);
    assert.equal(klinesBody.count, 500);
    assert.equal(klinesBody.fromCache, true);

    // 2. /api/v1/market/indicators via worker_threads
    const indRes = await fetch(`${url}/api/v1/market/indicators?symbol=BTCUSDT&interval=1h&series=true`);
    assert.equal(indRes.status, 200);
    const indBody = await indRes.json();
    assert.equal(indBody.ok, true);
    assert.equal(indBody.candleCount, 500);
    assert.ok(indBody.indicators.ema200 !== null);
    assert.ok(indBody.indicators.rsi14 > 50);
    assert.equal(indBody.indicators.supertrend.direction, 1);
    assert.equal(indBody.indicators.confluence.state, 'Bullish');
    assert.equal(indBody.indicators.series.heikinAshi.length, 500);

    // 3. Legacy /api/market-data/:symbol compatibility
    const legRes = await fetch(`${url}/api/market-data/BTC`);
    assert.equal(legRes.status, 200);
    const legBody = await legRes.json();
    assert.equal(legBody.symbol, 'BTCUSDT');
    assert.equal(legBody.lastPrice, '96500.5');
    assert.equal(legBody.category, 'POW');

    // 4. WebSocket /ws subscribe, snapshot, ping/pong, kline & batched delta, cleanup on close
    const wsClient = new WebSocket(wsUrl);
    const received = [];
    const waitForMessage = (predicate, timeoutMs = 2000) =>
      new Promise((resolve, reject) => {
        const existing = received.find(predicate);
        if (existing) {
          resolve(existing);
          return;
        }
        const timer = setTimeout(() => {
          wsClient.off('message', onMsg);
          reject(new Error('Timed out waiting for expected WS message'));
        }, timeoutMs);
        function onMsg(raw) {
          const parsed = JSON.parse(raw.toString());
          if (predicate(parsed)) {
            clearTimeout(timer);
            wsClient.off('message', onMsg);
            resolve(parsed);
          }
        }
        wsClient.on('message', onMsg);
      });

    wsClient.on('message', (raw) => {
      received.push(JSON.parse(raw.toString()));
    });

    await new Promise((resolve, reject) => {
      wsClient.once('open', resolve);
      wsClient.once('error', reject);
    });

    // Ping / Pong
    wsClient.send(JSON.stringify({ op: 'ping', ts: 1700001234567 }));
    const pong = await waitForMessage((m) => m.type === 'pong');
    assert.equal(pong.ts, 1700001234567);

    // Subscribe to tickers:all, status:provider, kline:BTCUSDT:1h
    wsClient.send(
      JSON.stringify({
        op: 'subscribe',
        channels: ['tickers:all', 'status:provider', 'kline:BTCUSDT:1h'],
      })
    );

    const snap = await waitForMessage((m) => m.type === 'tickers:snapshot');
    const statusMsg = await waitForMessage((m) => m.type === 'status:provider');
    await waitForMessage((m) => m.type === 'subscribed');

    assert.equal(snap.data.length, 1);
    assert.equal(snap.data[0].symbol, 'BTCUSDT');
    assert.equal(statusMsg.data.upstreamState, 'LIVE');
    assert.equal(mgr.getSubscriptionCount('BTCUSDT', '1h'), 1);

    // Simulate incoming upstream WS kline and miniTicker frames
    const latestBarTimeMs = sampleCandles[sampleCandles.length - 1].time * 1000;
    mgr.ingestWsPayload(
      {
        stream: 'btcusdt@kline_1h',
        data: {
          e: 'kline',
          E: Date.now() - 12,
          s: 'BTCUSDT',
          k: {
            t: latestBarTimeMs,
            s: 'BTCUSDT',
            i: '1h',
            o: '96400',
            h: '96950',
            l: '96300',
            c: '96888.25',
            v: '420.5',
            x: false,
          },
        },
      },
      'binance'
    );

    const liveKlineMsg = await waitForMessage((m) => m.type === 'kline');
    assert.equal(liveKlineMsg.channel, 'kline:BTCUSDT:1h');
    assert.equal(liveKlineMsg.kline.close, 96888.25);

    mgr.ingestWsPayload(
      {
        stream: '!miniTicker@arr',
        data: [
          {
            e: '24hrMiniTicker',
            E: Date.now() - 15,
            s: 'BTCUSDT',
            c: '96900.00',
            o: '95000.00',
            h: '97000.00',
            l: '94500.00',
            v: '18600.00',
            q: '1795000000.00',
          },
        ],
      },
      'binance'
    );

    const deltaMsg = await waitForMessage((m) => m.type === 'tickers:delta');
    assert.equal(deltaMsg.data.length, 1);
    assert.equal(deltaMsg.data[0].price, 96900);

    // Close client and verify refCount drops to 0
    await new Promise((resolve) => {
      wsClient.once('close', resolve);
      wsClient.close();
    });
    // Allow close event handler on server to complete
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(mgr.getSubscriptionCount('BTCUSDT', '1h'), 0);
  } finally {
    await gateway.close();
  }
});
