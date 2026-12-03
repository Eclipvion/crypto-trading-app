const express = require('express');
const { extractSessionTokenFromReq } = require('../services/auth.service');

function createAuthRouter({ authService, paperTradeEngine = null }) {
  const router = express.Router();

  // POST /api/v1/auth/register
  router.post('/register', async (req, res, next) => {
    try {
      const result = await authService.register(req.body || {});
      return res.status(201).json({
        ok: true,
        ...result,
      });
    } catch (err) {
      return next(err);
    }
  });

  // POST /api/v1/auth/verify-code
  router.post('/verify-code', (req, res, next) => {
    try {
      const result = authService.verifySignupCode({
        ...(req.body || {}),
        userAgent: req.headers['user-agent'],
        ipAddress: req.ip,
      });
      const summary = paperTradeEngine ? paperTradeEngine.getSummary(result.user.id) : null;
      return res.json({
        ok: true,
        ...result,
        summary,
      });
    } catch (err) {
      return next(err);
    }
  });

  // POST /api/v1/auth/resend-code
  router.post('/resend-code', async (req, res, next) => {
    try {
      const result = await authService.resendVerificationCode(req.body || {});
      return res.json({
        ok: true,
        ...result,
      });
    } catch (err) {
      return next(err);
    }
  });

  // POST /api/v1/auth/login
  router.post('/login', async (req, res, next) => {
    try {
      const result = await authService.login({
        ...(req.body || {}),
        userAgent: req.headers['user-agent'],
        ipAddress: req.ip,
      });
      const summary = paperTradeEngine ? paperTradeEngine.getSummary(result.user.id) : null;
      return res.json({
        ok: true,
        ...result,
        summary,
      });
    } catch (err) {
      return next(err);
    }
  });

  // POST /api/v1/auth/forgot-password
  router.post('/forgot-password', async (req, res, next) => {
    try {
      const result = await authService.requestPasswordReset(req.body || {});
      return res.json({
        ok: true,
        ...result,
      });
    } catch (err) {
      return next(err);
    }
  });

  // POST /api/v1/auth/reset-password
  router.post('/reset-password', (req, res, next) => {
    try {
      const result = authService.resetPassword({
        ...(req.body || {}),
        userAgent: req.headers['user-agent'],
        ipAddress: req.ip,
      });
      const summary = paperTradeEngine ? paperTradeEngine.getSummary(result.user.id) : null;
      return res.json({
        ok: true,
        ...result,
        summary,
      });
    } catch (err) {
      return next(err);
    }
  });

  // GET /api/v1/auth/me
  router.get('/me', authService.attachAuthSession, (req, res, next) => {
    try {
      const summary = paperTradeEngine ? paperTradeEngine.getSummary(req.userId || 'default') : null;
      return res.json({
        ok: true,
        authenticated: Boolean(req.user),
        user: req.user || null,
        userId: req.userId || 'default',
        expiresAt: req.authSession?.expiresAt || null,
        summary,
      });
    } catch (err) {
      return next(err);
    }
  });

  // POST /api/v1/auth/logout
  router.post('/logout', (req, res, next) => {
    try {
      const token = extractSessionTokenFromReq(req) || req.body?.sessionToken;
      const loggedOut = authService.logout(token);
      return res.json({
        ok: true,
        loggedOut,
      });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

module.exports = {
  createAuthRouter,
};
