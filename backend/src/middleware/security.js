const crypto = require('node:crypto');
const env = require('../config/env');

function safeTokenEquals(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string') return false;
  if (!provided || !expected) return false;
  const hashA = crypto.createHash('sha256').update(provided).digest();
  const hashB = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function extractApiToken(req, { allowQuery = false } = {}) {
  const authHeader = req?.headers?.authorization || req?.headers?.Authorization;
  if (typeof authHeader === 'string') {
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (match && match[1]) {
      return match[1].trim();
    }
  }

  const headerToken = req?.headers?.['x-api-token'];
  if (typeof headerToken === 'string' && headerToken.trim()) {
    return headerToken.trim();
  }

  if (allowQuery && typeof req?.url === 'string') {
    try {
      const parsedUrl = new URL(req.url, 'http://127.0.0.1');
      const queryToken = parsedUrl.searchParams.get('token');
      if (typeof queryToken === 'string' && queryToken.trim()) {
        return queryToken.trim();
      }
    } catch (_err) {
      // Ignore malformed request URLs
    }
  }

  return '';
}

function isRequestAuthorized(
  req,
  { apiToken = env.API_TOKEN, requireToken = env.REQUIRE_API_TOKEN, allowQuery = false } = {}
) {
  const configuredToken = typeof apiToken === 'string' ? apiToken.trim() : '';
  if (!configuredToken && !requireToken) {
    return true;
  }
  if (!configuredToken && requireToken) {
    return false;
  }
  const provided = extractApiToken(req, { allowQuery });
  return safeTokenEquals(provided, configuredToken);
}

function isProtectedApiPath(method, rawPath) {
  if (method === 'OPTIONS') return false;
  const cleanPath = String(rawPath || '').replace(/\/+$/, '') || '/';

  // Public VAPID key discovery remains readable for Service Worker registration
  if (method === 'GET' && cleanPath === '/api/v1/alerts/vapid-public-key') {
    return false;
  }

  return (
    cleanPath === '/api/v1/portfolio' ||
    cleanPath.startsWith('/api/v1/portfolio/') ||
    cleanPath === '/api/v1/alerts' ||
    cleanPath.startsWith('/api/v1/alerts/') ||
    cleanPath === '/api/v1/sync' ||
    cleanPath.startsWith('/api/v1/sync/')
  );
}

function createApiTokenAuth({
  apiToken = env.API_TOKEN,
  requireToken = env.REQUIRE_API_TOKEN,
} = {}) {
  const configuredToken = typeof apiToken === 'string' ? apiToken.trim() : '';

  return function apiTokenAuthMiddleware(req, res, next) {
    if (!configuredToken && !requireToken) {
      return next();
    }

    const requestPath = req.path || req.originalUrl?.split('?')[0] || '';
    if (!isProtectedApiPath(req.method, requestPath)) {
      return next();
    }

    if (
      !isRequestAuthorized(req, {
        apiToken: configuredToken,
        requireToken,
        allowQuery: false,
      })
    ) {
      return res.status(401).json({
        ok: false,
        error: 'Unauthorized: valid API token required.',
      });
    }

    return next();
  };
}

function resolveClientIp(req) {
  if (typeof req.ip === 'string' && req.ip) return req.ip;
  const xff = req.headers?.['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

function createRateLimiter({
  maxPerMinute = env.RATE_LIMIT_MAX_PER_MIN,
  windowMs = 60 * 1000,
} = {}) {
  const limit = Math.max(1, Number(maxPerMinute) || 600);
  const buckets = new Map(); // ip -> { count, resetAt }

  return function rateLimiterMiddleware(req, res, next) {
    if (req.method === 'OPTIONS') {
      return next();
    }

    const now = Date.now();
    if (buckets.size > 2000) {
      for (const [k, entry] of buckets.entries()) {
        if (now >= entry.resetAt) {
          buckets.delete(k);
        }
      }
    }

    const ip = resolveClientIp(req);
    let bucket = buckets.get(ip);
    if (!bucket || now >= bucket.resetAt) {
      bucket = { count: 1, resetAt: now + windowMs };
      buckets.set(ip, bucket);
    } else {
      bucket.count += 1;
    }

    const remaining = Math.max(0, limit - bucket.count);
    res.setHeader('X-RateLimit-Limit', String(limit));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    res.setHeader('X-RateLimit-Reset', String(Math.ceil(bucket.resetAt / 1000)));

    if (bucket.count > limit) {
      const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({
        ok: false,
        error: 'Too many requests, please slow down.',
      });
    }

    return next();
  };
}

module.exports = {
  safeTokenEquals,
  extractApiToken,
  isRequestAuthorized,
  isProtectedApiPath,
  createApiTokenAuth,
  createRateLimiter,
};
