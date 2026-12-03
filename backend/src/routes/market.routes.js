const express = require('express');
const { isSupportedInterval, normalizeInterval } = require('../providers/providerUtils');
const { getLanAddresses } = require('../config/networkInfo');

function createMarketRouter({ upstreamManager, taWorkerService, alertPushService = null }) {
  const router = express.Router();

  // GET /api/v1/health
  router.get('/v1/health', (_req, res) => {
    const pushStatus =
      alertPushService && typeof alertPushService.getStatus === 'function'
        ? alertPushService.getStatus()
        : null;
    res.json({
      ...upstreamManager.getHealth(),
      lanAddresses: getLanAddresses().map((x) => x.address),
      vapidPublicKey: pushStatus ? pushStatus.vapidPublicKey : null,
      pushEnabled: pushStatus ? Boolean(pushStatus.pushEnabled) : false,
    });
  });

  // GET /api/v1/market/exchange-info
  router.get('/v1/market/exchange-info', async (req, res, next) => {
    try {
      const info = await upstreamManager.getExchangeInfo(req.query.refresh === 'true');
      res.json({
        ok: true,
        source: info.source,
        updatedAt: info.updatedAt,
        count: info.symbols.length,
        symbols: info.symbols,
        data: info.symbols,
      });
    } catch (err) {
      next(err);
    }
  });

  // GET /api/v1/market/tickers
  router.get('/v1/market/tickers', async (req, res, next) => {
    try {
      const result = await upstreamManager.getTickers(req.query.refresh === 'true');
      let list = result.tickers;

      if (req.query.category && req.query.category !== 'All') {
        const cat = String(req.query.category).trim().toLowerCase();
        list = list.filter((t) => String(t.category || '').toLowerCase() === cat);
      }

      if (req.query.search) {
        const q = String(req.query.search).trim().toUpperCase();
        list = list.filter((t) => t.symbol.includes(q) || t.baseAsset.includes(q));
      }

      if (req.query.limit) {
        const lim = Math.min(Math.max(1, Number(req.query.limit) || list.length), 2000);
        list = list.slice(0, lim);
      }

      res.json({
        ok: true,
        source: result.source,
        updatedAt: result.updatedAt,
        count: list.length,
        tickers: list,
        data: list,
      });
    } catch (err) {
      next(err);
    }
  });

  // GET /api/v1/market/ticker/:symbol
  router.get('/v1/market/ticker/:symbol', async (req, res, next) => {
    try {
      const ticker = await upstreamManager.getTicker(req.params.symbol);
      if (!ticker) {
        return res.status(404).json({
          ok: false,
          error: `Ticker not found for symbol: ${req.params.symbol}`,
        });
      }
      return res.json({
        ok: true,
        ticker,
        data: ticker,
      });
    } catch (err) {
      return next(err);
    }
  });

  // GET /api/v1/market/klines?symbol=BTCUSDT&interval=1h&limit=500
  router.get('/v1/market/klines', async (req, res, next) => {
    try {
      const rawSymbol = req.query.symbol;
      if (!rawSymbol) {
        return res.status(400).json({
          ok: false,
          error: 'Query parameter "symbol" is required (e.g. BTCUSDT)',
        });
      }

      const rawInterval = req.query.interval || '1h';
      if (!isSupportedInterval(rawInterval)) {
        return res.status(400).json({
          ok: false,
          error: `Unsupported interval: ${rawInterval}`,
        });
      }

      const interval = normalizeInterval(rawInterval);
      const limit = Math.min(Math.max(1, Number(req.query.limit) || 500), 1000);

      const klineData = await upstreamManager.getKlines(rawSymbol, interval, limit);
      return res.json({
        ok: true,
        symbol: klineData.symbol,
        interval: klineData.interval,
        source: klineData.source,
        updatedAt: klineData.updatedAt,
        fromCache: klineData.fromCache,
        count: klineData.candles.length,
        candles: klineData.candles,
        data: klineData.candles,
      });
    } catch (err) {
      return next(err);
    }
  });

  // GET /api/v1/market/indicators?symbol=BTCUSDT&interval=1h&series=false
  router.get('/v1/market/indicators', async (req, res, next) => {
    try {
      const rawSymbol = req.query.symbol;
      if (!rawSymbol) {
        return res.status(400).json({
          ok: false,
          error: 'Query parameter "symbol" is required (e.g. BTCUSDT)',
        });
      }

      const rawInterval = req.query.interval || '1h';
      if (!isSupportedInterval(rawInterval)) {
        return res.status(400).json({
          ok: false,
          error: `Unsupported interval: ${rawInterval}`,
        });
      }

      const interval = normalizeInterval(rawInterval);
      const includeSeries = req.query.series === 'true' || req.query.series === '1';

      const klineData = await upstreamManager.getKlines(rawSymbol, interval, 500);
      const indicators = await taWorkerService.compute(klineData.candles, includeSeries);

      return res.json({
        ok: true,
        symbol: klineData.symbol,
        interval: klineData.interval,
        source: klineData.source,
        updatedAt: klineData.updatedAt,
        candleCount: klineData.candles.length,
        indicators,
        data: indicators,
      });
    } catch (err) {
      return next(err);
    }
  });

  // Legacy GET /api/market-data/:symbol routed to cached ticker for backward compatibility
  router.get('/market-data/:symbol', async (req, res, next) => {
    try {
      const ticker = await upstreamManager.getTicker(req.params.symbol);
      if (!ticker) {
        return res.status(404).json({
          ok: false,
          error: `Market data not found for symbol: ${req.params.symbol}`,
        });
      }

      const priceDiff = ticker.openPrice > 0 ? ticker.price - ticker.openPrice : 0;
      return res.json({
        symbol: ticker.symbol,
        baseAsset: ticker.baseAsset,
        price: ticker.price,
        lastPrice: String(ticker.price),
        openPrice: String(ticker.openPrice),
        highPrice: String(ticker.highPrice),
        lowPrice: String(ticker.lowPrice),
        priceChange: String(priceDiff),
        priceChangePercent: String(ticker.priceChangePercent),
        volume: String(ticker.volume),
        quoteVolume: String(ticker.quoteVolume),
        count: ticker.count,
        category: ticker.category,
        source: ticker.source,
        updatedAt: ticker.updatedAt,
      });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

module.exports = {
  createMarketRouter,
};
