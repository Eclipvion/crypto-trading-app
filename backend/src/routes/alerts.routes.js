const express = require('express');

function createAlertsRouter({ alertPushService }) {
  const router = express.Router();

  // GET /api/v1/alerts/vapid-public-key
  router.get('/vapid-public-key', (req, res, next) => {
    try {
      const userId = req.userId || 'default';
      return res.json({
        ok: true,
        ...alertPushService.getStatus(userId),
      });
    } catch (err) {
      return next(err);
    }
  });

  // POST /api/v1/alerts/push-subscribe (must be declared before /:id routes)
  router.post('/push-subscribe', (req, res, next) => {
    try {
      const userId = req.userId || 'default';
      const rawSub =
        req.body && typeof req.body === 'object' && req.body.subscription
          ? req.body.subscription
          : req.body;
      const subscription = alertPushService.savePushSubscription(rawSub || {}, userId);
      return res.json({
        ok: true,
        subscription,
        ...alertPushService.getStatus(userId),
      });
    } catch (err) {
      return next(err);
    }
  });

  // DELETE /api/v1/alerts/push-subscribe (must be declared before /:id routes)
  router.delete('/push-subscribe', (req, res, next) => {
    try {
      const userId = req.userId || 'default';
      const endpoint = req.body?.endpoint || req.query?.endpoint;
      const removed = alertPushService.removePushSubscription(endpoint);
      return res.json({
        ok: true,
        removed,
        endpoint,
        ...alertPushService.getStatus(userId),
      });
    } catch (err) {
      return next(err);
    }
  });

  // GET /api/v1/alerts
  router.get('/', (req, res, next) => {
    try {
      const userId = req.userId || 'default';
      const alerts = alertPushService.listAlerts({ userId });
      return res.json({
        ok: true,
        alerts,
        data: alerts,
        ...alertPushService.getStatus(userId),
      });
    } catch (err) {
      return next(err);
    }
  });

  // POST /api/v1/alerts
  router.post('/', (req, res, next) => {
    try {
      const userId = req.userId || 'default';
      const alert = alertPushService.createAlert(req.body || {}, userId);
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
      const userId = req.userId || 'default';
      const alert = alertPushService.updateAlert(req.params.id, req.body || {}, userId);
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
      const userId = req.userId || 'default';
      const deleted = alertPushService.deleteAlert(req.params.id, userId);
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
