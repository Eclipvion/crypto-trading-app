const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const { createUpstreamManager, UPSTREAM_STATES } = require('../src/services/upstreamManager');
const { createServer } = require('../server');
const {
  resolveWorkerCount,
  createPrimaryCoordinator,
  createIpcUpstreamMirror,
} = require('../cluster');

test('API Gateway serves pre-serialized micro-cache HIT, ETag 304, coalesces concurrent GET bursts, and bypasses private routes', async () => {
  let exchangeInfoCalls = 0;
  let tickersCalls = 0;

  const mockProvider = {
    getExchangeInfo: async () => {
      exchangeInfoCalls += 1;
      await new Promise((r) => setTimeout(r, 35));
      return [
        {
          symbol: 'BTCUSDT',
          baseAsset: 'BTC',
          quoteAsset: 'USDT',
          tickSize: '0.01',
          stepSize: '0.00001',
          minQty: '0.00001',
          minNotional: '5',
        },
      ];
    },
    getTickers: async () => {
      tickersCalls += 1;
      return [
        {
          symbol: 'BTCUSDT',
          baseAsset: 'BTC',
          price: 68500,
          openPrice: 67000,
          highPrice: 69000,
          lowPrice: 66800,
          priceChangePercent: 2.24,
          volume: 12000,
          quoteVolume: 822000000,
        },
      ];
    },
    getKlines: async () => [],
  };

  const upstream = createUpstreamManager({
    providers: {
      binance: mockProvider,
      'binance-vision': mockProvider,
      bybit: mockProvider,
      okx: mockProvider,
    },
  });

  const srv = createServer({
    startUpstream: false,
    upstreamManager: upstream,
    dbPath: ':memory:',
    rateLimitMaxPerMin: 5000,
  });

  const { url } = await srv.listen(0, '127.0.0.1');

  try {
    // 1. Fire 10 concurrent GET /api/v1/market/exchange-info requests -> 1 MISS + 9 COALESCED
    const burstResponses = await Promise.all(
      Array.from({ length: 10 }, () => fetch(`${url}/api/v1/market/exchange-info`))
    );

    const cacheHeaders = burstResponses.map((r) => r.headers.get('x-gateway-cache'));
    const missCount = cacheHeaders.filter((h) => h === 'MISS').length;
    const coalescedCount = cacheHeaders.filter((h) => h === 'COALESCED').length;

    assert.equal(exchangeInfoCalls, 1, 'Expected 10 concurrent requests to coalesce into 1 upstream call');
    assert.equal(missCount, 1);
    assert.equal(coalescedCount, 9);

    const firstRes = burstResponses[0];
    assert.ok(firstRes.headers.get('x-request-id'));
    assert.ok(firstRes.headers.get('x-response-time')?.endsWith('ms'));
    assert.equal(firstRes.headers.get('x-worker-pid'), String(process.pid));

    const etag = firstRes.headers.get('etag');
    assert.ok(etag && etag.startsWith('W/"'));

    // 2. Subsequent request hits hot RAM micro-cache (HIT)
    const hitRes = await fetch(`${url}/api/v1/market/exchange-info`);
    assert.equal(hitRes.status, 200);
    assert.equal(hitRes.headers.get('x-gateway-cache'), 'HIT');
    const hitJson = await hitRes.json();
    assert.equal(hitJson.ok, true);
    assert.equal(hitJson.count, 1);
    assert.equal(exchangeInfoCalls, 1);

    // 3. Conditional ETag request returns 304 Not Modified with zero body
    const notModRes = await fetch(`${url}/api/v1/market/exchange-info`, {
      headers: { 'If-None-Match': etag },
    });
    assert.equal(notModRes.status, 304);
    assert.equal(notModRes.headers.get('x-gateway-cache'), 'HIT');
    const notModText = await notModRes.text();
    assert.equal(notModText, '');

    // 4. Private/user-scoped portfolio & gateway stats routes MUST ALWAYS BYPASS micro-cache
    const p1 = await fetch(`${url}/api/v1/portfolio/summary`);
    const p2 = await fetch(`${url}/api/v1/portfolio/summary`);
    assert.equal(p1.headers.get('x-gateway-cache'), 'BYPASS');
    assert.equal(p2.headers.get('x-gateway-cache'), 'BYPASS');

    const statsRes = await fetch(`${url}/api/v1/gateway/stats`);
    assert.equal(statsRes.headers.get('x-gateway-cache'), 'BYPASS');
    const stats = await statsRes.json();
    assert.equal(stats.ok, true);
    assert.equal(stats.workerPid, process.pid);
    assert.ok(stats.cacheHits >= 2);
    assert.equal(stats.coalescedRequests, 9);
    assert.equal(stats.notModified304, 1);
    assert.equal(tickersCalls, 0);
  } finally {
    await srv.close();
  }
});

