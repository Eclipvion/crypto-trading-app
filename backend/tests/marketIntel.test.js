const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const WebSocket = require('ws');

const { CandleCache } = require('../src/services/candleCache');
const { createUpstreamManager, UPSTREAM_STATES } = require('../src/services/upstreamManager');
const { createDepthSyncService } = require('../src/services/depthSync.service');
const {
  createTradesBufferService,
  normalizeAggTrade,
} = require('../src/services/tradesBuffer.service');
const { createBinanceFuturesProvider } = require('../src/providers/binanceFuturesProvider');
const { createBybitProvider } = require('../src/providers/bybitProvider');
const { createOkxProvider } = require('../src/providers/okxProvider');
const { UpstreamHttpError } = require('../src/providers/providerUtils');
const { createServer } = require('../server');

test('DepthSyncService enforces strict Binance U/u sequence rules, qty=0 deletion, spread/imbalance math, and gap re-snapshot', async () => {
  let snapshotCallCount = 0;
  let resolveFirstSnapshot;
  const firstSnapshotGate = new Promise((resolve) => {
    resolveFirstSnapshot = resolve;
  });

  const depthSvc = createDepthSyncService({
    upstreamManager: new EventEmitter(),
    resyncBackoffMs: 10,
    snapshotFetcher: async (symbol) => {
      snapshotCallCount += 1;
      if (snapshotCallCount === 1) {
        await firstSnapshotGate;
        return {
          symbol,
          lastUpdateId: 100,
          bids: [
            ['99.00', '10.0'],
            ['98.00', '20.0'],
          ],
          asks: [
            ['101.00', '5.0'],
            ['102.00', '5.0'],
          ],
          source: 'binance',
          updatedAt: 1700000001000,
        };
      }
      // Second snapshot triggered automatically after sequence gap (U=112 > prev_u+1=109)
      return {
        symbol,
        lastUpdateId: 113,
        bids: [
          ['99.50', '30.0'],
          ['98.50', '10.0'],
        ],
        asks: [
          ['100.50', '10.0'],
          ['101.50', '10.0'],
        ],
        source: 'binance',
        updatedAt: 1700000005000,
      };
    },
  });

  try {
    // 1. Subscribe starts buffering while snapshot #1 is in flight
    const { syncPromise } = depthSvc.subscribe('BTCUSDT');

    // Event A: u=99 <= lastUpdateId(100) -> MUST BE DROPPED
    depthSvc.ingestDepthEvent({
      symbol: 'BTCUSDT',
      U: 95,
      u: 99,
      b: [['99.00', '999.0']],
      a: [],
      E: 1700000001100,
    });

    // Event B: u=100 <= lastUpdateId(100) -> MUST BE DROPPED
    depthSvc.ingestDepthEvent({
      symbol: 'BTCUSDT',
      U: 100,
      u: 100,
      b: [['99.00', '888.0']],
      a: [],
      E: 1700000001200,
    });

    // Event C: U=100 <= 101 && u=105 >= 101 -> VALID FIRST PROCESSED EVENT!
    // Updates bid 99.00 -> 15.0, adds bid 99.50 -> 15.0 (total bids = 30 + 20? wait: 99.50=15, 99.00=15, 98.00=20 => 50)
    depthSvc.ingestDepthEvent({
      symbol: 'BTCUSDT',
      U: 100,
      u: 105,
      b: [
        ['99.50', '15.0'],
        ['99.00', '15.0'],
      ],
      a: [['100.50', '10.0']],
      E: 1700000001300,
    });

    // Unblock snapshot #1 and verify buffered replay
    resolveFirstSnapshot();
    const syncedBook = await syncPromise;

    assert.equal(snapshotCallCount, 1);
    assert.equal(syncedBook.synced, true);
    assert.equal(syncedBook.lastUpdateId, 105);
    // Dropped events (999.0 / 888.0) were NOT applied; Event C WAS applied
    assert.equal(syncedBook.bestBid, 99.5);
    assert.equal(syncedBook.bestAsk, 100.5);

    // 2. Subsequent valid live event: U === prev_u + 1 (106 === 105 + 1)
    // Deletes 98.00 bid and 102.00 ask via qty="0.00000000"
    const afterLive = depthSvc.ingestDepthEvent({
      symbol: 'BTCUSDT',
      U: 106,
      u: 108,
      b: [['98.00', '0.00000000']],
      a: [
        ['101.00', '0'],
        ['102.00', '0'],
      ],
      E: 1700000002000,
    });

    assert.ok(afterLive);
    assert.equal(afterLive.lastUpdateId, 108);
    // Remaining bids: 99.50 (qty 15), 99.00 (qty 15) -> totalBidVol = 30
    // Remaining asks: 100.50 (qty 10) -> totalAskVol = 10
    assert.equal(afterLive.bids.length, 2);
    assert.equal(afterLive.bids[0].price, 99.5);
    assert.equal(afterLive.bids[0].qty, 15);
    assert.equal(afterLive.bids[0].total, 15);
    assert.equal(afterLive.bids[0].valueUsdt, 1492.5);
    assert.equal(afterLive.bids[1].price, 99);
    assert.equal(afterLive.bids[1].total, 30);

    assert.equal(afterLive.asks.length, 1);
    assert.equal(afterLive.asks[0].price, 100.5);
    assert.equal(afterLive.asks[0].qty, 10);
    assert.equal(afterLive.asks[0].total, 10);

    // Exact spread & imbalance math:
    // midPrice = (99.5 + 100.5) / 2 = 100
    // spreadUsd = 100.5 - 99.5 = 1
    // spreadBps = (1 / 100) * 10000 = 100
    // imbalancePct = (30 / (30 + 10)) * 100 = 75
    assert.equal(afterLive.midPrice, 100);
    assert.equal(afterLive.spreadUsd, 1);
    assert.equal(afterLive.spreadBps, 100);
    assert.equal(afterLive.imbalancePct, 75);

    // 3. Sequence gap: prev_u is 108, next expected U is 109, but U=112 arrives!
    const resyncPromise = new Promise((resolve) => {
      depthSvc.once('depth', resolve);
    });

    const gapResult = depthSvc.ingestDepthEvent({
      symbol: 'BTCUSDT',
      U: 112,
      u: 115,
      b: [['99.50', '40.0']],
      a: [],
      E: 1700000006000,
    });

    assert.equal(gapResult, null, 'Sequence gap event must not emit corrupt book before resync');
    const stateDuringGap = depthSvc.getBookState('BTCUSDT');
    assert.equal(stateDuringGap.resyncCount, 1);

    // Wait for automatic re-snapshot (#2 has lastUpdateId=113, and buffered event U=112..u=115 replays!)
    const recoveredBook = await resyncPromise;
    assert.equal(snapshotCallCount, 2, 'Gap must trigger immediate re-snapshot');
    assert.equal(recoveredBook.synced, true);
    assert.equal(recoveredBook.lastUpdateId, 115);
    assert.equal(recoveredBook.bids[0].price, 99.5);
    assert.equal(recoveredBook.bids[0].qty, 40); // Replayed buffered event on top of snapshot #2!
  } finally {
    depthSvc.shutdown();
  }
});

