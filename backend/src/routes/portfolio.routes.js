const express = require('express');

function createPortfolioRouter({ paperTradeEngine, upstreamManager }) {
  const router = express.Router();

  // GET /api/v1/portfolio/summary
  router.get('/summary', (req, res, next) => {
    try {
      const userId = req.userId || 'default';
      const summary = paperTradeEngine.getSummary(userId);
      return res.json({
        ok: true,
        userId,
        user: req.user || null,
        ...summary,
        summary,
        data: summary,
      });
    } catch (err) {
      return next(err);
    }
  });

  // POST /api/v1/portfolio/wallet/reset
  router.post('/wallet/reset', (req, res, next) => {
    try {
      const userId = req.userId || 'default';
      const summary = paperTradeEngine.resetWallet({
        ...(req.body || {}),
        userId,
      });
      return res.json({
        ok: true,
        wallet: summary.wallet,
        summary,
        data: summary,
      });
    } catch (err) {
      return next(err);
    }
  });

  // POST /api/v1/portfolio/wallet/topup
  router.post('/wallet/topup', (req, res, next) => {
    try {
      const userId = req.userId || 'default';
      const summary = paperTradeEngine.topUpWallet({
        ...(req.body || {}),
        userId,
      });
      return res.json({
        ok: true,
        wallet: summary.wallet,
        summary,
        data: summary,
      });
    } catch (err) {
      return next(err);
    }
  });

  // PATCH /api/v1/portfolio/wallet/fees
  router.patch('/wallet/fees', (req, res, next) => {
    try {
      const userId = req.userId || 'default';
      const wallet = paperTradeEngine.updateFeeRates(req.body || {}, userId);
      return res.json({
        ok: true,
        wallet,
        data: wallet,
      });
    } catch (err) {
      return next(err);
    }
  });

  // POST /api/v1/portfolio/orders
  router.post('/orders', async (req, res, next) => {
    try {
      const userId = req.userId || 'default';
      const body = req.body || {};
      if (
        upstreamManager &&
        upstreamManager.running &&
        body.symbol &&
        !paperTradeEngine.getLivePrice(body.symbol)
      ) {
        await upstreamManager.getTicker(body.symbol).catch(() => null);
      }

      const result = paperTradeEngine.placeOrder({
        ...body,
        userId,
      });
      return res.status(201).json({
        ok: true,
        ...result,
        data: result,
      });
    } catch (err) {
      return next(err);
    }
  });

  // DELETE /api/v1/portfolio/orders/:id
  router.delete('/orders/:id', (req, res, next) => {
    try {
      const userId = req.userId || 'default';
      const result = paperTradeEngine.cancelOrder(req.params.id, userId);
      return res.json({
        ok: true,
        ...result,
        data: result,
      });
    } catch (err) {
      return next(err);
    }
  });

  // PATCH /api/v1/portfolio/positions/:id
  router.patch('/positions/:id', (req, res, next) => {
    try {
      const userId = req.userId || 'default';
      const result = paperTradeEngine.updatePositionTpSl(
        req.params.id,
        req.body || {},
        userId
      );
      return res.json({
        ok: true,
        ...result,
        data: result,
      });
    } catch (err) {
      return next(err);
    }
  });

  // POST /api/v1/portfolio/positions/:id/close
  router.post('/positions/:id/close', async (req, res, next) => {
    try {
      const userId = req.userId || 'default';
      const body = req.body || {};
      let fraction = body.fraction;
      if (fraction === undefined && body.percentage !== undefined) {
        fraction = Number(body.percentage) / 100;
      }

      if (upstreamManager && upstreamManager.running) {
        const posRow = paperTradeEngine.stmts.getPositionById.get(req.params.id);
        if (posRow && !paperTradeEngine.getLivePrice(posRow.symbol)) {
          await upstreamManager.getTicker(posRow.symbol).catch(() => null);
        }
      }

      const result = paperTradeEngine.closePosition(req.params.id, {
        fraction: fraction !== undefined ? fraction : 1,
        userId,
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

  // GET /api/v1/portfolio/journal?format=json|csv
  router.get('/journal', (req, res, next) => {
    try {
      const userId = req.userId || 'default';
      const format = String(req.query.format || 'json')
        .toLowerCase()
        .trim();

      if (format === 'csv') {
        const csv = paperTradeEngine.exportCsv(userId);
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader(
          'Content-Disposition',
          'attachment; filename="eclipvion-trades-journal.csv"'
        );
        return res.status(200).send(csv);
      }

      const journal = paperTradeEngine.getJournal(userId);
      return res.json({
        ok: true,
        ...journal,
        data: journal,
      });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

module.exports = {
  createPortfolioRouter,
};