test('Cluster Coordinator + IPC Upstream Mirror fan out 1 shared exchange stream across N workers and clean up dead worker subscriptions', async () => {
  assert.equal(resolveWorkerCount('3', 8), 3);
  assert.equal(resolveWorkerCount(undefined, 8), 4);
  assert.equal(resolveWorkerCount(undefined, 1), 2);

  const primaryUpstream = createUpstreamManager();
  primaryUpstream._setState(UPSTREAM_STATES.LIVE, 'binance');
  primaryUpstream.seedTickers(
    [{ symbol: 'BTCUSDT', baseAsset: 'BTC', price: 70123.45, priceChangePercent: 3.1 }],
    'binance'
  );

  const primaryPaperEvents = new EventEmitter();
  const primaryAlertEvents = new EventEmitter();

  const workerListeners = new Map(); // workerId -> fn(msg)
  const makeMockWorker = (id) => ({
    id,
    connected: true,
    isConnected() {
      return this.connected;
    },
    send(msg) {
      const handler = workerListeners.get(id);
      if (handler) handler(msg);
    },
  });

  const worker1 = makeMockWorker(1);
  const worker2 = makeMockWorker(2);
  const activeWorkers = [worker1, worker2];

  const coordinator = createPrimaryCoordinator({
    primaryUpstream,
    paperTradeEngine: primaryPaperEvents,
    alertPushService: primaryAlertEvents,
    getWorkers: () => activeWorkers,
  });

  const mirror1 = createIpcUpstreamMirror({
    sendToPrimary: (msg) => coordinator.handleWorkerMessage(1, msg),
  });
  const mirror2 = createIpcUpstreamMirror({
    sendToPrimary: (msg) => coordinator.handleWorkerMessage(2, msg),
  });

  const worker1PaperEvents = new EventEmitter();
  const worker2AlertEvents = new EventEmitter();

  workerListeners.set(1, (msg) =>
    mirror1.handlePrimaryMessage(msg, { paperTradeEngine: worker1PaperEvents })
  );
  workerListeners.set(2, (msg) =>
    mirror2.handlePrimaryMessage(msg, { alertPushService: worker2AlertEvents })
  );

  try {
    // 1. Hydrate both workers from Primary
    coordinator.hydrateWorker(worker1);
    coordinator.hydrateWorker(worker2);

    assert.equal(mirror1.mirror.getHealth().upstreamState, UPSTREAM_STATES.LIVE);
    assert.equal(mirror2.mirror.getCachedTickers()[0].price, 70123.45);

    // 2. Live ticker broadcast updates all workers simultaneously from 1 Primary stream
    const updated = primaryUpstream.seedTickers(
      [{ symbol: 'ETHUSDT', baseAsset: 'ETH', price: 3580.25, priceChangePercent: 1.8 }],
      'binance'
    );
    primaryUpstream.emit('tickers', updated);

    const ethOnW1 = await mirror1.mirror.getTicker('ETHUSDT');
    const ethOnW2 = await mirror2.mirror.getTicker('ETHUSDT');
    assert.equal(ethOnW1.price, 3580.25);
    assert.equal(ethOnW2.price, 3580.25);

    // 3. Ref-counted stream subscriptions across workers -> Primary
    mirror1.mirror.subscribeSymbolKline('BTCUSDT', '15m');
    mirror1.mirror.subscribeSymbolKline('BTCUSDT', '15m'); // 2nd local client on worker 1
    mirror2.mirror.subscribeSymbolKline('BTCUSDT', '15m'); // 1st local client on worker 2
    assert.equal(
      primaryUpstream.getSubscriptionCount('BTCUSDT', '15m'),
      2,
      'Primary tracks 1 ref per subscribed worker'
    );

    // Simulate worker 1 crash -> Primary releases worker 1's held subscription automatically
    worker1.connected = false;
    coordinator.releaseWorkerSubscriptions(1);
    assert.equal(primaryUpstream.getSubscriptionCount('BTCUSDT', '15m'), 1);

    // Worker 2 unsubscribes -> Primary drops to 0
    mirror2.mirror.unsubscribeSymbolKline('BTCUSDT', '15m');
    assert.equal(primaryUpstream.getSubscriptionCount('BTCUSDT', '15m'), 0);

    // 4. Primary 24/7 portfolio & alert events relay cleanly to live workers
    let relayedAlert = null;
    worker2AlertEvents.once('alert:triggered', (ev) => {
      relayedAlert = ev;
    });
    primaryAlertEvents.emit('alert:triggered', { id: 'alt_1', symbol: 'BTCUSDT' });
    assert.equal(relayedAlert?.id, 'alt_1');
  } finally {
    coordinator.detach();
  }
});
