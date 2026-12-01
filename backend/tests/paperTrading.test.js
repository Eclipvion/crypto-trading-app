const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const WebSocket = require('ws');

const { createSqliteDb, DEFAULT_WALLET } = require('../src/db/sqlite');
const { createPaperTradeEngine, PaperTradeError } = require('../src/services/paperTrade.engine');
const { createServer } = require('../server');

function createMockUpstream() {
  const bus = new EventEmitter();
  bus.running = false;
  bus.activeProvider = 'binance';
  bus.tickersMap = new Map();
  bus.exchangeInfoCache = {
    symbols: [
      {
        symbol: 'BTCUSDT',
        baseAsset: 'BTC',
        quoteAsset: 'USDT',
        tickSize: '0.10',
        stepSize: '0.001',
        minQty: '0.002',
        minNotional: '10',
      },
      {
        symbol: 'ETHUSDT',
        baseAsset: 'ETH',
        quoteAsset: 'USDT',
        tickSize: '0.01',
        stepSize: '0.01',
        minQty: '0.01',
        minNotional: '5',
      },
    ],
    updatedAt: Date.now(),
    source: 'binance',
  };
  bus.getCachedTickers = () => Array.from(bus.tickersMap.values());
  bus.getHealth = () => ({
    ok: true,
    activeProvider: 'binance',
    upstreamState: 'LIVE',
    measuredLatencyMs: 12,
    lastUpdatedAt: Date.now(),
    cachedTickersCount: bus.tickersMap.size,
  });
  bus.seedPrice = (symbol, price) => {
    const norm = String(symbol).toUpperCase();
    const tick = {
      symbol: norm,
      baseAsset: norm.replace(/USDT$/, ''),
      price: Number(price),
      updatedAt: Date.now(),
    };
    bus.tickersMap.set(norm, tick);
    bus.emit('tickers', [tick]);
    return tick;
  };
  bus.stop = async () => {};
  bus.start = async () => {};
  return bus;
}