test('DepthSyncService and Bybit/OKX providers support un-streamed depth & trade fallbacks cleanly', async () => {
  const bybit = createBybitProvider({
    baseUrl: 'https://api.bybit.com',
    fetchFn: async (url) => {
      if (url.includes('/v5/market/orderbook')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            retCode: 0,
            result: {
              s: 'ETHUSDT',
              u: 777888,
              ts: 1700000010000,
              b: [['3500.00', '4.0']],
              a: [['3501.00', '6.0']],
            },
          }),
        };
      }
      if (url.includes('/v5/market/recent-trade')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            retCode: 0,
            result: {
              list: [
                {
                  execId: 'bybit-1',
                  symbol: 'ETHUSDT',
                  price: '3500.00',
                  size: '10.0',
                  side: 'Buy',
                  time: '1700000011000',
                },
              ],
            },
          }),
        };
      }
      throw new Error(`Unexpected Bybit URL: ${url}`);
    },
  });

  const okx = createOkxProvider({
    baseUrl: 'https://www.okx.com',
    fetchFn: async (url) => ({
      ok: true,
      status: 200,
      json: async () => ({
        code: '0',
        data: [
          {
            bids: [['3499.5', '2.5', '0', '3']],
            asks: [['3500.5', '2.5', '0', '2']],
            ts: '1700000012000',
            seqId: 999111,
          },
        ],
      }),
    }),
  });

  const mgr = createUpstreamManager({
    candleCache: new CandleCache(),
    providers: {
      binance: {
        getDepthSnapshot: async () => {
          throw new UpstreamHttpError('Restricted', { status: 451, provider: 'binance' });
        },
        getAggTrades: async () => {
          throw new UpstreamHttpError('Restricted', { status: 451, provider: 'binance' });
        },
      },
      'binance-vision': {
        getDepthSnapshot: async () => {
          throw new UpstreamHttpError('Down', { status: 503, provider: 'binance-vision' });
        },
        getAggTrades: async () => {
          throw new UpstreamHttpError('Down', { status: 503, provider: 'binance-vision' });
        },
      },
      bybit,
      okx,
    },
  });

  const depthSvc = createDepthSyncService({ upstreamManager: mgr });
  try {
    const book = await depthSvc.getDepth('ETHUSDT');
    assert.equal(book.synced, true);
    assert.equal(book.source, 'bybit');
    assert.equal(book.bestBid, 3500);
    assert.equal(book.bestAsk, 3501);
    assert.equal(book.imbalancePct, 40);

    const okxSnap = await okx.getDepthSnapshot('ETHUSDT', 20);
    assert.equal(okxSnap.source, 'okx');
    assert.equal(okxSnap.lastUpdateId, 999111);
  } finally {
    depthSvc.shutdown();
    await mgr.stop();
  }
});

