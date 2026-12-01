const express = require('express');

function createScreenerRouter({ screenerService }) {
  const router = express.Router();

  // GET /api/v1/screener/snapshot
  router.get('/snapshot', async (req, res, next) => {
    try {
      const snapshot = await screenerService.getSnapshot({
        refresh: req.query.refresh === 'true',
        waitForIndicators:
          req.query.wait === 'true' || req.query.waitForIndicators === 'true',
        limit: req.query.limit !== undefined ? Number(req.query.limit) : undefined,
        includeOutsideTop100: req.query.includeOutsideTop100 === 'true',
        category: req.query.category,
        search: req.query.search,
      });

      return res.json({
        ok: true,
        ...snapshot,
        data: snapshot.items,
      });
    } catch (err) {
      return next(err);
    }
  });

  // GET /api/v1/screener/confluence/:symbol
  router.get('/confluence/:symbol', async (req, res, next) => {
    try {
      const result = await screenerService.getConfluence(req.params.symbol, {
        refresh: req.query.refresh === 'true',
      });

      return res.json({
        ok: true,
        ...result,
        data: result,
      });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

module.exports = {
  createScreenerRouter,
};
