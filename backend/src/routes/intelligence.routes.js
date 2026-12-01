const express = require('express');
const { normalizeSymbol } = require('../providers/providerUtils');

function createIntelligenceRouter({
  depthSyncService,
  tradesBufferService,
  futuresProvider,
}) {
  const router = express.Router();

  // GET /api/v1/intel/depth/:symbol
  router.get('/depth/:symbol', async (req, res, next) => {
    try {
      const normSymbol = normalizeSymbol(req.params.symbol);
      if (!normSymbol) {
        return res.status(400).json({
          ok: false,
          error: 'Valid symbol parameter is required (e.g. BTCUSDT)',
        });
      }

      const limit = req.query.limit
        ? Math.min(Math.max(1, Number(req.query.limit) || 20), 50)
        : 20;
      const forceRefresh = req.query.refresh === 'true';

      const book = await depthSyncService.getDepth(normSymbol, { limit, forceRefresh });
      return res.json({
        ok: true,
        ...book,
        depth: book,
        data: book,
      });
    } catch (err) {
      return next(err);
    }
  });

  // GET /api/v1/intel/large-trades/:symbol?minValueUsdt=25000&limit=50
  router.get('/large-trades/:symbol', async (req, res, next) => {
    try {
      const normSymbol = normalizeSymbol(req.params.symbol);
      if (!normSymbol) {
        return res.status(400).json({
          ok: false,
          error: 'Valid symbol parameter is required (e.g. BTCUSDT)',
        });
      }

      const minValueUsdt =
        req.query.minValueUsdt !== undefined
          ? Math.max(0, Number(req.query.minValueUsdt) || 0)
          : 10000;
      const limit = Math.min(Math.max(1, Number(req.query.limit) || 50), 200);
      const forceRefresh = req.query.refresh === 'true';

      const result = await tradesBufferService.getLargeTrades(normSymbol, {
        minValueUsdt,
        limit,
        forceRefresh,
      });

      return res.json({
        ok: true,
        symbol: result.symbol,
        minValueUsdt: result.minValueUsdt,
        limit,
        source: result.source,
        updatedAt: result.updatedAt,
        count: result.trades.length,
        trades: result.trades,
        largeTrades: result.trades,
        data: result.trades,
      });
    } catch (err) {
      return next(err);
    }
  });

  // GET /api/v1/intel/trades/:symbol (recent + large trades snapshot convenience endpoint)
  router.get('/trades/:symbol', async (req, res, next) => {
    try {
      const normSymbol = normalizeSymbol(req.params.symbol);
      if (!normSymbol) {
        return res.status(400).json({
          ok: false,
          error: 'Valid symbol parameter is required (e.g. BTCUSDT)',
        });
      }

      const limit = Math.min(Math.max(1, Number(req.query.limit) || 80), 200);
      const forceRefresh = req.query.refresh === 'true';
      const snap = await tradesBufferService.getSnapshot(normSymbol, { limit, forceRefresh });

      return res.json({
        ok: true,
        symbol: snap.symbol,
        source: snap.source,
        updatedAt: snap.updatedAt,
        count: snap.trades.length,
        trades: snap.trades,
        largeTrades: snap.largeTrades,
        data: snap.trades,
      });
    } catch (err) {
      return next(err);
    }
  });

  // GET /api/v1/intel/futures/:symbol
  router.get('/futures/:symbol', async (req, res, next) => {
    try {
      const normSymbol = normalizeSymbol(req.params.symbol);
      if (!normSymbol) {
        return res.status(400).json({
          ok: false,
          error: 'Valid symbol parameter is required (e.g. BTCUSDT)',
        });
      }

      const forceRefresh = req.query.refresh === 'true';
      const intel = await futuresProvider.getFuturesIntel(normSymbol, { forceRefresh });

      return res.json({
        ok: true,
        ...intel,
        futures: intel,
        data: intel,
      });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

module.exports = {
  createIntelligenceRouter,
};