test('TradesBufferService maps m maker-flag to BUY/SELL aggressor, caps ring buffers, and filters minValueUsdt', async () => {
  // Direct aggressor rule check
  const sellAggressor = normalizeAggTrade(
    { a: 1, p: '50000', q: '0.5', T: 1700000001000, m: true },
    'BTCUSDT'
  );
  assert.equal(sellAggressor.side, 'SELL');
  assert.equal(sellAggressor.isBuyerMaker, true);
  assert.equal(sellAggressor.valueUsdt, 25000);
  assert.equal(sellAggressor.isLarge, true);

  const buyAggressor = normalizeAggTrade(
    { a: 2, p: '50000', q: '0.1', T: 1700000002000, m: false },
    'BTCUSDT'
  );
  assert.equal(buyAggressor.side, 'BUY');
  assert.equal(buyAggressor.isBuyerMaker, false);
  assert.equal(buyAggressor.valueUsdt, 5000);
  assert.equal(buyAggressor.isLarge, false);

  const tradesSvc = createTradesBufferService({
    upstreamManager: new EventEmitter(),
    maxRecentTrades: 200,
    maxLargeTrades: 100,
    tradesFetcher: async () => ({
      source: 'binance',
      trades: [
        { a: 10, p: '100000', q: '0.05', T: 1700000000100, m: false }, // 5,000 USDT BUY (small)
        { a: 11, p: '100000', q: '0.15', T: 1700000000200, m: true }, // 15,000 USDT SELL (large >= 10k)
        { a: 12, p: '100000', q: '0.30', T: 1700000000300, m: false }, // 30,000 USDT BUY (large >= 25k)
      ],
    }),
  });

  try {
    const { seedPromise } = tradesSvc.subscribe('BTCUSDT');
    await seedPromise;

    // Ingest live whale trade (80,000 USDT SELL) + duplicate ID check
    tradesSvc.ingestAggTrade({
      s: 'BTCUSDT',
      a: 13,
      p: '100000',
      q: '0.80',
      T: 1700000000400,
      m: true,
    });
    const dup = tradesSvc.ingestAggTrade({
      s: 'BTCUSDT',
      a: 13,
      p: '100000',
      q: '0.80',
      T: 1700000000400,
      m: true,
    });
    assert.equal(dup, null, 'Duplicate aggTrade ID must be ignored');

    const defaultLarge = await tradesSvc.getLargeTrades('BTCUSDT');
    assert.equal(defaultLarge.trades.length, 3); // 80k, 30k, 15k (newest first)
    assert.equal(defaultLarge.trades[0].valueUsdt, 80000);
    assert.equal(defaultLarge.trades[0].side, 'SELL');
    assert.equal(defaultLarge.trades[1].valueUsdt, 30000);
    assert.equal(defaultLarge.trades[1].side, 'BUY');
    assert.equal(defaultLarge.trades[2].valueUsdt, 15000);

    const filtered25k = await tradesSvc.getLargeTrades('BTCUSDT', { minValueUsdt: 25000 });
    assert.equal(filtered25k.trades.length, 2); // 80k & 30k only
    assert.ok(filtered25k.trades.every((t) => t.valueUsdt >= 25000));

    // Push 210 small trades and verify ring buffer caps recentTrades at 200 while preserving largeTrades!
    for (let i = 0; i < 210; i++) {
      tradesSvc.ingestAggTrade({
        s: 'BTCUSDT',
        a: 1000 + i,
        p: '100000',
        q: '0.01', // 1,000 USDT (small)
        T: 1700000010000 + i,
        m: i % 2 === 0,
      });
    }

    const snap = tradesSvc.getSnapshotSync('BTCUSDT');
    assert.equal(snap.trades.length, 200, 'Recent trades ring buffer must cap at 200');
    assert.equal(
      snap.largeTrades.length,
      3,
      'Dedicated largeTrades buffer must retain whale trades even after 200+ small trades'
    );
  } finally {
    tradesSvc.shutdown();
  }
});

