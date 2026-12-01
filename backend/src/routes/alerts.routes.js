const express = require('express');

function createAlertsRouter({ alertPushService }) {
  const router = express.Router();

  // GET /api/v1/alerts/vapid-public-key
  router.get('/vapid-public-key', (_req, res, next) => {
    try {
      return res.json({
        ok: true,
        ...alertPushService.getStatus(),
      });
    } catch (err) {
      return next(err);
    }
  });

  // POST /api/v1/alerts/push-subscribe (must be declared before /:id routes)
  router.post('/push-subscribe', (req, res, next) => {
    try {
      const rawSub =
        req.body && typeof req.body === 'object' && req.body.subscription
          ? req.body.subscription
          : req.body;
      const subscription = alertPushService.savePushSubscription(rawSub || {});
      return res.json({
        ok: true,
        subscription,
        ...alertPushService.getStatus(),
      });
    } catch (err) {
      return next(err);
    }
  });

  // DELETE /api/v1/alerts/push-subscribe (must be declared before /:id routes)
  router.delete('/push-subscribe', (req, res, next) => {
    try {
      const endpoint = req.body?.endpoint || req.query?.endpoint;
      const removed = alertPushService.removePushSubscription(endpoint);
      return res.json({
        ok: true,
        removed,
        endpoint,
        ...alertPushService.getStatus(),
      });
    } catch (err) {
      return next(err);
    }
  });

  // GET /api/v1/alerts
  router.get('/', (_req, res, next) => {
    try {
      const alerts = alertPushService.listAlerts();
      return res.json({
        ok: true,
        alerts,
        data: alerts,
        ...alertPushService.getStatus(),
      });
    } catch (err) {
      return next(err);
    }
  });

  // POST /api/v1/alerts
  router.post('/', (req, res, next) => {
    try {
      const alert = alertPushService.createAlert(req.body || {});
      return res.status(201).json({
        ok: true,
        alert,
        data: alert,
      });
    } catch (err) {
      return next(err);
    }
  });

  // PATCH /api/v1/alerts/:id
  router.patch('/:id', (req, res, next) => {
    try {
      const alert = alertPushService.updateAlert(req.params.id, req.body || {});
      return res.json({
        ok: true,
        alert,
        data: alert,
      });
    } catch (err) {
      return next(err);
    }
  });

  // DELETE /api/v1/alerts/:id
  router.delete('/:id', (req, res, next) => {
    try {
      const deleted = alertPushService.deleteAlert(req.params.id);
      if (!deleted) {
        return res.status(404).json({
          ok: false,
          error: `Alert not found: ${req.params.id}`,
        });
      }
      return res.json({
        ok: true,
        deletedId: req.params.id,
      });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

module.exports = {
  createAlertsRouter,
};