async function jsonReq(baseUrl, method, routePath, body) {
  const res = await fetch(`${baseUrl}${routePath}`, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json')
    ? await res.json()
    : await res.text();
  return { status: res.status, headers: res.headers, data };
}

test('SQLite schema initializes all 8 tables, WAL pragma, foreign_keys, default $10,000 wallet, and nested transactions', () => {
  const tempDbPath = path.resolve(
    __dirname,
    `../data/test-paper-${Date.now()}-${Math.random().toString(16).slice(2)}.db`
  );

  const sqliteDb = createSqliteDb({ dbPath: tempDbPath });
  try {
    const tables = sqliteDb
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map((r) => r.name);

    const expectedTables = [
      'wallets',
      'orders',
      'positions',
      'trades_journal',
      'equity_snapshots',
      'alerts',
      'push_subscriptions',
      'user_preferences',
    ];
    for (const tbl of expectedTables) {
      assert.ok(tables.includes(tbl), `Missing SQLite table: ${tbl}`);
    }

    const journalMode = sqliteDb.prepare('PRAGMA journal_mode;').get();
    assert.equal(String(journalMode.journal_mode).toLowerCase(), 'wal');

    const fkMode = sqliteDb.prepare('PRAGMA foreign_keys;').get();
    assert.equal(fkMode.foreign_keys, 1);

    const wallet = sqliteDb.prepare("SELECT * FROM wallets WHERE id = 'default'").get();
    assert.equal(wallet.balance_usdt, 10000);
    assert.equal(wallet.initial_balance_usdt, 10000);
    assert.equal(wallet.realized_pnl, 0);
    assert.equal(wallet.spot_fee_rate, DEFAULT_WALLET.spotFeeRate);
    assert.equal(wallet.futures_maker_fee_rate, DEFAULT_WALLET.futuresMakerFeeRate);
    assert.equal(wallet.futures_taker_fee_rate, DEFAULT_WALLET.futuresTakerFeeRate);

    // Nested savepoint rollback preserves outer transaction
    const outerTx = sqliteDb.transaction(() => {
      sqliteDb
        .prepare('INSERT INTO user_preferences (key, value_json, updated_at) VALUES (?, ?, ?)')
        .run('theme', '"dark"', Date.now());

      const innerTx = sqliteDb.transaction(() => {
        sqliteDb
          .prepare('INSERT INTO user_preferences (key, value_json, updated_at) VALUES (?, ?, ?)')
          .run('broken', '"value"', Date.now());
        throw new Error('Abort inner savepoint');
      });

      assert.throws(() => innerTx(), /Abort inner savepoint/);
    });
    outerTx();

    const kept = sqliteDb
      .prepare("SELECT * FROM user_preferences WHERE key = 'theme'")
      .get();
    const rolledBack = sqliteDb
      .prepare("SELECT * FROM user_preferences WHERE key = 'broken'")
      .get();
    assert.ok(kept);
    assert.equal(rolledBack, undefined);
  } finally {
    sqliteDb.close();
    for (const suffix of ['', '-wal', '-shm']) {
      try {
        fs.unlinkSync(`${tempDbPath}${suffix}`);
      } catch (_err) {}
    }
  }
});

test('Market Long & Short orders, Spot vs Futures rules, fee deduction, and exchange filter enforcement', () => {
  const sqliteDb = createSqliteDb({ dbPath: ':memory:' });
  const upstream = createMockUpstream();
  const engine = createPaperTradeEngine({ sqliteDb, upstreamManager: upstream });

  try {
    // 1. Missing live price -> MUST throw 400 and NEVER invent a price
    assert.throws(
      () =>
        engine.placeOrder({
          symbol: 'BTCUSDT',
          marketType: 'futures',
          side: 'long',
          orderType: 'market',
          quantity: 0.1,
          leverage: 10,
        }),
      (err) => err instanceof PaperTradeError && err.status === 400
    );

    // Seed real BTC price = 50000.04 -> tickSize 0.10 rounds to 50000.0
    upstream.seedPrice('BTCUSDT', 50000.04);

    // 2. Spot short rejected; Spot forces leverage = 1
    assert.throws(
      () =>
        engine.placeOrder({
          symbol: 'BTCUSDT',
          marketType: 'spot',
          side: 'short',
          orderType: 'market',
          quantity: 0.01,
        }),
      /Spot market does not support short/
    );

    // 3. Enforce minQty (0.002) and minNotional ($10)
    assert.throws(
      () =>
        engine.placeOrder({
          symbol: 'BTCUSDT',
          marketType: 'futures',
          side: 'long',
          orderType: 'market',
          quantity: 0.001, // < minQty 0.002
          leverage: 5,
        }),
      /below minimum/
    );

    upstream.seedPrice('ETHUSDT', 2000);
    assert.throws(
      () =>
        engine.placeOrder({
          symbol: 'ETHUSDT',
          marketType: 'spot',
          side: 'long',
          orderType: 'market',
          quantity: 0.002, // rounds to 0 on stepSize 0.01 -> < minNotional $5
        }),
      /below minimum/
    );

    // 4. Spot Long forces leverage=1 and deducts 0.1% spot fee
    const spotRes = engine.placeOrder({
      symbol: 'ETHUSDT',
      marketType: 'spot',
      side: 'long',
      orderType: 'market',
      quantity: 1.009, // floors to 1.00 on stepSize 0.01
      leverage: 25, // forced to 1 on spot
    });
    assert.equal(spotRes.position.leverage, 1);
    assert.equal(spotRes.position.quantity, 1);
    assert.equal(spotRes.position.marginUsdt, 2000);
    assert.equal(spotRes.position.liqPrice, null);
    assert.equal(spotRes.order.feeUsdt, 2); // 2000 * 0.001 = $2.00
    assert.equal(spotRes.summary.availableBalance, 7998); // 10000 - 2000 - 2

    // 5. Futures Short via marginUsdt sizing + 0.05% taker fee
    // marginUsdt = 500, leverage = 10, price = 50000 -> qty = (500 * 10) / 50000 = 0.100 BTC
    const shortRes = engine.placeOrder({
      symbol: 'BTCUSDT',
      marketType: 'futures',
      side: 'short',
      orderType: 'market',
      marginUsdt: 500,
      leverage: 10,
      tpPrice: 45000,
      slPrice: 52000,
    });
    assert.equal(shortRes.position.side, 'short');
    assert.equal(shortRes.position.quantity, 0.1);
    assert.equal(shortRes.position.marginUsdt, 500);
    // Notional = 5000, taker fee = 5000 * 0.0005 = 2.5 USDT
    assert.equal(shortRes.order.feeUsdt, 2.5);
    assert.equal(shortRes.summary.availableBalance, 7998 - 500 - 2.5); // 7495.5
    // Short 10x liqPrice = 50000 * (1 + 0.1 - 0.004) = 54800
    assert.equal(shortRes.position.liqPrice, 54800);
  } finally {
    engine.shutdown();
    sqliteDb.close();
  }
});

test('25% partial close, 50% partial close, and 100% full close maintain exact decimal accounting', () => {
  const sqliteDb = createSqliteDb({ dbPath: ':memory:' });
  const upstream = createMockUpstream();
  const engine = createPaperTradeEngine({ sqliteDb, upstreamManager: upstream });

  try {
    upstream.seedPrice('BTCUSDT', 50000);

    // Open 1.000 BTC Long @ 50,000, 10x leverage -> margin = 5,000, entry fee = 25, avail = 4,975
    const opened = engine.placeOrder({
      symbol: 'BTCUSDT',
      marketType: 'futures',
      side: 'long',
      orderType: 'market',
      quantity: 1,
      leverage: 10,
    });
    const posId = opened.position.id;
    assert.equal(opened.summary.availableBalance, 4975);

    // Move BTC to 52,000 -> close 25% (0.250 BTC)
    // releasedMargin = 1250, grossPnl = (52000 - 50000) * 0.25 = +500
    // exitFee = 52000 * 0.25 * 0.0005 = 6.50 -> netPnl = +493.50
    // returned to wallet = 1250 + 493.50 = 1743.50 -> avail = 4975 + 1743.50 = 6718.50
    upstream.seedPrice('BTCUSDT', 52000);
    const close25 = engine.closePosition(posId, { fraction: 0.25 });
    assert.equal(close25.trade.action, 'partial_close');
    assert.equal(close25.trade.quantity, 0.25);
    assert.equal(close25.trade.feeUsdt, 6.5);
    assert.equal(close25.trade.pnlUsdt, 493.5);
    assert.equal(close25.position.status, 'open');
    assert.equal(close25.position.quantity, 0.75);
    assert.equal(close25.position.marginUsdt, 3750);
    assert.equal(close25.summary.availableBalance, 6718.5);

    // Move BTC to 54,000 -> close 50% of remaining 0.750 BTC (= 0.375 BTC)
    // releasedMargin = 1875, grossPnl = (54000 - 50000) * 0.375 = +1500
    // exitFee = 54000 * 0.375 * 0.0005 = 10.125 -> netPnl = +1489.875
    // returned = 1875 + 1489.875 = 3364.875 -> avail = 6718.5 + 3364.875 = 10083.375
    upstream.seedPrice('BTCUSDT', 54000);
    const close50 = engine.closePosition(posId, { fraction: 0.5 });
    assert.equal(close50.trade.action, 'partial_close');
    assert.equal(close50.trade.quantity, 0.375);
    assert.equal(close50.trade.feeUsdt, 10.125);
    assert.equal(close50.trade.pnlUsdt, 1489.875);
    assert.equal(close50.position.status, 'open');
    assert.equal(close50.position.quantity, 0.375);
    assert.equal(close50.position.marginUsdt, 1875);
    assert.equal(close50.summary.availableBalance, 10083.375);

    // Move BTC to 51,000 -> close 100% of remaining 0.375 BTC
    // releasedMargin = 1875, grossPnl = (51000 - 50000) * 0.375 = +375
    // exitFee = 51000 * 0.375 * 0.0005 = 9.5625 -> netPnl = +365.4375
    // returned = 1875 + 365.4375 = 2240.4375 -> final balance = 10083.375 + 2240.4375 = 12323.8125
    upstream.seedPrice('BTCUSDT', 51000);
    const close100 = engine.closePosition(posId, { fraction: 1 });
    assert.equal(close100.trade.action, 'close');
    assert.equal(close100.position.status, 'closed');
    assert.equal(close100.position.quantity, 0);
    assert.equal(close100.position.marginUsdt, 0);
    assert.equal(close100.summary.openPositions.length, 0);
    assert.equal(close100.summary.availableBalance, 12323.8125);
    // Total realized PnL = 493.5 + 1489.875 + 365.4375 = 2348.8125
    assert.equal(close100.summary.realizedPnl, 2348.8125);
    // Final balance = 10000 - 25 (entry fee) + 2348.8125 = 12323.8125
    assert.equal(close100.summary.totalEquity, 12323.8125);
  } finally {
    engine.shutdown();
    sqliteDb.close();
  }
});

test('Limit order locks margin+makerFee, refunds on cancel, and fills with Maker fee on onPriceBatch, plus automatic TP, SL, and Liquidation', () => {
  const sqliteDb = createSqliteDb({ dbPath: ':memory:' });
  const upstream = createMockUpstream();
  const engine = createPaperTradeEngine({ sqliteDb, upstreamManager: upstream });

  const events = [];
  engine.on('portfolio:event', (ev) => events.push(ev));

  try {
    upstream.seedPrice('BTCUSDT', 50000);
    upstream.seedPrice('ETHUSDT', 3000);

    // 1. Resting Limit Long @ 48,000 for 0.5 BTC, 10x leverage
    // notional = 24,000 -> margin = 2,400, makerFeeReserve = 24,000 * 0.0002 = 4.80 -> locked = 2404.80
    const limLong = engine.placeOrder({
      symbol: 'BTCUSDT',
      marketType: 'futures',
      side: 'long',
      orderType: 'limit',
      price: 48000,
      quantity: 0.5,
      leverage: 10,
      tpPrice: 51000,
      slPrice: 46500,
    });
    assert.equal(limLong.order.status, 'open');
    assert.equal(limLong.order.lockedMarginUsdt, 2404.8);
    assert.equal(limLong.summary.availableBalance, 10000 - 2404.8); // 7595.2
    assert.equal(limLong.summary.totalEquity, 10000); // Locked margin still counts toward equity before fill!

    // 2. Resting Limit Short on ETH @ 3,200, then cancel -> full refund
    const limShort = engine.placeOrder({
      symbol: 'ETHUSDT',
      marketType: 'futures',
      side: 'short',
      orderType: 'limit',
      price: 3200,
      quantity: 1,
      leverage: 5,
    });
    assert.equal(limShort.order.status, 'open');
    const cancelled = engine.cancelOrder(limShort.order.id);
    assert.equal(cancelled.order.status, 'cancelled');
    assert.equal(cancelled.summary.availableBalance, 7595.2);

    // 3. Trigger Limit Long fill via onPriceBatch(Map) when BTC drops to 47,950
    engine.onPriceBatch(new Map([['BTCUSDT', { symbol: 'BTCUSDT', price: 47950 }]]));
    const afterFill = engine.getSummary();
    assert.equal(afterFill.openOrders.length, 0);
    assert.equal(afterFill.openPositions.length, 1);
    const filledPos = afterFill.openPositions[0];
    assert.equal(filledPos.entryPrice, 48000);
    assert.equal(filledPos.marginUsdt, 2400);
    // Maker fee paid = 4.80 -> availableBalance stays 7595.2
    assert.equal(afterFill.availableBalance, 7595.2);

    // 4. Trigger automatic Take-Profit when BTC rallies to 51,000
    engine.onPriceBatch([{ symbol: 'BTCUSDT', price: 51000 }]);
    const afterTp = engine.getSummary();
    assert.equal(afterTp.openPositions.length, 0);
    assert.ok(events.some((e) => e.eventType === 'tp_hit'));

    // 5. Open ETH Short @ 3,000 with SL = 3,150 -> trigger automatic Stop-Loss
    const ethShort = engine.placeOrder({
      symbol: 'ETHUSDT',
      marketType: 'futures',
      side: 'short',
      orderType: 'market',
      quantity: 2,
      leverage: 5,
      slPrice: 3150,
      tpPrice: 2700,
    });
    assert.equal(ethShort.position.status, 'open');

    // Invalid TP/SL direction rejected
    assert.throws(
      () => engine.updatePositionTpSl(ethShort.position.id, { tpPrice: 3200 }),
      /Take-profit/
    );

    upstream.seedPrice('ETHUSDT', 3160);
    assert.equal(engine.getSummary().openPositions.length, 0);
    assert.ok(events.some((e) => e.eventType === 'sl_hit'));

    // 6. Open 20x Futures Long on BTC @ 50,000 (no SL) -> trigger Simulated Liquidation
    // liqPrice = 50000 * (1 - 1/20 + 0.004) = 50000 * 0.954 = 47700
    upstream.seedPrice('BTCUSDT', 50000);
    const riskyLong = engine.placeOrder({
      symbol: 'BTCUSDT',
      marketType: 'futures',
      side: 'long',
      orderType: 'market',
      quantity: 0.2, // notional = 10,000, margin = 500, entry fee = 5
      leverage: 20,
    });
    assert.equal(riskyLong.position.liqPrice, 47700);
    const balanceBeforeLiq = riskyLong.summary.availableBalance;

    // Crash BTC to 47,600 <= 47,700 -> liquidated! Remaining $500 margin is lost, wallet balance protected!
    upstream.seedPrice('BTCUSDT', 47600);
    const afterLiq = engine.getSummary();
    assert.equal(afterLiq.openPositions.length, 0);
    assert.equal(afterLiq.availableBalance, balanceBeforeLiq);
    assert.ok(events.some((e) => e.eventType === 'liquidated'));

    // 7. Verify Win Rate, Profit Factor, avgWin, avgLoss, netRealizedPnl, and CSV export
    const journal = engine.getJournal();
    // Closed trades: 1 win (BTC TP), 2 losses (ETH SL + BTC Liquidation) => 3 total closed trades
    assert.equal(journal.totalTrades, 3);
    assert.equal(journal.winCount, 1);
    assert.equal(journal.lossCount, 2);
    assert.equal(journal.winRatePct, 33.33);
    assert.ok(journal.profitFactor > 0);
    const expectedPf = Number(
      (journal.grossWinsUsdt / Math.abs(journal.grossLossesUsdt)).toFixed(4)
    );
    assert.equal(journal.profitFactor, expectedPf);
    assert.ok(journal.avgWinUsdt > 0);
    assert.ok(journal.avgLossUsdt < 0);
    assert.ok(journal.equityCurve.length >= 5);

    const csv = engine.exportCsv();
    const csvLines = csv.trim().split('\n');
    assert.ok(csvLines[0].startsWith('id,executedAt,isoTime,symbol,marketType,side,action'));
    // 3 opens + 3 closes = 6 journal rows + 1 header = 7 lines
    assert.equal(csvLines.length, 7);
    assert.ok(csv.includes('tp_hit'));
    assert.ok(csv.includes('sl_hit'));
    assert.ok(csv.includes('liquidated'));
  } finally {
    engine.shutdown();
    sqliteDb.close();
  }
});

test('End-to-end Portfolio & Sync REST routes + WebSocket portfolio:events channel + atomic import-local', async () => {
  const upstream = createMockUpstream();
  upstream.seedPrice('BTCUSDT', 60000);
  upstream.seedPrice('ETHUSDT', 3000);

  const gateway = createServer({
    startUpstream: false,
    upstreamManager: upstream,
    dbPath: ':memory:',
  });

  const { url, wsUrl } = await gateway.listen(0, '127.0.0.1');
  const wsEvents = [];
  const ws = new WebSocket(wsUrl);

  try {
    await new Promise((resolve, reject) => {
      ws.once('open', resolve);
      ws.once('error', reject);
    });

    const subscribedAck = new Promise((resolve) => {
      ws.on('message', (raw) => {
        const frame = JSON.parse(raw.toString());
        if (frame.type === 'subscribed') {
          resolve(frame);
        } else if (frame.type === 'portfolio:event') {
          wsEvents.push(frame);
        }
      });
    });

    ws.send(JSON.stringify({ op: 'subscribe', channels: ['portfolio:events'] }));
    const subFrame = await subscribedAck;
    assert.deepEqual(subFrame.channels, ['portfolio:events']);

    // 1. Summary, Top-up, and Fee update
    const initSum = await jsonReq(url, 'GET', '/api/v1/portfolio/summary');
    assert.equal(initSum.status, 200);
    assert.equal(initSum.data.availableBalance, 10000);

    const topup = await jsonReq(url, 'POST', '/api/v1/portfolio/wallet/topup', {
      amountUsdt: 5000,
    });
    assert.equal(topup.status, 200);
    assert.equal(topup.data.availableBalance || topup.data.summary.availableBalance, 15000);

    const fees = await jsonReq(url, 'PATCH', '/api/v1/portfolio/wallet/fees', {
      futuresTakerFeeRate: 0.0004,
    });
    assert.equal(fees.status, 200);
    assert.equal(fees.data.wallet.futuresTakerFeeRate, 0.0004);

    // 2. Place Market Order & Limit Order over REST
    const mktOrd = await jsonReq(url, 'POST', '/api/v1/portfolio/orders', {
      symbol: 'BTCUSDT',
      marketType: 'futures',
      side: 'long',
      orderType: 'market',
      quantity: 0.1,
      leverage: 10,
      tpPrice: 63000,
      slPrice: 58000,
    });
    assert.equal(mktOrd.status, 201);
    const posId = mktOrd.data.position.id;

    // Update TP/SL via PATCH
    const patched = await jsonReq(url, 'PATCH', `/api/v1/portfolio/positions/${posId}`, {
      tpPrice: 62000,
    });
    assert.equal(patched.status, 200);
    assert.equal(patched.data.position.tpPrice, 62000);

    // Partial close 50% via POST
    const closedHalf = await jsonReq(
      url,
      'POST',
      `/api/v1/portfolio/positions/${posId}/close`,
      { fraction: 0.5 }
    );
    assert.equal(closedHalf.status, 200);
    assert.equal(closedHalf.data.position.quantity, 0.05);

    // Trigger TP on remaining 50% via upstream price tick and verify WS broadcast!
    upstream.seedPrice('BTCUSDT', 62100);
    await new Promise((r) => setTimeout(r, 40));

    assert.ok(
      wsEvents.some((f) => f.eventType === 'order_filled'),
      'Expected order_filled WS event'
    );
    assert.ok(
      wsEvents.some((f) => f.eventType === 'tp_hit'),
      'Expected tp_hit WS event'
    );

    // Journal JSON & CSV over HTTP
    const journalJson = await jsonReq(url, 'GET', '/api/v1/portfolio/journal?format=json');
    assert.equal(journalJson.status, 200);
    assert.equal(journalJson.data.totalTrades, 2);

    const journalCsv = await jsonReq(url, 'GET', '/api/v1/portfolio/journal?format=csv');
    assert.equal(journalCsv.status, 200);
    assert.ok(
      String(journalCsv.headers.get('content-type')).includes('text/csv')
    );
    assert.ok(journalCsv.data.includes('BTCUSDT'));

    // 3. Preferences PUT & GET
    const putPref = await jsonReq(url, 'PUT', '/api/v1/sync/preferences/chartLayout', {
      value: { interval: '15m', showEma: true },
    });
    assert.equal(putPref.status, 200);

    const getPrefs = await jsonReq(url, 'GET', '/api/v1/sync/preferences');
    assert.equal(getPrefs.status, 200);
    assert.deepEqual(getPrefs.data.preferences.chartLayout, {
      interval: '15m',
      showEma: true,
    });

    // 4. Atomic rollback on invalid /api/v1/sync/import-local
    const failedImport = await jsonReq(url, 'POST', '/api/v1/sync/import-local', {
      wallet: { balanceUsdt: 99999, initialBalanceUsdt: 99999 },
      openPositions: [{ symbol: 'BTCUSDT', entryPrice: -100, quantity: 0 }], // invalid!
    });
    assert.equal(failedImport.status, 400);

    const checkNotCorrupted = await jsonReq(url, 'GET', '/api/v1/portfolio/summary');
    assert.notEqual(
      checkNotCorrupted.data.wallet.initialBalanceUsdt,
      99999,
      'Transaction must roll back wallet changes on failed import'
    );

    // 5. Valid /api/v1/sync/import-local + /api/v1/sync/export-all
    const validImport = await jsonReq(url, 'POST', '/api/v1/sync/import-local', {
      wallet: {
        balanceUsdt: 8500,
        initialBalanceUsdt: 10000,
        realizedPnl: 250,
      },
      openPositions: [
        {
          id: 'pos_imported_1',
          symbol: 'ETHUSDT',
          marketType: 'futures',
          side: 'long',
          entryPrice: 2900,
          quantity: 1,
          marginUsdt: 580,
          leverage: 5,
          tpPrice: 3300,
          slPrice: 2750,
        },
      ],
      openOrders: [
        {
          id: 'ord_imported_1',
          symbol: 'BTCUSDT',
          marketType: 'futures',
          side: 'long',
          orderType: 'limit',
          price: 55000,
          quantity: 0.1,
          lockedMarginUsdt: 551.1,
          leverage: 10,
        },
      ],
      trades: [
        {
          id: 'trd_imported_1',
          positionId: 'pos_hist_1',
          symbol: 'BTCUSDT',
          marketType: 'futures',
          side: 'long',
          action: 'close',
          execPrice: 61000,
          quantity: 0.25,
          feeUsdt: 6.1,
          pnlUsdt: 250,
          roePct: 16.67,
          executedAt: 1700000000000,
        },
      ],
      equityCurve: [
        {
          timestamp: 1700000000000,
          totalEquity: 10250,
          availableBalance: 10250,
          usedMargin: 0,
          unrealizedPnl: 0,
          realizedPnl: 250,
        },
      ],
      preferences: {
        favoriteSymbols: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'],
      },
    });
    assert.equal(validImport.status, 200);
    assert.equal(validImport.data.imported.openPositions, 1);
    assert.equal(validImport.data.imported.openOrders, 1);
    assert.equal(validImport.data.imported.trades, 1);
    assert.equal(validImport.data.summary.openPositions[0].liqPrice !== null, true);

    const exported = await jsonReq(url, 'GET', '/api/v1/sync/export-all');
    assert.equal(exported.status, 200);
    assert.equal(exported.data.wallet.balanceUsdt, 8500);
    assert.equal(exported.data.openPositions.length, 1);
    assert.equal(exported.data.openOrders.length, 1);
    assert.deepEqual(exported.data.preferences.favoriteSymbols, [
      'BTCUSDT',
      'ETHUSDT',
      'SOLUSDT',
    ]);

    // 6. Wallet Reset clears positions/orders/trades and restores clean state
    const resetRes = await jsonReq(url, 'POST', '/api/v1/portfolio/wallet/reset', {
      initialBalanceUsdt: 25000,
    });
    assert.equal(resetRes.status, 200);
    assert.equal(resetRes.data.summary.availableBalance, 25000);
    assert.equal(resetRes.data.summary.openPositions.length, 0);
    assert.equal(resetRes.data.summary.openOrders.length, 0);
  } finally {
    ws.close();
    await gateway.close();
  }
});