test('BinanceFuturesProvider handles full fapi metrics, 15s cache, partial failures, Spot-only 400, and Bybit linear fallback', async () => {
  // 1. Healthy 4-endpoint fapi + concurrent deduplication + cache hit
  let fapiCalls = 0;
  const fapiHealthy = createBinanceFuturesProvider({
    baseUrl: 'https://fapi.binance.com',
    ttlMs: 15000,
    fetchFn: async (url) => {
      fapiCalls += 1;
      await new Promise((r) => setTimeout(r, 15));
      if (url.includes('/fapi/v1/premiumIndex')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            symbol: 'BTCUSDT',
            markPrice: '96500.00',
            indexPrice: '96450.00',
            lastFundingRate: '0.00012500',
            nextFundingTime: 1700035200000,
          }),
        };
      }
      if (url.includes('/fapi/v1/openInterest')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            symbol: 'BTCUSDT',
            openInterest: '1000.5',
            time: 1700010000000,
          }),
        };
      }
      if (url.includes('/futures/data/globalLongShortAccountRatio')) {
        return {
          ok: true,
          status: 200,
          json: async () => [
            {
              symbol: 'BTCUSDT',
              longShortRatio: '1.5000',
              longAccount: '0.6000',
              shortAccount: '0.4000',
              timestamp: 1700010000000,
            },
          ],
        };
      }
      if (url.includes('/futures/data/takerlongshortRatio')) {
        return {
          ok: true,
          status: 200,
          json: async () => [
            {
              buySellRatio: '1.2500',
              buyVol: '500.0',
              sellVol: '400.0',
              timestamp: 1700010000000,
            },
          ],
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    },
  });

  const [r1, r2, r3] = await Promise.all([
    fapiHealthy.getFuturesIntel('BTCUSDT'),
    fapiHealthy.getFuturesIntel('BTCUSDT'),
    fapiHealthy.getFuturesIntel('BTC'),
  ]);
  assert.equal(fapiCalls, 4, '3 concurrent calls must share 1 inflight batch of 4 fapi endpoints');
  assert.equal(r1.available, true);
  assert.equal(r1.source, 'binance-fapi');
  assert.equal(r1.markPrice, 96500);
  assert.equal(r1.indexPrice, 96450);
  assert.equal(r1.fundingRate, 0.000125);
  assert.equal(r1.fundingRatePct, 0.0125);
  assert.equal(r1.openInterest.openInterest, 1000.5);
  assert.equal(r1.openInterest.valueUsdt, 96548250); // 1000.5 * 96500
  assert.equal(r1.longShortRatio.ratio, 1.5);
  assert.equal(r1.longShortRatio.longAccountPct, 60);
  assert.equal(r1.longShortRatio.shortAccountPct, 40);
  assert.equal(r1.takerVolume.buySellRatio, 1.25);
  assert.equal(r1.takerVolume.buyVol, 500);
  assert.equal(r1.takerVolume.sellVol, 400);
  assert.equal(r2.symbol, 'BTCUSDT');
  assert.equal(r3.symbol, 'BTCUSDT');

  const cached = await fapiHealthy.getFuturesIntel('BTCUSDT');
  assert.equal(cached.fromCache, true);
  assert.equal(fapiCalls, 4);

  // 2. Spot-only token (HTTP 400 invalid symbol) -> honest no_futures_contract
  const fapiSpotOnly = createBinanceFuturesProvider({
    fetchFn: async () => ({
      ok: false,
      status: 400,
      headers: new Map(),
      json: async () => ({ code: -1121, msg: 'Invalid symbol.' }),
    }),
  });
  const spotRes = await fapiSpotOnly.getFuturesIntel('SPOTCOINUSDT');
  assert.equal(spotRes.available, false);
  assert.equal(spotRes.reason, 'no_futures_contract');
  assert.equal(spotRes.symbol, 'SPOTCOINUSDT');

  // 3. Partial failure: 1 sub-metric fails (takerlongshortRatio -> 503), other 3 succeed!
  const fapiPartial = createBinanceFuturesProvider({
    fetchFn: async (url) => {
      if (url.includes('/futures/data/takerlongshortRatio')) {
        return { ok: false, status: 503, headers: new Map() };
      }
      if (url.includes('/fapi/v1/premiumIndex')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            symbol: 'SOLUSDT',
            markPrice: '200.00',
            indexPrice: '199.80',
            lastFundingRate: '0.0001',
            nextFundingTime: 1700035200000,
          }),
        };
      }
      if (url.includes('/fapi/v1/openInterest')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ symbol: 'SOLUSDT', openInterest: '50000', time: 1700010000000 }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => [
          {
            symbol: 'SOLUSDT',
            longShortRatio: '2.0',
            longAccount: '0.6667',
            shortAccount: '0.3333',
            timestamp: 1700010000000,
          },
        ],
      };
    },
  });
  const partialRes = await fapiPartial.getFuturesIntel('SOLUSDT');
  assert.equal(partialRes.available, true);
  assert.equal(partialRes.funding.available, true);
  assert.equal(partialRes.openInterest.available, true);
  assert.equal(partialRes.openInterest.valueUsdt, 10000000);
  assert.equal(partialRes.longShortRatio.available, true);
  assert.equal(partialRes.takerVolume.available, false);
  assert.equal(partialRes.takerVolume.reason, 'upstream_unavailable');

  // 4. Regional block (HTTP 451 on fapi) -> Bybit V5 linear fallback returns source: 'bybit-linear'
  const fapiBybitFallback = createBinanceFuturesProvider({
    baseUrl: 'https://fapi.binance.com',
    bybitBaseUrl: 'https://api.bybit.com',
    fetchFn: async (url) => {
      if (url.startsWith('https://fapi.binance.com')) {
        return { ok: false, status: 451, headers: new Map() };
      }
      if (url.includes('/v5/market/tickers?category=linear')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            retCode: 0,
            time: 1700012345000,
            result: {
              category: 'linear',
              list: [
                {
                  symbol: 'ETHUSDT',
                  markPrice: '3520.00',
                  indexPrice: '3518.50',
                  fundingRate: '0.00015',
                  nextFundingTime: '1700035200000',
                  openInterest: '250000',
                  openInterestValue: '880000000',
                },
              ],
            },
          }),
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    },
  });
  const fbRes = await fapiBybitFallback.getFuturesIntel('ETHUSDT');
  assert.equal(fbRes.available, true);
  assert.equal(fbRes.source, 'bybit-linear');
  assert.equal(fbRes.markPrice, 3520);
  assert.equal(fbRes.fundingRatePct, 0.015);
  assert.equal(fbRes.openInterest.available, true);
  assert.equal(fbRes.openInterest.valueUsdt, 880000000);
  assert.equal(fbRes.longShortRatio.available, false);
  assert.equal(fbRes.longShortRatio.reason, 'upstream_restricted');

  // 5. Both fapi AND Bybit linear restricted (451/403) -> honest upstream_restricted, zero fake values
  const allBlocked = createBinanceFuturesProvider({
    fetchFn: async () => ({ ok: false, status: 403, headers: new Map() }),
  });
  const blockedRes = await allBlocked.getFuturesIntel('BTCUSDT');
  assert.equal(blockedRes.available, false);
  assert.equal(blockedRes.reason, 'upstream_restricted');
  assert.equal(blockedRes.markPrice, null);
});

test('End-to-end /api/v1/intel/* REST routes and /ws depth:BTCUSDT + trades:BTCUSDT channels with ref-counting', async () => {
  const sentWsFrames = [];
  class FakeUpstreamSocket extends EventEmitter {
    constructor(url) {
      super();
      this.url = url;
      this.readyState = WebSocket.CONNECTING;
      setImmediate(() => {
        this.readyState = WebSocket.OPEN;
        this.emit('open');
      });
    }
    send(payload) {
      sentWsFrames.push(JSON.parse(payload));
    }
    close() {
      this.readyState = WebSocket.CLOSED;
      this.emit('close');
    }
  }

  const mgr = createUpstreamManager({
    candleCache: new CandleCache(),
    wsFactory: (url) => new FakeUpstreamSocket(url),
    providers: {
      binance: {
        getDepthSnapshot: async (symbol) => ({
          symbol,
          lastUpdateId: 500,
          bids: [
            ['96000.00', '2.0'],
            ['95990.00', '3.0'],
          ],
          asks: [
            ['96010.00', '2.0'],
            ['96020.00', '3.0'],
          ],
          source: 'binance',
          updatedAt: Date.now(),
        }),
        getAggTrades: async (symbol) => [
          {
            id: 'seed-1',
            symbol,
            price: 96000,
            qty: 0.5,
            valueUsdt: 48000,
            side: 'BUY',
            isBuyerMaker: false,
            isLarge: true,
            timestamp: Date.now() - 2000,
            source: 'binance',
          },
          {
            id: 'seed-2',
            symbol,
            price: 96005,
            qty: 0.15,
            valueUsdt: 14400.75,
            side: 'SELL',
            isBuyerMaker: true,
            isLarge: true,
            timestamp: Date.now() - 1000,
            source: 'binance',
          },
        ],
        getTickers: async () => [],
      },
    },
  });

  mgr.running = true;
  await mgr._tryOpenWs('binance');
  assert.equal(mgr.upstreamState, UPSTREAM_STATES.LIVE);

  const mockFutures = createBinanceFuturesProvider({
    fetchFn: async (url) => {
      if (url.includes('symbol=SPOTONLYUSDT')) {
        return { ok: false, status: 400, headers: new Map() };
      }
      if (url.includes('/fapi/v1/premiumIndex')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            symbol: 'BTCUSDT',
            markPrice: '96015.00',
            indexPrice: '96002.00',
            lastFundingRate: '0.00010000',
            nextFundingTime: 1700035200000,
          }),
        };
      }
      if (url.includes('/fapi/v1/openInterest')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ symbol: 'BTCUSDT', openInterest: '2500', time: Date.now() }),
        };
      }
      if (url.includes('/futures/data/globalLongShortAccountRatio')) {
        return {
          ok: true,
          status: 200,
          json: async () => [
            {
              symbol: 'BTCUSDT',
              longShortRatio: '1.2222',
              longAccount: '0.55',
              shortAccount: '0.45',
              timestamp: Date.now(),
            },
          ],
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => [
          {
            buySellRatio: '1.10',
            buyVol: '110',
            sellVol: '100',
            timestamp: Date.now(),
          },
        ],
      };
    },
  });

  const gateway = createServer({
    startUpstream: false,
    upstreamManager: mgr,
    futuresProvider: mockFutures,
    intelBatchIntervalMs: 60,
  });

  const { url, wsUrl } = await gateway.listen(0, '127.0.0.1');

  try {
    // 1. REST GET /api/v1/intel/depth/BTCUSDT
    const depthRes = await fetch(`${url}/api/v1/intel/depth/BTCUSDT`);
    assert.equal(depthRes.status, 200);
    const depthBody = await depthRes.json();
    assert.equal(depthBody.ok, true);
    assert.equal(depthBody.synced, true);
    assert.equal(depthBody.bestBid, 96000);
    assert.equal(depthBody.bestAsk, 96010);
    assert.equal(depthBody.spreadUsd, 10);
    assert.equal(depthBody.imbalancePct, 50);

    // 2. REST GET /api/v1/intel/large-trades/BTCUSDT?minValueUsdt=25000&limit=50
    const ltRes = await fetch(`${url}/api/v1/intel/large-trades/BTCUSDT?minValueUsdt=25000&limit=50`);
    assert.equal(ltRes.status, 200);
    const ltBody = await ltRes.json();
    assert.equal(ltBody.ok, true);
    assert.equal(ltBody.count, 1);
    assert.equal(ltBody.trades[0].id, 'seed-1');
    assert.equal(ltBody.trades[0].valueUsdt, 48000);

    // 3. REST GET /api/v1/intel/futures/BTCUSDT and Spot-only /api/v1/intel/futures/SPOTONLY
    const futRes = await fetch(`${url}/api/v1/intel/futures/BTCUSDT`);
    assert.equal(futRes.status, 200);
    const futBody = await futRes.json();
    assert.equal(futBody.ok, true);
    assert.equal(futBody.available, true);
    assert.equal(futBody.fundingRatePct, 0.01);
    assert.equal(futBody.openInterest.valueUsdt, 240037500); // 2500 * 96015

    const spotFutRes = await fetch(`${url}/api/v1/intel/futures/SPOTONLY`);
    assert.equal(spotFutRes.status, 200);
    const spotFutBody = await spotFutRes.json();
    assert.equal(spotFutBody.ok, true);
    assert.equal(spotFutBody.available, false);
    assert.equal(spotFutBody.reason, 'no_futures_contract');

    // 4. WebSocket /ws depth:BTCUSDT and trades:BTCUSDT lifecycle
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
          reject(new Error('Timed out waiting for WS message'));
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

    wsClient.send(
      JSON.stringify({
        op: 'subscribe',
        channels: ['depth:BTCUSDT', 'trades:BTCUSDT'],
      })
    );

    const subAck = await waitForMessage((m) => m.type === 'subscribed');
    assert.deepEqual(subAck.channels, ['depth:BTCUSDT', 'trades:BTCUSDT']);

    // Initial snapshots delivered on subscribe
    const depthSnap = await waitForMessage(
      (m) => m.type === 'depth' && m.channel === 'depth:BTCUSDT' && m.isSnapshot === true
    );
    assert.equal(depthSnap.data.lastUpdateId, 500);
    assert.equal(depthSnap.data.bestBid, 96000);

    const tradesSnap = await waitForMessage(
      (m) => m.type === 'trades:snapshot' && m.channel === 'trades:BTCUSDT'
    );
    assert.equal(tradesSnap.trades.length, 2);

    // Verify single combined upstream WS received SUBSCRIBE frames for both streams
    assert.equal(mgr.getDepthSubscriptionCount('BTCUSDT'), 1);
    assert.equal(mgr.getAggTradeSubscriptionCount('BTCUSDT'), 1);
    assert.ok(sentWsFrames.some((f) => f.method === 'SUBSCRIBE' && f.params[0] === 'btcusdt@depth@100ms'));
    assert.ok(sentWsFrames.some((f) => f.method === 'SUBSCRIBE' && f.params[0] === 'btcusdt@aggTrade'));
    assert.ok(mgr._buildCombinedWsUrl('binance').includes('btcusdt@depth@100ms'));
    assert.ok(mgr._buildCombinedWsUrl('binance').includes('btcusdt@aggTrade'));

    // Clear received array and ingest live upstream depthUpdate + aggTrade frames
    received.length = 0;

    mgr.ingestWsPayload(
      {
        stream: 'btcusdt@depth@100ms',
        data: {
          e: 'depthUpdate',
          E: Date.now(),
          s: 'BTCUSDT',
          U: 501,
          u: 505,
          b: [['96005.00', '5.0']],
          a: [['96010.00', '0']], // Deletes 96010 ask -> bestAsk becomes 96020!
        },
      },
      'binance'
    );

    mgr.ingestWsPayload(
      {
        stream: 'btcusdt@aggTrade',
        data: {
          e: 'aggTrade',
          E: Date.now(),
          s: 'BTCUSDT',
          a: 9001,
          p: '96018.00',
          q: '0.50',
          T: Date.now(),
          m: false, // Aggressor BUY (48,009 USDT)
        },
      },
      'binance'
    );

    const liveDepthMsg = await waitForMessage(
      (m) => m.type === 'depth' && m.channel === 'depth:BTCUSDT' && m.data.lastUpdateId === 505
    );
    assert.equal(liveDepthMsg.data.bestBid, 96005);
    assert.equal(liveDepthMsg.data.bestAsk, 96020);

    const liveTradesMsg = await waitForMessage(
      (m) => m.type === 'trades:delta' && m.channel === 'trades:BTCUSDT'
    );
    assert.equal(liveTradesMsg.trades.length, 1);
    assert.equal(liveTradesMsg.trades[0].side, 'BUY');
    assert.equal(liveTradesMsg.trades[0].valueUsdt, 48009);
    assert.equal(liveTradesMsg.largeTrades.length, 1);

    // Disconnect WS client and verify refCounts drop to 0 and UNSUBSCRIBE frames fire
    await new Promise((resolve) => {
      wsClient.once('close', resolve);
      wsClient.close();
    });
    await new Promise((r) => setTimeout(r, 30));

    assert.equal(mgr.getDepthSubscriptionCount('BTCUSDT'), 0);
    assert.equal(mgr.getAggTradeSubscriptionCount('BTCUSDT'), 0);
    assert.ok(sentWsFrames.some((f) => f.method === 'UNSUBSCRIBE' && f.params[0] === 'btcusdt@depth@100ms'));
    assert.ok(sentWsFrames.some((f) => f.method === 'UNSUBSCRIBE' && f.params[0] === 'btcusdt@aggTrade'));
  } finally {
    await gateway.close();
  }
});
